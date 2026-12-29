// Included by PlaybackEngine.cpp. No file open, admission, scheduler wake or
// ownership change runs on the audio callback.
void PlaybackEngine::prepareStreamingReader(const juce::String& key,
    const std::shared_ptr<StreamingSourceRequest>& request,
    std::unique_ptr<juce::AudioFormatReader> source, double offset, int maxWaitMilliseconds,
    std::shared_ptr<void> reservation)
{
    const int channels = juce::jmin(2, static_cast<int>(source->numChannels));
    if (channels != request->channels) return; // Changed-on-disk format needs a new source publication.
    if (!reservation) reservation = streamingBudget.reserve(channels);
    if (!reservation) return;
    std::call_once(streamingWorkersStarted, [this] {
        streamingReadAheadThread2.startThread(juce::Thread::Priority::normal);
        streamingRetirement = std::make_unique<juce::ThreadPool>(2);
        streamingPreparation = std::make_unique<juce::ThreadPool>(2);
        if (automaticStreamingMaintenance) streamingMaintenance = std::thread([this] {
            while (!stopStreamingMaintenance.load(std::memory_order_acquire)) {
                serviceStreamingWorkingSet();
                std::this_thread::sleep_for(std::chrono::milliseconds(25));
            }
        });
    });
    auto stereo = std::make_unique<StereoStreamingSourceReader>(std::move(source));
    auto& worker = streamingWorkerSequence.fetch_add(1) % 2 == 0 ? streamingReadAheadThread : streamingReadAheadThread2;
    // Final ownership queues retirement without waiting for a blocked decoder.
    // The lease remains charged until its read-ahead pages have been destroyed.
    std::shared_ptr<juce::BufferingAudioReader> prepared(
        new juce::BufferingAudioReader(stereo.release(), worker, STREAMING_READ_AHEAD_SAMPLES),
        [this, reservation](juce::BufferingAudioReader* reader) {
            streamingRetirement->addJob([reader, reservation] { juce::ignoreUnused(reservation); delete reader; });
        });
    prepared->setReadTimeout(0);
    primeStreamingReader(*prepared, offset, maxWaitMilliseconds);
    StreamingContinuityState continuity;
    continuity.readWindow = std::make_unique<RealtimeSourceReadWindow>(static_cast<int>(prepared->numChannels));
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    continuity.readWindow->collectInto(streamingWindowCounters);
#endif
    const juce::ScopedLock guard(lock);
    const auto found = streamingSources.find(key);
    if (stopStreamingMaintenance.load(std::memory_order_acquire)
        || found == streamingSources.end() || found->second != request || !request->desired
        || getFullyDecodedSource(key) != nullptr || readers.count(key) != 0) return;
    readers.emplace(key, std::move(prepared));
    streamingContinuityStates.emplace(key, std::move(continuity));
    readerAccessTimes[key] = juce::Time::currentTimeMillis();
    invalidatePreparedSources();
    refreshStreamingReaderDiagnosticsLocked();
}

void PlaybackEngine::serviceStreamingWorkingSet()
{
    const double time = streamingTimeline.load(std::memory_order_relaxed);
    if (time < 0 || !std::isfinite(time)) return;
    struct Candidate {
        juce::String key;
        std::shared_ptr<StreamingSourceRequest> request;
        double offset = 0.0, distance = 0.0;
        bool recentDemand = false;
    };
    std::map<juce::String, Candidate> candidates;
    std::vector<std::shared_ptr<juce::BufferingAudioReader>> retired;
    std::vector<Candidate> wanted;
    juce::uint64 documentSerial = 0;
    {
        const juce::ScopedTryLock guard(lock);
        if (!guard.isLocked() || offlineSourceReads) return;
        documentSerial = streamingDocumentSerial;
        ++streamingEpoch;
        for (auto& [key, request] : streamingSources)
        {
            request->desired = false;
            const bool demanded = request->demandEpoch != 0 && streamingEpoch - request->demandEpoch <= 3;
            if (demanded || streamingEpoch <= request->prepareUntilEpoch)
                candidates.emplace(key, Candidate { key, request, request->offset, 0, demanded });
        }
        const auto add = [&](const juce::String& key, double start, double end, double sourceOffset) {
            if (time >= end || time + 2.0 < start) return;
            const auto found = streamingSources.find(key);
            if (found == streamingSources.end()) return;
            candidates.try_emplace(key, Candidate { key, found->second,
                sourceOffset + juce::jmax(0.0, time - start), juce::jmax(0.0, start - time), false });
        };
        for (const auto& clip : clips)
        {
            if (!clip.isActive || time >= clip.startTime + clip.duration || time + 2.0 < clip.startTime) continue;
            const auto segments = renderedPreviewSegments.find(clip.clipId);
            double cursor = clip.startTime;
            if (segments != renderedPreviewSegments.end())
                for (const auto& segment : segments->second)
                {
                    const double start = clip.startTime + segment.startSec;
                    if (start > cursor)
                        add(clip.readerKey, cursor, juce::jmin(start, clip.startTime + clip.duration), clip.offset + cursor - clip.startTime);
                    add(segment.readerKey, clip.startTime + segment.startSec,
                        juce::jmin(clip.startTime + clip.duration, clip.startTime + segment.endSec), segment.fileOffsetSec);
                    cursor = juce::jmax(cursor, clip.startTime + segment.endSec);
                }
            if (cursor < clip.startTime + clip.duration)
                add(clip.readerKey, cursor, clip.startTime + clip.duration, clip.offset + cursor - clip.startTime);
        }
        for (auto& [key, candidate] : candidates) { juce::ignoreUnused(key); wanted.push_back(std::move(candidate)); }
        // Keep audible demand ahead of speculative upcoming media, and retain a
        // deterministic order during overload rather than rotating silent tracks.
        std::stable_sort(wanted.begin(), wanted.end(), [](const auto& a, const auto& b) {
            if (a.recentDemand != b.recentDemand) return a.recentDemand;
            return a.distance < b.distance;
        });
        // A stereo worst-case selection fits without borrowing the transient
        // page reserve. Mono sources may use the remaining count/byte capacity.
        juce::int64 selectedBytes = 0;
        int selectedCount = 0;
        for (auto& candidate : wanted)
        {
            const auto bytes = StreamingReadAheadBudget::bytesFor(candidate.request->channels);
            candidate.request->desired = selectedCount < MAX_CACHED_READERS
                && bytes <= StreamingReadAheadBudget::limitBytes - selectedBytes;
            if (candidate.request->desired) { selectedBytes += bytes; ++selectedCount; }
        }
        for (auto it = readers.begin(); it != readers.end();)
        {
            const auto request = streamingSources.find(it->first);
            if (request == streamingSources.end() || request->second->desired) { ++it; continue; }
            streamingContinuityStates.erase(it->first);
            readerAccessTimes.erase(it->first);
            retired.push_back(std::move(it->second)); it = readers.erase(it);
            streamingReaderEvictionCount.fetch_add(1, std::memory_order_relaxed);
            invalidatePreparedSources();
        }
        refreshStreamingReaderDiagnosticsLocked();
    }
    retired.clear(); // Queues owned retirement; admission includes stalled retirees.
    int pending = 0;
    for (const auto& candidate : wanted)
    {
        if (stopStreamingMaintenance.load(std::memory_order_acquire)) return;
        bool prepare = false;
        {
            const juce::ScopedLock guard(lock);
            const auto found = streamingSources.find(candidate.key);
            if (found == streamingSources.end() || found->second != candidate.request) continue;
            if (!candidate.request->desired) { ++pending; continue; }
            prepare = readers.count(candidate.key) == 0 && !candidate.request->preparing
                && streamingEpoch >= candidate.request->retryAfterEpoch;
        }
        if (!prepare || !streamingPreparation || streamingPreparation->getNumJobs() >= 2) continue;
        // Admission before opening a deferred decoder avoids repeated opens
        // while all memory is still held by active or retiring streams.
        auto reservation = streamingBudget.reserve(candidate.request->channels);
        if (!reservation) { ++pending; continue; }
        std::function<void()> probe;
        {
            const juce::ScopedLock guard(lock);
            const auto found = streamingSources.find(candidate.key);
            if (found == streamingSources.end() || found->second != candidate.request || !candidate.request->desired) continue;
            candidate.request->preparing = true;
            candidate.request->retryAfterEpoch = streamingEpoch + 40;
            probe = streamingPreparationProbe;
        }
        streamingPreparation->addJob([this, candidate, reservation, probe] {
            if (probe) probe();
            if (!stopStreamingMaintenance.load(std::memory_order_acquire)) {
                std::unique_ptr<juce::AudioFormatReader> source(formatManager.createReaderFor(candidate.request->file));
                if (source) prepareStreamingReader(candidate.key, candidate.request, std::move(source), candidate.offset, 0, reservation);
            }
            const juce::ScopedLock guard(lock);
            candidate.request->preparing = false;
        });
    }
    const juce::ScopedLock guard(lock);
    if (documentSerial == streamingDocumentSerial && streamingCapacityPending.exchange(pending) != pending)
        streamingCapacityChanged.store(true);
}

juce::var PlaybackEngine::takeStreamingCapacityStatus()
{
    if (!streamingCapacityChanged.exchange(false)) return {};
    auto* status = new juce::DynamicObject();
    status->setProperty("pendingSources", streamingCapacityPending.load());
    status->setProperty("reservedBytes", streamingBudget.usedBytes());
    status->setProperty("limitBytes", StreamingReadAheadBudget::limitBytes);
    return juce::var(status);
}

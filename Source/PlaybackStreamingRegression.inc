// Headless deterministic source/cache contracts. Synthetic stalled readers are
// fault injection, not a claim about physical storage speed or audible quality.
#include "PeakCacheGenerationRegression.h"
namespace
{
struct StreamingReviewGate
{
    juce::WaitableEvent entered, release;
    std::atomic<bool> hold { false }, fail { false };
    std::atomic<int> reads { 0 }, largestRead { 0 };
    std::atomic<juce::int64> lastStart { -1 };
};

class StreamingReviewReader final : public juce::AudioFormatReader
{
public:
    explicit StreamingReviewReader(std::shared_ptr<StreamingReviewGate> state, int readLimit = 0)
        : juce::AudioFormatReader(nullptr, "review"), gate(std::move(state)), maximumRead(readLimit)
    {
        sampleRate = 192000; numChannels = 2; bitsPerSample = 32;
        usesFloatingPointData = true; lengthInSamples = 192000 * 600LL;
    }
    static float value(int channel, juce::int64 frame) noexcept
    {
        return static_cast<float>((frame % 997) - 498) / 4096.0f * (channel == 0 ? 1.0f : -0.5f);
    }
    bool readSamples(int* const* dest, int channels, int offset, juce::int64 start, int count) override
    {
        gate->reads.fetch_add(1);
        gate->largestRead.store(std::max(gate->largestRead.load(), count));
        gate->lastStart.store(start);
        if (gate->hold.load()) { gate->entered.signal(); gate->release.wait(3000); }
        if (gate->fail.load() || (maximumRead > 0 && count > maximumRead)) return false;
        for (int channel = 0; channel < channels; ++channel)
            if (dest[channel])
                for (int i = 0; i < count; ++i)
                    reinterpret_cast<float*>(dest[channel])[offset + i] = value(channel, start + i);
        return true;
    }
private:
    std::shared_ptr<StreamingReviewGate> gate;
    int maximumRead;
};
}

juce::var PlaybackEngine::runStreamingReviewRegression()
{
    juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const char* name, bool ok) {
        auto* entry = new juce::DynamicObject(); entry->setProperty("name", name); entry->setProperty("pass", ok);
        checks.add(juce::var(entry)); passed = passed && ok;
    };
    const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getNonexistentChildFile("openstudio-streaming-review", "", false);
    const auto writeWave = [](const juce::File& file, int frames) {
        juce::WavAudioFormat format; std::unique_ptr<juce::OutputStream> stream(file.createOutputStream());
        auto writer = format.createWriterFor(stream, juce::AudioFormatWriterOptions()
            .withSampleRate(48000).withNumChannels(2).withBitsPerSample(16));
        if (!writer) return false;
        juce::AudioBuffer<float> chunk(2, 4096);
        for (int start = 0; start < frames; start += chunk.getNumSamples()) {
            const int count = std::min(chunk.getNumSamples(), frames - start);
            for (int channel = 0; channel < 2; ++channel)
                for (int i = 0; i < count; ++i) chunk.setSample(channel, i, StreamingReviewReader::value(channel, start + i));
            if (!writer->writeFromAudioSampleBuffer(chunk, 0, count)) return false;
        }
        return writer->flush();
    };
    const auto file = root.getChildFile("shared.wav");
    check("fixture_created", root.createDirectory() && writeWave(file, 48000));
    juce::int64 duplicateBytes = 0;
    if (file.existsAsFile()) {
        PlaybackEngine shared(false);
        for (int i = 0; i < 32; ++i) shared.addClip(file, 0, .5, "track-" + juce::String(i), i * .001, 0, 0, 0, "clip-" + juce::String(i));
        duplicateBytes = shared.getFullyDecodedSourceBytes();
        check("repeated_file_uses_one_decoded_payload", shared.getFullyDecodedSourceCount() == 1 && duplicateBytes == 48000LL * 2 * sizeof(float));
        bool parity = true;
        for (int i = 0; i < 32; ++i) {
            juce::AudioBuffer<float> block(2, 32); block.clear();
            shared.fillTrackBuffer("track-" + juce::String(i), block, 0, 32, 48000);
            for (int ch = 0; ch < 2; ++ch) for (int n = 0; n < 32; ++n)
                parity = parity && std::abs(block.getSample(ch, n) - StreamingReviewReader::value(ch, i * 48 + n)) < 0.00004f;
        }
        check("shared_payload_preserves_independent_clip_offsets", parity);
        shared.clearAllClips();
        check("document_clear_retires_decoded_payloads", shared.getFullyDecodedSourceBytes() == 0 && shared.getFullyDecodedSourceCount() == 0);
    }
    {
        // A published reader must remain timeout=0 while a control-side restore
        // primes a distant position. The gated storage call outlasts the probe.
        juce::TimeSliceThread thread("streaming-review-prime");
        auto gate = std::make_shared<StreamingReviewGate>(); gate->hold.store(true);
        juce::BufferingAudioReader reader(new StreamingReviewReader(gate), thread, STREAMING_READ_AHEAD_SAMPLES);
        reader.setReadTimeout(0); thread.startThread();
        const bool entered = gate->entered.wait(1500);
        std::atomic<bool> controlStarted { false };
        std::thread control([&] { controlStarted.store(true); primeStreamingReader(reader, 10, 250); });
        while (!controlStarted.load()) std::this_thread::yield();
        juce::Thread::sleep(15);
        juce::AudioBuffer<float> buffer(2, 32); buffer.clear();
        const auto start = juce::Time::getMillisecondCounterHiRes();
        const bool ready = reader.read(&buffer, 0, 32, 1920000, true, true);
        const double elapsed = juce::Time::getMillisecondCounterHiRes() - start;
        check("published_prime_never_changes_realtime_wait_policy", entered && !ready && elapsed < 100);
        gate->hold.store(false); gate->release.signal(); control.join(); thread.stopThread(-1);
    }
    {
        // The callback must preserve available sub-windows rather than asking a
        // bounded stream for one oversized source read and concealing all of it.
        PlaybackEngine engine(false); engine.offlineSourceReads = true;
        auto gate = std::make_shared<StreamingReviewGate>();
        engine.offlineReaders.emplace("bounded", std::make_unique<StreamingReviewReader>(gate, STREAMING_READ_AHEAD_SAMPLES));
        // Resolve through the live reader binding using an already prepared test
        // reader. No decoder or allocation is allowed inside fillTrackBuffer.
        ClipInfo clip(file, 0, 10, "bounded-track"); clip.readerKey = "bounded";
        clip.preparedSource.generation = engine.sourceBindingGeneration;
        clip.preparedSource.reader = engine.offlineReaders.at("bounded").get();
        engine.offlineSourceReads = false; engine.clips.push_back(clip); engine.rebuildClipIndicesLocked();
        juce::AudioBuffer<float> block(2, 16384); block.clear();
        engine.fillTrackBuffer("bounded-track", block, 0, block.getNumSamples(), 48000);
        bool parity = true;
        for (int ch = 0; ch < 2; ++ch) for (int n = 0; n < block.getNumSamples(); ++n)
            parity = parity && std::abs(block.getSample(ch, n) - StreamingReviewReader::value(ch, n * 4LL)) < 1.0e-6f;
        check("large_rate_converted_callback_uses_bounded_stream_reads", parity && gate->largestRead.load() <= STREAMING_READ_AHEAD_SAMPLES);
        check("bounded_stream_callback_does_not_resize_scratch", engine.getFileBufferResizeCount() == 0);
    }
    {
        PlaybackEngine engine(false);
        auto gate = std::make_shared<StreamingReviewGate>(); gate->hold.store(true);
        auto reader = std::make_shared<juce::BufferingAudioReader>(new StreamingReviewReader(gate), engine.streamingReadAheadThread, STREAMING_READ_AHEAD_SAMPLES);
        reader->setReadTimeout(0); engine.readers.emplace("blocked", std::move(reader));
        const bool entered = gate->entered.wait(1500);
        std::atomic<bool> clearing { false }, cleared { false };
        std::thread clear([&] { clearing.store(true); engine.clearAllClips(); cleared.store(true); });
        while (!clearing.load()) std::this_thread::yield();
        juce::Thread::sleep(25);
        const bool available = engine.lock.tryEnter(); if (available) engine.lock.exit();
        check("reader_retirement_releases_publication_lock_before_storage_wait", entered && !cleared.load() && available);
        gate->hold.store(false); gate->release.signal(); clear.join();
        check("reader_retirement_finishes_after_storage_recovers", cleared.load() && engine.getAudioDataCachedFileCount() == 0);
    }
    {
        juce::TimeSliceThread thread("streaming-review-retry");
        auto gate = std::make_shared<StreamingReviewGate>(); gate->fail.store(true);
        juce::BufferingAudioReader reader(new StreamingReviewReader(gate), thread, STREAMING_READ_AHEAD_SAMPLES);
        reader.setReadTimeout(0); thread.startThread();
        check("storage_failure_is_reported", !primeStreamingReader(reader, 0, 150));
        gate->fail.store(false);
        check("transient_storage_failure_retries_same_window", primeStreamingReader(reader, 0, 250));
        thread.stopThread(-1);
    }
    {
        PlaybackEngine engine(false);
        auto gate = std::make_shared<StreamingReviewGate>();
        auto reader = std::make_shared<juce::BufferingAudioReader>(new StreamingReviewReader(gate), engine.streamingReadAheadThread, STREAMING_READ_AHEAD_SAMPLES);
        reader->setReadTimeout(0); engine.readers.emplace("seek", reader);
        auto& continuity = engine.streamingContinuityStates["seek"];
        continuity.readWindow = std::make_unique<RealtimeSourceReadWindow>(2);
        ClipInfo clip(file, 0, 600, "seek-track"); clip.readerKey = "seek";
        engine.clips.push_back(clip); engine.rebuildClipIndicesLocked();
        check("initial_stream_window_can_be_primed", primeStreamingReader(*reader, 0, 250));
        juce::AudioBuffer<float> block(2, 128); block.clear();
        engine.fillTrackBuffer("seek-track", block, 0, 128, 48000);
        check("primed_stream_matches_pcm", std::abs(block.getSample(0, 127) - StreamingReviewReader::value(0, 508)) < 1.0e-6f);
        gate->hold.store(true);
        engine.requestReadAheadAtTime(10);
        const bool entered = gate->entered.wait(1500);
        double maximumCallbackMs = 0;
        bool finiteSilent = true;
        for (int i = 0; i < 32; ++i) {
            block.clear(); const auto start = juce::Time::getMillisecondCounterHiRes();
            engine.fillTrackBuffer("seek-track", block, 10 + i * 128.0 / 48000, 128, 48000);
            maximumCallbackMs = std::max(maximumCallbackMs, juce::Time::getMillisecondCounterHiRes() - start);
            finiteSilent = finiteSilent && block.getMagnitude(0, 128) == 0;
        }
        check("cold_seek_does_not_replay_pre_seek_history", entered && finiteSilent);
        check("blocked_storage_does_not_block_callback", entered && maximumCallbackMs < 100 && engine.getAudioDataCacheMissCount() >= 32);
        gate->hold.store(false); gate->release.signal();
        const auto resumedTime = 10 + 32 * 128.0 / 48000;
        check("seek_read_ahead_recovers_after_storage_release", primeStreamingReader(*reader, resumedTime, 250));
        block.clear(); engine.fillTrackBuffer("seek-track", block, resumedTime, 128, 48000);
        const auto sourceStart = static_cast<juce::int64>(std::llround(resumedTime * 192000));
        bool recovered = true;
        for (int ch = 0; ch < 2; ++ch) for (int n = 64; n < 128; ++n)
            recovered = recovered && std::abs(block.getSample(ch, n) - StreamingReviewReader::value(ch, sourceStart + n * 4)) < 1.0e-6f;
        check("recovered_stream_returns_to_exact_pcm_after_bounded_ramp", recovered && engine.getStreamingContinuityRecoveryCount() > 0);
        check("invalid_seek_hints_do_not_request_storage", !primeStreamingReader(*reader, std::numeric_limits<double>::infinity(), 0)
            && !primeStreamingReader(*reader, std::numeric_limits<double>::quiet_NaN(), 0)
            && !primeStreamingReader(*reader, -1, 0) && !primeStreamingReader(*reader, 601, 0));
        auto* timing = new juce::DynamicObject(); timing->setProperty("name", "blocked_callback_max_ms");
        timing->setProperty("value", maximumCallbackMs); timing->setProperty("classification", "diagnostic_only");
        checks.getLast().getDynamicObject()->setProperty("timing", juce::var(timing));
    }
    {
        const auto longFile = root.getChildFile("long.wav");
        constexpr int frames = static_cast<int>(MAX_FULLY_DECODED_SOURCE_BYTES / 8) + 1;
        const bool written = writeWave(longFile, frames);
        PlaybackEngine engine(false);
        engine.addClip(longFile, 0, 160, "near", 0, 0, 0, 0, "near");
        engine.addClip(longFile, 0, 20, "far", 150, 0, 0, 0, "far");
        const auto tailOffset = static_cast<double>(frames - 37) / 48000;
        engine.addClip(longFile, 0, 1, "tail", tailOffset, 0, 0, 0, "tail");
        check("long_file_uses_independent_bounded_stream_cursors", written
            && engine.getFullyDecodedSourceCount() == 0 && engine.getAudioDataCachedFileCount() == 3
            && engine.getStreamingReadAheadCapacityBytes() == 3 * 512LL * 1024);
        const auto readerFor = [&](const juce::String& id) { return engine.readers.at("clip|" + id + "|" + longFile.getFullPathName()); };
        bool parity = true; double longestPrimeMs = 0;
        for (const int frame : { 0, 4 * 32768 - 8, 64, 17 * 32768 - 4, 0 }) {
            for (const auto& id : { juce::String("far"), juce::String("near") }) {
                const int offset = id == "far" ? 150 * 48000 : 0;
                const auto begin = juce::Time::getMillisecondCounterHiRes();
                parity = primeStreamingReader(*readerFor(id), static_cast<double>(offset + frame) / 48000, 250) && parity;
                longestPrimeMs = std::max(longestPrimeMs, juce::Time::getMillisecondCounterHiRes() - begin);
                juce::AudioBuffer<float> block(2, 128); block.clear();
                engine.fillTrackBuffer(id, block, static_cast<double>(frame) / 48000, 128, 48000);
                for (int ch = 0; ch < 2; ++ch) for (int n = 0; n < 128; ++n)
                    parity = parity && std::abs(block.getSample(ch, n) - StreamingReviewReader::value(ch, offset + frame + n)) < .00004f;
            }
        }
        check("primed_forward_reverse_and_loop_seeks_preserve_independent_pcm", parity);
        checks.getLast().getDynamicObject()->setProperty("longestControlPrimeMs_diagnostic_only", longestPrimeMs);
        const bool tailReady = primeStreamingReader(*readerFor("tail"), tailOffset, 250);
        juce::AudioBuffer<float> tail(2, 128); tail.clear();
        engine.fillTrackBuffer("tail", tail, 0, 128, 48000);
        bool tailParity = tailReady;
        for (int ch = 0; ch < 2; ++ch) for (int n = 0; n < 128; ++n)
            tailParity = tailParity && std::abs(tail.getSample(ch, n) - (n < 37 ? StreamingReviewReader::value(ch, frames - 37 + n) : 0)) < .00004f;
        check("streamed_eof_retains_last_samples_and_silences_only_past_end", tailParity);

        // Force the exact interleaving between a worker priming a source and
        // the message thread retiring unreferenced readers. The worker still
        // owns the reader, but the callback can no longer resolve that key.
        const bool original = engine.addClip(file, 0, .5, "restore", .25, 0, 0, 0, "restore");
        bool removed = false;
        const bool replaced = engine.replaceClipSourcePreservingTimeline(
            "restore", "restore", file, longFile, file, .25, {}, [&] {
                engine.removeClipById("far", "far");
                removed = true;
                return std::make_shared<int>(1);
            }, .5, .25);
        juce::AudioBuffer<float> restored(2, 32);
        restored.clear();
        engine.fillTrackBuffer("restore", restored, 0, 32, 48000);
        check("evicted_replacement_preserves_original_pcm", original && removed && !replaced
            && std::abs(restored.getSample(0, 0) - StreamingReviewReader::value(0, 12000)) < .00004f);
        const bool retried = engine.replaceClipSourcePreservingTimeline(
            "restore", "restore", file, longFile, file, .25, {}, {}, .5, .25);
        restored.clear();
        engine.fillTrackBuffer("restore", restored, 0, 32, 48000);
        check("evicted_replacement_can_be_reprepared", retried
            && std::abs(restored.getSample(0, 0) - StreamingReviewReader::value(0, 24000)) < .00004f);
    }
    {
        PlaybackEngine offline; offline.setOfflineSourceReads(true);
        auto gate = std::make_shared<StreamingReviewGate>(); gate->fail.store(true);
        offline.offlineReaders.emplace("failed", std::make_unique<StreamingReviewReader>(gate));
        ClipInfo clip(file, 0, 1, "offline"); clip.readerKey = "failed";
        offline.clips.push_back(clip); offline.rebuildClipIndicesLocked();
        juce::AudioBuffer<float> block(2, 64); block.clear();
        offline.fillTrackBuffer("offline", block, 0, 64, 48000);
        check("offline_storage_failure_cannot_be_reported_as_successful_audio", offline.hasOfflineSourceReadFailure());
    }
    {
        // Four real unique WAVs exactly fill the decoded budget. A fifth goes
        // directly to streaming; removing a reference permits safe PCM eviction.
        PlaybackEngine engine(false);
        bool ready = true;
        constexpr int frames = static_cast<int>(MAX_FULLY_DECODED_SOURCE_BYTES / 8);
        std::array<juce::File, 5> files;
        for (size_t i = 0; i < files.size(); ++i) {
            files[i] = root.getChildFile("budget-" + juce::String(static_cast<int>(i)) + ".wav");
            ready = writeWave(files[i], frames) && ready;
            engine.addClip(files[i], 0, 1, "budget-" + juce::String(static_cast<int>(i)), 0, 0, 0, 0, "budget-clip-" + juce::String(static_cast<int>(i)));
        }
        check("decoded_cache_full_uses_streaming_without_wasted_decode", ready
            && engine.fullDecodeAttemptCount.load() == 4 && engine.getFullyDecodedSourceCount() == 4
            && engine.getFullyDecodedSourceBytes() == MAX_FULLY_DECODED_CACHE_BYTES
            && engine.getFullyDecodedSourceBudgetFallbackCount() == 1 && engine.getAudioDataCachedFileCount() == 1
            && engine.reservedDecodedBytes == 0);
        engine.clearTrackClips("budget-0");
        engine.addClip(files.back(), 0, 1, "replacement", .25, 0, 0, 0, "replacement-clip");
        check("decoded_eviction_preserves_referenced_aliases_and_budget", engine.getFullyDecodedSourceEvictionCount() == 1
            && engine.getFullyDecodedSourceBytes() == MAX_FULLY_DECODED_CACHE_BYTES
            && engine.getFullyDecodedSourceCount() == 4 && engine.getFullyDecodedSource("clip|budget-clip-1|" + files[1].getFullPathName()) != nullptr
            && engine.getFullyDecodedSource("clip|budget-clip-0|" + files[0].getFullPathName()) == nullptr);
        juce::AudioBuffer<float> block(2, 32); block.clear();
        engine.fillTrackBuffer("replacement", block, 0, 32, 48000);
        check("evicted_cache_replacement_reads_correct_offset", std::abs(block.getSample(0, 0) - StreamingReviewReader::value(0, 12000)) < .00004f);
        engine.preloadReader(files.back(), "clip|budget-clip-4|" + files.back().getFullPathName(), 0, 0);
        check("shared_pcm_promotion_retires_superseded_stream", engine.getAudioDataCachedFileCount() == 0
            && engine.getStreamingReadAheadCapacityBytes() == 0 && engine.getFullyDecodedSourceCount() == 4);
        // Source 0 was evicted; new logical cursors cannot displace the four
        // referenced PCM payloads. Admission includes in-flight pages.
        engine.addClip(files[0], 0, 1, "pinned-stream", 0, 0, 0, 0, "pinned-stream");
        for (int i = 0; i < MAX_CACHED_READERS; ++i)
            engine.addClip(files[0], i * 2.0, 1, "stream-pressure", 0, 0, 0, 0, "stream-" + juce::String(i));
        check("referenced_streams_defer_instead_of_overcommitting_memory", engine.getAudioDataCachedFileCount() < MAX_CACHED_READERS
            && engine.streamingSources.size() == MAX_CACHED_READERS + 1
            && engine.getStreamingReservedBytes() <= StreamingReadAheadBudget::limitBytes);
        for (auto& [key, request] : engine.streamingSources) { juce::ignoreUnused(key); request->prepareUntilEpoch = 0; }
        engine.requestReadAheadAtTime(500.0);
        for (int attempt = 0; attempt < 50; ++attempt) {
            engine.serviceStreamingWorkingSet(); juce::Thread::sleep(5);
            if (engine.readers.count("clip|stream-250|" + files[0].getFullPathName()) != 0) break;
        }
        const auto distantKey = "clip|stream-250|" + files[0].getFullPathName();
        const bool distantReady = engine.readers.count(distantKey) != 0
            && primeStreamingReader(*engine.readers.at(distantKey), 0, 250);
        block.clear(); engine.fillTrackBuffer("stream-pressure", block, 500.0, 32, 48000);
        check("deferred_distant_clip_is_admitted_and_returns_exact_pcm", distantReady
            && std::abs(block.getSample(0, 31) - StreamingReviewReader::value(0, 31)) < .00004f
            && engine.getStreamingReservedBytes() <= StreamingReadAheadBudget::limitBytes);
        check("upcoming_clip_is_prefetched_before_its_start", engine.readers.count("clip|stream-251|" + files[0].getFullPathName()) != 0);
        const auto pinnedKey = "clip|pinned-stream|" + files[0].getFullPathName();
        engine.preloadReader(files[0], pinnedKey, 0, 250);
        check("control_preparation_reactivates_an_evicted_source_without_a_timer", engine.readers.count(pinnedKey) != 0);
        for (auto& clip : engine.clips) if (clip.trackId == "stream-pressure") clip.startTime = 0;
        engine.requestReadAheadAtTime(0); engine.serviceStreamingWorkingSet();
        const auto capacity = engine.takeStreamingCapacityStatus();
        check("overlapping_capacity_shortage_has_explicit_warning", capacity.isObject()
            && static_cast<int>(capacity["pendingSources"]) > 0 && engine.getStreamingReservedBytes() <= StreamingReadAheadBudget::limitBytes);
        engine.clearTrackClips("stream-pressure");
        // Retiring readers retain their leases until their worker completes;
        // a truthful capacity warning can outlive publication removal briefly.
        for (int attempt = 0; attempt < 400; ++attempt) {
            engine.serviceStreamingWorkingSet();
            if (engine.streamingCapacityPending.load() == 0) break;
            juce::Thread::sleep(5);
        }
        check("removal_reclaims_streams_and_clears_capacity_warning", engine.getAudioDataCachedFileCount() <= 1
            && engine.streamingCapacityPending.load() == 0 && engine.getStreamingReaderEvictionCount() > 0);
        engine.clearAllClips();
        check("document_clear_releases_all_stream_and_pcm_accounting", engine.getAudioDataCachedFileCount() == 0
            && engine.getStreamingReadAheadCapacityBytes() == 0 && engine.getFullyDecodedSourceBytes() == 0 && engine.decodedSourceAliases.empty());
    }
    {
        PlaybackEngine engine(false);
        auto stalled = std::make_shared<StreamingReviewGate>(); stalled->hold.store(true);
        auto healthy = std::make_shared<StreamingReviewGate>();
        auto first = std::make_shared<StreamingSourceRequest>(), second = std::make_shared<StreamingSourceRequest>();
        first->file = second->file = file;
        engine.streamingSources.emplace("stalled", first); engine.streamingSources.emplace("healthy", second);
        engine.prepareStreamingReader("stalled", first, std::make_unique<StreamingReviewReader>(stalled), 0, 0);
        const bool entered = stalled->entered.wait(1500);
        engine.prepareStreamingReader("healthy", second, std::make_unique<StreamingReviewReader>(healthy), 0, 0);
        const bool ready = engine.readers.count("healthy") != 0 && primeStreamingReader(*engine.readers.at("healthy"), 10, 250);
        check("stalled_decoder_does_not_block_other_read_ahead_lane", entered && ready);
        engine.clearAllClips();
        check("retired_blocked_reader_keeps_its_memory_reservation", entered
            && engine.getStreamingReservedBytes() >= StreamingReadAheadBudget::bytesFor(2));
        stalled->hold.store(false); stalled->release.signal();
        for (int attempt = 0; attempt < 400 && engine.getStreamingReservedBytes() != 0; ++attempt) juce::Thread::sleep(5);
        check("retirement_releases_all_memory_after_decoder_returns", engine.getStreamingReservedBytes() == 0);
        // A worker which started before document clear cannot republish a reader.
        engine.prepareStreamingReader("stalled", first, std::make_unique<StreamingReviewReader>(healthy), 0, 0);
        check("stale_deferred_preparation_cannot_repopulate_cleared_document", engine.readers.empty());
    }
    {
        PlaybackEngine engine;
        const auto longFile = root.getChildFile("long.wav");
        engine.addClip(longFile, 0, 1, "warm", 0, 0, 0, 0, "warm");
        std::vector<std::shared_ptr<void>> heldCapacity;
        while (auto reservation = engine.streamingBudget.reserve(2)) heldCapacity.push_back(std::move(reservation));
        engine.addClip(longFile, 20, 1, "deferred", .25, 0, 0, 0, "automatic-deferred");
        const auto key = "clip|automatic-deferred|" + longFile.getFullPathName();
        engine.requestReadAheadAtTime(20);
        bool warned = false;
        for (int attempt = 0; attempt < 100 && !warned; ++attempt) {
            juce::Thread::sleep(5); warned = engine.streamingCapacityPending.load() > 0;
        }
        check("background_admission_reports_retained_capacity_pressure", warned);
        heldCapacity.clear();
        bool ready = false;
        for (int attempt = 0; attempt < 400 && !ready; ++attempt) {
            juce::Thread::sleep(5);
            const juce::ScopedLock guard(engine.lock);
            ready = engine.readers.count(key) != 0;
        }
        juce::AudioBuffer<float> block(2, 128);
        bool exact = false;
        for (int attempt = 0; attempt < 100 && !exact; ++attempt) {
            block.clear(); engine.fillTrackBuffer("deferred", block, 20, 128, 48000);
            exact = std::abs(block.getSample(0, 127) - StreamingReviewReader::value(0, 12000 + 127)) < .00004f;
            if (!exact) juce::Thread::sleep(5);
        }
        check("background_admission_resumes_without_another_import_or_seek", ready && exact
            && engine.getStreamingReservedBytes() <= StreamingReadAheadBudget::limitBytes);
        auto preparing = std::make_shared<StreamingReviewGate>();
        {
            const juce::ScopedLock guard(engine.lock);
            engine.streamingPreparationProbe = [preparing] { preparing->entered.signal(); preparing->release.wait(3000); };
        }
        while (auto reservation = engine.streamingBudget.reserve(2)) heldCapacity.push_back(std::move(reservation));
        engine.addClip(longFile, 40, 1, "late", 0, 0, 0, 0, "late");
        heldCapacity.clear();
        engine.requestReadAheadAtTime(40);
        const bool entered = preparing->entered.wait(1500);
        const auto began = juce::Time::getMillisecondCounterHiRes();
        engine.clearAllClips();
        check("held_deferred_open_does_not_block_document_clear", entered
            && juce::Time::getMillisecondCounterHiRes() - began < 100
            && engine.getStreamingReservedBytes() >= StreamingReadAheadBudget::bytesFor(2));
        preparing->release.signal();
        for (int attempt = 0; attempt < 400 && engine.getStreamingReservedBytes() != 0; ++attempt) juce::Thread::sleep(5);
        const juce::ScopedLock guard(engine.lock);
        check("late_background_open_cannot_republish_after_document_clear", engine.readers.empty()
            && engine.streamingSources.empty() && engine.getStreamingReservedBytes() == 0);
    }
    const auto realtime = runRealtimeReviewRegression();
    if (const auto* items = realtime["checks"].getArray())
        for (const auto& entry : *items) check(entry["name"].toString().toRawUTF8(), static_cast<bool>(entry["pass"]));
    else check("realtime_regression_report_present", false);
    const auto peaks = runPeakCacheGenerationRegression(root);
    if (const auto* items = peaks["checks"].getArray())
        for (const auto& entry : *items) check(entry["id"].toString().toRawUTF8(), static_cast<bool>(entry["pass"]));
    else check("peak_cache_regression_report_present", false);
    check("owned_fixture_cleanup", root.isAChildOf(juce::File::getSpecialLocation(juce::File::tempDirectory))
        && root.getFileName().startsWith("openstudio-streaming-review") && root.deleteRecursively());
    auto* report = new juce::DynamicObject(); report->setProperty("checks", checks); report->setProperty("overallPass", passed);
    report->setProperty("repeatedFileDecodedBytes", duplicateBytes);
    report->setProperty("storageFaults", "synthetic_gated_reader"); report->setProperty("timing", "diagnostic_only");
    report->setProperty("audioQualityAndPhysicalStorage", "not_asserted");
    return report;
}

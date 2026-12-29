// Included by AudioEngine.cpp. Control publication stays on the message thread;
// the owned queue performs directory/header/FIFO preparation and file drains.
juce::String AudioEngine::configureRecordingCycle(bool enabled, double start, double end)
{
    if (isRecordMode.load()) return "Stop recording before changing the cycle.";
    ++recordingRequestGeneration; // Invalidate a previous request still preparing its writers.
    requestedRecordingCycle = {};
    if (!enabled) { setLoopMode(false); return "off"; }
    if (!std::isfinite(start) || !std::isfinite(end) || start < 0 || !(end > start)) return "Choose a valid loop range.";
    setLoopMode(true);
    for (const auto& [id, track] : trackMap)
        if (track && track->getRecordArmed() && track->getTrackType() != TrackType::Audio)
            return "transport"; // The existing MIDI recorder owns its rollover/note state.
    const auto rate = currentSampleRate;
    RecordingCycle cycle { nonNegativeSecondsToSamples(start, rate), nonNegativeSecondsToSamples(end, rate), 0, 0, rate, inputLatencySamples };
    if (cycle.end - cycle.start < juce::jmax(1, currentBlockSize)) return "The recording cycle must span at least one device block.";
    cycle.captureStart = cycle.start;
    cycle.captureEnd = cycle.end;
    if (punchEnabled.load())
    {
        cycle.captureStart = juce::jmax(cycle.start, recordingPunchSample(punchStartTime.load(), rate));
        cycle.captureEnd = juce::jmin(cycle.end, recordingPunchSample(punchEndTime.load(), rate));
        if (cycle.captureEnd <= cycle.captureStart) return "The punch range must overlap the recording cycle.";
    }
    if (auto* device = deviceManager.getCurrentAudioDevice(); device != nullptr
        && (device->getActiveInputChannels().getHighestBit() >= 256 || device->getActiveOutputChannels().getHighestBit() >= 256))
        return "This device has too many active channels for cycle recording.";
    requestedRecordingCycle = cycle;
    return "audio";
}

void AudioEngine::splitRecordedCycles(std::vector<AudioRecorder::CompletedRecording>& takes, RecordingCycle cycle)
{
    if (cycle.end <= cycle.start) return;
    std::vector<AudioRecorder::CompletedRecording> passes;
    for (const auto& take : takes)
    {
        auto pos = take.firstTimelineSample;
        auto remaining = nonNegativeSecondsToSamples(take.duration, cycle.rate);
        juce::int64 offset = 0;
        if (pos < 0 || pos >= cycle.captureEnd || cycle.captureEnd <= cycle.captureStart)
        { passes.push_back(take); continue; } // Preserve recoverable PCM on a device interruption.
        while (remaining > 0)
        {
            const auto count = juce::jmin(remaining, cycle.captureEnd - pos);
            auto pass = take;
            pass.firstTimelineSample = pos;
            pass.startTime = static_cast<double>(std::max<juce::int64>(0, pos - cycle.latency)) / cycle.rate;
            pass.sourceOffset = static_cast<double>(offset) / cycle.rate;
            pass.duration = static_cast<double>(count) / cycle.rate;
            passes.push_back(std::move(pass));
            remaining -= count;
            offset += count;
            pos = cycle.captureStart;
        }
    }
    takes = std::move(passes);
}

void AudioEngine::whenRecordingFinalized(std::function<void()> completion)
{
    if (!completion) return;
    if (pendingRecordingFinalizations == 0) completion();
    else recordingFinalizationWaiters.push_back(std::move(completion));
}

void AudioEngine::finalizeRecordingAsync(AudioRecorder::Pending audio, MIDIRecorder::Pending midi,
                                        const juce::File& folder, double recordedTempo)
{
    ++pendingRecordingFinalizations;
    const auto cycle = recordCycleEnd.exchange(0) != 0 ? requestedRecordingCycle : RecordingCycle{};
    if (cycle.end > 0) requestedRecordingCycle = {};
    recordingOperations.addJob([this, alive = deferredCallbacks.token(), audio = std::move(audio),
                                midi = std::move(midi), folder, recordedTempo, cycle,
                                probe = recordingFinalizationProbe]() mutable {
        if (probe) probe();
        auto audioTakes = AudioRecorder::finalizeRecordings(std::move(audio));
        auto midiTakes = MIDIRecorder::finalizeRecordings(std::move(midi), folder, recordedTempo);
        for (const auto& take : audioTakes)
        {
            const auto path = take.file.getFullPathName();
            peakCache.generateAsync(take.file, [this, alive, path] {
                if (MessageThreadLifetime::accepts(alive) && onPeaksReady) onPeaksReady(path);
            });
        }
        OpenStudioCrashDiagnostics::flushRealtimeFaults();
        splitRecordedCycles(audioTakes, cycle);
        juce::MessageManager::callAsync([this, alive, audioTakes = std::move(audioTakes),
                                        midiTakes = std::move(midiTakes)]() mutable {
            if (!MessageThreadLifetime::accepts(alive)) return;
            lastCompletedClips.insert(lastCompletedClips.end(), std::make_move_iterator(audioTakes.begin()),
                                      std::make_move_iterator(audioTakes.end()));
            lastCompletedMIDIClips.insert(lastCompletedMIDIClips.end(), std::make_move_iterator(midiTakes.begin()),
                                          std::make_move_iterator(midiTakes.end()));
            if (--pendingRecordingFinalizations == 0)
            {
                auto waiters = std::move(recordingFinalizationWaiters);
                recordingFinalizationWaiters.clear();
                for (auto& waiter : waiters) waiter();
            }
        });
    });
}

void AudioEngine::setTransportRecordingAsync(bool recording, std::function<void(bool)> completion)
{
    if (recording && projectTransitionSuspended.load(std::memory_order_acquire)) { if (completion) completion(false); return; }
    const auto generation = ++recordingRequestGeneration;
    if (!recording)
    {
        isRecordMode.store(false, std::memory_order_release);
        // Recorder ownership is authoritative, even when an external transport
        // notification has already cleared the displayed recording flag.
        auto audio = audioRecorder.detachRecordings();
        auto midi = midiRecorder.detachRecordings();
        if (audio || midi) finalizeRecordingAsync(std::move(audio), std::move(midi), projectAudioFolder, tempo);
        whenRecordingFinalized([completion = std::move(completion)] { if (completion) completion(true); });
        return;
    }
    if (isRecordMode.load()) { if (completion) completion(true); return; }
    auto begin = [this, alive = deferredCallbacks.token(), generation, completion = std::move(completion)](bool granted) mutable {
        if (!MessageThreadLifetime::accepts(alive)) return;
        if (!granted || generation != recordingRequestGeneration) { if (completion) completion(false); return; }
        prepareRecordingAsync(false, {}, generation, std::move(completion), {});
    };
    if (deviceStartupMode != DeviceStartup::offline && recordingRequiresAudioInput())
        requestAudioInputAccess(std::move(begin));
    else begin(true);
}

void AudioEngine::startPreparedRecordingAsync(std::function<void(bool)> completion, std::function<bool()> isCurrentRequest)
{
    if (projectTransitionSuspended.load(std::memory_order_acquire)) { if (completion) completion(false); return; }
    const auto generation = ++recordingRequestGeneration;
    auto begin = [this, alive = deferredCallbacks.token(), generation, completion = std::move(completion),
                  isCurrentRequest = std::move(isCurrentRequest)](bool granted) mutable {
        if (!MessageThreadLifetime::accepts(alive)) return;
        if (!granted || generation != recordingRequestGeneration) { if (completion) completion(false); return; }
        prepareRecordingAsync(true, {}, generation, std::move(completion), std::move(isCurrentRequest));
    };
    if (deviceStartupMode != DeviceStartup::offline && recordingRequiresAudioInput())
        requestAudioInputAccess(std::move(begin));
    else begin(true);
}

void AudioEngine::setTransportPositionAsync(double seconds, std::function<void(bool)> completion,
                                           std::function<bool()> isCurrentRequest)
{
    if (!std::isfinite(seconds) || static_cast<long double>(juce::jmax(0.0, seconds))
        * juce::jmax(1.0, currentSampleRate) >= static_cast<long double>(std::numeric_limits<juce::int64>::max())
        || (isCurrentRequest && !isCurrentRequest()))
    { if (completion) completion(false); return; }
    seconds = juce::jmax(0.0, seconds);
    if (recordCycleEnd.load(std::memory_order_acquire) > 0 && isRecordMode.load())
    { if (completion) completion(false); return; }
    const auto generation = ++recordingRequestGeneration;
    const bool rollover = isPlaying.load() && isRecordMode.load() && isLooping.load()
        && seconds * currentSampleRate < static_cast<double>(currentSamplePosition.load() - juce::jmax(1, currentBlockSize));
    if (rollover)
        prepareRecordingAsync(false, seconds, generation, std::move(completion), std::move(isCurrentRequest));
    else
    {
        setTransportPositionInternal(seconds, false);
        if (completion) completion(true);
    }
}

void AudioEngine::prepareRecordingAsync(bool startTransport, std::optional<double> rolloverPosition,
                                       uint64 generation, std::function<void(bool)> completion,
                                       std::function<bool()> isCurrentRequest)
{
    if (isRendering.load(std::memory_order_acquire)
        || generation != recordingRequestGeneration || (isCurrentRequest && !isCurrentRequest())
        || recordingDeviceInterrupted.load() || (startTransport && (isPlaying.load() || isRecordMode.load())))
    { if (completion) completion(false); return; }
    struct Target {
        juce::String id, midiInput;
        TrackType type;
        int inputStart, channels;
        bool operator==(const Target& other) const {
            return id == other.id && midiInput == other.midiInput && type == other.type
                && inputStart == other.inputStart && channels == other.channels;
        }
    };
    const auto snapshotTargets = [this] {
        std::vector<Target> targets;
        for (const auto& [id, track] : trackMap)
            if (track && track->getRecordArmed())
                targets.push_back({ id, track->getMIDIInputDevice(), track->getTrackType(),
                                    track->getInputStartChannel(), track->getInputChannelCount() });
        return targets;
    };
    const auto targets = snapshotTargets();
    if (targets.empty()) { if (completion) completion(false); return; }
    // Validate the actual driver mask, not the requested setup. Drivers may
    // open fewer channels. Reject the whole take before creating any files,
    // then recheck on the message thread before publishing prepared writers.
    const auto routesAvailable = [this](const std::vector<Target>& armed) {
        if (deviceStartupMode == DeviceStartup::offline) return true;
        const auto* device = deviceManager.getCurrentAudioDevice();
        const auto activeInputs = device ? device->getActiveInputChannels() : juce::BigInteger{};
        for (const auto& target : armed)
        {
            if (target.type != TrackType::Audio
                || AudioDeviceConfiguration::canRecordInputRange(activeInputs, target.inputStart, target.channels))
                continue;
            juce::Logger::writeToLog("Recording did not start. Track " + target.id
                + " requires " + juce::String(target.channels) + " channel(s) from input "
                + juce::String(static_cast<juce::int64>(target.inputStart) + 1)
                + ". Enable inputs from 1 through the last required channel or change the track input.");
            return false;
        }
        return true;
    };
    if (!routesAvailable(targets)) { if (completion) completion(false); return; }
    const auto folder = rolloverPosition ? projectAudioFolder : (probeRecordingDirectory != juce::File()
        ? probeRecordingDirectory : getPreferredAppDataDirectory().getChildFile("Audio"));
    const auto rate = currentSampleRate;
    const auto deviceGeneration = audioDeviceSetupGeneration.load();
    const auto startingPosition = getTransportPosition();
    const bool wasPlaying = isPlaying.load();
    const bool wasRecording = isRecordMode.load();
    std::vector<AudioRecorder::StartRequest> requests;
    for (const auto& target : targets)
        if (target.type != TrackType::MIDI && target.type != TrackType::Instrument)
            requests.push_back({ target.id, folder.getChildFile("Track_" + target.id + "_Take_"
                + juce::Uuid().toString() + ".wav"), rate, target.channels, rolloverPosition.value_or(startingPosition) });
    recordingOperations.addJob([this, alive = deferredCallbacks.token(), generation, startTransport, rolloverPosition,
                                targets, snapshotTargets, routesAvailable, folder, rate, deviceGeneration, startingPosition, wasPlaying, wasRecording,
                                requests = std::move(requests), completion = std::move(completion),
                                isCurrentRequest = std::move(isCurrentRequest), probe = recordingPreparationProbe]() mutable {
        if (probe) probe();
        const auto ready = prepareRecordingDirectory(folder);
        const auto prepared = ready.wasOk() ? audioRecorder.prepareRecordingBatch(requests) : 0;
        juce::MessageManager::callAsync([this, alive, generation, startTransport, rolloverPosition,
                                        targets, snapshotTargets, routesAvailable, folder, rate, deviceGeneration, startingPosition, wasPlaying, wasRecording,
                                        prepared, completion = std::move(completion), isCurrentRequest = std::move(isCurrentRequest)]() mutable {
            if (!MessageThreadLifetime::accepts(alive)) return; // Registry retains writers until joined destruction.
            // Freeze and export can acquire the processors while writers are
            // preparing. Their callbacks do not capture input, so no recording
            // may be published until the live graph is restored.
            const bool valid = prepared != 0 && !isRendering.load(std::memory_order_acquire)
                && generation == recordingRequestGeneration
                && (!isCurrentRequest || isCurrentRequest()) && !recordingDeviceInterrupted.load()
                && deviceGeneration == audioDeviceSetupGeneration.load() && rate == currentSampleRate
                && isPlaying.load() == wasPlaying && isRecordMode.load() == wasRecording
                && (wasPlaying || getTransportPosition() == startingPosition) && targets == snapshotTargets()
                && (!rolloverPosition || isLooping.load()) && routesAvailable(targets);
            if (!valid)
            {
                if (prepared != 0) recordingOperations.addJob([this, prepared] { audioRecorder.discardPreparedBatch(prepared); });
                if (completion) completion(false);
                return;
            }
            // Driver device opening remains a control-side operation. All take
            // files, recovery headers and large audio buffers are already ready.
            std::vector<juce::String> midiIds;
            for (const auto& target : targets)
                if (target.type == TrackType::MIDI || target.type == TrackType::Instrument)
                {
                    midiIds.push_back(target.id);
                    if (!rolloverPosition && midiManager && deviceStartupMode != DeviceStartup::offline)
                    {
                        if (target.midiInput.isNotEmpty()) midiManager->openDevice(target.midiInput);
                        else for (const auto& input : midiManager->getAvailableDevices()) midiManager->openDevice(input);
                    }
                }
            const auto start = rolloverPosition.value_or(getTransportPosition());
            const auto previousCaptureGeneration = recordingCaptureGeneration.load(std::memory_order_relaxed);
            recordingCaptureGeneration.store(previousCaptureGeneration + 1, std::memory_order_release);
            bool published = false;
            auto retiredAudio = audioRecorder.publishPreparedBatch(prepared, published,
                punchEnabled.load() ? juce::jmax(start, punchStartTime.load()) : start, true, previousCaptureGeneration + 2);
            if (!published)
            {
                recordingCaptureGeneration.store(previousCaptureGeneration, std::memory_order_release);
                if (completion) completion(false);
                return;
            }
            MIDIRecorder::Pending retiredMidi;
            if (rolloverPosition) retiredMidi = midiRecorder.detachForRollover(midiIds, rate, start);
            else
            {
                retiredMidi = midiRecorder.detachRecordings();
                for (const auto& id : midiIds) { midiRecorder.startRecording(id, rate); midiRecorder.setRecordingStartTime(id, start); }
            }
            projectAudioFolder = folder;
            if (rolloverPosition)
            {
                ++loopTakeCounter;
                setTransportPositionInternal(start, false);
                finalizeRecordingAsync(std::move(retiredAudio), std::move(retiredMidi), folder, tempo);
            }
            else
            {
                loopTakeCounter = 0;
                if (retiredAudio || retiredMidi) finalizeRecordingAsync(std::move(retiredAudio), std::move(retiredMidi), folder, tempo);
                // No previous takes on a fresh publication; never clear results
                // from an older Stop that the frontend has not collected yet.
                recordCycleStart.store(requestedRecordingCycle.start, std::memory_order_relaxed);
                recordCycleCaptureLength.store(requestedRecordingCycle.captureEnd - requestedRecordingCycle.captureStart, std::memory_order_relaxed);
                recordCycleEnd.store(requestedRecordingCycle.end, std::memory_order_release);
                recordingCaptureGeneration.store(previousCaptureGeneration + 2, std::memory_order_release);
                isRecordMode.store(true, std::memory_order_release);
                if (startTransport) setTransportPlaying(true);
            }
            recordingCaptureGeneration.store(previousCaptureGeneration + 2, std::memory_order_release);
            if (completion) completion(true);
        });
    });
}

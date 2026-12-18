// Included inside runPreparedRecordingStartRegression; deterministic stalls,
// not deadline measurements. No physical device or visible app is opened.
    {
        using AudioDeviceConfiguration::canRecordInputRange;
        juce::BigInteger activeMask;
        activeMask.setRange(0, 5, true);
        check("record_input_routes_accept_five_channel_session",
              canRecordInputRange(activeMask, 0, 1) && canRecordInputRange(activeMask, 1, 1)
              && canRecordInputRange(activeMask, 2, 2) && canRecordInputRange(activeMask, 4, 1),
              "Mono guitar and bass, stereo drums and mono vocal map to active inputs 1 through 5.");
        activeMask.clearBit(4);
        const bool missingVocal = !canRecordInputRange(activeMask, 4, 1) && canRecordInputRange(activeMask, 2, 2);
        activeMask.clearBit(3);
        check("record_input_routes_reject_missing_mono_or_half_stereo",
              missingVocal && !canRecordInputRange(activeMask, 2, 2) && canRecordInputRange(activeMask, 2, 1),
              "A missing vocal or right drum channel rejects the route while the last available mono input stays usable.");
        activeMask.setRange(3, 3, true);
        activeMask.clearBit(1);
        check("record_input_routes_reject_packed_holes_and_invalid_ranges",
              canRecordInputRange(activeMask, 0, 1) && !canRecordInputRange(activeMask, 2, 2)
              && !canRecordInputRange(activeMask, 4, 1) && !canRecordInputRange({}, 0, 1)
              && !canRecordInputRange(activeMask, -1, 1) && !canRecordInputRange(activeMask, 0, 0)
              && !canRecordInputRange(activeMask, std::numeric_limits<int>::max(), 2),
              "A gap before a physical input changes its callback slot even when enough other channels are active.");
    }
    struct RecordingGate {
        juce::WaitableEvent entered, release;
        void wait() { entered.signal(); release.wait(5000); }
    };
    const auto heartbeat = [&](const std::function<bool()>& condition) {
        auto beat = std::make_shared<bool>(false);
        juce::MessageManager::callAsync([beat] { *beat = true; });
        return pumpUntil([&] { return *beat; }) && condition();
    };
    engine->setProbeRecordingDirectory(outputDirectory.getChildFile("async-lifecycle"));
    engine->setTransportPosition(4.0);
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool replied = false, accepted = true;
        engine->startPreparedRecordingAsync([&](bool success) { replied = true; accepted = success; });
        const bool entered = gate->entered.wait(1000);
        for (int block = 0; block < 32; ++block) callback();
        const bool responsive = heartbeat([&] { return !replied && !engine->isTransportPlaying()
            && !engine->isTransportRecording() && engine->getTransportPosition() == 4.0; });
        engine->setTransportRecordingAsync(false, {}); // Cancel while worker is still held.
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied; });
        check("record_preparation_disk_stall_keeps_ui_and_stop_responsive", entered && responsive && finished && !accepted
            && !engine->isTransportPlaying() && !engine->isTransportRecording(),
            "Blocked worker leaves stopped cursor unchanged, dispatches a UI heartbeat and obeys Stop before publication.");
        engine->recordingPreparationProbe = {};
    }
    {
        engine->isRendering.store(true);
        bool replied = false, accepted = true;
        engine->setTransportRecordingAsync(true, [&](bool success) { replied = true; accepted = success; });
        const bool finished = pumpUntil([&] { return replied; });
        engine->isRendering.store(false);
        check("record_punch_rejected_while_rendering", finished && !accepted && !engine->isTransportRecording(),
              "A rolling record request cannot start a take while freeze or export owns the graph.");
    }
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool replied = false, accepted = true;
        engine->startPreparedRecordingAsync([&](bool success) { replied = true; accepted = success; });
        const bool entered = gate->entered.wait(1000);
        engine->isRendering.store(true);
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied; });
        engine->isRendering.store(false);
        engine->recordingPreparationProbe = {};
        check("record_preparation_rejects_new_render", entered && finished && !accepted
            && !engine->isTransportRecording() && !engine->isTransportPlaying() && !engine->audioRecorder.isRecording(trackId),
            "A freeze that acquires the graph during preparation prevents publication of the prepared take.");
    }
    for (const bool deviceChange : { false, true })
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool replied = false, accepted = true;
        engine->startPreparedRecordingAsync([&](bool success) { replied = true; accepted = success; });
        const bool entered = gate->entered.wait(1000);
        if (deviceChange) engine->audioDeviceSetupGeneration.fetch_add(1);
        else engine->setTrackInputChannels(trackId, 1, 1);
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied; });
        check(deviceChange ? "record_preparation_rejects_changed_device" : "record_preparation_rejects_changed_track_input",
            entered && finished && !accepted && !engine->isTransportRecording(),
            "Prepared writer cannot publish against a different device generation or armed input configuration.");
        engine->recordingPreparationProbe = {};
        engine->setTrackInputChannels(trackId, 0, 2);
    }
    const auto midiTrack = engine->addTrack("async-midi", "midi");
    engine->setTrackRecordArm(midiTrack, true);
    bool accepted = false;
    startPrepared([&](bool success) { accepted = success; });
    for (int block = 0; block < 64; ++block) callback();
    engine->midiRecorder.recordEvent(midiTrack, 4.004, juce::MidiMessage::noteOff(1, 60));
    engine->midiRecorder.recordEvent(midiTrack, 4.001, juce::MidiMessage::noteOn(1, 60, static_cast<juce::uint8>(100)));
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingFinalizationProbe = [gate] { gate->wait(); };
        bool stopped = false, consumedReady = false;
        engine->setTransportPlaying(false);
        engine->setTransportRecordingAsync(false, [&](bool success) { stopped = success; });
        engine->whenRecordingFinalized([&] { consumedReady = true; });
        const bool entered = gate->entered.wait(1000);
        const bool responsive = heartbeat([&] { return !stopped && !consumedReady && !engine->isTransportRecording()
            && !engine->audioRecorder.isRecording(trackId) && !engine->midiRecorder.isRecording(midiTrack); });
        for (int block = 0; block < 32; ++block) callback();
        gate->release.signal();
        const bool finished = pumpUntil([&] { return stopped && consumedReady; });
        auto audioTakes = engine->getLastCompletedClips();
        auto midiTakes = engine->getLastCompletedMIDIClips();
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(audioTakes.size() == 1 ? formats.createReaderFor(audioTakes[0].file) : nullptr);
        juce::AudioBuffer<float> recorded(2, 512);
        bool exact = reader && reader->lengthInSamples == 512 && reader->read(&recorded, 0, 512, 0, true, true);
        for (int channel = 0; channel < 2 && exact; ++channel)
            for (int sample = 0; sample < 512; ++sample)
                exact &= std::abs(recorded.getSample(channel, sample) - input.getSample(channel, sample % 8)) <= 1.0f / 32768.0f;
        check("record_finalization_disk_stall_detaches_immediately_and_drains_exact_pcm",
            accepted && entered && responsive && finished && exact && audioTakes[0].startTime == 4.0,
            "Stop disables capture and dispatches UI events while held; completed-take barrier waits for all 512 frames and a readable WAV.");
        juce::MidiFile midiFile;
        auto stream = midiTakes.size() == 1 ? midiTakes[0].midiFile.createInputStream() : nullptr;
        check("record_finalization_exports_sorted_midi_before_reply", finished && midiTakes.size() == 1
            && midiTakes[0].events.size() == 2 && midiTakes[0].events[0].message.isNoteOn()
            && midiTakes[0].events[1].message.isNoteOff() && stream && midiFile.readFrom(*stream),
            "Out-of-order capture is sorted and exported on the worker before completed MIDI is exposed.");
        engine->recordingFinalizationProbe = {};
    }
    engine->setTrackRecordArm(midiTrack, false);
    engine->setTransportPosition(6.0);
    startPrepared([&](bool success) { accepted = success; });
    for (int block = 0; block < 32; ++block) callback();
    engine->isLooping.store(true);
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool wrapped = false, replied = false;
        engine->setTransportPositionAsync(6.0, [&](bool success) { wrapped = success; replied = true; });
        const bool entered = gate->entered.wait(1000);
        for (int block = 0; block < 32; ++block) callback();
        const bool responsive = heartbeat([&] { return !replied && engine->isTransportRecording(); });
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied; });
        for (int block = 0; block < 16; ++block) callback();
        engine->setTransportPlaying(false);
        bool stopped = false;
        engine->setTransportRecordingAsync(false, [&](bool success) { stopped = success; });
        const bool finalized = pumpUntil([&] { return stopped; });
        const auto takes = engine->getLastCompletedClips();
        check("record_loop_prepares_without_blocking_or_losing_prior_take", accepted && entered && responsive && finished
            && wrapped && finalized && takes.size() == 2 && std::abs(takes[0].duration * 48000 - 512) < 0.5
            && std::abs(takes[1].duration * 48000 - 128) < 0.5,
            "Old take continues during held replacement preparation; both prior and replacement takes finish before Stop replies. Sample-exact loop boundary not asserted.");
        engine->recordingPreparationProbe = {};
    }
    engine->isLooping.store(false);
    engine->removeTrack(midiTrack);

    engine->setTransportPosition(7.0);
    startPrepared([&](bool success) { accepted = success; });
    callback();
    engine->isLooping.store(true);
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool wrapped = true, replied = false, stopped = false;
        engine->setTransportPositionAsync(0.0, [&](bool success) { wrapped = success; replied = true; });
        const bool entered = gate->entered.wait(1000);
        engine->setTransportPlaying(false);
        engine->setTransportRecordingAsync(false, [&](bool success) { stopped = success; });
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied && stopped; });
        const auto takes = engine->getLastCompletedClips();
        check("record_loop_pending_replacement_cannot_override_stop", accepted && entered && finished && !wrapped
            && !engine->isTransportRecording() && !engine->isTransportPlaying() && engine->getTransportPosition() > 7.0
            && takes.size() == 1 && std::abs(takes[0].duration * 48000 - 8) < 0.5,
            "Stop invalidates an in-flight loop replacement and finalizes the original take without accepting a late seek.");
        engine->recordingPreparationProbe = {};
    }
    engine->isLooping.store(false);
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->recordingPreparationProbe = [gate] { gate->wait(); };
        bool replied = false, started = true;
        engine->startPreparedRecordingAsync([&](bool success) { replied = true; started = success; });
        const bool entered = gate->entered.wait(1000);
        // Removing and recreating the SAME ID must not make stale targets valid.
        engine->removeTrack(trackId);
        engine->addTrack(trackId, "audio");
        engine->setTrackInputChannels(trackId, 0, 2);
        engine->setTrackRecordArm(trackId, true);
        gate->release.signal();
        const bool finished = pumpUntil([&] { return replied; });
        check("record_preparation_rejects_retired_track_id_reuse", entered && finished && !started,
            "Removing a track invalidates pending publication even when its replacement has identical ID and inputs.");
        engine->recordingPreparationProbe = {};
    }
    {
        auto gate = std::make_shared<RecordingGate>();
        engine->setTransportPosition(9.0);
        startPrepared([&](bool success) { accepted = success; });
        callback();
        engine->recordingFinalizationProbe = [gate] { gate->wait(); };
        engine->setTransportPlaying(false);
        bool stopped = false, restarted = false, startReplied = false;
        engine->setTransportRecordingAsync(false, [&](bool success) { stopped = success; });
        const bool entered = gate->entered.wait(1000);
        engine->recordingFinalizationProbe = {};
        engine->startPreparedRecordingAsync([&](bool success) { restarted = success; startReplied = true; });
        const bool responsive = heartbeat([&] { return !stopped && !startReplied; });
        gate->release.signal();
        const bool finished = pumpUntil([&] { return stopped && startReplied; });
        callback();
        engine->setTransportPlaying(false);
        bool finalStop = false;
        engine->setTransportRecordingAsync(false, [&](bool success) { finalStop = success; });
        const bool finalized = pumpUntil([&] { return finalStop; });
        const auto takes = engine->getLastCompletedClips();
        check("record_restart_retains_unconsumed_finalized_takes", accepted && entered && responsive && finished && restarted
            && finalized && takes.size() == 2 && takes[0].file != takes[1].file
            && std::abs(takes[0].duration * 48000 - 8) < 0.5 && std::abs(takes[1].duration * 48000 - 8) < 0.5,
            "A new start queued behind a slow Stop does not clear its predecessor's unconsumed result or reuse its output file.");
    }
    {
        engine->setTransportPosition(10.0);
        startPrepared([&](bool success) { accepted = success; });
        callback();
        engine->setTransportPlaying(false);
        engine->isRecordMode.store(false); // External transport state can arrive before Stop.
        bool stopped = false;
        engine->setTransportRecordingAsync(false, [&](bool success) { stopped = success; });
        const bool finalized = pumpUntil([&] { return stopped; });
        const auto takes = engine->getLastCompletedClips();
        check("record_stop_finalizes_owned_take_after_transport_flag_clear", accepted && finalized
            && !engine->audioRecorder.isRecording(trackId) && takes.size() == 1
            && std::abs(takes[0].duration * 48000 - 8) < 0.5,
            "Stop detaches actual recorder ownership even if another transport notification has already cleared record mode.");
    }
    {
        auto closing = std::make_unique<AudioEngine>(DeviceStartup::offline);
        closing->setRealtimeTrackWorkerCount(0);
        closing->audioDeviceAboutToStart(&device);
        const auto closingTrack = closing->addTrack("closing-audio", "audio");
        const auto closingMidi = closing->addTrack("closing-midi", "midi");
        closing->setTrackInputChannels(closingTrack, 0, 2);
        closing->setTrackRecordArm(closingTrack, true);
        closing->setTrackRecordArm(closingMidi, true);
        const auto folder = outputDirectory.getChildFile("async-close");
        closing->setProbeRecordingDirectory(folder);
        closing->setTransportRecording(true); // Prepare this ownership fixture synchronously.
        closing->setTransportPlaying(true);
        closing->audioDeviceIOCallbackWithContext(inputs, 2, outputs, 2, 8, {});
        closing->midiRecorder.recordEvent(closingMidi, 0, juce::MidiMessage::noteOn(1, 64, static_cast<juce::uint8>(100)));
        closing->midiRecorder.recordEvent(closingMidi, 0.1, juce::MidiMessage::noteOff(1, 64));
        auto gate = std::make_shared<RecordingGate>();
        auto replied = std::make_shared<bool>(false);
        closing->recordingFinalizationProbe = [gate] { gate->wait(); };
        closing->setTransportPlaying(false);
        closing->setTransportRecordingAsync(false, [replied](bool) { *replied = true; });
        const bool entered = gate->entered.wait(1000);
        std::thread release([gate] { juce::Thread::sleep(20); gate->release.signal(); });
        closing.reset(); // Must join export/drain before destroying recorder dependencies.
        release.join();
        juce::MessageManager::getInstance()->runDispatchLoopUntil(5);
        const auto audioFiles = folder.findChildFiles(juce::File::findFiles, false, "*.wav");
        const auto midiFiles = folder.findChildFiles(juce::File::findFiles, false, "*.mid");
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(audioFiles.size() == 1 ? formats.createReaderFor(audioFiles[0]) : nullptr);
        juce::MidiFile midiFile;
        auto stream = midiFiles.size() == 1 ? midiFiles[0].createInputStream() : nullptr;
        check("record_shutdown_joins_finalization_without_late_owner_callback", entered && !*replied && reader
            && reader->lengthInSamples == 8 && stream && midiFile.readFrom(*stream),
            "Closing while finalization is held waits for WAV drain and MIDI export; queued UI completions cannot touch the destroyed engine.");
    }

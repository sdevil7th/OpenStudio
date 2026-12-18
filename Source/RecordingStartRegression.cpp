#include "AudioEngine.h"
#include "AudioDeviceConfigurationRegression.h"
#include <algorithm>
#include <cmath>
#include <thread>

#if JUCE_DEBUG
// Explicit opt-in hardware probe. Only the named MIDI input is opened. No
// audio driver, project, saved settings or MIDI output is involved.
bool AudioEngine::runMIDIReconnectProbe(const juce::String& inputName, const juce::File& directory)
{
    if (directory.exists() || !directory.createDirectory()) return false;
    auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
    engine->setRealtimeTrackWorkerCount(0);
    AudioDeviceConfigurationRegression::Device clock("MIDI probe", "Silent clock",
        std::make_shared<AudioDeviceConfigurationRegression::OpenMode>(AudioDeviceConfigurationRegression::OpenMode::normal));
    clock.open({}, juce::BigInteger(3), 48000.0, 256);
    engine->audioDeviceAboutToStart(&clock);
    if (!engine->setProbeRecordingDirectory(directory)) return false;
    const auto id = engine->addTrack("kit", "midi");
    engine->setTrackMIDIInput(id, inputName, 0);
    engine->setTrackRecordArm(id, true);
    engine->setTransportPlaying(true);
    engine->setTransportRecording(true);
    if (!engine->isTransportRecording()) return false;

    std::atomic<int> notes { 0 };
    MIDIManager port(true);
    port.setMessageCallback([&](const auto& name, int channel, const auto& message) {
        if (name != inputName) return;
        engine->handleMIDIMessage(name, channel, message);
        if (message.isNoteOn()) ++notes;
    });
    port.openDevice(inputName);
    const auto started = juce::Time::getMillisecondCounterHiRes();
    const auto status = directory.getChildFile("status.json");
    int before = 0, after = 0, lastNotes = -1;
    bool seen = false, removed = false, rebound = false, firstMeter = false, secondMeter = false;
    double finish = 0.0;
    juce::String lastPhase;
    auto publish = [&](const juce::String& phase) {
        auto* result = new juce::DynamicObject();
        result->setProperty("phase", phase);
        result->setProperty("notesBefore", before);
        result->setProperty("notesAfter", after);
        result->setProperty("meterBefore", firstMeter);
        result->setProperty("meterAfter", secondMeter);
        result->setProperty("disconnected", removed);
        result->setProperty("reconnected", rebound);
        status.replaceWithText(juce::JSON::toString(juce::var(result)));
        lastPhase = phase;
    };
    for (;;)
    {
        const double elapsed = juce::Time::getMillisecondCounterHiRes() - started;
        engine->currentSamplePosition.store(std::llround(elapsed * 48.0));
        const bool open = port.getOpenDevices().contains(inputName);
        const int hits = notes.load();
        if (open) seen = true;
        if (seen && !open && before > 0) removed = true;
        if (removed && open) rebound = true;
        const bool meter = engine->trackMap.at(id)->getMIDIInputActivityLevel() > 0.0f;
        if (!removed) { before = hits; firstMeter |= meter && hits > 0; }
        if (rebound) { after = hits - before; secondMeter |= meter && after > 0; }
        const juce::String phase = !open ? (removed ? "reconnect" : "waiting-for-device")
            : rebound ? (secondMeter ? "finishing" : "play-after")
                      : firstMeter ? "unplug" : "play-before";
        if (phase != lastPhase || hits != lastNotes) publish(phase);
        lastNotes = hits;
        if (secondMeter && finish == 0.0) finish = elapsed + 1500.0;
        if ((finish > 0.0 && elapsed >= finish) || elapsed > 600000.0 || directory.getChildFile("stop").existsAsFile())
            break;
        juce::MessageManager::getInstance()->runDispatchLoopUntil(5);
    }
    port.closeAllDevices();
    engine->setTransportPlaying(false);
    engine->setTransportRecording(false);
    const auto takes = engine->getLastCompletedMIDIClips();
    int decoded = 0;
    if (takes.size() == 1)
    {
        juce::FileInputStream stream(takes.front().midiFile);
        juce::MidiFile file;
        if (stream.openedOk() && file.readFrom(stream) && file.getNumTracks() == 1)
            for (auto* event : *file.getTrack(0)) decoded += event->message.isNoteOn() ? 1 : 0;
    }
    const bool ok = firstMeter && secondMeter && before > 0 && after > 0 && decoded == before + after;
    publish(ok ? "pass" : "fail");
    engine->audioDeviceStopped();
    return ok;
}
#endif

juce::var AudioEngine::runPreparedRecordingStartRegression(const juce::File& outputDirectory)
{
    auto* result = new juce::DynamicObject();
    juce::Array<juce::var> checks;
    const auto check = [&](const char* id, bool pass, const juce::String& detail) {
        auto* item = new juce::DynamicObject();
        item->setProperty("id", id); item->setProperty("pass", pass); item->setProperty("detail", detail);
        checks.add(item);
    };
    auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
    engine->setRealtimeTrackWorkerCount(0);
    AudioDeviceConfigurationRegression::Device device("Offline recording fixture", "Synthetic PCM",
        std::make_shared<AudioDeviceConfigurationRegression::OpenMode>(AudioDeviceConfigurationRegression::OpenMode::normal));
    device.open(juce::BigInteger(3), juce::BigInteger(3), 48000.0, 8);
    engine->audioDeviceAboutToStart(&device); // Simulated descriptor only; no manager/device registration.
    const auto trackId = engine->addTrack("prepared-recording-fixture", "audio");
    engine->setTrackInputChannels(trackId, 0, 2);
    engine->setTrackRecordArm(trackId, true);
    juce::AudioBuffer<float> input(2, 256), output(2, 256);
    input.clear(); input.setSample(0, 0, 0.5f); input.setSample(1, 0, -0.25f);
    const float* inputs[] { input.getReadPointer(0), input.getReadPointer(1) };
    float* outputs[] { output.getWritePointer(0), output.getWritePointer(1) };
    const auto callback = [&] {
        engine->audioDeviceIOCallbackWithContext(inputs, 2, outputs, 2, 8, {});
    };
    const auto pumpUntil = [](const std::function<bool()>& done) {
        const auto deadline = juce::Time::getMillisecondCounterHiRes() + 5000.0;
        while (!done() && juce::Time::getMillisecondCounterHiRes() < deadline)
            juce::MessageManager::getInstance()->runDispatchLoopUntil(2);
        return done();
    };
    const auto startPrepared = [&](std::function<void(bool)> completed, std::function<bool()> guard = {}) {
        // Heap ownership keeps a delayed reply safe even on a fixture timeout.
        auto replied = std::make_shared<bool>(false);
        auto accepted = std::make_shared<bool>(false);
        engine->startPreparedRecordingAsync([replied, accepted](bool success) { *accepted = success; *replied = true; }, std::move(guard));
        const bool finished = pumpUntil([&] { return *replied; });
        completed(finished && *accepted);
    };
    callback();
    const auto left = output.getSample(0, 0), right = output.getSample(1, 0);
    check("arm_alone_monitors_stereo_while_stopped", left > 0.0f && right < 0.0f,
          "Record arm alone routes the two live inputs to their respective master channels.");
    engine->setTrackInputMonitoring(trackId, true);
    callback();
    check("arm_and_monitor_route_input_once", output.getSample(0, 0) == left && output.getSample(1, 0) == right,
          "An explicitly monitored and armed input has the same gain as arm alone.");
    engine->setTrackRecordArm(trackId, false);
    callback();
    check("explicit_monitor_auditions_disarmed_input", output.getMagnitude(0, 8) > 0.0f,
          "Explicit monitoring can audition the input while disarmed.");
    engine->setTrackInputMonitoring(trackId, false);
    callback();
    check("disarmed_unmonitored_input_is_silent", output.getMagnitude(0, 8) == 0.0f,
          "Disarming a track without explicit monitoring removes the live return.");
    engine->setTrackRecordArm(trackId, true);
    engine->setTrackMute(trackId, true);
    callback();
    check("muted_armed_input_is_silent", output.getMagnitude(0, 8) == 0.0f,
          "Mute suppresses the software return of an armed track.");
    engine->setTrackMute(trackId, false);
    engine->setTrackInputChannels(trackId, 0, 1);
    callback();
    check("arm_alone_monitors_mono_in_centre", output.getSample(0, 0) > 0.0f
          && std::abs(output.getSample(0, 0) - output.getSample(1, 0)) < 1.0e-6f,
          "The armed mono guitar reaches both sides of the master.");
    engine->setTrackInputChannels(trackId, 0, 2);
    const auto monitored = engine->trackMap.at(trackId);
    bool acceptedOff = false;
    engine->setTrackInputMonitoringAsync(trackId, false, [&](bool ok) { acceptedOff = ok; }, true);
    for (int block = 0; block < 512; ++block) callback();
    check("automatic_monitor_can_silence_this_arm", acceptedOff && monitored->getRecordArmed()
          && output.getMagnitude(0, 8) == 0.0f && monitored->getDisplayMeterLevel() == 0.5f,
          "The headphones switch silences the live return while preserving arm and dry metering.");
    monitored->currentRMS.store(0.75f);
    monitored->clipLatched.store(true);
    monitored->updateDryInputMeter(inputs, 1, 0, 2, 8);
    check("incomplete_dry_route_never_displays_playback", monitored->getDisplayMeterLevel() == 0.0f
          && !monitored->isClipLatched(), "An unavailable stereo input cannot display playback or its clipping latch.");
    monitored->resetClipLatch();
    input.setSample(0, 0, 1.0f);
    for (int block = 0; block < 512; ++block) callback();
    const bool clippedInput = monitored->isClipLatched();
    input.setSample(0, 0, 0.5f);
    engine->setTrackRecordArm(trackId, false);
    engine->setTrackRecordArm(trackId, true);
    callback();
    check("rearm_restores_monitor_and_output_meter", clippedInput && !monitored->isClipLatched()
          && !monitored->getMonitorAutoOff() && output.getSample(0, 0) == left && output.getSample(1, 0) == right,
          "A new arm returns to automatic monitoring without inheriting dry input clipping.");
    const bool manual = engine->getAudioMonitoringMode() == "automatic"
        && !engine->setAudioMonitoringMode("unknown") && engine->setAudioMonitoringMode("manual");
    for (int block = 0; block < 512; ++block) callback();
    check("manual_arm_meters_without_return", manual && output.getMagnitude(0, 8) == 0.0f
          && engine->trackMap.at(trackId)->getDisplayMeterLevel() == 0.5f,
          "Manual monitoring keeps the armed input meter active without a speaker return.");
    engine->setTrackInputMonitoring(trackId, true);
    callback();
    check("manual_monitor_matches_automatic", output.getSample(0, 0) == left && output.getSample(1, 0) == right,
          "The manual Monitor switch routes the same stereo signal as automatic arming.");
    const bool direct = engine->setAudioMonitoringMode("direct");
    for (int block = 0; block < 512; ++block) callback();
    check("direct_suppresses_explicit_return", direct && output.getMagnitude(0, 8) == 0.0f
          && engine->trackMap.at(trackId)->getDisplayMeterLevel() == 0.5f,
          "Direct suppresses live input even with Monitor on and still meters the input.");
    engine->setAudioMonitoringMode("automatic");
    engine->setTrackInputMonitoring(trackId, false);
    for (const double start : { 0.0, 17.25 })
    {
        const auto directory = outputDirectory.getChildFile(start == 0.0 ? "prepared-start-zero" : "prepared-start-nonzero");
        engine->setProbeRecordingDirectory(directory);
        engine->setTransportPosition(start);
        int guards = 0;
        bool accepted = false, positionHeld = true;
        startPrepared([&](bool success) { accepted = success; }, [&] {
            // On the second validity check the production writer is prepared,
            // but playback is still stopped. Simulate 85ms of callback traffic.
            if (++guards == 2)
                for (int block = 0; block < 512; ++block) { callback(); positionHeld &= engine->getTransportPosition() == start; }
            return true;
        });
        callback();
        check(start == 0.0 ? "arm_alone_monitors_while_recording" : "arm_alone_monitors_nonzero_record_start",
              output.getSample(0, 0) > 0.0f && output.getSample(1, 0) < 0.0f,
              "Live stereo input remains audible when recording starts without a separate monitor command.");
        engine->setTransportPlaying(false);
        engine->setTransportRecording(false);
        const auto completed = engine->getLastCompletedClips();
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(completed.empty() ? nullptr : formats.createReaderFor(completed[0].file));
        juce::AudioBuffer<float> recorded(2, 8);
        const bool readable = reader && reader->read(&recorded, 0, 8, 0, true, true);
        const bool exactStart = accepted && guards == 2 && positionHeld && completed.size() == 1
            && completed[0].startTime == start && reader && reader->lengthInSamples == 8
            && std::abs(completed[0].duration * 48000.0 - 8.0) < 0.5;
        check(start == 0.0 ? "prepared_record_start_zero_no_missing_first_block" : "prepared_record_start_nonzero_no_stopped_capture",
              exactStart && readable && std::abs(recorded.getSample(0, 0) - 0.5f) <= 1.0f / 32768.0f
              && std::abs(recorded.getSample(1, 0) + 0.25f) <= 1.0f / 32768.0f,
              "Writers prepare with 512 stopped 8-frame callbacks; first actual 8-frame input block and exact sample-origin metadata survive.");
    }
    engine->setProbeRecordingDirectory(outputDirectory.getChildFile("prepared-start-cancelled"));
    engine->setTransportPosition(3.0);
    int guards = 0;
    bool cancelledAccepted = true;
    startPrepared([&](bool success) { cancelledAccepted = success; }, [&] { return ++guards != 2; });
    callback();
    const auto cancelledTakes = engine->getLastCompletedClips();
    check("prepared_record_start_cancel_discards_unstarted_capture",
          !cancelledAccepted && !engine->isTransportPlaying() && !engine->isTransportRecording()
          && engine->getTransportPosition() == 3.0
          && std::all_of(cancelledTakes.begin(), cancelledTakes.end(), [](const auto& take) { return take.duration == 0.0; }),
          "A superseded request after writer preparation cannot start playback or capture stopped input.");

    engine->setProbeRecordingDirectory(outputDirectory.getChildFile("prepared-start-punch"));
    engine->setTransportPosition(8.0);
    engine->setTransportPlaying(true);
    callback();
    check("arm_alone_monitors_during_playback",
          output.getSample(0, 0) > 0.0f && output.getSample(1, 0) < 0.0f,
          "An armed stereo input reaches the master during playback before punch-in.");
    const double punchPosition = engine->getTransportPosition();
    bool freshAcceptedWhilePlaying = true;
    startPrepared([&](bool success) { freshAcceptedWhilePlaying = success; });
    engine->setTransportRecording(true); // Existing rolling punch-in path.
    callback();
    engine->setTransportPlaying(false); engine->setTransportRecording(false);
    const auto punchTakes = engine->getLastCompletedClips();
    check("prepared_record_start_preserves_rolling_punch_in",
          !freshAcceptedWhilePlaying && punchTakes.size() == 1
          && std::abs(punchTakes[0].startTime - punchPosition) < 1.0 / 48000.0
          && std::abs(punchTakes[0].duration * 48000.0 - 8.0) < 0.5,
          "Fresh-start operation rejects an already rolling transport; ordinary punch-in retains its current sample cursor.");

    const auto invalidDirectory = outputDirectory.getChildFile("prepared-start-invalid-directory");
    invalidDirectory.replaceWithText("A file cannot be a recording directory.");
    engine->setProbeRecordingDirectory(invalidDirectory);
    engine->setTransportPosition(0.0);
    bool failedAccepted = true;
    startPrepared([&](bool success) { failedAccepted = success; });
    check("prepared_record_start_writer_failure_leaves_transport_stopped",
          !failedAccepted && !engine->isTransportPlaying() && !engine->isTransportRecording()
          && engine->getTransportPosition() == 0.0,
          "Writer/destination failure is reported before playback publication.");
    check("prepared_record_start_synthetic_fixture_opens_no_hardware",
          engine->deviceManager.getCurrentAudioDevice() == nullptr && engine->hardwareCallbackRegistrationCount.load() == 0,
          "AudioDeviceAboutToStart and callback calls use a synthetic descriptor and explicit PCM only.");

    {
        #include "RecordingLifecycleRegression.inc"
    }

    // Default recording must remain independent of old clips, sends, monitor
    // gain/mute and the fallback recorder lane used by a quarantined worker.
    device.open(juce::BigInteger(3), juce::BigInteger(3), 48000.0, 8);
    engine->audioDeviceAboutToStart(&device);
    const auto sourceFile = outputDirectory.getChildFile("raw-record-distinct-playback.wav");
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::OutputStream> sourceStream = sourceFile.createOutputStream();
    auto sourceWriter = wav.createWriterFor(sourceStream, juce::AudioFormatWriterOptions()
        .withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));
    juce::AudioBuffer<float> background(2, 512);
    for (int sample = 0; sample < 512; ++sample) { background.setSample(0, sample, 0.25f); background.setSample(1, sample, -0.125f); }
    const bool backgroundWritten = sourceWriter && sourceWriter->writeFromAudioSampleBuffer(background, 0, 512) && sourceWriter->flush();
    sourceWriter.reset();
    engine->playbackEngine.addClip(sourceFile, 0, 512.0 / 48000, trackId, 0, 0, 0, 0, "raw-record-old-clip");
    const auto sender = engine->addTrack("raw-record-send-fixture", "audio");
    engine->setAudioMonitoringMode("direct");
    for (int block = 0; block < 512; ++block) callback();
    const bool hadMeter = engine->trackMap.at(trackId)->getDisplayMeterLevel() > 0.0f;
    engine->setTrackSolo(sender, true);
    engine->setTrackRecordArm(trackId, false);
    callback();
    check("direct_disarm_while_excluded_by_solo_clears_meter", hadMeter
          && engine->trackMap.at(trackId)->getDisplayMeterLevel() == 0.0f,
          "Disarming a solo-excluded track clears a held hardware input peak.");
    engine->setTrackSolo(sender, false);
    engine->setTrackRecordArm(trackId, true);
    engine->playbackEngine.addClip(sourceFile, 0, 512.0 / 48000, sender, 0, 0, 0, 0, "raw-record-send-clip");
    const int send = engine->addTrackSend(sender, trackId);
    engine->setTrackSendLevel(sender, send, 0.5f);
    for (int sample = 0; sample < 256; ++sample) { input.setSample(0, sample, 0.0625f); input.setSample(1, sample, -0.03125f); }
    struct Case { const char* id; bool mono, quarantined, muted, punch; const char* mode = "automatic"; };
    int rawFixtureIndex = 0;
    for (const auto& fixture : std::initializer_list<Case> {
        { "raw_record_eight_frames_stereo_excludes_clips_and_sends", false, false, false, false },
        { "raw_record_eight_frames_mono_preserves_selected_input", true, false, false, false },
        { "raw_record_eight_frames_muted_monitor_still_captures_input", false, false, true, false },
        { "raw_record_eight_frames_punch_has_exact_sample_edges", false, false, false, true },
        { "raw_record_quarantined_lane_excludes_clips_and_sends", false, true, false, false },
        { "raw_record_quarantined_mono_preserves_selected_input", true, true, false, false },
        { "raw_record_quarantined_punch_matches_normal_lane", false, true, false, true },
        { "raw_record_manual_no_live_return", false, false, false, false, "manual" },
        { "raw_record_direct_no_live_return", false, false, false, false, "direct" } })
    {
        // Keep take filenames within the platform path budget. The descriptive
        // check ID is intentionally independent of the fixture directory name.
        engine->setProbeRecordingDirectory(outputDirectory.getChildFile("raw-input-" + juce::String(++rawFixtureIndex)));
        engine->setTrackInputChannels(trackId, fixture.mono ? 1 : 0, fixture.mono ? 1 : 2);
        engine->setTrackMute(trackId, fixture.muted);
        const bool configured = engine->setAudioMonitoringMode(fixture.mode);
        engine->setPunchRange(19.0 / 48000, 53.0 / 48000, fixture.punch);
        engine->setTransportPosition(0);
        bool accepted = false;
        startPrepared([&](bool success) { accepted = success; });
        const bool modeLocked = !engine->setAudioMonitoringMode("manual")
            && engine->getAudioMonitoringMode() == fixture.mode;
        const auto snapshot = std::atomic_load(&engine->realtimeTrackSnapshot);
        const auto entry = std::find_if(snapshot->tracks.begin(), snapshot->tracks.end(), [&](const auto& candidate) { return candidate.id == trackId; });
        for (int block = 0; block < 16; ++block)
        {
            if (fixture.quarantined && entry != snapshot->tracks.end())
            {
                if (entry->sendAccumBuffer)
                    for (int channel = 0; channel < 2; ++channel)
                        for (int sample = 0; sample < 8; ++sample)
                            entry->sendAccumBuffer->setSample(channel, sample, channel == 0 ? 0.125f : -0.0625f);
                engine->recordTrackHardwareInput(*entry, inputs, 2, 8, block * 8);
                engine->currentSamplePosition.store((block + 1) * 8);
            }
            else engine->audioDeviceIOCallbackWithContext(inputs, 2, outputs, 2, 8, {});
        }
        engine->setTransportPlaying(false); engine->setTransportRecording(false);
        const auto takes = engine->getLastCompletedClips();
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(takes.empty() ? nullptr : formats.createReaderFor(takes[0].file));
        const int expectedFrames = fixture.punch ? 34 : 128;
        const int expectedChannels = fixture.mono ? 1 : 2;
        juce::AudioBuffer<float> captured(expectedChannels, expectedFrames);
        bool exact = configured && modeLocked && accepted && backgroundWritten && send >= 0 && takes.size() == 1 && reader
            && reader->lengthInSamples == expectedFrames && static_cast<int>(reader->numChannels) == expectedChannels
            && std::abs(takes[0].startTime * 48000 - (fixture.punch ? 19 : 0)) < 0.5
            && reader->read(&captured, 0, expectedFrames, 0, true, expectedChannels > 1);
        for (int channel = 0; channel < expectedChannels && exact; ++channel)
            for (int sample = 0; sample < expectedFrames; ++sample)
                exact &= std::abs(captured.getSample(channel, sample) - input.getSample(fixture.mono ? 1 : channel, 0)) <= 1.0f / 32768.0f;
        check(fixture.id, exact, "Selected hardware PCM only; distinct existing clips and incoming sends never enter the take, with identical normal/quarantined punch bounds.");
    }
    engine->setAudioMonitoringMode("automatic");
    engine->setPunchRange(0, 0, false);
    engine->setTrackMute(trackId, false);
    engine->setTrackRecordArm(trackId, false);

    // Inject messages at the hardware callback boundary. The offline engine
    // never enumerates or opens a real drum kit, including during preparation.
    const auto kitId = engine->addTrack("kit", "midi");
    const auto kit = engine->trackMap.find(kitId);
    auto* const kitTrack = kit == engine->trackMap.end() ? nullptr : kit->second;
    const auto release = juce::MidiMessage::noteOff(10, 38);
    const auto level = [&] { return kitTrack ? static_cast<float>(engine->getMIDIInputLevels()[juce::Identifier(kitId)]) : 0.0f; };
    for (const bool omni : { false, true })
    {
        // The higher second velocity distinguishes a new peak from meter hold.
        const auto velocity = static_cast<juce::uint8>(omni ? 110 : 90);
        const auto hit = juce::MidiMessage::noteOn(10, 38, velocity);
        engine->setProbeRecordingDirectory(outputDirectory.getChildFile(omni ? "kit-omni" : "kit-selected"));
        engine->setTrackMIDIInput(kitId, omni ? "" : "TD-17", omni ? 0 : 10);
        engine->setTrackInputMonitoring(kitId, omni);
        engine->setTrackRecordArm(kitId, true);
        engine->setTransportPosition(2.0);
        bool accepted = false;
        startPrepared([&](bool success) { accepted = success; });
        callback(); // Consume pending transport and routing resets.
        if (omni)
        {
            // Clock and active sensing are not music, even on All Channels.
            engine->handleMIDIMessage("TD-17", 0, juce::MidiMessage::midiClock());
            const juce::uint8 sense = 0xfe;
            engine->handleMIDIMessage("TD-17", 0, juce::MidiMessage(&sense, 1, 0.0));
            callback();
        }
        if (!omni)
        {
            engine->handleMIDIMessage("Previous kit", 10, hit);
            engine->handleMIDIMessage("TD-17", 9, juce::MidiMessage::noteOn(9, 38, static_cast<juce::uint8>(127)));
            check("midi_kit_filters_wrong_source_and_channel", level() == 0.0f,
                  "An unrelated input or mismatched channel does not light the selected drum track.");
        }
        // Preserve a realistic gate length when writing at 480 PPQ, even if
        // the hardware timestamp uses a completely different time origin.
        const auto inject = [&](const juce::String& name, int channel, const juce::MidiMessage& message) {
            if (message.isNoteOff())
                for (int i = 0; i < 150; ++i) callback();
            engine->handleMIDIMessage(name, channel, message.withTimeStamp(32100.0));
        };
        if (omni) inject("TD-17", 10, hit);
        else check("midi_kit_rebound_input", MIDIManager::runInputReconnectRegression(inject),
                   "A simulated USB removal and busy retry rebinds the input while capture is running.");
        const bool metered = std::abs(level() - hit.getFloatVelocity()) < 1.0e-5f;
        callback();
        if (omni)
            check("midi_kit_monitor_routes_once", kitTrack && kitTrack->getLastBuiltMidiEventCount() == 1
                  && !kitTrack->hasMIDIOutputDevice(),
                  "A monitored drum hit reaches the live MIDI block once without an external output.");
        if (omni) inject("TD-17", 10, release);
        callback();
        engine->setTransportPlaying(false);
        engine->setTransportRecording(false);
        engine->setTrackRecordArm(kitId, false);
        const auto takes = engine->getLastCompletedMIDIClips();
        const bool captured = accepted && takes.size() == 1 && takes.front().trackId == kitId
            && takes.front().midiFile.existsAsFile() && takes.front().events.size() == 2
            && takes.front().events[0].message.isNoteOn() && takes.front().events[0].message.getVelocity() == velocity
            && takes.front().events[1].message.isNoteOff()
            && std::all_of(takes.front().events.begin(), takes.front().events.end(), [](const auto& event) {
                return event.message.getChannel() == 10 && event.message.getNoteNumber() == 38;
            });
        check(omni ? "midi_kit_omni_rearm_capture" : "midi_kit_selected_capture",
              metered && captured, "An armed channel 10 snare hit meters and records exactly one note pair across takes.");
        if (captured)
        {
            juce::FileInputStream stream(takes.front().midiFile);
            juce::MidiFile file;
            bool decoded = file.readFrom(stream) && file.getNumTracks() == 1;
            if (decoded)
            {
                file.convertTimestampTicksToSeconds();
                const auto* notes = file.getTrack(0);
                const auto* note = notes->getEventPointer(1);
                const auto* end = notes->getEventPointer(2);
                const auto tolerance = 60.0 / (engine->getTempo() * 480.0);
                decoded = note && end && note->message.isNoteOn() && end->message.isNoteOff()
                    && note->message.getChannel() == 10 && note->message.getNoteNumber() == 38
                    && note->message.getVelocity() == velocity
                    && std::abs(note->message.getTimeStamp() - takes.front().events[0].timestamp) <= tolerance
                    && std::abs(end->message.getTimeStamp() - takes.front().events[1].timestamp) <= tolerance;
            }
            check(omni ? "midi_kit_omni_file_timing" : "midi_kit_rebound_file_timing", decoded,
                  "Reopening the MIDI file preserves the captured note and its timing to one tick.");
        }
    }
    {
        // Pause a real preview between its batch swap and projection. New
        // input must complete during the pause and belong to the next batch.
        MIDIRecorder recorder;
        recorder.startRecording(kitId, 48000);
        recorder.setRecordingStartTime(kitId, 4.0);
        const std::array<juce::MidiMessage, 7> messages {
            juce::MidiMessage::noteOn(10, 49, static_cast<juce::uint8>(110)),
            juce::MidiMessage::aftertouchChange(10, 49, 127),
            juce::MidiMessage::aftertouchChange(10, 49, 0),
            juce::MidiMessage::channelPressureChange(10, 50),
            juce::MidiMessage::channelPressureChange(10, 0),
            juce::MidiMessage::programChange(10, 0),
            juce::MidiMessage::noteOff(10, 49, static_cast<juce::uint8>(71))
        };
        const auto write = [&](size_t index) {
            recorder.recordEvent(kitId, 4.0 + (index + 1) * 0.002, messages[index]);
        };
        write(0);
        const auto writeRemaining = [&] {
            for (size_t index = 1; index < messages.size(); ++index) write(index);
        };
#if JUCE_DEBUG
        juce::WaitableEvent previewEntered, inputFinished;
        bool progressed = false;
        std::thread driver([&] {
            if (!previewEntered.wait(3000)) return;
            writeRemaining();
            inputFinished.signal();
        });
        recorder.previewBatchProbe = [&] {
            previewEntered.signal();
            progressed = inputFinished.wait(2000);
        };
#endif
        const auto first = recorder.getLivePreviewSnapshots({ { kitId, 0, 0 } });
#if JUCE_DEBUG
        recorder.previewBatchProbe = {};
        driver.join();
        check("midi_input_continues_during_held_preview", progressed,
              "MIDI driver completed while live projection was deliberately paused.");
#else
        writeRemaining();
#endif
        const auto next = recorder.getLivePreviewSnapshots({ { kitId, first.empty() ? 0 : first[0].generation, 1 } });
        check("midi_preview_batch_preserves_held_and_released_keys",
              first.size() == 1 && first[0].activeNotes.size() == 1 && first[0].deltaEvents.size() == 1
              && next.size() == 1 && next[0].activeNotes.empty() && next[0].totalEventCount == 2
              && next[0].deltaEvents.size() == 1 && next[0].deltaEvents[0].message.isNoteOff(),
              "The note-only preview carries held state across polls and excludes pressure and program data.");
        const auto takes = recorder.stopAllRecordings(outputDirectory.getChildFile("kit-expression"), 120.0);
        const auto matches = [&](size_t index, const juce::MidiMessage& message) {
            return index < messages.size() && messages[index].getRawDataSize() == message.getRawDataSize()
                && std::memcmp(messages[index].getRawData(), message.getRawData(),
                               static_cast<size_t>(message.getRawDataSize())) == 0;
        };
        bool captured = takes.size() == 1 && takes[0].events.size() == messages.size();
        if (captured)
            for (size_t i = 0; i < messages.size(); ++i) captured &= matches(i, takes[0].events[i].message);
        juce::MidiFile file;
        auto stream = captured ? takes[0].midiFile.createInputStream() : nullptr;
        bool decoded = stream && file.readFrom(*stream) && file.getNumTracks() == 1;
        size_t decodedCount = 0;
        if (decoded)
            for (const auto* holder : *file.getTrack(0))
                if (holder->message.getChannel() != 0) decoded &= matches(decodedCount++, holder->message);
        check("midi_pressure_and_release_velocity_capture", captured && decoded && decodedCount == messages.size(),
              "All channel events and velocities survive live preview, finalization and independent MIDI file readback.");

        size_t played = 0;
        bool exact = captured && kitTrack;
        if (exact)
        {
            auto* clip = new juce::DynamicObject();
            clip->setProperty("id", "expression");
            clip->setProperty("startTime", 0.0);
            clip->setProperty("duration", 1.0);
            clip->setProperty("events", MIDIRecorder::serializeClipEvents(takes[0].events));
            const juce::Array<juce::var> clips { juce::var(clip) };
            engine->setTrackMIDIClips(kitId, juce::JSON::toString(juce::var(clips)));
            juce::MidiBuffer scheduled;
            kitTrack->buildMidiBuffer(scheduled, 0.0, 1024, 48000.0, true, false, false);
            for (const auto meta : scheduled)
                if (meta.samplePosition > 0)
                    exact &= matches(played++, meta.getMessage());
        }
        check("midi_recording_bridge_replays_pressure_and_zero_values", exact && played == messages.size(),
              "Clip JSON round-trip and playback preserve poly pressure, channel pressure, program zero and note-off velocity.");
    }
    engine->audioDeviceStopped();
    result->setProperty("checks", checks);
    result->setProperty("primaryBlockSize", 8);
    result->setProperty("sampleRate", 48000);
    result->setProperty("preparedStoppedCallbackCount", 512);
    result->setProperty("scope", "Synthetic native callbacks; electrical latency and listening quality not_asserted.");
    const juce::var value(result);
    outputDirectory.getChildFile("prepared-record-start-regression.json").replaceWithText(juce::JSON::toString(value, true));
    return value;
}

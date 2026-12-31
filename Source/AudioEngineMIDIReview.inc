#include "PreparedMPEChaseRegression.h"

// Exercises the actual device callback and control routes with an in-process
// MIDI receiver. No driver, native window or physical port is opened.
juce::var AudioEngine::runMIDIRoutingReview()
{
    class Device final : public juce::AudioIODevice {
    public:
        Device() : AudioIODevice("MIDI review", "Device-free fixture") {}
        juce::StringArray getOutputChannelNames() override { return {"L", "R"}; }
        juce::StringArray getInputChannelNames() override { return {"Input"}; }
        juce::Array<double> getAvailableSampleRates() override { return {48000}; }
        juce::Array<int> getAvailableBufferSizes() override { return {64}; }
        int getDefaultBufferSize() override { return 64; }
        juce::String open(const juce::BigInteger&, const juce::BigInteger&, double, int) override { return "No hardware"; }
        void close() override {} bool isOpen() override { return false; }
        void start(juce::AudioIODeviceCallback*) override {} void stop() override {} bool isPlaying() override { return false; }
        juce::String getLastError() override { return {}; }
        int getCurrentBufferSizeSamples() override { return 64; } double getCurrentSampleRate() override { return 48000; }
        int getCurrentBitDepth() override { return 32; }
        juce::BigInteger getActiveOutputChannels() const override { return juce::BigInteger(3); }
        juce::BigInteger getActiveInputChannels() const override { return juce::BigInteger(1); }
        int getOutputLatencyInSamples() override { return 0; } int getInputLatencyInSamples() override { return 0; }
    } device;
    class Receiver final : public juce::AudioPluginInstance {
    public:
        Receiver() : AudioPluginInstance(BusesProperties().withOutput("Out", juce::AudioChannelSet::stereo(), true)) {}
        bool active = false; int ons = 0, panics = 0, calls = 0; bool sostenutoReleased = false;
        void fillInPluginDescription(juce::PluginDescription& d) const override { d.name = getName(); d.isInstrument = true; }
        const juce::String getName() const override { return "MIDI route receiver"; }
        bool rejectOffline = false, failOfflineProcess = false, failStateCapture = false, failStateRestore = false, failPassRestore = false;
        void prepareToPlay(double, int) override {
            if (rejectOffline && isNonRealtime()) throw std::runtime_error("Fixture refuses offline mode");
        }
        void releaseResources() override {}
        void processBlock(juce::AudioBuffer<float>& audio, juce::MidiBuffer& midi) override {
            ++calls;
            if (failOfflineProcess && isNonRealtime()) throw std::runtime_error("Fixture processing failure");
            for (const auto event : midi) {
                const auto message = event.getMessage();
                if (message.isNoteOn()) { active = true; ++ons; }
                if (message.isNoteOff() || message.isAllNotesOff() || message.isAllSoundOff()) active = false;
                if (message.isAllSoundOff()) ++panics;
                if (message.isController() && message.getControllerNumber() == 66 && message.getControllerValue() == 0) sostenutoReleased = true;
            }
            for (int channel = 0; channel < audio.getNumChannels(); ++channel)
                juce::FloatVectorOperations::fill(audio.getWritePointer(channel), active ? .1f : 0.0f, audio.getNumSamples());
        }
        double getTailLengthSeconds() const override { return 0; }
        bool acceptsMidi() const override { return true; } bool producesMidi() const override { return false; }
        bool hasEditor() const override { return false; } juce::AudioProcessorEditor* createEditor() override { return nullptr; }
        int getNumPrograms() override { return 1; } int getCurrentProgram() override { return 0; }
        void setCurrentProgram(int) override {} const juce::String getProgramName(int) override { return {}; }
        void changeProgramName(int, const juce::String&) override {}
        void getStateInformation(juce::MemoryBlock&) override { if (failStateCapture) throw std::runtime_error("Fixture state capture failed"); }
        void setStateInformation(const void*, int) override {
            if ((failStateRestore && !isNonRealtime()) || (failPassRestore && isNonRealtime()))
                throw std::runtime_error("Fixture state restore failed");
        }
    };
    juce::Array<juce::var> checks; bool pass = true;
    const auto check = [&](const char* name, bool ok) {
        auto* row = new juce::DynamicObject(); row->setProperty("name", name); row->setProperty("pass", ok);
        checks.add(row); pass = pass && ok;
    };
    PreparedMPEChaseRegression::run(check);
    check("midi_input_disconnect_rebind_and_retry", MIDIManager::runInputReconnectRegression());
    auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
    engine->requestedRealtimeWorkers = 0; engine->audioDeviceAboutToStart(&device);
    const auto a = engine->addTrack("midi-review-a", "instrument");
    const auto b = engine->addTrack("midi-review-b", "instrument");
    auto first = std::make_unique<Receiver>(); auto second = std::make_unique<Receiver>();
    auto* firstReceiver = first.get(); auto* secondReceiver = second.get();
    auto* firstTrack = engine->trackMap.at(a); auto* secondTrack = engine->trackMap.at(b);
    firstTrack->setInstrument(std::move(first),48000,64); secondTrack->setInstrument(std::move(second),48000,64);
    firstReceiver->setLatencySamples(19); engine->takePluginParameterEdits();
    check("plugin_latency_notification_refreshes_track_compensation",secondTrack->getPDCDelay()==19);
    engine->isRendering.store(true); firstReceiver->setLatencySamples(31); engine->takePluginParameterEdits();
    check("offline_transaction_defers_latency_republication",secondTrack->getPDCDelay()==19);
    engine->isRendering.store(false); engine->takePluginParameterEdits();
    check("deferred_latency_notification_is_retained",secondTrack->getPDCDelay()==31);
    firstReceiver->setLatencySamples(0); engine->takePluginParameterEdits();
    {
        auto stage=std::make_shared<ActiveFXStage>();ActiveFXStageSlot slot;
        slot.processor=std::make_shared<Receiver>();
        slot.parameterCapture=std::make_shared<PluginParameterCapture>(slot.processor);
        slot.bypassDelay=std::make_shared<StageFXBypassDelayStorage>();slot.bypassDelay->processor=slot.processor.get();
        slot.bypassDelay->ring.setSize(2,64);slot.bypassDelay->ring.clear();stage->slots.push_back(slot);
        engine->publishRealtimeMasterSnapshot(stage);
        slot.processor->setLatencySamples(300);engine->takePluginParameterEdits();
        const auto updated=std::atomic_load(&engine->realtimeMasterFXSnapshot);
        check("master_latency_notification_republishes_bounded_bypass_storage",updated->slots[0].bypassDelay!=slot.bypassDelay
            &&updated->slots[0].bypassDelay->publishedLatency.load()==300
            &&updated->slots[0].bypassDelay->ring.getNumSamples()>300&&slot.bypassDelay->ring.getNumSamples()==64);
        engine->publishRealtimeMasterSnapshot(std::make_shared<ActiveFXStage>());
    }
    firstTrack->setMIDIInputDevice("controller-a"); firstTrack->setMIDIChannel(1);
    secondTrack->setMIDIInputDevice("controller-b"); secondTrack->setMIDIChannel(2);
    juce::AudioBuffer<float> input(1,64), output(2,64); input.clear();
    const auto block = [&] { output.clear(); engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(),1,
        output.getArrayOfWritePointers(),2,64,{}); };
    const auto note = [&](const char* source, int channel, int key) {
        engine->handleMIDIMessage(source, channel, juce::MidiMessage::noteOn(channel,key,.8f));
    };
    block(); note("controller-a",1,60); block();
    check("hardware_input_device_and_channel_filter",firstReceiver->active && firstReceiver->ons == 1 && secondReceiver->ons == 0);
    note("controller-a",2,62); block();
    check("mismatched_input_channel_does_not_fan_out",firstReceiver->ons == 1 && secondReceiver->ons == 0);
    const int beforeSolo = firstReceiver->panics;
    engine->setTrackSolo(b,true); block();
    check("solo_excluded_unarmed_track_receives_cleanup", !firstReceiver->active && firstReceiver->panics > beforeSolo);
    const int silentCalls = firstReceiver->calls; block();
    check("solo_excluded_track_returns_to_idle_after_cleanup", firstReceiver->calls == silentCalls);
    note("controller-a",1,63); block();
    engine->setTrackSolo(b,false); block();
    check("unsolo_does_not_replay_stale_live_input", !firstReceiver->active && firstReceiver->ons == 1);
    note("controller-a",1,64); block();
    const int beforeMute = firstReceiver->panics;
    engine->setTrackMute(a,true); note("controller-a",1,65); block();
    check("mute_delivers_panic_without_new_notes_or_audio", !firstReceiver->active && firstReceiver->panics > beforeMute
        && firstReceiver->ons == 2 && output.getMagnitude(0,64) == 0);
    check("cleanup_explicitly_releases_sostenuto",firstReceiver->sostenutoReleased);
    engine->setTrackMute(a,false);
    engine->setTrackMIDIClips(a,R"json([{"id":"midi-review-clip","startTime":0,"duration":2,"events":[{"type":"noteOn","timestamp":0,"note":60,"velocity":100,"channel":1},{"type":"noteOff","timestamp":1.5,"note":60,"channel":1}]}])json");
    engine->isPlaying.store(true); engine->setTransportPosition(.5); block();
    check("seek_chases_sounding_note_after_cleanup",firstReceiver->active);
    engine->setTrackSolo(b,true); block(); engine->setTrackSolo(b,false); block();
    check("unsolo_chases_current_arrangement_note",firstReceiver->active);
    engine->setTrackSolo(b,true); block(); engine->setTrackSoloSafe(a,true); block();
    check("solo_safe_restoration_chases_current_note",firstReceiver->active);
    engine->setTrackSoloSafe(a,false); block();
    check("removing_solo_safe_delivers_cleanup",!firstReceiver->active);
    engine->setTrackSolo(b,false); engine->setTransportPosition(1.75); block();
    check("seek_beyond_note_does_not_restore_ended_voice",!firstReceiver->active);
    engine->setTransportPosition(.5); block(); engine->setTransportPlaying(false); block();
    check("stop_releases_sounding_arrangement_note",!firstReceiver->active);
    {
        juce::TemporaryFile target(".wav"); target.getFile().replaceWithText("retained export");
        secondReceiver->failStateCapture = true;
        bool rejected = false, escaped = false;
        try { rejected = !engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false); }
        catch (...) { escaped = true; }
        check("state_capture_failure_preserves_live_modes_and_destination", rejected && !escaped
            && !firstReceiver->isNonRealtime() && !secondReceiver->isNonRealtime()
            && target.getFile().loadFileAsString()=="retained export");
        secondReceiver->failStateCapture = false;
        firstReceiver->setNonRealtime(false); secondReceiver->setNonRealtime(false);
        firstReceiver->failStateRestore = true; rejected = false; escaped = false;
        try { rejected = !engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false); }
        catch (...) { escaped = true; }
        check("state_restore_failure_is_reported_without_publishing_export", rejected && !escaped
            && !firstReceiver->isNonRealtime() && !secondReceiver->isNonRealtime()
            && target.getFile().loadFileAsString()=="retained export");
        firstReceiver->failStateRestore = false;
        firstReceiver->failPassRestore = true; rejected = false; escaped = false;
        try { rejected = !engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false); }
        catch (...) { escaped = true; }
        check("render_pass_state_failure_restores_live_mode_without_publishing", rejected && !escaped
            && !firstReceiver->isNonRealtime() && !secondReceiver->isNonRealtime()
            && target.getFile().loadFileAsString()=="retained export");
        firstReceiver->failPassRestore = false;
        firstReceiver->failStateCapture = true;
        auto frozen = engine->freezeTrack(a);
        check("freeze_state_capture_failure_preserves_live_mode", !static_cast<bool>(frozen["success"])
            && !firstReceiver->isNonRealtime() && !secondReceiver->isNonRealtime());
        firstReceiver->failStateCapture = false; firstReceiver->failStateRestore = true;
        frozen = engine->freezeTrack(a);
        check("freeze_state_restore_failure_is_reported", !static_cast<bool>(frozen["success"])
            && !firstReceiver->isNonRealtime() && !secondReceiver->isNonRealtime());
        firstReceiver->failStateRestore = false;
    }
    {
        juce::TemporaryFile target(".wav"); firstReceiver->rejectOffline = true;
        bool refused = false;
        try { refused = !engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false); } catch (...) {}
        check("offline_preparation_rejection_restores_live_mode",refused && !firstReceiver->isNonRealtime());
        firstReceiver->rejectOffline = false; firstReceiver->failOfflineProcess = true;
        refused = !engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false);
        check("offline_processor_fault_rejects_silent_export",refused && !firstReceiver->isNonRealtime());
        firstReceiver->failOfflineProcess = false;
        const bool recovered = engine->renderProject("master",0,.1,target.getFile().getFullPathName(),"wav",48000,32,2,false,false,0,false);
        check("export_recovers_after_preparation_and_processing_faults",recovered && !firstReceiver->isNonRealtime());
        firstReceiver->rejectOffline=true;
        auto frozen=engine->freezeTrack(a);
        check("freeze_preparation_rejection_restores_live_mode",!static_cast<bool>(frozen["success"])&&!firstReceiver->isNonRealtime());
        firstReceiver->rejectOffline=false;firstReceiver->failOfflineProcess=true;
        frozen=engine->freezeTrack(a);
        check("freeze_processing_fault_rejects_silent_file",!static_cast<bool>(frozen["success"])&&!firstReceiver->isNonRealtime());
        firstReceiver->failOfflineProcess=false;
    }
    {
        engine->isRendering.store(true); const int before=firstReceiver->ons;
        note("controller-a",1,70); const bool virtualAccepted=engine->sendMidiNote(a,71,100,true);
        engine->isRendering.store(false); block();
        check("offline_gate_discards_hardware_and_virtual_input",!virtualAccepted&&firstReceiver->ons==before);
    }
    check("review_does_not_open_hardware",engine->deviceManager.getCurrentAudioDevice() == nullptr);
    engine->audioDeviceStopped();
    auto* report = new juce::DynamicObject(); report->setProperty("checks",checks); report->setProperty("overallPass",pass);
    report->setProperty("hardwareAndListening","not_asserted"); return juce::var(report);
}

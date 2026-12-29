#include "AudioDeviceConfigurationRegression.h"

// Only simulated types are installed in this engine's manager. The production
// callback, device transaction, snapshot and recording writer are exercised;
// no physical device, settings file or native driver panel is touched.
juce::var AudioEngine::runAudioDeviceReview(const juce::File& outputDirectory)
{
    struct State {
        double rate = 48000; int block = 64, inputLatency = 96, outputLatency = 144;
        int constructions = 0, panels = 0, capabilityReads = 0;
        juce::StringArray names { "Fixture interface" };
    };
    class Device final : public juce::AudioIODevice {
    public:
        explicit Device(std::shared_ptr<State> value) : AudioIODevice("Fixture interface", "Device review"), state(std::move(value)) { ++state->constructions; }
        juce::StringArray getInputChannelNames() override { return {"In 1","In 2"}; }
        juce::StringArray getOutputChannelNames() override { return {"Out 1","Out 2"}; }
        juce::Array<double> getAvailableSampleRates() override { ++state->capabilityReads; return {48000,96000}; }
        juce::Array<int> getAvailableBufferSizes() override { ++state->capabilityReads; return state->rate==96000 ? juce::Array<int>{128,256} : juce::Array<int>{64,128,256}; }
        int getDefaultBufferSize() override { return 128; }
        juce::String open(const juce::BigInteger& in,const juce::BigInteger& out,double rate,int block) override {
            inputs=in;outputs=out;state->rate=rate;state->block=block;opened=true;return {};
        }
        void close() override { stop();opened=false; }
        bool isOpen() override { return opened; }
        void start(juce::AudioIODeviceCallback* value) override { callback=value;if(callback)callback->audioDeviceAboutToStart(this); }
        void stop() override { auto* old=callback;callback=nullptr;if(old)old->audioDeviceStopped(); }
        bool isPlaying() override { return callback!=nullptr; }
        juce::String getLastError() override { return {}; }
        int getCurrentBufferSizeSamples() override { return state->block; }
        double getCurrentSampleRate() override { return state->rate; }
        int getCurrentBitDepth() override { return 24; }
        juce::BigInteger getActiveInputChannels() const override { return inputs; }
        juce::BigInteger getActiveOutputChannels() const override { return outputs; }
        int getInputLatencyInSamples() override { return state->inputLatency; }
        int getOutputLatencyInSamples() override { return state->outputLatency; }
        bool hasControlPanel() const override { return true; }
        bool showControlPanel() override { ++state->panels;return false; }
    private:
        std::shared_ptr<State> state; bool opened=false;
        juce::BigInteger inputs,outputs;juce::AudioIODeviceCallback* callback=nullptr;
    };
    class Type final : public juce::AudioIODeviceType {
    public:
        explicit Type(std::shared_ptr<State> value):AudioIODeviceType("Device review"),state(std::move(value)){}
        void scanForDevices() override {}
        juce::StringArray getDeviceNames(bool) const override { return state->names; }
        int getDefaultDeviceIndex(bool) const override { return 0; }
        int getIndexOfDevice(juce::AudioIODevice*,bool) const override { return 0; }
        bool hasSeparateInputsAndOutputs() const override { return true; }
        juce::AudioIODevice* createDevice(const juce::String&,const juce::String&) override { return new Device(state); }
        void notify() { callDeviceChangeListeners(); }
    private: std::shared_ptr<State> state;
    };
    juce::Array<juce::var> checks;bool pass=true;
    const auto check=[&](const char* name,bool ok) {
        auto* item=new juce::DynamicObject();item->setProperty("name",name);item->setProperty("pass",ok);checks.add(item);pass=pass&&ok;
    };
    const auto retainedImpulse=[](const juce::File& file) {
        juce::WavAudioFormat wav;
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.createInputStream().release(),true));
        if(!reader||reader->sampleRate!=48000||reader->lengthInSamples!=64||reader->numChannels!=2)return false;
        juce::AudioBuffer<float> pcm(2,64);
        if(!reader->read(&pcm,0,64,0,true,true))return false;
        if(std::abs(pcm.getSample(0,0)-.25f)>1e-6f||std::abs(pcm.getSample(1,0)+.25f)>1e-6f)return false;
        return pcm.getMagnitude(0,1,63)==0&&pcm.getMagnitude(1,1,63)==0;
    };
    AudioDeviceConfigurationRegression::run([&](const char* name,bool ok){check(name,ok);});
    {
        juce::AudioDeviceManager coupled;
        juce::Array<juce::AudioIODeviceType*> removed;for(auto* item:coupled.getAvailableDeviceTypes())removed.add(item);
        for(auto* item:removed)coupled.removeAudioDeviceType(item);
        coupled.addAudioDeviceType(std::make_unique<AudioDeviceConfigurationRegression::Type>("Coupled",false,
            AudioDeviceConfigurationRegression::OpenMode::normal,false,juce::StringArray{"A","B"}));
        juce::AudioDeviceManager::AudioDeviceSetup request;request.inputDeviceName="A";request.outputDeviceName="B";request.sampleRate=48000;request.bufferSize=64;
        const auto rejected=AudioDeviceConfiguration::apply(coupled,"Coupled",request,false,true,[](auto&){});
        check("mismatched_coupled_devices_reject_before_open",rejected.contains("same device")&&coupled.getCurrentAudioDevice()==nullptr);
    }
    auto state=std::make_shared<State>();
    auto engine=std::make_unique<AudioEngine>(DeviceStartup::offline);engine->requestedRealtimeWorkers=0;
    auto& manager=engine->deviceManager;
    juce::Array<juce::AudioIODeviceType*> previousTypes;for(auto* type:manager.getAvailableDeviceTypes())previousTypes.add(type);
    for(auto* type:previousTypes)manager.removeAudioDeviceType(type);
    auto type=std::make_unique<Type>(state);auto* typePtr=type.get();manager.addAudioDeviceType(std::move(type));
    juce::AudioDeviceManager::AudioDeviceSetup setup;setup.inputDeviceName=setup.outputDeviceName="Fixture interface";setup.sampleRate=48000;setup.bufferSize=64;
    const auto error=AudioDeviceConfiguration::apply(manager,"Device review",setup,false,true,[](auto& value){
        value.inputChannels.setRange(0,2,true);value.outputChannels.setRange(0,2,true);value.useDefaultInputChannels=value.useDefaultOutputChannels=false;
    });
    check("simulated_device_opens",error.isEmpty()&&manager.getCurrentAudioDevice()!=nullptr);
    if(error.isEmpty()&&manager.getCurrentAudioDevice()) {
        manager.addAudioCallback(engine.get());
        const auto active=engine->getAudioDeviceSetup();const auto current=active["current"];
        check("driver_latency_samples_and_milliseconds_are_reported",static_cast<int>(current["inputLatencySamples"])==96
            &&static_cast<int>(current["outputLatencySamples"])==144&&static_cast<double>(current["inputLatencyMs"])==2
            &&static_cast<double>(current["outputLatencyMs"])==3);
        const int beforeQueries=state->capabilityReads,beforeInstances=state->constructions;
        auto draft=current.clone();draft.getDynamicObject()->setProperty("sampleRate",96000);
        const auto queried=engine->queryAudioDeviceSetup(draft);
        check("same_streaming_device_is_not_probed_again",state->capabilityReads==beforeQueries&&state->constructions==beforeInstances);
        check("buffer_capabilities_identify_observed_rate",static_cast<double>(queried["bufferSizesSampleRate"])==48000
            &&queried["capabilityStatus"].toString()=="unverified");
        state->names.add("New interface");typePtr->notify();
        juce::MessageManager::getInstance()->runDispatchLoopUntil(30);
        const auto refreshed=engine->getAudioDeviceSetup();
        check("device_list_changes_refresh_cached_choices",refreshed["outputs"].isArray()
            &&refreshed["outputs"].getArray()->contains(juce::var("New interface")));
        check("device_list_refresh_does_not_query_streaming_capabilities",state->capabilityReads==beforeQueries);
        engine->audioDeviceError("Injected recovery error");
        const int beforeRecovery=state->constructions;
        juce::String recoveryError;
        const bool recovered=engine->applyAudioDeviceSetup("Device review","Fixture interface","Fixture interface",48000,64,recoveryError,false);
        check("explicit_apply_restarts_faulted_unchanged_device",recovered&&recoveryError.isEmpty()
            &&state->constructions>beforeRecovery&&static_cast<bool>(engine->getAudioDeviceSetup()["current"]["audioDeviceRunning"]));
        const int beforeNoop=state->capabilityReads;
        const bool noOp=engine->applyAudioDeviceSetup("Device review","Fixture interface","Fixture interface",48000,64,recoveryError,false);
        const auto safePanel=engine->openAudioDeviceControlPanel();
        check("unchanged_apply_and_panel_do_not_reprobe_streaming_driver",noOp&&static_cast<bool>(safePanel["success"])
            &&state->capabilityReads==beforeNoop);
        engine->setTransportPosition(12.5);state->rate=96000;state->block=128;
        engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        check("sample_rate_restart_preserves_transport_seconds",std::abs(engine->getTransportPosition()-12.5)<1.0/96000);
        state->rate=48000;state->block=64;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        engine->isRecordMode.store(true);const int panels=state->panels;
        const auto panel=engine->openAudioDeviceControlPanel();
        check("control_panel_is_blocked_during_recording",!static_cast<bool>(panel["success"])&&state->panels==panels);
        engine->isRecordMode.store(false);engine->isRendering.store(true);
        const auto renderingPanel=engine->openAudioDeviceControlPanel();
        check("control_panel_is_blocked_during_render",!static_cast<bool>(renderingPanel["success"])&&state->panels==panels);
        engine->isRendering.store(false);
        const auto track=engine->addTrack("device-review-capture","audio");engine->setTrackInputChannels(track,0,2);engine->setTrackRecordArm(track,true);
        juce::AudioBuffer<float> input(2,128),output(2,128);input.clear();input.setSample(0,0,.25f);input.setSample(1,0,-.25f);
        const auto callback=[&]{engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(),2,output.getArrayOfWritePointers(),2,state->block,{});};
        for(bool restart:{false,true}) {
            state->rate=48000;state->block=64;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
            engine->setProbeRecordingDirectory(outputDirectory.getChildFile(restart?"restart":"error"));engine->setTransportPosition(2);
            engine->setTransportRecording(true);engine->setTransportPlaying(true);callback();
            if(restart){state->rate=96000;state->block=128;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());}
            else engine->audioDeviceError("Injected driver interruption");
            if(!restart)check("driver_error_marks_device_unavailable",!static_cast<bool>(engine->getAudioDeviceSetup()["current"]["audioDeviceRunning"]));
            callback();const bool finalized=engine->finalizeInterruptedRecording();
            check(restart?"restart_without_stop_finalizes_recording_once":"error_without_stop_finalizes_recording_once",finalized&&!engine->finalizeInterruptedRecording()&&!engine->isTransportRecording());
            engine->setTransportRecording(false);engine->setTransportPlaying(false);
            auto drained = std::make_shared<bool>(false);
            engine->whenRecordingFinalized([drained] { *drained = true; });
            const auto drainDeadline = juce::Time::getMillisecondCounterHiRes() + 5000.0;
            while (!*drained && juce::Time::getMillisecondCounterHiRes() < drainDeadline)
                juce::MessageManager::getInstance()->runDispatchLoopUntil(2);
            const auto completed=engine->getLastCompletedClips();
            check(restart?"restart_retains_original_rate_and_only_pre_interruption_pcm":"error_retains_only_pre_interruption_pcm",completed.size()==1&&retainedImpulse(completed[0].file)
                &&std::abs(completed[0].duration-64.0/48000)<1e-9);
        }
        state->rate=48000;state->block=64;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        setup.outputDeviceName.clear();
        const auto inputOnly=AudioDeviceConfiguration::apply(manager,"Device review",setup,false,true,[](auto& value){
            value.inputChannels.setRange(0,2,true);value.outputChannels.clear();value.useDefaultInputChannels=value.useDefaultOutputChannels=false;
        });
        engine->setProbeRecordingDirectory(outputDirectory.getChildFile("input-only"));engine->setTransportPosition(3);
        engine->setTransportRecording(true);engine->setTransportPlaying(true);
        engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(),2,nullptr,0,64,{});
        const double advanced=engine->getTransportPosition();engine->setTransportRecording(false);engine->setTransportPlaying(false);
        const auto inputOnlyTakes=engine->getLastCompletedClips();
        check("input_only_device_records_and_advances_without_output_pointers",inputOnly.isEmpty()&&inputOnlyTakes.size()==1
            &&retainedImpulse(inputOnlyTakes[0].file)&&std::abs(inputOnlyTakes[0].duration-64.0/48000)<1e-9&&std::abs(advanced-(3+64.0/48000))<1e-9);
        state->inputLatency=-1;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        const auto unknownLatency=engine->getAudioDeviceSetup()["current"];
        check("unknown_or_disabled_latency_is_not_fabricated",unknownLatency["inputLatencySamples"].isVoid()&&unknownLatency["outputLatencySamples"].isVoid()
            &&engine->inputLatencySamples==0);
        const double positionBeforeInvalid=engine->getTransportPosition();state->rate=std::numeric_limits<double>::quiet_NaN();
        engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        check("invalid_device_format_is_rejected_before_preparation",engine->getTransportPosition()==positionBeforeInvalid
            &&!static_cast<bool>(engine->getAudioDeviceSetup()["current"]["audioDeviceRunning"]));
        state->rate=48000;engine->audioDeviceAboutToStart(manager.getCurrentAudioDevice());
        manager.removeAudioCallback(engine.get());manager.closeAudioDevice();
        check("stopped_snapshot_is_not_running",!static_cast<bool>(engine->getAudioDeviceSetup()["current"]["audioDeviceRunning"]));
    }
    check("only_simulated_device_type_installed",manager.getAvailableDeviceTypes().size()==1&&manager.getAvailableDeviceTypes()[0]->getTypeName()=="Device review");
    auto* result=new juce::DynamicObject();result->setProperty("checks",checks);result->setProperty("overallPass",pass);
    result->setProperty("hardwareAndListening","not_asserted");return juce::var(result);
}

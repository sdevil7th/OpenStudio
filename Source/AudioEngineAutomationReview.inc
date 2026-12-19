#include "MessageMutationQueue.h"

// Synthetic audio and offline engines only. No physical device or WebView opens.
juce::var AudioEngine::runAutomationReview(const juce::File& directory)
{
    juce::Array<juce::var> checks;
    bool pass=true;
    const auto check=[&](const juce::String& name,bool ok) {
        auto* row=new juce::DynamicObject();row->setProperty("name",name);row->setProperty("pass",ok);
        checks.add(row);pass=pass&&ok;
    };
    for(int fixture=0;fixture<3;++fixture) {
        auto engine=std::make_unique<AudioEngine>(DeviceStartup::offline);
        const auto result=fixture==0 ? engine->runAutomationPreviewRegression()
            : fixture==1 ? engine->runAutomationTrimRegression() : engine->runFXStageAutomationRegression();
        if(const auto* rows=result["checks"].getArray())for(const auto& row:*rows)check(row["name"].toString(),static_cast<bool>(row["pass"]));
        else check(result["name"].toString(),static_cast<bool>(result["pass"]));
        check("existing_fixture_keeps_hardware_closed_"+juce::String(fixture),engine->deviceManager.getCurrentAudioDevice()==nullptr
            &&engine->hardwareCallbackRegistrationCount.load()==0);
    }
    for(const double rate:{44100.,48000.,96000.}) {
        bool scalar=true,block=true,sdk=true,held=true;
        for(const double base:{0.,36000.})for(int knot=24;knot<128;++knot) {
            AutomationList lane;lane.setPoints({{0,.25f},{base+knot/rate,.75f}});lane.setMode(AutomationMode::Read);
            lane.setInterpolation(AutomationInterpolation::Discrete);
            const int first=knot-23;
            std::array<float,48> values{};lane.evalBlock(base+first/rate,rate,48,values.data());
            struct Sink { std::array<float,48> values{}; } sink;
            const auto emit=[](void* context,int offset,float value) {
                static_cast<Sink*>(context)->values[static_cast<size_t>(offset)]=value;return true;
            };
            sink.values.fill(std::numeric_limits<float>::quiet_NaN());
            lane.deliverSampleAccuratePoints(base+first/rate,rate,48,false,&sink,emit);
            float last=.25f;
            for(int sample=0;sample<48;++sample) {
                const float expected=sample<23?.25f:.75f;
                scalar=scalar&&lane.eval(base+(first+sample)/rate)==expected;
                block=block&&values[static_cast<size_t>(sample)]==expected;
                if(std::isfinite(sink.values[static_cast<size_t>(sample)]))last=sink.values[static_cast<size_t>(sample)];
                sdk=sdk&&last==expected;
            }
            lane.setPoints({{0,.25f}});lane.setWrittenValue(.75f,base+knot/rate);
            lane.evalBlock(base+first/rate,rate,48,values.data());
            for(int sample=0;sample<48;++sample)held=held&&values[static_cast<size_t>(sample)]==(sample<23?.25f:.75f);
        }
        const auto suffix="_"+juce::String(rate,0);
        check("scalar_discrete_boundary"+suffix,scalar);check("block_discrete_boundary"+suffix,block);
        check("sdk_discrete_boundary"+suffix,sdk);check("scheduled_hold_boundary"+suffix,held);
        AutomationList fractional;fractional.setPoints({{0,.25f},{25.25/rate,.75f}});fractional.setInterpolation(AutomationInterpolation::Discrete);
        std::array<float,48> fractionalValues{};fractional.evalBlock(2/rate,rate,48,fractionalValues.data());
        check("fractional_event_does_not_move_to_earlier_sample"+suffix,fractionalValues[23]==.25f&&fractionalValues[24]==.75f);
    }
    {
        AutomationList lane;lane.setInterpolation(AutomationInterpolation::Discrete);
        lane.setPoints({{0,.25f},{std::numeric_limits<double>::infinity(),.75f}});
        check("finite_cursor_does_not_reach_infinite_boundary",lane.eval(0)==.25f);
    }
    class Device final:public juce::AudioIODevice {
    public:
        explicit Device(double value):AudioIODevice("Automation review","Simulated"),rate(value){}
        double rate;
        juce::StringArray getOutputChannelNames() override{return {"L","R"};}
        juce::StringArray getInputChannelNames() override{return {};}
        juce::Array<double> getAvailableSampleRates() override{return {rate};}
        juce::Array<int> getAvailableBufferSizes() override{return {64};}
        int getDefaultBufferSize() override{return 64;}
        juce::String open(const juce::BigInteger&,const juce::BigInteger&,double,int) override{return "No hardware";}
        void close() override{} bool isOpen() override{return false;}
        void start(juce::AudioIODeviceCallback*) override{} void stop() override{} bool isPlaying() override{return false;}
        juce::String getLastError() override{return {};}
        int getCurrentBufferSizeSamples() override{return 64;} double getCurrentSampleRate() override{return rate;}
        int getCurrentBitDepth() override{return 32;}
        juce::BigInteger getActiveOutputChannels() const override{return juce::BigInteger(3);}
        juce::BigInteger getActiveInputChannels() const override{return {};}
        int getOutputLatencyInSamples() override{return 0;} int getInputLatencyInSamples() override{return 0;}
    };
    check("fixture_directory",directory.createDirectory());
    for(const double rate:{44100.,48000.,96000.}) {
        Device device(rate);auto engine=std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers=0;engine->audioDeviceAboutToStart(&device);
        const auto id=engine->addTrack("automation-review","audio");auto* track=engine->trackMap.at(id);
        const auto source=directory.getChildFile("source-"+juce::String(rate,0)+".wav");
        juce::AudioBuffer<float> audio(2,4096);for(int ch=0;ch<2;++ch)juce::FloatVectorOperations::fill(audio.getWritePointer(ch),.5f,4096);
        juce::WavAudioFormat wav;
        std::unique_ptr<juce::OutputStream> stream(source.createOutputStream());
        auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(2)
            .withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        const bool written=writer&&writer->writeFromAudioSampleBuffer(audio,0,4096);writer.reset();
        check("source_written_"+juce::String(rate,0),written);
        engine->addPlaybackClip(id,source.getFullPathName(),0,4096/rate,0,0,0,0,"automation-source");
        track->getVolumeAutomation().setPoints({{0,0},{207/rate,-12},{639/rate,-3}});
        track->getVolumeAutomation().setInterpolation(AutomationInterpolation::Discrete);track->getVolumeAutomation().setMode(AutomationMode::Read);
        engine->masterTrimVolumeAutomation.setPoints({{0,0},{1535/rate,-6}});engine->masterTrimVolumeAutomation.setMode(AutomationMode::Read);
        engine->setTransportPosition(0);engine->setTransportPlaying(true);
        juce::AudioBuffer<float> live(2,1536),chunk(2,64);
        int position=0;
        while(position<1536) {
            const int count=juce::jmin(position%3==0?31:64,1536-position);
            engine->audioDeviceIOCallbackWithContext(nullptr,0,chunk.getArrayOfWritePointers(),2,count,{});
            for(int ch=0;ch<2;++ch)live.copyFrom(ch,position,chunk,ch,0,count);
            position+=count;
        }
        engine->setTransportPlaying(false);
        const auto exported=directory.getChildFile("export-"+juce::String(rate,0)+".wav");
        const bool rendered=engine->renderProject("master",0,1536/rate,exported.getFullPathName(),"wav",rate,32,2,false,false,0,false);
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(exported.createInputStream().release(),true));
        bool same=rendered&&reader&&reader->lengthInSamples==1536;
        if(same) {
            juce::AudioBuffer<float> offline(2,1536);same=reader->read(&offline,0,1536,0,true,true);
            for(int ch=0;ch<2;++ch)for(int sample=0;sample<1536;++sample) {
                const float volumeDb=sample<207?0.0f:sample<639?-12.0f:-3.0f;
                const float trimDb=-6.0f*static_cast<float>(sample)/1535.0f;
                const float expected=.5f*juce::Decibels::decibelsToGain(volumeDb+trimDb);
                same=same&&std::abs(live.getSample(ch,sample)-expected)<1e-6f
                    &&std::abs(offline.getSample(ch,sample)-live.getSample(ch,sample))<1e-6f;
            }
        }
        check("live_export_fader_and_trim_parity_"+juce::String(rate,0),same);
        if(rate==48000) {
            engine->setTransportPosition(0);engine->setTransportPlaying(true);
            std::atomic<bool> stop{false};std::atomic<int> callbackCount{0};
            std::thread processing([&] {
                juce::AudioBuffer<float> output(2,64);
                while(!stop.load()) {
                    engine->audioDeviceIOCallbackWithContext(nullptr,0,output.getArrayOfWritePointers(),2,64,{});
                    ++callbackCount;std::this_thread::yield();
                }
            });
            MessageMutationQueue queue;MessageThreadLifetime lifetime;juce::CriticalSection mutationLock;
            juce::WaitableEvent locked,release;
            std::thread owner([&] {const juce::ScopedLock guard(mutationLock);locked.signal();release.wait(2000);});
            const bool ownerReady=locked.wait(1000);int completed=0;bool updates=true;
            for(int index=0;index<24;++index)queue.enqueue(mutationLock,lifetime.token(),[&,index] {
                updates=updates&&completed==index&&engine->setAutomationPreview(id,"volume",static_cast<float>(-index));++completed;
            });
            check("preview_queue_waits_without_blocking_message_thread",ownerReady&&completed==0);
            release.signal();owner.join();
            const auto deadline=juce::Time::getMillisecondCounterHiRes()+2000;
            while(completed<24&&juce::Time::getMillisecondCounterHiRes()<deadline)juce::MessageManager::getInstance()->runDispatchLoopUntil(10);
            stop.store(true);processing.join();
            check("preview_queue_completes_in_order_during_audio",completed==24&&updates&&callbackCount.load()>0);
            check("preview_value_after_queued_updates",static_cast<float>(engine->getAutomationCurrentValue(id,"volume"))==-23);
            const auto punched=engine->punchAutomationPreviews(id,engine->getAutomationPreviewGeneration());
            check("queued_preview_punch_and_cancel",!punched.isVoid()&&engine->clearAutomationPreviews()&&!track->getVolumeAutomation().hasWrittenValue());
            engine->setTransportPlaying(false);
        }
        engine->audioDeviceStopped();
    }
    auto* result=new juce::DynamicObject();result->setProperty("checks",checks);result->setProperty("overallPass",pass);
    result->setProperty("hardwareVendorEditorsAndListening","not_asserted");return juce::var(result);
}

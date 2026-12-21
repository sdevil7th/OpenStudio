#pragma once
#include <JuceHeader.h>
#include "VoiceCloning.h"
#include <atomic>
#include <cmath>

// This tap is attached only for a microphone take or an audition. JUCE mixes its
// preview with the existing callbacks. It never arms a track or moves the transport.
class VoiceReferenceRecorder final : private juce::AudioIODeviceCallback, private juce::Timer
{
public:
    explicit VoiceReferenceRecorder(juce::AudioDeviceManager& audioManager) : manager(audioManager) {}
    ~VoiceReferenceRecorder() override { discard(); }

    static juce::var fail(const juce::String& reason)
    {
        auto result = response();
        result.getDynamicObject()->setProperty("success", false);
        result.getDynamicObject()->setProperty("error", reason);
        return result;
    }

    struct Take
    {
        Take(double hz, int capacity) : samples(1, capacity), rate(hz) { samples.clear(); }
        ~Take() { samples.clear(); }
        juce::AudioBuffer<float> samples;
        double rate;
        int length = 0;

        // Runs on the worker after capture is detached. Keep high-rate DAW input
        // compatible with the 48 kHz vault using JUCE's antialiasing resampler.
        juce::var save(const juce::var& permission, const juce::File& vault = VoiceCloning::referenceDirectory())
        {
            const auto storedRate = juce::jmin(rate, 48000.0);
            const auto frames = static_cast<int>(std::floor(length * storedRate / rate));
            if (frames < 1) return fail("Record a microphone take first.");
            juce::MemoryBlock wav;
            const juce::ScopeGuard clear{[&] { wav.fillWith(0); }};
            juce::WavAudioFormat format;
            std::unique_ptr<juce::OutputStream> stream = std::make_unique<juce::MemoryOutputStream>(wav,false);
            auto writer = format.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(storedRate).withNumChannels(1).withBitsPerSample(24));
            if (!writer) return fail("Could not prepare microphone audio.");
            if (rate == storedRate)
            {
                if (!writer->writeFromAudioSampleBuffer(samples,0,frames)) return fail("Could not read microphone audio.");
            }
            else
            {
                juce::MemoryAudioSource source(samples, false, false);
                juce::ResamplingAudioSource resampler(&source, false, 1);
                resampler.setResamplingRatio(rate / storedRate);
                constexpr int block = 1024;
                resampler.prepareToPlay(block, storedRate);
                juce::AudioBuffer<float> scratch(1, block);
                for (int offset=0; offset<frames; offset+=block)
                {
                    const int n = juce::jmin(block, frames-offset);
                    resampler.getNextAudioBlock({&scratch,0,n});
                    if (!writer->writeFromAudioSampleBuffer(scratch,0,n)) return fail("Could not resample microphone audio.");
                }
            }
            writer.reset();
            return VoiceCloning::saveCapturedReference(permission,wav,vault);
        }
    };

    bool reserveAudition(const juce::String& key)
    {
        if (take || key.length()!=36 || juce::Uuid(key).toDashedString()!=key) return false;
        pendingAudition=key;
        return true;
    }

    juce::var publishAudition(const juce::String& key, std::shared_ptr<Take> sound)
    {
        if (key!=pendingAudition || take) return fail("Voice preview cancelled.");
        pendingAudition.clear();
        if (!sound) return fail("Cannot load this protected voice. Check the local reference.");
        auto* device=manager.getCurrentAudioDevice();
        if (!device || device->getActiveOutputChannels().isZero() || !(device->getCurrentSampleRate()>0))
            return fail("Enable an audio output to hear this voice.");
        session=key;
        take=std::move(sound);
        previewOnly=true;
        written.store(take->length);
        interrupted.store(false);
        playbackDone.store(false);
        cursor=0;
        playEnd=take->length;
        step=take->rate/device->getCurrentSampleRate();
        lastSeen=juce::Time::getMillisecondCounterHiRes();
        attach(Mode::preview);
        startTimer(100);
        return response();
    }

    juce::var handle(const juce::String& action, const juce::var& options)
    {
        if (action=="voiceMicInputs") return inputs();
        const auto key=options["session"].toString();
        if (key.length()!=36 || juce::Uuid(key).toDashedString()!=key) return fail("Invalid microphone recording session.");
        if (action=="voiceMicDiscard" && key==pendingAudition) pendingAudition.clear();
        if (action=="voiceMicStart")
        {
            pendingAudition.clear();
            if (take) return fail("Finish or discard the current microphone take first.");
            auto* device=manager.getCurrentAudioDevice();
            const auto chosen=options["channel"];
            if (!device || !(chosen.isInt() || chosen.isInt64() || chosen.isDouble()) ||
                static_cast<double>(chosen)!=std::floor(static_cast<double>(chosen)) ||
                static_cast<double>(chosen)<0 || static_cast<double>(chosen)>65535 || options["device"].toString()!=deviceKey(*device))
                return fail("The audio input changed. Refresh the inputs and choose the microphone again.");
            physicalChannel=static_cast<int>(chosen);
            const auto active=device->getActiveInputChannels();
            if (physicalChannel<0 || physicalChannel>=device->getInputChannelNames().size() || !active[physicalChannel])
                return fail("Enable the selected microphone input in Audio Settings.");
            const double hz=device->getCurrentSampleRate();
            if (!std::isfinite(hz) || hz<8000 || hz>384000) return fail("This device sample rate cannot be used for a voice reference.");
            packedChannel=0;
            for (int i=0; i<physicalChannel; ++i) if (active[i]) ++packedChannel;
            activeChannels=active.countNumberOfSetBits();
            take=std::make_shared<Take>(hz,static_cast<int>(std::ceil(hz*maxSeconds)));
            session=key; written.store(0); level.store(0.0f); interrupted.store(false);
            lastSeen=juce::Time::getMillisecondCounterHiRes();
            attach(Mode::record);
            startTimer(250);
        }
        else if (!take || key!=session)
        {
            if (action=="voiceMicDiscard") return response(); // Stale views may retire their own session.
            return fail("This microphone take expired. Record again.");
        }
        else
        {
            lastSeen=juce::Time::getMillisecondCounterHiRes();
            settle();
            if (action=="voiceMicDiscard") {discard();return response();}
            if (action=="voiceMicStop") stop();
            else if (action=="voiceMicPreview")
            {
                if (mode!=Mode::idle || saving || interrupted.load()) return fail("Stop recording before auditioning the excerpt.");
                const auto start=static_cast<double>(options["start"]),duration=static_cast<double>(options["duration"]);
                if (!std::isfinite(start) || !std::isfinite(duration) || start<0 || duration<3 || duration>15 || start>maxSeconds)
                    return fail(juce::String::fromUTF8("Choose a 3–15 second excerpt from this recording."));
                const auto first=static_cast<int>(std::llround(start*take->rate)), n=static_cast<int>(std::llround(duration*take->rate));
                if (first+n>take->length) return fail("The excerpt ends after the recorded take.");
                auto* device=manager.getCurrentAudioDevice();
                if (!device || device->getActiveOutputChannels().isZero() || !(device->getCurrentSampleRate()>0))
                    return fail("Enable an output in Audio Settings to audition this take.");
                cursor=first; playEnd=first+n; step=take->rate/device->getCurrentSampleRate();
                playbackDone.store(false);
                attach(Mode::preview);
            }
            else if (action!="voiceMicStatus") return fail("Unknown microphone action.");
        }
        return status();
    }

    std::shared_ptr<Take> beginSave(const juce::String& key)
    {
        if (previewOnly || !take || key!=session || mode!=Mode::idle || interrupted.load() || saving) return {};
        saving=true;
        return take;
    }
    void finishSave(const juce::String& key, bool success)
    {
        if (key!=session) return;
        if (success) discard(); else saving=false;
    }
private:
    friend void runVoiceReferenceRecorderRegression(const std::function<void(const char*,bool)>&);
    enum class Mode { idle, record, preview };
    static constexpr int maxSeconds=20;
    static juce::var response()
    {
        juce::var value(new juce::DynamicObject());
        value.getDynamicObject()->setProperty("success",true);
        return value;
    }
    static juce::String deviceKey(juce::AudioIODevice& device)
    {
        return device.getTypeName()+" / "+device.getName()+" / "+device.getInputChannelNames().joinIntoString(", ");
    }
    juce::var inputs() const
    {
        auto result=response();
        juce::Array<juce::var> channels;
        if (auto* device=manager.getCurrentAudioDevice())
        {
            result.getDynamicObject()->setProperty("device",deviceKey(*device));
            const auto names=device->getInputChannelNames();
            const auto active=device->getActiveInputChannels();
            for(int i=0;i<names.size();++i) if(active[i])
            {
                juce::var channel(new juce::DynamicObject());
                channel.getDynamicObject()->setProperty("index",i);
                channel.getDynamicObject()->setProperty("name",names[i]);
                channels.add(channel);
            }
        }
        result.getDynamicObject()->setProperty("channels",channels);
        return result;
    }
    juce::var status() const
    {
        auto result=response(); auto* data=result.getDynamicObject();
        data->setProperty("session",session);
        data->setProperty("phase",interrupted.load()?"interrupted":mode==Mode::record?"recording":mode==Mode::preview?"preview":"stopped");
        data->setProperty("seconds",written.load()/take->rate);
        data->setProperty("level",static_cast<double>(level.load()));
        // Read only the detached, immutable take. Never inspect or allocate
        // waveform data while the input callback owns the recording buffer.
        if(mode==Mode::idle && take->length>0 && !interrupted.load())
        {
            juce::Array<juce::var> peaks;
            const int bins=juce::jmin(240,take->length);
            for(int i=0;i<bins;++i)
            {
                const auto first=static_cast<int>(static_cast<juce::int64>(i)*take->length/bins);
                const auto last=static_cast<int>(static_cast<juce::int64>(i+1)*take->length/bins);
                peaks.add(static_cast<double>(take->samples.getMagnitude(0,first,last-first)));
            }
            data->setProperty("peaks",peaks);
        }
        return result;
    }
    void attach(Mode desired)
    {
        mode=desired;
        listening.store(true);
        manager.addAudioCallback(this);
    }
    void stop()
    {
        if(mode==Mode::idle) return;
        listening.store(false);
        manager.removeAudioCallback(this); // Completes in-flight callbacks before buffers may change.
        if(mode==Mode::record) take->length=written.load();
        mode=Mode::idle;
    }
    void discard()
    {
        stopTimer(); stop(); take.reset(); session.clear(); pendingAudition.clear(); previewOnly=false; saving=false;
    }
    void settle()
    {
        if (mode!=Mode::idle && (interrupted.load() || (mode==Mode::record && written.load()>=take->samples.getNumSamples()) ||
                                 (mode==Mode::preview && playbackDone.load()))) stop();
    }
    void timerCallback() override
    {
        if (!saving && juce::Time::getMillisecondCounterHiRes()-lastSeen>120000) discard();
        else {
            settle();
            if (previewOnly && mode==Mode::idle) discard();
        }
    }
    void audioDeviceAboutToStart(juce::AudioIODevice*) override {}
    void audioDeviceStopped() override
    {
        if (!listening.load()) return;
        if (mode == Mode::record) interrupted.store(true);
        else if (mode == Mode::preview) playbackDone.store(true);
    }
    void audioDeviceError(const juce::String&) override { audioDeviceStopped(); }
    void audioDeviceIOCallbackWithContext(const float* const* in,int ins,float* const* out,int outs,int n,const juce::AudioIODeviceCallbackContext&) override
    {
        for(int c=0;c<outs;++c) if(out[c]) juce::FloatVectorOperations::clear(out[c],n);
        if (!listening.load() || interrupted.load()) return;
        if(mode==Mode::record)
        {
            const int ch=ins==activeChannels?packedChannel:physicalChannel;
            if(!in || ch<0 || ch>=ins || !in[ch]) {interrupted.store(true);return;}
            const int offset=written.load(std::memory_order_relaxed);
            const int amount=juce::jmin(n,take->samples.getNumSamples()-offset);
            if(amount<=0) return;
            take->samples.copyFrom(0,offset,in[ch],amount);
            const auto range=juce::FloatVectorOperations::findMinAndMax(in[ch],amount);
            level.store(juce::jmax(std::abs(range.getStart()),std::abs(range.getEnd())));
            written.store(offset+amount);
        }
        else if(mode==Mode::preview)
        {
            const auto* src=take->samples.getReadPointer(0);
            float* outputs[2]{};
            int count=0;
            for(int c=0;c<outs && count<2;++c)
                if(out[c]) outputs[count++]=out[c];
            for(int i=0;i<n && cursor<playEnd;++i,cursor+=step)
            {
                const auto from=static_cast<int>(cursor);
                const float sample=src[from]+static_cast<float>(cursor-from)*(src[juce::jmin(from+1,playEnd-1)]-src[from]);
                for(int c=0;c<count;++c) outputs[c][i]=sample;
            }
            if(cursor>=playEnd) playbackDone.store(true);
        }
    }

    juce::AudioDeviceManager& manager;
    std::shared_ptr<Take> take;
    juce::String session;
    Mode mode=Mode::idle;
    bool saving=false, previewOnly=false;
    juce::String pendingAudition;
    double lastSeen=0.0, cursor=0.0, step=1.0;
    int activeChannels=0, physicalChannel=0, packedChannel=0, playEnd=0;
    std::atomic<bool> listening{false}, interrupted{false}, playbackDone{false};
    std::atomic<int> written{0};
    std::atomic<float> level{0.0f};
};

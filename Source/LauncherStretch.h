#pragma once
#include <JuceHeader.h>
#include "PlaybackEngine.h"
#if defined(_MSC_VER)
 #pragma warning(push)
 #pragma warning(disable:4244 4267 4305 4456)
#endif
#include "signalsmith-stretch.h"
#if defined(_MSC_VER)
 #pragma warning(pop)
#endif
#include <array>

// Experimental one-loop adapter. PCM/configure/seek/reset/pre-roll are worker
// work. Once published, only fixed-capacity process/next run on the callback.
struct LauncherStretchSource {
    static constexpr int rate=48000, overlap=240, maxSourceFrames=8*rate;
    juce::AudioBuffer<float> pcm;
    double beats=4, downbeat=0;
    static std::shared_ptr<LauncherStretchSource> prepare(PlaybackEngine& player,const juce::String& stream,juce::int64 key,
        double duration,double lengthBeats,double downbeatSeconds,const std::atomic<bool>& cancelled,juce::String& error) {
        if(duration<.1||duration>8||lengthBeats<1||lengthBeats>64||downbeatSeconds<0||downbeatSeconds>=duration){error=juce::String::fromUTF8("Stretch prototype needs a 0.1–8 second loop, 1–64 beats and a downbeat within its window.");return {};}
        auto source=std::make_shared<LauncherStretchSource>();source->beats=lengthBeats;source->downbeat=downbeatSeconds;
        const int frames=static_cast<int>(std::llround(duration*rate));juce::AudioBuffer<float> input(2,frames),block(2,4096);
        for(int offset=0;offset<frames;offset+=4096){
            if(cancelled.load()){error="Stretch source preparation cancelled.";return {};}
            const int n=juce::jmin(4096,frames-offset);block.clear();player.fillTrackBuffer(stream,block,static_cast<double>(offset)/rate,n,rate,false,key);
            if(player.hasOfflineSourceReadFailure()){error="Stretch source read failed.";return {};}
            for(int c=0;c<2;++c)for(int i=0;i<n;++i){const float sample=block.getSample(c,i);if(!std::isfinite(sample)){error="Stretch source contains non-finite audio.";return {};}input.setSample(c,offset+i,sample);}
        }
        // Crossfade the rotated tail into the head during the first 5 ms.
        // The preceding cycle ends just before that tail; the blend ends just
        // before the ordinary head resumes. Beat length includes the overlap.
        const int length=frames-overlap,rotation=static_cast<int>(std::llround(downbeatSeconds*rate))%frames;
        source->pcm.setSize(2,length);
        for(int c=0;c<2;++c)for(int i=0;i<length;++i){
            const int at=(rotation+i)%frames;float sample=input.getSample(c,at);
            if(i<overlap){const float blend=static_cast<float>(i)/(overlap-1);const int tail=(rotation+length+i)%frames;sample=input.getSample(c,tail)*(1-blend)+sample*blend;}
            source->pcm.setSample(c,i,sample);
        }
        return source;
    }
};
class LauncherStretchVoice {
public:
    static constexpr int quantum=64;
    explicit LauncherStretchVoice(std::shared_ptr<const LauncherStretchSource> prepared):source(std::move(prepared)){
        engine.presetDefault(2,static_cast<float>(LauncherStretchSource::rate),true);engine.setTransposeFactor(1);engine.setFormantFactor(1);
        input.setSize(2,juce::jmax(16384,engine.inputLatency()));
    }
    int outputLatency()const noexcept{return engine.outputLatency();}
    int latency()const noexcept{return engine.inputLatency()+engine.outputLatency();}
    double framesPerBeat()const noexcept{return source->pcm.getNumSamples()/source->beats;}
    bool ratioAllowed(double delta,int count)const noexcept{return std::isfinite(delta)&&delta/count>=.5-1e-8&&delta/count<=2+1e-8;}
    template<class Clock,class Alive>
    bool prime(double start,const Clock& beatAt,const Alive& alive){
        engine.reset();const int latency=engine.inputLatency();read(0,latency);inputCursor=latency;
        engine.seek(input.getArrayOfReadPointers(),latency,1);
        const double origin=beatAt(start);int cursor=-engine.outputLatency();
        while(cursor<0){if(!alive())return false;const int n=juce::jmin(quantum,-cursor);
            const double at=start+static_cast<double>(cursor+engine.outputLatency())/LauncherStretchSource::rate;
            const double delta=(beatAt(at+static_cast<double>(n)/LauncherStretchSource::rate)-beatAt(at))*framesPerBeat();
            if(!ratioAllowed(delta,n))return false;
            const double next=latency+(beatAt(at+static_cast<double>(n)/LauncherStretchSource::rate)-origin)*framesPerBeat();
            if(!process(next,n))return false;cursor+=n;
        }
        outputPosition=quantum;emitted=0;consumed=static_cast<double>(inputCursor);return true;
    }
    bool needsBlock()const noexcept{return outputPosition==quantum;}
    bool generate(double delta)noexcept{
        if(!ratioAllowed(delta,quantum))return false;consumed+=delta;return process(consumed,quantum);
    }
    std::array<float,2> next()noexcept{
        const float fade=juce::jmin(1.0f,static_cast<float>(emitted++)/LauncherStretchSource::overlap);
        const auto result=std::array<float,2>{output[0][static_cast<size_t>(outputPosition)]*fade,output[1][static_cast<size_t>(outputPosition)]*fade};++outputPosition;return result;
    }
private:
    signalsmith::stretch::SignalsmithStretch<float,void,true> engine{0};
    std::shared_ptr<const LauncherStretchSource> source;
    juce::AudioBuffer<float> input;
    std::array<std::array<float,quantum>,2> output{};
    juce::int64 inputCursor=0,emitted=0;
    double consumed=0;
    int outputPosition=quantum;
    void read(juce::int64 first,int count)noexcept{
        const auto length=source->pcm.getNumSamples();
        for(int c=0;c<2;++c)for(int i=0;i<count;++i)input.setSample(c,i,source->pcm.getSample(c,static_cast<int>((first+i)%length)));
    }
    bool process(double next,int count)noexcept{
        const auto cursor=static_cast<juce::int64>(std::llround(next));const auto n=cursor-inputCursor;
        if(n<0||n>input.getNumSamples())return false;read(inputCursor,static_cast<int>(n));float* out[]{output[0].data(),output[1].data()};
        engine.process(input.getArrayOfReadPointers(),static_cast<int>(n),out,count);inputCursor=cursor;outputPosition=0;
        for(int c=0;c<2;++c)for(int i=0;i<count;++i)if(!std::isfinite(output[static_cast<size_t>(c)][static_cast<size_t>(i)]))return false;
        return true;
    }
};

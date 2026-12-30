#pragma once
#include "BuiltInRatePole.h"

// Snapshot, mono adaptations of OpenStudioPianoInstrument and the desktop
// plucked loop. Parameters are ordered in acoustic.ts. Controllers share
// the Basic Synth output-frame clock, including the release beyond key-up.
namespace {
constexpr float tau = juce::MathConstants<float>::twoPi;
float attackNoise(unsigned age,unsigned pitch) {
    const float x = float(age * 1103515245u + pitch * 12345u);
    return std::sin(x * .0000137f) * std::sin(x * .000091f);
}

struct PianoVoice {
    enum {Model,Tone,Body,ReleaseMs,Level,Hammer,Resonance,Curve,Colour};
    const float* c;
    unsigned note;
    float velocity, contrast, modelTone, seconds;
    float phases[5] {};
    PianoVoice(const float* parameters,unsigned pitch,float level):c(parameters),note(pitch) {
        velocity = std::pow(level,std::exp2(c[Curve]));
        contrast = c[Colour] * (velocity - .5f);
        modelTone = c[Model]==1 ? 1.22f : c[Model]==2 ? .72f : 1.f;
        const float bright=juce::jlimit(.35f,1.35f,.72f+(float(note)-60.f)*.008f);
        seconds=.85f+c[Body]*2.6f+(1.f-bright)*.4f;
    }
    float process(unsigned age,float frequency) {
        const float t=float(age)/rate;
        const auto partial=[&](int n,float ratio,float offset=0) {
            const float delta=frequency*ratio/rate;
            const float phase=builtInFractionalPhase(phases[n],delta);
            return std::sin(tau*phase+offset)*juce::jlimit(0.f,1.f,(.48f-delta)*10.f);
        };
        const float colour = 1.4f*contrast;
        const float strike = attackNoise(age,note)*std::exp(-t/(.012f*(1.f-contrast)))*
            (.012f+c[Hammer]*.045f)*modelTone*(1.f+colour);
        const float tone=c[Tone]*modelTone;
        const float sum=partial(0,1.f)*(.82f+c[Body]*.28f)
            + partial(1,2.003f)*(.24f+tone*.20f)*std::exp(-t/1.1f)*(1.f+colour*.45f)
            + partial(2,3.011f)*(.13f+tone*.15f)*std::exp(-t/.74f)*(1.f+colour*.75f)
            + partial(3,5.031f)*(.04f+tone*.08f)*std::exp(-t/.42f)*(1.f+colour)
            + partial(4,1.497f,.7f)*c[Resonance]*.09f*std::exp(-t/3.8f) + strike;
        return sum*std::exp(-t/seconds)*velocity*.78f*(c[Model]==2?.72f:1.f);
    }
};

// A single reusable 48 kHz delay line, derived from BuiltInPluckedLoop.h.
// A read is valid only after this note has filled that much history. The
// desktop pool of 256 lines and JUCE buffers is unnecessary for a note
// rendered to completion before the next one starts.
struct GuitarVoice {
    enum {Model,Tone,Body,ReleaseMs,Level,Pick,Decay,Damping,Position,Hardness,Pickup,Mute,Mix,SpeedHz,DepthMs};
    static constexpr unsigned size=2408;
    const float* c;
    unsigned note, burst, pickDelay;
    float velocity, delay, coefficient, pole, pickupBright;
    float line[size];
    float first=0,second=0,excitation=0,filtered=0,loss=0,last=0;
    GuitarVoice(const float* parameters,unsigned pitch,float level):c(parameters),note(pitch),velocity(level) {
        const float period=rate/(440.f*std::exp2((float(note)-69.f)/12.f));
        delay=period-1.f;
        burst=unsigned(std::round(period));
        pickDelay=std::max(1u,unsigned(std::round(burst*c[Position])));
        coefficient=.06f+.9f*c[Hardness]*(.3f+.7f*velocity);
        const float bright=juce::jlimit(.55f,1.45f,.78f+(float(note)-52.f)*.009f);
        pole=.12f+c[Tone]*.46f+bright*.08f;
        pickupBright=c[Model]==0?1.08f:c[Model]==1?1.22f:c[Model]==2?.96f:1.18f;
    }
    float noise(unsigned age) const {
        if (age>=burst) return 0;
        unsigned bits=(note+1u)*2654435761u+age*747796405u;
        bits=(bits^(bits>>16))*2246822519u;
        bits^=bits>>13;
        return float(bits & 65535u)/32768.f-1.f;
    }
    float read(unsigned age,float lag) const {
        if (lag>age || lag>size-1 || lag<1) return 0;
        const unsigned from=age-unsigned(lag);
        const float a=line[from%size],fraction=lag-std::floor(lag);
        return fraction ? a + (line[(from-1)%size]-a)*fraction : a;
    }
    float process(unsigned age,float frequency) {
        if (frequency!=last) {
            loss=std::exp(-6.907755f/(frequency*std::max(.03f,c[Decay]*(1.f-.97f*c[Mute]))));
            last=frequency;
        }
        delay+=(rate/frequency-1.f-delay)*.006920388f;
        const float tap=read(age,delay), b=.25f*c[Damping];
        const float feedback=b*tap+(1.f-2.f*b)*first+b*second;
        second=first;
        first=tap;
        excitation+=coefficient*((noise(age)-noise(age-pickDelay))*.35f-excitation);
        const float written=excitation+loss*feedback;
        const float pickup=written-read(age,std::max(1.f,(delay+1.f)*c[Pickup]));
        line[age%size]=written;
        const float pluck=attackNoise(age,note+37u)*std::exp(-float(age)/(rate*.018f))*(.02f+c[Pick]*.075f);
        const float raw=(pickup*(1.f-.15f*c[Body])+written*c[Body]*.30f)*1.8f + pluck*c[Pick]*pickupBright;
        filtered+=pole*(raw-filtered);
        const float amp=c[Model]>=2 ? std::tanh(filtered*(1.08f+c[Body]*.24f)) : filtered;
        return amp*velocity*.72f;
    }
};

template<class T>
void renderAcoustic(T& instrument, unsigned gate, unsigned count, unsigned frames, float attack) {
    const float hz=440.f*std::exp2((float(instrument.note)-69.f)/12.f);
    const float gain=std::pow(10.f,instrument.c[T::Level]/20.f);
    const float release=std::max(1.f,instrument.c[T::ReleaseMs]*48.f);
    unsigned i=0;
    for (unsigned j=0; j<count; ++j) {
        const auto& step=input.steps[j];
        for (unsigned k=0;k<unsigned(step.frames);++k,++i) {
            const float expression = j && k<96 ? step.from+(step.to-step.from)*(k/96.f) : step.to;
            const float env=std::min({1.f,float(i+1)/(rate*attack),float(frames-i-1)/96.f,
                i<gate ? 1.f : std::max(0.f,1.f-float(i-gate+1)/release)});
            if (expressionLane.count) {
                const float bent=juce::jlimit(21.f,18000.f,hz*step.ratio*expressionLane.next(i));
                samples[i]=expressionLane.color(instrument.process(i,bent))*gain*env*expression;
            } else samples[i]=instrument.process(i,hz*step.ratio)*gain*env*expression;
        }
    }
}
}

extern "C" const float* acousticNote(unsigned note, unsigned velocity, unsigned gate, unsigned count, unsigned guitar) {
    if (note<24 || note>95 || !velocity || velocity>127 || guitar>1) return nullptr;
    const auto& c=input.controls;
    for (unsigned n=0;n<(guitar?15u:9u);++n)
        if (!std::isfinite(c[n]) || std::abs(c[n])>5000) return nullptr;
    if (c[3]<40 || c[4]>0 || c[4]<-36 || (guitar && (c[8]<.05f || c[8]>.5f || c[10]<.05f || c[10]>.5f ||
        c[13]<.05f || c[13]>5.f || c[14]<0 || c[14]>6.f))) return nullptr;
    const unsigned frames=voiceFrames(gate,count);
    if (!frames) return nullptr;
    const float v=float(velocity)/127.f;
    if (!guitar) {
        PianoVoice piano(c,note,v);
        renderAcoustic(piano,gate,count,frames,.0038f);
    } else {
        GuitarVoice strings(c,note,v);
        renderAcoustic(strings,gate,count,frames,.0028f);
        const float mix=c[GuitarVoice::Mix];
        if (mix>0) {
            // Read only earlier dry frames, processing backwards in place.
            for (unsigned i=frames;i--;) {
                const float phase=tau*c[GuitarVoice::SpeedHz]*i/rate;
                float wet=0;
                for (float offset:{0.f,tau*.25f}) {
                    const float lag=48.f*(12.f+c[GuitarVoice::DepthMs]*std::sin(phase+offset));
                    if (lag>i) continue;
                    const unsigned from=i-unsigned(lag);
                    const float x=samples[from];
                    wet+=from ? x+(samples[from-1]-x)*(lag-std::floor(lag)) : x;
                }
                samples[i]=samples[i]*(1.f-mix)+wet*.5f*mix*std::min(1.f,float(frames-i-1)/96.f);
            }
        }
    }
    return samples;
}

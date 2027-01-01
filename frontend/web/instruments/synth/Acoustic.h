#pragma once
#include "BuiltInRatePole.h"
#include "BuiltInPianoTouch.h"
#include "BuiltInStringExcitation.h"
#include "BuiltInStringLoss.h"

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
    BuiltInPianoTouch touch;
    PianoVoice(const float* parameters,unsigned pitch,float level)
        :c(parameters),note(pitch),touch(int(c[Model]),c[Tone],c[Hammer]) {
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
        const float tone=c[Tone]*modelTone;
        const float root=partial(0,1.f), second=partial(1,2.003f);
        const float third=partial(2,3.011f), fifth=partial(3,5.031f);
        const float decay=std::exp(-t/.42f);
        const float board=partial(4,1.497f,.7f)*c[Resonance]*.09f*std::exp(-t/3.8f);
        const float noise = t < BuiltInPianoTouch::contactEnd ? attackNoise(age,note)*std::exp(-t/(.012f*(1.f-contrast)))*
            (.012f+c[Hammer]*.045f)*modelTone*(1.f+colour) : 0.f;
        const float strike=touch.strike(t,frequency/rate,noise,board,second,third,fifth,decay,1.f+colour);
        const float sum=root*(.82f+c[Body]*.28f)
            + second*(.24f+tone*.20f)*std::exp(-t/1.1f)*(1.f+colour*.45f)
            + third*(.13f+tone*.15f)*std::exp(-t/.74f)*(1.f+colour*.75f)
            + fifth*(.04f+tone*.08f)*decay*(1.f+colour)
            + board + strike;
        return sum*std::exp(-t/seconds)*velocity*.78f*(c[Model]==2?.72f:1.f);
    }
};

// A single reusable 48 kHz delay line, derived from BuiltInPluckedLoop.h.
// A read is valid only after this note has filled that much history. The
// desktop pool of 256 lines and JUCE buffers is unnecessary for a note
// rendered to completion before the next one starts.
struct GuitarVoice {
    enum {Model,Tone,Body,ReleaseMs,Level,Pick,Decay,Damping,Position,Hardness,Pickup,Mute,Mix,SpeedHz,DepthMs};
    // Enforce guitarFields even for raw WASM callers. In particular, a
    // non-physical hardness or tone could turn a one-pole into gain.
    static bool valid(const float* p) {
        const auto unit=[&](unsigned id){return p[id]>=0 && p[id]<=1;};
        return p[Model]>=0 && p[Model]<=3 && std::floor(p[Model])==p[Model] &&
            unit(Tone) && unit(Body) && p[ReleaseMs]>=40 && p[ReleaseMs]<=2000 &&
            p[Level]>=-36 && p[Level]<=0 && unit(Pick) && p[Decay]>=.2f && p[Decay]<=8 &&
            unit(Damping) && p[Position]>=.05f && p[Position]<=.5f && unit(Hardness) &&
            p[Pickup]>=.05f && p[Pickup]<=.5f && unit(Mute) && unit(Mix) &&
            p[SpeedHz]>=.05f && p[SpeedHz]<=5 && p[DepthMs]>=0 && p[DepthMs]<=6;
    }
    static constexpr unsigned size=2408;
    const float* c;
    unsigned note, burst, pickDelay;
    BuiltInStringExcitation release;
    BuiltInStringLoss::Body body;
    float velocity, delay, coefficient, pole, pickupBright;
    float line[size];
    float first=0,second=0,excitation=0,filtered=0,loss=0,last=0;
    GuitarVoice(const float* parameters,unsigned pitch,float level):c(parameters),note(pitch),velocity(level) {
        const float period=rate/(440.f*std::exp2((float(note)-69.f)/12.f));
        delay=period-1.f;
        burst=unsigned(std::round(period));
        release.prepare(note,burst);
        pickDelay=std::max(1u,unsigned(std::round(burst*c[Position])));
        coefficient=.06f+.9f*c[Hardness]*(.3f+.7f*velocity);
        const float bright=juce::jlimit(.55f,1.45f,.78f+(float(note)-52.f)*.009f);
        pole=.12f+c[Tone]*.46f+bright*.08f;
        pickupBright=c[Model]==0?1.08f:c[Model]==1?1.22f:c[Model]==2?.96f:1.18f;
    }
    float process(unsigned age,float frequency) {
        // As on desktop, reserve at least three samples per circulation,
        // even on a four-octave MPE bend from the highest key.
        frequency=std::min(frequency,rate/3.f);
        if (frequency!=last) {
            loss=std::exp(-6.907755f/(frequency*std::max(.03f,c[Decay]*(1.f-.97f*c[Mute]))));
            last=frequency;
        }
        delay+=(rate/frequency-1.f-delay)*.006920388f;
        const BuiltInStringLoss::DelayLine taps{line,int(size),int(age%size),int(age)};
        const float tap=taps.feedback(delay), b=BuiltInStringLoss::damping(c[Damping],delay);
        const float feedback=b*tap+(1.f-2.f*b)*first+b*second;
        second=first;
        first=tap;
        excitation+=coefficient*(release.sample(age,pickDelay)-excitation);
        excitation=BuiltInStringLoss::retire(excitation);
        const float written=BuiltInStringLoss::retire(excitation+loss*feedback);
        const float pickup=written-taps.pickup(std::max(1.f,(delay+1.f)*c[Pickup]));
        line[age%size]=written;
        const float pluck=age<rate*BuiltInStringLoss::pickSeconds
            ? attackNoise(age,note+37u)*std::exp(-float(age)/(rate*.018f))*(.02f+c[Pick]*.075f) : 0.f;
        const float raw=body.process(pickup,c[Body],BuiltInStringLoss::body48)*1.8f + pluck*c[Pick]*pickupBright;
        filtered=BuiltInStringLoss::retire(filtered+pole*(raw-filtered));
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
    if (guitar ? !GuitarVoice::valid(c) : (c[3]<40 || c[4]>0 || c[4]<-36)) return nullptr;
    if (!guitar) {
        // Validate raw WASM callers before any float-to-enum conversions or
        // exponentials. The UI and archive use the same acoustic.ts ranges.
        const auto unit=[](float value) { return value>=0 && value<=1; };
        const float model=c[PianoVoice::Model];
        if (model<0 || model>2 || model!=std::floor(model) || c[PianoVoice::ReleaseMs]<80 ||
            !unit(c[PianoVoice::Tone]) || !unit(c[PianoVoice::Body]) || !unit(c[PianoVoice::Hammer]) ||
            !unit(c[PianoVoice::Resonance]) || std::abs(c[PianoVoice::Curve])>1 ||
            !unit(c[PianoVoice::Colour])) return nullptr;
    }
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

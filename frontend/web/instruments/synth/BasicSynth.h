#pragma once
#include "BuiltInSynthOscillators.h"
#include "BuiltInSynthModulation.h"
#include "VoiceMatrix.h"

// Fixed layout shared with synth.ts. Controller runs are expressed in output
// frames, so pitch bend never stretches the ADSR, LFO or the following note.
namespace {
enum Parameter {
    Attack, Decay, Sustain, Release, Cutoff, Brightness, Sub, Blend,
    OscA, OscB, Detune, Air, Output, Filter, Resonance, KeyTrack,
    Amount, Destination, Speed, Depth, Shape,
    Independent, FilterAttack, FilterDecay, FilterSustain, FilterRelease, VelocityDepth,
    ParameterCount
};
constexpr unsigned maxRuns = 128;
struct Run { float frames, ratio, from, to; };
struct Input {
    float controls[ParameterCount];
    Run steps[maxRuns];
    float matrix[4 + 3 * 8];
};
static_assert(sizeof(Input) == sizeof(float) * (ParameterCount + 4 * maxRuns + 28));
Input input {};
BuiltInSynthModulation modulation;
bool prepared = false;

unsigned voiceFrames(unsigned gate, unsigned count) {
    if (!gate || !count || count > maxRuns) return 0;
    unsigned frames = 0;
    for (unsigned j = 0; j < count; ++j) {
        const auto& step = input.steps[j];
        if (!(step.frames > 0 && step.frames <= capacity - frames &&
              step.ratio >= .88f && step.ratio <= 1.13f && step.from >= 0 && step.from <= 1 &&
              step.to >= 0 && step.to <= 1) || step.frames != std::floor(step.frames)) return 0;
        frames += unsigned(step.frames);
    }
    if (gate > frames || !reserveVoice(frames)) return 0;
    return frames;
}

void advancePhase(float& phase, float delta) {
    phase += delta;
    if (phase >= 1.f) phase -= 1.f;
}
}

extern "C" Input* synthData(unsigned count) {
    return count == ParameterCount ? &input : nullptr;
}

// Called only after validatePattern checks the exact parameter names and
// desktop ranges. Bound every arena write independently of the caller.
template<bool routed>
static const float* renderSynth(unsigned note, unsigned velocity, unsigned gate, unsigned count) {
    if (note < 24 || note > 95 || velocity == 0 || velocity > 127 ||
        !count || count > maxRuns || !gate) return nullptr;
    const auto& c = input.controls;
    for (float v : c) if (!std::isfinite(v) || std::abs(v) > 20000.f) return nullptr;
    if (c[Release] < 5 || c[Release] > 5000 || c[Cutoff] < 20 || c[Resonance] < .5f || c[Speed] < .05f || c[Speed] > 20 ||
        c[Detune] < 0 || c[Detune] > 35 || c[Output] > 0 || c[Output] < -36 ||
        c[Depth] < 0 || c[Depth] > 1) return nullptr;
    VoiceMatrix matrix;
    if constexpr (routed)
        if (!matrix.prepare(input.matrix,int(c[OscA]),int(c[OscB]))) return nullptr;
    const unsigned frames=voiceFrames(gate,count);
    if (!frames) return nullptr;

    const std::array<float,9> values {c[Filter], c[Cutoff], c[Resonance], c[KeyTrack],
        c[Amount], c[Destination], c[Speed], c[Depth], c[Shape]};
    if (!prepared) {
        modulation.prepare(rate, values);
        prepared = true;
    } else modulation.setTargets(values,true);
    const auto frame = modulation.next();
    BuiltInSynthModulation::Voice voice;
    BuiltInSynthEnvelope amp, filter;
    const float velocityGain = velocity / 127.f;
    amp.start(rate, c[Attack], c[Decay], c[Sustain], c[Release], velocityGain, 0);
    filter.start(rate, c[FilterAttack], c[FilterDecay], c[FilterSustain], c[FilterRelease], velocityGain, c[VelocityDepth]);
    const float gain = velocityGain * std::pow(10.f,c[Output]/20.f);
    const float baseDetune = std::exp2(c[Detune]/1200.f);
    const float base = 440.f / rate * std::exp2((float(note) - 69.f) / 12.f);
    const float keyboard = (note-24.f) / 71.f;
    float phaseA = 0, phaseB = .25f, phaseSub = 0, legacy = 0;
    const bool clipped = matrix.releaseRouted || frames - gate < unsigned(std::round(c[Release] * 48.f));
    unsigned i = 0;
    for (unsigned j = 0; j < count; ++j) {
        const auto& step = input.steps[j];
        const float wheel = routed ? std::log2(step.ratio) * 6.f : 0;
        for (unsigned k = 0; k < unsigned(step.frames); ++k, ++i) {
            const float expression = j && k < 96 ? step.from + (step.to - step.from) * (k / 96.f) : step.to;
            // Envelope and LFO rate use the previous sample's offsets, as
            // in the desktop voice. This also bounds self-modulation.
            const auto& r=matrix.values;
            const float env = amp.next(i >= gate,r[10],r[11],r[12],r[13]);
            const float independent = routed || c[Independent]
                ? filter.next(i >= gate,r[14],r[15],r[16],r[17]) : 0;
            const float filterEnv = c[Independent] ? independent : env;
            auto current = frame;
            if (r[20]) current.rate=juce::jlimit(.01f,100.f,frame.rate*std::exp2(4*r[20]));
            const float lfo = routed || frame.depth ? modulation.lfo(voice, current) : 0;
            if constexpr (routed) {
                matrix.next(velocityGain,expression,wheel,keyboard,env,independent,lfo);
                current.depth=juce::jlimit(0.f,1.f,frame.depth+r[21]);
                current.envelope=juce::jlimit(-8.f,8.f,frame.envelope+4*r[18]);
                current.keyTrack=juce::jlimit(0.f,1.f,frame.keyTrack+r[19]);
                if (r[7]) current.q=juce::jlimit(.5f,12.f,frame.q*std::exp2(4*r[7]));
            }
            const float blend=juce::jlimit(0.f,1.f,c[Blend]+r[3]);
            const float bright=juce::jlimit(0.f,1.f,c[Brightness]+r[9]);
            const float weightA=1.16f*(1.f-blend), weightB=2.f*blend*(.22f+bright*.18f);
            const float pole=.04f+bright*bright*.46f;
            const float air=juce::jlimit(0.f,.25f,c[Air]+.25f*r[6]);
            const float sub=juce::jlimit(0.f,.8f,c[Sub]+.8f*r[5]);
            const float bend = lfo * current.depth * current.destination[2];
            float delta = base * step.ratio * (bend ? std::exp2(bend / 6.f) : 1.f);
            if (expressionLane.count) delta=std::min(.45f,delta*expressionLane.next(i));
            if (r[1]) delta*=std::exp2(r[1]);
            const float detune = r[4] ? std::exp2(juce::jlimit(0.f,70.f,c[Detune]+35*r[4])/1200.f) : baseDetune;
            const float da=std::min(.45f,(r[22]?delta*std::exp2(2*r[22]):delta)/detune);
            const float db=std::min(.45f,(r[23]?delta*std::exp2(2*r[23]):delta)*detune);
            const float a = routed ? BuiltInSynthOscillators::modulatedSample(matrix.oscillators,0,phaseA,da,r[24],r[26])
                                   : BuiltInSynthOscillators::wave(int(c[OscA]),phaseA,da);
            const float b = routed ? BuiltInSynthOscillators::modulatedSample(matrix.oscillators,1,phaseB,db,r[25],r[27])
                                   : BuiltInSynthOscillators::wave(int(c[OscB]),phaseB,db);
            float oscillator = weightA*a + weightB*b + sub*std::sin(juce::MathConstants<float>::twoPi * phaseSub);
            if (air) {
                const float x = float(i * 1103515245u + note * 12345u);
                oscillator += air * std::sin(x * .0000137f) * std::sin(x * .000091f)
                            * std::exp(-float(i) / (rate * .25f));
            }
            legacy += pole * (oscillator - legacy);
            const float sample = modulation.process(voice, current, oscillator, legacy, int(note), filterEnv, lfo,4*r[0]);
            const float tremolo = 1.f - current.depth * current.destination[3] * .5f * (1.f - lfo);
            const float level = r[2] ? gain*std::pow(10.f,24*r[2]/20.f) : gain;
            // Last 2 ms protect loop and repeated-pitch cut boundaries. A
            // complete release already reaches zero and needs no extra taper.
            const float trim = clipped
                ? std::min(1.f, float(frames - i - 1) / 96.f) : 1.f;
            samples[i] = sample * env * level * tremolo * expression * trim;
            if (expressionLane.count) samples[i]=expressionLane.color(samples[i]);
            advancePhase(phaseA,da);
            advancePhase(phaseB,db);
            advancePhase(phaseSub,delta * .5f);
        }
    }
    return samples;
}

extern "C" const float* synthNote(unsigned note,unsigned velocity,unsigned gate,unsigned count) {
    return renderSynth<false>(note,velocity,gate,count);
}

extern "C" const float* matrixNote(unsigned note,unsigned velocity,unsigned gate,unsigned count) {
    return renderSynth<true>(note,velocity,gate,count);
}

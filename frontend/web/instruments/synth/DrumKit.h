#pragma once
#include "BuiltInDrumArticulations.h"

// The eight fixed portable input notes stay intact in MIDI. Select the
// desktop articulation independently of the recorded trigger.
namespace {
BuiltInDrumArticulations::Voice kitVoice(unsigned note, unsigned style) {
    using namespace BuiltInDrumArticulations;
    switch (note) {
        case 36: return identify(0,36);
        case 38: return snare(int(style));
        case 42: return hat(style == 1,0);
        case 46: return hat(style == 1,1);
        case 41: case 45: return tom(int(note),int(style));
        case 49: return crash(49,style == 1);
        case 51: return ride(int(style));
        default: return {-1,Kind::Legacy,0,"Ignored"};
    }
}
}

extern "C" const float* kitHit(unsigned note, unsigned velocity, unsigned frames, unsigned style,
    float tuning, float room, float tightness, float punch, float curve, float output,
    float pieceLevel, float pieceTuning, float pieceDecay) {
    const auto voice = kitVoice(note,style);
    if (voice.note < 0 || !velocity || velocity > 127 || frames > 2 * rate || style > 4 ||
        !(tuning >= -12 && tuning <= 12 && room >= 0 && room <= 1 && tightness >= 0 && tightness <= 1 &&
          punch >= 0 && punch <= 1 && curve >= -1 && curve <= 1 && output >= -36 && output <= 0 &&
          pieceLevel >= -60 && pieceLevel <= 12 && pieceTuning >= -12 && pieceTuning <= 12 &&
          pieceDecay >= .1f && pieceDecay <= 4) || !reserveVoice(frames)) return nullptr;

    // Same velocity exponent, kick sweep, room partial and gain staging as
    // OpenStudioDrumInstrument, using a mono sum and a bounded tail. Fixed
    // hats have no pedal stream here, so use tightness to shorten the ring.
    const float v = std::pow(float(velocity) / 127.f, 1.65f - .515f * (curve + 1.f));
    const float level = .85f * v * std::pow(10.f,(output + pieceLevel) / 20.f);
    const float base = note == 36 ? 52.f : note == 38 ? 190.f : note == 41 ? 82.f : note == 45 ? 123.f : 440.f;
    const float tuned = base * std::exp2(tuning / 12.f);
    const float scale = std::exp2(pieceTuning / 12.f);
    const float damping = BuiltInDrumArticulations::isHat(voice.kind) ? 1.f + 2.f * tightness : 1.f;
    std::array<float,4> phases {};
    float phase = 0;
    for (unsigned i = 0; i < frames; ++i) {
        const float age = (float(i) / rate) / pieceDecay;
        const float hz = juce::jlimit(20.f,8000.f,(tuned + (note == 36 ? 72.f * std::exp(-age/.035f) : 0.f)) * scale);
        const float x = float(i * 1103515245u + unsigned(voice.note) * 12345u);
        const float noise = std::sin(x * .0000137f) * std::sin(x * .000091f);
        const float sample = BuiltInDrumArticulations::render(voice,phases,hz,rate,age * damping / (.82f+.42f*v),
                                                              noise,v,.65f,punch);
        const float tail = room * .08f * std::sin(juce::MathConstants<float>::twoPi * phase + voice.note)
                         * std::exp(-age / .9f);
        phase += hz * .37f / rate;
        phase -= std::floor(phase);
        const float edge = std::min({1.f,float(i)/12.f,float(frames-i-1)/192.f});
        samples[i] = (sample + tail) * level * edge;
    }
    return samples;
}

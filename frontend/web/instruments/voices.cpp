#include "BuiltInDrumArticulations.h"

// One reusable offline voice. The browser mixes copies on a sample clock,
// outside the audio callback. Grow only on demand for long, bent notes.
namespace {
constexpr unsigned rate = 48000;
// Eight bars at 20 BPM with a two-semitone bend. The scope of a bank is
// a single audition dialog or one offline worker. All memory dies with it.
constexpr unsigned capacity = rate * 96 * 9 / 8;
constexpr unsigned pageSize = 65536;
constexpr unsigned pageFrames = pageSize / sizeof(float);
unsigned allocatedPages = 0;
float* samples = nullptr;
bool liveOnly = false;

float drum(unsigned note, unsigned age, float velocity, std::array<float, 4>& phases,
           const BuiltInDrumArticulations::Voice& articulation) {
    // Default tuning and attack sweep from OpenStudioDrumInstrument.
    const float t = float(age) / rate;
    const float hz = note == 36 ? 52.f + 72.f * std::exp(-t / .035f) :
                     note == 38 ? 190.f : note == 41 ? 82.f : note == 45 ? 123.f : 440.f;
    const float x = float(age * 1103515245u + note * 12345u);
    const float noise = std::sin(x * .0000137f) * std::sin(x * .000091f);
    return BuiltInDrumArticulations::render(articulation, phases, hz, rate, t / (.82f + .42f * velocity),
                                            noise, velocity, 0.f, .5f);
}

float* reserveVoice(unsigned frames, unsigned channels = 1) {
    if (liveOnly || !frames || frames > capacity || !channels || channels > 2) return nullptr;
    frames *= channels; // bounded per channel above, before multiplication
    // This freestanding module has a single arena above its static memory.
    // Refuse to extend if another owner has grown the arena. No libc heap or
    // growth factor, at most one partial page beyond the longest requested note.
    const unsigned pages = (frames + pageFrames - 1u) / pageFrames;
    if (pages > allocatedPages) {
        const unsigned prior = __builtin_wasm_memory_size(0);
        if (samples && reinterpret_cast<unsigned>(samples) + allocatedPages * pageSize != prior * pageSize)
            return nullptr;
        if (__builtin_wasm_memory_grow(0, pages - allocatedPages) != prior)
            return nullptr;
        if (!samples) samples = reinterpret_cast<float*>(prior * pageSize);
        allocatedPages = pages;
    }
    return samples;
}
}

#include "synth/Expression.h"
#include "synth/BasicSynth.h"
#include "synth/DrumKit.h"
#include "synth/Acoustic.h"
#include "synth/StudioBank.h"

// The pitched voices are local synths. No samples or preset sequences.
extern "C" const float* render(unsigned voice, unsigned note, unsigned frames, unsigned velocity) {
    if (voice > 7 || note < 24 || note > 95 || velocity == 0 || velocity > 127 ||
        !reserveVoice(frames)) return nullptr;
    const float gain = float(velocity) / 127.f;
    const auto articulation = BuiltInDrumArticulations::identify(0, int(note));
    std::array<float, 4> phases {};
    const float frequency = 440.f * std::exp2((float(note) - 69.f) / 12.f);
    const float radians = juce::MathConstants<float>::twoPi * frequency;
    double bentPhase=0;
    const float attack = voice == 5 ? .09f : voice == 0 ? .006f : voice == 3 ? .0004f : .002f;
    for (unsigned i = 0; i < frames; ++i) {
        const float t = float(i) / rate;
        const float phase = expressionLane.count ? float(bentPhase) : t * radians;
        if (expressionLane.count)
            bentPhase+=std::min(2.9,double(radians)*expressionLane.next(i)/rate);
        float sample;
        switch (voice) {
          case 0: // Tine-like attack with a decaying second partial.
            sample = (.78f * std::sin(phase) + gain * .28f * std::sin(phase * 2.002f) * std::exp(-6.f * t)
                      + .1f * std::sin(phase * 3.005f) * std::exp(-2.f * t)) * std::exp(-1.7f * t);
            break;
          case 1:
            sample = (.72f * std::sin(phase) + .29f * std::sin(2.f * phase) +
                       gain * .2f * std::sin(4.f * phase) * std::exp(-12.f * t)) * std::exp(-6.5f * t);
            break;
          case 2:
            sample = (.85f * std::sin(phase) + .24f * std::sin(phase * 2.f) +
                      .12f * std::sin(phase * 3.f) * std::exp(-4.f * t)) * std::exp(-.55f * t);
            break;
          case 4: // Three drawbars and a gentle tremolo.
            sample = (.59f * std::sin(phase) + .26f * std::sin(2.f * phase) +
                      .14f * std::sin(3.f * phase)) * (.93f + .07f * std::sin(t * 33.f));
            break;
          case 5: // Slow attack, two detuned oscillators and one lower octave.
            sample = .36f * std::sin(.9973f * phase) + .36f * std::sin(1.0027f * phase) +
                     .23f * std::sin(.5f * phase);
            break;
          case 6: // Pitched lead with a decaying phase modulation index.
            sample = .8f * std::sin(phase + (.33f + .9f * gain * std::exp(-4.f*t)) * std::sin(phase));
            break;
          case 7: // Inharmonic bell partials decay independently.
            sample = .58f * std::sin(phase) * std::exp(-2.4f*t) +
                     .24f * std::sin(2.71f*phase) * std::exp(-4.f*t) +
                     .17f * std::sin(4.16f*phase) * std::exp(-7.f*t);
            break;
          default:
            sample = drum(note, i, gain, phases, articulation);
        }
        const float envelope = std::min({1.f, t / attack, float(frames - i - 1) / (rate * .01f)});
        if (expressionLane.count) sample=expressionLane.color(sample);
        samples[i] = sample * gain * envelope * .38f;
    }
    return samples;
}

#pragma once
#include "BuiltInInstrumentPerformance.h"
#include <memory>

namespace StudioPerformance { class Bank; }

// Optional factory bank. Its DSP is allocated in prepareToPlay, never during a
// preset change in a live graph. An absent model keeps the original path.
class StudioInstrument
{
public:
    StudioInstrument();
    ~StudioInstrument();
    std::atomic<int> model {0};
    std::atomic<float> colour {.5f}, vibrato {0}, glide {0}, releaseMs {150}, attackMs {900};
    void prepare(double rate);
    void reset() noexcept;
    int active() const noexcept;
    void save(juce::MemoryBlock&) const;
    bool load(const juce::ValueTree&, int minimum, int maximum, int extra = 0, int other = 0);
    bool process(juce::AudioBuffer<float>&, const juce::MidiBuffer&, int channels,
                 float outputGain, BuiltInInstrumentPerformance&) noexcept;
private:
    std::unique_ptr<StudioPerformance::Bank> bank;
    float rate = 48000;
};

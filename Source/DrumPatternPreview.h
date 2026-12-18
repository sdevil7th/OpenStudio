#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <memory>

// Offline isolated stock-instrument rendering. No project MIDI queue or audio
// callback is touched. The caller supplies an unprepared configuration clone.
namespace DrumPatternPreview
{
    juce::var render(std::shared_ptr<juce::AudioProcessor>, const juce::var&, const std::atomic<bool>&);
    bool discard(const juce::String&);
    juce::var runRegression();
}

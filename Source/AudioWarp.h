#pragma once
#include <JuceHeader.h>
#include <atomic>

// Offline, cancellable source-window analysis/rendering. Never called from a
// device callback and never mutates project/PlaybackEngine state.
namespace AudioWarp
{
    juce::var process(const juce::var& request, const std::atomic<bool>& cancelled);
    bool discard(const juce::String& path);
    juce::var runRegression();
}

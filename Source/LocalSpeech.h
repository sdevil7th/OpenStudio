#pragma once
#include <JuceHeader.h>
#include <atomic>

namespace LocalSpeech
{
    juce::var library(const juce::String& action, const juce::var& options);
    juce::var repair(const juce::var& options, const std::atomic<bool>& cancelled);
    juce::var fit(const juce::var& options, const std::atomic<bool>& cancelled);
    juce::var setupStock(const juce::var& options, const std::atomic<bool>& cancelled);
    juce::var synthesize(const juce::var& options, const std::atomic<bool>& cancelled);
    juce::var batch(const juce::var& options, const std::atomic<bool>& cancelled);
    juce::var regression(const juce::File& directory, bool sceneScale=false);
}

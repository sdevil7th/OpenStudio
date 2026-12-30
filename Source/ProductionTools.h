#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <functional>
namespace ProductionTools
{
    using AudioRender = std::function<bool(const juce::String&, double, double, const juce::File&, const std::atomic<bool>&, const juce::var&)>;
    using Progress = std::function<void(const juce::String&, double)>;
    juce::var run(const juce::String& mode, const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled, const AudioRender& render = {}, const Progress& progress = {});
    juce::var library(const juce::String& action, const juce::var& options, const std::atomic<bool>* cancellation = nullptr);
    juce::var parseScore(const juce::String& xml);
    juce::var regression();
}

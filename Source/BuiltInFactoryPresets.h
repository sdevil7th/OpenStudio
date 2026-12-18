#pragma once
#include "BuiltInInstrumentFactoryPresets.h"
#include "BuiltInReverbFactoryPresets.h"

namespace OpenStudioFactoryPresets
{
inline bool isFactory(const juce::String& plugin, const juce::String& name)
{
    return OpenStudioReverbFactoryPresets::isFactory(plugin, name)
        || OpenStudioInstrumentFactoryPresets::find(plugin, name) != nullptr;
}
inline bool buildState(const juce::String& plugin, const juce::String& name, juce::MemoryBlock& state)
{
    return plugin == "OpenStudio Reverb"
        ? OpenStudioReverbFactoryPresets::buildState(name, state)
        : OpenStudioInstrumentFactoryPresets::buildState(plugin, name, state);
}
inline juce::var metadata(const juce::String& plugin, const juce::String& name)
{
    if (plugin == "OpenStudio Reverb")
        if (const auto* voice = OpenStudioReverbFactoryPresets::find(name))
            return OpenStudioReverbFactoryPresets::metadata(*voice);
    if (const auto* voice = OpenStudioInstrumentFactoryPresets::find(plugin, name))
        return OpenStudioInstrumentFactoryPresets::metadata(*voice);
    return {};
}
}

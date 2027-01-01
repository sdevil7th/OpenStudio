#pragma once
#include <juce_core/juce_core.h>

namespace DesktopCloud
{
    // Worker thread only. The WebView receives UI results, never the vault key.
    // Separate local worker. No vault, account or network access is required.
    juce::var localJob(const juce::String& command, const std::atomic<bool>& stopping);
    juce::var perform(const juce::String& command, const std::atomic<bool>& stopping);
}

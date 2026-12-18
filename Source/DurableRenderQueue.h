#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <functional>

class AudioEngine;
// One control/file-worker owner. Cancellation alone is callable concurrently.
class DurableRenderQueue
{
public:
    explicit DurableRenderQueue(const juce::File& directory);
    ~DurableRenderQueue();
    static juce::File defaultRoot();
    juce::var run(const juce::String& action, const juce::var& request,
                  AudioEngine& engine, const juce::var& pluginCatalog,
                  const std::function<bool()>& alive);
    void cancel() noexcept { cancelled.store(true); }
    static void regression(const juce::File&, AudioEngine&, const std::function<void(const juce::String&, bool, const juce::String&)>&);
private:
    juce::File root;
    juce::InterProcessLock ownerLock;
    bool ownsLock = false, initialized = false;
    std::atomic<bool> cancelled { false };
};

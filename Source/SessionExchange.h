#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <mutex>
#include <thread>
#include <deque>
#include "ProductionTools.h"

class AudioEngine;

// Owned offline work. No audio-engine mutation occurs until the frontend has
// reviewed, mapped and published imported tracks through project commands.
class SessionExchange
{
public:
    explicit SessionExchange(AudioEngine* audioEngine = nullptr) : audio(audioEngine) {}
    ~SessionExchange();
    juce::var request(const juce::String& action, const juce::var& options, const ProductionTools::AudioRender& render = {});
    static juce::var regression();
    static juce::File stockInterpreter(const std::atomic<bool>& cancelled);
private:
    AudioEngine* const audio;
    std::mutex mutex;
    std::thread worker;
    std::atomic<bool> cancelled { false }, running { false };
    juce::String jobId;
    juce::var progress;
    // Request-scoped terminal replies survive another tool starting work.
    // The bridge can lose a reply while AAF and production dialogs share this
    // worker. Keep a bounded history; expired requests fail explicitly.
    std::deque<juce::var> terminalReplies;
    void update(const juce::String& phase, double fraction);
    juce::var helper(juce::var options, const juce::File& workspace);
    juce::var exportAAF(const juce::var& options, const juce::File& workspace);
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SessionExchange)
};

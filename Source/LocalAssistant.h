#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <thread>

// Control/background threads only. Fixed loopback provider; no executable tools.
class LocalAssistant
{
public:
    ~LocalAssistant();
    bool start(const juce::String& requestJson);
    bool cancel(const juce::String& requestId);
    bool isRunning() const { return running.load(); }
    juce::var poll() const;
    static juce::var discover();
    static bool isLocalModel(const juce::var& model);
    static juce::var makeRequest(const juce::String& model, const juce::String& prompt, const juce::var& context);
private:
    friend class RuntimeSafetyRegression;
    std::function<juce::var(const juce::String&, const juce::var&)> qualificationTransport;
    juce::var http(const juce::String& path, const juce::var& body, int timeoutMs);
    void publish(const juce::String& state, const juce::String& error = {}, const juce::String& content = {});
    mutable juce::CriticalSection lock;
    std::shared_ptr<juce::WebInputStream> activeStream;
    std::thread worker;
    std::atomic<bool> running { false }, stopped { false };
    juce::String currentId;
    juce::var result;
};

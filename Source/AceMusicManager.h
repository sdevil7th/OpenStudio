#pragma once

#include <JuceHeader.h>
#include <atomic>
#include <thread>

// One foreground ACE Music server, separate from the short-lived song client.
// All filesystem access, probing, installation and process waits run on a worker.
class AceMusicManager
{
public:
    struct Paths { juce::File data, python, script; };
    explicit AceMusicManager(std::function<Paths()> resolve);
    ~AceMusicManager();

    juce::var request(const juce::String& action, bool accepted, const juce::File& selected, bool busy);
    bool transitionActive() const;
    bool ownsService() const;
    // The generation worker pins the service from preflight through song export.
    void setGenerating(bool active);
    bool requestStop();
    bool waitForStop(const std::atomic<bool>& cancelled);
    void shutdown();

private:
    juce::var snapshotLocked(bool busy, const juce::String& error = {}) const;
    void run(juce::String action, const juce::File& selected);
    bool execute(const Paths&, const juce::String& action, juce::String& state, juce::String& message);
    void stopLocked();
    const std::function<Paths()> resolvePaths;
    mutable juce::CriticalSection guard;
    std::thread worker;
    juce::String state, message;
    juce::File root;
    double progress = -1, lastUse = 0;
    bool needsConnector = false;
    bool running = false, installed = false, owned = false, generating = false, stop = false, exiting = false;
    juce::WaitableEvent wake;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(AceMusicManager)
};

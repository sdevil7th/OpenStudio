#pragma once
#include <juce_core/juce_core.h>
#include <mutex>
#include <set>

#if JUCE_WINDOWS
using VoiceRuntimeLock = juce::InterProcessLock;
#else
// JUCE's Unix fcntl locks are process-scoped. Opening a second lock in
// another thread can succeed, and closing it would drop the first lock.
// Reserve each name locally before touching its interprocess descriptor.
class VoiceRuntimeLock
{
public:
    explicit VoiceRuntimeLock(const juce::String& id) : name(id), lock(id) {}
    ~VoiceRuntimeLock() { if (held) exit(); }

    bool enter(int timeout)
    {
        const std::lock_guard<std::mutex> guard(mutex);
        if (!names.insert(name).second) return false;
        held = lock.enter(timeout);
        if (!held) names.erase(name);
        return held;
    }
    void exit()
    {
        const std::lock_guard<std::mutex> guard(mutex);
        jassert(held);
        lock.exit();
        names.erase(name);
        held = false;
    }
private:
    inline static std::mutex mutex;
    inline static std::set<juce::String> names;
    const juce::String name;
    juce::InterProcessLock lock;
    bool held = false;
};
#endif

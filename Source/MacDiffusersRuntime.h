#pragma once
#include <JuceHeader.h>

#if JUCE_MAC
#include <sys/stat.h>

namespace MacDiffusersRuntime
{
inline bool canProvision()
{
   #if defined(__arm64__)
    if (__builtin_available(macOS 14.0, *)) return true;
   #endif
    return false;
}

inline bool validSlot(const juce::String& name)
{
    return name.length() == 36 && name.startsWith("env-")
        && name.substring(4).containsOnly("0123456789abcdef");
}

struct Selection
{
    juce::File python;
    juce::String identity;
    bool present = false;
};

// Include replacement at the same path. Never spawn Python to poll the UI.
inline juce::String stamp(const juce::File& file)
{
    struct stat info {};
    if (::stat(file.getFullPathName().toRawUTF8(), &info) != 0) return "-";
    return juce::String((juce::int64) info.st_dev) + "/" + juce::String((juce::int64) info.st_ino)
        + "/" + juce::String((juce::int64) info.st_mtimespec.tv_sec)
        + "/" + juce::String((juce::int64) info.st_mtimespec.tv_nsec);
}

// The old flat venv is eligible only if no selection is present.
// Never use the standalone bootstrap interpreter as a generation worker.
inline Selection select(const juce::File& root)
{
    auto venv = root;
    const auto active = root.getChildFile("active.json");
    Selection result;
    if (root.isSymbolicLink() || active.isSymbolicLink())
        return { {}, {}, true };
    if (active.exists())
    {
        result.present = true;
        if (!active.existsAsFile() || active.getSize() > 4096) return result;
        const auto doc = juce::JSON::parse(active);
        const auto slot = doc["slot"].toString();
        const auto recipe = doc["recipeSha256"].toString();
        if (doc["schemaVersion"] != juce::var(1) || !validSlot(slot)
            || recipe.length() != 64 || !recipe.containsOnly("0123456789abcdef")) return result;
        const auto folder = root.getChildFile(slot);
        venv = folder.getChildFile("venv");
        const auto base = folder.getChildFile("python");
        const auto executable = base.getChildFile("bin/python3.11");
        if (folder.isSymbolicLink() || venv.isSymbolicLink() || base.isSymbolicLink()
            || base.getChildFile("bin").isSymbolicLink() || executable.isSymbolicLink()
            || !executable.existsAsFile() || stamp(executable) != stamp(venv.getChildFile("bin/python3"))) return result;
        result.identity = recipe + ":" + stamp(active);
    }

    const auto cfg = venv.getChildFile("pyvenv.cfg");
    const auto bin = venv.getChildFile("bin");
    const auto python = bin.getChildFile("python3");
    result.present = result.present || cfg.exists() || python.exists() || python.isSymbolicLink()
        || root.getChildFile(".openstudio-diffusers-audio-ready-v1").exists();
    if (!cfg.existsAsFile() || cfg.isSymbolicLink() || bin.isSymbolicLink() || !python.existsAsFile()) return result;
    result.python = python;
    result.identity += ":" + python.getFullPathName() + ":" + stamp(python) + ":" + stamp(cfg);
    for (auto minor : { "3.10", "3.11", "3.12" })
        result.identity += ":" + stamp(venv.getChildFile(juce::String("lib/python") + minor + "/site-packages"));
    return result;
}

struct Health
{
    juce::String state, message;
    juce::File python;
};

// Shared by the installer, generation preflight and the actual worker launch.
// A receipt or a legacy ready flag alone never grants execution.
struct Verified
{
    juce::CriticalSection lock;
    juce::String identity;
    Health health;
};

inline Verified& verified()
{
    static Verified cache;
    return cache;
}

inline void remember(const Selection& candidate, bool ok)
{
    auto& cache = verified();
    const juce::ScopedLock guard(cache.lock);
    cache.identity = candidate.identity;
    cache.health = ok ? Health { "ready", "Audio generation runtime verified.", candidate.python }
                      : Health { "incompatible", "The installed audio Python or its packages are incompatible. Repair the audio runtime.", {} };
}

inline Health status(const juce::File& root)
{
    const auto current = select(root);
    if (current.python != juce::File())
    {
        auto& cache = verified();
        const juce::ScopedLock guard(cache.lock);
        if (cache.identity != current.identity) return { "checking", "Checking audio runtime...", {} };
        if (cache.health.state == "ready" || canProvision()) return cache.health;
    }
    if (!canProvision())
        return { "unsupported", "Installing this audio runtime requires Apple Silicon and macOS 14 or later.", {} };
    return current.present ? Health { "incomplete", "The audio generation runtime is incomplete. Repair it to continue.", {} }
                           : Health { "missing", "The audio generation runtime has not been installed.", {} };
}
}
#endif

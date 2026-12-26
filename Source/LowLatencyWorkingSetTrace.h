#pragma once

// Headless-only, opt-in observation. All allocation and Windows queries occur
// outside the callback timer. This records working-set additions, not hard
// faults, elapsed fault costs, or a complete memory-access trace.
class LowLatencyWorkingSetTrace
{
public:
    explicit LowLatencyWorkingSetTrace(bool requested) : enabled(requested)
    {
#if JUCE_WINDOWS
        if (enabled) {
            entries.resize(2048);
            available = ::K32InitializeProcessForWsWatch(::GetCurrentProcess()) != FALSE;
            if (!available) error = ::GetLastError();
        }
#endif
    }

    void begin()
    {
#if JUCE_WINDOWS
        if (!available) return;
        callbackThread = ::GetCurrentThreadId();
        // Drain setup faults, and touch all output storage before timing audio.
        std::fill(entries.begin(), entries.end(), PSAPI_WS_WATCH_INFORMATION_EX {});
        DWORD bytes = static_cast<DWORD>(entries.size() * sizeof(entries.front()));
        const bool drained = ::K32GetWsChangesEx(::GetCurrentProcess(), entries.data(), &bytes) != FALSE;
        error = drained ? ERROR_SUCCESS : ::GetLastError();
        beforeValid = drained || error == ERROR_NO_MORE_ITEMS;
#endif
    }

    void end()
    {
#if JUCE_WINDOWS
        if (!available) return;
        DWORD bytes = static_cast<DWORD>(entries.size() * sizeof(entries.front()));
        const bool read = ::K32GetWsChangesEx(::GetCurrentProcess(), entries.data(), &bytes) != FALSE;
        error = read ? ERROR_SUCCESS : ::GetLastError();
        valid = beforeValid && (read || error == ERROR_NO_MORE_ITEMS);
        count = 0; lost = 0;
        if (read) {
            while (count < entries.size() && entries[count].BasicInfo.FaultingPc != nullptr) ++count;
            if (count < entries.size())
                lost = reinterpret_cast<std::uintptr_t>(entries[count].BasicInfo.FaultingVa);
            else valid = false;
            if (lost != 0) valid = false;
        }
#endif
    }

    juce::var report() const
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("requested", enabled);
        result->setProperty("available", available);
        result->setProperty("valid", valid);
        result->setProperty("scope", "Opt-in Windows working-set additions between outside-timer queries; thread/address attribution only, no hard-fault or cost inference. Not deadline qualification.");
#if JUCE_WINDOWS
        result->setProperty("error", static_cast<juce::int64>(error));
        result->setProperty("lostRecords", static_cast<juce::int64>(lost));
        result->setProperty("callbackThreadId", static_cast<juce::int64>(callbackThread));
        const auto describe = [](const void* address) -> juce::var {
            auto* info = new juce::DynamicObject();
            const auto numeric = reinterpret_cast<std::uintptr_t>(address);
            info->setProperty("address", juce::String::toHexString(static_cast<juce::int64>(numeric)));
            MEMORY_BASIC_INFORMATION memory {};
            if (::VirtualQuery(address, &memory, sizeof(memory)) != 0) {
                info->setProperty("type", static_cast<juce::int64>(memory.Type));
                info->setProperty("protection", static_cast<juce::int64>(memory.Protect));
                info->setProperty("allocationOffset", static_cast<juce::int64>(numeric - reinterpret_cast<std::uintptr_t>(memory.AllocationBase)));
                HMODULE module = nullptr;
                if (memory.Type == MEM_IMAGE && ::GetModuleHandleExW(
                    GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                    reinterpret_cast<LPCWSTR>(address), &module)) {
                    std::array<wchar_t, 32768> path {};
                    const auto length = ::GetModuleFileNameW(module, path.data(), static_cast<DWORD>(path.size()));
                    if (length > 0 && length < path.size()) info->setProperty("module", juce::String(path.data()));
                    info->setProperty("moduleOffset", static_cast<juce::int64>(numeric - reinterpret_cast<std::uintptr_t>(module)));
                }
            }
            return info;
        };
        juce::Array<juce::var> faults;
        for (size_t index = 0; index < count; ++index) {
            const auto& entry = entries[index];
            auto* row = new juce::DynamicObject();
            row->setProperty("threadId", static_cast<juce::int64>(entry.FaultingThreadId));
            row->setProperty("onCallbackThread", entry.FaultingThreadId == callbackThread);
            row->setProperty("instruction", describe(entry.BasicInfo.FaultingPc));
            row->setProperty("page", describe(entry.BasicInfo.FaultingVa));
            faults.add(row);
        }
        result->setProperty("additions", faults);
#endif
        return result;
    }
private:
    bool enabled = false, available = false, valid = false;
#if JUCE_WINDOWS
    bool beforeValid = false;
    DWORD error = ERROR_SUCCESS, callbackThread = 0;
    std::vector<PSAPI_WS_WATCH_INFORMATION_EX> entries;
    size_t count = 0;
    std::uintptr_t lost = 0;
#endif
};

#pragma once

#if JUCE_WINDOWS
#include <windows.h>
#include <algorithm>
#include <array>
#include <vector>

// Owned by one ASIO opening. Query topology and change affinity away from
// the callback. Keep the driver's original mask until stop, even if it
// reuses its thread across openings. Never change process or IRQ affinity.
class WindowsAsioPlacement final : private juce::Thread
{
public:
    using Lanes = std::array<int, 4>;

    explicit WindowsAsioPlacement(const std::atomic<std::uint32_t>& id, std::atomic<int>& cpu)
        : juce::Thread("ASIO thread placement"), threadId(id), callbackCpu(cpu) {}

    ~WindowsAsioPlacement() override
    {
        signalThreadShouldExit();
        waitForThreadToExit(-1);
        if (handle != nullptr)
        {
            GROUP_AFFINITY current {};
            if (previous != 0 && GetThreadGroupAffinity(handle, &current)
                && current.Group == 0 && current.Mask == mask(lanes[0]))
                SetThreadAffinityMask(handle, previous);
            CloseHandle(handle);
        }
    }

    bool configure()
    {
        const auto policy = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_ASIO_PLACEMENT", "auto");
        const int avoid = helperToAvoid(policy);
        if ((policy != "auto" && policy != "flex" && avoid < 0) || GetActiveProcessorGroupCount() != 1)
            return false;
        DWORD_PTR systemMask = 0;
        ULONG count = 0;
        if (!GetProcessAffinityMask(GetCurrentProcess(), &processMask, &systemMask)
            || processMask != systemMask
            || !GetProcessDefaultCpuSets(GetCurrentProcess(), nullptr, 0, &count) || count != 0)
            return false;

        ULONG bytes = 0;
        GetSystemCpuSetInformation(nullptr, 0, &bytes, GetCurrentProcess(), 0);
        if (bytes == 0) return false;
        std::vector<SYSTEM_CPU_SET_INFORMATION> info((bytes + sizeof(SYSTEM_CPU_SET_INFORMATION) - 1)
                                                     / sizeof(SYSTEM_CPU_SET_INFORMATION));
        if (!GetSystemCpuSetInformation(info.data(), bytes, &bytes, GetCurrentProcess(), 0)
            || bytes % sizeof(SYSTEM_CPU_SET_INFORMATION) != 0) return false;
        info.resize(bytes / sizeof(SYSTEM_CPU_SET_INFORMATION));
        DWORD_PTR available = 0;
        if (!selectLanes(info, lanes, &available)) return false;
        if (policy == "flex") spareCores = available;
        if (avoid >= 0) replaceHelper(lanes, available, avoid);
        warmExecutablePages();
        return startThread();
    }

    // Opt-in comparison for one helper with measured interrupt interference.
    // Never infer a noisy CPU from its number or move the ASIO callback.
    static int helperToAvoid(const juce::String& policy)
    {
        const juce::String prefix = "avoid-helper-";
        if (!policy.startsWith(prefix)) return -1;
        const auto cpu = policy.substring(prefix.length());
        if (cpu.isEmpty() || cpu.length() > 2 || !cpu.containsOnly("0123456789")) return -1;
        const auto index = cpu.getIntValue();
        return index < static_cast<int>(sizeof(DWORD_PTR) * 8) ? index : -1;
    }

    static void replaceHelper(Lanes& selected, DWORD_PTR spares, int avoid) noexcept
    {
        const auto it = std::find(selected.begin() + 1, selected.end(), avoid);
        if (it == selected.end() || spares == 0) return;
        for (int cpu = 0; cpu < static_cast<int>(sizeof(DWORD_PTR) * 8); ++cpu)
            if ((spares & mask(cpu)) != 0)
            {
                *it = cpu;
                return;
            }
    }

    // Restrict automatic placement to uniform, unrestricted CPUs with a
    // separate last-level cache away from the boot core. Keep four physical
    // cores together, using one logical processor on each. No CPU numbering
    // assumption about SMT siblings, and no change on unfamiliar topologies.
    static bool selectLanes(const std::vector<SYSTEM_CPU_SET_INFORMATION>& info, Lanes& result,
                            DWORD_PTR* spares = nullptr)
    {
        if (spares != nullptr) *spares = 0;
        int bootCache = -1;
        for (const auto& row : info)
        {
            const auto& cpu = row.CpuSet;
            if (row.Size != sizeof(row) || row.Type != CpuSetInformation || cpu.Group != 0
                || cpu.LogicalProcessorIndex >= sizeof(DWORD_PTR) * 8
                || cpu.EfficiencyClass != info.front().CpuSet.EfficiencyClass
                || cpu.Parked || cpu.Allocated) return false;
            if (cpu.LogicalProcessorIndex == 0) bootCache = cpu.LastLevelCacheIndex;
        }
        if (bootCache < 0) return false;
        std::array<bool, 256> seen {};
        DWORD_PTR available = 0;
        int cache = -1, count = 0;
        for (const auto& row : info)
        {
            const auto& cpu = row.CpuSet;
            if (cpu.LastLevelCacheIndex == bootCache || seen[cpu.CoreIndex]) continue;
            if (cache != -1 && cpu.LastLevelCacheIndex != cache) return false;
            seen[cpu.CoreIndex] = true;
            cache = cpu.LastLevelCacheIndex;
            available |= mask(cpu.LogicalProcessorIndex);
            std::rotate(result.begin(), result.begin() + 1, result.end());
            result.back() = cpu.LogicalProcessorIndex;
            ++count;
        }
        if (count < static_cast<int>(result.size())) return false;
        if (spares != nullptr)
        {
            for (const auto primary : result) available &= ~mask(primary);
            *spares = available;
        }
        return true;
    }

    enum class HelperPlacement { unbound, fixed, flexible };

    HelperPlacement placeHelper(int worker, int& primary) const noexcept
    {
        primary = -1;
        if (worker < 0 || worker >= static_cast<int>(lanes.size()) - 1) return HelperPlacement::unbound;
        const auto processor = lanes[static_cast<size_t>(worker + 1)];
        const auto thread = GetCurrentThread();
        if (bind(thread, processor) == 0) return HelperPlacement::unbound;
        primary = processor;
        // These are newly started, app-owned workers. Keep the primary as
        // the ideal processor and allow only unused same-cache cores if it
        // is busy. The ASIO thread never participates in this expansion.
        if (spareCores != 0 && SetThreadIdealProcessor(thread, static_cast<DWORD>(processor)) != DWORD(-1)
            && SetThreadAffinityMask(thread, mask(processor) | spareCores) != 0)
            return HelperPlacement::flexible;
        return HelperPlacement::fixed;
    }

private:
    static DWORD_PTR mask(int cpu) noexcept { return DWORD_PTR{1} << cpu; }

    DWORD_PTR bind(HANDLE target, int cpu) const noexcept
    {
        GROUP_AFFINITY current {};
        ULONG count = 0;
        if (!GetThreadGroupAffinity(target, &current) || current.Group != 0 || current.Mask != processMask
            || !GetThreadSelectedCpuSets(target, nullptr, 0, &count) || count != 0) return 0;
        const auto old = SetThreadAffinityMask(target, mask(cpu));
        if (old == processMask) return old;
        if (old != 0) SetThreadAffinityMask(target, old);
        return 0;
    }

    void run() override
    {
        // MMCSS registration already publishes the thread ID. Stop polling
        // after startup, including a failed or silent device opening.
        for (int attempt = 0; attempt < 500 && !threadShouldExit(); ++attempt)
        {
            const auto id = threadId.load(std::memory_order_acquire);
            if (id == 0) { sleep(2); continue; }
            handle = OpenThread(THREAD_QUERY_INFORMATION | THREAD_SET_INFORMATION, FALSE, id);
            if (handle != nullptr && GetProcessIdOfThread(handle) == GetCurrentProcessId()
                && threadId.load(std::memory_order_acquire) == id)
            {
                previous = bind(handle, lanes[0]);
                if (previous != 0) callbackCpu.store(lanes[0], std::memory_order_release);
            }
            return;
        }
    }

    static void warmExecutablePages() noexcept
    {
        // Resolve cold code faults before a sub-millisecond deadline. Only
        // touch readable code in our own image. No pinning or page locking.
        const auto image = GetModuleHandleW(nullptr);
        SYSTEM_INFO system {};
        GetSystemInfo(&system);
        auto address = reinterpret_cast<ULONG_PTR>(image);
        MEMORY_BASIC_INFORMATION region {};
        while (image != nullptr && VirtualQuery(reinterpret_cast<void*>(address), &region, sizeof(region)) != 0
               && region.AllocationBase == image && region.RegionSize != 0)
        {
            if (region.State == MEM_COMMIT && region.Protect == PAGE_EXECUTE_READ)
                for (SIZE_T i = 0; i < region.RegionSize; i += system.dwPageSize)
                    (void) *reinterpret_cast<const volatile unsigned char*>(address + i);
            address += region.RegionSize;
        }
    }

    const std::atomic<std::uint32_t>& threadId;
    std::atomic<int>& callbackCpu;
    Lanes lanes {};
    DWORD_PTR processMask = 0, previous = 0, spareCores = 0;
    HANDLE handle = nullptr;
};
#endif

#pragma once
#include <juce_core/juce_core.h>
#include <array>

// Opt-in headless diagnostics. One job/thread owns this fixed storage until
// executor retirement; the report reads it only after workers drain.
struct RealtimeProcessingTrace
{
    struct Point { const char* stage = nullptr; juce::int64 ticks = 0; };
    static constexpr size_t capacity = 512; // Includes a complete 12-track serial fixture.
    std::array<Point, capacity> points {};
    size_t count = 0;
    bool truncated = false;
   #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    // Written by the owning job before publishing done. A late lane may
    // finish after the live probe has already sampled its atomic state.
    juce::uint64 jobCycles = 0;
    bool tracingCabinet = false;
    juce::uint32 threadId = 0;
    int startCpu = -1;
   #endif
};
inline thread_local RealtimeProcessingTrace* activeRealtimeProcessingTrace = nullptr;
inline void markRealtimeProcessingStage(const char* stage) noexcept
{
    if (auto* trace = activeRealtimeProcessingTrace) {
        if (trace->count < trace->points.size())
            trace->points[trace->count++] = { stage, juce::Time::getHighResolutionTicks() };
        else trace->truncated = true;
    }
}
// DSP-stage probes compile away in ordinary builds, including their TLS read.
// Executor-only job tracing remains available independently.
inline void markRealtimeDSPStage(const char* stage) noexcept
{
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    markRealtimeProcessingStage(stage);
#else
    juce::ignoreUnused(stage);
#endif
}
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
inline void markCabinetStage(const char* stage) noexcept
{
    if (activeRealtimeProcessingTrace != nullptr && activeRealtimeProcessingTrace->tracingCabinet)
        markRealtimeProcessingStage(stage);
}
#endif
struct ScopedRealtimeProcessingTrace
{
    explicit ScopedRealtimeProcessingTrace(RealtimeProcessingTrace* trace) noexcept : enabled(trace != nullptr)
    {
        if (enabled) {
            previous = activeRealtimeProcessingTrace;
            activeRealtimeProcessingTrace = trace;
            trace->count = 0; trace->truncated = false;
            markRealtimeProcessingStage("job.begin");
        }
    }
    ~ScopedRealtimeProcessingTrace() { if (enabled) activeRealtimeProcessingTrace = previous; }
    ScopedRealtimeProcessingTrace(const ScopedRealtimeProcessingTrace&) = delete;
    ScopedRealtimeProcessingTrace& operator=(const ScopedRealtimeProcessingTrace&) = delete;
    bool enabled;
    RealtimeProcessingTrace* previous = nullptr;
};

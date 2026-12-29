#pragma once
#include "RealtimeTrackExecutor.h"
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
 #include "NAMMonitorCapture.h"
#endif
#include <string_view>

// Owned by the silent ASIO probe on the callback thread. Never retain a job,
// processor or routing snapshot. Sample only atomics while a helper is late.
struct LiveTrackTiming
{
    struct Lane
    {
        juce::int64 claim = 0, start = 0, finish = 0;
        juce::uint64 cycles = 0;
        bool helper = false;
        int processor = -1;
        const char* stage = "";
        juce::int64 stageTicks = 0;
       #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        juce::int64 ampTicks = 0, cabTicks = 0, driveTicks = 0, postTicks = 0;
        juce::int64 cabHeadTicks = 0, cabTailTicks = 0;
       #endif
        RealtimeTrackExecutor::State state = RealtimeTrackExecutor::State::idle;
    };
    std::array<Lane, 4> lanes {};
    RealtimeTrackExecutor::DispatchTrace publication;
    juce::int64 engineEntry = 0, prepareBegin = 0, prepareEnd = 0;
    juce::uint64 hostCycles = 0;
    int hostCpu = -1;
    juce::uint32 hostThread = 0;
    juce::int64 frame = 0, start = 0, dispatch = 0, collection = 0, end = 0;
    int count = 0;
    bool missed = false;
    static inline thread_local LiveTrackTiming* current = nullptr;
    RealtimeProcessingTrace* stageTraces = nullptr;
   #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    juce::int64 captureEnd = 0, reductionEnd = 0, masterEnd = 0, meteringEnd = 0, engineReturn = 0;
    NAMMonitorCapture::Block* monitor = nullptr;
   #endif

    void capture(const RealtimeTrackExecutor::Job* jobs, int size, bool late) noexcept
    {
        collection = juce::Time::getHighResolutionTicks();
        missed = late;
        count = juce::jmin(size, static_cast<int>(lanes.size()));
        for (int i = 0; i < count; ++i)
        {
            auto& lane = lanes[static_cast<size_t>(i)];
            const auto& job = jobs[i];
            lane.state = job.state.load(std::memory_order_acquire);
            lane.start = job.startedAt.load(std::memory_order_acquire);
            lane.claim = job.claimedAt.load(std::memory_order_acquire);
            lane.helper = job.ranOnWorker.load(std::memory_order_relaxed);
            lane.processor = job.processor.load(std::memory_order_relaxed);
            if (lane.state == RealtimeTrackExecutor::State::done)
            {
                lane.finish = job.finishedAt.load(std::memory_order_relaxed);
                lane.cycles = job.threadCycles.load(std::memory_order_relaxed);
                if (const auto* trace = job.processingTrace)
                    for (size_t point = 1; point < trace->count; ++point)
                    {
                        const auto duration = trace->points[point].ticks - trace->points[point - 1].ticks;
                       #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                        // Keep distributions for the stages even when another
                        // stage is the maximum. A transition can run two models.
                        const std::string_view stage(trace->points[point].stage);
                        if (stage == "nam.ampInference") lane.ampTicks += duration;
                        else if (stage == "nam.cab" || stage.substr(0, 4) == "cab.")
                        {
                            lane.cabTicks += duration;
                            if (stage == "cab.head") lane.cabHeadTicks += duration;
                            if (stage == "cab.tail") lane.cabTailTicks += duration;
                        }
                        // Points end disjoint intervals. The final nam.drive
                        // point alone only covers downsampling and gain undo.
                        else if (stage == "nam.drive" || stage.substr(0, 6) == "drive.")
                            lane.driveTicks += duration;
                        // Sum the split intervals to preserve the original
                        // presentation-to-postFX aggregate and module order.
                        else if (stage.substr(0, 8) == "nam.post") lane.postTicks += duration;
                       #endif
                        if (duration > lane.stageTicks)
                        {
                            lane.stageTicks = duration;
                            lane.stage = trace->points[point].stage;
                        }
                    }
            }
        }
    }
};

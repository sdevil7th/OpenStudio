#include "RealtimeTrackExecutor.h"
#include <juce_audio_basics/juce_audio_basics.h>
#include <limits>
#if JUCE_MAC
 #include <juce_audio_devices/juce_audio_devices.h>
 #include <mach/mach.h>
 #include <mach/thread_policy.h>
 #include <pthread.h>
#elif JUCE_WINDOWS
 #include <windows.h>
 #include <avrt.h>
 #include "WindowsAsioPlacement.h"
#elif JUCE_LINUX
 #include <linux/futex.h>
 #include <pthread.h>
 #include <sched.h>
 #include <sys/syscall.h>
 #include <unistd.h>
#endif

#if JUCE_WINDOWS && defined(_MSC_VER) && defined(_M_X64) && !defined(_M_ARM64EC)
 #include <intrin.h>
 #include <ammintrin.h>
 #define OPENSTUDIO_HAS_MONITORX_INTRINSICS 1
#else
 #define OPENSTUDIO_HAS_MONITORX_INTRINSICS 0
#endif

namespace
{
bool supportsMonitoredWait() noexcept
{
   #if OPENSTUDIO_HAS_MONITORX_INTRINSICS
    int features[4] {};
    __cpuid(features, static_cast<int>(0x80000000u));
    if (static_cast<unsigned>(features[0]) < 0x80000001u) return false;
    __cpuid(features, static_cast<int>(0x80000001u));
    return (features[2] & (1 << 29)) != 0;
   #else
    return false;
   #endif
}

#if JUCE_WINDOWS
// JUCE WaitableEvent::signal acquires the same std::mutex as wait().
// A descheduled helper can therefore block the audio callback. Use an
// auto-reset kernel event, created before publication and closed after join.
class WorkerWakeEvent final
{
public:
    WorkerWakeEvent() = default;
    ~WorkerWakeEvent() { if (event != nullptr) CloseHandle(event); }
    WorkerWakeEvent(const WorkerWakeEvent&) = delete;
    WorkerWakeEvent& operator=(const WorkerWakeEvent&) = delete;
    bool valid() const noexcept { return event != nullptr; }
    void signal() const noexcept { SetEvent(event); }
    void wait() const noexcept { WaitForSingleObject(event, INFINITE); }

private:
    HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
};
#elif JUCE_MAC
// A JUCE WaitableEvent takes a mutex in signal(). Use a kernel semaphore
// created on the control thread and coalesce notifications while one is
// outstanding. The worker rechecks generation and exit after consuming it.
class WorkerWakeEvent final
{
public:
    WorkerWakeEvent()
    {
        if (semaphore_create(mach_task_self(), &event, SYNC_POLICY_FIFO, 0) != KERN_SUCCESS)
            event = SEMAPHORE_NULL;
    }
    ~WorkerWakeEvent() { if (valid()) semaphore_destroy(mach_task_self(), event); }
    WorkerWakeEvent(const WorkerWakeEvent&) = delete;
    WorkerWakeEvent& operator=(const WorkerWakeEvent&) = delete;
    bool valid() const noexcept { return event != SEMAPHORE_NULL; }
    void signal() noexcept
    {
        if (!pending.exchange(true, std::memory_order_release))
            semaphore_signal(event);
    }
    void wait() noexcept
    {
        while (semaphore_wait(event) == KERN_ABORTED) {}
        pending.exchange(false, std::memory_order_acquire);
    }
private:
    semaphore_t event = SEMAPHORE_NULL;
    std::atomic<bool> pending { false };
};

// Configure only this helper, before publishing readiness. A rejected
// policy leaves a running high-QoS worker that can still be joined normally.
bool requestAudioPolicy(uint32_t period) noexcept
{
    thread_time_constraint_policy_data_t policy { period, period / 2, period, true };
    return thread_policy_set(pthread_mach_thread_np(pthread_self()), THREAD_TIME_CONSTRAINT_POLICY,
                             reinterpret_cast<thread_policy_t>(&policy),
                             THREAD_TIME_CONSTRAINT_POLICY_COUNT) == KERN_SUCCESS;
}
#elif JUCE_LINUX
// One producer, one sleeper. Keep the auto-reset token even when the signal
// beats FUTEX_WAIT. The kernel checks the value atomically before sleeping.
class WorkerWakeEvent final
{
public:
    void signal() noexcept
    {
        if (pending.exchange(1, std::memory_order_release) == 0)
            ::syscall(SYS_futex, &pending, FUTEX_WAKE_PRIVATE, 1, nullptr, nullptr, 0);
    }

    void wait() noexcept
    {
        while (pending.exchange(0, std::memory_order_acquire) == 0)
            ::syscall(SYS_futex, &pending, FUTEX_WAIT_PRIVATE, 0, nullptr, nullptr, 0);
    }

private:
    alignas(4) std::atomic<int> pending { 0 };
    static_assert(sizeof(pending) == 4 && std::atomic<int>::is_always_lock_free);
};

// Explicit, process-local helper placement. Never expand the inherited mask,
// move a driver-owned thread, or infer physical core topology from CPU IDs.
std::vector<int> linuxHelperCpus(int count)
{
    const auto setting = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_LINUX_HELPER_CPUS", {});
    if (setting.isEmpty() || count == 0) return {};
    const auto invalid = []()
    {
        juce::Logger::writeToLog("Ignoring invalid or unavailable OPENSTUDIO_LINUX_HELPER_CPUS");
        return std::vector<int> {};
    };
    cpu_set_t allowed;
    if (setting.length() > 1024 || !setting.containsOnly("0123456789,")
        || setting.startsWithChar(',') || setting.endsWithChar(',') || setting.contains(",,")
        || ::sched_getaffinity(0, sizeof(allowed), &allowed) != 0)
        return invalid();
    std::vector<int> result;
    for (const auto& entry : juce::StringArray::fromTokens(setting, ",", ""))
    {
        if (entry.isEmpty() || entry.length() > 4 || static_cast<int>(result.size()) >= count)
            return invalid();
        const int cpu = entry.getIntValue();
        if (cpu >= CPU_SETSIZE || !CPU_ISSET(cpu, &allowed)) return invalid();
        CPU_CLR(cpu, &allowed);
        result.push_back(cpu);
    }
    return result;
}
#else
using WorkerWakeEvent = juce::WaitableEvent;
#endif

void relaxExecutorPoll() noexcept
{
   #if JUCE_INTEL && JUCE_WINDOWS
    YieldProcessor();
   #elif JUCE_INTEL
    __builtin_ia32_pause();
   #else
    std::atomic_signal_fence(std::memory_order_seq_cst);
   #endif
}
}

class RealtimeTrackExecutor::Worker final : public juce::Thread
{
public:
    Worker(RealtimeTrackExecutor& executor, int index)
        : juce::Thread("Track audio worker " + juce::String(index)), owner(executor), workerIndex(index) {}

    void run() override
    {
       #if JUCE_MAC
        // Token lifetime and workgroup membership belong to this thread.
        // Stop joins the worker before destroying its copy of the handle.
        juce::WorkgroupToken token;
        if (period != 0 && requestAudioPolicy(period))
        {
            owner.realtimeHelpers.fetch_add(1, std::memory_order_relaxed);
            if (workgroup)
            {
                workgroup.join(token);
                owner.workgroupJoinRequests.fetch_add(1, std::memory_order_relaxed);
            }
        }
       #elif JUCE_WINDOWS
        DWORD taskIndex = 0;
        const HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &taskIndex);
        bool placed = false;
        if (owner.placement)
        {
            int primary = -1;
            const auto mode = owner.placement->placeHelper(workerIndex, primary);
            if (mode != WindowsAsioPlacement::HelperPlacement::unbound)
            {
                owner.asioHelperCpus[static_cast<size_t>(workerIndex)].store(primary, std::memory_order_relaxed);
                owner.placedHelpers.fetch_add(1, std::memory_order_relaxed);
                placed = true;
            }
            if (mode == WindowsAsioPlacement::HelperPlacement::flexible)
                owner.flexibleHelpers.fetch_add(1, std::memory_order_relaxed);
        }
        // A ready helper can be starved by another multimedia client on
        // its assigned CPU. Test just the placed Pro Audio helpers, never
        // the driver thread, process priority or unrelated pool workers.
        const bool elevated = placed && mmcss != nullptr
            && juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_ASIO_HELPER_PRIORITY", {}) == "critical"
            && AvSetMmThreadPriority(mmcss, AVRT_PRIORITY_CRITICAL) != FALSE;
        if (elevated) owner.criticalHelpers.fetch_add(1, std::memory_order_relaxed);
        const bool prioritySet = elevated || (mmcss != nullptr && AvSetMmThreadPriority(mmcss, AVRT_PRIORITY_HIGH) != FALSE);
        if (mmcss != nullptr) owner.mmcssRegisteredWorkers.fetch_add(1, std::memory_order_relaxed);
        if (prioritySet) owner.mmcssPriorityWorkers.fetch_add(1, std::memory_order_relaxed);
       #elif JUCE_LINUX
        if (requestedCpu >= 0)
        {
            cpu_set_t mask;
            CPU_ZERO(&mask);
            CPU_SET(requestedCpu, &mask);
            placementAccepted = ::pthread_setaffinity_np(::pthread_self(), sizeof(mask), &mask) == 0;
        }
       #endif
        juce::ScopedNoDenormals noDenormals;
        const int monitorUs = workerIndex < 3 ? owner.workerMonitorMicroseconds.load(std::memory_order_relaxed) : 0;
        auto observedGeneration = owner.publishedGeneration.load(std::memory_order_seq_cst);
        juce::int64 waitUntil = 0;
        bool monitored = false;
        bool wokeFromEvent = false;
        awake.store(true, std::memory_order_seq_cst);
        started.signal();
        while (! threadShouldExit())
        {
            const auto generation = owner.publishedGeneration.load(std::memory_order_seq_cst);
            if (generation != observedGeneration)
            {
                observedGeneration = generation;
                if (workerIndex >= owner.publishedActiveWorkers.load(std::memory_order_relaxed))
                {
                    // A smaller next batch must put surplus helpers back to
                    // sleep, not keep every previously active core polling.
                    waitUntil = 0;
                    monitored = false;
                    continue;
                }
                if (monitored) owner.workerMonitorBatches.fetch_add(1, std::memory_order_relaxed);
                else if (!wokeFromEvent) owner.workerSpinBatches.fetch_add(1, std::memory_order_relaxed);
                monitored = false;
                wokeFromEvent = false;
                owner.processPublishedBatch(workerIndex);
                const int windowUs = monitorUs > 0 ? monitorUs : owner.getWorkerSpinMicroseconds();
                waitUntil = windowUs > 0
                    ? juce::Time::getHighResolutionTicks()
                        + static_cast<juce::int64>(windowUs)
                            * juce::Time::getHighResolutionTicksPerSecond() / 1000000
                    : 0;
                continue;
            }
            if (waitUntil != 0 && juce::Time::getHighResolutionTicks() < waitUntil)
            {
               #if OPENSTUDIO_HAS_MONITORX_INTRINSICS
                if (monitorUs > 0)
                {
                    // Arm first, then recheck to cover publication during
                    // arming. The timer bounds each wait even on stop or a
                    // spurious return. Only a changed generation admits work.
                    monitored = true;
                    _mm_monitorx(&owner.publishedGeneration, 0, 0);
                    if (owner.publishedGeneration.load(std::memory_order_seq_cst) == observedGeneration)
                    {
                        constexpr unsigned timerEnabled = 1u << 1;
                        constexpr unsigned timeoutTicks = 32768;
                        _mm_mwaitx(timerEnabled, 0, timeoutTicks);
                    }
                    continue;
                }
               #endif
                relaxExecutorPoll();
                continue;
            }
            // Pair the sleep announcement with a generation recheck. The
            // dispatcher either observes sleeping and signals, or this check
            // observes publication before waiting. Sequential consistency
            // prevents the store/load pair on each thread missing both changes.
            awake.store(false, std::memory_order_seq_cst);
            if (owner.publishedGeneration.load(std::memory_order_seq_cst) != observedGeneration)
            {
                awake.store(true, std::memory_order_seq_cst);
                continue;
            }
            wake.wait();
            awake.store(true, std::memory_order_seq_cst);
            if (threadShouldExit()) break;
            owner.workerWakeups.fetch_add(1, std::memory_order_relaxed);
            wokeFromEvent = true;
            monitored = false;
            waitUntil = 0;
        }
        awake.store(false, std::memory_order_seq_cst);
       #if JUCE_WINDOWS
        if (elevated) owner.criticalHelpers.fetch_sub(1, std::memory_order_relaxed);
        if (prioritySet) owner.mmcssPriorityWorkers.fetch_sub(1, std::memory_order_relaxed);
        if (mmcss != nullptr)
        {
            owner.mmcssRegisteredWorkers.fetch_sub(1, std::memory_order_relaxed);
            AvRevertMmThreadCharacteristics(mmcss);
        }
       #endif
    }

    bool wakeIfSleeping() noexcept
    {
        if (awake.load(std::memory_order_seq_cst)) return false;
        wake.signal();
        return true;
    }

    WorkerWakeEvent wake;
    juce::WaitableEvent started;
   #if JUCE_MAC
    juce::AudioWorkgroup workgroup;
    uint32_t period = 0;
   #elif JUCE_LINUX
    int requestedCpu = -1;
    bool placementAccepted = false; // Published to prepare() through started.
   #endif
private:
    RealtimeTrackExecutor& owner;
    const int workerIndex;
    std::atomic<bool> awake { false };
};

RealtimeTrackExecutor::RealtimeTrackExecutor()
{
    juce::ignoreUnused(publicationPadding, claimPadding, completionPadding, readerPadding);
}
RealtimeTrackExecutor::~RealtimeTrackExecutor() { stop(); }

int RealtimeTrackExecutor::recommendedWorkerCount() noexcept
{
    return juce::jlimit(0, maximumWorkerCount, juce::SystemStats::getNumPhysicalCpus() - 1);
}

bool RealtimeTrackExecutor::prepare(int count, const std::atomic<std::uint32_t>* asioThreadId,
                                    int monitorWindowUs
                                   #if JUCE_MAC
                                    , juce::AudioIODevice* device
                                   #endif
                                    )
{
    stopWorkers();
    if (count < 0) count = recommendedWorkerCount();
    if (count > maximumWorkerCount) return false;
    if (count > 0 && monitorWindowUs > 0 && monitorWindowUs <= maximumWorkerMonitorMicroseconds
        && getWorkerSpinMicroseconds() == 0 && supportsMonitoredWait())
        workerMonitorMicroseconds.store(monitorWindowUs, std::memory_order_relaxed);
   #if JUCE_WINDOWS
    if (asioThreadId != nullptr && count >= 3)
    {
        auto candidate = std::make_unique<WindowsAsioPlacement>(*asioThreadId, asioCallbackCpu);
        if (candidate->configure()) placement = std::move(candidate);
    }
   #else
    juce::ignoreUnused(asioThreadId);
   #endif
   #if JUCE_MAC
    // A count-only resize need not have access to the original device (for
    // example, the live probe owns its own device manager). Preserve the
    // original recommendation, not the limit imposed by the old pool size.
    if (device != nullptr)
    {
        coreAudioPolicy.group = device->getWorkgroup();
        coreAudioPolicy.parallelism = coreAudioPolicy.group.getMaxParallelThreadCount();
        const double rate = device->getCurrentSampleRate();
        const double seconds = coreAudioPolicy.group && rate > 0.0
            ? device->getCurrentBufferSizeSamples() / rate : 0.0;
        coreAudioPolicy.period = seconds > 0.0 && seconds <= 0.05
            ? static_cast<uint32_t>(juce::Time::secondsToHighResolutionTicks(seconds)) : 0u;
    }
    const auto parallelism = coreAudioPolicy.parallelism;
    const auto helpers = parallelism > 0
        ? static_cast<int>(std::min(static_cast<size_t>(count), parallelism - 1)) : count;
    coreAudioHelperLimit.store(helpers, std::memory_order_relaxed);
    // A recommendation of one leaves only the callback. Publish zero so
    // AudioEngine takes its serial route, without an empty helper batch.
    coreAudioSingleLaneFallback.store(parallelism == 1 && count > 0, std::memory_order_relaxed);
    if (helpers == 0) count = 0;
   #endif
    workers.reserve(static_cast<size_t>(count));
   #if JUCE_LINUX
    const auto cpus = linuxHelperCpus(count);
   #endif
    for (int index = 0; index < count; ++index)
    {
        auto worker = std::make_unique<Worker>(*this, index);
       #if JUCE_MAC
        if (index < helpers && coreAudioPolicy.group)
        {
            worker->period = coreAudioPolicy.period;
            worker->workgroup = coreAudioPolicy.group;
        }
       #endif
       #if JUCE_LINUX
        if (static_cast<size_t>(index) < cpus.size()) worker->requestedCpu = cpus[static_cast<size_t>(index)];
       #endif
       #if JUCE_WINDOWS || JUCE_MAC
        if (!worker->wake.valid())
        {
            stopWorkers();
            return false;
        }
       #endif
        if (!worker->startThread(juce::Thread::Priority::highest))
        {
            stopWorkers();
            return false;
        }
        workers.push_back(std::move(worker));
        if (!workers.back()->started.wait(5000))
        {
            stopWorkers();
            return false;
        }
       #if JUCE_LINUX
        const auto& helper = *workers.back();
        if (helper.requestedCpu >= 0)
            juce::Logger::writeToLog("Track audio worker " + juce::String(index)
                + (helper.placementAccepted ? " bound to CPU " : " could not bind to CPU ")
                + juce::String(helper.requestedCpu));
       #endif
    }
    configuredWorkers.store(count, std::memory_order_release);
    accepting.store(true, std::memory_order_release);
    return true;
}

void RealtimeTrackExecutor::drain()
{
    while (!isIdle()) juce::Thread::sleep(1);
}

void RealtimeTrackExecutor::stop()
{
    stopWorkers();
   #if JUCE_MAC
    coreAudioPolicy = {};
   #endif
}

void RealtimeTrackExecutor::stopWorkers()
{
    accepting.store(false, std::memory_order_release);
    drain();
    for (auto& worker : workers)
    {
        worker->signalThreadShouldExit();
        worker->wake.signal();
    }
    // Never force-kill a processor-owning worker. The host's jobs must be
    // bounded; any fault-injection latch must be released before destruction.
    for (auto& worker : workers) worker->waitForThreadToExit(-1);
    workers.clear();
    workerMonitorMicroseconds.store(0, std::memory_order_relaxed);
   #if JUCE_MAC
    realtimeHelpers.store(0, std::memory_order_relaxed);
    workgroupJoinRequests.store(0, std::memory_order_relaxed);
    coreAudioHelperLimit.store(0, std::memory_order_relaxed);
    coreAudioSingleLaneFallback.store(false, std::memory_order_relaxed);
   #elif JUCE_WINDOWS
    placement.reset();
    asioCallbackCpu.store(-1, std::memory_order_relaxed);
    for (auto& cpu : asioHelperCpus) cpu.store(-1, std::memory_order_relaxed);
    placedHelpers.store(0, std::memory_order_relaxed);
    flexibleHelpers.store(0, std::memory_order_relaxed);
   #endif
    configuredWorkers.store(0, std::memory_order_release);
}

int RealtimeTrackExecutor::getWorkerCount() const noexcept
{
    return configuredWorkers.load(std::memory_order_acquire);
}

bool RealtimeTrackExecutor::setWorkerSpinMicroseconds(int microseconds) noexcept
{
    if (microseconds < 0 || microseconds > maximumWorkerSpinMicroseconds) return false;
    workerSpinMicroseconds.store(microseconds, std::memory_order_release);
    return true;
}

int RealtimeTrackExecutor::getWorkerSpinMicroseconds() const noexcept
{
    return workerSpinMicroseconds.load(std::memory_order_acquire);
}

bool RealtimeTrackExecutor::isIdle() noexcept
{
    if (remainingJobs.load(std::memory_order_acquire) != 0) return false;
    // Only the serialized owner can reopen admission. Avoid a second
    // write to the gate when the preceding batch is already retired.
    if (workerReaderGate.load(std::memory_order_acquire) == 0) return true;
    // Close admission before withdrawal. A worker delayed before entry cannot
    // create a fresh empty reader epoch after retirement was acknowledged.
    workerReaderGate.fetch_and(~1u, std::memory_order_acq_rel);
    publishedJobs.store(nullptr, std::memory_order_release);
    return workerReaderGate.load(std::memory_order_acquire) == 0;
}

bool RealtimeTrackExecutor::executeNext(Job* jobs, bool worker) noexcept
{
    const int count = publishedCount.load(std::memory_order_relaxed);
    // Once the queue is exhausted, collection must only read completion.
    // Repeated fetch_add here used to contend with finishing workers for the
    // entire remaining deadline while no further job could possibly run.
    if (nextJob.load(std::memory_order_relaxed) >= count) return false;
    const int index = nextJob.fetch_add(1, std::memory_order_relaxed);
    // A concurrent claimant can consume the last job after the fast check.
    if (index >= count) return false;
    if (jobs[index].state.load(std::memory_order_relaxed) != State::ready) return true;
    return executeJob(jobs[index], worker);
}

bool RealtimeTrackExecutor::executeJob(Job& job, bool worker) noexcept
{
    if (juce::Time::getHighResolutionTicks() >= deadline.load(std::memory_order_relaxed)) return false;
    auto expected = State::ready;
    if (!job.state.compare_exchange_strong(expected, State::running, std::memory_order_acq_rel)) return true;
    if (captureJobTimings)
        job.claimedAt.store(juce::Time::getHighResolutionTicks(), std::memory_order_release);
   #if JUCE_WINDOWS
    ULONG64 cyclesBefore = 0;
    if (captureJobTimings) QueryThreadCycleTime(GetCurrentThread(), &cyclesBefore);
   #endif
    if (captureJobTimings) {
       #if JUCE_WINDOWS
        job.processor.store(static_cast<int>(GetCurrentProcessorNumber()), std::memory_order_relaxed);
       #elif JUCE_LINUX
        job.processor.store(::sched_getcpu(), std::memory_order_relaxed);
       #endif
        job.ranOnWorker.store(worker, std::memory_order_relaxed);
        job.startedAt.store(juce::Time::getHighResolutionTicks(), std::memory_order_release);
    }
    {
        const ScopedRealtimeProcessingTrace processingTrace(captureJobTimings ? job.processingTrace : nullptr);
        job.run(job.context);
        if (captureJobTimings) markRealtimeProcessingStage("job.end");
    }
    if (captureJobTimings) job.finishedAt.store(juce::Time::getHighResolutionTicks(), std::memory_order_relaxed);
   #if JUCE_WINDOWS
    if (captureJobTimings) {
        ULONG64 cyclesAfter = 0;
        if (cyclesBefore != 0 && QueryThreadCycleTime(GetCurrentThread(), &cyclesAfter) && cyclesAfter >= cyclesBefore)
            job.threadCycles.store(cyclesAfter - cyclesBefore, std::memory_order_relaxed);
       #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        if (auto* trace = job.processingTrace)
        {
            trace->jobCycles = job.threadCycles.load(std::memory_order_relaxed);
            trace->threadId = GetCurrentThreadId();
            trace->startCpu = job.processor.load(std::memory_order_relaxed);
        }
       #endif
    }
   #endif
    // run() has returned, so all job-scoped guards/destructors have completed.
    // No subsequent code dereferences context or invokes the processor.
    job.state.store(State::done, std::memory_order_release);
    (worker ? workerJobs : callbackJobs).fetch_add(1, std::memory_order_relaxed);
    remainingJobs.fetch_sub(1, std::memory_order_release);
    return true;
}

void RealtimeTrackExecutor::processPublishedBatch(int workerIndex) noexcept
{
    auto gate = workerReaderGate.load(std::memory_order_acquire);
    do
    {
        if ((gate & 1u) == 0) return;
    }
    while (!workerReaderGate.compare_exchange_weak(gate, gate + 2u,
        std::memory_order_acquire, std::memory_order_relaxed));
    // A worker may have been descheduled before entering the gate, across
    // retirement and a newer publication. Recheck this batch's helper limit
    // while pinned, so surplus helpers cannot claim a smaller batch's jobs.
    if (workerIndex < publishedActiveWorkers.load(std::memory_order_relaxed))
        if (auto* jobs = publishedJobs.load(std::memory_order_acquire))
        {
            // Keep the same model weights, delay lines and IR history hot on
            // the same helper across blocks. The shared cursor still starts
            // at 1 so a delayed helper cannot strand a ready job. The CAS
            // in executeJob arbitrates both paths, including cancellation.
            if (preferWorkerLanes.load(std::memory_order_relaxed))
                executeJob(jobs[workerIndex + 1], true);
            while (executeNext(jobs, true)) {}
        }
    // This is terminal with respect to batch storage, including Ready scans.
    workerReaderGate.fetch_sub(2u, std::memory_order_release);
}

void RealtimeTrackExecutor::cancelUnclaimed(Job* jobs, int count) noexcept
{
    for (int index = 0; index < count; ++index)
    {
        auto expected = State::ready;
        if (jobs[index].state.compare_exchange_strong(expected, State::cancelled, std::memory_order_acq_rel))
        {
            cancelledJobs.fetch_add(1, std::memory_order_relaxed);
            remainingJobs.fetch_sub(1, std::memory_order_release);
        }
    }
}

bool RealtimeTrackExecutor::runBatch(Job* jobs, int count, juce::int64 cutoffTicks,
                                    juce::int64 hardCutoffTicks, bool reserveFirstForCallback,
                                    DispatchTrace* trace) noexcept
{
    if (hardCutoffTicks == 0) hardCutoffTicks = cutoffTicks;
    if (trace != nullptr)
    {
        *trace = {};
        trace->cutoff = cutoffTicks;
        trace->hardCutoff = hardCutoffTicks;
    }
    const auto maximumGraceTicks = juce::Time::getHighResolutionTicksPerSecond()
        * maximumLateCompletionMicroseconds / 1000000;
    const auto maximumTick = (std::numeric_limits<juce::int64>::max)();
    const auto maximumHardCutoff = cutoffTicks > maximumTick - maximumGraceTicks
        ? maximumTick : cutoffTicks + maximumGraceTicks;
    if (!accepting.load(std::memory_order_acquire) || !isIdle()
        || count < 0 || count > maximumJobCount || (count > 0 && jobs == nullptr)
        || hardCutoffTicks < cutoffTicks || hardCutoffTicks > maximumHardCutoff)
    {
        rejectedBatches.fetch_add(1, std::memory_order_relaxed);
        return false;
    }
    for (int index = 0; index < count; ++index)
        if (jobs[index].run == nullptr)
        {
            rejectedBatches.fetch_add(1, std::memory_order_relaxed);
            return false;
        }
    if (count == 0) return true;
    for (int index = 0; index < count; ++index) {
        jobs[index].state.store(State::ready, std::memory_order_relaxed);
        if (captureJobTimings) {
            jobs[index].claimedAt.store(0, std::memory_order_relaxed);
            jobs[index].startedAt.store(0, std::memory_order_relaxed);
            jobs[index].finishedAt.store(0, std::memory_order_relaxed);
            jobs[index].threadCycles.store(0, std::memory_order_relaxed);
            jobs[index].ranOnWorker.store(false, std::memory_order_relaxed);
            jobs[index].processor.store(-1, std::memory_order_relaxed);
            if (jobs[index].processingTrace) {
                jobs[index].processingTrace->count = 0;
                jobs[index].processingTrace->truncated = false;
            }
        }
    }
    publishedCount.store(count, std::memory_order_relaxed);
    nextJob.store(reserveFirstForCallback ? 1 : 0, std::memory_order_relaxed);
    deadline.store(hardCutoffTicks, std::memory_order_relaxed);
    int wakeCount = juce::jmin(getWorkerCount(), count - 1);
   #if JUCE_MAC
    wakeCount = juce::jmin(wakeCount, coreAudioHelperLimit.load(std::memory_order_relaxed));
   #endif
    publishedActiveWorkers.store(wakeCount, std::memory_order_relaxed);
    preferWorkerLanes.store(reserveFirstForCallback && wakeCount == count - 1, std::memory_order_relaxed);
    remainingJobs.store(count, std::memory_order_release);
    if (trace != nullptr) trace->publishBegin = juce::Time::getHighResolutionTicks();
    publishedJobs.store(jobs, std::memory_order_release);
    workerReaderGate.store(1u, std::memory_order_release);
    publishedGeneration.fetch_add(1, std::memory_order_seq_cst);
    if (trace != nullptr) trace->published = juce::Time::getHighResolutionTicks();
    int signals = 0;
   #if JUCE_LINUX
    int dispatchCpu = -1;
   #endif
    for (int index = 0; index < wakeCount; ++index)
    {
        // A signal can itself span an interruption. Once the hard cutoff
        // passes no helper can start a job, so do not enter the kernel again.
        // The ordinary miss/cancellation path below still owns this batch.
        const auto begin = juce::Time::getHighResolutionTicks();
        if (begin >= hardCutoffTicks) break;
        const auto i = static_cast<size_t>(index);
        auto* wake = trace != nullptr && i < trace->wakes.size() ? &trace->wakes[i] : nullptr;
        auto& worker = *workers[i];
       #if JUCE_LINUX
        // Waking a thread bound to this logical CPU can preempt the
        // callback inside futex wake, before it runs its reserved job.
        // Its lane stays on the shared cursor for any running thread.
        if (worker.placementAccepted && dispatchCpu < 0) dispatchCpu = ::sched_getcpu();
        const bool sharesCpu = worker.placementAccepted && worker.requestedCpu == dispatchCpu;
        const bool signalled = !sharesCpu && worker.wakeIfSleeping();
       #else
        const bool signalled = worker.wakeIfSleeping();
       #endif
        if (wake != nullptr)
        {
            wake->begin = begin;
            wake->end = juce::Time::getHighResolutionTicks();
            wake->signalled = signalled;
        }
        if (signalled) ++signals;
    }
    if (trace != nullptr) trace->wakesDone = juce::Time::getHighResolutionTicks();
    juce::ScopedNoDenormals noDenormals;
    // Reserve before publication so an awakened helper cannot take the host's
    // critical lane. Other jobs start concurrently; expired work stays unrun.
    if (reserveFirstForCallback) (void) executeJob(jobs[0], false);
    // Keep statistics writes out of the gap between wakeups and the first
    // job. Helpers update adjacent counters as soon as they wake.
    batches.fetch_add(1, std::memory_order_relaxed);
    if (signals != 0) workerEventSignals.fetch_add(signals, std::memory_order_relaxed);
    bool nominalMissRecorded = false;
    const auto recordNominalMiss = [&] (juce::int64 time) noexcept
    {
        if (!nominalMissRecorded && time >= cutoffTicks)
        {
            nominalMissRecorded = true;
            deadlineMisses.fetch_add(1, std::memory_order_relaxed);
        }
    };
    for (;;)
    {
        const auto now = juce::Time::getHighResolutionTicks();
        recordNominalMiss(now);
        if (now >= hardCutoffTicks) break;
        if (remainingJobs.load(std::memory_order_acquire) == 0 && isIdle())
        {
            const auto completedAt = juce::Time::getHighResolutionTicks();
            recordNominalMiss(completedAt);
            if (completedAt < hardCutoffTicks)
            {
                (nominalMissRecorded ? completedLateBatches : completedBatches)
                    .fetch_add(1, std::memory_order_relaxed);
                return !nominalMissRecorded;
            }
            break;
        }
        if (!executeNext(jobs, false)) relaxExecutorPoll();
    }
    lastMissRemainingJobs.store(remainingJobs.load(std::memory_order_acquire), std::memory_order_relaxed);
    lastMissWorkerReaders.store(static_cast<int>(workerReaderGate.load(std::memory_order_acquire) >> 1), std::memory_order_relaxed);
    cancelUnclaimed(jobs, count);
    hardDeadlineMisses.fetch_add(1, std::memory_order_relaxed);
    // Withdraw completed batches now, but never imply ownership of running jobs.
    (void) isIdle();
    return false;
}

RealtimeTrackExecutor::Stats RealtimeTrackExecutor::snapshotStats() const noexcept
{
    Stats result;
    result.batches = batches.load(std::memory_order_relaxed);
    result.completedBatches = completedBatches.load(std::memory_order_relaxed);
    result.deadlineMisses = deadlineMisses.load(std::memory_order_relaxed);
    result.completedLateBatches = completedLateBatches.load(std::memory_order_relaxed);
    result.hardDeadlineMisses = hardDeadlineMisses.load(std::memory_order_relaxed);
    result.rejectedBatches = rejectedBatches.load(std::memory_order_relaxed);
    result.callbackJobs = callbackJobs.load(std::memory_order_relaxed);
    result.workerJobs = workerJobs.load(std::memory_order_relaxed);
    result.cancelledJobs = cancelledJobs.load(std::memory_order_relaxed);
    result.workerWakeups = workerWakeups.load(std::memory_order_relaxed);
    result.workerSpinBatches = workerSpinBatches.load(std::memory_order_relaxed);
    result.workerEventSignals = workerEventSignals.load(std::memory_order_relaxed);
    result.workerSpinMicroseconds = getWorkerSpinMicroseconds();
    result.claimCursor = nextJob.load(std::memory_order_relaxed);
    result.publishedJobCount = publishedCount.load(std::memory_order_relaxed);
    result.lastMissRemainingJobs = lastMissRemainingJobs.load(std::memory_order_relaxed);
    result.lastMissWorkerReaders = lastMissWorkerReaders.load(std::memory_order_relaxed);
    result.workers = getWorkerCount();
    result.mmcssRegisteredWorkers = mmcssRegisteredWorkers.load(std::memory_order_relaxed);
    result.mmcssPriorityWorkers = mmcssPriorityWorkers.load(std::memory_order_relaxed);
    return result;
}

juce::var RealtimeTrackExecutor::getDiagnosticState() const
{
    const auto stats = snapshotStats();
    auto* result = new juce::DynamicObject();
    result->setProperty("workers", stats.workers);
   #if JUCE_MAC
    result->setProperty("coreAudioHelperLimit", coreAudioHelperLimit.load(std::memory_order_relaxed));
    result->setProperty("coreAudioSingleLaneFallback", coreAudioSingleLaneFallback.load(std::memory_order_relaxed));
    result->setProperty("realtimeHelpers", realtimeHelpers.load(std::memory_order_relaxed));
    result->setProperty("workgroupJoinRequests", workgroupJoinRequests.load(std::memory_order_relaxed));
   #elif JUCE_WINDOWS
    result->setProperty("asioCallbackCpu", asioCallbackCpu.load(std::memory_order_acquire));
    result->setProperty("asioPlacedHelpers", placedHelpers.load(std::memory_order_relaxed));
    juce::Array<juce::var> primaries;
    for (const auto& cpu : asioHelperCpus) primaries.add(cpu.load(std::memory_order_relaxed));
    result->setProperty("asioHelperPrimaryCpus", primaries);
    result->setProperty("asioFlexibleHelpers", flexibleHelpers.load(std::memory_order_relaxed));
    result->setProperty("asioCriticalHelpers", criticalHelpers.load(std::memory_order_relaxed));
   #endif
    result->setProperty("mmcssRegisteredWorkers", stats.mmcssRegisteredWorkers);
    result->setProperty("mmcssPriorityWorkers", stats.mmcssPriorityWorkers);
    result->setProperty("batches", static_cast<juce::int64>(stats.batches));
    result->setProperty("completedBatches", static_cast<juce::int64>(stats.completedBatches));
    result->setProperty("deadlineMisses", static_cast<juce::int64>(stats.deadlineMisses));
    result->setProperty("completedLateBatches", static_cast<juce::int64>(stats.completedLateBatches));
    result->setProperty("hardDeadlineMisses", static_cast<juce::int64>(stats.hardDeadlineMisses));
    result->setProperty("rejectedBatches", static_cast<juce::int64>(stats.rejectedBatches));
    result->setProperty("callbackJobs", static_cast<juce::int64>(stats.callbackJobs));
    result->setProperty("workerJobs", static_cast<juce::int64>(stats.workerJobs));
    result->setProperty("cancelledJobs", static_cast<juce::int64>(stats.cancelledJobs));
    result->setProperty("workerWakeups", static_cast<juce::int64>(stats.workerWakeups));
    result->setProperty("workerSpinBatches", static_cast<juce::int64>(stats.workerSpinBatches));
    result->setProperty("workerEventSignals", static_cast<juce::int64>(stats.workerEventSignals));
    result->setProperty("workerSpinMicroseconds", stats.workerSpinMicroseconds);
    const auto monitorUs = workerMonitorMicroseconds.load(std::memory_order_relaxed);
    result->setProperty("workerMonitorMicroseconds", monitorUs);
    result->setProperty("workerMonitorBatches", static_cast<juce::int64>(workerMonitorBatches.load(std::memory_order_relaxed)));
    result->setProperty("claimCursor", stats.claimCursor);
    result->setProperty("publishedJobCount", stats.publishedJobCount);
    result->setProperty("lastMissRemainingJobs", stats.lastMissRemainingJobs);
    result->setProperty("lastMissWorkerReaders", stats.lastMissWorkerReaders);
   #if JUCE_MAC
    const auto* strategy = stats.workerSpinMicroseconds > 0
        ? "bounded-active-poll-then-mach-semaphore" : "mach-semaphore";
   #elif JUCE_LINUX
    const auto* strategy = stats.workerSpinMicroseconds > 0
        ? "bounded-active-poll-then-futex" : "private-futex";
   #else
    const auto* strategy = stats.workerSpinMicroseconds > 0
        ? "bounded-active-poll-then-event" : "persistent-auto-reset-event";
   #endif
    result->setProperty("wakeStrategy", monitorUs > 0 ? "bounded-monitorx-then-event" : strategy);
    return result;
}

#undef OPENSTUDIO_HAS_MONITORX_INTRINSICS

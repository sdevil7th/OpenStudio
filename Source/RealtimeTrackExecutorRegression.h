#pragma once
#include "RealtimeTrackExecutor.h"
#include <array>
#include <thread>

// Explicit offline executor contracts. No audio device, app graph, settings,
// model files or physical input/output are involved.
inline juce::var runRealtimeTrackExecutorRegression()
{
    juce::Array<juce::var> checks;
    bool passed = true;
    const auto check = [&] (const char* name, bool success, const char* detail)
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("name", name);
        result->setProperty("pass", success);
        result->setProperty("detail", detail);
        checks.add(result);
        passed = passed && success;
    };
    const auto cutoffAfter = [] (double seconds)
    {
        return juce::Time::getHighResolutionTicks()
            + static_cast<juce::int64>(seconds * static_cast<double>(juce::Time::getHighResolutionTicksPerSecond()));
    };
    struct CountContext
    {
        std::atomic<int> calls { 0 }, active { 0 };
        std::atomic<bool> overlap { false };
        std::uint64_t output = 0;
        static void process(void* pointer) noexcept
        {
            auto& context = *static_cast<CountContext*>(pointer);
            if (context.active.fetch_add(1) != 0) context.overlap.store(true);
            std::uint64_t value = 17;
            for (int index = 0; index < 400; ++index) value = value * 1664525u + 1013904223u;
            context.output = value;
            context.calls.fetch_add(1);
            context.active.fetch_sub(1);
        }
    };
    constexpr int maximumJobs = 31;
    std::array<CountContext, maximumJobs> contexts;
    std::array<RealtimeTrackExecutor::Job, maximumJobs> jobs;
    bool exactlyOnce = true, outputPublished = true, idleAfterReturn = true;
    juce::Array<juce::var> configurations;
    struct Wait { int spinUs, monitorUs; };
    constexpr int monitorLimit = RealtimeTrackExecutor::maximumWorkerMonitorMicroseconds;
    constexpr std::array<Wait, 3> waits {{ { 0, 0 }, { 1000, 0 }, { 0, monitorLimit } }};
    for (const auto wait : waits)
    for (const int workerCount : { 0, 1, 3 })
    {
        RealtimeTrackExecutor executor;
        const bool prepared = executor.setWorkerSpinMicroseconds(wait.spinUs)
            && executor.prepare(workerCount, nullptr, wait.monitorUs);
        exactlyOnce = exactlyOnce && prepared && executor.getWorkerCount() == workerCount;
        if (!prepared) continue;
        for (const int count : { 1, 2, 4, 16, maximumJobs })
            for (int repeat = 0; repeat < 16; ++repeat)
            {
                // Exercise both consecutive publications and the transition
                // back to event sleep after bounded polling has expired.
                if (repeat == 8) juce::Thread::sleep(5);
                for (int index = 0; index < count; ++index)
                {
                    contexts[static_cast<size_t>(index)].calls.store(0);
                    contexts[static_cast<size_t>(index)].output = 0;
                    jobs[static_cast<size_t>(index)].context = &contexts[static_cast<size_t>(index)];
                    jobs[static_cast<size_t>(index)].run = CountContext::process;
                }
                const bool completed = executor.runBatch(jobs.data(), count, cutoffAfter(1));
                executor.drain();
                exactlyOnce = exactlyOnce && completed;
                idleAfterReturn = idleAfterReturn && executor.isIdle();
                for (int index = 0; index < count; ++index)
                {
                    const auto& context = contexts[static_cast<size_t>(index)];
                    exactlyOnce = exactlyOnce && context.calls.load() == 1
                        && context.active.load() == 0 && !context.overlap.load()
                        && jobs[static_cast<size_t>(index)].state.load() == RealtimeTrackExecutor::State::done;
                    outputPublished = outputPublished && context.output != 0
                        && context.output == contexts[0].output;
                }
            }
        configurations.add(executor.getDiagnosticState());
        executor.stop();
        idleAfterReturn = idleAfterReturn && executor.isIdle() && executor.getWorkerCount() == 0;
    }
    check("exactly_once_serial_parallel", exactlyOnce, "0/1/3 workers with events, polling and a monitored wait request across 1/2/4/16/31 jobs and sleep transitions.");
    check("output_and_completion_publication", outputPublished && idleAfterReturn, "Successful batches publish complete output and return ownership only after worker readers drain.");

    struct ReservedContext {
        std::thread::id caller, executedBy;
        int calls = 0;
        static void process(void* pointer) noexcept {
            auto& c = *static_cast<ReservedContext*>(pointer); c.executedBy = std::this_thread::get_id(); ++c.calls;
        }
    };
    bool reserved = true, expiredReserved = true, dispatchOrdered = true, expiredWakeSkipped = true;
    for (const auto wait : waits) {
        RealtimeTrackExecutor executor;
        reserved = executor.setWorkerSpinMicroseconds(wait.spinUs) && executor.prepare(3, nullptr, wait.monitorUs) && reserved;
        executor.setJobTimingCapture(true);
        std::array<ReservedContext, 12> reservedContexts;
        std::array<RealtimeTrackExecutor::Job, 12> reservedJobs;
        for (int repeat = 0; repeat < 64; ++repeat) {
            for (size_t i = 0; i < reservedContexts.size(); ++i) {
                reservedContexts[i] = { std::this_thread::get_id(), {}, 0 };
                reservedJobs[i].context = &reservedContexts[i]; reservedJobs[i].run = ReservedContext::process;
            }
            RealtimeTrackExecutor::DispatchTrace trace;
            const auto cutoff = cutoffAfter(1);
            const bool completed = executor.runBatch(reservedJobs.data(), 12, cutoff, 0, true, &trace);
            executor.drain();
            dispatchOrdered = dispatchOrdered && trace.cutoff == cutoff && trace.hardCutoff == cutoff
                && trace.publishBegin > 0 && trace.publishBegin <= trace.published;
            auto previous = trace.published;
            for (const auto& wake : trace.wakes)
            {
                dispatchOrdered = dispatchOrdered && previous <= wake.begin && wake.begin <= wake.end;
                previous = wake.end;
            }
            dispatchOrdered = dispatchOrdered && previous <= trace.wakesDone
                && trace.wakesDone <= reservedJobs[0].claimedAt.load();
            for (const auto& job : reservedJobs)
                dispatchOrdered = dispatchOrdered && trace.publishBegin <= job.claimedAt.load()
                    && job.claimedAt.load() <= job.startedAt.load();
            reserved = completed && reservedContexts[0].executedBy == reservedContexts[0].caller
                && !reservedJobs[0].ranOnWorker.load() && reserved;
            for (size_t i = 0; i < reservedJobs.size(); ++i)
                reserved = reservedContexts[i].calls == 1 && reservedJobs[i].startedAt.load() > 0
                    && reservedJobs[i].finishedAt.load() >= reservedJobs[i].startedAt.load() && reserved;
        }
        const int before = reservedContexts[0].calls;
        const auto previousStats = executor.snapshotStats();
        RealtimeTrackExecutor::DispatchTrace expired;
        const bool rejected = !executor.runBatch(reservedJobs.data(), 12, juce::Time::getHighResolutionTicks() - 1,
                                                  0, true, &expired);
        executor.drain();
        const auto stats = executor.snapshotStats();
        expiredWakeSkipped = expiredWakeSkipped && expired.published > 0 && expired.wakesDone >= expired.published
            && stats.workerEventSignals == previousStats.workerEventSignals
            && stats.batches == previousStats.batches + 1 && stats.deadlineMisses == previousStats.deadlineMisses + 1
            && stats.hardDeadlineMisses == previousStats.hardDeadlineMisses + 1
            && stats.cancelledJobs == previousStats.cancelledJobs + reservedJobs.size();
        for (const auto& wake : expired.wakes)
            expiredWakeSkipped = expiredWakeSkipped && wake.begin == 0 && wake.end == 0 && !wake.signalled;
        expiredReserved = rejected && reservedContexts[0].calls == before
            && reservedJobs[0].claimedAt.load() == 0
            && reservedJobs[0].state.load() == RealtimeTrackExecutor::State::cancelled && expiredReserved;
    }
    check("reserved_critical_lane_stays_on_callback", reserved,
        "Helpers cannot steal reserved job zero. All twelve jobs run exactly once and optional timestamps publish after completion.");
    check("dispatch_timestamps_follow_ownership", dispatchOrdered,
        "Publication, helper wake checks and the callback claim stay ordered. Helpers may start during signalling.");
    check("reserved_lane_respects_expired_deadline", expiredReserved,
        "Reserving the callback lane does not execute it past an already-expired cutoff.");
    check("expired_batch_skips_helper_signals", expiredWakeSkipped,
        "An expired batch skips every helper wake and still accounts for the hard miss and each cancelled job.");

    {
        struct TraceJob {
            static void process(void*) noexcept {
                for (size_t point = 0; point < RealtimeProcessingTrace::capacity + 32; ++point)
                    markRealtimeProcessingStage("fixture");
            }
        };
        RealtimeTrackExecutor executor;
        std::array<RealtimeProcessingTrace, 4> traces;
        std::array<RealtimeTrackExecutor::Job, 4> traceJobs;
        bool valid = executor.prepare(3);
        executor.setJobTimingCapture(true);
        for (size_t index = 0; index < traceJobs.size(); ++index) {
            traceJobs[index].run = TraceJob::process;
            traceJobs[index].processingTrace = &traces[index];
        }
        valid = executor.runBatch(traceJobs.data(), 4, cutoffAfter(1), 0, true) && valid;
        executor.drain();
        for (const auto& trace : traces) {
            valid = trace.count == trace.points.size() && trace.truncated && valid;
            for (size_t index = 1; index < trace.count; ++index)
                valid = trace.points[index].ticks >= trace.points[index - 1].ticks && valid;
        }
        // The scope must retire before completion, including on the callback
        // thread. Unscoped markers cannot append to the previous job's memory.
        valid = activeRealtimeProcessingTrace == nullptr && valid;
        executor.setJobTimingCapture(false);
        for (auto& trace : traces) { trace.count = 0; trace.truncated = false; }
        valid = executor.runBatch(traceJobs.data(), 4, cutoffAfter(1), 0, true) && valid;
        executor.drain();
        for (const auto& trace : traces) valid = trace.count == 0 && !trace.truncated && valid;
        check("bounded_optional_processing_trace", valid,
            "Caller-owned stage traces publish only after drain, saturate fixed capacity, retire thread-local ownership, and remain untouched when disabled.");
    }

    RealtimeTrackExecutor serial;
    const bool spinConfiguration = serial.getWorkerSpinMicroseconds() == 0
        && !serial.setWorkerSpinMicroseconds(-1)
        && !serial.setWorkerSpinMicroseconds(RealtimeTrackExecutor::maximumWorkerSpinMicroseconds + 1)
        && serial.setWorkerSpinMicroseconds(RealtimeTrackExecutor::maximumWorkerSpinMicroseconds)
        && serial.getWorkerSpinMicroseconds() == RealtimeTrackExecutor::maximumWorkerSpinMicroseconds
        && serial.setWorkerSpinMicroseconds(0);
    check("bounded_poll_configuration", spinConfiguration,
        "Event sleep is the default; only 0..2000us bounded active polling is accepted.");
    {
        RealtimeTrackExecutor bounded;
        const auto window = [&] { return static_cast<int>(bounded.getDiagnosticState().getProperty("workerMonitorMicroseconds", -1)); };
        bool valid = bounded.prepare(1, nullptr, monitorLimit) && (window() == 0 || window() == monitorLimit);
        bounded.stop();
        valid = valid && window() == 0 && bounded.prepare(1, nullptr, monitorLimit + 1) && window() == 0;
        bounded.stop();
        valid = valid && bounded.setWorkerSpinMicroseconds(50) && bounded.prepare(1, nullptr, monitorLimit) && window() == 0;
        check("bounded_monitor_configuration", valid,
              "Unsupported or excessive monitor windows revert to events. Stop resets the window and explicit polling takes precedence.");
    }
    bool prepared = serial.prepare(0);
    std::array<RealtimeTrackExecutor::Job, 4> cancelled;
    CountContext cancelledContext;
    for (auto& job : cancelled) { job.context = &cancelledContext; job.run = CountContext::process; }
    const bool timeout = !serial.runBatch(cancelled.data(), static_cast<int>(cancelled.size()), cutoffAfter(-1));
    bool allCancelled = true;
    for (const auto& job : cancelled) allCancelled = allCancelled && job.state.load() == RealtimeTrackExecutor::State::cancelled;
    check("expired_batch_never_runs", prepared && timeout && allCancelled && serial.isIdle() && cancelledContext.calls.load() == 0,
        "An already-expired batch cancels every unclaimed job without invoking a processor.");
    RealtimeTrackExecutor::Job invalid;
    const bool invalidRejected = !serial.runBatch(&invalid, 1, cutoffAfter(1))
        && invalid.state.load() == RealtimeTrackExecutor::State::idle
        && !serial.runBatch(&invalid, RealtimeTrackExecutor::maximumJobCount + 1, cutoffAfter(1));
    check("invalid_and_empty_batches", invalidRejected && serial.runBatch(nullptr, 0, cutoffAfter(1)) && serial.isIdle(),
        "Invalid job functions are rejected before publication; empty batches are valid no-ops.");

    RealtimeTrackExecutor graceExecutor;
    const bool gracePrepared = graceExecutor.prepare(0);
    CountContext graceContext;
    RealtimeTrackExecutor::Job graceJob;
    graceJob.context = &graceContext;
    graceJob.run = CountContext::process;
    const auto nominalCutoff = juce::Time::getHighResolutionTicks() - 1;
    const auto graceTicks = juce::Time::getHighResolutionTicksPerSecond()
        * RealtimeTrackExecutor::maximumLateCompletionMicroseconds / 1000000;
    const bool graceReportedLate = !graceExecutor.runBatch(&graceJob, 1, nominalCutoff, nominalCutoff + graceTicks);
    const auto graceStats = graceExecutor.snapshotStats();
    check("bounded_late_completion_is_still_a_miss", gracePrepared && graceReportedLate
        && graceContext.calls.load() == 1 && graceJob.state.load() == RealtimeTrackExecutor::State::done
        && graceExecutor.isIdle() && graceStats.deadlineMisses == 1 && graceStats.completedLateBatches == 1
        && graceStats.completedBatches == 0 && graceStats.hardDeadlineMisses == 0 && graceStats.cancelledJobs == 0,
        "Explicit bounded recovery can finish an already-late job, while return value and nominal deadline diagnostics still report failure.");
    const auto validNominal = cutoffAfter(1);
    const bool invalidGraceRejected = !graceExecutor.runBatch(&graceJob, 1, validNominal, validNominal - 1)
        && !graceExecutor.runBatch(&graceJob, 1, validNominal, validNominal + graceTicks + 1)
        && graceExecutor.snapshotStats().batches == 1 && graceContext.calls.load() == 1;
    check("late_completion_limit_rejects_invalid_cutoffs", invalidGraceRejected,
        "A hard cutoff before nominal or more than 2000us after nominal is rejected before publishing jobs.");

    struct LateContext
    {
        std::thread::id callbackThread;
        std::atomic<bool> entered { false }, release { false };
        std::atomic<int> workerGuards { 0 }, workerGuardDestructions { 0 }, calls { 0 };
        juce::int64 coordinationLimit = 0;
        static void process(void* pointer) noexcept
        {
            auto& context = *static_cast<LateContext*>(pointer);
            context.calls.fetch_add(1);
            if (std::this_thread::get_id() == context.callbackThread)
            {
                // Fault fixture only: let the persistent helper claim its job
                // before the callback finishes all remaining cheap jobs.
                while (!context.entered.load() && juce::Time::getHighResolutionTicks() < context.coordinationLimit)
                    std::this_thread::yield();
                return;
            }
            struct Guard
            {
                LateContext& context;
                explicit Guard(LateContext& c) : context(c) { context.workerGuards.fetch_add(1); }
                ~Guard() { context.workerGuardDestructions.fetch_add(1); context.workerGuards.fetch_sub(1); }
            } guard(context);
            context.entered.store(true);
            while (!context.release.load()) juce::Thread::sleep(1);
        }
    };
    bool lateOwnershipPassed = true, drainPassed = true, exhaustedQueuePassed = true, hardCutoffPassed = true;
    juce::Array<juce::var> lateWorkerStats;
    for (const auto wait : waits)
    for (const int recoveryMicroseconds : { 0, 1000 })
    {
    LateContext late;
    RealtimeTrackExecutor delayed;
    prepared = delayed.setWorkerSpinMicroseconds(wait.spinUs) && delayed.prepare(1, nullptr, wait.monitorUs);
    late.callbackThread = std::this_thread::get_id();
    late.coordinationLimit = cutoffAfter(.25);
    std::array<RealtimeTrackExecutor::Job, 4> delayedJobs;
    for (auto& job : delayedJobs) { job.context = &late; job.run = LateContext::process; }
    const auto delayedNominal = cutoffAfter(.05);
    const auto delayedHardCutoff = recoveryMicroseconds == 0 ? 0 : delayedNominal
        + juce::Time::getHighResolutionTicksPerSecond() * recoveryMicroseconds / 1000000;
    const bool delayedMiss = !delayed.runBatch(delayedJobs.data(), static_cast<int>(delayedJobs.size()),
        delayedNominal, delayedHardCutoff);
    const auto delayedStats = delayed.snapshotStats();
    hardCutoffPassed = hardCutoffPassed && delayedStats.deadlineMisses == 1
        && delayedStats.hardDeadlineMisses == 1 && delayedStats.completedLateBatches == 0;
    exhaustedQueuePassed = exhaustedQueuePassed
        && delayedStats.claimCursor <= static_cast<int>(delayedJobs.size()) + delayed.getWorkerCount();
    RealtimeTrackExecutor::Job rejected;
    CountContext rejectedContext;
    rejected.context = &rejectedContext; rejected.run = CountContext::process;
    const bool busyRejected = late.entered.load() && !delayed.isIdle()
        && !delayed.runBatch(&rejected, 1, cutoffAfter(1))
        && rejected.state.load() == RealtimeTrackExecutor::State::idle && rejectedContext.calls.load() == 0;
    const bool runningGuardRetained = late.workerGuards.load() == 1 && late.workerGuardDestructions.load() == 0;
    std::atomic<bool> drainFinished { false };
    std::thread drainer([&] { delayed.drain(); drainFinished.store(true); });
    juce::Thread::sleep(5);
    const bool drainWaited = !drainFinished.load();
    late.release.store(true);
    drainer.join();
    const bool terminalCompletion = delayed.isIdle() && late.workerGuards.load() == 0
        && late.workerGuardDestructions.load() == 1 && drainFinished.load();
    const bool reusable = delayed.runBatch(&rejected, 1, cutoffAfter(1)) && rejectedContext.calls.load() == 1 && delayed.isIdle();
    lateOwnershipPassed = lateOwnershipPassed && prepared && delayedMiss && busyRejected && runningGuardRetained;
    drainPassed = drainPassed && drainWaited && terminalCompletion && reusable;
    lateWorkerStats.add(delayed.getDiagnosticState());
    }
    check("late_worker_retains_ownership", lateOwnershipPassed,
        "In every wake mode a claimed late job cannot be cancelled or have its storage reused by a new batch.");
    check("control_drain_waits_for_guard_destruction", drainPassed,
        "In every wake mode control-side drain waits for late worker and guard completion before the next batch becomes legal.");
    check("exhausted_queue_stops_claiming", exhaustedQueuePassed,
        "Waiting for a deliberately late job does not keep advancing the exhausted claim cursor; at most one racing claim per helper is allowed.");
    check("hard_cutoff_does_not_wait_for_blocked_worker", hardCutoffPassed && lateOwnershipPassed,
        "Default and explicit recovery cutoffs return while the fault-injected worker remains blocked, retain ownership and record both nominal and hard misses.");
    const auto expectedRecommended = juce::jlimit(0, RealtimeTrackExecutor::maximumWorkerCount,
        juce::SystemStats::getNumPhysicalCpus() - 1);
    check("physical_core_scaling", RealtimeTrackExecutor::recommendedWorkerCount() == expectedRecommended,
        "Default helper count equals physical cores minus one; no CPU affinity is asserted. Explicit zero and three-worker configurations are independently covered.");
   #if JUCE_MAC
    {
        // Supply recommendations without opening hardware or elevating the
        // test threads. AudioEngine admits parallel batches only when the
        // executor publishes a positive worker count.
        RealtimeTrackExecutor pool;
        const auto helperLimit = [&]
        {
            return static_cast<int>(pool.getDiagnosticState().getProperty("coreAudioHelperLimit", -1));
        };
        const auto singleLaneFallback = [&]
        {
            return static_cast<bool>(pool.getDiagnosticState().getProperty("coreAudioSingleLaneFallback", false));
        };
        pool.coreAudioPolicy.parallelism = 1;
        const bool serialOnly = pool.prepare(3) && pool.getWorkerCount() == 0
            && helperLimit() == 0 && singleLaneFallback() && pool.prepare() && pool.getWorkerCount() == 0
            && singleLaneFallback() == (expectedRecommended > 0);
        check("mac_single_lane_uses_serial_route", serialOnly,
              "An explicit pool and the automatic pool both leave the only device lane to the callback.");
        const bool distinguished = pool.prepare(0) && !singleLaneFallback()
            && pool.prepare(1) && singleLaneFallback()
            && !pool.prepare(RealtimeTrackExecutor::maximumWorkerCount + 1) && !singleLaneFallback()
            && pool.prepare(1) && singleLaneFallback();
        pool.stop();
        check("mac_single_lane_fallback_diagnostics", distinguished && !singleLaneFallback(),
              "Only a positive helper request limited by the device reports fallback. Serial selection, failed preparation and stop clear it.");

        pool.coreAudioPolicy.parallelism = 3;
        pool.coreAudioPolicy.period = 8000;
        const bool resized = pool.prepare(1) && helperLimit() == 1
            && pool.prepare(0) && helperLimit() == 0
            && pool.prepare(3) && helperLimit() == 2 && pool.coreAudioPolicy.period == 8000;
        RealtimeTrackExecutor::DispatchTrace trace;
        const bool ran = resized && pool.runBatch(jobs.data(), 4, cutoffAfter(1), 0, true, &trace);
        pool.drain();
        check("mac_resize_preserves_device_policy", ran && trace.wakes[0].begin > 0
              && trace.wakes[1].begin > 0 && trace.wakes[2].begin == 0,
              "Resizing through zero retains the device period and wakes at most two helpers for three lanes.");
        pool.stop();
        check("mac_stop_retires_device_policy", pool.coreAudioPolicy.period == 0
              && pool.coreAudioPolicy.parallelism == 0 && helperLimit() == 0
              && pool.prepare(3) && helperLimit() == 3 && pool.getWorkerCount() == 3,
              "Device stop clears the old limits. An unavailable recommendation leaves offline workers enabled.");
    }
    {
        // A callback that finishes every job itself could conceal a missed
        // wake. Hold its reserved job until the other lane has actually run.
        struct WakeFixture
        {
            std::atomic<int> calls { 0 };
            juce::int64 limit = 0;
            static void hold(void* context) noexcept
            {
                auto& f = *static_cast<WakeFixture*>(context);
                while (f.calls.load() == 0 && juce::Time::getHighResolutionTicks() < f.limit)
                    std::this_thread::yield();
            }
            static void claim(void* context) noexcept { ++static_cast<WakeFixture*>(context)->calls; }
        } fixture;
        RealtimeTrackExecutor pool;
        std::array<RealtimeTrackExecutor::Job, 2> pair;
        pair[0].context = pair[1].context = &fixture;
        pair[0].run = WakeFixture::hold;
        pair[1].run = WakeFixture::claim;
        bool wakes = true;
        for (int restart = 0; restart < 3 && wakes; ++restart)
        {
            wakes = pool.prepare(3);
            const auto state = pool.getDiagnosticState();
            wakes = wakes && state.getProperty("wakeStrategy", {}).toString() == "mach-semaphore"
                && static_cast<int>(state.getProperty("realtimeHelpers", -1)) == 0
                && static_cast<int>(state.getProperty("workgroupJoinRequests", -1)) == 0;
            const auto before = pool.snapshotStats();
            for (int i = 0; i < 64 && wakes; ++i)
            {
                if (i % 8 == 0) juce::Thread::sleep(2);
                fixture.calls.store(0);
                fixture.limit = cutoffAfter(0.5);
                wakes = pool.runBatch(pair.data(), 2, cutoffAfter(1), 0, true);
                pool.drain();
                wakes = wakes && fixture.calls.load() == 1;
            }
            const auto after = pool.snapshotStats();
            wakes = wakes && after.workerJobs == before.workerJobs + 64
                && after.workerWakeups > before.workerWakeups;
            pool.stop();
        }
        check("mac_helper_wake_and_restart", wakes,
              "Each reserved two-lane batch uses a helper across idle, burst and restart cycles. Offline workers request no device policy.");
    }
   #endif
    auto* result = new juce::DynamicObject();
    result->setProperty("pass", passed);
    result->setProperty("success", passed);
    result->setProperty("overallPass", passed);
    result->setProperty("checks", checks);
    result->setProperty("configurations", configurations);
    result->setProperty("lateWorkerStats", lateWorkerStats);
    result->setProperty("recommendedWorkers", expectedRecommended);
    result->setProperty("scope", "Offline executor ownership/ordering contracts only; native audio capacity and audible quality are not asserted.");
    result->setProperty("audioQuality", "not_asserted");
    return result;
}

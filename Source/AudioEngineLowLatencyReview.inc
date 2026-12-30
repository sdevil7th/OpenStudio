// A reproducible, device-free deadline diagnostic. It does not qualify hardware
// scheduling, NAM models, cabinet IRs or audible quality.
juce::var AudioEngine::runLowLatencyReview(bool traceDeadlineJobs, bool traceColdStart)
{
    class ReviewDevice final : public juce::AudioIODevice {
    public:
        ReviewDevice(double r, int b) : AudioIODevice("Low latency review", "Offline fixture"), rate(r), block(b) {}
        juce::StringArray getOutputChannelNames() override { return { "L", "R" }; }
        juce::StringArray getInputChannelNames() override { return { "Input" }; }
        juce::Array<double> getAvailableSampleRates() override { return { rate }; }
        juce::Array<int> getAvailableBufferSizes() override { return { block }; }
        int getDefaultBufferSize() override { return block; }
        juce::String open(const juce::BigInteger&, const juce::BigInteger&, double, int) override { return "No hardware"; }
        void close() override {} bool isOpen() override { return false; }
        void start(juce::AudioIODeviceCallback*) override {} void stop() override {} bool isPlaying() override { return false; }
        juce::String getLastError() override { return {}; }
        int getCurrentBufferSizeSamples() override { return block; } double getCurrentSampleRate() override { return rate; }
        int getCurrentBitDepth() override { return 32; }
        juce::BigInteger getActiveOutputChannels() const override { return juce::BigInteger(3); }
        juce::BigInteger getActiveInputChannels() const override { return juce::BigInteger(1); }
        int getOutputLatencyInSamples() override { return 0; } int getInputLatencyInSamples() override { return 0; }
    private: double rate; int block;
    };
    auto* report = new juce::DynamicObject(); juce::Array<juce::var> scenarios;
    const auto coldSerialLayout = juce::SystemStats::getEnvironmentVariable(
        "OPENSTUDIO_LOW_LATENCY_COLD_SERIAL_LAYOUT", {}).trim();
    if (coldSerialLayout.isNotEmpty()
        && ((! traceDeadlineJobs || ! traceColdStart)
            || (coldSerialLayout != "balanced" && coldSerialLayout != "unbalanced"))) {
        report->setProperty("overallPass", false);
        report->setProperty("error", "Cold serial layout requires cold job tracing and balanced/unbalanced.");
        return report;
    }
    const bool traceSecondColdBlock = juce::SystemStats::getEnvironmentVariable(
        "OPENSTUDIO_LOW_LATENCY_TRACE_SECOND_COLD_BLOCK", {}) == "1";
    if (traceSecondColdBlock && coldSerialLayout.isEmpty()) {
        report->setProperty("overallPass", false);
        report->setProperty("error", "Second-block tracing requires a selected cold serial layout.");
        return report;
    }
    const int coldCacheSweepMiB = juce::SystemStats::getEnvironmentVariable(
        "OPENSTUDIO_LOW_LATENCY_COLD_CACHE_SWEEP_MIB", "0").getIntValue();
    if (coldCacheSweepMiB != 0 && (!traceSecondColdBlock
        || (coldCacheSweepMiB != 1 && coldCacheSweepMiB != 16 && coldCacheSweepMiB != 64))) {
        report->setProperty("overallPass", false);
        report->setProperty("error", "Cache sweep requires second-block tracing and 1/16/64 MiB.");
        return report;
    }
    // Diagnostic cache-pressure intervention only. Touch it in preparation,
    // then read once before the second callback without modifying DSP state.
    // This does not guarantee eviction from any particular hardware cache.
    std::vector<std::uint8_t> coldCacheSweep(static_cast<size_t>(coldCacheSweepMiB) * 1024u * 1024u, 1);
    std::uint64_t coldCacheSweepChecksum = 0;
    const bool captureColdPageFaults = traceDeadlineJobs && traceColdStart
        && juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_LOW_LATENCY_SAMPLE_COLD_FAULTS", {}) == "1";
    const bool traceWorkingSet = juce::SystemStats::getEnvironmentVariable(
        "OPENSTUDIO_LOW_LATENCY_TRACE_WORKING_SET", {}) == "1";
    if (traceWorkingSet && coldSerialLayout.isEmpty()) {
        report->setProperty("overallPass", false);
        report->setProperty("error", "Working-set tracing requires a selected cold serial layout.");
        return report;
    }
    LowLatencyWorkingSetTrace workingSet(traceWorkingSet);
    const auto playback = PlaybackEngine::runRealtimeReviewRegression();
    bool pass = static_cast<bool>(playback["overallPass"]);
    const auto processPageFaultCount = []() -> std::pair<bool, std::uint64_t> {
#if JUCE_WINDOWS
        PROCESS_MEMORY_COUNTERS counters {};
        counters.cb = sizeof(counters);
        if (::K32GetProcessMemoryInfo(::GetCurrentProcess(), &counters, sizeof(counters)))
            return { true, counters.PageFaultCount };
#endif
        return { false, 0 };
    };
    const auto statistics = [](std::vector<double> times) {
        std::sort(times.begin(), times.end()); auto* result = new juce::DynamicObject();
        for (const auto& percentile : { std::pair<const char*, double>{"p50Us", .5}, {"p95Us", .95}, {"p99Us", .99}, {"maximumUs", 1} })
            result->setProperty(percentile.first, times.empty() ? juce::var() : juce::var(times[static_cast<size_t>(percentile.second * static_cast<double>(times.size() - 1))]));
        return juce::var(result);
    };
    const double tickUs = 1.0e6 / static_cast<double>(juce::Time::getHighResolutionTicksPerSecond());
    for (const double rate : { 48000.0, 96000.0 })
    for (const int block : { 16, 32, 64, 128 })
    for (const int trackCount : { 4, 12 })
    for (const bool unbalanced : { false, true })
    for (const int workers : { 0, 3 }) {
        // Cold investigation also needs serial cases: most first-callback
        // overruns can precede any worker dispatch. Their callback QPC span is
        // still useful for OS stacks even though there is no job trace.
        if (traceDeadlineJobs && (rate != 96000.0 || block != 16 || (workers == 0 && !traceColdStart))) continue;
        if (coldSerialLayout.isNotEmpty()
            && (trackCount != 12 || workers != 0 || unbalanced != (coldSerialLayout == "unbalanced"))) continue;
        ReviewDevice device(rate, block); auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers = workers; engine->audioDeviceAboutToStart(&device);
        engine->realtimeTrackExecutor.setJobTimingCapture(traceDeadlineJobs);
        bool valid = engine->deviceManager.getCurrentAudioDevice() == nullptr;
        for (int index = 0; index < trackCount; ++index) {
            const auto id = "review-" + juce::String(index); valid = engine->addTrack(id, "audio") == id && valid;
            // Put the longest lane last to expose queue-order sensitivity.
            for (int fx = 0; fx < (unbalanced && index == trackCount - 1 ? 4 : 1); ++fx) {
                valid = engine->addTrackBuiltInFX(id, "OpenStudio NAM Rack", false) && valid;
                auto* rack = dynamic_cast<OpenStudioNAMRack*>(engine->trackMap.at(id)->getTrackFXProcessor(fx));
                if (!rack) { valid = false; continue; }
                rack->ampEnabled.store(0); rack->cabEnabled.store(0); rack->precisionDriveEnabled.store(1);
                rack->precisionDriveDrive.store(.2f); rack->precisionDriveVolumeDb.store(0);
            }
            engine->setTrackInputChannels(id, 0, 1); engine->setTrackRecordArm(id, true);
            engine->setTrackInputMonitoring(id, true); engine->setTrackVolume(id, -30);
        }
        juce::AudioBuffer<float> input(1, block), output(2, block); input.clear();
        for (int i = 0; i < block; ++i) input.setSample(0, i, .1f * std::sin(static_cast<float>(i) * .09f));
        std::vector<RealtimeProcessingTrace> processingTraces(traceDeadlineJobs ? static_cast<size_t>(trackCount) : 0);
        RealtimeProcessingTrace serialProcessingTrace;
        for (size_t traceIndex = 0; traceIndex < processingTraces.size(); ++traceIndex)
            engine->realtimeTrackSnapshot->jobs[traceIndex].processingTrace = &processingTraces[traceIndex];
        std::vector<double> times; times.reserve(traceDeadlineJobs ? 8192 : 256); int missed = 0;
        juce::int64 lastStart = 0; int trials = 0;
        std::uint64_t previousMisses = 0, warmupMisses = 0;
        bool tracedMeasuredMiss = false;
        int warmupCallbackMisses = 0;
        double firstCallbackUs = 0, lastCallbackUs = 0, maximumWarmupUs = 0;
        std::uint64_t lastCallbackThreadCycles = 0, callbackThreadId = 0;
        bool callbackThreadCyclesValid = false;
        std::uint64_t firstCallbackThreadCycles = 0;
        bool firstCallbackThreadCyclesValid = false;
        std::uint32_t processorBefore = 0, processorAfter = 0;
        bool processorSampleValid = false;
        bool coldProcessPageFaultsValid = false;
        std::uint64_t coldProcessPageFaultDelta = 0;
        const double budgetUs = block * 1.0e6 / rate;
        const int trialLimit = traceDeadlineJobs ? (traceColdStart ? (traceSecondColdBlock ? 2 : 1) : 8224) : 288;
        for (int trial = 0; trial < trialLimit; ++trial) {
            if (trial == 1 && !coldCacheSweep.empty()) {
                const volatile std::uint8_t* const sweep = coldCacheSweep.data();
                for (size_t offset = 0; offset < coldCacheSweep.size(); offset += 64)
                    coldCacheSweepChecksum += sweep[offset];
            }
            if (traceWorkingSet) workingSet.begin();
            // Process-wide observation outside the timed callback, only in the
            // explicitly instrumented cold capture. No OS query enters DSP.
            const auto faultsBefore = captureColdPageFaults ? processPageFaultCount()
                : std::pair<bool, std::uint64_t> { false, 0 };
            const auto threadBefore = traceDeadlineJobs ? captureCallbackTraceThread(true) : CallbackTraceThreadSample {};
            const auto start = juce::Time::getHighResolutionTicks();
            lastStart = start; ++trials;
            if (traceDeadlineJobs && workers == 0) {
                // Caller-owned bounded storage also exposes first-use serial
                // work, which does not enter the executor's job trace scope.
                ScopedRealtimeProcessingTrace scope(&serialProcessingTrace);
                engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), 1, output.getArrayOfWritePointers(), 2, block, {});
                markRealtimeProcessingStage("callback.end");
            } else {
                engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), 1, output.getArrayOfWritePointers(), 2, block, {});
            }
            const double elapsed = static_cast<double>(juce::Time::getHighResolutionTicks() - start) * tickUs;
            lastCallbackUs = elapsed;
            if (traceWorkingSet) workingSet.end();
            if (captureColdPageFaults) {
                const auto faultsAfter = processPageFaultCount();
                coldProcessPageFaultsValid = faultsBefore.first && faultsAfter.first
                    && faultsAfter.second >= faultsBefore.second;
                coldProcessPageFaultDelta = coldProcessPageFaultsValid
                    ? faultsAfter.second - faultsBefore.second : 0;
            }
            if (traceDeadlineJobs) {
                const auto threadAfter = captureCallbackTraceThread(true);
                callbackThreadId = threadBefore.threadId;
                callbackThreadCyclesValid = threadBefore.cyclesValid && threadAfter.cyclesValid
                    && threadBefore.threadId == threadAfter.threadId && threadAfter.cycles >= threadBefore.cycles;
                lastCallbackThreadCycles = callbackThreadCyclesValid ? threadAfter.cycles - threadBefore.cycles : 0;
                processorBefore = threadBefore.processorNumber; processorAfter = threadAfter.processorNumber;
                processorSampleValid = threadBefore.processorAvailable && threadAfter.processorAvailable
                    && threadBefore.processorGroup == threadAfter.processorGroup;
                if (trial == 0) {
                    firstCallbackThreadCycles = lastCallbackThreadCycles;
                    firstCallbackThreadCyclesValid = callbackThreadCyclesValid;
                }
            }
            if (trial == 0) firstCallbackUs = elapsed;
            if (trial < 32) {
                maximumWarmupUs = juce::jmax(maximumWarmupUs, elapsed);
                if (elapsed >= budgetUs) ++warmupCallbackMisses;
            }
            if (trial >= 32) { times.push_back(elapsed); if (elapsed >= budgetUs) ++missed; }
            // Preserve quarantine across callbacks. Only inspect private worker
            // state after the sequence drains; output belongs to this callback.
            for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < block; ++i) valid = std::isfinite(output.getSample(ch, i)) && valid;
            if (traceDeadlineJobs) {
                const auto misses = engine->realtimeTrackExecutor.snapshotStats().deadlineMisses;
                if (trial < 32) warmupMisses = misses;
                tracedMeasuredMiss = trial >= 32 && misses > previousMisses;
                previousMisses = misses;
                if (tracedMeasuredMiss || (traceColdStart && misses > 0)) break;
            }
        }
        engine->drainRealtimeTrackExecution();
        juce::Array<juce::var> jobTrace;
        if (traceDeadlineJobs) for (const auto& entry : engine->realtimeTrackSnapshot->tracks) {
            if (entry.work->jobIndex < 0) continue;
            const auto& job = engine->realtimeTrackSnapshot->jobs[static_cast<size_t>(entry.work->jobIndex)];
            const auto begin = job.startedAt.load(), end = job.finishedAt.load();
            auto* trace = new juce::DynamicObject(); trace->setProperty("trackId", entry.id);
            trace->setProperty("worker", job.ranOnWorker.load());
            trace->setProperty("startedQpcTicks", begin);
            trace->setProperty("finishedQpcTicks", end);
            trace->setProperty("startedUs", begin == 0 ? -1.0 : static_cast<double>(begin - lastStart) * tickUs);
            trace->setProperty("finishedUs", end == 0 ? -1.0 : static_cast<double>(end - lastStart) * tickUs);
            trace->setProperty("durationUs", begin == 0 || end == 0 ? -1.0 : static_cast<double>(end - begin) * tickUs);
            trace->setProperty("threadCycles", static_cast<juce::int64>(job.threadCycles.load()));
            juce::Array<juce::var> stages;
            juce::int64 previousTick = begin;
            for (size_t point = 0; job.processingTrace && point < job.processingTrace->count; ++point) {
                const auto& stage = job.processingTrace->points[point];
                auto* value = new juce::DynamicObject();
                value->setProperty("stage", stage.stage);
                value->setProperty("elapsedUs", static_cast<double>(stage.ticks - previousTick) * tickUs);
                stages.add(value); previousTick = stage.ticks;
            }
            trace->setProperty("processingStages", stages);
            trace->setProperty("processingTraceTruncated", job.processingTrace && job.processingTrace->truncated);
            juce::Array<juce::var> driveTimes;
            for (int fx = 0; fx < entry.processor->getParallelNAMChainLength(); ++fx)
                if (auto* rack = dynamic_cast<OpenStudioNAMRack*>(entry.processor->getTrackFXProcessor(fx)))
                    driveTimes.add(static_cast<double>(rack->getDiagnosticState()["embeddedDriveLastProcessMs"]) * 1000.0);
            trace->setProperty("driveStageUs", driveTimes);
            jobTrace.add(trace);
        }
        // Time each lane in isolation after the callback sequence; this is a
        // diagnostic lower bound, not a promise that workers will be scheduled.
        juce::Array<juce::var> lanes; double longest = 0;
        for (const auto& entry : engine->realtimeTrackSnapshot->tracks) {
            juce::AudioBuffer<float> lane(2, block); juce::MidiBuffer midi; midi.ensureSize(1024);
            std::vector<double> laneTimes;
            for (int trial = 0; trial < 32; ++trial) {
                lane.copyFrom(0, 0, input, 0, 0, block); lane.copyFrom(1, 0, input, 0, 0, block);
                const auto start = juce::Time::getHighResolutionTicks();
                valid = entry.processor->tryProcessBlock(lane, midi) && valid;
                laneTimes.push_back(static_cast<double>(juce::Time::getHighResolutionTicks() - start) * tickUs);
            }
            auto data = statistics(laneTimes); data.getDynamicObject()->setProperty("trackId", entry.id);
            longest = juce::jmax(longest, static_cast<double>(data["p99Us"])); lanes.add(data);
        }
        auto data = statistics(times); auto* row = data.getDynamicObject();
        row->setProperty("sampleRate", rate); row->setProperty("blockSize", block); row->setProperty("tracks", trackCount);
        row->setProperty("workers", workers); row->setProperty("unbalanced", unbalanced); row->setProperty("budgetUs", budgetUs);
        row->setProperty("callbacks", juce::jmax(0, trials - 32)); row->setProperty("callbackDeadlineMisses", missed);
        row->setProperty("warmupCallbacks", juce::jmin(32, trials));
        row->setProperty("warmupCallbackDeadlineMisses", warmupCallbackMisses);
        row->setProperty("firstCallbackUs", firstCallbackUs);
        row->setProperty("lastCallbackUs", lastCallbackUs);
        row->setProperty("maximumWarmupUs", maximumWarmupUs);
        if (traceDeadlineJobs) {
            row->setProperty("lastCallbackStartQpcTicks", lastStart);
            row->setProperty("callbackThreadId", static_cast<juce::int64>(callbackThreadId));
            row->setProperty("lastCallbackThreadCycles", static_cast<juce::int64>(lastCallbackThreadCycles));
            row->setProperty("callbackThreadCyclesValid", callbackThreadCyclesValid);
            row->setProperty("firstCallbackThreadCycles", static_cast<juce::int64>(firstCallbackThreadCycles));
            row->setProperty("firstCallbackThreadCyclesValid", firstCallbackThreadCyclesValid);
            row->setProperty("processorSampleValid", processorSampleValid);
            row->setProperty("processorBefore", static_cast<int>(processorBefore));
            row->setProperty("processorAfter", static_cast<int>(processorAfter));
            row->setProperty("coldProcessPageFaultsValid", coldProcessPageFaultsValid);
            if (traceWorkingSet) row->setProperty("workingSet", workingSet.report());
            row->setProperty("coldProcessPageFaultDelta", static_cast<juce::int64>(coldProcessPageFaultDelta));
            row->setProperty("coldProcessPageFaultScope", "Windows process-wide count around the last traced cold callback, queried outside its timer; may include concurrent threads, not a per-thread or hard-fault count. Opt-in only, never collected in ordinary matrices.");
            juce::Array<juce::var> serialStages;
            auto previousTick = lastStart;
            for (size_t point = 0; point < serialProcessingTrace.count; ++point) {
                const auto& stage = serialProcessingTrace.points[point];
                auto* value = new juce::DynamicObject();
                value->setProperty("stage", stage.stage);
                value->setProperty("elapsedUs", static_cast<double>(stage.ticks - previousTick) * tickUs);
                serialStages.add(value); previousTick = stage.ticks;
            }
            row->setProperty("serialProcessingStages", serialStages);
            row->setProperty("serialProcessingTraceTruncated", serialProcessingTrace.truncated);
            row->setProperty("stoppedAfterCallbacks", trials); row->setProperty("lastBatchTrace", jobTrace);
            row->setProperty("tracedMeasuredMiss", tracedMeasuredMiss);
            row->setProperty("warmupExecutorMisses", static_cast<juce::int64>(warmupMisses));
        }
        row->setProperty("executor", engine->getRealtimeTrackExecutionDiagnostics()); row->setProperty("isolatedLanes", lanes);
        row->setProperty("longestIsolatedLaneP99Us", longest); row->setProperty("finiteAndBounded", valid);
        row->setProperty("timingStatus", "diagnostic_only"); scenarios.add(data); pass = valid && pass;
        engine->audioDeviceStopped();
    }
    report->setProperty("overallPass", pass); report->setProperty("playback", playback); report->setProperty("scenarios", scenarios);
    report->setProperty("coldSerialLayout", coldSerialLayout);
    report->setProperty("traceSecondColdBlock", traceSecondColdBlock);
    report->setProperty("coldCacheSweepMiB", coldCacheSweepMiB);
    report->setProperty("coldCacheSweepChecksum", static_cast<juce::int64>(coldCacheSweepChecksum));
    report->setProperty("sampleColdPageFaults", captureColdPageFaults);
    report->setProperty("traceWorkingSet", traceWorkingSet);
    report->setProperty("scope", traceDeadlineJobs
        ? "Instrumented 96 kHz/16-frame diagnostic; traceColdStart captures the first callback per fixture with 0/3 helpers. An optional fresh-process 12-track serial layout can instead trace the second callback while retaining the first callback time and all misses. Otherwise 3 helpers with 32 warmup + up to 8192 measured callbacks, stopping at first measured executor miss. QueryThreadCycleTime reports raw Windows thread cycles, not elapsed time; zero means unavailable. Not comparable to uninstrumented deadline qualification."
        : "Unpaced, device-free callbacks; 32 warmup + 256 measured per case. Native Drive only, no NAM model/IR, no deadline grace. 0/3 helpers; 4/12 tracks; longest lane last. Timing includes callback overhead. Raw-recording continuity is tested separately by realtime-track-self-test.");
    report->setProperty("timing", "diagnostic_only"); report->setProperty("hardwareAndListening", "not_asserted");
    report->setProperty("physicalCores", juce::SystemStats::getNumPhysicalCpus());
    report->setProperty("qpcTicksPerSecond", juce::Time::getHighResolutionTicksPerSecond());
    report->setProperty("jobTimingCapture", traceDeadlineJobs);
    report->setProperty("callbackDiagnosticsBuild", OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS != 0);
    report->setProperty("processingStageTimingAvailable", traceDeadlineJobs && OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS);
    report->setProperty("traceColdStart", traceDeadlineJobs && traceColdStart);
   #if JUCE_DEBUG
    report->setProperty("debugBuild", true);
   #else
    report->setProperty("debugBuild", false);
   #endif
    return report;
}

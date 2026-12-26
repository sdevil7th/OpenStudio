#pragma once
#include "AudioEngine.h"
#include "AudioDeviceConfiguration.h"
#include "ASIOCapabilities.h"
#include "AppPaths.h"
#include "BuiltInEffects2.h"
#include "LiveTrackTiming.h"
#include "MixerWindowManager.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <vector>
#if JUCE_WINDOWS
 #include <windows.h>
#elif JUCE_MAC
 #include <CoreAudio/CoreAudio.h>
#elif JUCE_LINUX
 #include "LinuxASIODevice.h"
 #include <sched.h>
 #include <sys/syscall.h>
 #include <unistd.h>
#endif

// Explicit opt-in hardware diagnostic. It never exposes physical input samples
// to the engine, and the device receives silence regardless of the engine output.
namespace NAMLiveCallbackProbe
{
constexpr int scratchCapacity = 8192;
struct Options
{
    juce::String linuxOutputType;
    int trackCount = 2;
    int oversamplingFactor = 4;
    double sampleRate = 44100.0;
    int warmupSeconds = 10, measurementSeconds = 10;
    std::vector<int> buffers {8, 16, 128};
    bool recording = false;
    bool bandSession = false;
    int rackCount() const noexcept { return bandSession ? 2 : trackCount; }
    int inputCount() const noexcept { return bandSession ? 5 : trackCount; }
    bool mixHeadroom = false;
    bool guitarHeadroom = false;
    bool sessionLoad = false;
    bool threadCycles = false;
    bool jobTiming = false;
   #if JUCE_MAC
    bool requestDeviceBuffer = false;
   #endif
    bool monitorTrace = false;
    bool traceJobs() const noexcept { return jobTiming || threadCycles; }
    bool bypassFX = false;
    bool disablePad = false;
    bool disableReverb = false;
    bool loadPad = false;
    std::function<std::unique_ptr<MixerWindowManager>(AudioEngine&, const juce::String&)> createEditor;
    int workerCount = -1;
    int workerSpinMicroseconds = 0;
    int recoveryGraceMicroseconds = 0;
};

inline bool validOptions(const Options& value)
{
    // A band session needs an actual five-input clock. The four-rack trace
    // and output-only tests have deliberately different contracts.
    if (value.bandSession && (value.trackCount != 4 || !value.recording
        || value.linuxOutputType.isNotEmpty() || value.monitorTrace)) return false;
    if (value.monitorTrace && (!OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS || !value.traceJobs()
        || value.trackCount != 4 || value.buffers.size() != 1 || value.buffers.front() != 16
        || value.bypassFX)) return false;
   #if JUCE_LINUX
    if ((value.linuxOutputType != "ALSA" && value.linuxOutputType != "JACK" && value.linuxOutputType != "ASIO")
        || value.threadCycles)
        return false;
   #elif JUCE_MAC
    if (value.linuxOutputType.isNotEmpty() || value.bandSession || value.threadCycles) return false;
   #else
    if (value.linuxOutputType.isNotEmpty()) return false;
   #endif
    if ((value.sessionLoad && !value.recording)
        || (value.loadPad && (value.disableReverb || value.disablePad || value.bypassFX))
        || (value.guitarHeadroom && value.bypassFX)
        // The two production editor windows need distinct guitar and bass lanes.
        || (value.createEditor && (!value.sessionLoad || value.bypassFX
                                  || value.trackCount < 2 || value.buffers.size() != 1))
        || value.trackCount < 1 || value.trackCount > 64 || !std::isfinite(value.sampleRate)
        || (value.oversamplingFactor != 2 && value.oversamplingFactor != 4 && value.oversamplingFactor != 8)
        || (value.sampleRate != 44100.0 && value.sampleRate != 48000.0 && value.sampleRate != 88200.0
            && value.sampleRate != 96000.0 && value.sampleRate != 176400.0 && value.sampleRate != 192000.0)
        || value.warmupSeconds < 0 || value.warmupSeconds > 60 || value.measurementSeconds < 1 || value.measurementSeconds > 1800
        || value.buffers.empty() || value.buffers.size() > 16 || value.workerCount < -1 || value.workerCount > 127
        || value.workerSpinMicroseconds < 0 || value.workerSpinMicroseconds > 2000
        || value.recoveryGraceMicroseconds < 0 || value.recoveryGraceMicroseconds > 2000) return false;
    std::vector<int> sorted = value.buffers;
    std::sort(sorted.begin(), sorted.end());
    return sorted.front() >= 8 && sorted.back() <= scratchCapacity
        && std::adjacent_find(sorted.begin(), sorted.end()) == sorted.end();
}

// Leave room for exceptional batches even at the end of a long recording.
// Coprime to both the cabinet partition (16 blocks at 16 frames) and
// three-block ASIO bursts, so the sample covers every phase of both.
constexpr int jobTraceCapacity = 65536;
constexpr int jobTraceStrideFor(juce::int64 blocks) noexcept
{
    constexpr int uniformBudget = jobTraceCapacity - 4096;
    int stride = static_cast<int>((blocks + uniformBudget - 1) / uniformBudget);
    if (stride < 17) stride = 17;
    while (stride % 2 == 0 || stride % 3 == 0) ++stride;
    return stride;
}
static_assert(jobTraceStrideFor(93 * 3000) == 17);
static_assert(jobTraceStrideFor(1802 * 3000) == 89);

class Callback final : public juce::AudioIODeviceCallback
{
public:
    struct ThreadSample
    {
        juce::uint64 cycles = 0;
        int processor = -1;
        unsigned long threadId = 0;
        bool valid = false;
    };
    static ThreadSample sampleThread(bool requested) noexcept
    {
        ThreadSample result;
       #if JUCE_WINDOWS
        if (requested)
        {
            ULONG64 cycles = 0;
            result.valid = QueryThreadCycleTime(GetCurrentThread(), &cycles) != FALSE;
            result.cycles = cycles;
            result.threadId = GetCurrentThreadId();
            PROCESSOR_NUMBER processor {};
            GetCurrentProcessorNumberEx(&processor);
            result.processor = static_cast<int>(processor.Group) * 256 + processor.Number;
        }
       #elif JUCE_LINUX
        if (requested)
        {
            result.processor = ::sched_getcpu();
            result.threadId = static_cast<unsigned long>(::syscall(SYS_gettid));
        }
       #else
        juce::ignoreUnused(requested);
       #endif
        return result;
    }
    struct Record
    {
        juce::int64 frame, arrival, duration;
        int samples;
        juce::uint64 cycles = 0;
        int processorStart = -1, processorEnd = -1;
        bool cyclesValid = false;
        juce::int64 startTicks = 0;
        unsigned long threadId = 0;
    };
    Callback(AudioEngine& owner, const Options& requested)
        : engine(owner), options(requested), cycleFrames(static_cast<int>(options.sampleRate * 2.0)),
          input(options.inputCount(), cycleFrames + scratchCapacity), output(2, scratchCapacity), records(65536), missedRecords(4096),
          parallelFailures(4096), jobRecords(options.traceJobs() ? jobTraceCapacity : 0)
    {
        for (int channel = 0; channel < options.inputCount(); ++channel)
        {
            // Half-Hz frequencies give an exactly two-second periodic fixture.
            // Each track has its own frequency and phase, even when presets repeat.
            const double frequency = (channel % 2 == 0 ? 82.5 : 31.0) + 1.5 * (channel / 2);
            for (int frame = 0; frame < cycleFrames; ++frame)
            {
                const double phase = juce::MathConstants<double>::twoPi * (frequency * frame / options.sampleRate + 0.11 * channel);
                input.setSample(channel, frame, static_cast<float>(0.15 * std::sin(phase) + 0.035 * std::sin(7.0 * phase)));
            }
            input.copyFrom(channel, cycleFrames, input, channel, 0, scratchCapacity);
        }
    }
    void begin(int block)
    {
        requestedBlock = block; frames = 0; count = 0; missedCount = 0; previousArrival = 0;
        failureRows = droppedFailures = warmupFailures = overlappingFailures = 0;
        jobCount = droppedJobRecords = 0;
       #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        retainedStages = droppedStages = 0;
        monitor.prepare(options.monitorTrace);
        if (options.traceJobs()) stageBanks.resize(stageLimit + 1);
       #endif
        measuredBlocks = measuredFrames = deadlineMisses = lateArrivals = arrivalCount = totalTicks = maximumTicks = maximumArrival = 0;
        durationHistogram.fill(0); arrivalHistogram.fill(0);
        warmupFrames = static_cast<juce::int64>(options.sampleRate * options.warmupSeconds);
        targetFrames = static_cast<juce::int64>(options.sampleRate * options.measurementSeconds);
        const auto expectedBlocks = (targetFrames + block - 1) / block;
        jobTraceStride = jobTraceStrideFor((warmupFrames + targetFrames + block - 1) / block);
        traceStride = std::max<juce::int64>(1, (expectedBlocks + static_cast<juce::int64>(records.size()) - 1) / static_cast<juce::int64>(records.size()));
        budgetTicks = static_cast<double>(juce::Time::getHighResolutionTicksPerSecond()) * block / options.sampleRate;
        peak = 0.0f; nonFinite = 0; clipped = 0; silentBlocks = 0; starts = 0;
        invalid.store(false); finished.store(false); enabled.store(false);
        stoppedEarly.store(false); driverError.store(false);
    }
    void start() noexcept
    {
        // A second buffer-size case may reuse the previous engine counters.
        lastFailure = engine.getLastParallelFailureCallback();
        enabled.store(true, std::memory_order_release);
    }
    juce::int64 processedFrames() const noexcept { return frames; } // Control thread after callback removal.
    float inputAt(int channel, juce::int64 frame) const { return input.getSample(channel, static_cast<int>(frame % cycleFrames)); }
    void audioDeviceAboutToStart(juce::AudioIODevice* device) override
    {
        const bool changed = ++starts != 1 || device == nullptr
            || device->getCurrentSampleRate() != options.sampleRate
            || device->getCurrentBufferSizeSamples() != requestedBlock;
        engine.audioDeviceAboutToStart(device);
        if (changed) invalidateCapture();
    }
    void audioDeviceStopped() override
    {
        // removeAudioCallback also invokes this on a normal, completed run.
        // Never count synthetic blocks after the recording tap was retired.
        const bool interrupted = enabled.load(std::memory_order_acquire)
            && !finished.load(std::memory_order_acquire);
        engine.audioDeviceStopped();
        if (interrupted)
        {
            stoppedEarly.store(true, std::memory_order_relaxed);
            invalidateCapture();
        }
    }
    void audioDeviceError(const juce::String& error) override
    {
        driverError.store(true, std::memory_order_relaxed);
        engine.audioDeviceError(error);
        invalidateCapture();
    }
    void audioDeviceIOCallbackWithContext(const float* const* physicalInputs, int inputCount,
        float* const* physicalOutputs, int outputCount, int samples,
        const juce::AudioIODeviceCallbackContext& context) override
    {
        const auto arrival = juce::Time::getHighResolutionTicks();
        juce::ignoreUnused(physicalInputs);
        for (int channel = 0; channel < outputCount; ++channel)
            if (physicalOutputs[channel] != nullptr) juce::FloatVectorOperations::clear(physicalOutputs[channel], samples);
        if (!enabled.load(std::memory_order_acquire) || finished.load(std::memory_order_relaxed)) return;
        if (samples != requestedBlock || samples <= 0 || samples > scratchCapacity || outputCount != 2
            || (options.bandSession && inputCount != options.inputCount()))
        { invalidateCapture(); return; }
        const int position = static_cast<int>(frames % cycleFrames);
        std::array<const float*, 64> synthetic {};
        for (int channel = 0; channel < options.inputCount(); ++channel) synthetic[static_cast<size_t>(channel)] = input.getReadPointer(channel, position);
        float* scratch[] { output.getWritePointer(0), output.getWritePointer(1) };
        output.clear(0, samples);
        const auto before = juce::Time::getHighResolutionTicks();
        const auto threadStart = sampleThread(options.traceJobs());
        if (options.traceJobs())
        {
            currentJob = {};
            currentJob.start = before;
            currentJob.frame = frames;
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            currentJob.stageTraces = stageBanks[retainedStages].data();
            currentJob.monitor = monitor.begin(frames);
           #endif
            LiveTrackTiming::current = &currentJob;
        }
        engine.audioDeviceIOCallbackWithContext(synthetic.data(), options.inputCount(), scratch, 2, samples, context);
        if (options.traceJobs())
        {
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            currentJob.engineReturn = juce::Time::getHighResolutionTicks();
           #endif
            LiveTrackTiming::current = nullptr;
        }
        const auto threadEnd = sampleThread(options.traceJobs());
        const auto duration = juce::Time::getHighResolutionTicks() - before;
        const bool cyclesValid = threadStart.valid && threadEnd.valid && threadEnd.cycles >= threadStart.cycles;
        if (options.traceJobs() && (currentJob.missed || duration > budgetTicks || currentJob.count == 0
            || currentJob.publication.wakesDone > before + budgetTicks / 2
            || (frames / samples) % jobTraceStride == 0))
        {
            currentJob.end = before + duration;
            currentJob.hostCycles = cyclesValid ? threadEnd.cycles - threadStart.cycles : 0;
            currentJob.hostCpu = threadStart.processor;
            currentJob.hostThread = threadStart.threadId;
            if (jobCount < jobRecords.size())
            {
               #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                // Keep the first batch and failed batches intact. A helper
                // may still own a trace. Switch banks without reading it.
                if (currentJob.publication.published != 0
                    && (frames == 0 || currentJob.missed || duration > budgetTicks))
                {
                    if (retainedStages < stageLimit) stageRows[retainedStages++] = jobCount;
                    else ++droppedStages;
                }
               #endif
                jobRecords[jobCount++] = currentJob;
            }
            else ++droppedJobRecords;
        }
        const auto interval = previousArrival == 0 ? 0 : arrival - previousArrival;
        const Record record { frames, interval, duration, samples,
            cyclesValid ? threadEnd.cycles - threadStart.cycles : 0,
            threadStart.processor, threadEnd.processor, cyclesValid, before, threadStart.threadId };
        // A missed collection deadline can still fit the device block. Keep
        // this marker independent of per-job tracing and the engine budget.
        const auto failure = engine.getLastParallelFailureCallback();
       #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        if (options.monitorTrace)
            monitor.finish(scratch[0], scratch[1], duration > budgetTicks, failure != lastFailure,
                           frames >= warmupFrames && frames < warmupFrames + samples);
       #endif
        if (failure != lastFailure)
        {
            lastFailure = failure;
            if (frames < warmupFrames) ++warmupFailures;
            else if (duration > budgetTicks) ++overlappingFailures;
            if (failureRows < parallelFailures.size()) parallelFailures[failureRows++] = record;
            else ++droppedFailures;
        }
        if (frames >= warmupFrames && frames < warmupFrames + targetFrames)
        {
            if (measuredBlocks % traceStride == 0 && count < records.size()) records[count++] = record;
            ++measuredBlocks; measuredFrames += samples; totalTicks += duration; maximumTicks = juce::jmax(maximumTicks, duration);
            ++durationHistogram[histogramBin(duration)];
            if (duration > budgetTicks)
            { ++deadlineMisses; if (missedCount < missedRecords.size()) missedRecords[missedCount++] = record; }
            if (interval > 0)
            {
                ++arrivalCount; ++arrivalHistogram[histogramBin(interval)]; maximumArrival = juce::jmax(maximumArrival, interval);
                if (interval > budgetTicks * 1.5) ++lateArrivals;
            }
            bool silent = true;
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < samples; ++sample)
                {
                    const float value = scratch[channel][sample];
                    silent = silent && value == 0.0f;
                    if (!std::isfinite(value)) ++nonFinite;
                    else { peak = juce::jmax(peak, std::abs(value)); if (std::abs(value) >= 1.0f) ++clipped; }
                }
            if (silent) ++silentBlocks;
        }
        previousArrival = arrival; frames += samples;
        if (frames >= warmupFrames + targetFrames) finished.store(true, std::memory_order_release);
    }
    juce::var report(const juce::File& csv) const // Only after removeAudioCallback has joined callbacks.
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("deviceStarts", starts);
        result->setProperty("deviceStoppedEarly", stoppedEarly.load());
        result->setProperty("driverError", driverError.load());
        // String concatenation rescans the accumulated CSV on every append.
        // Stream into a pre-sized buffer so large diagnostic reports finish in
        // linear time after the audio callback has been removed.
        juce::MemoryOutputStream text(208 * (count + missedCount + failureRows) + 256);
        text << "kind,frame,samples,engine_microseconds,arrival_interval_microseconds,thread_cycles,cycles_valid,processor_start,processor_end,start_ticks,end_ticks,thread_id\n";
        const double budget = requestedBlock * 1.0e6 / options.sampleRate;
        const auto append = [&](const Record& row, const char* kind)
        {
            const double elapsed = juce::Time::highResolutionTicksToSeconds(row.duration) * 1.0e6;
            const double interval = juce::Time::highResolutionTicksToSeconds(row.arrival) * 1.0e6;
            text << kind << ',' << row.frame << ',' << row.samples << ',' << juce::String(elapsed, 3) << ',' << juce::String(interval, 3)
                 << ',' << juce::String(row.cycles) << ',' << (row.cyclesValid ? 1 : 0)
                 << ',' << row.processorStart << ',' << row.processorEnd
                 << ',' << row.startTicks << ',' << (row.startTicks + row.duration)
                 << ',' << juce::String(static_cast<juce::int64>(row.threadId)) << '\n';
        };
        for (size_t index = 0; index < count; ++index) append(records[index], "uniform");
        for (size_t index = 0; index < missedCount; ++index) append(missedRecords[index], "deadline_miss");
        for (size_t index = 0; index < failureRows; ++index) append(parallelFailures[index], "parallel_failure");
        const bool valid = !invalid.load() && finished.load() && starts == 1 && measuredBlocks > 0 && nonFinite == 0
            && measuredFrames >= targetFrames - requestedBlock && peak > 0.000001f;
        result->setProperty("processingValid", valid); result->setProperty("requestedBufferSamples", requestedBlock);
        result->setProperty("measuredBlocks", measuredBlocks); result->setProperty("measuredFrames", measuredFrames); result->setProperty("processedFrames", frames);
        result->setProperty("budgetMicroseconds", budget); result->setProperty("meanMicroseconds", measuredBlocks == 0 ? 0.0 : juce::Time::highResolutionTicksToSeconds(totalTicks) * 1.0e6 / static_cast<double>(measuredBlocks));
        result->setProperty("p99Microseconds", percentile(durationHistogram, measuredBlocks, .99, maximumTicks)); result->setProperty("p999Microseconds", percentile(durationHistogram, measuredBlocks, .999, maximumTicks));
        result->setProperty("maximumMicroseconds", juce::Time::highResolutionTicksToSeconds(maximumTicks) * 1.0e6); result->setProperty("engineDeadlineMisses", deadlineMisses);
        result->setProperty("arrivalP99Microseconds", percentile(arrivalHistogram, arrivalCount, .99, maximumArrival)); result->setProperty("arrivalMaximumMicroseconds", juce::Time::highResolutionTicksToSeconds(maximumArrival) * 1.0e6);
        result->setProperty("percentileMethod", "All callbacks counted in 1/256-budget histogram bins; upper bin bound reported. Overflow at 4 budgets conservatively reports observed maximum.");
        result->setProperty("durationHistogramOverflow", durationHistogram.back()); result->setProperty("arrivalHistogramOverflow", arrivalHistogram.back());
        result->setProperty("uniformTraceStride", traceStride); result->setProperty("uniformTraceRows", static_cast<int>(count)); result->setProperty("deadlineTraceRows", static_cast<int>(missedCount));
        result->setProperty("parallelFailureTraceRows", static_cast<juce::int64>(failureRows));
        result->setProperty("parallelFailureTraceDropped", static_cast<juce::int64>(droppedFailures));
        result->setProperty("parallelFailureWarmupBlocks", static_cast<juce::int64>(warmupFailures));
        result->setProperty("parallelFailureDeadlineOverlap", static_cast<juce::int64>(overlappingFailures));
        result->setProperty("traceScope", "Uniform sample plus first 4096 measured deadline misses and first 4096 parallel failure blocks. Join by frame. Parallel failures include warmup, late batches, quarantines and rejected track jobs. Overlap counts measured blocks only, including dropped rows.");
        result->setProperty("threadCyclesRequested", options.threadCycles);
        result->setProperty("jobTimingRequested", options.traceJobs());
        if (options.traceJobs())
        {
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            writeStageReport(csv, *result);
            if (options.monitorTrace) monitor.write(csv, *result);
           #endif
            juce::MemoryOutputStream dispatch(jobCount * 384 + 512);
            dispatch << "frame,start,engine_entry,prepare_begin,prepare_end,dispatch,publish_begin,published"
                        ",wake0_begin,wake0_end,wake0_signalled,wake1_begin,wake1_end,wake1_signalled"
                        ",wake2_begin,wake2_end,wake2_signalled,wakes_done,claim0,claim1,claim2,claim3"
                        ",collection,end,cutoff,hard_cutoff,host_cpu,host_tid,host_cycles\n";
            juce::MemoryOutputStream jobs(jobCount * 320 + 256);
            jobs << "frame,start,dispatch,collection,end,missed,slot,helper,state,job_start,job_finish,cycles,cpu,longest_stage,stage_ticks";
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            jobs << ",amp_inference_ticks,cab_ticks,drive_ticks,post_fx_ticks,cab_head_ticks,cab_tail_ticks";
           #endif
            jobs << "\n";
            for (size_t i = 0; i < jobCount; ++i)
            {
                const auto& row = jobRecords[i];
                const auto& pub = row.publication;
                dispatch << row.frame << "," << row.start << "," << row.engineEntry << "," << row.prepareBegin
                         << "," << row.prepareEnd << "," << row.dispatch << "," << pub.publishBegin << "," << pub.published;
                for (const auto& wake : pub.wakes)
                    dispatch << "," << wake.begin << "," << wake.end << "," << static_cast<int>(wake.signalled);
                dispatch << "," << pub.wakesDone;
                for (const auto& lane : row.lanes) dispatch << "," << lane.claim;
                dispatch << "," << row.collection << "," << row.end << "," << pub.cutoff << "," << pub.hardCutoff
                         << "," << row.hostCpu << "," << static_cast<juce::int64>(row.hostThread)
                         << "," << static_cast<juce::int64>(row.hostCycles) << "\n";
                for (int lane = 0; lane < juce::jmax(1, row.count); ++lane)
                {
                    const auto& job = row.lanes[static_cast<size_t>(lane)];
                    jobs << row.frame << "," << row.start << "," << row.dispatch << "," << row.collection
                         << "," << row.end << "," << static_cast<int>(row.missed) << "," << (row.count ? lane : -1)
                         << "," << static_cast<int>(job.helper) << "," << static_cast<int>(job.state)
                         << "," << job.start << "," << job.finish << "," << static_cast<juce::int64>(job.cycles)
                         << "," << job.processor << "," << job.stage << "," << job.stageTicks;
                   #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                    jobs << "," << job.ampTicks << "," << job.cabTicks << "," << job.driveTicks << "," << job.postTicks
                         << "," << job.cabHeadTicks << "," << job.cabTailTicks;
                   #endif
                    jobs << "\n";
                }
            }
            const auto destination = csv.getSiblingFile(csv.getFileNameWithoutExtension() + "-jobs.csv");
            const auto dispatchFile = csv.getSiblingFile(csv.getFileNameWithoutExtension() + "-dispatch.csv");
            result->setProperty("dispatchTraceWritten", !dispatchFile.exists()
                && dispatchFile.replaceWithData(dispatch.getData(), dispatch.getDataSize()));
            result->setProperty("dispatchTraceScope", "Clock ticks, one row per retained job batch or missing batch. "
                "First three wake checks in worker order, first four observed claims in job order. "
                "Zero means unavailable. Includes callbacks reaching the end of wake checks after half the device budget.");
            result->setProperty("jobTraceWritten", !destination.exists() && destination.replaceWithData(jobs.getData(), jobs.getDataSize()));
            result->setProperty("jobTraceDropped", static_cast<juce::int64>(droppedJobRecords));
            result->setProperty("jobTraceComplete", droppedJobRecords == 0);
            result->setProperty("jobTraceStride", jobTraceStride);
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            result->setProperty("driveTimingScope", "embedded_drive_v2_all_intervals");
           #endif
            result->setProperty("jobTraceScope", "First four slots, warmup included. Uniform stride plus missing batches and deadline misses. Running jobs have no finish time. Stage durations in clock ticks require callback diagnostics. Start CPU and cycles diagnostic only.");
        }
        result->setProperty("clockTicksPerSecond", juce::Time::getHighResolutionTicksPerSecond());
       #if JUCE_WINDOWS
        result->setProperty("clockDomain", "Windows QueryPerformanceCounter; boundaries include requested diagnostic queries.");
        result->setProperty("processId", static_cast<int>(GetCurrentProcessId()));
       #else
        result->setProperty("clockDomain", "JUCE high-resolution clock; Windows ETW correlation unavailable.");
       #endif
        result->setProperty("threadCycleScope", "Diagnostic only: raw thread cycles, not CPU time. Processor endpoints do not exclude intermediate migration or interrupts. Optional queries are included in callback wall duration.");
        result->setProperty("arrivalIntervalsAbove150Percent", lateArrivals); result->setProperty("arrivalStatus", "diagnostic_only: driver batching and scheduling both affect arrival intervals");
        result->setProperty("outputPeak", peak); result->setProperty("outputSamplesAtOrAboveFullScale", clipped);
        result->setProperty("allZeroOutputBlocks", silentBlocks);
        result->setProperty("nonFiniteOutputSamples", nonFinite); result->setProperty("clippingStatus", "diagnostic_only: synthetic signal and unchanged preset gains");
        result->setProperty("capacityStatus", !valid ? "not_asserted" : deadlineMisses == 0 ? "pass" : "fail");
        result->setProperty("engineCapacityStatus", !valid ? "not_asserted" : deadlineMisses == 0 ? "pass" : "fail");
        result->setProperty("traceWritten", !csv.exists() && csv.replaceWithData(text.getData(), text.getDataSize()));
        return juce::var(result);
    }
    std::atomic<bool> finished {false}, invalid {false};
private:
    size_t histogramBin(juce::int64 ticks) const noexcept
    { return static_cast<size_t>(juce::jlimit(0.0, 1024.0, static_cast<double>(ticks) * 256.0 / budgetTicks)); }
    double percentile(const std::array<juce::int64, 1025>& histogram, juce::int64 observations, double fraction, juce::int64 maximum) const
    {
        if (observations == 0) return 0.0;
        const auto rank = static_cast<juce::int64>(std::ceil(static_cast<double>(observations) * fraction));
        juce::int64 cumulative = 0;
        for (size_t bin = 0; bin < histogram.size(); ++bin)
        {
            cumulative += histogram[bin];
            if (cumulative >= rank) return bin == histogram.size() - 1
                ? juce::Time::highResolutionTicksToSeconds(maximum) * 1.0e6
                : static_cast<double>(bin + 1) * requestedBlock * 1.0e6 / (options.sampleRate * 256.0);
        }
        return 0.0;
    }
    AudioEngine& engine;
    const Options options;
    const int cycleFrames;
    juce::AudioBuffer<float> input, output;
    std::vector<Record> records, missedRecords, parallelFailures;
    std::vector<LiveTrackTiming> jobRecords;
    LiveTrackTiming currentJob;
   #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    // One scratch bank remains available even if the retention limit is
    // reached. Ordinary builds and untimed probes allocate no stage banks.
    static constexpr size_t stageLimit = 256;
    NAMMonitorCapture monitor;
    std::vector<std::array<RealtimeProcessingTrace, 4>> stageBanks;
    std::array<size_t, stageLimit> stageRows {};
    size_t retainedStages = 0, droppedStages = 0;

    void writeStageReport(const juce::File& csv, juce::DynamicObject& result) const
    {
        // Control thread only, after audioDeviceStopped drained the executor.
        // Preserve the original deadline snapshot even for jobs now finished.
        juce::MemoryOutputStream stages, tail;
        stages << "frame,slot,state_at_collection,cpu,tid,job_cycles,stage,begin,end\n";
        tail << "frame,collection,capture_end,reduction_end,master_end,metering_end,engine_return,end\n";
        for (size_t i = 0; i < jobCount; ++i)
        {
            const auto& row = jobRecords[i];
            tail << row.frame << "," << row.collection << "," << row.captureEnd << "," << row.reductionEnd
                 << "," << row.masterEnd << "," << row.meteringEnd << "," << row.engineReturn << "," << row.end << "\n";
        }
        bool complete = droppedStages == 0 && droppedJobRecords == 0;
        for (size_t bank = 0; bank < retainedStages; ++bank)
        {
            const auto& row = jobRecords[stageRows[bank]];
            for (int lane = 0; lane < row.count; ++lane)
            {
                const auto slot = static_cast<size_t>(lane);
                const auto& trace = stageBanks[bank][slot];
                const auto state = row.lanes[slot].state;
                if (state == RealtimeTrackExecutor::State::cancelled) continue;
                if (trace.truncated || trace.count < 2) complete = false;
                for (size_t point = 1; point < trace.count; ++point)
                {
                    stages << row.frame << "," << lane << "," << static_cast<int>(state) << "," << trace.startCpu
                           << "," << static_cast<juce::int64>(trace.threadId) << "," << static_cast<juce::int64>(trace.jobCycles)
                           << "," << trace.points[point].stage << "," << trace.points[point - 1].ticks
                           << "," << trace.points[point].ticks << "\n";
                }
            }
        }
        const auto write = [&csv] (const char* suffix, const juce::MemoryOutputStream& stream)
        {
            const auto file = csv.getSiblingFile(csv.getFileNameWithoutExtension() + suffix);
            return !file.exists() && file.replaceWithData(stream.getData(), stream.getDataSize());
        };
        const bool saved = write("-stages.csv", stages) && write("-tail.csv", tail);
        result.setProperty("stageTraceWritten", saved);
        result.setProperty("stageTraceComplete", complete && saved);
        result.setProperty("stageTraceBatches", static_cast<int>(retainedStages));
        result.setProperty("stageTraceDropped", static_cast<juce::int64>(droppedStages));
        result.setProperty("stageTraceScope", "First callback and failed published batches, first four lanes after drain. "
                           "Thread cycles cover the whole job and repeat on each interval. A late finish does not erase a miss.");
    }
   #endif
    size_t jobCount = 0, droppedJobRecords = 0;
    int jobTraceStride = 17;
    std::array<juce::int64, 1025> durationHistogram {}, arrivalHistogram {};
    void invalidateCapture() noexcept
    {
        invalid.store(true, std::memory_order_relaxed);
        finished.store(true, std::memory_order_release);
    }
    std::atomic<bool> enabled {false}, stoppedEarly {false}, driverError {false};
    size_t count = 0, missedCount = 0;
    size_t failureRows = 0, droppedFailures = 0, warmupFailures = 0, overlappingFailures = 0;
    juce::uint64 lastFailure = 0;
    juce::int64 frames = 0, previousArrival = 0, nonFinite = 0, clipped = 0, silentBlocks = 0;
    juce::int64 warmupFrames = 0, targetFrames = 0, measuredBlocks = 0, measuredFrames = 0, deadlineMisses = 0, lateArrivals = 0;
    juce::int64 totalTicks = 0, maximumTicks = 0, maximumArrival = 0, arrivalCount = 0, traceStride = 1;
    double budgetTicks = 1.0;
    int requestedBlock = 0, starts = 0;
    float peak = 0.0f;
};

inline juce::var verifyRecordings(AudioEngine& engine, const Callback& callback, const juce::StringArray& tracks,
                                 const juce::File& directory, const Options& options)
{
    const auto clips = engine.getLastCompletedClips();
    const auto failures = engine.takeRecordingWriteFailures();
    bool valid = clips.size() == static_cast<size_t>(tracks.size()) && failures.isArray() && failures.getArray()->isEmpty();
    juce::StringArray seen;
    juce::Array<juce::var> files;
    juce::WavAudioFormat format;
    juce::AudioBuffer<float> audio(options.bandSession ? 2 : 1, 65536);
    for (const auto& clip : clips)
    {
        const int track = tracks.indexOf(clip.trackId);
        // Compare against the intended input, never the route reported by
        // the processor. A reversed drum pair or duplicated side must fail.
        const int channel = options.bandSession && track == 3 ? 4 : track;
        const int width = options.bandSession && track == 2 ? 2 : 1;
        bool sane = track >= 0 && !seen.contains(clip.trackId) && clip.file.isAChildOf(directory) && clip.file.existsAsFile();
        seen.add(clip.trackId);
        std::unique_ptr<juce::AudioFormatReader> reader(sane ? format.createReaderFor(clip.file.createInputStream().release(), true) : nullptr);
        sane = sane && reader != nullptr && reader->sampleRate == options.sampleRate && static_cast<int>(reader->numChannels) == width
            && reader->lengthInSamples == callback.processedFrames() && reader->lengthInSamples > 0;
        std::array<float, 2> peaks {}, differences {};
        if (sane)
            for (juce::int64 offset = 0; offset < reader->lengthInSamples; offset += audio.getNumSamples())
            {
                const int count = static_cast<int>(std::min<juce::int64>(audio.getNumSamples(), reader->lengthInSamples - offset));
                if (!reader->read(&audio, 0, count, offset, true, width == 2)) { sane = false; break; }
                for (int side = 0; side < width; ++side)
                {
                    const auto index = static_cast<size_t>(side);
                    const auto* samples = audio.getReadPointer(side);
                    for (int sample = 0; sample < count; ++sample)
                    {
                        const float value = samples[sample];
                        if (!std::isfinite(value)) { sane = false; continue; }
                        peaks[index] = juce::jmax(peaks[index], std::abs(value));
                        differences[index] = juce::jmax(differences[index],
                            std::abs(value - callback.inputAt(channel + side, offset + sample)));
                    }
                }
            }
        const double tolerance = reader != nullptr && !reader->usesFloatingPointData
            ? 2.0 * std::ldexp(1.0, 1 - static_cast<int>(reader->bitsPerSample)) : 0.000002;
        const auto peak = juce::jmax(peaks[0], peaks[1]);
        const auto maximumDifference = juce::jmax(differences[0], differences[1]);
        sane = sane && peaks[0] > 0.000001f && (width == 1 || peaks[1] > 0.000001f) && maximumDifference <= tolerance;
        auto* row = new juce::DynamicObject(); row->setProperty("trackId", clip.trackId); row->setProperty("path", clip.file.getFullPathName());
        if (options.bandSession)
        {
            row->setProperty("firstInputOneBased", channel + 1);
            row->setProperty("fileChannels", reader != nullptr ? static_cast<int>(reader->numChannels) : 0);
            row->setProperty("sampleRate", reader != nullptr ? reader->sampleRate : 0.0);
            row->setProperty("leftOrMonoDifference", differences[0]);
            if (width == 2) row->setProperty("rightDifference", differences[1]);
        }
        row->setProperty("status", sane ? "pass" : "fail"); row->setProperty("frames", reader != nullptr ? reader->lengthInSamples : 0);
        row->setProperty("expectedFrames", callback.processedFrames()); row->setProperty("peak", peak); row->setProperty("maximumRawInputDifference", maximumDifference);
        row->setProperty("bitsPerSample", reader != nullptr ? static_cast<int>(reader->bitsPerSample) : 0);
        row->setProperty("rawInputTolerance", tolerance);
        files.add(row); valid = valid && sane;
    }
    auto* result = new juce::DynamicObject(); result->setProperty("status", valid ? "pass" : "fail");
    result->setProperty("files", files); result->setProperty("writeFailures", failures);
    result->setProperty("scope", "Production raw recording tap and disk writer. Every channel and frame is checked against its own synthetic input, including channel order, layout and rate. Tolerance is two PCM LSBs, or 2e-6 for floating-point recordings.");
    return juce::var(result);
}

// Prepare the playback source and all named bindings before opening ASIO.
// Reuse the same two-second PCM source even on extended runs.
inline bool addBackingTracks(AudioEngine& engine, const juce::File& directory, const Options& options)
{
    const auto file = directory.getChildFile("synthetic-backing.wav");
    std::unique_ptr<juce::OutputStream> stream = file.createOutputStream();
    if (!stream) return false;
    const auto rate = options.sampleRate;
    auto writer = juce::WavAudioFormat().createWriterFor(stream, juce::AudioFormatWriterOptions()
        .withSampleRate(rate).withNumChannels(1).withBitsPerSample(24));
    if (!writer) return false;
    juce::AudioBuffer<float> pcm(1, static_cast<int>(2 * rate));
    for (int i = 0; i < pcm.getNumSamples(); ++i)
        pcm.setSample(0, i, 0.01f * static_cast<float>(std::sin(juce::MathConstants<double>::twoPi * 137.0 * i / rate)));
    if (!writer->writeFromAudioSampleBuffer(pcm, 0, pcm.getNumSamples()) || !writer->flush()) return false;
    writer.reset();
    for (int track = 0; track < 4; ++track)
    {
        const auto id = "backing-" + juce::String(track);
        if (engine.addTrack(id, "audio") != id) return false;
        for (int start = 0; start < options.warmupSeconds + options.measurementSeconds + 1; start += 2)
            if (!engine.addPlaybackClip(id, file.getFullPathName(), start, 2.0, 0, -12, 0, 0,
                                       id + "-" + juce::String(start))) return false;
    }
    return true;
}

#if JUCE_MAC
// JUCE opens a private aggregate. Read the named output itself on the
// control thread so an aggregate's cached settings cannot certify a run.
inline AudioDeviceID findCoreAudioOutput(const juce::String& name)
{
    const AudioObjectPropertyAddress devices { kAudioHardwarePropertyDevices,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    const AudioObjectPropertyAddress streams { kAudioDevicePropertyStreams,
        kAudioObjectPropertyScopeOutput, kAudioObjectPropertyElementMain };
    const AudioObjectPropertyAddress label { kAudioObjectPropertyName,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    UInt32 bytes = 0;
    if (name.isEmpty() || AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &devices, 0, nullptr, &bytes)
        || bytes == 0 || bytes % sizeof(AudioDeviceID) != 0) return kAudioObjectUnknown;
    std::vector<AudioDeviceID> ids(bytes / sizeof(AudioDeviceID));
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &devices, 0, nullptr, &bytes, ids.data()))
        return kAudioObjectUnknown;
    ids.resize(bytes / sizeof(AudioDeviceID));
    AudioDeviceID match = kAudioObjectUnknown;
    for (const auto id : ids)
    {
        UInt32 size = 0;
        if (AudioObjectGetPropertyDataSize(id, &streams, 0, nullptr, &size) || size == 0) continue;
        CFStringRef text = nullptr;
        size = sizeof(text);
        if (AudioObjectGetPropertyData(id, &label, 0, nullptr, &size, &text) || text == nullptr) continue;
        const bool matches = juce::String::fromCFString(text) == name;
        CFRelease(text);
        if (!matches) continue;
        if (match != kAudioObjectUnknown) return kAudioObjectUnknown;
        match = id;
    }
    return match;
}

inline bool readCoreAudioSettings(AudioDeviceID id, juce::DynamicObject& result)
{
    const AudioObjectPropertyAddress frequency { kAudioDevicePropertyNominalSampleRate,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    const AudioObjectPropertyAddress frames { kAudioDevicePropertyBufferFrameSize,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    Float64 rate = 0;
    UInt32 buffer = 0, rateSize = sizeof(rate), bufferSize = sizeof(buffer);
    if (id == kAudioObjectUnknown
        || AudioObjectGetPropertyData(id, &frequency, 0, nullptr, &rateSize, &rate)
        || AudioObjectGetPropertyData(id, &frames, 0, nullptr, &bufferSize, &buffer)
        || !std::isfinite(rate) || rate <= 0 || buffer == 0 || buffer > scratchCapacity) return false;
    result.setProperty("currentRate", rate);
    result.setProperty("currentBuffer", static_cast<int>(buffer));
    return true;
}

inline bool requestCoreAudioBuffer(AudioDeviceID id, int block)
{
    const AudioObjectPropertyAddress frames { kAudioDevicePropertyBufferFrameSize,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    const auto size = static_cast<UInt32>(block);
    return AudioObjectSetPropertyData(id, &frames, 0, nullptr, sizeof(size), &size) == noErr;
}

inline bool readCoreAudioOutput(AudioDeviceID id, const juce::String& name, juce::DynamicObject& result)
{
    if (!readCoreAudioSettings(id, result)) return false;
    std::unique_ptr<juce::AudioIODeviceType> type(juce::AudioIODeviceType::createAudioIODeviceType_CoreAudio());
    if (!type || name.isEmpty()) return false;
    type->scanForDevices();
    if (!type->getDeviceNames(false).contains(name)) return false;
    std::unique_ptr<juce::AudioIODevice> device(type->createDevice(name, {}));
    if (!device) return false;
    const auto rate = static_cast<double>(result.getProperty("currentRate"));
    const auto buffer = static_cast<int>(result.getProperty("currentBuffer"));
    const auto sizes = device->getAvailableBufferSizes();
    const auto rates = device->getAvailableSampleRates();
    juce::Array<juce::var> buffers, sampleRates;
    for (const auto size : sizes) buffers.add(size);
    for (const auto hz : rates) sampleRates.add(hz);
    result.setProperty("bufferSizes", buffers);
    result.setProperty("sampleRates", sampleRates);
    result.setProperty("outputs", device->getOutputChannelNames().size());
    // An arbitrary non-power-of-two period may be valid for CoreAudio but
    // impossible to restore via this JUCE driver. Leave it untouched.
    return rates.contains(rate) && sizes.contains(buffer);
}
#endif

inline int run(const juce::String& nameFragment, const juce::File& guitar, const juce::File& bass,
               const juce::File& directory, const Options& options = {})
{
    if (!validOptions(options) || nameFragment.isEmpty() || !guitar.existsAsFile() || !bass.existsAsFile() || directory.exists() || !directory.createDirectory()) return 2;
    juce::Array<juce::var> checks, cases, presets;
    bool passed = true;
    const auto check = [&](const juce::String& id, bool success, const juce::var& detail)
    {
        auto* value = new juce::DynamicObject(); value->setProperty("id", id);
        value->setProperty("status", success ? "pass" : "fail"); value->setProperty("detail", detail);
        checks.add(value); passed = passed && success;
    };
    const auto settings = AppPaths::applicationData().getChildFile("audio_device_settings.xml");
    const bool settingsExisted = settings.exists(); juce::MemoryBlock settingsBefore;
    const bool settingsReadable = !settingsExisted || settings.loadFileAsData(settingsBefore);
    check("settings_snapshot", settingsReadable, settings.getFullPathName());
    auto engine = std::make_unique<AudioEngine>(AudioEngine::DeviceStartup::offline);
    const bool workersConfigured = engine->setRealtimeTrackWorkerCount(options.workerCount);
    const bool spinConfigured = engine->setRealtimeTrackWorkerSpinMicroseconds(options.workerSpinMicroseconds);
    const bool graceConfigured = engine->setProbeTrackRecoveryGraceMicroseconds(options.recoveryGraceMicroseconds);
    check("worker_recovery_grace", graceConfigured, options.recoveryGraceMicroseconds);
    check("worker_configuration", workersConfigured, engine->getRealtimeTrackExecutionDiagnostics());
    check("worker_spin_configuration", spinConfigured, options.workerSpinMicroseconds);
    auto& manager = engine->getDeviceManager();
    manager.removeAudioCallback(engine.get()); // Defensive: the offline constructor currently registers no callback.
    const int physicalInputs = options.bandSession ? options.inputCount() : 2;
   #if JUCE_MAC
    const bool outputOnly = true;
    const juce::String system = "CoreAudio";
   #else
    const bool outputOnly = options.linuxOutputType.isNotEmpty();
    const juce::String system = outputOnly ? options.linuxOutputType : juce::String("ASIO");
   #endif
    const bool restoreDevice = !outputOnly || system == "CoreAudio";
   #if JUCE_LINUX
    if (system == "ASIO") LinuxASIO::registerIfAvailable(manager);
   #endif
    juce::StringArray matches;
    for (auto* type : manager.getAvailableDeviceTypes())
        if (type->getTypeName() == system)
        {
            type->scanForDevices();
            for (const auto& name : type->getDeviceNames(false))
                if (name.containsIgnoreCase(nameFragment) && (outputOnly || type->getDeviceNames(true).contains(name)))
                    matches.addIfNotAlreadyThere(name);
        }
    const juce::String selected = matches.size() == 1 ? matches[0] : juce::String();
    check(outputOnly ? "unique_output_device" : "unique_asio_device", selected.isNotEmpty(), matches.joinIntoString(", "));
    double originalRate = 0;
    int originalBuffer = 0;
    bool restorable = outputOnly, supported = selected.isNotEmpty();
   #if JUCE_MAC
    juce::DynamicObject::Ptr before = new juce::DynamicObject();
    const auto outputID = findCoreAudioOutput(selected);
    bool deviceBufferRequested = false;
    restorable = readCoreAudioOutput(outputID, selected, *before);
    originalRate = static_cast<double>(before->getProperty("currentRate"));
    originalBuffer = static_cast<int>(before->getProperty("currentBuffer"));
    check("coreaudio_output_restorable", restorable, juce::var(before.get()));
    const auto buffers = before->getProperty("bufferSizes"), rates = before->getProperty("sampleRates");
    supported = restorable && static_cast<int>(before->getProperty("outputs")) >= 2
        && rates.getArray()->contains(juce::var(options.sampleRate));
    for (int size : options.buffers) supported = supported && buffers.getArray()->contains(juce::var(size));
    check("requested_configuration_supported", supported, buffers);
   #else
    if (!outputOnly)
    {
        juce::DynamicObject::Ptr before = new juce::DynamicObject(), channels = new juce::DynamicObject();
        const bool queried = selected.isNotEmpty() && ASIOCapabilities::query(selected, *before, *channels);
        originalRate = static_cast<double>(before->getProperty("reportedCurrentSampleRate"));
        originalBuffer = static_cast<int>(before->getProperty("reportedPreferredBufferSize"));
        restorable = queried && static_cast<bool>(before->getProperty("currentSampleRateReadbackValid"))
            && std::isfinite(originalRate) && originalRate > 0.0 && originalBuffer > 0;
        check("inactive_driver_restorable", restorable, juce::var(before.get()));
        const auto buffers = before->getProperty("bufferSizes"), rates = before->getProperty("sampleRates");
        supported = buffers.isArray() && rates.isArray() && static_cast<int>(channels->getProperty("numInputChannels")) >= physicalInputs
            && static_cast<int>(channels->getProperty("numOutputChannels")) >= 2;
        for (int size : options.buffers) supported = supported && buffers.getArray()->contains(juce::var(size));
        supported = supported && rates.getArray()->contains(juce::var(options.sampleRate));
        check("requested_configuration_supported", supported, juce::var(channels.get()));
    }
   #endif
    check("default_oversampling_is_four", engine->getNAMRackOversamplingFactor() == 4, "No settings-writing oversampling or device setter is called.");
    std::vector<juce::MemoryBlock> states(static_cast<size_t>(options.rackCount()));
    juce::StringArray tracks;
    for (int index = 0; index < options.rackCount(); ++index) tracks.add("nam-probe-" + juce::String(index + 1) + (index % 2 == 0 ? "-guitar" : "-bass"));
    const std::array<juce::File, 2> files { guitar, bass };
    for (size_t index = 0; index < states.size(); ++index)
    {
        bool migrated = false;
        const auto& presetFile = files[index % files.size()];
        bool valid = presetFile.loadFileAsData(states[index]) && OpenStudioNAMRack::migratePresetStateToCurrent(states[index], migrated);
        auto tree = juce::ValueTree::readFromData(states[index].getData(), states[index].getSize());
        valid = valid && tree.hasType("OpenStudioNAMRack");
        if (!options.bandSession && index % 2 == 0 && valid) tree.setProperty("chaosEnabled", 1.0f, nullptr);
        // Compare the same signal before the rack output knee. Lowering
        // the track fader alone is downstream of that protection.
        if (index % 2 == 0 && valid && options.guitarHeadroom)
        {
            const float gainDb = static_cast<float>(tree.getProperty("outputTrimDb", 0.0f));
            valid = std::isfinite(gainDb) && gainDb >= -21.0f && gainDb <= 24.0f;
            if (valid) tree.setProperty("outputTrimDb", gainDb - 3.0f, nullptr);
        }
        if (valid && options.disablePad) tree.setProperty("reverbPad", 0.0f, nullptr);
        if (valid && options.disableReverb) tree.setProperty("reverbEnabled", 0.0f, nullptr);
        if (valid && options.loadPad)
        {
            tree.setProperty("reverbEnabled", 1.0f, nullptr);
            tree.setProperty("reverbPad", 1.0f, nullptr);
            valid = static_cast<double>(tree.getProperty("reverbMix", 0.0)) > 0.0;
        }
        auto* resource = new juce::DynamicObject(); resource->setProperty("path", presetFile.getFullPathName());
        resource->setProperty("sha256", juce::SHA256(presetFile).toHexString()); resource->setProperty("migratedInMemory", migrated);
        resource->setProperty("instrumentProfile", tree.getProperty("instrumentProfile"));
        resource->setProperty("syntheticInputChannel", static_cast<int>(index));
        resource->setProperty("syntheticFundamentalHz", (index % 2 == 0 ? 82.5 : 31.0) + 1.5 * static_cast<double>(index / 2));
        valid = valid && tree.getProperty("ampModelPath").toString().isNotEmpty() && static_cast<float>(tree.getProperty("ampEnabled", 1.0f)) >= 0.5f;
        for (const auto* key : {"ampModelPath", "pedalModelPath", "cabIRPath"})
        {
            const auto path = tree.getProperty(key).toString();
            if (path.isEmpty()) continue;
            const juce::File file(path); valid = valid && file.existsAsFile();
            resource->setProperty(key, path); resource->setProperty(juce::String(key) + "Sha256", file.existsAsFile() ? juce::SHA256(file).toHexString() : juce::String());
        }
        const auto xml = tree.createXml(); resource->setProperty("requestedState", xml != nullptr ? xml->toString() : juce::String());
        states[index].reset(); { juce::MemoryOutputStream stream(states[index], false); tree.writeToStream(stream); }
        const auto id = tracks[static_cast<int>(index)];
        valid = valid && engine->addTrack(id, "audio") == id && engine->addTrackBuiltInFX(id, "OpenStudio NAM Rack", false);
        engine->setTrackInputChannels(id, static_cast<int>(index), 1); engine->setTrackRecordArm(id, true); engine->setTrackInputMonitoring(id, true);
        if (options.mixHeadroom) engine->setTrackVolume(id, -12.0f);
        presets.add(resource); check("preset_" + juce::String(static_cast<int>(index)), valid, juce::var(resource));
    }
    if (options.bandSession)
    {
        const auto addDryInput = [&](const juce::String& id, int first, int channels)
        {
            tracks.add(id);
            const bool added = engine->addTrack(id, "audio") == id;
            if (added)
            {
                engine->setTrackInputChannels(id, first, channels);
                engine->setTrackRecordArm(id, true);
                engine->setTrackInputMonitoring(id, false);
                if (options.mixHeadroom) engine->setTrackVolume(id, -12.0f);
            }
            check("dry_track_" + id, added, "Armed with automatic input monitoring and no effects.");
        };
        addDryInput("nam-probe-3-drums", 2, 2);
        addDryInput("nam-probe-4-vocal", 4, 1);
    }
    if (options.sessionLoad && passed)
        check("backing_tracks", addBackingTracks(*engine, directory, options),
            "Four unarmed playback tracks sharing synthetic audio. The raw recording tap remains isolated.");
    bool restored = false, restoreAttempted = false, touched = false;
    if (passed && settingsReadable && restorable && supported)
    {
        Callback callback(*engine, options);
        const auto apply = [&](double sampleRate, int block, int inputs)
        {
            juce::AudioDeviceManager::AudioDeviceSetup setup;
            if (!outputOnly) setup.inputDeviceName = selected;
            setup.outputDeviceName = selected; setup.sampleRate = sampleRate; setup.bufferSize = block;
            return AudioDeviceConfiguration::apply(manager, system, setup, false, !outputOnly, [=](auto& value)
            {
                if (!outputOnly) value.inputChannels.setRange(0, inputs, true);
                value.outputChannels.setRange(0, 2, true);
                value.useDefaultInputChannels = value.useDefaultOutputChannels = false;
            });
        };
        const auto restore = [&]
        {
            restoreAttempted = true;
            manager.removeAudioCallback(&callback);
            if (engine->isTransportRecording()) engine->finalizeInterruptedRecording();
            engine->setTransportPlaying(false); manager.closeAudioDevice();
            if (!restoreDevice) return;
            const auto error = apply(originalRate, originalBuffer, 2);
           #if JUCE_MAC
            if (deviceBufferRequested)
                check("coreaudio_buffer_restore_request", requestCoreAudioBuffer(outputID, originalBuffer), originalBuffer);
           #endif
            auto* device = manager.getCurrentAudioDevice();
            restored = error.isEmpty() && device != nullptr && std::abs(device->getCurrentSampleRate() - originalRate) <= 1.0
                && device->getCurrentBufferSizeSamples() == originalBuffer;
            check("restore_driver_configuration", restored, error);
            manager.closeAudioDevice();
        };
        const juce::ScopeGuard cleanup {[&] { if (touched && !restoreAttempted) restore(); manager.removeAudioCallback(&callback); manager.closeAudioDevice(); }};
        try
        {
            for (int block : options.buffers)
            {
                bool ready = true;
                juce::Array<juce::var> stateReadbacks;
                for (size_t index = 0; index < states.size(); ++index)
                {
                    const auto id = tracks[static_cast<int>(index)];
                    ready = engine->setPluginState(id, 0, false, states[index].toBase64Encoding()) && ready;
                    ready = engine->setProbeNAMRackOversamplingFactor(id, options.oversamplingFactor) && ready;
                    juce::MemoryBlock readback; ready = readback.fromBase64Encoding(engine->getPluginState(id, 0, false)) && ready;
                    const auto actual = juce::ValueTree::readFromData(readback.getData(), readback.getSize());
                    const auto requested = juce::ValueTree::readFromData(states[index].getData(), states[index].getSize());
                    for (const auto* key : {"ampModelPath", "pedalModelPath", "cabIRPath"})
                        if (requested.hasProperty(key)) ready = ready && actual.hasProperty(key)
                            && actual.getProperty(key).toString() == requested.getProperty(key).toString();
                    for (const auto* key : {"instrumentProfile", "ampEnabled", "cabEnabled", "outputTrimDb",
                        "cabRoomEnabled", "cabDoublerEnabled", "precisionDriveEnabled", "chaosEnabled", "fuzzEnabled", "octaverEnabled",
                        "compressorEnabled", "preEqEnabled", "eqEnabled", "modulatorEnabled", "delayEnabled", "reverbEnabled", "reverbPad"})
                        if (requested.hasProperty(key))
                        {
                            const double expected = static_cast<double>(requested.getProperty(key));
                            const double accepted = static_cast<double>(actual.getProperty(key));
                            ready = ready && actual.hasProperty(key) && std::isfinite(expected)
                                && std::isfinite(accepted) && accepted == expected;
                        }
                    ready = ready && static_cast<float>(actual.getProperty("ampEnabled", 0.0f)) >= 0.5f;
                    const auto xml = actual.createXml(); stateReadbacks.add(xml != nullptr ? xml->toString() : juce::String());
                }
                check("state_restore_" + juce::String(block), ready, stateReadbacks);
                if (options.bypassFX)
                    for (int index = 0; index < options.rackCount(); ++index)
                    {
                        const auto& id = tracks[index];
                        engine->bypassTrackFX(id, 0, true);
                        const auto fx = engine->getTrackFX(id);
                        ready = ready && fx.isArray() && fx.size() == 1 && static_cast<bool>(fx[0].getProperty("bypassed", false));
                    }
                check("fx_workload_" + juce::String(block), ready, options.bypassFX ? "Host-bypassed NAM control; not a loaded-NAM capacity result." : "Loaded NAM workload unchanged.");
                const auto recordingDirectory = directory.getChildFile("recordings-buffer-" + juce::String(block));
                if (options.recording)
                {
                    const bool isolated = !recordingDirectory.exists() && recordingDirectory.createDirectory()
                        && engine->setProbeRecordingDirectory(recordingDirectory);
                    check("recording_directory_" + juce::String(block), isolated, recordingDirectory.getFullPathName());
                    ready = ready && isolated;
                }
                // The editor workload is opt-in. Open real detached WebViews
                // against this isolated engine before the first device block.
                std::array<std::unique_ptr<MixerWindowManager>, 2> editors;
                const auto editorsReady = [&] {
                    return std::all_of(editors.begin(), editors.end(), [](const auto& window) {
                        return window && window->isOpen() && window->isFrontendReady();
                    });
                };
                if (ready && options.createEditor)
                {
                    for (int i = 0; i < 2; ++i)
                    {
                        auto& editor = editors[static_cast<size_t>(i)];
                        editor = options.createEditor(*engine, tracks[i]);
                        ready = editor && editor->open({ 30 + 140 * i, 30 + 80 * i, 1220, 770 }) && ready;
                    }
                    const auto timeout = juce::Time::getMillisecondCounterHiRes() + 30000.0;
                    while (ready && !editorsReady() && juce::Time::getMillisecondCounterHiRes() < timeout)
                        juce::MessageManager::getInstance()->runDispatchLoopUntil(10);
                    ready = ready && editorsReady();
                    check("editor_boot", ready, "Guitar and bass NAM Rack editors open and boot-ready.");
                }
                if (!ready) break;
                const auto beforeCapture = options.bandSession ? engine->getAudioDebugSnapshot() : juce::var();
                callback.begin(block); manager.addAudioCallback(&callback); touched = true;
                const auto error = apply(options.sampleRate, block, physicalInputs);
                auto* device = manager.getCurrentAudioDevice();
                bool accepted = error.isEmpty() && device != nullptr && device->getCurrentSampleRate() == options.sampleRate && device->getCurrentBufferSizeSamples() == block;
                if (options.bandSession && accepted)
                {
                    const auto active = device->getActiveInputChannels();
                    accepted = device->getTypeName() == system && active.countNumberOfSetBits() == physicalInputs
                        && active.getHighestBit() == physicalInputs - 1 && device->getActiveOutputChannels() == juce::BigInteger(3);
                    check("band_channel_layout_" + juce::String(block), accepted,
                        "ASIO inputs 1-5 and outputs 1-2 must all be active.");
                }
                if (outputOnly && accepted)
                    accepted = device->getTypeName() == system && device->getActiveInputChannels().isZero()
                        && device->getActiveOutputChannels().countNumberOfSetBits() == 2;
               #if JUCE_MAC
                // The aggregate's callback size can change independently of
                // the hardware property. Only request both by explicit opt-in.
                if (accepted && options.requestDeviceBuffer)
                {
                    deviceBufferRequested = true;
                    accepted = requestCoreAudioBuffer(outputID, block);
                    check("coreaudio_buffer_request_" + juce::String(block), accepted, block);
                    juce::MessageManager::getInstance()->runDispatchLoopUntil(100);
                }
               #endif
                bool recordingStarted = !options.recording;
                if (accepted && options.recording)
                {
                    engine->setTransportPosition(0.0); engine->setTransportRecording(true); engine->setTransportPlaying(true);
                    recordingStarted = engine->isTransportRecording() && engine->isTransportPlaying();
                    check("recording_started_" + juce::String(block), recordingStarted, "Production armed-track recording with synthetic inputs; physical inputs are discarded.");
                }
                const auto workerBaseline = engine->getRealtimeTrackExecutionDiagnostics();
                if (accepted && recordingStarted) callback.start();
                const auto deadline = juce::Time::getMillisecondCounterHiRes() + (options.warmupSeconds + options.measurementSeconds + 15.0) * 1000.0;
                int meterPolls = 0;
                int controlWrites = 0;
                bool editorLoadValid = true;
                while (accepted && recordingStarted && !callback.finished.load(std::memory_order_acquire) && juce::Time::getMillisecondCounterHiRes() < deadline)
                {
                    juce::MessageManager::getInstance()->runDispatchLoopUntil(options.sessionLoad ? 33 : 100);
                    if (options.sessionLoad)
                    {
                        (void) engine->getMeterLevels();
                        for (int index = 0; index < options.rackCount(); ++index)
                            (void) engine->getBuiltInPluginMeters(tracks[index], "track", 0);
                        ++meterPolls;
                        if (options.createEditor)
                        {
                            editorLoadValid = editorsReady() && editorLoadValid;
                            // The same message-thread publication path as a
                            // knob drag, with no changes to preset files.
                            if (meterPolls % 3 == 0)
                            {
                                const float tone = 0.5f + 0.18f * std::sin(0.04f * static_cast<float>(meterPolls));
                                for (int index = 0; index < options.rackCount(); ++index)
                                {
                                    if (engine->setBuiltInPluginParam(tracks[index], "track", 0,
                                            index % 2 == 0 ? "chaosTone" : "reverbTone", tone))
                                        ++controlWrites;
                                    else editorLoadValid = false;
                                }
                            }
                        }
                    }
                }
                // finished publishes the last engine return; subsequent proxy
                // calls only clear output. Capture live worker/MMCSS counts
                // before audioDeviceStopped retires the worker threads.
               #if JUCE_MAC
                juce::DynamicObject::Ptr hardware = new juce::DynamicObject();
                const bool exact = readCoreAudioSettings(outputID, *hardware)
                    && static_cast<double>(hardware->getProperty("currentRate")) == options.sampleRate
                    && static_cast<int>(hardware->getProperty("currentBuffer")) == block;
                check("coreaudio_hardware_" + juce::String(block), exact, juce::var(hardware.get()));
                accepted = accepted && exact;
               #endif
                const auto workerState = engine->getRealtimeTrackExecutionDiagnostics();
                manager.removeAudioCallback(&callback);
                // Preserve rolling-window telemetry before CSV formatting or
                // other report work can age the stopped callback samples out.
                const auto engineState = engine->getAudioDebugSnapshot();
                bool witnesses = true; juce::Array<juce::var> diagnostics;
                for (int index = 0; index < options.rackCount(); ++index)
                {
                    const auto& id = tracks[index];
                    const auto state = engine->getNAMRackDiagnostics(id, "track", 0); diagnostics.add(state);
                    if (!options.bypassFX)
                        witnesses = witnesses && static_cast<int>(state.getProperty("lastAmpDspFrames", 0)) > 0
                        && static_cast<int>(state.getProperty("embeddedDriveRequestedOversamplingFactor", 0)) == options.oversamplingFactor
                        && static_cast<int>(state.getProperty("embeddedDriveActiveOversamplingFactor", 0)) == options.oversamplingFactor
                        && static_cast<int>(state.getProperty("routedInputChannelCount", 0)) == 1
                        && static_cast<double>(state.getProperty("lastRawInputPeakDb", -120.0)) > -80.0
                        && static_cast<double>(state.getProperty("maximumOutputPeakLinear", 0.0)) > 0.000001
                        && !static_cast<bool>(state.getProperty("ampModelFaulted", true)) && !static_cast<bool>(state.getProperty("realtimeDSPBlocked", true));
                    for (const auto* key : {"modelProcessFailCount", "audioThreadResizeAvoidedCount", "oversizeBypassCount", "modelSnapshotLockMissCount", "realtimeSafetyBypassCount", "rackOutputEmergencyMuteTripCount", "inputNonFiniteSampleCount"})
                        witnesses = witnesses && static_cast<juce::int64>(state.getProperty(key, -1)) == 0;
                }
                device = manager.getCurrentAudioDevice();
                const double observedRate = device != nullptr ? device->getCurrentSampleRate() : 0.0;
                const int observedBlock = device != nullptr ? device->getCurrentBufferSizeSamples() : 0;
                accepted = accepted && observedRate == options.sampleRate && observedBlock == block;
                const int xruns = device != nullptr ? device->getXRunCount() : -1;
                juce::DynamicObject::Ptr bandDevice;
                if (options.bandSession && device != nullptr)
                {
                    bandDevice = new juce::DynamicObject();
                    juce::Array<juce::var> names;
                    for (const auto& name : device->getInputChannelNames()) names.add(name);
                    bandDevice->setProperty("inputNames", names);
                    bandDevice->setProperty("activeInputMask", device->getActiveInputChannels().toString(2));
                    bandDevice->setProperty("activeOutputMask", device->getActiveOutputChannels().toString(2));
                    bandDevice->setProperty("inputLatencySamples", device->getInputLatencyInSamples());
                    bandDevice->setProperty("outputLatencySamples", device->getOutputLatencyInSamples());
                }
                juce::var recordingResult;
                if (options.recording)
                {
                    if (!engine->finalizeInterruptedRecording()) { engine->setTransportRecording(false); engine->setTransportPlaying(false); }
                    auto drained = std::make_shared<bool>(false);
                    engine->whenRecordingFinalized([drained] { *drained = true; });
                    const auto drainDeadline = juce::Time::getMillisecondCounterHiRes() + 30000.0;
                    while (!*drained && juce::Time::getMillisecondCounterHiRes() < drainDeadline)
                        juce::MessageManager::getInstance()->runDispatchLoopUntil(2);
                    accepted = accepted && *drained;
                    recordingResult = verifyRecordings(*engine, callback, tracks, recordingDirectory, options);
                    if (options.bandSession)
                    {
                        auto* recording = recordingResult.getDynamicObject();
                        for (const auto* key : { "recordingWriteLockMissCount", "recordingWriterBufferOverflowCount" })
                        {
                            const auto initial = static_cast<juce::int64>(beforeCapture.getProperty(key, -1));
                            const auto final = static_cast<juce::int64>(engineState.getProperty(key, -1));
                            recording->setProperty(key, final - initial);
                            if (initial < 0 || final != initial) recording->setProperty("status", "fail");
                        }
                    }
                    recordingStarted = recordingStarted && recordingResult.getProperty("status", {}).toString() == "pass";
                }
                auto row = callback.report(directory.getChildFile("buffer-" + juce::String(block) + ".csv"));
                row.getDynamicObject()->setProperty("finalSampleRate", observedRate);
                row.getDynamicObject()->setProperty("finalBufferSamples", observedBlock);
                row.getDynamicObject()->setProperty("meterPolls", meterPolls);
                row.getDynamicObject()->setProperty("editorControlWrites", controlWrites);
                if (options.createEditor)
                {
                    editorLoadValid = editorLoadValid && controlWrites >= options.rackCount() && editorsReady();
                    check("editor_load", editorLoadValid, controlWrites);
                }
                auto* detail = row.getDynamicObject(); detail->setProperty("openError", error); detail->setProperty("settingsAccepted", accepted);
                if (bandDevice != nullptr) detail->setProperty("bandDevice", juce::var(bandDevice.get()));
                detail->setProperty("callbackDurationCapacityStatus", row.getProperty("engineCapacityStatus", "not_asserted"));
                detail->setProperty("driverXRuns", xruns);
                detail->setProperty("deviceCapacityStatus", !accepted || xruns < 0 ? "not_asserted" : xruns == 0 ? "pass" : "fail");
                detail->setProperty("deviceCapacityScope", "Driver-reported xruns over warmup and measurement; unsupported readback is not_asserted. Separate from engine processing duration.");
                detail->setProperty("engineDiagnostics", engineState);
                // JUCE times the entire device callback, including warmup and
                // the probe's work outside engine processing. An inner timing
                // pass cannot clear an observed host overrun.
                const auto hostXRuns = static_cast<int>(engineState.getProperty("audioHostXRunCount", -1));
                detail->setProperty("hostCapacityStatus", !accepted || hostXRuns < 0 ? "not_asserted" : hostXRuns == 0 ? "pass" : "fail");
                detail->setProperty("hostCapacityScope", "JUCE load meter for this device opening, including warmup and test overhead. An inconsistent host/driver split is not_asserted.");
                detail->setProperty("workerDiagnostics", workerState); detail->setProperty("workerBaseline", workerBaseline);
                auto* workerDelta = new juce::DynamicObject(); bool workerCountersValid = true, workerCapacity = true;
                for (const auto* key : {"deadlineMisses", "rejectedTrackJobs", "quarantinedBlocks", "cancelledJobs", "rejectedBatches",
                    "batches", "completedBatches", "completedLateBatches", "hardDeadlineMisses",
                    "callbackJobs", "workerJobs", "parallelTrackBlocks"})
                {
                    const auto initial = static_cast<juce::int64>(workerBaseline.getProperty(key, -1));
                    const auto final = static_cast<juce::int64>(workerState.getProperty(key, -1));
                    const auto delta = final - initial;
                    workerCountersValid = workerCountersValid && initial >= 0 && final >= initial;
                    workerDelta->setProperty(key, delta);
                }
                for (const auto* key : {"deadlineMisses", "rejectedTrackJobs", "quarantinedBlocks", "cancelledJobs", "rejectedBatches"})
                    workerCapacity = workerCapacity && static_cast<juce::int64>(workerDelta->getProperty(key)) == 0;
                detail->setProperty("workerCaseDeltas", juce::var(workerDelta));
                detail->setProperty("workerCapacityStatus", !workerCountersValid ? "not_asserted" : workerCapacity ? "pass" : "fail");
                detail->setProperty("workerCapacityScope", "Per-case deltas over warmup and measurement. Cancelled/rejected/quarantined work fails capacity even when the outer callback returns within its deadline.");
                detail->setProperty("recording", options.recording ? recordingResult : juce::var("not_requested"));
                detail->setProperty("rackDiagnostics", diagnostics); detail->setProperty("stateReadbacks", stateReadbacks);
                int expectedWorkers = options.workerCount < 0
                    ? RealtimeTrackExecutor::recommendedWorkerCount() : options.workerCount;
               #if JUCE_MAC
                // A stopped or failed pool also has zero helpers. Require a positive
                // device-policy witness at both ends and no parallel work in between.
                const auto oneLane = [] (const juce::var& state)
                {
                    return static_cast<bool>(state.getProperty("coreAudioSingleLaneFallback", false))
                        && static_cast<int>(state.getProperty("workers", -1)) == 0
                        && static_cast<int>(state.getProperty("coreAudioHelperLimit", -1)) == 0;
                };
                if (options.workerCount < 0 && expectedWorkers > 0 && oneLane(workerBaseline) && oneLane(workerState)
                    && workerCountersValid && static_cast<juce::int64>(workerDelta->getProperty("batches")) == 0
                    && static_cast<juce::int64>(workerDelta->getProperty("parallelTrackBlocks")) == 0
                    && static_cast<juce::int64>(workerDelta->getProperty("workerJobs")) == 0)
                {
                    expectedWorkers = 0;
                    if (workerCapacity) detail->setProperty("workerCapacityStatus", "not_asserted");
                }
               #endif
                const bool schedulingReady = outputOnly || (static_cast<bool>(engineState.getProperty("windowsAudioCallbackMMCSSActive", false))
                    && static_cast<bool>(engineState.getProperty("windowsAudioCallbackMMCSSPriorityApplied", false))
                    && static_cast<int>(workerState.getProperty("mmcssRegisteredWorkers", -1)) == expectedWorkers
                    && static_cast<int>(workerState.getProperty("mmcssPriorityWorkers", -1)) == expectedWorkers);
                const bool workersReady = static_cast<int>(workerState.getProperty("workers", -1)) == expectedWorkers;
                detail->setProperty("workerConfigurationVerified", workersReady && schedulingReady);
                const bool traceValid = static_cast<bool>(row.getProperty("traceWritten", false))
                   #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                    && (!options.traceJobs() || static_cast<bool>(row.getProperty("stageTraceWritten", false)))
                    && (!options.monitorTrace || static_cast<bool>(row.getProperty("monitorTraceWritten", false)))
                   #endif
                    && (!options.traceJobs() || (static_cast<bool>(row.getProperty("jobTraceWritten", false))
                        && static_cast<bool>(row.getProperty("dispatchTraceWritten", false))));
                const bool valid = accepted && witnesses && schedulingReady && workersReady && recordingStarted && editorLoadValid
                    && workerCountersValid && static_cast<bool>(row.getProperty("processingValid", false)) && traceValid;
                detail->setProperty("processingIntegrity", valid ? "pass" : "fail");
                if (!valid) { detail->setProperty("capacityStatus", "not_asserted"); detail->setProperty("engineCapacityStatus", "not_asserted"); }
                // An observed executor overrun remains a capacity failure even
                // when dropped work also prevents an output/execution witness.
                if (workerCountersValid && !workerCapacity) { detail->setProperty("capacityStatus", "fail"); detail->setProperty("engineCapacityStatus", "fail"); }
                if (accepted && (xruns > 0 || hostXRuns > 0)) detail->setProperty("capacityStatus", "fail");
                if (hostXRuns < 0 && detail->getProperty("capacityStatus").toString() == "pass")
                    detail->setProperty("capacityStatus", "not_asserted");
                detail->setProperty("engineCapacityScope", "Callback-duration deadlines and worker completion; cancelled/rejected/quarantined DSP is a capacity failure. Driver telemetry remains separate.");
                check(juce::String(options.bypassFX ? "bypassed_callback_" : "loaded_callback_") + juce::String(block), valid,
                    outputOnly ? "Output-only clock, synthetic input, requested workload, worker and callback checks. No MMCSS requirement."
                    : options.bypassFX ? "Driver settings, finite nonzero synthetic output, verified host bypass, MMCSS and callback safety counters. Not loaded-NAM capacity."
                    : "Driver settings, finite nonzero synthetic output, loaded NAM execution, "
                        + juce::String(options.oversamplingFactor) + "x oversampling, MMCSS and callback safety counters.");
                cases.add(row); manager.closeAudioDevice();
                if (!accepted || callback.invalid.load()) break;
            }
        }
        catch (const std::exception& error) { check("probe_exception", false, juce::String(error.what())); }
        catch (...) { check("probe_exception", false, "Unknown exception"); }
        if (touched) restore();
    }
    check("global_oversampling_preference_unchanged", engine->getNAMRackOversamplingFactor() == 4,
        "Per-rack probe requests never call the settings-writing global oversampling setter.");
    engine.reset();
    if (touched && restoreDevice)
    {
       #if JUCE_MAC
        juce::DynamicObject::Ptr after = new juce::DynamicObject();
        // The HAL rate notification can arrive after JUCE closes the stream.
        // Poll fresh readbacks on the control thread, never reapply a setting.
        const auto deadline = juce::Time::getMillisecondCounterHiRes() + 2000.0;
        bool matches = false;
        do
        {
            matches = readCoreAudioSettings(outputID, *after)
                && static_cast<double>(after->getProperty("currentRate")) == originalRate
                && static_cast<int>(after->getProperty("currentBuffer")) == originalBuffer;
            if (matches || !restored) break;
            juce::MessageManager::getInstance()->runDispatchLoopUntil(50);
        }
        while (juce::Time::getMillisecondCounterHiRes() < deadline);
        check("coreaudio_output_restored", restored && matches, juce::var(after.get()));
       #else
        juce::DynamicObject::Ptr after = new juce::DynamicObject(), afterChannels = new juce::DynamicObject();
        const bool read = ASIOCapabilities::query(selected, *after, *afterChannels);
        check("inactive_driver_restored", restored && read && static_cast<bool>(after->getProperty("currentSampleRateReadbackValid"))
            && std::abs(static_cast<double>(after->getProperty("reportedCurrentSampleRate")) - originalRate) <= 1.0
            && static_cast<int>(after->getProperty("reportedPreferredBufferSize")) == originalBuffer, juce::var(after.get()));
       #endif
    }
    juce::MemoryBlock settingsAfter;
    check("saved_settings_byte_identical", settingsReadable && settingsExisted == settings.exists()
        && (!settingsExisted || (settings.loadFileAsData(settingsAfter) && settingsBefore == settingsAfter)), settings.getFullPathName());
    check("requested_cases_completed", cases.size() == static_cast<int>(options.buffers.size()), cases.size());
    auto* result = new juce::DynamicObject(); result->setProperty("success", passed); result->setProperty("checks", checks); result->setProperty("cases", cases);
    result->setProperty("presets", presets); result->setProperty("driver", selected); result->setProperty("sampleRate", options.sampleRate); result->setProperty("oversampling", options.oversamplingFactor);
    result->setProperty("warmupSeconds", options.warmupSeconds); result->setProperty("measurementSeconds", options.measurementSeconds);
    result->setProperty("trackCount", options.trackCount); result->setProperty("requestedWorkerCount", options.workerCount); result->setProperty("recordingRequested", options.recording);
    result->setProperty("requestedWorkerSpinMicroseconds", options.workerSpinMicroseconds);
    result->setProperty("requestedRecoveryGraceMicroseconds", options.recoveryGraceMicroseconds);
    result->setProperty("workload", options.bypassFX ? "host_bypassed_nam_control" : "loaded_nam");
    result->setProperty("disablePad", options.disablePad);
    result->setProperty("allRacksPad", options.loadPad);
    result->setProperty("editorLoadRequested", static_cast<bool>(options.createEditor));
    result->setProperty("disableReverb", options.disableReverb);
    result->setProperty("threadCyclesRequested", options.threadCycles);
    result->setProperty("probeTrackFaderDb", options.mixHeadroom ? -12.0 : 0.0);
    result->setProperty("guitarOutputTrimDeltaDb", options.guitarHeadroom ? -3.0 : 0.0);
    result->setProperty("backingTracks", options.sessionLoad ? 4 : 0);
    result->setProperty("inputFixtureVersion", 2); result->setProperty("inputFixturePeriodSeconds", 2);
    juce::Array<juce::var> requestedBuffers; for (int buffer : options.buffers) requestedBuffers.add(buffer); result->setProperty("requestedBuffers", requestedBuffers);
   #if JUCE_DEBUG
    result->setProperty("buildConfiguration", "Debug");
   #else
    result->setProperty("buildConfiguration", "Release");
   #endif
    const auto executable = juce::File::getSpecialLocation(juce::File::currentExecutableFile);
    result->setProperty("executable", executable.getFullPathName()); result->setProperty("executableSha256", juce::SHA256(executable).toHexString());
    result->setProperty("inputPolicy", "Physical input pointers are never read or recorded; independent periodic guitar/bass mono fixtures feed unique synthetic channels. Physical I/O stays at two channels, and physical outputs are always silent.");
    if (options.bandSession)
    {
        result->setProperty("workload", options.bypassFX ? "band_session_bypassed" : "band_session_two_racks");
        result->setProperty("rackCount", options.rackCount());
        result->setProperty("inputPolicy", "Five ASIO inputs open, physical samples discarded. Independent synthetic signals feed guitar 1, bass 2, stereo drums 3/4 and vocal 5. Guitar and bass monitor through NAM racks. Drums and vocal monitor dry via record arm. All four tracks recorded dry, physical outputs silent.");
    }
    result->setProperty("timingScope", "Wall time of the full AudioEngine callback on the real ASIO callback thread, including engine telemetry and optional requested thread-cycle queries. Excludes proxy preparation/inspection and surrounding JUCE/ASIO wrapper work. No WebView is loaded.");
    result->setProperty("audioQuality", "not_asserted: silent synthetic hardware qualification cannot establish audible live crackle, tone or instrument routing");
    result->setProperty("restorationScope", "Inactive ASIO observed rate/preferred buffer restored; other audio clients must be closed. User settings and source presets are never saved.");
    result->setProperty("audioSystem", system);
    result->setProperty("jobTimingRequested", options.traceJobs());
    if (outputOnly)
    {
        result->setProperty("inputPolicy", "Output-only device clock. Independent synthetic mono signals feed the engine. Only silence reaches output ports.");
       #if JUCE_MAC
        result->setProperty("coreAudioDeviceBufferRequested", options.requestDeviceBuffer);
        result->setProperty("timingScope", "CoreAudio output callback, engine only. Host and driver counts separate. No physical inputs opened.");
        result->setProperty("restorationScope", "Verify the observed output rate and buffer again after closing the restored stream. No saved settings changes.");
       #else
        result->setProperty("requestedHelperCpus", juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_LINUX_HELPER_CPUS", {}));
        result->setProperty("timingScope", "Linux device callback, engine only. Host and driver counts separate. A virtual clock does not qualify hardware.");
        result->setProperty("restorationScope", "Isolated manager closed after the run. No saved setup changes or system server configuration writes.");
       #endif
    }
    const bool written = directory.getChildFile("result.json").replaceWithText(juce::JSON::toString(juce::var(result), true));
    return passed && written ? 0 : 1;
}
}

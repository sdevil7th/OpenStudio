#pragma once

#include <juce_core/juce_core.h>
#include <array>
#include <atomic>
#include <cstddef>
#include <memory>
#include <vector>
#include "RealtimeProcessingTrace.h"

#if JUCE_MAC
 #include <juce_audio_basics/juce_audio_basics.h>
namespace juce { class AudioIODevice; }
#endif

// A same-block executor, not an audio graph. The caller owns every job/context
// until isIdle() returns true, including after a missed deadline. Control-side
// prepare/drain/stop must be serialised against runBatch by the host.
class RealtimeTrackExecutor final
{
public:
    enum class State : unsigned char { idle, ready, running, done, cancelled };
    struct Job
    {
        void* context = nullptr;
        void (*run)(void*) noexcept = nullptr;
        std::atomic<State> state { State::idle };
        // Optional headless diagnostics, reset only before publication.
        std::atomic<bool> ranOnWorker { false };
        std::atomic<int> processor { -1 };
        std::atomic<juce::int64> claimedAt { 0 }, startedAt { 0 }, finishedAt { 0 };
        std::atomic<std::uint64_t> threadCycles { 0 };
        // Optional caller-owned diagnostic storage; keep alive until isIdle().
        RealtimeProcessingTrace* processingTrace = nullptr;
    };
    // The calling thread alone writes this optional probe. Helpers never
    // retain its address, even if a job outlives the callback.
    struct DispatchTrace
    {
        struct Wake { juce::int64 begin = 0, end = 0; bool signalled = false; };
        std::array<Wake, 3> wakes {};
        juce::int64 publishBegin = 0, published = 0, wakesDone = 0;
        juce::int64 cutoff = 0, hardCutoff = 0;
    };
    struct Stats
    {
        std::uint64_t batches = 0, completedBatches = 0, deadlineMisses = 0;
        std::uint64_t completedLateBatches = 0, hardDeadlineMisses = 0;
        std::uint64_t rejectedBatches = 0, callbackJobs = 0, workerJobs = 0;
        std::uint64_t cancelledJobs = 0, workerWakeups = 0;
        std::uint64_t workerSpinBatches = 0, workerEventSignals = 0;
        int workers = 0, mmcssRegisteredWorkers = 0, mmcssPriorityWorkers = 0;
        int workerSpinMicroseconds = 0;
        int claimCursor = 0, publishedJobCount = 0;
        int lastMissRemainingJobs = 0, lastMissWorkerReaders = 0;
    };

    static constexpr int maximumWorkerCount = 127;
    static constexpr int maximumJobCount = 4096;
    static constexpr int maximumWorkerSpinMicroseconds = 2000;
    static constexpr int maximumWorkerMonitorMicroseconds = 64;
    static constexpr int maximumLateCompletionMicroseconds = 2000;
    RealtimeTrackExecutor();
    ~RealtimeTrackExecutor();
    RealtimeTrackExecutor(const RealtimeTrackExecutor&) = delete;
    RealtimeTrackExecutor& operator=(const RealtimeTrackExecutor&) = delete;

    static int recommendedWorkerCount() noexcept;
    // Control thread. Zero selects serial execution. For tiny ASIO openings,
    // the published callback ID must outlive stop(), including its final join.
    // Optional bounded hardware wait for the first three helpers. Unsupported
    // CPUs use events. A configured active poll takes precedence at prepare.
    // Mac: a device supplies a new workgroup and period. A count-only resize
    // retains that policy, including across a switch to serial, until stop().
    bool prepare(int workerCount = -1, const std::atomic<std::uint32_t>* asioThreadId = nullptr,
                 int monitorWindowUs = 0
                #if JUCE_MAC
                 , juce::AudioIODevice* device = nullptr
                #endif
                 );
    void drain();                    // Control thread; host must stop dispatch first.
    void stop();                     // Control thread; drains, then joins workers.
    int getWorkerCount() const noexcept;
    // Opt-in bounded polling between active batches. Zero retains event sleep.
    // Configure on the control thread; this setting survives prepare/stop.
    bool setWorkerSpinMicroseconds(int microseconds) noexcept;
    int getWorkerSpinMicroseconds() const noexcept;
    // Control thread, with dispatch stopped. Disabled during ordinary audio.
    void setJobTimingCapture(bool enabled) noexcept { captureJobTimings = enabled; }

    // cutoffTicks is an absolute juce::Time::getHighResolutionTicks() deadline,
    // with the caller's output/reduction reserve already subtracted. The wait
    // is bounded, but a claimed run() must itself finish: native DSP cannot be
    // preempted safely, including the job performed by the callback thread.
    // Optional recovery may continue up to hardCutoffTicks (at most 2ms beyond
    // nominal). Zero uses cutoffTicks. Late completion still returns false and
    // records a nominal deadline miss; this never increases promised capacity.
    // reserveFirstForCallback keeps jobs[0] off helpers for a caller-selected
    // critical lane. Each helper tries a stable lane first, then shares
    // the remaining queue with the callback.
    bool runBatch(Job* jobs, int count, juce::int64 cutoffTicks,
                  juce::int64 hardCutoffTicks = 0, bool reserveFirstForCallback = false,
                  DispatchTrace* trace = nullptr) noexcept;
    // Nonblocking acknowledgement. True also proves no worker is still
    // searching this batch or touching its job/context after run() returned.
    bool isIdle() noexcept;
    int publishedJobCount() const noexcept { return publishedCount.load(std::memory_order_relaxed); }
    Stats snapshotStats() const noexcept;
    juce::var getDiagnosticState() const; // Allocates; control/UI thread only.

private:
    class Worker;
    void stopWorkers();
    void processPublishedBatch(int workerIndex) noexcept;
    bool executeNext(Job* jobs, bool worker) noexcept;
    bool executeJob(Job& job, bool worker) noexcept;
    void cancelUnclaimed(Job* jobs, int count) noexcept;

    std::vector<std::unique_ptr<Worker>> workers;
   #if JUCE_MAC
    // Control thread only. Retain the workgroup handle, never the device.
    struct CoreAudioPolicy
    {
        juce::AudioWorkgroup group;
        std::size_t parallelism = 0;
        std::uint32_t period = 0;
    } coreAudioPolicy;
    friend juce::var runRealtimeTrackExecutorRegression();
    std::atomic<int> coreAudioHelperLimit { 0 };
    std::atomic<bool> coreAudioSingleLaneFallback { false };
    std::atomic<int> realtimeHelpers { 0 }, workgroupJoinRequests { 0 };
   #endif
   #if JUCE_WINDOWS
    std::atomic<int> asioCallbackCpu { -1 }, placedHelpers { 0 }, flexibleHelpers { 0 };
    std::atomic<int> criticalHelpers { 0 };
    std::array<std::atomic<int>, 3> asioHelperCpus { -1, -1, -1 };
    std::unique_ptr<class WindowsAsioPlacement> placement;
   #endif
    std::atomic<int> configuredWorkers { 0 };
    std::atomic<bool> accepting { false };
    // Separate independently written groups by at least a common cache line,
    // without imposing over-alignment/padding requirements on AudioEngine.
    // This is an optimisation only; ordering does not rely on line size.
    std::atomic<Job*> publishedJobs { nullptr };
    std::atomic<std::uint64_t> publishedGeneration { 0 };
    std::atomic<int> publishedActiveWorkers { 0 };
    std::atomic<bool> preferWorkerLanes { false };
    std::atomic<int> workerSpinMicroseconds { 0 };
    std::atomic<int> workerMonitorMicroseconds { 0 };
    std::atomic<int> publishedCount { 0 };
    std::atomic<juce::int64> deadline { 0 };
    std::array<std::byte, 64> publicationPadding {};
    std::atomic<int> nextJob { 0 };
    std::array<std::byte, 64> claimPadding {};
    std::atomic<int> remainingJobs { 0 };
    std::array<std::byte, 64> completionPadding {};
    // Low bit admits worker readers; each active reader contributes two.
    // Closing admission makes retirement acknowledgement stable until publish.
    std::atomic<unsigned> workerReaderGate { 0 };
    std::array<std::byte, 64> readerPadding {};
    std::atomic<std::uint64_t> batches { 0 }, completedBatches { 0 }, deadlineMisses { 0 };
    std::atomic<std::uint64_t> completedLateBatches { 0 }, hardDeadlineMisses { 0 };
    std::atomic<std::uint64_t> rejectedBatches { 0 }, callbackJobs { 0 }, workerJobs { 0 };
    std::atomic<std::uint64_t> cancelledJobs { 0 }, workerWakeups { 0 };
    std::atomic<std::uint64_t> workerSpinBatches { 0 }, workerEventSignals { 0 };
    std::atomic<std::uint64_t> workerMonitorBatches { 0 };
    std::atomic<int> mmcssRegisteredWorkers { 0 }, mmcssPriorityWorkers { 0 };
    std::atomic<int> lastMissRemainingJobs { 0 }, lastMissWorkerReaders { 0 };
    bool captureJobTimings = false;
};

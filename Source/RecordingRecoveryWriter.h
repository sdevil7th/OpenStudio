#pragma once

#include "RecordingWriterSafety.h"
#include <algorithm>
#include <functional>
#include <vector>

// Recovery metadata must not share the PCM consumer: one slow atomic journal
// replacement used to stall every armed track's FIFO. One retained entry per
// take coalesces updates; a stalled disk never creates an unbounded job queue.
// Initial journals are still durable before the recorder admits live input.
class RecordingRecoveryWriter final : private juce::Thread
{
public:
    using Publish = std::function<bool(RecordingWriteStatus&, bool)>;
    explicit RecordingRecoveryWriter(Publish publisher = {})
        : Thread("Recording-Recovery"), publish(std::move(publisher)) {}
    ~RecordingRecoveryWriter() override { finish(); }

    // Control thread, before the writer/status is shared with either consumer.
    bool add(const std::shared_ptr<RecordingWriteStatus>& status)
    {
        if (!isThreadRunning() && !startThread(juce::Thread::Priority::normal)) return false;
        const juce::ScopedLock guard(lock);
        status->asynchronousRecovery = true;
        pending.push_back(status);
        return true;
    }

    // All PCM writers must be retired first. Join normally: killing a thread
    // while it publishes a recovery file can invalidate the durability promise.
    bool finish()
    {
        signalThreadShouldExit();
        notify();
        waitForThreadToExit(-1);
        const juce::ScopedLock guard(lock);
        return pending.empty();
    }

private:
    void publishPending(bool retryFailed = false)
    {
        std::vector<std::shared_ptr<RecordingWriteStatus>> snapshot;
        {
            const juce::ScopedLock guard(lock);
            snapshot = pending;
        }
        for (const auto& status : snapshot)
        {
            const auto requested = status->recoveryRequested.load(std::memory_order_acquire);
            if (requested == status->recoveryCompleted.load(std::memory_order_relaxed)) continue;
            // Retry on a later checkpoint or once at shutdown, without a hot
            // disk-error loop. Failed requests never count as durable completion.
            if (!retryFailed && requested == status->recoveryAttempted.load(std::memory_order_relaxed)) continue;
            const bool finalized = status->recoveryFinalized.load(std::memory_order_acquire);
            const bool saved = publish ? publish(*status, finalized) : status->persistRecovery(finalized);
            if (saved) status->recoveryCompleted.store(requested, std::memory_order_release);
            status->recoveryAttempted.store(requested, std::memory_order_release);
        }
        const juce::ScopedLock guard(lock);
        pending.erase(std::remove_if(pending.begin(), pending.end(), [](const auto& status) {
            return status->finished.load(std::memory_order_acquire)
                && status->recoveryRequested.load(std::memory_order_acquire)
                    == status->recoveryCompleted.load(std::memory_order_acquire);
        }), pending.end());
    }
    void run() override
    {
        while (!threadShouldExit()) { publishPending(); wait(50); }
        publishPending(true); // Retry the latest final request once after PCM close.
    }
    juce::CriticalSection lock; // Never acquired by the PCM producer or consumer.
    std::vector<std::shared_ptr<RecordingWriteStatus>> pending;
    Publish publish; // Optional deterministic failure/stall fixture; empty in app.
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(RecordingRecoveryWriter)
};

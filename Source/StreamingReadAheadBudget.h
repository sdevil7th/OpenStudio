#pragma once
#include <JuceHeader.h>
#include <memory>

// Admission is control/worker-side only. Leases include preparation, published
// readers and retirement, including a decoder currently blocked in storage.
class StreamingReadAheadBudget
{
    struct State {
        juce::CriticalSection lock;
        std::atomic<juce::int64> bytes { 0 };
        std::atomic<int> readers { 0 };
        juce::int64 limit = 128LL * 1024 * 1024;
        int readerLimit = 256;
    };
    struct Lease {
        std::shared_ptr<State> state;
        juce::int64 bytes = 0;
        ~Lease() {
            if (bytes == 0) return;
            const juce::ScopedLock guard(state->lock);
            state->bytes.fetch_sub(bytes);
            state->readers.fetch_sub(1);
        }
    };
public:
    static constexpr juce::int64 limitBytes = 128LL * 1024 * 1024;
    // JUCE owns two published 32768-frame pages and can build a third before
    // replacing them. Include the callback's 512-frame reuse window as well.
    static constexpr juce::int64 bytesFor(int channels) noexcept
    { return channels >= 1 && channels <= 2 ? (3LL * 32768 + 512) * channels * sizeof(float) : 0; }
    std::shared_ptr<void> reserve(int channels) {
        const auto bytes = bytesFor(channels);
        if (bytes == 0) return {};
        auto lease = std::make_shared<Lease>();
        lease->state = state;
        const juce::ScopedLock guard(state->lock);
        if (state->readers.load() >= state->readerLimit || bytes > state->limit - state->bytes.load()) return {};
        state->bytes.fetch_add(bytes); state->readers.fetch_add(1); lease->bytes = bytes;
        return lease;
    }
    juce::int64 usedBytes() const noexcept { return state->bytes.load(); }
    int usedReaders() const noexcept { return state->readers.load(); }
private:
    std::shared_ptr<State> state = std::make_shared<State>();
};

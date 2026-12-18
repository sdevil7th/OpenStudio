#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <cmath>
#include <memory>

// Recording-only reserve: no additional device/monitoring latency. Admission
// includes active, prepared and draining writers, rather than growing on input.
class RecordingBufferPolicy
{
public:
    enum class Reserve { standard, extended };
    static constexpr size_t extendedBatchLimit = 32u * 1024u * 1024u;
    static constexpr size_t defaultBudgetBytes = 512u * 1024u * 1024u;
    explicit RecordingBufferPolicy(size_t limit = defaultBudgetBytes) : state(std::make_shared<State>(limit)) {}

    static int capacity(double rate, int channels, Reserve reserve = Reserve::standard) noexcept
    {
        if (!std::isfinite(rate) || rate < 8000.0 || rate > 384000.0 || channels < 1 || channels > 64) return 0;
        // AbstractFifo keeps one slot empty. Allow small input groups to ride
        // through multi-second stalls of the shared disk consumer.
        return static_cast<int>(std::ceil(rate * (reserve == Reserve::extended ? 16 : 4))) + 1;
    }
    static size_t bytes(double rate, int channels, Reserve reserve = Reserve::standard) noexcept
    {
        return static_cast<size_t>(capacity(rate, channels, reserve)) * static_cast<size_t>(juce::jmax(0, channels)) * sizeof(float);
    }
    std::shared_ptr<void> reserve(size_t bytesToReserve)
    {
        if (bytesToReserve == 0 || bytesToReserve > state->limit) return {};
        auto lease = std::make_shared<Lease>(state, 0); // Allocation cannot leak a committed reservation.
        auto used = state->used.load(std::memory_order_relaxed);
        do {
            if (used > state->limit - bytesToReserve) return {};
        } while (!state->used.compare_exchange_weak(used, used + bytesToReserve, std::memory_order_acq_rel));
        lease->bytes = bytesToReserve;
        return lease;
    }
    size_t usedBytes() const noexcept { return state->used.load(std::memory_order_acquire); }
private:
    struct State {
        explicit State(size_t bytes) : limit(bytes) {}
        const size_t limit;
        std::atomic<size_t> used { 0 };
    };
    struct Lease {
        Lease(std::shared_ptr<State> owner, size_t size) : state(std::move(owner)), bytes(size) {}
        ~Lease() { state->used.fetch_sub(bytes, std::memory_order_acq_rel); }
        std::shared_ptr<State> state;
        size_t bytes;
    };
    std::shared_ptr<State> state;
};

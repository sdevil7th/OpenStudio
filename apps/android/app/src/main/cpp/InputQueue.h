#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>

namespace studio {

// One Oboe producer and one recorder worker. Overflow stops the take at the
// last contiguous block instead of silently splicing out the lost audio.
class InputQueue {
public:
    // Interleaved PCM16 samples. A power-of-two ring keeps complete stereo
    // frames together across every drain and wrap, with 65,536 frames
    // of headroom for two channels.
    static constexpr uint32_t capacity = 131072;
    static_assert(std::atomic<uint32_t>::is_always_lock_free);

    bool push(const int16_t* input, uint32_t count) noexcept {
        return pushIf(input, count, [] { return true; });
    }

    // The UI can revoke input while a stereo copy wraps the ring. The
    // consumer must never see either half of a withdrawn block.
    template<class Allowed>
    bool pushIf(const int16_t* input, uint32_t count, Allowed allowed) noexcept {
        const auto start = written.load(std::memory_order_relaxed);
        if (count > capacity - (start - read.load(std::memory_order_acquire))) return false;
        const auto offset = start % capacity;
        const auto first = std::min(count, capacity - offset);
        std::copy_n(input, first, samples.data() + offset);
        std::copy_n(input + first, count - first, samples.data());
        if (!allowed()) return false;
        written.store(start + count, std::memory_order_release);
        return true;
    }

    // Limit each pass to the data already queued when the pass started.
    template<class Write>
    bool drain(Write write) {
        auto start = read.load(std::memory_order_relaxed);
        const auto end = written.load(std::memory_order_acquire);
        while (start != end) {
            const auto offset = start % capacity;
            const auto count = std::min(end - start, capacity - offset);
            if (!write(samples.data() + offset, count)) return false;
            start += count;
            read.store(start, std::memory_order_release);
        }
        return true;
    }

private:
    std::array<int16_t, capacity> samples {};
    std::atomic<uint32_t> written {0}, read {0};
};

} // namespace studio

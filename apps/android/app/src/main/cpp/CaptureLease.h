#pragma once

#include <atomic>
#include <cstdint>

namespace studio {

// Exclusive control on the Android UI thread. A late worker or retiring
// activity can revoke only its own session. Monitoring is a separate opt-in.
class CaptureLease {
public:
    void grant(uint32_t generation, bool listen) noexcept {
        input.store(generation);
        monitor.store(listen ? generation : 0);
    }

    void revoke(uint32_t generation) noexcept {
        auto token = generation;
        input.compare_exchange_strong(token, 0);
        monitor.compare_exchange_strong(generation, 0);
    }

    bool accepts(uint32_t generation) const noexcept {
        return generation != 0 && input.load() == generation;
    }

    bool listening(uint32_t generation) const noexcept {
        return accepts(generation) && monitor.load() == generation;
    }

private:
    static_assert(std::atomic<uint32_t>::is_always_lock_free);
    std::atomic<uint32_t> input {0}, monitor {0};
};

// Default routes can be unspecified until the first callback or poll.
// Once observed, only that single physical input can supply this take.
class CaptureRoute {
public:
    int32_t device() const noexcept { return pinned.load(); }

    bool accepts(const int32_t* ids, int32_t count, bool allowUnknown = false) noexcept {
        if (count == 0 || (count == 1 && ids && ids[0] == 0))
            return allowUnknown && !device();
        if (count != 1 || !ids || ids[0] < 1) return false;
        int32_t expected = 0;
        return pinned.compare_exchange_strong(expected, ids[0]) || expected == ids[0];
    }

private:
    static_assert(std::atomic<int32_t>::is_always_lock_free);
    std::atomic<int32_t> pinned {0};
};

} // namespace studio

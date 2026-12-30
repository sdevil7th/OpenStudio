#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <cmath>

namespace studio {

// The disk and monitor queues must be independent. Only the monitor may
// discard stale samples when input and output hardware clocks drift apart.
class MonitorQueue {
public:
    static constexpr uint32_t capacity = 16384;
    static_assert(std::atomic<uint32_t>::is_always_lock_free);

    // Called once, before either stream starts. Keep one burst of lead to
    // absorb opposite callback phasing. Additional backlog is bounded.
    bool configure(int32_t inputBurst, int32_t outputBurst, int32_t lowCutRate = 0,
                   uint32_t channelCount = 1) noexcept {
        if (channelCount != 1 && channelCount != 2) return false;
        const auto burst = std::max(inputBurst, outputBurst);
        if (inputBurst <= 0 || outputBurst <= 0 || burst > int32_t(capacity / 4)) return false;
        if (lowCutRate && (lowCutRate < 8000 || lowCutRate > 384000)) return false;
        // Optional one-pole 80 Hz low cut. Only the output callback owns its
        // filter state. Coefficients are fixed before requestStart.
        blend = lowCutRate ? 1.0f - std::exp(-502.65482457f / lowCutRate) : 0.0f;
        channels = channelCount;
        lead = static_cast<uint32_t>(burst);
        return true;
    }

    // Input stream is the sole producer.
    void push(const int16_t* pcm, uint32_t frames) noexcept {
        const auto start = written.load(std::memory_order_relaxed);
        if (frames > capacity - (start - read.load(std::memory_order_acquire))) {
            dropped.fetch_add(frames, std::memory_order_relaxed);
            return;
        }
        const auto offset = start % capacity;
        const auto first = std::min(frames, capacity - offset);
        std::copy_n(pcm, first * channels, samples.data() + offset * channels);
        std::copy_n(pcm + first * channels, (frames - first) * channels, samples.data());
        written.store(start + frames, std::memory_order_release);
    }

    // Output stream is the sole consumer. Fill every frame even when
    // starting, draining or starved. Do not block the recording callback.
    bool render(int16_t* stereo, uint32_t frames) noexcept {
        if (frames == 0) return true;
        if (frames > capacity / 2 || lead == 0) return false;
        auto start = read.load(std::memory_order_relaxed);
        const auto available = written.load(std::memory_order_acquire) - start;
        if (available < frames + (primed ? 0 : lead)) {
            if (primed) underruns.fetch_add(1, std::memory_order_relaxed);
            primed = false;
            low.fill(0);
            std::fill_n(stereo, frames * 2, int16_t{});
            return true;
        }
        if (available > frames + 2 * lead) {
            const auto skip = available - frames - lead;
            start += skip;
            low.fill(0);
            dropped.fetch_add(skip, std::memory_order_relaxed);
        }
        primed = true;
        for (uint32_t i = 0; i < frames; ++i) {
            const auto frame = ((start + i) % capacity) * channels;
            for (uint32_t lane = 0; lane < channels; ++lane) {
                const auto sample = samples[frame + lane];
                int16_t value = sample / 4; // Monitor trim, never printed to the file.
                if (blend != 0.0f) {
                    low[lane] += blend * (sample - low[lane]);
                    if (std::abs(low[lane]) < 1.0e-12f) low[lane] = 0;
                    value = static_cast<int16_t>(std::clamp((sample - low[lane]) * 0.25f, -8192.0f, 8191.0f));
                }
                stereo[2 * i + lane] = value;
            }
            if (channels == 1) stereo[2 * i + 1] = stereo[2 * i];
        }
        read.store(start + frames, std::memory_order_release);
        return true;
    }

    uint32_t droppedFrames() const noexcept { return dropped.load(std::memory_order_relaxed); }
    uint32_t underrunCount() const noexcept { return underruns.load(std::memory_order_relaxed); }

private:
    std::array<int16_t, 2 * capacity> samples {};
    std::atomic<uint32_t> written {0}, read {0}, dropped {0}, underruns {0};
    uint32_t lead = 0;
    uint32_t channels = 1;
    std::array<float, 2> low {};
    float blend = 0;
    bool primed = false;
};

} // namespace studio

#pragma once

#include <array>
#include <cstdint>

namespace studio {

// Process an interleaved channel pair in the input callback. The selection
// is fixed before opening the stream. Never replace missing channels with a
// silent plane or a copy of the available input.
class CaptureChannels {
public:
    static constexpr int32_t mono = 0, left = 1, right = 2, stereo = 3;
    static constexpr uint32_t capacity = 16384;

    bool configure(int32_t choice, int32_t requestedDevice) noexcept {
        if (choice < mono || choice > stereo || requestedDevice < 0
            || (choice != mono && requestedDevice == 0)) return false;
        layout = choice;
        device = requestedDevice;
        return true;
    }
    uint32_t inputs() const noexcept { return layout == mono ? 1 : 2; }
    uint32_t channels() const noexcept { return layout == stereo ? 2 : 1; }
    bool matches(int32_t streamChannels, int32_t hardwareChannels) const noexcept {
        // Zero is Oboe's unspecified hardware count on older API levels.
        return streamChannels == static_cast<int32_t>(inputs())
            && (hardwareChannels == 0 || hardwareChannels >= streamChannels);
    }
    bool accepts(const int32_t* ids, int32_t count) const noexcept {
        return device == 0 || (ids != nullptr && count == 1 && ids[0] == device);
    }

    const int16_t* select(const int16_t* samples, int32_t frames) noexcept {
        if (!samples || frames < 0 || frames > static_cast<int32_t>(capacity)) return nullptr;
        if (layout == mono || layout == stereo) return samples;
        const int first = layout == left ? 0 : 1;
        for (int32_t i = 0; i < frames; ++i) selected[i] = samples[2 * i + first];
        return selected.data();
    }

private:
    int32_t layout = mono;
    int32_t device = 0;
    std::array<int16_t, capacity> selected {};
};
} // namespace studio

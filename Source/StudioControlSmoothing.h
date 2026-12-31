#pragma once

namespace StudioControl
{
// Positive controller lanes only. A one-pole slew toward zero otherwise
// stalls at a subnormal value on hosts without flush-to-zero (including
// WASM). The floor is -240 dB, far below any MIDI step. Leave signed audio,
// pitch and filter states alone.
inline void slew(float& state, float target, float coefficient) noexcept
{
    const float next = state + coefficient * (target - state);
    state = next < 1.e-12f ? 0.f : next;
}
}

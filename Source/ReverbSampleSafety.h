#pragma once

#include <cstdint>
#include <cstring>
#include <limits>

namespace ReverbSampleSafety
{
// The wet feedback network checks hundreds of values per frame. MSVC's
// Debug CRT can call out to fdtest for each std::isfinite. Inspect just
// the exponent, including both signs, without touching the sample or
// relying on fast-math. Fixed-size memcpy keeps this C++17 alias-safe.
inline bool isFinite(float sample) noexcept
{
    static_assert(std::numeric_limits<float>::is_iec559 && sizeof(float) == sizeof(std::uint32_t));
    std::uint32_t bits;
    std::memcpy(&bits, &sample, sizeof(bits));
    constexpr std::uint32_t exponent = 0x7f800000u;
    return (bits & exponent) != exponent;
}
}

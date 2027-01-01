#pragma once

// Probe-only include path. BuiltInDrumArticulations.h needs only these two
// JUCE math primitives. Do not expose this adapter to the desktop target.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
using std::size_t;

namespace juce
{
template<class T>
constexpr T jlimit(T low, T high, T value) noexcept { return std::clamp(value, low, high); }

template<class T>
struct MathConstants
{
    static constexpr T twoPi = static_cast<T>(2 * 3.141592653589793238L);
};
}

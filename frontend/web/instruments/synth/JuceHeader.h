#pragma once

// Private include path for fixed offline WASM voices. No JUCE runtime. Each
// note loads one immutable frame before rendering. Desktop automation ramps
// and its processor lifecycle stay in the native build.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>

using std::size_t;
namespace juce
{
template<class T> constexpr T jlimit(T low, T high, T value) noexcept { return std::clamp(value, low, high); }
template<class T> constexpr T jmin(T a, T b) noexcept { return std::min(a,b); }
template<class T> constexpr T jmax(T a, T b) noexcept { return std::max(a,b); }
template<class T> int roundToInt(T value) noexcept { return int(std::round(value)); }
template<class T>
struct MathConstants
{
    static constexpr T pi = static_cast<T>(3.141592653589793238L);
    static constexpr T twoPi = static_cast<T>(2 * 3.141592653589793238L);
};

template<class T>
class SmoothedValue
{
public:
    void reset(double, double) noexcept {}
    void setCurrentAndTargetValue(T v) noexcept { value = v; }
    void setTargetValue(T v) noexcept { value = v; }
    bool isSmoothing() const noexcept { return false; }
    T getTargetValue() const noexcept { return value; }
    T getNextValue() const noexcept { return value; }
private:
    T value {};
};
}

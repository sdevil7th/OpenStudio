#pragma once

#include <algorithm>
#include <array>
#include <cmath>

// The classic plucked loop runs at the device rate on desktop and at
// 48 kHz in the portable bank. All history belongs to the current strike.
namespace BuiltInStringLoss
{
inline float retire(float x) noexcept { return std::abs(x) < 1.e-20f ? 0.f : x; }

// The 18 ms pick transient has already lost over 400 dB by this point.
inline constexpr float pickSeconds = .9f;

inline float damping(float amount, float delay) noexcept
{
    // A short string passes the FIR many more times per second. Ease its
    // loss on periods shorter than 64 samples without adding feedback gain.
    const float period = delay + 1.f; // Includes the symmetric FIR's delay.
    const float squared = period * period;
    return .25f * std::clamp(amount, 0.f, 1.f) * squared / (squared + 64.f*64.f);
}

struct DelayLine
{
    const float* samples;
    int capacity, cursor, history;

    float pickup(float lag) const noexcept { return read(lag, false); }
    float feedback(float lag) const noexcept { return read(lag, true); }

private:
    float read(float lag, bool cubic) const noexcept
    {
        if (!(lag >= 1.f && lag <= history && lag <= capacity-1)) return 0.f;
        const int whole = int(lag);
        const float fraction = lag - float(whole);
        int i = cursor - whole;
        if (i < 0) i += capacity;
        const float a = samples[i];
        if (fraction == 0.f) return a;
        const int j = i > 0 ? i-1 : capacity-1;
        const float b = samples[j];
        const float linear = a + fraction*(b-a);
        // Only the circulating signal needs four-point Lagrange interpolation.
        // Its lower passband loss preserves short strings. Fall back to the
        // two known samples until both neighbours are from this note too.
        if (!cubic || whole < 2 || whole+2 > history || whole+2 >= capacity)
            return linear;
        const float newer = samples[i+1 < capacity ? i+1 : 0];
        const float older = samples[j > 0 ? j-1 : capacity-1];
        const float left = newer - 2.f*a + b, right = a - 2.f*b + older;
        return linear - fraction*(1.f-fraction)*((2.f-fraction)*left+(1.f+fraction)*right)/6.f;
    }
};

using Bands = std::array<std::array<float, 6>, 2>;
// Desktop makeBandPass at 48 kHz, (180 Hz, Q 2.5) and (420 Hz, Q 2).
// The portable renderer has one fixed rate. Its coefficients need no JUCE.
inline constexpr Bands body48 {{
    {{ .00468985457f, 0, -.00468985457f, 1, -1.99006772f, .990620255f }},
    {{ .01355138235f, 0, -.01355138235f, 1, -1.96991634f, .972897172f }}
}};

struct Body
{
    double state[2][2] {};
    float process(float pickup, float mix, const Bands& bands) noexcept
    {
        double body = 0;
        for (unsigned i = 0; i < 2; ++i)
        {
            const auto& c = bands[i];
            auto& s = state[i];
            const double value = c[0]*pickup + s[0];
            s[0] = c[1]*pickup - c[4]*value + s[1];
            s[1] = c[2]*pickup - c[5]*value;
            if (pickup == 0.f && std::abs(s[0])+std::abs(s[1]) < 1.e-20)
                s[0] = s[1] = 0;
            body += value;
        }
        return retire(float(pickup*(1-.15f*mix) + body*mix*.6));
    }
};
}

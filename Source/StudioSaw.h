#pragma once

#include <algorithm>
#include <cmath>

// A shared saw for bowed strings, reed, pads and synth oscillators. Use
// wrapped cycles for phase and cycles per sample for step.
namespace StudioSaw
{
inline constexpr float turn = 6.28318530718f;

// Wrapped cycles, not radians. Reduce the cosine to an odd polynomial
// on [-pi/2, pi/2]. This also keeps long, moving pitches phase continuous.
inline float cosine(float phase) noexcept
{
    const float a = turn * (std::abs(phase - .5f) - .25f);
    const float b = a * a;
    return a * (1.f + b * (-1.f/6.f + b * (1.f/120.f + b * (-1.f/5040.f + b/362880.f))));
}

// Two-sample polynomial correction at each saw reset.
inline float blepRamp(float phase, float step) noexcept
{
    const float ramp = 2.f*phase-1.f;
    if (phase < step)
    {
        const float distance = 1.f-phase/step;
        return ramp + distance*distance;
    }
    if (phase > 1.f-step)
    {
        const float distance = 1.f-(1.f-phase)/step;
        return ramp - distance*distance;
    }
    return ramp;
}

inline float crossfade(float x) noexcept { return x*x*(3.f-2.f*x); }
inline float saw(float phase, float step) noexcept
{
    if (step <= .12f) return blepRamp(phase,step);
    // A two-sample BLEP still folds overtones on very high notes and
    // large upward bends. Its triangular smoothing kernel multiplies
    // harmonic n by sinc(pi*n*step)^2. Keep the same phase and weights
    // as the ramp as we transition to just the in-band partials.
    const float x = .5f*turn*step;
    const float t = x*x;
    const float sinc = 1.f+t*(-1.f/6.f+t*(1.f/120.f+t*(-1.f/5040.f+t*(1.f/362880.f-t/39916800.f))));
    const float negativeSine = cosine(phase < .75f ? phase+.25f : phase-.75f);
    float band = (4.f/turn)*negativeSine*sinc*sinc;
    if (step < .235f)
    {
        // sin(2p)/2 = sin(p)*cos(p). The second harmonic also has
        // an extra cos(pi*step)^2 from its wider smoothing interval.
        const float c = cosine(.5f*step);
        const float weight = crossfade(std::clamp((.235f-step)/.035f,0.f,1.f));
        band *= 1.f + weight*c*c*cosine(phase);
    }
    if (step >= .16f) return band;
    const float ramp = blepRamp(phase,step);
    return ramp + crossfade((step-.12f)*25.f)*(band-ramp);
}
}

#pragma once

#include "StudioSaw.h"
#include <algorithm>
#include <cmath>
#include <cstdint>

// Original pad voices for the desktop and portable Studio banks.
// The bank supplies smoothed controls, note releases and the final mix.
namespace StudioAtmosphere
{
struct Voice
{
    enum Model { velvet, glass, tide };

    void start(int model, float sr, float hz, float velocity, unsigned seed, float attackMs = 0) noexcept
    {
        *this = Voice{};
        kind = model == glass ? glass : model == tide ? tide : velvet;
        if (!(sr >= 8000.f && sr <= 768000.f)) sr = 48000.f;
        dt = 1.f / sr;
        level = unit(velocity);
        gain = .36f*level + .64f*std::sqrt(level);
        if (!(attackMs > 0.f)) attackMs = kind == velvet ? 900.f : kind == glass ? 550.f : 1450.f;
        attackStep = 1000.f*dt / std::clamp(attackMs,10.f,8000.f);
        settlingStep = dt / (kind == velvet ? 1.28f : kind == glass ? .85f : 1.75f);

        // Free-running starts without wall time. The variation is tied to
        // this strike, independent of voice allocation or render block size.
        random = seed ^ 0x9e3779b9u;
        if (!random) random = 1;
        for (auto& p : phase) p = .5f + .499f*noise();
        for (auto& p : cycles) p = .5 + .499*noise();
        pace = 1.f + .12f*noise() + .034f*unit(hz/900.f);
        noiseGain = std::sqrt(sr/48000.f);
        airLow = pole(kind == glass ? 1650.f : 195.f);
        airHigh = pole(kind == glass ? 7100.f : 3200.f);
    }

    float next(float hz, float pressure, float colour, float motion, bool releasing = false) noexcept
    {
        const float step = hz > 0.f ? std::min(.4f,hz*dt) : 0.f;
        const float push = unit(pressure), depth = unit(motion);
        // Integer age preserves long attacks at very high sample rates.
        // The small linear component starts immediately even on slow swells.
        const float t = unit(float(age)*attackStep);
        // Freeze Rise as the bank starts its fade. A key lifted under
        // sustain is still sounding and should continue the swell.
        if (!releasing && t < 1.f) ++age;
        const float swell = t*(.32f+t*(2.36f-1.68f*t));
        // Let the brighter layers recede before the bank's amplitude tail.
        // Keep the oscillators and slow clocks moving through the key lift.
        const float tail = unit(float(tailAge)*settlingStep);
        if (releasing && tail < 1.f) ++tailAge;
        const float presence = 1.f-tail*tail*(3.f-2.f*tail);

        // Non-synchronous per-note drift, timbre and shimmer. Rate modulation
        // keeps even a very long held chord from breathing in rigid unison.
        const float clock = dt*pace*(.7f+.91f*depth);
        const float a = lfo(0,.0641f*clock);
        const float b = lfo(1,(.1117f+.023f*a)*clock);
        const float c = lfo(2,(.1979f+.036f*b)*clock);
        const float d = lfo(3,(.3371f+.055f*a+.028f*c)*clock);
        const float movement = .28f+.72f*depth;
        const float shade = unit(.035f + .72f*unit(colour) + .15f*level + .20f*push
                                + movement*(.174f*a+.097f*b));
        const float light = shade*(.45f+.55f*swell)*(.24f+.76f*presence);
        const float breath = .94f + .16f*push + movement*(.065f*b+.036f*c);
        const float f = step*(1.f+movement*(.00039f*b+.00024f*d));
        float result;
        if (kind == velvet) result = horizon(f,light,movement,a,c,d);
        else if (kind == glass) result = aurora(f,light,movement,a,b,c,d);
        else result = ocean(f,light,movement,a,b,c,presence);
        spread *= gain*swell*breath;
        return result*gain*swell*breath;
    }

    float side() const noexcept { return spread; }

private:
    // Double accumulators keep the slowest LFO moving at 768 kHz. No
    // allocation, transcendental calls or growing buffers during playback.
    double cycles[4] {};
    float phase[9] {};
    float dt = 1.f/48000.f, level = 0, gain = 0, attackStep = 1, settlingStep = 1, pace = 1;
    float noiseGain = 0, airLow = 0, airHigh = 0;
    float low = 0, high = 0, filter1 = 0, filter2 = 0;
    float spread = 0, side1 = 0, side2 = 0;
    std::uint32_t random = 1, age = 0, tailAge = 0;
    Model kind = velvet;

    static float unit(float x) noexcept { return x > 0.f ? std::min(x,1.f) : 0.f; }
    static float square(float x) noexcept { return x*x; }
    static float wave(float p) noexcept
    {
        // Fold a cycle onto [-pi/2, pi/2] for an odd polynomial.
        const float x = 6.283185307f*(.25f-std::abs(p-.5f));
        const float y = x*x;
        return x*(1.f+y*(-1.f/6.f+y*(1.f/120.f+y*(-1.f/5040.f+y/362880.f))));
    }
    float lfo(unsigned index, float rate) noexcept
    {
        auto& p = cycles[index];
        p += rate;
        if (p >= 1.) p -= 1.;
        return wave(float(p));
    }
    float advance(unsigned index, float step) noexcept
    {
        auto& p = phase[index];
        p += step;
        if (p >= 1.f) p -= 1.f;
        return p;
    }
    float partial(unsigned index, float step) noexcept
    {
        // Fade before Nyquist, retaining a continuous phase through bends.
        const float p = advance(index,std::min(step,.49f));
        return wave(p)*unit((.47f-step)*10.f);
    }
    float saw(unsigned index, float step) noexcept
    {
        // A fully detuned saw bank can nearly cancel the central low note
        // during Rise. Thin the saws' fundamental only, keeping the motion
        // of the upper partials and leaving the central oscillator alone.
        const float p = advance(index,step);
        const float original = -StudioSaw::saw(p,step);
        // The ramp's first sine has amplitude 2/pi. Return to the unmodified
        // band-limited series before its high-register transition.
        if (step >= .12f) return original;
        const float low = unit((190.f - step/dt)/125.f);
        const float trim = (.15f+.32f*low)*unit((.12f-step)*25.f);
        return original + trim*StudioSaw::cosine(p < .75f ? p+.25f : p-.75f);
    }
    float noise() noexcept
    {
        random ^= random << 13;
        random ^= random >> 17;
        random ^= random << 5;
        return float(random >> 8)*(1.f/8388608.f)-1.f;
    }
    float pole(float frequency) const noexcept
    {
        const float x = frequency*dt*6.283185307f;
        return x/(1.f+x);
    }
    float air() noexcept
    {
        const float white = noise()*noiseGain;
        low += airLow*(white-low);
        high += airHigh*(white-high);
        return high-low;
    }
    float filter(float sample, float cutoff) noexcept
    {
        const float k = pole(cutoff);
        side1 += k*(spread-side1);
        side2 += k*(side1-side2);
        spread = side2;
        filter1 += k*(sample-filter1);
        filter2 += k*(filter1-filter2);
        return filter2;
    }

    float horizon(float f, float light, float depth, float a, float c, float d) noexcept
    {
        // An anchored centre with four independent bowed/analogue strands.
        // Keep the centre outside the moving low-pass for pitch definition.
        const float body = .181f*partial(0,f);
        const float width = .61f+.67f*depth;
        const float innerA = .071f*saw(1,f*(1.f+width*(.00135f+.00054f*a)));
        const float innerB = .063f*saw(2,f*(1.f-width*(.00171f+.00057f*d)));
        const float outerA = .048f*saw(3,f*(1.f+width*(.00376f+.00083f*c)));
        const float outerB = .046f*saw(4,f*(1.f-width*(.00447f-.00111f*a)));
        const float inner = innerA + innerB, outer = outerA + outerB;
        // Place opposing detuned strands on each side of the central pitch.
        // Low fundamentals stay central. No delay or phase inversion.
        const float high = unit((f/dt-55.f)/90.f);
        spread = high*(.46f*(innerA-innerB)+(.53f+.22f*light)*(outerB-outerA));
        // Open the upper bow independently of the wider saw voices. Partial
        // key tracking keeps some of the bow above the middle register.
        const float stroke = light*(1.f+.39f*depth*c);
        const float bow = (.019f+.057f*stroke)*partial(5,f*(2.0025f+.0015f*c))
                        + (.012f+.046f*light)*partial(6,f*(2.9971f-.0027f*d))
                        + (.012f+.045f*stroke)*partial(7,f*(4.0061f-.0031f*a));
        const float cutoff = 580.f+5850.f*square(light)+std::min(1700.f,f/dt)*(.46f+.97f*light);
        return body + filter(.89f*inner+outer*(.51f+.46f*light-.14f*depth*c)+bow,cutoff);
    }

    float aurora(float f, float light, float depth, float a, float b, float c, float d) noexcept
    {
        // Quasi-harmonic pairs pass through one another. Shorter high modes
        // emerge at different times, without retriggering the foundation.
        // Let pressure and Motion uncover individual highlights. A firmer
        // strike concentrates the upper modes into shorter, brighter peaks.
        const float shimmer = square(square(.5f+.5f*c));
        const float glint = square(square(.5f+.5f*d));
        const float sparkle = (.54f+.52f*level)*(.42f+.77f*depth);
        const float base = .164f*partial(0,f) + .048f*partial(1,f*(.9992f+.00057f*d));
        const float pairA = .082f*partial(2,f*(1.9991f+.0016f*a));
        const float pairB = .049f*partial(3,f*(2.0015f-.0018f*b));
        const float pair = pairA+pairB;
        const float ringA = (.043f+.032f*a)*partial(4,f*3.002f);
        const float ringB = (.054f+.031f*b)*partial(5,f*4.008f);
        const float ring = ringA+ringB;
        const float flecks = (.022f+.105f*shimmer*(1.f+level*(shimmer-.5f)))*partial(6,f*5.031f)
                           + (.018f+.081f*glint*(1.f+level*(glint-.5f)))*partial(7,f*6.019f)
                           + .052f*square(.5f-.5f*c)*partial(8,f*8.073f);
        // Taper the high modes above the middle register so a bright
        // setting does not turn a high melody into a piercing whistle.
        const float veil = 1.f-.59f*unit((f-540.f*dt)/(1400.f*dt));
        spread = (.24f+.78f*light)*(.45f*pairA-.69f*pairB)
               + light*veil*(.61f*ringB-.67f*ringA-.23f*sparkle*flecks);
        return base + (.24f+.78f*light)*pair + light*(veil*(ring + sparkle*flecks)
                         + (.006f+.023f*glint)*air());
    }

    float ocean(float f, float light, float depth, float a, float b, float c, float presence) noexcept
    {
        // Preserve bass definition below the point where the octave-down
        // layer would become rumble. Give the rosin texture a shifting edge.
        // A held bass note keeps its octave. Give back space in the middle
        // register and draw the octave down gently when a chord is released.
        const float registerBlend = unit((f-130.f*dt)/(590.f*dt));
        const float octave = unit((f-53.f*dt)/(45.f*dt))*(1.f-.41f*registerBlend)*(.59f+.41f*presence);
        const float body = (.183f-.038f*octave)*partial(0,f)
                         + (.108f+.026f*a)*octave*partial(1,f*.5f);
        const float pullA = .081f*saw(2,f*(.9984f+.00096f*c));
        const float pullB = .068f*saw(3,f*(1.0028f-.00127f*b));
        const float pull = pullA+pullB;
        const float edge = .057f*partial(4,f*(2.001f+.002f*a))
                         + .043f*partial(5,f*(2.992f+.005f*c))
                         + .022f*partial(6,f*5.016f);
        const float wavefront = depth*(.5f+.5f*c);
        const float grit = air()*(.039f+.017f*depth+.13f*wavefront)*(.24f+.76f*presence);
        const float bow = .9f*pull + light*(.86f+.63f*wavefront)*edge + grit*(.54f+.74f*light);
        spread = (.49f+.20f*wavefront)*unit((f/dt-58.f)/80.f)*(pullB-pullA)
               + (.26f+.33f*c)*light*edge - .28f*grit;
        return body + filter(bow,335.f+2630.f*square(light)+760.f*wavefront) + .08f*grit;
    }
};
static_assert(sizeof(Voice)<=160,"Preserve the portable bank memory budget");
}

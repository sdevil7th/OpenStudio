#pragma once
#include <cstdint>

// Initial motion of the classic plucked loop. A ramp gives even a very
// short string a reliable fundamental. Differenced pick texture keeps the
// scrape bright without letting random low modes dominate adjacent frets.
class BuiltInStringExcitation
{
public:
    void prepare(unsigned note, unsigned period) noexcept
    {
        seed = (note + 1u) * 2654435761u;
        length = period;
        // At short speaking lengths more energy is lost in the loop
        // before the attack finishes. Taper the correction across the neck.
        const float lift = note <= 70 ? 0.f : note >= 95 ? 1.f : float(note - 70) * .04f;
        level = .70f + .28f * lift * lift;
        slope = period ? level / float(period) : 0.f;
        // At low sample rates only a few samples may cover a period.
        // Keep a single noisy sample from swamping the whole pluck.
        textureGain = period < 24 ? float(period) / 24.f : 1.f;
    }

    float sample(unsigned age, unsigned pickDelay) const noexcept
    {
        // The reflected pulse sets the pick-position notches. Both pulses
        // end after one period, including if a held note slides or bends.
        if (age >= pickDelay && age - pickDelay >= length) return 0.f;
        const float reflected = age < pickDelay ? 0.f : wave(age - pickDelay);
        return .35f * (wave(age) - reflected);
    }

private:
    float texture(unsigned age) const noexcept
    {
        std::uint32_t bits = seed + age * 747796405u;
        bits = (bits ^ (bits >> 16)) * 2246822519u;
        bits ^= bits >> 13;
        return float(bits & 0xffffu) / 32768.f - 1.f;
    }

    float wave(unsigned age) const noexcept
    {
        if (age >= length) return 0.f;
        const float pick = level - slope * (2.f * float(age) + 1.f);
        const float previous = age ? texture(age - 1) : 0.f;
        return pick + (.92f * textureGain) * texture(age) - (.82f * textureGain) * previous;
    }

    std::uint32_t seed = 0;
    unsigned length = 0;
    float level = 0.f, slope = 0.f, textureGain = 0.f;
};

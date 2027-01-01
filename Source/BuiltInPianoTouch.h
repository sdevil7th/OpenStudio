#pragma once
#include <algorithm>

// Expressive classic pianos only. Use the note's existing stretched phases,
// velocity curve, hammer noise and fifth-partial decay on both platforms.
struct BuiltInPianoTouch
{
    // With the softest strike, 400 ms spans >22 noise time constants.
    static constexpr float contactEnd = .40f;
    float wood, contact, edge, energy;
    constexpr BuiltInPianoTouch(int model, float tone, float hammer) noexcept
        : wood(model == 2 ? 1.55f : model == 1 ? .55f : .98f),
          contact(model == 2 ? .58f : model == 1 ? 1.68f : 1.39f),
          edge((model == 2 ? .42f : model == 1 ? 1.16f : .91f) * (.2f + .8f * tone)),
          energy(.26f + .74f * hammer) {}

    // sin(3x) from sin(x). This partial is gone before its source reaches
    // the upper fade. A bend can move it back in with continuous phase.
    static float triple(float wave, float step) noexcept
    {
        return wave * (3.f - 4.f * wave * wave) * std::clamp((.48f - step) * 10.f, 0.f, 1.f);
    }

    float strike(float seconds, float step, float noise, float soundboard,
                 float second, float third, float fifth, float decay, float force) const noexcept
    {
        if (seconds >= .84f) return 0.f;
        const float tail = std::min(1.f,(.84f - seconds) * 6.25f);
        const float ring = decay * decay;
        const float upper = ring * ring;
        const float tap = upper * upper;
        // The felt hammer favours the board. A bright upright excites
        // more of the upper string, especially in the first 100 ms.
        const float spectrum = .158f * triple(second, 6.009f * step)
            - .113f * upper * triple(third, 9.033f * step)
            - .064f * tap * triple(fifth, 15.093f * step);
        return noise * contact + tail * energy * force *
            (soundboard * wood * tap * tap + edge * ring * spectrum);
    }
};

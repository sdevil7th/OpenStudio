// Isolated classic piano contact math. No JUCE, audio device or files.
#include "../../Source/BuiltInPianoTouch.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace
{
void require(bool value, const char* why)
{
    if (value) return;
    std::fprintf(stderr, "Classic piano: %s\n", why);
    std::exit(1);
}

void upperPartials()
{
    // Each upper string uses the sine of a running lower mode, including
    // any phase carried through a pitch change, and fades at its own rate.
    for (int i = 0; i <= 256; ++i)
    {
        const float phase = 6.28318530718f * i / 256.f;
        const float wave = std::sin(phase);
        const float upper = std::sin(3.f * phase);
        require(std::abs(BuiltInPianoTouch::triple(wave, .3f) - upper) < 3.e-6f, "lost phase");
        require(std::abs(BuiltInPianoTouch::triple(wave, .43f) - .5f*upper) < 3.e-6f, "fade shifted");
        require(BuiltInPianoTouch::triple(wave, .48f) == 0.f, "upper mode folded at cutoff");
    }
}

void models()
{
    const BuiltInPianoTouch studio(0, .58f, .42f), bright(1, .8f, .65f), felt(2, .32f, .2f);
    // Isolate the pitched contribution from hammer noise and soundboard.
    const auto string = [](const BuiltInPianoTouch& voice, float age, float force)
    {
        return voice.strike(age, .01f, 0, 0, .5f, 0, 0, std::exp(-age/.42f), force);
    };
    const auto middle = string(studio, .075f, 1);
    require(string(bright, .075f, 1) > middle && middle > string(felt, .075f, 1),
            "model no longer shapes upper string excitation");
    require(middle > string(studio, .26f, 1) && string(studio, .26f, 1) > 0, "invalid decay");
    require(string(studio, .075f, .26f) < middle, "soft pedal did not damp upper modes");
    require(string(studio, .84f, 1) == 0, "new excitation outlived its window");
    const auto hammer = [](const BuiltInPianoTouch& voice, float noise, float board)
    {
        return voice.strike(.004f, .01f, noise, board, 0, 0, 0, .99f, 1.f);
    };
    require(hammer(felt, 1, 0) < hammer(studio, 1, 0) && hammer(studio, 1, 0) < hammer(bright, 1, 0),
            "hammer contrasts missing");
    require(hammer(felt, 0, 1) > hammer(bright, 0, 1), "felt board response missing");

    for (const auto& voice : {studio, bright, felt})
    {
        require(voice.strike(.01f, .081f, 0, 0, .5f, -.6f, .9f, .98f, 1.f) == 0,
                "upper partial survived high bend");
        // Keep only the sixth. A single shared cutoff for all three
        // harmonics would fold the ninth and fifteenth here.
        require(voice.strike(.01f, .06f, 0, 0, 0, -.6f, .9f, .98f, 1.f) == 0,
                "intermediate bend passed a folded overtone");
        require(voice.strike(.01f, .06f, 0, 0, .5f, 0, 0, .98f, 1.f) > 0,
                "sixth retired too early");
    }
}
}

int main()
{
    upperPartials();
    models();
}

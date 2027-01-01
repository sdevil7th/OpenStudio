#pragma once
#include "BuiltInEffects2.h"

// Original OpenStudio starting sounds, CC0-1.0. No downloaded samples, models,
// user files or live processors are involved. Only call from a control thread.
// Complete native snapshots retain each instrument's maps and hidden controls.
// Names/values are stable recall identities; new voices must get new names.
namespace OpenStudioInstrumentFactoryPresets
{
// Shared startup trims for the classic factory sounds. Explicit saved
// processor states retain their own output controls.
inline constexpr float classicSynthDb = -15.f;
inline constexpr float classicPianoDb = -15.f;
inline constexpr float classicGuitarDb = -9.f;
inline constexpr float classicKitDb = -11.f;
struct Voice
{
    const char* plugin;
    const char* name;
    const char* category;
    const char* description;
    std::array<float, 8> controls;
    bool studio = false; // Model, tone, vibrato, glide, release, gain, ambient rise, reserved.
};
inline constexpr std::array<Voice, 30> voices {{
    { "OpenStudio Basic Synth", "Factory - Starter Round bass", "Bass", "Short filtered bass with a sub oscillator", { 4, 180, .55f, 100, 850, .35f, .38f, .2f } },
    { "OpenStudio Basic Synth", "Factory - Starter Soft pad", "Pad", "Slow amplitude envelope and a dark low-pass filter", { 450, 600, .8f, 1100, 2300, .45f, .08f, .5f } },
    { "OpenStudio Basic Synth", "Factory - Starter Glass pluck", "Pluck", "Short decay with a low sustain level", { 2, 230, .12f, 160, 6500, .8f, 0, .65f } },
    { "OpenStudio Basic Synth", "Factory - Starter Clear lead", "Lead", "Fast attack and sustained upper register", { 8, 280, .75f, 200, 5200, .68f, .08f, .4f } },
    { "OpenStudio Piano", "Factory - Starter Studio keys", "Keys", "Studio model with expressive velocity and restrained resonance", { .58f, .65f, .42f, 650, .28f, .55f, 0, 1 } },
    { "OpenStudio Piano", "Factory - Starter Felt sketch", "Keys", "Felt model with a softer strike and longer release", { .32f, .7f, .2f, 1000, .32f, .6f, 2, 1 } },
    { "OpenStudio Piano", "Factory - Starter Bright keys", "Keys", "Upright model with a brighter strike", { .8f, .5f, .65f, 500, .18f, .5f, 1, 1 } },
    { "OpenStudio Clean Guitar", "Factory - Starter Clean pick", "Guitar", "Plucked-string engine with automatic string ownership", { 0, .63f, .4f, 240, 1, 2.4f, 0, 0 } },
    { "OpenStudio Clean Guitar", "Factory - Starter Muted pulse", "Guitar", "Short palm-muted plucked-string pulse", { 1, .5f, .35f, 120, 1, .8f, .7f, 0 } },
    { "OpenStudio Clean Guitar", "Factory - Starter Wide chorus", "Guitar", "Clean plucked strings with stereo delay chorus", { 3, .58f, .45f, 350, 1, 3, 0, .22f } },
    { "OpenStudio Drums", "Factory - Starter Studio kit", "Drums", "GM notes, stereo Main output and a short room", { 0, 0, .12f, .75f, .5f, .65f, 0, 1 } },
    { "OpenStudio Drums", "Factory - Starter Electronic kit", "Drums", "Electronic kit with tight hats and little ambience", { 2, -1, .05f, .85f, .7f, .6f, 0, 1 } },
    { "OpenStudio Basic Synth", "Factory - Starter Solo violin", "Strings", "Sustained bow with a gradual vibrato onset", { 1, 0.54f, 0, 58, 220, -5, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter String section", "Strings", "Layered bows with independent tuning and vibrato", { 2, 0.47f, 0.08f, 0, 440, -6, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Pizzicato strings", "Strings", "Short plucked strings with a resonant wooden body", { 3, 0.52f, 0, 0, 310, -4, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Concert flute", "Winds", "Air jet with a breathy onset and pressure-sensitive overtones", { 4, 0.48f, 0.06f, 30, 145, -5, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Tenor sax", "Winds", "Reed attack with a growing edge under pressure", { 5, 0.52f, 0.05f, 45, 140, -6, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Spiccato violin", "Strings", "Detached bouncing bow with a short, accented tail", { 6, 0.59f, 0, 0, 115, -4, 0, 0 }, true },
    { "OpenStudio Clean Guitar", "Factory - Starter Steel acoustic", "Guitars", "Steel strings, pick transients and an acoustic body", { 7, 0.57f, 0, 0, 350, -4, 0, 0 }, true },
    { "OpenStudio Clean Guitar", "Factory - Starter Driven electric", "Guitars", "Overdriven electric guitar with a cabinet response", { 8, 0.56f, 0, 0, 200, -6, 0, 0 }, true },
    { "OpenStudio Clean Guitar", "Factory - Starter Fingerstyle bass", "Bass", "Finger-plucked bass with a rounded attack", { 9, 0.44f, 0, 78, 155, -6, 0, 0 }, true },
    { "OpenStudio Clean Guitar", "Factory - Starter Clean electric", "Guitars", "Picked electric strings with a bright pickup response", { 10, 0.58f, 0, 0, 280, -6, 0, 0 }, true },
    { "OpenStudio Clean Guitar", "Factory - Starter Palm-muted drive", "Guitars", "Damped low strings with amp drive and a tight release", { 11, 0.53f, 0, 0, 100, -3, 0, 0 }, true },
    { "OpenStudio Piano", "Factory - Starter Concert grand", "Keys", "Detuned piano strings with velocity-sensitive hammer attack", { 12, 0.53f, 0, 0, 320, -6, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Analogue poly", "Synth", "Wide detuned oscillators with a warm filter", { 13, 0.49f, 0, 0, 400, -7, 0, 0 }, true },
    { "OpenStudio Drums", "Factory - Starter Acoustic kit", "Drums", "Tuned shells, snare wires and metallic cymbals", { 14, 0.55f, 0, 0, 120, -3, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Analogue lead", "Synth", "Focused lead oscillator with legato portamento", { 15, 0.57f, 0.07f, 105, 195, -6, 0, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Velvet horizon", "Ambient", "Warm strings with a slowly opening analogue layer", { 16, 0.42f, 0.41f, 0, 4400, -6, 900, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Glass aurora", "Ambient", "Airy glass overtones with shifting highlights", { 17, 0.59f, 0.55f, 0, 5100, -6, 550, 0 }, true },
    { "OpenStudio Basic Synth", "Factory - Starter Distant tide", "Ambient", "Low bowed textures with a slow wash of filtered air", { 18, 0.37f, 0.47f, 0, 6200, -7, 1450, 0 }, true }
}};
inline const Voice* find(const juce::String& plugin, const juce::String& name)
{
    for (const auto& voice : voices)
        if (plugin == voice.plugin && name == voice.name) return &voice;
    return nullptr;
}
inline juce::var metadata(const Voice& voice)
{
    auto* result = new juce::DynamicObject();
    result->setProperty("category", voice.category);
    result->setProperty("description", voice.description);
    result->setProperty("license", "CC0-1.0");
    result->setProperty("author", "OpenStudio");
    return juce::var(result);
}
inline bool buildState(const juce::String& plugin, const juce::String& name, juce::MemoryBlock& state)
{
    const auto* voice = find(plugin, name);
    if (voice == nullptr) return false;
    const auto& c = voice->controls;
    if (voice->studio)
    {
        const auto capture = [&](auto instrument)
        {
            instrument->studio.model = static_cast<int>(c[0]);
            instrument->studio.colour = c[1];
            instrument->studio.vibrato = c[2];
            instrument->studio.glide = c[3];
            instrument->studio.releaseMs = c[4];
            instrument->outputGain = c[5];
            if (c[0]>=16) instrument->studio.attackMs = c[6];
            instrument->getStateInformation(state);
        };
        if (plugin == "OpenStudio Basic Synth") capture(std::make_unique<OpenStudioBasicSynthInstrument>());
        else if (plugin == "OpenStudio Piano") capture(std::make_unique<OpenStudioPianoInstrument>());
        else if (plugin == "OpenStudio Clean Guitar") capture(std::make_unique<OpenStudioCleanGuitarInstrument>());
        else if (plugin == "OpenStudio Drums") capture(std::make_unique<OpenStudioDrumInstrument>());
        else return false;
        return state.getSize() > 0;
    }
    if (plugin == "OpenStudio Basic Synth")
    {
        auto p = std::make_unique<OpenStudioBasicSynthInstrument>();
        p->attackMs = c[0]; p->decayMs = c[1]; p->sustain = c[2]; p->releaseMs = c[3];
        p->filterCutoff = c[4]; p->brightness = c[5]; p->subLevel = c[6]; p->oscillatorBlend = c[7];
        p->noiseLevel = 0; p->outputGain = classicSynthDb;
        p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Piano")
    {
        auto p = std::make_unique<OpenStudioPianoInstrument>();
        p->tone = c[0]; p->body = c[1]; p->hammer = c[2]; p->releaseMs = c[3];
        p->resonance = c[4]; p->stereoWidth = c[5]; p->model = c[6]; p->performanceMode = c[7];
        p->outputGain = classicPianoDb; p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Clean Guitar")
    {
        auto p = std::make_unique<OpenStudioCleanGuitarInstrument>();
        p->model = c[0]; p->tone = c[1]; p->body = c[2]; p->releaseMs = c[3];
        p->stringEngine = c[4]; p->stringDecay = c[5]; p->palmMute = c[6]; p->chorusMix = c[7];
        p->stringMode = 0; p->outputGain = classicGuitarDb; p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Drums")
    {
        auto p = std::make_unique<OpenStudioDrumInstrument>();
        p->kit = c[0]; p->tuning = c[1]; p->ambience = c[2]; p->hihatTightness = c[3];
        p->punch = c[4]; p->stereoWidth = c[5]; p->velocityCurve = c[6]; p->articulationEngine = c[7];
        p->outputGain = classicKitDb; p->getStateInformation(state);
    }
    return state.getSize() > 0;
}
}

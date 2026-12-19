#pragma once
#include "BuiltInEffects2.h"

// Original OpenStudio starting sounds, CC0-1.0. No downloaded samples, models,
// user files or live processors are involved. Only call from a control thread.
// Complete native snapshots retain each instrument's maps and hidden controls.
// Names/values are stable recall identities; new voices must get new names.
namespace OpenStudioInstrumentFactoryPresets
{
struct Voice
{
    const char* plugin;
    const char* name;
    const char* category;
    const char* description;
    std::array<float, 8> controls;
};
inline constexpr std::array<Voice, 12> voices {{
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
    { "OpenStudio Drums", "Factory - Starter Electronic kit", "Drums", "Electronic kit with tight hats and little ambience", { 2, -1, .05f, .85f, .7f, .6f, 0, 1 } }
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
    if (plugin == "OpenStudio Basic Synth")
    {
        auto p = std::make_unique<OpenStudioBasicSynthInstrument>();
        p->attackMs = c[0]; p->decayMs = c[1]; p->sustain = c[2]; p->releaseMs = c[3];
        p->filterCutoff = c[4]; p->brightness = c[5]; p->subLevel = c[6]; p->oscillatorBlend = c[7];
        p->noiseLevel = 0; p->outputGain = -20;
        p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Piano")
    {
        auto p = std::make_unique<OpenStudioPianoInstrument>();
        p->tone = c[0]; p->body = c[1]; p->hammer = c[2]; p->releaseMs = c[3];
        p->resonance = c[4]; p->stereoWidth = c[5]; p->model = c[6]; p->performanceMode = c[7];
        p->outputGain = -20; p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Clean Guitar")
    {
        auto p = std::make_unique<OpenStudioCleanGuitarInstrument>();
        p->model = c[0]; p->tone = c[1]; p->body = c[2]; p->releaseMs = c[3];
        p->stringEngine = c[4]; p->stringDecay = c[5]; p->palmMute = c[6]; p->chorusMix = c[7];
        p->stringMode = 0; p->outputGain = -20; p->getStateInformation(state);
    }
    else if (plugin == "OpenStudio Drums")
    {
        auto p = std::make_unique<OpenStudioDrumInstrument>();
        p->kit = c[0]; p->tuning = c[1]; p->ambience = c[2]; p->hihatTightness = c[3];
        p->punch = c[4]; p->stereoWidth = c[5]; p->velocityCurve = c[6]; p->articulationEngine = c[7];
        p->outputGain = -16; p->getStateInformation(state);
    }
    return state.getSize() > 0;
}
}

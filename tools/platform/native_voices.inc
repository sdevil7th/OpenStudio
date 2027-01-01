// Included only by the private offline QA binary, never by the application.
void voiceRoundTrip(AudioEngine& engine, const File& root, const String& command)
{
    const auto parts = StringArray::fromTokens(command, "-", "");
    const bool appleFX = parts.size() == 4 && parts[2] == "au";
    require(parts.size() == 3 || appleFX, "voice arguments");
    const auto voice = parts[1], mode = parts[parts.size() - 1];
    const bool prepare = mode == "prepare";
    require(prepare || mode == "recall" || mode == "reopen", "voice mode");
    const StringArray names { "synth", "piano", "drums", "dls", "sampler" };
    const int index = names.indexOf(voice);
    require(index >= 0, "unknown voice");
    const String id = "keys";
    require(engine.addTrack(id, "instrument") == id, "add instrument");
    auto data = JSON::parse(prepare
        ? String(R"({"version":"1.2.0","tempo":120,"timeSignature":{"numerator":4,"denominator":4},
          "mediaPathMode":"project-relative-v1","tracks":[{"id":"keys","type":"instrument","name":"Keys",
          "clips":[],"midiClips":[],"trackFXPaths":[],"trackFXBypassed":[],"trackFXStates":[]}]})")
        : root.getChildFile(mode + ".osproj").loadFileAsString());
    auto track = data["tracks"][0];
    require(track["id"].toString() == id && track["type"].toString() == "instrument", "wrong track");
    if (index < 3)
    {
        if (prepare) track.getDynamicObject()->setProperty("builtInInstrument", voice);
        require(track["builtInInstrument"].toString() == voice, "changed built-in");
        require(engine.setBuiltInPluginParam(id, "instrument", -1, "instrumentMode", (float) index), "set voice");
        const auto state = engine.getBuiltInPluginState(id, "instrument", -1);
        const auto selected = state["values"]["instrumentMode"];
        require(!selected.isVoid() && (int)selected == index, "read back selected instrument");
    }
    else
    {
        const String path = index == 3 ? "AudioUnit:Synths/aumu,dls ,appl" : "AudioUnit:Synths/aumu,samp,appl";
        if (prepare) track.getDynamicObject()->setProperty("instrumentPlugin", path);
        require(track["instrumentPlugin"].toString() == path && engine.loadInstrument(id, path), "load Apple instrument");
        if (prepare) {
            const int parameter = index == 3 ? 1 : 0;
            const auto before = engine.getPluginParameters(id, -1, false)[parameter]["value"];
            require(!before.isVoid() && engine.setPluginParameter(id, -1, false, parameter, 0.68f)
                    && std::abs((float)engine.getPluginParameters(id, -1, false)[parameter]["value"]
                                - (float)before) > 0.01f, "change Apple instrument level");
        }
        else require(engine.setInstrumentState(id, track["instrumentState"].toString()), "restore Apple instrument");
    }
    // Keep AU-specific checks opt-in. The regular Mac host can run both built-ins.
    const auto effects = appleFX
        ? StringArray { "AudioUnit:Effects/aufx,hpas,appl", "AudioUnit:Effects/aufx,lpas,appl" }
        : StringArray { "OpenStudio Gain Phase", "OpenStudio Graphic EQ" };
    Array<var> controls;
    for (int slot = 0; slot < effects.size(); ++slot)
    {
        const auto path = effects[slot];
        if (prepare) {
            track["trackFXPaths"].getArray()->add(path);
            track["trackFXBypassed"].getArray()->add(false);
            track["trackFXStates"].getArray()->add("");
        }
        require(track["trackFXPaths"][slot].toString() == path && !(bool)track["trackFXBypassed"][slot]
                && (appleFX ? engine.addTrackFX(id, path, false) : engine.addTrackBuiltInFX(id, path, false)),
                "load ordered effect");
        if (!appleFX)
        {
            const String key = slot == 0 ? "gain" : "geq4";
            const float value = slot == 0 ? -6.0f : 4.0f;
            if (prepare)
                require(engine.setBuiltInPluginParam(id, "track", slot, key, value), "change built-in effect");
            else
                require(engine.setPluginState(id, slot, false, track["trackFXStates"][slot].toString()), "recall effect");
            const auto state = engine.getBuiltInPluginState(id, "track", slot);
            require((float)state["values"][Identifier(key)] == value, "unexpected built-in control");
        }
        else if (prepare)
        {
            const auto before = engine.getPluginParameters(id, slot, false);
            require(before.size() > 0, "no Apple parameters");
            const float value = slot == 0 ? 0.01f : 0.36f;
            require(engine.setPluginParameter(id, slot, false, (int) before[0]["index"], value), "set cutoff");
            require(std::abs((float)engine.getPluginParameters(id, slot, false)[0]["value"]
                         - (float)before[0]["value"]) > 0.00001f, "default cutoff");
        }
        else require(engine.setPluginState(id, slot, false, track["trackFXStates"][slot].toString()), "recall cutoff");
        controls.add(engine.getPluginParameters(id, slot, false));
    }
    controls.add(engine.getPluginParameters(id, -1, false));
    save(root.getChildFile(mode + ".json"), controls);
    if (!prepare)
    {
        const auto clips = track["midiClips"];
        require(clips.size() == 1 && clips[0]["events"].size() == 2 && ! (bool) clips[0]["muted"], "note data");
        engine.setTrackMIDIClips(id, JSON::toString(clips));
        for (bool bypass : { false, true })
        {
            for (int slot = 0; slot < effects.size(); ++slot) engine.bypassTrackFX(id, slot, bypass);
            const auto dest = root.getChildFile(mode + (bypass ? "-bypass.wav" : "-active.wav"));
            require(!dest.exists() && engine.renderProject("master", 0, 1, dest.getFullPathName(), "wav", 48000, 24, 2,
                                                            false, false, 0.0), "instrument render");
        }
        for (int slot = 0; slot < effects.size(); ++slot) engine.bypassTrackFX(id, slot, false);
        require(engine.getDeviceManager().getCurrentAudioDevice() == nullptr, "opened audio device");
    }
    if (mode != "reopen")
    {
        if (index >= 3) {
            auto state = engine.getInstrumentState(id);
            require(state.isNotEmpty(), "empty Apple instrument state");
            track.getDynamicObject()->setProperty("instrumentState", state);
        }
        for (int slot = 0; slot < effects.size(); ++slot)
        {
            auto state = engine.getPluginState(id, slot, false);
            require(state.isNotEmpty(), "empty effect state");
            track["trackFXStates"].getArray()->set(slot, state);
        }
        save(root.getChildFile(prepare ? "template.osproj" : "reopen.osproj"), data);
    }
}

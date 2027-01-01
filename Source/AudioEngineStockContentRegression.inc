// Included after the native preset library helpers, so fixture storage stays
// isolated from the user's library. No app window or audio device is opened.
juce::var AudioEngine::runStockContentRegression()
{
    ScopedBuiltInPresetTestDirectories isolatedPresetStorage;
    juce::ignoreUnused(isolatedPresetStorage);
    auto* report = new juce::DynamicObject();
    juce::Array<juce::var> checks, strikeLevels, factoryChords;
    bool passed = true;
    const auto check = [&] (const juce::String& id, bool ok)
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("id", id); result->setProperty("pass", ok);
        checks.add(juce::var(result)); passed = passed && ok;
    };
    int index = 0;
    for (const auto& voice : OpenStudioInstrumentFactoryPresets::voices)
    {
        const auto prefix = "stock_" + juce::String(index++) + "_";
        const auto encoded = getBuiltInFXPresetData(voice.plugin, voice.name, true);
        juce::MemoryBlock bytes;
        const bool decoded = bytes.fromBase64Encoding(encoded) && bytes.getSize() > 0;
        auto processor = createBuiltInEffect(voice.plugin);
        check(prefix + "factory_identity", decoded && processor != nullptr && processor->getName() == voice.plugin);
        if (! decoded || processor == nullptr) continue;
        processor->setStateInformation(bytes.getData(), static_cast<int>(bytes.getSize()));
        juce::MemoryBlock recalled;
        processor->getStateInformation(recalled);
        check(prefix + "complete_state_roundtrip", bytes == recalled);
        bool listed = false;
        const auto entries = getBuiltInFXPresets(voice.plugin);
        if (const auto* array = entries.getArray())
            for (const auto& entry : *array)
                listed = listed || (entry["name"].toString() == voice.name && static_cast<bool>(entry["factory"]));
        check(prefix + "listed_in_editor", listed);
        processor->prepareToPlay(48000, 128);
        juce::AudioBuffer<float> buffer(juce::jmax(2, processor->getTotalNumOutputChannels()), 128);
        bool finite = true;
        double energy = 0;
        for (int block = 0; block < 188; ++block)
        {
            buffer.clear();
            juce::MidiBuffer midi;
            if (block == 0) midi.addEvent(juce::MidiMessage::noteOn(1, juce::String(voice.category) == "Drums" ? 36 : 60, static_cast<juce::uint8>(90)), 0);
            if (block == 94) midi.addEvent(juce::MidiMessage::allNotesOff(1), 0);
            processor->processBlock(buffer, midi);
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < buffer.getNumSamples(); ++sample)
                {
                    const auto value = buffer.getSample(channel, sample);
                    finite = finite && std::isfinite(value);
                    energy += static_cast<double>(value) * value;
                }
        }
        check(prefix + "finite_nonsilent_output", finite && energy > 1.0e-9);
        processor->releaseResources();

        // Exercise recalled processors directly. Use a fresh instance at
        // each pitch so no pedal, random seed or effect tail carries over.
        // RMS and peak are diagnostic. They do not grade musical quality.
        const bool drum = juce::String(voice.category) == "Drums";
        bool sweepOk = true;
        for (const int key : drum ? std::array<int, 3>{36, 38, 46} : std::array<int, 3>{40, 60, 84})
            for (const int velocity : {48, 112})
            {
                auto strike = createBuiltInEffect(voice.plugin);
                if (strike == nullptr) { sweepOk = false; continue; }
                strike->setStateInformation(bytes.getData(), static_cast<int>(bytes.getSize()));
                strike->prepareToPlay(48000, 128);
                double squares = 0, peak = 0;
                constexpr int blocks = 188;
                for (int block = 0; block < blocks; ++block)
                {
                    buffer.clear();
                    juce::MidiBuffer midi;
                    if (block == 0)
                        midi.addEvent(juce::MidiMessage::noteOn(1, key, static_cast<juce::uint8>(velocity)), 0);
                    strike->processBlock(buffer, midi);
                    for (int channel = 0; channel < 2; ++channel)
                        for (int frame = 0; frame < buffer.getNumSamples(); ++frame)
                        {
                            const double sample = buffer.getSample(channel, frame);
                            squares += sample * sample;
                            peak = std::max(peak, std::abs(sample));
                        }
                }
                strike->releaseResources();
                const bool valid = std::isfinite(squares) && squares > 1.e-12 && peak <= 1.0;
                sweepOk = sweepOk && valid;
                auto* row = new juce::DynamicObject();
                row->setProperty("name", voice.name);
                row->setProperty("note", key);
                row->setProperty("velocity", velocity);
                row->setProperty("peak", std::isfinite(peak) ? peak : -1.);
                row->setProperty("rms", std::isfinite(squares) ? std::sqrt(squares / (blocks * 256.)) : -1.);
                strikeLevels.add(juce::var(row));
            }
        check(prefix + "isolated_strikes", sweepOk);
        if (! voice.studio)
        {
            // Isolated six-key chord (or simultaneous kit strikes) at the
            // new starting trims. Don't hide excessive output with a mixer.
            processor->prepareToPlay(48000, 128);
            double peak = 0;
            bool valid = true;
            for (int block = 0; block < 375; ++block)
            {
                buffer.clear();
                juce::MidiBuffer midi;
                if (block == 0)
                    for (const int key : drum ? std::array<int,6>{36, 38, 41, 44, 49, 51}
                                              : std::array<int,6>{40, 47, 52, 56, 59, 64})
                        midi.addEvent(juce::MidiMessage::noteOn(1, key, static_cast<juce::uint8>(127)), 0);
                processor->processBlock(buffer, midi);
                for (int channel = 0; channel < 2; ++channel)
                    for (int frame = 0; frame < buffer.getNumSamples(); ++frame)
                    {
                        const float sample = buffer.getSample(channel, frame);
                        valid = valid && std::isfinite(sample);
                        peak = std::max(peak, std::abs(static_cast<double>(sample)));
                    }
            }
            processor->releaseResources();
            // This is the measured post-instrument bus. Keep margin below its 0.96 limiter.
            check(prefix + "six_attacks", valid && peak > 0. && peak < .90);
            auto* row = new juce::DynamicObject();
            row->setProperty("name", voice.name);
            row->setProperty("peak", valid ? peak : -1.);
            factoryChords.add(juce::var(row));
        }
        if (voice.studio)
        {
            // Exercise the actual JUCE adapter at block boundaries. The onset,
            // bend and panic belong to channel 2. A panic on channel 1 must
            // neither kill this attack nor leak into the next rate change.
            for (const int rate : {44100,48000,96000,384000})
            {
                const int model = static_cast<int>(voice.controls[0]);
                const int key = model == 14 ? 49 : 60;
                const bool wide = model == 2 || model == 12 || model == 13 || model == 14 || model >= 16;
                processor->prepareToPlay(rate,128);
                bool ok = true;
                double leftEnergy = 0, rightEnergy = 0, sideEnergy = 0, onset = 0, beforePanic = 0;
                for (int block = 0; block < 16; ++block)
                {
                    buffer.clear();
                    juce::MidiBuffer midi;
                    if (block == 0) midi.addEvent(juce::MidiMessage::noteOn(2,key,juce::uint8(115)),83);
                    if (block == 1) midi.addEvent(juce::MidiMessage::allSoundOff(1),0);
                    if (block == 3) midi.addEvent(juce::MidiMessage::pitchWheel(2,16383),16);
                    if (block == 5) midi.addEvent(juce::MidiMessage::controllerEvent(2,74,120),64);
                    if (block == 13) midi.addEvent(juce::MidiMessage::allSoundOff(2),101);
                    processor->processBlock(buffer,midi);
                    for (int i=0;i<128;++i)
                    {
                        const double l = buffer.getSample(0,i), r = buffer.getSample(1,i);
                        ok = ok && std::isfinite(l) && std::isfinite(r) && std::abs(l)<=1 && std::abs(r)<=1;
                        if ((block==0 && i<83) || block>13 || (block==13 && i>=101)) ok = ok && l==0 && r==0;
                        if (block==0 && i>=83) onset += l*l+r*r;
                        if (block==13 && i<101) beforePanic += l*l+r*r;
                        if (block>=1 && block<13)
                        {
                            leftEnergy += l*l;
                            rightEnergy += r*r;
                            sideEnergy += (l-r)*(l-r);
                        }
                    }
                }
                check(prefix+"studio_midi_at_"+juce::String(rate),ok && leftEnergy > 1.e-12
                    && rightEnergy > 1.e-12 && onset > 0 && beforePanic > 0 && (wide ? sideEnergy > 0 : sideEnergy == 0));
                processor->releaseResources();
            }
        }
        const auto copyName = "Stock content fixture " + juce::String(index);
        check(prefix + "copy_full_state", copyBuiltInFXPreset(voice.plugin, voice.name, copyName)
            && getBuiltInFXPresetData(voice.plugin, copyName) == encoded);
        check(prefix + "factory_immutable", !saveBuiltInFXPresetData(voice.plugin, voice.name, encoded)
            && !deleteBuiltInFXPreset(voice.plugin, voice.name));
        check(prefix + "delete_copy", deleteBuiltInFXPreset(voice.plugin, copyName));
        const auto track = addTrack("stock-content-" + juce::String(index), "midi");
        const bool mounted = addTrackBuiltInFX(track, voice.plugin, false);
        if (voice.studio)
        {
            const auto originalState = getPluginState(track, 0, false);
            const bool inserted = mounted && addTrackBuiltInFX(track, voice.plugin, false, voice.name);
            check(prefix + "initial_voice", inserted && getPluginState(track, 1, false) == encoded);
            check(prefix + "studio_parameter_owner", inserted
                && !setBuiltInPluginParam(track, "track", 1, "studioTone0.1", 1450)
                && !setBuiltInPluginParam(track, "track", 1, "studioModel", 1)
                && getPluginState(track, 1, false) == encoded
                && setBuiltInPluginParam(track, "track", 1, "studioColour", voice.controls[1] < .5f ? .75f : .25f)
                && getPluginState(track, 1, false) != encoded);
            check(prefix + "programmable_default", inserted && originalState.isNotEmpty() && originalState != encoded
                && setBuiltInPluginState(track, "track", 1, "{\"factoryDefault\":true}")
                && getPluginState(track, 1, false) == originalState);
        }
        const bool loaded = mounted && loadBuiltInFXPreset(track, "track", 0, voice.name);
        check(prefix + "native_editor_recall", loaded && getPluginState(track, 0, false) == encoded);
        const auto savedName = copyName + " saved";
        check(prefix + "native_save_recall", loaded && saveBuiltInFXPreset(track, "track", 0, savedName)
            && loadBuiltInFXPreset(track, "track", 0, savedName)
            && getBuiltInFXPresetData(voice.plugin, savedName) == encoded);
        (void) deleteBuiltInFXPreset(voice.plugin, savedName);
        removeTrack(track);
    }
    const auto& voice = OpenStudioInstrumentFactoryPresets::voices[0];
    const auto original = getBuiltInFXPresetData(voice.plugin, voice.name, true);
    const auto other = getBuiltInFXPresetData(voice.plugin, OpenStudioInstrumentFactoryPresets::voices[1].name, true);
    const auto directory = getPersistentBuiltInPresetsDir(voice.plugin);
    juce::MemoryBlock shadow;
    shadow.fromBase64Encoding(other);
    const auto file = directory.getChildFile(juce::String(voice.name) + ".ospreset");
    check("stock_user_shadow_fixture", directory.createDirectory().wasOk() && file.replaceWithData(shadow.getData(), shadow.getSize()));
    check("stock_user_priority_and_factory_only", original != other && getBuiltInFXPresetData(voice.plugin, voice.name) == other
        && getBuiltInFXPresetData(voice.plugin, voice.name, true) == original);
    check("stock_unknown_factory_rejected", getBuiltInFXPresetData("OpenStudio Basic Synth", "Unknown", true).isEmpty());
    check("stock_content_keeps_hardware_closed", deviceStartupMode == DeviceStartup::offline
        && deviceManager.getCurrentAudioDevice() == nullptr && hardwareCallbackRegistrationCount.load() == 0
        && audioDeviceStartCount.load() == 0 && audioCallbackCounter.load() == 0);
    report->setProperty("id", "stock-content"); report->setProperty("pass", passed);
    report->setProperty("strikeLevels", strikeLevels);
    report->setProperty("factoryChords", factoryChords);
    report->setProperty("checks", checks); report->setProperty("audioQuality", "not_asserted");
    return juce::var(report);
}

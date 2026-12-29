// Included after the native preset library helpers, so fixture storage stays
// isolated from the user's library. No app window or audio device is opened.
juce::var AudioEngine::runStockContentRegression()
{
    ScopedBuiltInPresetTestDirectories isolatedPresetStorage;
    juce::ignoreUnused(isolatedPresetStorage);
    auto* report = new juce::DynamicObject();
    juce::Array<juce::var> checks;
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
        const auto copyName = "Stock content fixture " + juce::String(index);
        check(prefix + "copy_full_state", copyBuiltInFXPreset(voice.plugin, voice.name, copyName)
            && getBuiltInFXPresetData(voice.plugin, copyName) == encoded);
        check(prefix + "factory_immutable", !saveBuiltInFXPresetData(voice.plugin, voice.name, encoded)
            && !deleteBuiltInFXPreset(voice.plugin, voice.name));
        check(prefix + "delete_copy", deleteBuiltInFXPreset(voice.plugin, copyName));
        const auto track = addTrack("stock-content-" + juce::String(index), "midi");
        const bool mounted = addTrackBuiltInFX(track, voice.plugin, false);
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
    report->setProperty("checks", checks); report->setProperty("audioQuality", "not_asserted");
    return juce::var(report);
}

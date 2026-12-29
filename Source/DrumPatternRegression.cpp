#include "DrumPatternPreview.h"
#include "BuiltInEffects2.h"
#include "PlaybackEngine.h"
#include "AudioEngine.h"

juce::var DrumPatternPreview::runRegression()
{
    auto* report = new juce::DynamicObject(); juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const juce::String& name, bool pass) {
        auto* item = new juce::DynamicObject(); item->setProperty("name", name); item->setProperty("pass", pass);
        checks.add(item); passed = passed && pass;
    };
    const auto event = [](double time, int note, bool on) -> juce::var {
        auto* value = new juce::DynamicObject(); value->setProperty("timestamp", time); value->setProperty("note", note);
        value->setProperty("channel", 10); value->setProperty("velocity", on ? 100 : 0); value->setProperty("type", on ? "noteOn" : "noteOff"); return value;
    };
    std::atomic<bool> cancelled { false };
    auto source = std::make_shared<OpenStudioDrumInstrument>(); source->pieceOutput[0].store(1); source->kit.store(2);
    juce::MemoryBlock original; source->getStateInformation(original);
    const auto clone = [&] { auto copy = std::make_shared<OpenStudioDrumInstrument>(); copy->setStateInformation(original.getData(), static_cast<int>(original.getSize())); return copy; };
    auto* object = new juce::DynamicObject(); juce::var request(object); object->setProperty("duration", .5);
    object->setProperty("events", juce::Array<juce::var> { event(.1, 36, true), event(.2, 36, false), event(.25, 38, true), event(.35, 38, false) });
    const auto result = render(clone(), request, cancelled);
    check("stock_drum_pattern_render", static_cast<bool>(result["success"]));
    const juce::File file(result["filePath"].toString());
    juce::AudioFormatManager formats; formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(file.existsAsFile() ? formats.createReaderFor(file) : nullptr);
    const bool geometry = reader && reader->sampleRate == 48000 && reader->numChannels == 2 && reader->lengthInSamples == 216000 && reader->usesFloatingPointData;
    check("stereo_float_48k_duration_and_bounded_tail", geometry && static_cast<bool>(result["tailTruncated"]));
    juce::AudioBuffer<float> audio(2, geometry ? 216000 : 1); audio.clear();
    if (geometry) reader->read(&audio, 0, audio.getNumSamples(), 0, true, true);
    bool finite = true;
    for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < audio.getNumSamples(); ++i) finite = finite && std::isfinite(audio.getSample(ch, i));
    check("finite_and_peak_bounded", geometry && finite && audio.getMagnitude(0, audio.getNumSamples()) <= .250001f);
    check("nonempty_after_first_scheduled_hit", geometry && audio.getMagnitude(4800, 19200) > .0001f);
    check("silent_before_first_hit", geometry && audio.getMagnitude(0, 4800) == 0);
    check("faded_preview_end", geometry && audio.getMagnitude(audio.getNumSamples() - 1, 1) < .0001f);
    juce::MemoryBlock after; source->getStateInformation(after);
    check("source_configuration_and_exclusive_route_unchanged", after == original && source->pieceOutput[0].load() == 1);
    if (geometry)
    {
        PlaybackEngine playback; playback.addClip(file, 0, 4.5, "drums", 0, 0, 0, 0, "preview");
        juce::AudioBuffer<float> block(2, 128); float maximumError = 0;
        for (int start = 0; start < 216000; start += 128)
        {
            const int count = juce::jmin(128, 216000 - start); block.clear();
            playback.fillTrackBuffer("drums", block, static_cast<double>(start) / 48000, count, 48000);
            for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < count; ++i) maximumError = juce::jmax(maximumError, std::abs(block.getSample(ch, i) - audio.getSample(ch, start + i)));
        }
        check("rendered_preview_playback_reader_parity", maximumError < .00001f);
    }
    else check("rendered_preview_playback_reader_parity", false);
    reader.reset(); check("owned_preview_cleanup", discard(file.getFullPathName()) && !file.existsAsFile());
    check("cleanup_rejects_unowned_source", !discard(juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("source.wav").getFullPathName()));
    cancelled.store(true); check("cancelled_render_has_no_artifact", static_cast<bool>(render(clone(), request, cancelled)["cancelled"])); cancelled.store(false);
    object->setProperty("duration", 61); check("long_phrase_rejected", !static_cast<bool>(render(clone(), request, cancelled)["success"]));
    object->setProperty("duration", .5); auto bad = event(-.1, 36, true); object->setProperty("events", juce::Array<juce::var> { bad });
    check("invalid_midi_time_rejected", !static_cast<bool>(render(clone(), request, cancelled)["success"]));
    object->setProperty("events", juce::Array<juce::var>()); check("empty_pattern_rejected", !static_cast<bool>(render(clone(), request, cancelled)["success"]));
    check("missing_instrument_rejected", !static_cast<bool>(render({}, request, cancelled)["success"]));
    {
        // Qualify the same route/identity snapshot entry point used by the
        // bridge, without opening an audio device or any application window.
        auto engine = std::make_unique<AudioEngine>(AudioEngine::DeviceStartup::offline);
        const auto track = engine->addTrack("drum-pattern-regression", "instrument");
        const bool added = engine->addTrackBuiltInFX(track, "OpenStudio Basic Synth") && engine->addTrackBuiltInFX(track, "OpenStudio Drums");
        const auto schema = engine->getBuiltInPluginSchema(track, "track", 1);
        const auto identity = schema["instanceId"].toString();
        auto snapshot = engine->snapshotDrumPatternInstrument(track, 1, identity);
        check("native_route_resolves_full_stock_instrument", added && identity.isNotEmpty() && dynamic_cast<OpenStudioDrumInstrument*>(snapshot.get()) != nullptr);
        const auto sourceState = juce::JSON::toString(engine->getBuiltInPluginState(track, "track", 1));
        if (auto* copy = dynamic_cast<OpenStudioDrumInstrument*>(snapshot.get())) { copy->kit.store(2); copy->pieceOutput[0].store(8); }
        check("native_snapshot_does_not_mutate_track_instrument", sourceState == juce::JSON::toString(engine->getBuiltInPluginState(track, "track", 1)));
        engine->reorderTrackFX(track, 1, 0);
        check("instrument_identity_survives_fx_reorder", engine->snapshotDrumPatternInstrument(track, 1, identity) != nullptr);
        check("empty_or_stale_identity_rejected", !engine->snapshotDrumPatternInstrument(track, 0, {}) && !engine->snapshotDrumPatternInstrument(track, 0, "retired"));
        engine->removeTrack(track);
        check("deleted_track_cannot_be_auditioned", !engine->snapshotDrumPatternInstrument(track, 0, identity));
    }
    report->setProperty("checks", checks); report->setProperty("overallPass", passed); report->setProperty("subjectiveAudioQuality", "not_asserted");
    return report;
}

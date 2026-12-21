#include "AudioEngine.h"
#include <array>
#include <algorithm>
#include <vector>

// Consumes a fixture produced by the frontend composition integration test.
// No device, plugin editor or app window is opened by this entry point.
juce::var AudioEngine::runCompositionMIDIRegression(const juce::File& fixture)
{
    auto* report = new juce::DynamicObject(); juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const juce::String& name, bool pass) { auto* value = new juce::DynamicObject(); value->setProperty("name", name); value->setProperty("pass", pass); checks.add(value); passed = passed && pass; };
    const auto job = juce::JSON::parse(fixture.loadFileAsString());
    const auto* tracks = job["tracks"].getArray(); const auto* expected = job["expected"].getArray();
    if (!tracks || tracks->size() != 1 || !expected || expected->isEmpty()) { check("frontend_fixture_present", false); report->setProperty("checks", checks); report->setProperty("overallPass", false); return report; }
    check("frontend_fixture_present", true);
    const auto same = [](const juce::MidiMessage& message, const juce::var& bytes) {
        const auto* values = bytes.getArray(); if (!values || message.getRawDataSize() != values->size()) return false;
        for (int i = 0; i < values->size(); ++i) if (message.getRawData()[i] != static_cast<int>((*values)[i])) return false;
        return true;
    };
    const auto trackId = addTrack("composition-contract-fixture", "midi");
    const auto clips = tracks->getFirst()["clips"];
    setTrackMIDIClips(trackId, juce::JSON::toString(clips));
    const auto found = trackMap.find(trackId); TrackProcessor* track = found == trackMap.end() ? nullptr : found->second;
    check("native_track_created", track != nullptr);
    const auto snapshot = track ? track->getScheduledMIDIClipSnapshot() : std::vector<TrackProcessor::ScheduledMIDIClip>();
    bool sourceParity = snapshot.size() == 1 && snapshot[0].events.size() == static_cast<size_t>(expected->size());
    if (sourceParity) for (int i = 0; i < expected->size(); ++i) {
        const auto& event = snapshot[0].events[static_cast<size_t>(i)]; const auto& want = (*expected)[i];
        sourceParity = sourceParity && same(event.message, want["bytes"]) && std::abs(snapshot[0].startTime + event.timestampSeconds - static_cast<double>(want["time"])) < 1e-8;
    }
    check("bridge_schedule_preserves_wire_bytes_time_and_order", sourceParity);
    constexpr double rate = 48000; constexpr int blockSize = 512;
    struct Observed { double time; juce::MidiMessage message; };
    std::vector<Observed> observed;
    if (track && !snapshot.empty()) {
        const auto limit = snapshot[0].startTime + snapshot[0].duration + .1;
        for (int cursor = 0; static_cast<double>(cursor) / rate < limit; cursor += blockSize) {
            juce::MidiBuffer midi; track->buildMidiBuffer(midi, static_cast<double>(cursor) / rate, blockSize, rate, true);
            for (const auto metadata : midi) observed.push_back({ (cursor + metadata.samplePosition) / rate, metadata.getMessage() });
        }
    }
    bool scheduled = true; size_t search = 0;
    for (const auto& want : *expected) {
        bool matched = false;
        for (; search < observed.size(); ++search) if (same(observed[search].message, want["bytes"]) && std::abs(observed[search].time - static_cast<double>(want["time"])) <= 1.01 / rate) { matched = true; ++search; break; }
        scheduled = scheduled && matched;
    }
    check("callback_schedules_every_composed_event_in_order", scheduled);
    std::array<int, 16 * 128> held {};
    bool expression = false, pressure = false, slide = false, keyswitch = false;
    for (const auto& item : observed) {
        const auto& message = item.message; const int channel = message.getChannel();
        if (channel < 1 || channel > 16) continue;
        if (message.isNoteOn()) { ++held[static_cast<size_t>((channel - 1) * 128 + message.getNoteNumber())]; keyswitch = keyswitch || message.getNoteNumber() == 25; }
        if (message.isNoteOff()) --held[static_cast<size_t>((channel - 1) * 128 + message.getNoteNumber())];
        expression = expression || (channel == 2 && message.isPitchWheel());
        pressure = pressure || (channel == 2 && message.isChannelPressure());
        slide = slide || (channel == 2 && message.isController() && message.getControllerNumber() == 74);
    }
    check("channel_expression_and_keyswitch_reach_callback", expression && pressure && slide && keyswitch);
    check("all_composed_note_pairs_release", std::all_of(held.begin(), held.end(), [](int value) { return value == 0; }));
    const auto output = juce::File::getSpecialLocation(juce::File::tempDirectory).getNonexistentChildFile("openstudio-composition-contract", ".mid");
    const bool written = exportProjectMIDI(output.getFullPathName(), job["tracks"], static_cast<double>(job["tempo"]));
    check("standard_midi_file_exported", written);
    juce::MidiFile midiFile; auto input = output.createInputStream();
    const bool read = input && midiFile.readFrom(*input); input.reset();
    check("export_file_readable", read);
    bool fileParity = read; std::vector<Observed> exported;
    if (read) {
        midiFile.convertTimestampTicksToSeconds();
        for (int index = 0; index < midiFile.getNumTracks(); ++index) for (int i = 0; i < midiFile.getTrack(index)->getNumEvents(); ++i) {
            const auto& message = midiFile.getTrack(index)->getEventPointer(i)->message;
            if (!message.isMetaEvent()) exported.push_back({ message.getTimeStamp(), message });
        }
        fileParity = exported.size() == static_cast<size_t>(expected->size());
        if (fileParity) for (int i = 0; i < expected->size(); ++i) fileParity = fileParity && same(exported[static_cast<size_t>(i)].message, (*expected)[i]["bytes"])
            && std::abs(exported[static_cast<size_t>(i)].time - static_cast<double>((*expected)[i]["time"])) < .0001;
    }
    check("export_preserves_all_wire_events_and_musical_timing", fileParity);
    removeTrack(trackId); check("fixture_media_cleaned", output.deleteFile());
    report->setProperty("checks", checks); report->setProperty("overallPass", passed); report->setProperty("subjectiveAudioQuality", "not_asserted"); return report;
}

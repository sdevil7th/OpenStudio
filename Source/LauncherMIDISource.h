#pragma once
#include "TrackProcessor.h"

struct LauncherMIDISource
{
    struct Event { double beat = 0; juce::MidiMessage message; };
    std::vector<Event> events;
    std::shared_ptr<TrackProcessor::ScheduledMIDISnapshot> schedule;
    unsigned channels = 0;
    static bool decode(const juce::var& event, juce::MidiMessage& message)
    {
        const auto integer = [](const juce::var& v, int low, int high) { return (v.isInt() || v.isInt64()) && static_cast<int>(v) >= low && static_cast<int>(v) <= high; };
        if (!integer(event["channel"], 1, 16)) return false;
        const int channel = static_cast<int>(event["channel"]); const auto type = event["type"].toString();
        if (type == "noteOn" || type == "noteOff" || type == "polyPressure")
        {
            if (!integer(event["note"], 0, 127)) return false; const int note = static_cast<int>(event["note"]);
            const auto velocity = type == "polyPressure" ? event["value"] : type == "noteOff" && event.hasProperty("releaseVelocity") ? event["releaseVelocity"] : event["velocity"];
            if (!integer(velocity, 0, 127)) return false;
            message = type == "polyPressure" ? juce::MidiMessage::aftertouchChange(channel, note, static_cast<int>(velocity))
                : type == "noteOn" ? juce::MidiMessage::noteOn(channel, note, static_cast<juce::uint8>(static_cast<int>(velocity)))
                : juce::MidiMessage::noteOff(channel, note, static_cast<juce::uint8>(static_cast<int>(velocity))); return true;
        }
        if (type == "cc") { if (!integer(event["controller"], 0, 127) || !integer(event["value"], 0, 127)) return false; message = juce::MidiMessage::controllerEvent(channel, static_cast<int>(event["controller"]), static_cast<int>(event["value"])); return true; }
        if (type == "pitchBend") { if (!integer(event["value"], 0, 16383)) return false; message = juce::MidiMessage::pitchWheel(channel, static_cast<int>(event["value"])); return true; }
        if (type == "programChange" || type == "channelPressure") { if (!integer(event["value"], 0, 127)) return false; message = type == "programChange" ? juce::MidiMessage::programChange(channel, static_cast<int>(event["value"])) : juce::MidiMessage::channelPressureChange(channel, static_cast<int>(event["value"])); return true; }
        return false;
    }
    static juce::var encode(const juce::MidiMessage& message, double time)
    {
        auto* object = new juce::DynamicObject(); juce::var result(object); object->setProperty("timestamp", time); object->setProperty("channel", message.getChannel());
        if (message.isNoteOnOrOff()) { object->setProperty("type", message.isNoteOn() ? "noteOn" : "noteOff"); object->setProperty("note", message.getNoteNumber()); object->setProperty("velocity", message.getVelocity()); if (message.isNoteOff()) object->setProperty("releaseVelocity", message.getVelocity()); }
        else if (message.isController()) { object->setProperty("type", "cc"); object->setProperty("controller", message.getControllerNumber()); object->setProperty("value", message.getControllerValue()); }
        else if (message.isPitchWheel()) { object->setProperty("type", "pitchBend"); object->setProperty("value", message.getPitchWheelValue()); }
        else if (message.isProgramChange()) { object->setProperty("type", "programChange"); object->setProperty("value", message.getProgramChangeNumber()); }
        else if (message.isChannelPressure()) { object->setProperty("type", "channelPressure"); object->setProperty("value", message.getChannelPressureValue()); }
        else if (message.isAftertouch()) { object->setProperty("type", "polyPressure"); object->setProperty("note", message.getNoteNumber()); object->setProperty("value", message.getAfterTouchValue()); }
        return result;
    }
    static std::shared_ptr<LauncherMIDISource> prepare(const juce::var& values, double length, juce::String& error)
    {
        if (!values.isArray() || values.size() > 8192) { error = "A MIDI launcher slot supports up to 8,192 events."; return {}; }
        auto result = std::make_shared<LauncherMIDISource>(); std::vector<Event> raw; double origin = 0, previous = -65537;
        for (const auto& value : *values.getArray())
        {
            const double beat = static_cast<double>(value["timestamp"]); juce::MidiMessage message;
            if (!(value["timestamp"].isDouble() || value["timestamp"].isInt() || value["timestamp"].isInt64()) || !std::isfinite(beat) || beat < -65536 || beat > length || beat < previous || !decode(value, message)
                || (message.isNoteOn() && beat >= length)) { error = "Invalid MIDI launcher event, order or beat window."; return {}; }
            previous = beat; origin = juce::jmax(origin, -beat); raw.push_back({beat, message}); result->channels |= 1u << (message.getChannel() - 1);
        }
        std::array<std::array<int,128>,16> held {};
        for (const auto& event : raw) if (event.message.isNoteOnOrOff()) { auto& n = held[static_cast<size_t>(event.message.getChannel()-1)][static_cast<size_t>(event.message.getNoteNumber())]; if (event.message.isNoteOn()) ++n; else if (n > 0) --n; }
        for (int ch = 0; ch < 16; ++ch) for (int note = 0; note < 128; ++note) while (held[static_cast<size_t>(ch)][static_cast<size_t>(note)]-- > 0)
            raw.push_back({length, juce::MidiMessage::noteOff(ch+1,note)});
        if (raw.size() > 8192) { error = "Closing MIDI source notes exceeds the event limit."; return {}; }
        TrackProcessor::ScheduledMIDIClip clip; clip.clipId = "launcher-chase"; clip.duration = origin + length;
        for (const auto& event : raw) clip.events.push_back({event.beat + origin, event.message});
        TrackProcessor::ScheduledMIDISnapshot snapshot({clip}); juce::MidiBuffer chase;
        if (origin > 0) TrackProcessor::appendScheduledMIDIChaseToBuffer(chase, &snapshot, origin, 1.0e9);
        for (const auto value : chase) result->events.push_back({0, value.getMessage()});
        for (const auto& event : raw) if (event.beat >= 0) result->events.push_back(event);
        if (result->events.size() > 8192) { error = "Chased MIDI source exceeds the 8,192-event limit."; return {}; }
        clip.duration = length; clip.events.clear();
        for (const auto& event : result->events) clip.events.push_back({event.beat, event.message});
        result->schedule = std::make_shared<TrackProcessor::ScheduledMIDISnapshot>(std::vector<TrackProcessor::ScheduledMIDIClip>{std::move(clip)});
        return result;
    }
};

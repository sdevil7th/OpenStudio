#pragma once

#include <JuceHeader.h>
#include <array>
#include <cstdint>

// A released MPE finger may still sound under the manager pedal. Restore its
// gesture before its Note On, then restore the new finger independently.
// Keep the latest 32 retained releases (the Studio bank's voice capacity)
// plus one active or pending gesture per member. No per-event storage.
template<class Entry>
class MIDIChaseGestures
{
    struct Position
    {
        std::uint16_t wheel = 8192;
        std::uint8_t pressure = 0, slide = 64;
    };
    struct Finger
    {
        const Entry* onset = nullptr;
        Position position;
        int key = -1;
    };
    std::array<Finger,16> current {};
    std::array<Finger,32> released {};
    std::array<Position,16> previous {};
    std::array<bool,16> restored {};
    size_t next = 0;

    void lift(Finger& finger) noexcept
    {
        if (finger.onset)
        {
            released[next] = finger;
            next = (next+1) % released.size();
        }
        finger = {};
    }
    void send(juce::MidiBuffer& destination, size_t ch, Position value)
    {
        const int channel = static_cast<int>(ch)+1;
        auto& last = previous[ch];
        // Some receivers reset a member on release and others retain the
        // wheel. Replay non-neutral values and explicitly end prior gestures.
        if (value.wheel != 8192 || last.wheel != 8192)
            destination.addEvent(juce::MidiMessage::pitchWheel(channel,value.wheel),0);
        if (value.pressure || last.pressure)
            destination.addEvent(juce::MidiMessage::channelPressureChange(channel,value.pressure),0);
        if (value.slide != 64 || last.slide != 64)
            destination.addEvent(juce::MidiMessage::controllerEvent(channel,74,value.slide),0);
        last = value;
    }

public:
    void clear(size_t ch, bool endKey) noexcept
    {
        if (endKey) current[ch] = {};
        else current[ch].position = {};
    }
    // Observe member key-ups even in an ended clip. Its notes cannot return,
    // but a missing reset here would transpose a later clip's first key.
    bool observe(size_t ch, const juce::MidiMessage& message, const Entry* eligibleOnset) noexcept
    {
        auto& finger = current[ch];
        if (message.isNoteOn())
        {
            if (finger.key >= 0) lift(finger);
            finger.key = message.getNoteNumber();
            finger.onset = eligibleOnset;
        }
        else if (message.isNoteOff())
        {
            if (finger.key == message.getNoteNumber()) lift(finger);
        }
        else if (message.isPitchWheel())
            finger.position.wheel = static_cast<std::uint16_t>(message.getPitchWheelValue());
        else if (message.isChannelPressure())
            finger.position.pressure = static_cast<std::uint8_t>(message.getChannelPressureValue());
        else if (message.isAftertouch())
        {
            if (finger.key == message.getNoteNumber())
                finger.position.pressure = static_cast<std::uint8_t>(message.getAfterTouchValue());
        }
        else if (message.isController() && message.getControllerNumber() == 74)
            finger.position.slide = static_cast<std::uint8_t>(message.getControllerValue());
        else return false;
        return true;
    }
    void beforeNote(juce::MidiBuffer& destination, size_t ch, const Entry& onset)
    {
        if (current[ch].onset == &onset)
        {
            send(destination,ch,current[ch].position);
            restored[ch] = true;
            return;
        }
        for (const auto& finger : released) if (finger.onset == &onset)
        {
            send(destination,ch,finger.position);
            return;
        }
    }
    void pending(juce::MidiBuffer& destination, size_t ch)
    {
        if (!restored[ch]) send(destination,ch,current[ch].position);
    }
};

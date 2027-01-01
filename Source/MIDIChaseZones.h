#pragma once

#include <algorithm>
#include <array>
#include <cstddef>

// The immutable schedule and the seek scan must agree on who held each pedal.
// Only explicit MIDI 1.0 MPE configuration changes ownership. Outside those
// zones, controller and duplicate-note semantics remain channel-local.
class MIDIChaseZones
{
public:
    struct Change
    {
        unsigned receivers = 0;
        bool reassigned = false;
    };

    bool zoned(size_t ch) const noexcept { return owner(ch) >= 0; }
    bool member(size_t ch) const noexcept
    {
        const auto manager = owner(ch);
        return manager >= 0 && manager != static_cast<int>(ch);
    }
    bool sustain(size_t ch) const noexcept { return effective(ch, &Channel::sustain); }
    bool sostenuto(size_t ch) const noexcept { return effective(ch, &Channel::sostenuto); }
    bool sourceDown(size_t ch) const noexcept { return channels[ch].sostenuto; }
    int effectiveSize(int midiChannel, int requested) const noexcept
    {
        if (midiChannel == 1 && configuredLower) return lower;
        if (midiChannel == 16 && configuredUpper) return upper;
        return requested;
    }

    Change control(size_t ch, int cc, int value) noexcept
    {
        auto& source = channels[ch];
        switch (cc)
        {
            case 101: source.msb = value; return {};
            case 100: source.lsb = value; return {};
            case 99: case 98: source.msb = source.lsb = 127; return {};
            case 6:
                if ((ch == 0 || ch == 15) && source.msb == 0 && source.lsb == 6 && value <= 15)
                    return configure(ch,value);
                return {};
            case 64: source.sustain = value >= 64; break;
            case 66: source.sostenuto = value >= 64; break;
            case 120: case 121: case 123: case 124: case 125: case 126: case 127: break;
            default: return {};
        }
        const int manager = owner(ch);
        unsigned receivers = 1u << ch;
        if (manager == static_cast<int>(ch))
            for (size_t i=0;i<channels.size();++i)
                if (owner(i)==manager) receivers |= 1u << i;
        if (cc == 121 || (cc >= 120 && manager >= 0))
            for (size_t i=0;i<channels.size();++i) if (receivers & (1u << i))
            {
                if (cc == 121) channels[i] = {};
                else channels[i].sustain = channels[i].sostenuto = false;
            }
        return { receivers, false };
    }

private:
    struct Channel
    {
        int msb = 127, lsb = 127;
        bool sustain = false, sostenuto = false;
    };
    std::array<Channel,16> channels {};
    int lower = 0, upper = 0;
    bool configuredLower = false, configuredUpper = false;

    int owner(size_t ch) const noexcept
    {
        if (lower && static_cast<int>(ch) <= lower) return 0;
        if (upper && static_cast<int>(ch) >= 15-upper) return 15;
        return -1;
    }
    bool effective(size_t ch, bool Channel::* pedal) const noexcept
    {
        const auto manager = owner(ch);
        return channels[ch].*pedal || (manager >= 0 && channels[static_cast<size_t>(manager)].*pedal);
    }
    Change configure(size_t ch, int members) noexcept
    {
        std::array<int,16> prior {};
        for (size_t i=0;i<prior.size();++i) prior[i] = owner(i);
        (ch == 0 ? configuredLower : configuredUpper) = true;
        (ch == 0 ? lower : upper) = members;
        if (members && lower && upper && lower+upper > 14)
            (ch == 0 ? upper : lower) = std::max(0,14-members);
        unsigned retire = 0;
        for (size_t i=0;i<prior.size();++i) if (owner(i) != prior[i])
        {
            retire |= 1u << i;
            channels[i] = {};
            if (i == ch) { channels[i].msb = 0; channels[i].lsb = 6; }
        }
        return { retire, true };
    }
};

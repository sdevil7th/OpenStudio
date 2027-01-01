#pragma once

#include <algorithm>
#include <array>

// Desktop MIDI 1.0 adapter for the Studio bank. All channel indices are
// zero-based. Only an explicit RPN 6 enables a zone. Normal multichannel MIDI
// keeps its own wheel, expression and pedals, including on channels 1 and 16.
// No per-event storage or dependency on the UI or the audio block size.
template<class Bank>
class StudioMidiRouting
{
    struct Controls
    {
        int wheel = 0, pressure = 0, slide = 64;
        int modulation = 0, volume = 127, expression = 127;
        int sustain = 0, hatPedal = 0;
        bool sostenuto = false, soft = false;
    };
    struct Channel
    {
        Controls controls;
        int key = -1, rangeCents = 200;
        int msb = 127, lsb = 127;
        float pitch() const noexcept
        {
            const int delta = controls.wheel;
            return (.01f * rangeCents) * delta / (delta < 0 ? 8192.f : 8191.f);
        }
    };
    Bank& bank;
    std::array<Channel,16> channels {};
    int lower = 0, upper = 0;

    static int owner(int ch, int low, int high) noexcept
    {
        if (low && ch <= low) return 0;
        if (high && ch >= 15-high) return 15;
        return -1;
    }
    int owner(int ch) const noexcept { return owner(ch,lower,upper); }

    // Member expression belongs to the finger, not to every note still
    // ringing on its channel. The bank keeps the last gesture on key-up.
    void gesture(int ch) noexcept
    {
        const auto& member = channels[ch];
        if (member.key >= 0)
            bank.gesture(ch,member.key,member.pitch(),member.controls.pressure/127.f,
                         (member.controls.slide-64)/128.f);
    }
    static void releaseMember(Channel& member) noexcept
    {
        member.key = -1;
        member.controls.wheel = member.controls.pressure = 0;
        member.controls.slide = 64;
    }
    void sendPitch(int ch) noexcept
    {
        const int manager = owner(ch);
        if (manager < 0) bank.bend(ch,channels[ch].pitch());
        else if (manager != ch) gesture(ch);
        else
            for (int i=0; i<16; ++i)
                if (i != ch && owner(i) == ch) bank.bend(i,channels[ch].pitch());
    }

    // Combine independent pedal sources before sending edges. A member
    // releasing its pedal must not damp a chord held by the zone manager.
    void sendControl(int ch, int cc) noexcept
    {
        const auto& local = channels[ch].controls;
        const auto& global = channels[owner(ch)].controls;
        int value;
        switch (cc)
        {
            case 1: value = std::min(127,local.modulation+global.modulation); break;
            case 4: value = std::max(local.hatPedal,global.hatPedal); break;
            case 7: value = (local.volume*global.volume+63)/127; break;
            case 11: value = (local.expression*global.expression+63)/127; break;
            case 64: value = std::max(local.sustain,global.sustain); break;
            case 66: value = (local.sostenuto || global.sostenuto) ? 127 : 0; break;
            case 67: value = (local.soft || global.soft) ? 127 : 0; break;
            case 74: value = global.slide; break;
            default: return;
        }
        bank.control(ch,cc,value);
    }
    void inherit(int ch) noexcept
    {
        const auto& global = channels[owner(ch)];
        bank.bend(ch,global.pitch());
        bank.pressure(ch,global.controls.pressure/127.f);
        for (int cc : {1,4,7,11,64,66,67,74}) sendControl(ch,cc);
        gesture(ch);
    }

    unsigned configure(int ch, int members) noexcept
    {
        if ((ch != 0 && ch != 15) || members > 15) return 0;
        const int oldLower = lower, oldUpper = upper;
        (ch == 0 ? lower : upper) = members;
        if (members && lower && upper && lower+upper > 14)
            (ch == 0 ? upper : lower) = std::max(0,14-members);
        unsigned cleared = 0;
        for (int i=0; i<16; ++i)
        {
            const int next = owner(i);
            auto& channel = channels[i];
            if (next != owner(i,oldLower,oldUpper))
            {
                // Retire only reassigned voices. Preserve the sender's RPN
                // selection so another Data Entry can resize its zone.
                bank.control(i,120,0);
                bank.control(i,121,0);
                // A new owner must not inherit the mix or brightness that
                // normally survives a controller reset on the same channel.
                bank.control(i,7,127);
                bank.control(i,74,64);
                channel.controls = {};
                channel.key = -1;
                if (i != ch) channel.msb = channel.lsb = 127;
                cleared |= 1u << i;
            }
            else if (next != ch) continue;
            channel.rangeCents = next >= 0 && next != i ? 4800 : 200;
        }
        for (int i=0; i<16; ++i) if (i != ch && owner(i) == ch) inherit(i);
        return cleared;
    }

    unsigned control(int ch, int cc, int value) noexcept
    {
        // Omni/mono/poly mode changes carry an implicit All Notes Off.
        if (cc >= 124) cc = 123;
        auto& source = channels[ch];
        auto& c = source.controls;
        const int manager = owner(ch);
        switch (cc)
        {
            case 101: source.msb = value; return 0;
            case 100: source.lsb = value; return 0;
            case 99: case 98: source.msb = source.lsb = 127; return 0; // NRPN
            case 6: case 38: case 96: case 97:
                if (source.msb != 0) return 0;
                if (source.lsb == 6 && cc == 6) return configure(ch,value);
                if (source.lsb != 0) return 0;
                // RPN 0 is in semitones and cents, independently addressable
                // on the manager, each member and unzoned MIDI channels.
                if (cc == 6) source.rangeCents = value*100;
                else if (cc == 38) source.rangeCents = (source.rangeCents/100)*100 + std::min(value,99);
                else source.rangeCents += cc == 96 ? 1 : -1;
                source.rangeCents = std::clamp(source.rangeCents,0,9600);
                sendPitch(ch);
                return 0;
        }
        if (manager < 0)
        {
            if (cc == 121) { c = {}; source.msb = source.lsb = 127; }
            bank.control(ch,cc,value);
            return cc==120 || cc==123 ? (1u<<ch) : 0;
        }
        if (cc == 120 || cc == 121 || cc == 123)
        {
            unsigned cleared = 0;
            for (int i=0; i<16; ++i) if (i == ch || (ch == manager && owner(i) == manager))
            {
                auto& target = channels[i];
                if (cc == 121)
                {
                    const int volume = target.controls.volume;
                    target.controls = {};
                    target.controls.volume = volume;
                    target.msb = target.lsb = 127;
                    // A local reset honors inherited controls. A zone reset
                    // centers CC74 expression without changing its CC7 mix.
                    if (ch == manager)
                    {
                        bank.control(i,121,0);
                        bank.control(i,74,64);
                    }
                    else inherit(i);
                }
                else
                {
                    target.controls.sustain = 0;
                    target.controls.sostenuto = false;
                    if (i != manager) releaseMember(target);
                    bank.control(i,cc,0);
                    if (ch != manager) inherit(i);
                    cleared |= 1u << i;
                }
            }
            return cleared;
        }
        switch (cc)
        {
            case 1: c.modulation = value; break;
            case 4: c.hatPedal = value; break;
            case 7: c.volume = value; break;
            case 11: c.expression = value; break;
            case 64: c.sustain = value; break;
            case 66: c.sostenuto = value >= 64; break;
            case 67: c.soft = value >= 64; break;
            case 74: c.slide = value; if (ch != manager) { gesture(ch); return 0; } break;
            default: return 0;
        }
        if (ch != manager) sendControl(ch,cc);
        else for (int i=0; i<16; ++i) if (i != ch && owner(i) == ch) sendControl(i,cc);
        return 0;
    }

public:
    explicit StudioMidiRouting(Bank& target) noexcept : bank(target) {}
    void reset() noexcept { lower = upper = 0; channels.fill({}); }

    // Return the channels retired by an implicit or zone-wide note-off so
    // the desktop input display cannot leave those keys lit indefinitely.
    unsigned message(int status, int a, int b) noexcept
    {
        if (status < 128 || status >= 240 || a < 0 || a > 127 || b < 0 || b > 127) return 0;
        const int ch = status & 15, type = status >> 4;
        const int manager = owner(ch);
        auto& source = channels[ch];
        if (type == 11) return control(ch,a,b);
        if (type == 14)
        {
            source.controls.wheel = b*128+a-8192;
            sendPitch(ch);
            return 0;
        }
        if (type == 13)
        {
            source.controls.pressure = a;
            if (manager < 0) bank.pressure(ch,a/127.f);
            else if (manager != ch) gesture(ch);
            else for (int i=0; i<16; ++i) if (i != ch && owner(i) == ch) bank.pressure(i,a/127.f);
            return 0;
        }
        if (manager == ch) return 0;
        if (type == 9 && b)
        {
            unsigned cleared = 0;
            if (manager >= 0)
            {
                // Each member owns one finger. A missing release cannot
                // leave a previous finger playing or bending with its heir.
                if (source.key >= 0)
                {
                    bank.noteOff(ch,source.key);
                    releaseMember(source);
                    cleared = 1u << ch;
                }
                source.key = a;
            }
            bank.noteOn(ch,a,b);
            if (manager >= 0) gesture(ch);
            return cleared;
        }
        if (type == 8 || type == 9)
        {
            if (manager >= 0 && source.key != a) return 0;
            bank.noteOff(ch,a);
            if (manager >= 0) releaseMember(source);
        }
        else if (type == 10)
        {
            if (manager < 0) bank.touch(ch,a,b/127.f);
            else if (source.key == a) { source.controls.pressure = b; gesture(ch); }
        }
        return 0;
    }
};

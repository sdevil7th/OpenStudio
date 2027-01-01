#pragma once
#include "StudioControlSmoothing.h"
#include "StudioWinds.h"
#include "StudioStrings.h"
#include "StudioKeys.h"
#include "StudioAtmosphere.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

// Same sample clock and note lifecycle in JUCE and the offline WASM worker.
// MIDI channels are zero-based here. Each polyphonic note also owns its
// expression lane, so imported per-note gestures never bend a whole chord.
namespace StudioPerformance
{
constexpr int drumKit = 14;
struct Settings
{
    int model = 0;
    float colour = .5f, vibrato = 0, glide = 0, release = 150, gain = -6, attack = 0;
};
struct HeldKey
{
    std::uint64_t serial = 0;
    float bend = 0, pressure = 0, slide = 0;
    std::uint16_t presses = 0;
    std::uint8_t velocity = 0, strikes = 0;
};
struct Channel
{
    float bend = 0, pressure = 0, slide = 0, wheel = 0, expression = 1, volume = 1;
    float stolen = 0, stolenSide = 0;
    int damper = 0, hatPedal = 0;
    float hatDecay = 1;
    bool sustain = false, soft = false, sostenuto = false;
    std::array<HeldKey,128> held {};

    int newestKey() const noexcept
    {
        int latest = -1;
        for (int key = 0; key < 128; ++key)
            if (held[key].presses && (latest < 0 || held[key].serial > held[latest].serial))
                latest = key;
        return latest;
    }
};
struct Slot
{
    StudioWinds::Voice winds;
    StudioStrings::Voice strings;
    StudioKeys::Voice keys;
    StudioAtmosphere::Voice atmosphere;
    int channel = 0, note = -1;
    std::uint64_t serial = 0;
    unsigned life = 0;
    unsigned pickSeed = 0;
    float pendingPick = 0;
    bool down = false, latched = false, firstFrame = false, fretted = false;
    // Double precision keeps cents-per-frame steps accurate on long, slow
    // slides at high sample rates. Each voice advances its own glide clock.
    double hz = 0, target = 0, increment = 1;
    // Only a piano key release can be caught again with the pedal. Steals,
    // hard gates, retriggers and transport stops never reopen a damper.
    bool damping = false;
    float last = 0, lastSide = 0, pan = 0, fadeBase = 1;
    int slideFrames = 0, fade = 0, release = 0;
    float bend = 0, pressure = 0, colour = .5f, vibrato = 0, level = 1;
    float noteBend = 0, notePressure = 0, noteSlide = 0;

    void releaseIn(int frames) noexcept
    {
        damping = false;
        if (fretted)
        {
            if (!pendingPick) strings.stopSlide();
            slideFrames = 0;
        }
        frames = std::max(1,frames);
        if (!fade || fade > frames)
        {
            // A retrigger or choke may shorten a fade already in progress.
            // Preserve its instantaneous amplitude instead of restarting at 1.
            if (fade)
            {
                const float remaining = float(fade)/release;
                fadeBase *= remaining*remaining;
            }
            fade = release = frames;
        }
        down = false;
    }
    void apply(const HeldKey& key) noexcept
    {
        noteBend = key.bend;
        notePressure = key.pressure;
        noteSlide = key.slide;
    }
    void glideTo(int key, float frequency, int frames) noexcept
    {
        note = key;
        target = frequency;
        slideFrames = std::max(1, frames);
        increment = std::exp2(std::log2(target / hz) / slideFrames);
    }
    static float seat(int model, int key) noexcept
    {
        // Player's perspective, positive towards the right. Keep bass,
        // kick and snare close to centre and spread the treble across
        // the soundboard. Drum locations stay fixed on every strike.
        if (model == 12) return std::clamp((key-58)*.008f,-.18f,.28f);
        if (model == drumKit) switch (key)
        {
            case 22: case 26: case 42: case 44: case 46: return -.24f;
            case 41: case 43: return .29f;
            case 45: case 47: return .09f;
            case 48: case 50: return -.17f;
            case 49: case 55: return -.33f;
            case 52: case 57: return .35f;
            case 51: case 53: case 59: return .24f;
        }
        return 0;
    }
    float side(int model, float mid, float amplitude) const noexcept
    {
        if (model >= 16) return atmosphere.side()*amplitude;
        if (model == 2) return winds.side()*amplitude;
        if (model == 13) return keys.side()*amplitude;
        return pan*mid;
    }
    void strike(int model, float sr, float velocity, unsigned seed, float attack) noexcept
    {
        fretted = model >= 7 && model <= 11;
        if (model <= 6) winds.start(model-1,sr,hz,velocity,seed);
        else if (fretted)
        {
            // A finger's CC74 can follow its note-on at the same sample.
            // Defer the one pluck until that event group is ready.
            pickSeed = seed;
            pendingPick = velocity;
        }
        else if (model <= 15) keys.start(model-12,sr,hz,velocity,seed);
        else atmosphere.start(model-16,sr,hz,velocity,seed,attack);
    }
    void pluck(int model, float sr, float tone) noexcept
    {
        if (!pendingPick) return;
        strings.start(model-7,sr,float(hz),pendingPick,pickSeed,tone);
        pendingPick = 0;
    }
    float sample(int model, float frequency) noexcept
    {
        if (model <= 6) return winds.next(frequency, pressure, colour, vibrato);
        if (model <= 11) return strings.next(frequency, pressure, colour, vibrato);
        if (model >= 16) return atmosphere.next(frequency, pressure, colour, vibrato, fade != 0);
        return keys.next(frequency, pressure, colour, vibrato);
    }
};

template<int channelCount>
class VoiceBank
{
    std::array<Slot,32> slots {};
    std::array<Channel,channelCount> channels {};
    std::uint64_t sequence = 0;
    float rate = 48000, smooth = .01f, gain = 1, stealDecay = .98f;
    Settings preset {};

    static bool validChannel(int value) noexcept { return value >= 0 && value < channelCount; }
    static bool dataByte(int value) noexcept { return value >= 0 && value <= 127; }
    static float checked(float x, float lo, float hi, float fallback = 0) noexcept
    {
        return std::isfinite(x) ? std::clamp(x,lo,hi) : fallback;
    }
    float frequency(int note) const noexcept
    {
        return std::min(rate*.4f, 440.f*std::exp2((note-69)/12.f));
    }
    int ms(float duration) const noexcept { return std::max(1,int(duration*.001f*rate+.5f)); }
    int pianoRelease(int pedal) const noexcept
    {
        // Keep switch pedals compatible. Continuous positions below the
        // hold threshold lift the felt part-way, lengthening string decay.
        const float lift = pedal / 64.f;
        return ms(std::min(6000.f,preset.release*(1.f+5.f*lift*lift)));
    }
    void lift(Slot& s, bool contact = true) const noexcept
    {
        if (preset.model != 12) s.releaseIn(ms(preset.release));
        else
        {
            const int pedal = channels[s.channel].damper;
            s.releaseIn(pianoRelease(pedal));
            if (contact) s.keys.landFelt(pedal,s.fadeBase,preset.release);
            s.damping = true;
        }
    }
    void adjustDamper(Slot& s, const Channel& ch) const noexcept
    {
        if (!s.fade)
        {
            if (!ch.sustain) lift(s);
            return;
        }
        if (!s.damping) return;
        s.keys.setFelt(ch.damper);
        const float remaining = float(s.fade)/s.release;
        if (ch.sustain)
        {
            // Catch the string where it is. Never restore lost energy.
            s.fadeBase *= remaining*remaining;
            s.fade = s.release = 0;
            s.damping = false;
        }
        else
        {
            // Scale the *remaining* time, so a stream of pedal events
            // cannot keep restarting a note from full level.
            const int duration = pianoRelease(ch.damper);
            if (duration == s.release) return;
            s.fade = std::max(1,int(duration*remaining+.5f));
            s.release = duration;
        }
    }
    // Pad CCs span the *remaining* range of the chosen patch. Simply
    // adding a full wheel would leave up to half the motion pad inert.
    float movement(const Channel& c) const noexcept
    {
        if (preset.model < 16) return std::min(1.f,preset.vibrato+c.wheel);
        return preset.vibrato + (1.f-preset.vibrato)*c.wheel;
    }
    float brightness(const Channel& c, float finger) const noexcept
    {
        if (preset.model < 16) return std::clamp(preset.colour+c.slide+finger,0.f,1.f);
        // The centre detent is 64, with 64 positions below and 63 above.
        const float offset = c.slide + finger;
        if (offset <= 0) return preset.colour*std::max(0.f, 1.f+2.f*offset);
        if (offset >= 63.f/128.f) return 1.f;
        return preset.colour + (1.f-preset.colour)*(offset*(128.f/63.f));
    }
    bool kit() const noexcept { return preset.model == drumKit; }
    bool mono() const noexcept { return !kit() && preset.glide > 0; }
    bool sustained() const noexcept
    {
        switch (preset.model)
        {
            case 1: case 2: case 4: case 5: case 13: case 15: case 16: case 17: case 18: return true;
            default: return false;
        }
    }
    float amplitude(const Channel& c) const noexcept { return gain*c.volume*c.expression; }

    // A mute touches the piece still vibrating. Keep the new short attack
    // and damp only its matching open stroke on this MIDI channel.
    static bool chokes(int hit, int ringing) noexcept
    {
        switch (hit)
        {
            case 22: case 42: case 44: return ringing == 26 || ringing == 46;
            case 62: return ringing == 63; // High conga
            case 78: return ringing == 79; // Cuica
            case 80: return ringing == 81; // Triangle
            default: return false;
        }
    }

    // Let cymbals ring while returning short, already silent hits to the pool.
    static int drumDuration(int key) noexcept
    {
        switch (key)
        {
            case 22: case 42: case 44: case 37: case 62: case 75: case 76:
            case 77: case 80: return 350;
            case 69: case 70: case 71: case 73: case 78: return 490;
            case 38: case 39: case 40: return 850;
            case 35: case 36: return 1050;
            case 41: case 43: case 45: case 47: case 48: case 50:
            case 72: case 74: case 79: return 1450;
            case 26: case 46: return 1650;
            case 55: return 2200;
            case 49: case 51: case 52: case 53: case 57: case 59: case 81: return 3800;
            default: return 980;
        }
    }

    void enterMono() noexcept
    {
        std::array<Slot*,channelCount> current {};
        for (auto& s : slots)
        {
            if (s.note < 0 || !s.down) continue;
            auto& keep = current[s.channel];
            if (!keep || keep->serial < s.serial)
            {
                if (keep) keep->releaseIn(ms(8));
                keep = &s;
            }
            else s.releaseIn(ms(8));
        }
    }

    Slot& allocate() noexcept
    {
        auto* slot = &slots[0];
        for (auto& s : slots)
        {
            if (s.note < 0) return s;
            if ((s.fade != 0) != (slot->fade != 0) ? s.fade != 0 : s.serial < slot->serial)
                slot = &s;
        }
        // Only the stolen voice's channel owns this dezipper. CC120 on a
        // different channel must leave its residual untouched.
        channels[slot->channel].stolen += slot->last;
        channels[slot->channel].stolenSide += slot->lastSide;
        return *slot;
    }

    void play(int channel, int key, Slot* previous) noexcept
    {
        auto& c = channels[channel];
        auto& held = c.held[key];
        const float pitch = frequency(key);
        const bool fretted = preset.model >= 7 && preset.model <= 11;
        if (previous && (sustained() || fretted))
        {
            int travel = ms(preset.glide);
            if (fretted)
            {
                // Two notes can arrive together. Start the original string
                // before moving the fretting hand, never at the destination.
                if (previous->firstFrame)
                    previous->pluck(preset.model,rate,std::clamp(preset.colour+c.slide+previous->noteSlide,0.f,1.f));
                travel = previous->strings.slide(float(previous->hz),pitch,held.velocity/127.f * (c.soft ? .68f : 1.f),travel);
            }
            else if (preset.model <= 6)
                previous->winds.connect(held.velocity/127.f * (c.soft ? .68f : 1.f),key-previous->note,travel);
            else if (preset.model == 13 || preset.model == 15)
                previous->keys.connect(held.velocity/127.f * (c.soft ? .68f : 1.f));
            previous->glideTo(key,pitch,travel);
            previous->serial = held.serial;
            previous->apply(held);
            return;
        }

        // Hammered, pizzicato and short bowed notes need a fresh excitation
        // even if the preceding key is still down. Tune the new model for the
        // destination, then slide in from the instantaneous previous pitch.
        // Snapshot before allocation because a stolen slot can be 'previous'.
        const double from = previous ? previous->hz : pitch;
        const float bendAtStart = previous ? previous->bend : std::exp2((c.bend+held.bend)/12.f);
        if (previous) previous->releaseIn(ms(8));
        auto& s = allocate();
        s.channel = channel; s.note = key; s.serial = held.serial;
        s.firstFrame = previous == nullptr;
        s.down = true; s.damping = s.latched = false; s.fade = s.release = s.slideFrames = 0;
        s.hz = pitch; s.last = s.lastSide = 0; s.fadeBase = 1;
        s.pan = Slot::seat(preset.model,key);
        s.life = kit() ? unsigned(ms(float(drumDuration(key)-20))) : 0;
        s.apply(held);
        s.bend = bendAtStart;
        s.level = amplitude(c);
        s.colour = brightness(c,held.slide);
        s.vibrato = movement(c);
        s.pressure = std::min(1.f,c.pressure+held.pressure);
        // A strike advances the variation of this key alone. Adding a drum
        // or changing chord ordering does not change another key's phase.
        const auto seed = (unsigned(key)+1u)*2654435761u ^ unsigned(++held.strikes)*2246822519u;
        s.strike(preset.model,rate,held.velocity/127.f * (c.soft ? .68f : 1.f),seed,preset.attack);
        if (previous)
        {
            s.hz = from;
            s.glideTo(key,pitch,ms(preset.glide));
        }
    }

public:
    void reset() noexcept
    {
        for (auto& s : slots) { s.note = -1; s.down = false; }
        for (auto& ch : channels) ch = {};
        sequence = 0;
        preset.model = 0;
    }
    void configure(float sampleRate, Settings settings) noexcept
    {
        const float nextRate = checked(sampleRate,8000.f,768000.f,48000.f);
        if (settings.model < 1 || settings.model > 18) settings.model = 0;
        settings.colour = checked(settings.colour,0,1,.5f);
        settings.vibrato = checked(settings.vibrato,0,1);
        settings.glide = checked(settings.glide,0,400);
        settings.release = checked(settings.release,20,settings.model>=16?10000:1800,150);
        settings.attack = checked(settings.attack,0,8000);
        settings.gain = checked(settings.gain,-36,0,-6);
        const bool wasMono = mono();
        const bool changed = nextRate != rate || preset.model != settings.model;
        if (changed)
        {
            reset();
            rate = nextRate;
            smooth = 1.f-std::exp(-1.f/(rate*.003f));
            stealDecay = 1.f-smooth;
        }
        if (changed || settings.gain != preset.gain)
            gain = std::exp2(settings.gain/6.020599913f);
        preset = settings;
        if (!changed && !wasMono && mono()) enterMono();
    }
    int active() const noexcept
    {
        int count = 0;
        for (const auto& s : slots) count += s.note >= 0;
        if (!count)
            for (const auto& c : channels) if (c.stolen != 0 || c.stolenSide != 0) return 1;
        return count;
    }

    void noteOn(int channel, int key, int velocity) noexcept
    {
        if (!preset.model || !validChannel(channel) || !dataByte(key) || !dataByte(velocity)) return;
        if (!velocity) { noteOff(channel,key); return; }
        auto& held = channels[channel].held[key];
        // A repeated pitch retriggers a single voice. Ignore earlier releases
        // until the last matching key-up. Drum one-shots may omit key-ups.
        if (kit()) held.presses = 1;
        else if (held.presses < 65535) ++held.presses;
        held.serial = ++sequence;
        held.velocity = static_cast<std::uint8_t>(velocity);
        held.bend = held.pressure = held.slide = 0;
        Slot* previous = nullptr;
        // A roll excites a plate that is still ringing. Retain at most
        // two preceding strokes per cymbal. Only the latest owns a gate.
        const bool cymbal = kit() && (key==49 || key==51 || key==52 || key==53 || key==55 || key==57 || key==59);
        int ringing = 0;
        Slot* oldest = nullptr;
        for (auto& s : slots)
        {
            if (s.note < 0 || s.channel != channel) continue;
            if (kit() && chokes(key,s.note))
                s.releaseIn(ms(15));
            if (s.note == key && cymbal)
            {
                s.down = false;
                if (!s.fade)
                {
                    ++ringing;
                    if (!oldest || s.serial < oldest->serial) oldest = &s;
                }
            }
            else if (s.note == key) s.releaseIn(ms(6));
            else if (mono() && s.down) previous = &s;
        }
        if (ringing >= 3 && oldest) oldest->releaseIn(ms(20));
        play(channel,key,previous);
    }
    void noteOff(int channel, int key, bool gate=false) noexcept
    {
        if (!validChannel(channel) || !dataByte(key)) return;
        auto& c = channels[channel];
        auto& held = c.held[key];
        if (held.presses && --held.presses) return;
        if (kit() && !gate) return;
        for (auto& s : slots)
        {
            if (s.channel != channel || !s.down || s.note != key) continue;
            if (mono())
            {
                const int back = c.newestKey();
                if (back >= 0) { play(channel,back,&s); return; }
            }
            s.down = false;
            if (gate) s.releaseIn(ms(5));
            else if (!c.sustain && !s.latched) lift(s);
        }
    }
    void gesture(int channel, int key, float bend, float pressure, float slide) noexcept
    {
        if (!validChannel(channel) || !dataByte(key)) return;
        auto& held = channels[channel].held[key];
        if (!held.presses) return;
        held.bend = checked(bend,-96,96);
        held.pressure = checked(pressure,0,1);
        held.slide = checked(slide,-1,1);
        for (auto& s : slots)
            if (s.down && s.channel == channel && s.note == key) s.apply(held);
    }
    void touch(int channel, int key, float pressure) noexcept
    {
        if (!validChannel(channel) || !dataByte(key)) return;
        auto& held = channels[channel].held[key];
        if (!held.presses) return;
        held.pressure = checked(pressure,0,1);
        for (auto& s : slots)
            if (s.down && s.channel == channel && s.note == key) s.notePressure = held.pressure;
    }
    void bend(int ch, float semitones) noexcept
    {
        if (validChannel(ch)) channels[ch].bend = checked(semitones,-96,96);
    }
    void pressure(int ch,float value) noexcept
    {
        if (validChannel(ch)) channels[ch].pressure = checked(value,0,1);
    }
    void control(int ch,int cc,int value) noexcept
    {
        if (!validChannel(ch) || !dataByte(cc) || !dataByte(value)) return;
        auto& c = channels[ch];
        switch (cc)
        {
            case 1: c.wheel = value/127.f; break;
            case 4:
            {
                if (!kit() || c.hatPedal == value) break;
                // Foot control on the two open articulations. Lose energy
                // continuously as the plates approach. Match the nominal
                // 288 ms open and 33 ms shut decay constants at the ends.
                const float depth = value/127.f;
                c.hatDecay = std::exp(-(1.f/.033f - 1.f/.288f)*depth*depth/rate);
                if (c.hatPedal < 112 && value >= 112)
                    for (auto& s : slots)
                        if (s.channel == ch && (s.note == 26 || s.note == 46) && !s.firstFrame)
                            s.releaseIn(ms(15));
                c.hatPedal = value;
                break;
            }
            case 7: c.volume = value/127.f; break;
            case 11: c.expression = value/127.f; break;
            case 67: c.soft = value >= 64; break;
            case 74: c.slide = (value-64)/128.f; break;
            case 66:
                // A sostenuto pedal captures only the keys held on its
                // rising edge. Notes played later still damp independently.
                if (preset.model != 12 || c.sostenuto == (value >= 64)) break;
                c.sostenuto = value >= 64;
                for (auto& s : slots) if (s.note >= 0 && s.channel == ch)
                {
                    s.latched = c.sostenuto && s.down;
                    if (!c.sustain && !s.latched && !s.down && !s.fade) lift(s);
                }
                break;
            case 120: case 123: case 124: case 125: case 126: case 127:
                c.sostenuto = c.sustain = false;
                c.damper = 0;
                for (auto& held : c.held) held.presses = 0;
                for (auto& s : slots) if (s.note >= 0 && s.channel == ch)
                {
                    if (cc == 120) { s.note = -1; s.down = false; }
                    else
                    {
                        // Offline export and Freeze end their source with
                        // All Notes Off. Keep one-shots and existing tails.
                        s.down = s.latched = false;
                        if (!kit() && !s.fade) lift(s,false);
                        s.damping = false;
                    }
                }
                if (cc == 120) c.stolen = c.stolenSide = 0;
                break;
            case 121:
                // RP-015 retains channel volume and sound controls, including
                // brightness. MPE resets the per-finger slide separately.
                c.bend = c.pressure = c.wheel = 0;
                c.hatPedal = 0; c.hatDecay = 1;
                c.soft = c.sostenuto = false; c.expression = 1;
                for (auto& held : c.held) held.bend = held.pressure = held.slide = 0;
                for (auto& s : slots) if (s.note >= 0 && s.channel == ch)
                {
                    s.latched = false;
                    s.noteBend = s.notePressure = s.noteSlide = 0;
                }
                value = 0;
                [[fallthrough]];
            case 64:
                c.sustain = value >= 64;
                c.damper = value;
                if (!kit()) for (auto& s : slots)
                {
                    if (s.note < 0 || s.channel != ch || s.down || s.latched) continue;
                    if (preset.model == 12) adjustDamper(s,c);
                    else if (!c.sustain && !s.fade) lift(s);
                }
                break;
        }
    }

    // Render up to the next event. Targets are constant across the span.
    // The optional right buffer first collects the side signal. No
    // intermediate allocation is needed, even for sample-accurate MIDI.
    void render(float* output,int frames,float* right = nullptr) noexcept
    {
        if (!output || frames <= 0) return;
        if (output == right) right = nullptr;
        if (preset.model == 12)
        {
            // Resolve same-sample gestures before matching the hammer to
            // already-open strings. Exclude this frame's whole chord so
            // event ordering cannot change which strings are receptive.
            for (const auto& hammer : slots)
            {
                if (hammer.note < 0 || !hammer.firstFrame || hammer.fade) continue;
                const auto bend = (hammer.noteBend+channels[hammer.channel].bend)/12.f;
                const auto struck = std::clamp(float(hammer.hz)*std::exp2(bend),8.f,.4f*rate);
                for (auto& open : slots)
                    if (open.note >= 0 && open.channel == hammer.channel && open.note != hammer.note
                        && !open.firstFrame && !open.fade && !open.slideFrames)
                        open.keys.resonate(hammer.keys, std::clamp(float(open.hz)*open.bend,8.f,.4f*rate), struck);
            }
        }
        std::fill_n(output,frames,0.f);
        if (right) std::fill_n(right,frames,0.f);
        for (auto& c : channels) if (c.stolen != 0 || c.stolenSide != 0)
        {
            for (int i=0;i<frames;++i)
            {
                output[i] += c.stolen;
                if (right) right[i] += c.stolenSide;
                c.stolen *= stealDecay;
                c.stolenSide *= stealDecay;
                if (std::abs(c.stolen) < 1.e-10f) c.stolen = 0;
                if (std::abs(c.stolenSide) < 1.e-10f) c.stolenSide = 0;
                if (c.stolen == 0 && c.stolenSide == 0) break;
            }
        }
        for (auto& s : slots)
        {
            if (s.note < 0) continue;
            const auto& c = channels[s.channel];
            const float pitch = std::exp2((s.noteBend+c.bend)/12.f);
            const float press = std::min(1.f,c.pressure+s.notePressure);
            const float tone = brightness(c,s.noteSlide);
            const float depth = movement(c);
            const float volume = amplitude(c);
            const bool dampHat = kit() && c.hatPedal && (s.note == 26 || s.note == 46);
            // A member's initial gesture can arrive in the same sample as
            // note-on. There is no previous signal to slew from yet.
            if (s.firstFrame)
            {
                s.bend = pitch; s.pressure = press; s.colour = tone;
                s.vibrato = depth; s.level = volume;
                if (s.fretted) s.pluck(preset.model,rate,tone);
                s.firstFrame = false;
            }
            for (int i=0;i<frames;++i)
            {
                if (s.slideFrames) s.hz = --s.slideFrames ? s.hz*s.increment : s.target;
                s.bend += smooth*(pitch-s.bend);
                StudioControl::slew(s.colour,tone,smooth);
                StudioControl::slew(s.pressure,press,smooth);
                StudioControl::slew(s.vibrato,depth,smooth);
                StudioControl::slew(s.level,volume,smooth);
                const auto frequencyHz = std::clamp(float(s.hz)*s.bend,8.f,.4f*rate);
                float x = s.sample(preset.model,frequencyHz)*s.level;
                float side = right ? s.side(preset.model,x,s.level) : 0;
                float envelope = s.fadeBase;
                // Damping compounds on the remaining energy. Raising the
                // pedal cannot restore a previously attenuated vibration.
                if (dampHat)
                {
                    s.fadeBase *= c.hatDecay;
                    if (s.fadeBase < 1.e-10f) s.fadeBase = 0;
                }
                if (s.life && --s.life == 0) s.releaseIn(ms(20));
                if (s.fade)
                {
                    const float k = float(--s.fade)/s.release;
                    envelope *= k*k;
                    if (s.fade == 0) s.note = -1;
                }
                s.last = x*envelope;
                s.lastSide = side*envelope;
                output[i] += s.last;
                if (right) right[i] += s.lastSide;
                if (s.note < 0) break;
            }
        }
        for (int i=0;i<frames;++i)
        {
            const float x = output[i], a = std::abs(x);
            if (a > .75f) output[i] = std::copysign(1.f-.25f/(1.f+4.f*(a-.75f)),x);
            if (right)
            {
                // Reserve equal peak headroom on both sides. Rounding only
                // the difference keeps (L+R)/2 equal to the mono performance.
                const float mid = output[i], head = 1.f-std::abs(mid);
                const float amount = std::abs(right[i]);
                float side = right[i];
                if (amount > .75f*head)
                    side = std::copysign(head - .25f*head*head/(4.f*amount-2.f*head),side);
                output[i] = mid - side;
                right[i] = mid + side;
            }
        }
    }
};
class Bank final : public VoiceBank<16> {};
}

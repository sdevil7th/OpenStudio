// Direct, in-memory checks of the shared string and wind oscillator bank.
// These cover control behaviour and numerical bounds. They do not score tone.
#include "../../Source/StudioWinds.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using StudioWinds::Voice;
using Buffer = std::vector<float>;
constexpr int rate = 48000;

void check(bool ok, const char* reason)
{
    if (!ok)
    {
        std::fprintf(stderr, "Studio winds: %s\n", reason);
        std::exit(EXIT_FAILURE);
    }
}

Buffer render(Voice& voice, float hz, int frames, float pressure = 0, float colour = .5f, float vibrato = 0)
{
    Buffer audio(frames);
    for (auto& x : audio)
    {
        x = voice.next(hz, pressure, colour, vibrato);
        check(std::isfinite(x) && std::abs(x) <= .571f, "non-finite or out of bounds");
    }
    return audio;
}

double rms(const Buffer& x)
{
    double sum = 0;
    for (double s : x) sum += s*s;
    return std::sqrt(sum / x.size());
}

double at(const Buffer& x, double hz, int sampleRate = rate)
{
    constexpr double tau = 6.283185307179586;
    double re = 0, im = 0;
    for (size_t i = 0; i < x.size(); ++i)
    {
        const double s = x[i] * (1. - std::cos(tau * i / x.size()));
        re += s * std::cos(tau * i * hz / sampleRate);
        im += s * std::sin(tau * i * hz / sampleRate);
    }
    return std::hypot(re, im) / x.size();
}

void controls(int kind)
{
    Voice v;
    v.start(kind, rate, 440, .82f, 178);
    const auto reference = render(v, 440, 4800);
    v.start(kind, rate, 440, .82f, 178);
    check(render(v, 440, 4800) == reference, "reused slot retained phase or controller state");
    v.start(kind, rate, 440, .82f, 179);
    check(render(v, 440, 4800) != reference, "seed variation missing");
    v.start(kind, rate, 440, .24f, 178);
    check(rms(render(v, 440, 4800)) * 1.5 < rms(reference), "velocity response missing");
    v.start(kind, rate, 440, .82f, 178);
    auto pressure = v, colour = v, wheel = v;
    check(render(pressure, 440, 4800, 1) != reference, "pressure ignored");
    check(render(colour, 440, 4800, 0, 1) != reference, "colour ignored");
    check(render(wheel, 440, 4800, 0, .5f, 1) != reference, "wheel ignored");

    for (int sr : {8000, 11025, 22050, 44100, 48000, 96000, 192000, 352800, 384000, 768000})
    {
        v.start(kind, float(sr), 110, 1, 178);
        for (float hz : {110.f, 263.f, 659.f, 1046.f, .4f * sr, 110.f})
            render(v, hz, sr / 100, 1, 1, 1);
    }
}

void connected(int kind)
{
    Voice voice;
    voice.start(kind, rate, 220, .8f, 178);
    render(voice, 220, rate / 3);
    voice.connect(.8f, 7, 4200);
    // Interrupt a moving key or bow. Resetting the attenuation pulse on
    // this frame used to cause a step in the output at each reversal.
    for (int i = 0; i < 36; ++i)
    {
        render(voice, 220, 629);
        auto uninterrupted = voice;
        voice.connect(.8f, i % 2 ? -7 : 7, 3500);
        check(voice.next(220, 0, .5f, 0) == uninterrupted.next(220, 0, .5f, 0),
              "a slur reset the previous note");
    }
    auto quiet = voice;
    quiet.connect(.19f, -4, 300);
    voice.connect(.95f, -4, 300);
    render(quiet, 175, rate / 5);
    render(voice, 175, rate / 5);
    check(rms(render(voice, 175, 4800)) > 2 * rms(render(quiet, 175, 4800)), "slur lost dynamics");
}

void fingerTravel()
{
    Voice quick;
    quick.start(Voice::violin,rate,440,.78f,178);
    render(quick,440,rate/2);
    auto slow = quick;
    // Hold external pitch constant. The bow-change sound is capped at
    // 51 ms in both cases, so only finger recovery can distinguish them.
    quick.connect(.78f,7,rate/16);
    slow.connect(.78f,7,rate/3);
    check(render(quick,440,rate/16)==render(slow,440,rate/16),
          "slur changed before the shorter glide arrived");
    check(render(quick,440,rate/8)!=render(slow,440,rate/8),
          "violin vibrato recovery ignored finger travel");
}

void heldColour(int kind, int sr)
{
    // Isolate the first strike of each stock patch. The original held
    // tones had pitch movement but little independent change in these
    // partials. Divide by the root to exclude a simple volume swell.
    const bool bow = kind == Voice::violin;
    const int key = bow ? 60 : 55;
    const unsigned seed = (unsigned(key)+1u)*2654435761u ^ 2246822519u;
    const float hz = 440.f*std::exp2(float(key-69)/12.f);
    const float colour = bow ? .54f : .52f;
    const float wheel = bow ? 0.f : .05f;
    Voice v;
    v.start(kind, float(sr), hz, 100.f/127.f, seed);
    render(v, hz, sr/2, 0, colour, wheel);
    double low = 100, high = 0;
    // Continue past the two-second attack timer. Forty-millisecond
    // windows admit pitch vibrato while resolving neighbouring partials.
    for (int i = 0; i < 52; ++i)
    {
        const auto x = render(v, hz, sr/25, 0, colour, wheel);
        const double root = at(x, hz, sr);
        check(root > .01, "held note lost its fundamental");
        const double ratio = at(x, (bow ? 2 : 4)*hz, sr)/root;
        low = std::min(low, ratio);
        high = std::max(high, ratio);
    }
    check(high > (bow ? 1.35 : 2.5)*low, "held tone lost its changing harmonic balance");
    auto pressure = v, brightness = v, vibrato = v;
    const auto steady = render(v, hz, sr/16, 0, colour, wheel);
    check(render(pressure, hz, sr/16, 1, colour, wheel) != steady, "held pressure ignored");
    check(render(brightness, hz, sr/16, 0, 1, wheel) != steady, "held colour ignored");
    check(render(vibrato, hz, sr/16, 0, colour, 1) != steady, "held vibrato ignored");
}

void registerResponse()
{
    const auto flute = [](float hz, float pressure) {
        Voice v;
        v.start(Voice::flute, rate, hz, .82f, 1);
        render(v, hz, 9600, pressure);
        const auto x = render(v, hz, 2400, pressure);
        const double root = at(x, hz);
        check(root > .01 && root > 3 * at(x, hz + 55), "flute lost its fundamental");
        return at(x, 2 * hz) / root;
    };
    const double low = flute(261.63f, 0), high = flute(1046.5f, 0);
    check(low > 2 * high, "one invariant jet spectrum across all registers");
    check(flute(261.63f, 1) > low * 1.4, "breath failed to excite overtones");

    for (int kind : {Voice::tenor, Voice::violin, Voice::section})
    {
        Voice v;
        v.start(kind, rate, 220, .82f, 1);
        render(v, 220, rate / 4);
        const auto x = render(v, 220, rate / 12);
        check(at(x, 220) > 3 * at(x, 260), "missing held root");
        render(v, 440, rate / 6);
        const auto bent = render(v, 440, rate / 12);
        check(at(bent, 440) > 3 * at(bent, 220), "held pitch failed to follow bend");
    }
}

void bowedRegisterAndSeating(int sr)
{
    // Compare relative partial levels in short windows to tolerate the
    // player's vibrato. This guards pitch-dependent excitation only.
    const auto ratio = [sr](float hz) {
        Voice v;
        v.start(Voice::violin,float(sr),hz,.78f,178);
        render(v,hz,sr/4);
        double root=0, second=0;
        for (int i=0;i<12;++i)
        {
            const auto x = render(v,hz,sr/32);
            root += at(x,hz,sr);
            second += at(x,2*hz,sr);
        }
        return second/root;
    };
    check(ratio(196.f) > 2*ratio(440.f), "bowed register lost its low-string response");

    Voice section;
    for (unsigned seed=173; seed<=178; ++seed)
    {
        section.start(Voice::section,float(sr),440,.78f,seed);
        double centre=0, front=0;
        for (int i=0; i<sr/250; ++i)
        {
            section.next(440,0,.5f,0);
            (i<sr/500 ? centre : front) += std::abs(section.side());
        }
        check(centre==0, "all desks started together");
        check(front>0, "front desks stayed mono throughout the opening 4 ms");
    }
    double side=0;
    for (int i=0;i<sr/2;++i)
    {
        section.next(440,0,.5f,0);
        side += std::abs(section.side());
    }
    check(side/sr > .0005, "supporting desks did not join");
    section.start(Voice::section,float(sr),440,.78f,178);
    check(section.side()==0, "reused section retained another desk");
}

void upperRegister(int kind)
{
    // A bent note can be far above the acoustic playing range. Inspect
    // a band around the first folded harmonic to include vibrato, drift
    // and the section's independent tunings. Bow and air noise remain.
    constexpr int frames = 2048;
    for (int bin : {380,756})
    {
        const float hz = float(bin * rate)/frames;
        Voice v;
        v.start(kind, rate, hz, .94f, 17);
        render(v, hz, kind == Voice::spiccato ? rate/50 : rate/8, 0, .8f);
        const auto x = render(v, hz, frames, 0, .8f);
        const auto band = [&](int centre) {
            double power = 0;
            for (int i = centre-12; i <= centre+12; ++i)
            {
                const double level = at(x, double(i * rate)/frames);
                power += level*level;
            }
            return power;
        };
        const double root = band(bin);
        check(root > 1.e-6, "upper register lost the fundamental");
        if (bin == 380)
            check(band(2*bin) > .001*root, "upper register lost in-band second harmonic");
        const int folded = frames - (bin == 380 ? 3 : 2)*bin;
        check(band(folded) < .001*root, "bow or reed folded a harmonic into the upper register");
    }
}

void fluteBreath(int sr)
{
    // An overblown fingering briefly colours the air between the first
    // two partials. Compare with the adjacent bands across different seeds.
    // This checks where the noise goes, not whether a listener prefers it.
    // A4 uses the lower register. A permanently enabled breath band
    // would pass all the upper-note checks but colour this attack too.
    for (float hz : {440.f, 880.f, 1046.5f, 1318.51f})
    {
        const auto power = [sr](const Buffer& audio, double frequency) {
            const double x = at(audio, frequency, sr);
            return x*x;
        };
        double early = 0, held = 0, neighbours = 0;
        for (unsigned seed = 1; seed <= 16; ++seed)
        {
            Voice voice;
            voice.start(Voice::flute, float(sr), hz, .70f, seed);
            const auto attack = render(voice, hz, sr/32);
            early += power(attack, 1.5*hz);
            neighbours += .5*(power(attack, 1.25*hz) + power(attack, 1.75*hz));
            render(voice, hz, sr/4);
            held += power(render(voice, hz, sr/32), 1.5*hz);
        }
        if (hz == 440.f)
        {
            check(early < neighbours, "upper flute air leaked into the low register");
            continue;
        }
        check(early > 2.5*neighbours, "flute attack lost its breath band");
        check(early > 5*held, "flute attack breath did not settle");
    }
}

void shortStrokes()
{
    for (int kind : {Voice::pizzicato, Voice::spiccato})
    {
        Voice v;
        v.start(kind, rate, 440, .85f, 1);
        const auto onset = rms(render(v, 440, rate / 20));
        render(v, 440, rate / 4);
        const auto later = rms(render(v, 440, rate / 20));
        check(kind == Voice::spiccato ? later < .01 * onset : later > .1 * onset, "stroke decay");
        render(v, 440, rate * 5);
        check(rms(render(v, 440, 64)) == 0, "short stroke never retired");
    }
}
}

int main()
{
    for (int kind = Voice::violin; kind <= Voice::spiccato; ++kind) controls(kind);
    for (int kind : {Voice::violin, Voice::section, Voice::flute, Voice::tenor}) connected(kind);
    for (int kind : {Voice::violin, Voice::section, Voice::spiccato, Voice::flute, Voice::tenor}) upperRegister(kind);
    registerResponse();
    fingerTravel();
    for (int sr : {44100,48000,96000})
    {
        bowedRegisterAndSeating(sr);
        fluteBreath(sr);
        heldColour(Voice::violin, sr);
        heldColour(Voice::tenor, sr);
    }
    bowedRegisterAndSeating(384000);
    shortStrokes();
}

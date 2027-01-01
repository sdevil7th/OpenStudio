// Synthetic, in-memory controls and envelope checks. No audio device.
#include "../../Source/StudioPerformance.h"
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using StudioPerformance::Settings;
using Bank = StudioPerformance::VoiceBank<1>;
using Buffer = std::vector<float>;
constexpr std::array<Settings,3> pads {{
    {16, .42f, .41f, 0, 4400, -6, 900},
    {17, .59f, .55f, 0, 5100, -6, 550},
    {18, .37f, .47f, 0, 6200, -7, 1450}
}};

void check(bool ok, const char* reason)
{
    if (!ok)
    {
        std::fprintf(stderr, "Studio atmosphere: %s\n", reason);
        std::exit(EXIT_FAILURE);
    }
}

Buffer render(Bank& bank, int frames, int block = 512)
{
    Buffer out(frames);
    for (int i = 0; i < frames; i += block)
        bank.render(out.data() + i, std::min(block, frames - i));
    return out;
}

double energy(const Buffer& samples)
{
    double total = 0;
    for (double x : samples) total += x*x;
    return total / samples.size();
}

// A moving pad can beat, but adjacent bass keys at one strike strength
// must not alternate between a near-null and a full swell. Check the
// mono fold too, since wide headphones can conceal a missing centre.
void lowRegister(Settings pad)
{
    if (pad.model == 17) return; // Glass uses paired partials, no detuned saws.
    constexpr int rate = 48000;
    const int gate = 128*static_cast<int>(std::ceil((pad.attack*.001+.45)*rate/128.));
    double previous = 0;
    for (int key = 24; key <= 55; ++key)
    {
        Bank bank;
        bank.configure(rate,pad);
        bank.noteOn(0,key,100);
        const double held = energy(render(bank,gate));
        bank.noteOff(0,key);
        const double tail = energy(render(bank,10560));
        const double power = held*gate + tail*10560.;
        check(power > 0 && std::isfinite(power), "missing low pad note");
        if (previous > 0)
            check(std::max(previous,power) <= 2.52*std::min(previous,power), "adjacent pad keys differ by over 4 dB");
        previous = power;
    }
}

void xy(Settings pad)
{
    auto trial = [](Settings voice, int x, int y) {
        Bank bank;
        bank.configure(48000,voice);
        bank.control(0,74,x);
        bank.control(0,1,y);
        bank.noteOn(0,60,103);
        return render(bank,16000,91);
    };
    for (int x : {0,127})
    {
        auto absolute = pad;
        absolute.colour = x == 0 ? 0.f : 1.f;
        absolute.vibrato = 1;
        check(trial(pad,x,127)==trial(absolute,64,0), "pad corner missed its endpoint");
    }
    // A bright preset must still have travel at the top right.
    const auto corner = trial(pad,127,127);
    check(corner!=trial(pad,126,127), "dead horizontal edge");
    check(corner!=trial(pad,127,126), "dead vertical edge");
    check(trial(pad,0,0)!=trial(pad,1,0), "dead left edge");
}

void interruptRise(Settings pad, int rate)
{
    Bank held;
    held.configure(float(rate), pad);
    held.noteOn(0, 60, 112);
    check(energy(render(held, rate*80/1000)) > 0, "silent onset");
    auto tap = held, pedal = held;
    tap.noteOff(0, 60);
    pedal.control(0, 64, 127);
    pedal.noteOff(0, 60);

    // The envelope at 80 ms is below a tenth of full scale on every pad.
    // One second after lift a fading tap must still trail the held note.
    // Previously the rise would keep growing beneath the release fade.
    render(tap, rate);
    const double tail = energy(render(tap, rate));
    check(render(held, rate, 127) == render(pedal, rate), "pedal interrupted rise");
    const auto full = render(held, rate);
    check(full == render(pedal, rate, 37), "pedal changed the held timbre");
    check(tail > 0 && tail < .03 * energy(full), "tap kept swelling after key-up");

    // Both release paths must start at the same instant and include the
    // full user-selected tail, independent of render boundaries.
    held.noteOff(0, 60);
    pedal.control(0, 64, 0);
    const int frames = int(float(rate) * (.001f * pad.release) + .5f);
    const auto fade = render(held, frames - 1);
    check(held.active() == 1 && fade == render(pedal, frames - 1, 129), "pedal release length");
    check(energy(fade) > .02 * energy(full), "full release muted");
    check(render(held, 1)[0] == 0 && !held.active(), "tail did not retire");
}

void controls(int model, int rate)
{
    StudioAtmosphere::Voice voice;
    voice.start(model, float(rate), 220.f, .91f, 3215, 10.f);
    auto repeat = voice, touch = voice, colour = voice, motion = voice;
    double pressureDiff = 0, colourDiff = 0, motionDiff = 0;
    for (int i = 0; i < rate/25; ++i)
    {
        const float hz = 110.f + float(i) * (11000.f/float(rate));
        const float x = voice.next(hz, 0, .5f, 0);
        check(x == repeat.next(hz, 0, .5f, 0), "unrepeatable strike");
        pressureDiff += std::abs(x - touch.next(hz, 1, .5f, 0));
        colourDiff += std::abs(x - colour.next(hz, 0, 1, 0));
        motionDiff += std::abs(x - motion.next(hz, 0, .5f, 1));
    }
    check(pressureDiff > 0 && colourDiff > 0 && motionDiff > 0, "ignored control");
    auto held = voice;
    check(voice.next(440, 0, .5f, 0, true) == held.next(440, 0, .5f, 0),
          "release reset a partial or filter state");
    for (float hz : {8.f, 110.f, 261.626f, 1760.f, 12543.856f, .4f * rate})
        for (int i = 0; i < rate/200; ++i)
        {
            const float x = voice.next(hz, 1, 1, 1, true);
            check(std::isfinite(x) && std::abs(x) <= 1.f, "unbounded release");
        }
}
}

int main()
{
    for (auto pad : pads)
    {
        for (int rate : {8000, 44100, 48000, 96000}) interruptRise(pad, rate);
        xy(pad);
        lowRegister(pad);
        auto slow = pad;
        slow.attack = 8000;
        slow.release = 10000;
        interruptRise(slow, 8000);
        for (int rate : {8000, 11025, 22050, 44100, 48000, 96000, 192000, 384000, 768000})
            controls(pad.model - 16, rate);
    }
}

// Compare a retained grand string with the same strike in isolation.
// Synthetic signals only. These checks cover coupling and note ownership.
#include "../../Source/StudioPerformance.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using Voice = StudioKeys::Voice;
using Bank = StudioPerformance::VoiceBank<2>;
using Samples = std::vector<float>;
constexpr int rate = 48000;
constexpr float c4 = 261.625565f;
constexpr StudioPerformance::Settings piano {12, .53f, 0, 0, 320, -12};

void check(bool ok, const char* reason)
{
    if (!ok)
    {
        std::fprintf(stderr, "Piano coupling: %s\n", reason);
        std::exit(EXIT_FAILURE);
    }
}

struct Response { double onset = 0, body = 0, tail = 0; };

Response pair(float ratio, float velocity = .9f, int sr = rate, int repetitions = 1)
{
    Voice open, hammer;
    open.start(0, float(sr), c4, 1.f/127.f, 321);
    hammer.start(0, float(sr), c4*ratio, velocity, 222);
    for (int i = 0; i < sr/5; ++i) open.next(c4, 0, .53f, 0);
    auto control = open;
    for (int i = 0; i < repetitions; ++i) open.resonate(hammer, c4, c4*ratio);
    Response result;
    for (int i = 0; i < sr; ++i)
    {
        const double delta = open.next(c4, 0, .53f, 0) - control.next(c4, 0, .53f, 0);
        check(std::isfinite(delta) && std::abs(delta) < .02, "excessive transfer");
        if (!i) check(delta == 0, "strike introduced a step on the retained key");
        if (i < sr/500) result.onset += delta*delta;
        if (i >= sr/20 && i < sr/5) result.body += delta*delta;
        if (i >= 9*sr/10) result.tail += delta*delta;
    }
    result.onset /= sr/500;
    result.body /= sr/5 - sr/20;
    result.tail /= sr - 9*sr/10;
    return result;
}

void modes()
{
    const auto reference = pair(2);
    check(reference.body > 1.e-8 && reference.onset < .05*reference.body &&
          reference.tail < .15*reference.body, "missing soft onset or decay");
    check(pair(.5f).body > 0 && pair(1.498307f).body > 0, "missing octave or fifth");
    check(pair(1).body == 0 && pair(1.059463f).body == 0, "unison or adjacent-key leakage");
    check(pair(2.012f).body < .1*reference.body && pair(2.025f).body == 0,
          "mistuning did not attenuate the transfer");
    check(pair(2, .2f).body < .1*reference.body, "hammer velocity ignored");
    check(pair(2, 1, rate, 10000).body < 5*reference.body, "unbounded repeated excitation");
    for (int sr : {8000, 22050, 44100, 96000, 192000, 384000, 768000})
        check(std::abs(pair(2, .9f, sr).body/reference.body - 1) < .06, "sample-rate dependent transfer");
}

Samples render(Bank& bank, int frames, int block = 256)
{
    Samples out(frames);
    for (int i = 0; i < frames; i += block)
        bank.render(out.data()+i, std::min(block, frames-i));
    return out;
}

enum class Hold { finger, sustain, sostenuto, released, otherChannel, simultaneous };

void dampers(Hold hold, int struck = 72, float bend = 0)
{
    Bank pairBank, hammer;
    for (auto* bank : {&pairBank, &hammer}) bank->configure(rate, piano);
    pairBank.noteOn(0, 60, 1);
    if (hold != Hold::simultaneous) render(pairBank, rate/5);
    if (hold == Hold::sustain) pairBank.control(0, 64, 127);
    if (hold == Hold::sostenuto) pairBank.control(0, 66, 127);
    if (hold == Hold::sustain || hold == Hold::sostenuto || hold == Hold::released)
        pairBank.noteOff(0, 60);
    auto control = pairBank;
    const int ch = hold == Hold::otherChannel ? 1 : 0;
    for (auto* bank : {&pairBank, &hammer})
    {
        bank->noteOn(ch, struck, 115);
        // Portable playback may deliver the initial pitch gesture after
        // Note On on the same sample. No sound has started yet.
        float unused = 0;
        bank->render(&unused, 0);
        bank->gesture(ch, struck, bend, 0, 0);
    }
    auto split = pairBank;
    const auto sum = render(pairBank, 4800);
    check(sum == render(split, 4800, 37), "block boundary changed excitation");
    const auto isolated = render(control, 4800);
    const auto strike = render(hammer, 4800);
    double residual = 0;
    for (size_t i = 0; i < sum.size(); ++i)
        residual = std::max(residual, std::abs(double(sum[i] - (isolated[i] + strike[i]))));
    const bool open = hold == Hold::finger || hold == Hold::sustain || hold == Hold::sostenuto;
    const bool octave = struck + bend == 72;
    check(open && octave ? residual > .0001 : residual == 0, "wrong damper, channel or attack pitch");

    pairBank.noteOff(ch, struck, true);
    pairBank.noteOff(0, 60);
    pairBank.control(0, 64, 0);
    pairBank.control(0, 66, 0);
    render(pairBank, rate/2);
    check(!pairBank.active(), "a closed key remained active");
}

void reuse()
{
    Bank bank, clean;
    for (auto* current : {&bank, &clean}) current->configure(rate, piano);
    bank.noteOn(0, 60, 1);
    render(bank, 512);
    bank.noteOn(0, 72, 120);
    render(bank, 1024);
    // Both original keys are stolen. The new owners must start with the
    // same phase and energy as on an otherwise empty instrument.
    // The two stolen slots become the first voices in the summation.
    // Match that order on the clean bank for an exact float comparison.
    for (int i = 0; i < 32; ++i)
    {
        bank.noteOn(1, 32+i, 40);
        clean.noteOn(1, 32+(i+30)%32, 40);
    }
    bank.control(0, 120, 0);
    check(render(bank, 4096) == render(clean, 4096), "steal transferred a previous owner's energy");
    bank.control(1, 120, 0);
    check(!bank.active() && render(bank, 32) == Samples(32), "panic left a sympathetic tail");
}

void restrike()
{
    Bank bank;
    bank.configure(rate, piano);
    bank.noteOn(0, 60, 1);
    render(bank, 512);
    bank.noteOn(0, 72, 120);
    render(bank, 1024);
    auto clean = bank;
    clean.control(0, 120, 0);
    bank.noteOff(0, 72, true);
    for (auto* current : {&bank, &clean})
    {
        current->noteOn(0, 60, 1);
        render(*current, 512);
    }
    check(bank.active() == 1 && render(bank, 2048) == render(clean, 2048),
          "re-strike inherited a damped resonance");
}

void replacedBeforeOnset()
{
    Bank soft;
    soft.configure(rate, piano);
    soft.noteOn(0, 60, 1);
    render(soft, 512);
    auto firm = soft;
    soft.noteOn(0, 72, 1);
    firm.noteOn(0, 72, 127);
    // The first hammer is superseded before a single sample has played.
    // Once its short dezipper expires only the second hammer can contribute.
    for (auto* bank : {&soft, &firm})
    {
        bank->noteOn(0, 72, 75);
        render(*bank, 512);
    }
    check(render(soft, 2048) == render(firm, 2048), "superseded hammer excited the retained string");
}
}

int main()
{
    modes();
    for (auto hold : {Hold::finger, Hold::sustain, Hold::sostenuto, Hold::released,
                      Hold::otherChannel, Hold::simultaneous})
        dampers(hold);
    dampers(Hold::finger, 72, 1); // C5 raised a semitone misses C4's second partial.
    dampers(Hold::finger, 71, 1); // B4 raised a semitone reaches the octave.
    reuse();
    restrike();
    replacedBeforeOnset();
}

// Exercise overlapping synth notes and oscillator balance without a device.
#include "../../Source/StudioPerformance.h"
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using Bank = StudioPerformance::VoiceBank<1>;
using Voice = StudioKeys::Voice;
using Buffer = std::vector<float>;
constexpr int rate = 48000;

void check(bool ok, const char* reason)
{
    if (!ok)
    {
        std::fprintf(stderr, "Studio synth: %s\n", reason);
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

double power(const Buffer& samples)
{
    double sum = 0;
    for (double x : samples) sum += x*x;
    return sum / samples.size();
}

void glide(int model)
{
    Bank soft;
    soft.configure(rate, {model, .5f, 0, 105, 200, -6});
    soft.noteOn(0, 57, 100);
    render(soft, rate/4);
    auto firm = soft;
    soft.noteOn(0, 69, 24);
    firm.noteOn(0, 69, 112);
    check(soft.active() == 1 && firm.active() == 1, "second key restarted the voice");
    check(render(soft, 1) == render(firm, 1), "level jumped on key change");
    render(soft, rate/6);
    render(firm, rate/6);
    check(power(render(firm, rate/10)) > 9 * power(render(soft, rate/10)),
          "second velocity ignored");
    // Return to the same held key. Its own velocity must win even if
    // the last key was much softer or louder.
    for (auto* bank : {&soft, &firm})
    {
        bank->noteOff(0, 69);
        render(*bank, rate/4);
    }
    const auto restored = power(render(soft, rate/10));
    check(restored > 0 && std::abs(power(render(firm, rate/10)) / restored - 1.) < .01,
          "return lost the held velocity");
    auto split = soft;
    for (int i = 0; i < 32; ++i)
    {
        for (auto* bank : {&soft, &split})
        {
            if (i % 2) bank->noteOff(0, 72);
            else bank->noteOn(0, 72, 8 + (i * 73) % 120);
        }
        check(render(soft, 719) == render(split, 719, 23), "interrupted glide depended on block size");
    }
    soft.noteOff(0, 57);
    render(soft, rate/5);
    check(!soft.active(), "released glide never retired");
}

void beating(int model)
{
    // At 440 Hz, 50 ms spans exactly 22 cycles of the played note and
    // 11 of the sub. Catch cancellation over several slow oscillator beats.
    constexpr int frames = rate/20;
    std::array<double, frames> rootCos, rootSin, subCos, subSin;
    for (int i = 0; i < frames; ++i)
    {
        const double phase = 6.283185307179586 * 440. * i / rate;
        rootCos[i] = std::cos(phase);
        rootSin[i] = std::sin(phase);
        subCos[i] = std::cos(.5 * phase);
        subSin[i] = std::sin(.5 * phase);
    }
    for (unsigned seed : {0u, 1u, 7u})
    {
        Voice voice;
        voice.start(model, rate, 440, .88f, seed);
        for (int window = 0; window < 80; ++window)
        {
            double a = 0, b = 0, c = 0, d = 0;
            for (int i = 0; i < frames; ++i)
            {
                const float x = voice.next(440, 0, model == 1 ? .49f : .57f, 0);
                a += x * rootCos[i];
                b += x * rootSin[i];
                c += x * subCos[i];
                d += x * subSin[i];
            }
            check(a*a + b*b > c*c + d*d, "sub overtook the played pitch");
        }
    }
}

void transitions(int model)
{
    for (int sr : {8000, 11025, 22050, 44100, 48000, 96000, 192000, 384000, 768000})
    {
        Voice voice;
        voice.start(model, float(sr), 220, .9f, 17);
        for (float hz : {8.f, 55.f, 110.f, 440.f, 1760.f, 12543.856f, .4f * sr})
        {
            auto held = voice;
            voice.connect(hz < 440 ? .2f : 1.f);
            check(voice.next(hz, 0, .5f, 0) == held.next(hz, 0, .5f, 0), "discontinuous legato");
            for (int i = 0; i < sr/50; ++i)
            {
                const float x = voice.next(hz, 1, 1, 1);
                check(std::isfinite(x) && std::abs(x) <= .708f, "unbounded voice");
            }
        }
    }
}
}

int main()
{
    for (int model : {13, 15})
    {
        glide(model);
        beating(model - 12);
        transitions(model - 12);
    }
}

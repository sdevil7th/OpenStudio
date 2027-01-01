// Offline transition, timing, continuity and damping checks for guitar and
// bass. No audio files, output devices or external dependencies.
#include "../../Source/StudioPerformance.h"
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using StudioStrings::Voice;
using Bank = StudioPerformance::VoiceBank<2>;
using Buffer = std::vector<float>;
constexpr int rate = 48000;

void check(bool ok, const char* reason)
{
    if (!ok)
    {
        std::fprintf(stderr, "Fretted voice: %s\n", reason);
        std::exit(EXIT_FAILURE);
    }
}

Buffer render(Bank& bank, int frames, int block = 1024)
{
    Buffer audio(frames);
    for (int i = 0; i < frames; i += block)
        bank.render(audio.data() + i, std::min(block, frames - i));
    for (float x : audio)
        check(std::isfinite(x) && std::abs(x) <= 1.f, "invalid sample");
    return audio;
}

double rms(const Buffer& x)
{
    double sum = 0;
    for (double s : x) sum += s * s;
    return std::sqrt(sum / x.size());
}

double at(const Buffer& x, double hz)
{
    const double w = 6.283185307179586 * hz / rate;
    double real = 0, imag = 0;
    for (size_t i = 0; i < x.size(); ++i)
    {
        real += x[i] * std::cos(i * w);
        imag += x[i] * std::sin(i * w);
    }
    return std::hypot(real, imag) / x.size();
}

// The oscillator clock is directly controlled by the returned ramp length.
// Check the 25 ms boundary on rates with fractional millisecond conversions.
void timing(int kind)
{
    for (int sr : {8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000,
                   88200, 96000, 176400, 192000, 352800, 384000, 768000})
    {
        const auto ms = [sr](float t) { return int(t * .001f * sr + .5f); };
        Voice v;
        v.start(kind, float(sr), 110, .7f, 9);
        const int hammer = v.slide(110, 165, .8f, ms(25));
        const int pull = v.slide(165, 110, .8f, ms(25));
        check(hammer >= ms(1) && hammer < pull && pull <= ms(6), "short contact duration");
        check(v.slide(110, 165, .8f, ms(26)) == ms(26), "slide threshold");
        check(v.slide(165, 110, .8f, ms(400)) == ms(400), "long slide duration");
        check(v.stopSlide() && !v.stopSlide(), "stop was not idempotent");
        for (int duration : {1, 25, 26})
        {
            const int n = v.slide(110, 165, .8f, ms(float(duration)));
            check(n > 0, "nonpositive contact duration");
            for (int i = 0; i + 1 < n; ++i)
                check(std::abs(v.next(110, 1, 1, 1)) < .56f, "invalid sweep sample");
            auto almost = v;
            check(almost.stopSlide(), "motion stopped early");
            v.next(165, 1, 1, 1);
            check(!v.stopSlide(), "motion stopped late");
        }
    }
}

void interruptions(int kind)
{
    Voice v;
    v.start(kind, rate, 110, .8f, 1729);
    for (int i = 0; i < 4800; ++i) v.next(110, 0, .5f, 0);
    float hz = 110;
    for (int k = 0; k < 120; ++k)
    {
        const float target = k % 2 == 0 ? 220.f : 82.4f;
        auto previous = v;
        const int n = v.slide(hz, target, k % 3 ? 1.f : .1f, k % 4 ? 4800 : 720);
        check(v.next(hz, 0, .5f, 0) == previous.next(hz, 0, .5f, 0),
              "retarget cut the previous oscillator or noise envelope");
        const float step = std::exp2(std::log2(target / hz) / n);
        for (int i = 1; i < n / 3; ++i)
        {
            hz *= step;
            check(std::abs(v.next(hz, 0, .5f, 0)) < .56f, "reversal exceeded peak bound");
        }
        if (k % 7 == 0)
        {
            auto moving = v;
            check(v.stopSlide(), "interruption lost its source");
            check(v.next(hz, 0, .5f, 0) == moving.next(hz, 0, .5f, 0), "abrupt stop");
        }
    }
    // A reallocated slot must not retain motion or a fading fret impact.
    Voice fresh;
    fresh.start(kind, rate, 220, .8f, 53);
    v.start(kind, rate, 220, .8f, 53);
    for (int i = 0; i < 2048; ++i)
        check(v.next(220, 0, .5f, 0) == fresh.next(220, 0, .5f, 0), "slot leaked gesture state");
}

void overlap(int kind)
{
    Bank bank;
    const auto play = [&](int block) {
        bank.reset();
        bank.configure(rate, {kind + 7, .57f, 0, 12, 80});
        bank.noteOn(0, 52, 95);
        render(bank, 4800, block);
        bank.noteOn(0, 55, 116);
        check(bank.active() == 1, "hammer fired a second pick");
        auto up = render(bank, 3600, block);
        bank.noteOff(0, 55);
        check(bank.active() == 1, "return to held key allocated a new voice");
        auto down = render(bank, 3600, block);
        check(at(up, 196) > at(up, 164.81) * 2, "hammer missed its destination");
        check(at(down, 164.81) > at(down, 196) * 2, "pull missed the held key");
        bank.noteOff(0, 52);
        render(bank, 3840, block);
        check(!bank.active() && rms(render(bank, 64)) == 0, "release left a sounding voice");
        up.insert(up.end(), down.begin(), down.end());
        return up;
    };
    const auto reference = play(2048);
    check(play(19) == reference, "overlap changed with render block size");

    // A contact can supply energy after the original note has almost died.
    for (int direction : {-1, 1})
    {
        const auto energy = [&](int velocity) {
            bank.reset();
            bank.configure(rate, {kind + 7, .57f, 0, 15, 100});
            bank.noteOn(0, 52, 5);
            render(bank, rate);
            bank.noteOn(0, 52 + direction * 3, velocity);
            return rms(render(bank, 2400));
        };
        const double soft = energy(28), hard = energy(116);
        check(hard > .001 && hard > soft * 1.5, "finger energy did not follow velocity");
    }
}

void releaseDuringSlide()
{
    Bank bank;
    bank.configure(rate, {7, .57f, 0, 400, 350});
    bank.noteOn(0, 57, 100);
    render(bank, rate / 10);
    bank.noteOn(0, 69, 90);
    bank.noteOff(0, 57);
    render(bank, rate / 10);
    bank.noteOff(0, 69);
    render(bank, rate / 20);
    const auto decay = render(bank, rate / 10);
    // Releasing one quarter of the way through an octave freezes at C4.
    check(at(decay, 261.63) > .001 && at(decay, 261.63) > at(decay, 311.13) * 4,
          "pitch kept sliding after release");
}

// The initial displacement changes independently of the continuous filter.
// Compare the same velocity, seed and playback colour on all five models.
void contactPosition(int kind)
{
    auto edgeEnergy = [kind](float attackColour) {
        double energy = 0, difference = 0;
        for (unsigned seed = 1; seed <= 6; ++seed)
        {
            Voice v;
            v.start(kind, rate, 110.f, .76f, seed, attackColour);
            float prev = 0;
            for (int frame = 0; frame < 9600; ++frame)
            {
                const float x = v.next(110.f, 0, .5f, 0);
                check(std::isfinite(x) && std::abs(x) < 1.f, "pluck peak");
                energy += x*x;
                difference += (x-prev)*(x-prev);
                prev = x;
            }
        }
        check(energy > 1, "missing pluck");
        return difference / energy;
    };
    const double centre = edgeEnergy(.5f);
    check(edgeEnergy(0) < centre && centre < edgeEnergy(1), "pluck position ignored");
}

void drive()
{
    const auto strike = [](int kind, float velocity) {
        Voice v;
        v.start(kind, rate, 82.4069f, velocity, 123);
        Buffer audio(2400);
        for (auto& x : audio) x = v.next(82.4069f, 0, .56f, 0);
        const double onset = rms(audio);
        for (int i = 0; i < 7200; ++i) v.next(82.4069f, 0, .56f, 0);
        for (auto& x : audio) x = v.next(82.4069f, 0, .56f, 0);
        return std::array<double,2>{onset, rms(audio) / onset};
    };
    const auto soft = strike(Voice::Driven, .2f), strong = strike(Voice::Driven, 1);
    const auto ghost = strike(Voice::Muted, .2f), accent = strike(Voice::Muted, 1);
    check(strong[0] > soft[0] * 3, "preamp flattened velocity response");
    check(ghost[1] < accent[1] * .4 && accent[1] < strong[1] * .2, "palm damping");
}

// The contact filter and saturators must clear on reuse. A pick adds
// attack detail, but driving the contact directly on the first sample can
// cause a step at low rates, particularly on a wound bass string.
void contactAndDrive()
{
    Voice reused;
    for (int sr : {8000, 16000, 44100, 48000, 96000, 192000})
        for (int kind : {Voice::Steel, Voice::FingerBass, Voice::Driven, Voice::Clean, Voice::Muted})
            for (unsigned seed = 1; seed <= 9; ++seed)
            {
                Voice fresh;
                for (Voice* voice : {&fresh, &reused})
                    voice->start(kind, float(sr), 110.f, 1.f, seed, 1.f);
                for (int i = 0; i < 1200; ++i)
                {
                    const float x = reused.next(110, 0, 1, .9f);
                    check(x == fresh.next(110, 0, 1, .9f), "prior pickup or cabinet leaked into a new voice");
                    check(std::isfinite(x) && std::abs(x) < .56f, "contact exceeded the output knee");
                    if (i == 0) check(x == 0.f, "pick contact bypassed the start ramp");
                }
            }

    // Check relative transient response independently of the output gain.
    for (int kind : {Voice::Driven, Voice::Muted, Voice::FingerBass})
    {
        const auto detail = [kind](float velocity) {
            double power = 0, change = 0;
            const float hz = kind == Voice::FingerBass ? 82.407f : 164.814f;
            for (unsigned seed = 1; seed <= 8; ++seed)
            {
                Voice v;
                v.start(kind, rate, hz, velocity, seed);
                double last = 0;
                for (int i = 0; i < 1600; ++i)
                {
                    const double x = v.next(hz, 0, .5f, 0);
                    power += x * x;
                    change += (x-last) * (x-last);
                    last = x;
                }
            }
            return change / power;
        };
        check(detail(1) > 2 * detail(.33f), "attack lost velocity-dependent upper partials");
    }
}

double strongest(const Buffer& x, double centre, int bins)
{
    // Search both sides of the nominal frequency. Tension and the second
    // polarization shift a folded harmonic away from the exact bin.
    double peak = 0;
    for (int i=-bins; i<=bins; ++i)
        peak = std::max(peak,4. * at(x,centre + double(i*rate)/x.size()));
    return peak;
}

void driveBends(int model)
{
    // At these large member bends, folded harmonics land in the cabinet
    // passband well below the played note. Exercise the shared bank with
    // the bend and finger pressure applied at the attack.
    constexpr int key = 95;
    for (int bend : {23,27,34,38})
    {
        const auto window = [=](int velocity)
        {
            Bank bank;
            bank.configure(rate,{model,1,0,0,400,0});
            bank.noteOn(0,key,velocity);
            bank.gesture(0,key,float(bend),1,0);
            render(bank,model==8 ? 4800 : 680);
            auto samples = render(bank,4096);
            for (size_t i=0;i<samples.size();++i)
                samples[i] *= float(.5-.5*std::cos(6.283185307179586*i/(samples.size()-1)));
            return samples;
        };
        const auto out = window(127);
        const double root = 440.*std::exp2((key-69+bend)/12.);
        const int harmonic = bend == 23 ? 6 : bend == 27 ? 5 : 3;
        const double image = std::abs(rate-harmonic*root);
        const double fundamental = strongest(out,root,8);
        const double fold = strongest(out,image,18);
        check(fundamental > 2.e-6, "drive lost its high bent note");
        check(fundamental > 3.*strongest(window(24),root,8), "drive lost touch sensitivity on a bend");
        check(fold < 2.e-5 && fold < .5*fundamental, "drive folded an overtone below its note");
    }

    Voice v;
    v.start(model-7,rate,1975.f,1,39);
    for (int i=0;i<4800;++i)
    {
        const float hz = 3600.f+i;
        auto clone = v;
        const float a = v.next(hz,1,1,0);
        const float b = clone.next(hz+1.f,1,1,0);
        check(std::abs(a-b)<.0005f,"drive transition jumped during a bend");
    }
}
}

int main()
{
    for (int kind = Voice::Steel; kind <= Voice::Muted; ++kind)
    {
        contactPosition(kind);
        timing(kind);
        interruptions(kind);
        overlap(kind);
    }
    releaseDuringSlide();
    drive();
    contactAndDrive();
    driveBends(8);
    driveBends(11);
}

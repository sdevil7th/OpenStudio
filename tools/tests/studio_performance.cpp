// In-memory control and sample-clock checks. No device, files or audition.
#include "../../Source/StudioPerformance.h"
#include <cstdlib>
#include <iostream>
#include <limits>
#include <vector>

namespace
{
using StudioPerformance::Bank;
using StudioPerformance::Settings;
using StudioPerformance::drumKit;
using Buffer = std::vector<float>;
constexpr int rate = 48000;

void require(bool condition, const char* message)
{
    if (!condition)
    {
        std::cerr << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}

Buffer render(Bank& bank, int frames, int block = 1024)
{
    Buffer out(frames, std::numeric_limits<float>::quiet_NaN());
    for (int pos = 0; pos < frames; pos += block)
        bank.render(out.data() + pos, std::min(block, frames - pos));
    for (float x : out)
        require(std::isfinite(x) && std::abs(x) <= 1.f, "Nonfinite, unwritten or unbounded output");
    return out;
}

double rms(const Buffer& audio)
{
    double power = 0;
    for (double x : audio) power += x*x;
    return std::sqrt(power / audio.size());
}

// Compare a known test note with two nearby off-pitch controls. This measures
// the oscillator clock, not perceived tuning or the quality of a preset.
double levelAt(const Buffer& audio, double hz, int sampleRate)
{
    const double step = 6.283185307179586 * hz / sampleRate;
    double x = 0, y = 0;
    for (size_t i = 0; i < audio.size(); ++i)
    {
        x += audio[i] * std::sin(i * step);
        y += audio[i] * std::cos(i * step);
    }
    return std::hypot(x, y) / audio.size();
}

void checkPitch(const Buffer& audio, double hz, int sampleRate = rate)
{
    const auto target = levelAt(audio, hz, sampleRate);
    const auto off = std::max(levelAt(audio, hz - 40, sampleRate), levelAt(audio, hz + 40, sampleRate));
    if (target < .0001 || target < 3 * off)
    {
        std::cerr << "Expected " << hz << " Hz at " << sampleRate << " Hz, target "
                  << target << ", control " << off << '\n';
        std::exit(EXIT_FAILURE);
    }
}

void sampleClocks()
{
    Bank bank;
    // Exercise each melodic backend, including the independent pluck clock.
    for (int sr : {8000, 44100, 48000, 96000, 192000, 352800, 384000})
        for (int model : {4, 7, 12})
        {
            bank.configure(float(sr), {model, .5f, 0, 0, 100});
            bank.noteOn(0, 69, 110);
            render(bank, sr / 20);
            checkPitch(render(bank, sr / 10), 440, sr);
            bank.noteOff(0, 69);
            render(bank, sr / 10 - 1);
            require(bank.active() == 1, "Release ended early");
            require(render(bank, 1)[0] == 0 && !bank.active(), "Release exceeded 100 ms");
        }
}

void replay()
{
    Bank bank;
    for (int model = 1; model <= 18; ++model)
    {
        const auto phrase = [&](int block) {
            bank.reset();
            const Settings preset {model};
            bank.configure(rate, preset);
            const int key = model == drumKit ? 38 : 60;
            bank.noteOn(0, key, 105);
            auto out = render(bank, 3653, block);
            bank.configure(rate, preset);
            bank.control(0, 74, 100);
            bank.noteOn(1, key + 4, 75);
            bank.noteOff(0, key);
            const auto tail = render(bank, 6717, block);
            out.insert(out.end(), tail.begin(), tail.end());
            return out;
        };
        const auto reference = phrase(8192);
        require(rms(reference) > .0001, "Silent model");
        require(reference == phrase(37), "Reset or render block size changed the phrase");
        bank.configure(rate, {model == 1 ? 2 : 1});
        require(!bank.active() && rms(render(bank, 32)) == 0, "Voice survived preset switch");
    }
    bank.noteOn(0, 69, 120);
    bank.configure(96000, {1});
    require(!bank.active(), "Voice survived a sample-rate change");
}

void controls()
{
    Bank bank;
    const auto strike = [&](int velocity, float db) {
        bank.reset();
        bank.configure(rate, {13, .5f, 0, 0, 50, db});
        bank.noteOn(0, 69, velocity);
        return rms(render(bank, 4800));
    };
    const auto soft = strike(35, -12);
    const auto loud = strike(118, -12);
    require(loud > soft * 2, "Velocity response missing");
    require(std::abs(strike(118, -24) / loud - std::pow(10., -.6)) < .0001, "Output dB scaling");

    auto untouched = bank;
    bank.bend(15, 2);
    bank.pressure(15, 1);
    bank.touch(0, 62, 1);
    require(render(bank, 200) == render(untouched, 200), "Expression affected an unrelated key");
    bank.pressure(0, 1);
    require(render(bank, 1200) != render(untouched, 1200), "Channel pressure ignored");

    // Use one oscillator instead of the beating, detuned poly pair for pitch.
    bank.configure(rate, {4, .5f, 0, 0, 50});
    bank.noteOn(0, 69, 110);
    render(bank, 2400);
    bank.bend(0, 2);
    render(bank, 1800);
    checkPitch(render(bank, 4800), 440 * std::exp2(2. / 12));
    bank.control(0, 11, 0);
    render(bank, 3000);
    require(rms(render(bank, 200)) < .00001, "Expression zero failed to silence held note");
    bank.control(0, 121, 0);
    render(bank, 1800);
    checkPitch(render(bank, 4800), 440);

    bank.control(0, 64, 127);
    bank.noteOn(0, 69, 0); // Zero velocity is a key-up.
    require(rms(render(bank, rate / 5)) > .0001 && bank.active() == 1, "Sustain did not hold");
    bank.control(0, 64, 0);
    render(bank, rate / 20);
    require(!bank.active(), "Pedal release left a held voice");

    bank.control(0, 64, 127);
    bank.noteOn(0, 69, 110);
    bank.noteOff(0, 69);
    bank.control(0, 121, 0);
    render(bank, rate / 20);
    require(!bank.active(), "Controller reset left a pedal-held voice");
}

void independentGestures()
{
    // Below the output knee the chord must exactly follow the two isolated
    // notes. A gesture on the upper voice must leave the lower one alone.
    Bank chord, upper, lower;
    for (auto* bank : {&chord, &upper, &lower})
        bank->configure(rate, {4, .5f, 0, 0, 150, -18});
    chord.noteOn(0, 57, 98);
    lower.noteOn(0, 57, 98);
    chord.noteOn(0, 69, 110);
    upper.noteOn(0, 69, 110);
    for (auto* bank : {&chord, &upper, &lower}) render(*bank, 3000);
    for (auto* bank : {&chord, &upper})
    {
        bank->gesture(0, 69, 12, .5f, .25f);
        bank->touch(0, 69, .9f);
    }
    for (auto* bank : {&chord, &upper, &lower}) render(*bank, 2000);
    const auto mixed = render(chord, 4800);
    const auto high = render(upper, 4800);
    const auto low = render(lower, 4800);
    checkPitch(high, 880);
    checkPitch(low, 220);
    for (size_t i = 0; i < mixed.size(); ++i)
        require(std::abs(mixed[i] - (low[i] + high[i])) < 1.e-6f, "Gesture leaked between notes");
}

void glide()
{
    Bank bank;
    bank.configure(rate, {4, .5f, 0, 400, 50});
    bank.noteOn(0, 57, 100);
    render(bank, 4800);
    auto straight = bank;
    bank.noteOn(0, 69, 90);
    require(bank.active() == 1, "Legato allocated a second sustained voice");
    const float first = render(bank, 1)[0];
    require(std::abs(first - render(straight, 1)[0]) < .0001f, "Slide restarted the waveform");
    render(bank, 8640 - 1);
    checkPitch(render(bank, 1920), std::sqrt(220. * 440.)); // 180–220 ms
    render(bank, 8640);
    checkPitch(render(bank, 4800), 440);
    bank.noteOff(0, 69);
    render(bank, 19200);
    checkPitch(render(bank, 4800), 220);
    bank.noteOff(0, 57);
    render(bank, 2400);
    require(!bank.active(), "Glide returned to a released key");

    bank.configure(rate, {13});
    bank.noteOn(0, 60, 120);
    bank.noteOn(0, 64, 100);
    bank.noteOn(1, 60, 80);
    require(bank.active() == 3, "Glide off suppressed a chord");
    bank.configure(rate, {13, .5f, 0, 50});
    render(bank, 384);
    require(bank.active() == 2, "Enabling glide should leave one held voice per channel");
}

void retriggerAndSteal()
{
    Bank bank;
    bank.configure(rate, {13});
    bank.noteOn(0, 60, 110);
    render(bank, 1024);
    bank.noteOn(0, 60, 100);
    bank.noteOff(0, 60);
    render(bank, 8000);
    require(bank.active() == 1, "Earlier release killed a retriggered note");
    bank.noteOff(0, 60);
    render(bank, 7200);
    require(!bank.active(), "Retrigger leaked a note");

    // Force the only channel-zero voice out of the 32 slots. Silencing the
    // new channel immediately should leave only the old channel's short fade.
    bank.noteOn(0, 69, 112);
    for (int key = 35; key < 66; ++key) bank.noteOn(1, key, 127);
    render(bank, 3001);
    bank.noteOn(1, 66, 127);
    require(bank.active() == 32, "Voice pool size changed");
    bank.control(1, 120, 0);
    require(rms(render(bank, 32)) > .000001, "Unrelated panic removed the stolen voice fade");
    bank.control(0, 120, 0);
    require(!bank.active() && rms(render(bank, 64)) == 0, "All Sound Off leaked residual audio");
    bank.control(0, 64, 127);
    bank.noteOn(0, 64, 100);
    render(bank, 1000);
    bank.control(0, 123, 0);
    render(bank, 7199);
    require(bank.active() == 1, "All Notes Off cut the preset release");
    render(bank, 1);
    require(!bank.active(), "All Notes Off did not finish under sustain");
}

void sostenuto()
{
    Bank bank;
    bank.configure(rate, Settings{12});
    bank.noteOn(0, 48, 95);
    bank.control(0, 66, 127);
    bank.noteOn(0, 60, 75);
    bank.control(0, 66, 90);
    bank.noteOn(1, 67, 95);
    bank.noteOff(0, 48);
    bank.noteOff(0, 60);
    bank.noteOff(1, 67);
    render(bank, rate / 2);
    require(bank.active() == 1, "Sostenuto must capture only keys down at the first pedal edge");
    bank.control(0, 64, 127);
    bank.control(0, 66, 0);
    render(bank, rate / 2);
    require(bank.active() == 1, "Damper did not retain a released sostenuto key");
    bank.control(0, 64, 0);
    render(bank, rate / 2);
    require(!bank.active(), "Damper release left a sostenuto key sounding");
    for (int cc : {120,121,123})
    {
        bank.noteOn(0, 56, 92);
        bank.control(0, 66, 127);
        bank.noteOff(0, 56);
        bank.control(0, cc, 0);
        render(bank, rate / 2);
        require(!bank.active(), "Channel mode message left a sostenuto key sounding");
    }
}

void partPedal()
{
    for (int sr : {8000,44100,48000,96000,192000})
    {
        Bank piano, held, mid;
        const int duration = sr/5;
        for (auto* b : {&piano,&held,&mid})
        {
            b->configure(float(sr), {12,.5f,0,0,200});
            b->noteOn(0,53,103);
            render(*b,sr/6);
        }
        mid.control(0,64,40);
        mid.noteOff(0,53);
        piano.noteOff(0,53);
        render(piano,duration/2);
        render(held,duration/2);
        // With half of the quadratic fade elapsed, re-pedalling should
        // retain a quarter of the held reference, without a level jump.
        piano.control(0,64,64);
        auto caught = render(piano,duration,75);
        auto open = render(held,duration,123);
        require(rms(caught)>.0001, "Re-pedal did not catch a sounding string");
        for (int i=0; i<duration; ++i)
            require(std::abs(caught[i]-.25f*open[i])<.000001f, "Re-pedal restored lost energy");
        piano.control(0,64,0);
        render(piano,duration-1);
        require(piano.active()==1, "Re-pedalled release ended early");
        render(piano,1);
        require(!piano.active(), "Re-pedalled release never ended");
        render(mid,duration);
        require(mid.active() && rms(render(mid,32))>.00001, "Part-pedal ignored");
        for (int n=0; n<32; ++n)
        {
            mid.control(0,64,40);
            render(mid,duration/10);
        }
        require(!mid.active(), "Repeated pedal values restarted a release");
        mid.noteOn(0,60,75);
        mid.noteOff(0,60);
        mid.control(0,64,127);
        mid.noteOn(0,60,90);
        mid.control(0,64,127);
        render(mid,sr/50);
        require(mid.active()==1, "Re-pedal revived a retriggered note");
        mid.control(0,123,0);
        mid.control(0,64,127);
        render(mid,duration);
        require(!mid.active(), "Re-pedal revived a transport stop");
    }
}

void exportTail()
{
    for (int model : {1,8,12,14,16,17,18})
    {
        Bank printed, held;
        Settings preset{model};
        preset.release = model >= 16 ? 4400 : 700;
        const int note = model == drumKit ? 49 : 57;
        for (auto* bank : {&printed,&held})
        {
            bank->configure(rate,preset);
            bank->noteOn(0,note,112);
            render(*bank,9600);
            bank->noteOff(0,note);
            render(*bank,1600);
        }
        printed.control(0,64,0);
        printed.control(0,66,0);
        printed.control(0,123,0);
        auto tail = render(printed,rate/4);
        require(rms(tail) > .00001 && tail == render(held,rate/4), "Export boundary changed release");
        printed.control(0,120,0);
        require(!printed.active() && !rms(render(printed,128)), "Hard panic leaked a release");
    }
}

void cymbalWash()
{
    for (int key : {49,51,52,53,55,57,59})
    {
        Bank bank;
        bank.configure(rate,Settings{drumKit});
        for (int hit = 1; hit <= 6; ++hit)
        {
            bank.noteOn(0, key, 100);
            render(bank, rate / 10);
            require(bank.active() == std::min(hit,3), "Cymbal wash must preserve two earlier strokes");
        }
        bank.noteOff(0,key,true);
        render(bank,rate/10);
        require(bank.active() == 2, "A gate should apply only to the latest cymbal stroke");
        render(bank,rate*4);
        require(!bank.active(), "A repeated cymbal did not decay to silence");
    }
}

void preBend()
{
    // The first note's sound must not slew up from an unbent pitch if
    // member expression is already known when it starts.
    for (int id : {1,4,5,7,8,9,10,11,12,15,17})
    {
        Bank before, after;
        for (auto* bank : {&before,&after}) bank->configure(rate,Settings{id});
        before.bend(1,12);
        before.pressure(1,.5f);
        before.control(1,74,96);
        before.noteOn(1,60,90);
        after.noteOn(1,60,90);
        after.gesture(1,60,12,.5f,.25f);
        require(render(before,2048,128)==render(after,2048,256), "Initial member expression was applied late");
        if (id < 7 || id > 11) continue;
        for (const int glide : {14, 80})
        {
            Bank manager, member;
            for (auto* bank : {&manager,&member})
                bank->configure(rate, Settings{id,.5f,0,float(glide)});
            manager.control(1,74,96);
            for (int pitch : {52,55})
            {
                manager.noteOn(1,pitch,88);
                member.noteOn(1,pitch,88);
                member.gesture(1,pitch,0,0,.25f);
            }
            const auto legato = render(manager,8192,128);
            require(rms(legato) > .001 && legato == render(member,8192,256),
                    "Same-frame legato lost or replaced a pending pluck");
        }
    }
}

void hatPedal()
{
    for (int key : {26,46})
    {
        Bank bank;
        auto hit = [&](int pedal, int block, bool late = false) {
            bank.reset();
            bank.configure(rate, {drumKit});
            if (!late) bank.control(1,4,pedal);
            bank.noteOn(1,key,105);
            if (late) bank.control(1,4,pedal);
            render(bank,4800,block);
            return render(bank,4800,block);
        };
        const auto open = hit(0,64), mid = hit(64,257), closed = hit(127,113);
        require(rms(open)>rms(mid)*1.8 && rms(mid)>rms(closed)*4, "Continuous hat decay");
        require(hit(127,255,true)==closed, "Same-frame pedal clipped a new hat");
        bank.control(1,4,0);
        const auto lifted = render(bank,2400);
        require(rms(lifted)<rms(closed), "Reopening a hat restored lost energy");
        bank.control(1,4,112);
        render(bank,719);
        require(bank.active() == 1, "Pedal snapped off a vibrating hat");
        render(bank,1);
        require(!bank.active(), "Pedal did not stop the hat");
        bank.control(1,121,0);
        bank.noteOn(1,key,105);
        render(bank,4800);
        require(rms(render(bank,4800)) > .5*rms(open), "Pedal did not reset");
    }

    for (int key : {22,42,44,38,51,26,46})
    {
        Bank plain, test;
        const int channel = (key == 26 || key == 46) ? 1 : 0;
        for (auto* b : {&test,&plain}) {
            b->configure(rate, {drumKit});
            b->noteOn(channel,key,96);
            render(*b,1600);
        }
        test.control(0,4,127);
        require(render(test,3600)==render(plain,3600),"CC4 affected another piece or channel");
    }
}

void hats()
{
    Bank bank;
    for (int closed : {42, 44, 22})
    {
        bank.reset();
        bank.configure(rate, {drumKit});
        bank.noteOn(0, 46, 112);
        bank.noteOff(0, 46);
        bank.noteOn(1, 26, 90);
        render(bank, 4800);
        require(bank.active() == 2, "Ordinary key-up choked an open hat");
        bank.noteOn(0, closed, 115);
        render(bank, 719);
        require(bank.active() == 3, "Hat choke cut off abruptly");
        render(bank, 1);
        require(bank.active() == 2, "Hat choke missed or crossed channels");
        bank.noteOff(0, closed, true);
        render(bank, 240);
        require(bank.active() == 1, "Explicit gate ignored");
        render(bank, 2 * rate);
        require(!bank.active(), "Open hat exceeded one-shot lifetime");
    }
}

void percussionMutes()
{
    Bank bank;
    for (int open : {63,79,81})
    {
        bank.reset();
        bank.configure(rate,{drumKit});
        bank.noteOn(0,open,112);
        bank.noteOff(0,open);
        bank.noteOn(1,open,112);
        bank.noteOn(0,64,96); // Low conga is a different drum.
        bank.noteOn(0,open-1,0);
        render(bank,4800);
        require(bank.active()==3,"Spurious percussion choke from note-off or zero velocity");
        bank.noteOn(0,open-1,110);
        render(bank,719,137);
        require(bank.active()==4,"Percussion mute cut off a ringing voice abruptly");
        render(bank,1);
        require(bank.active()==3,"Mute must damp only the matching open articulation");
        bank.control(0,120,0);
        require(bank.active()==1 && rms(render(bank,256))>.00001,"Mute silenced another channel");
    }
}
}

int main()
{
    sampleClocks();
    replay();
    controls();
    independentGestures();
    glide();
    retriggerAndSteal();
    sostenuto();
    preBend();
    cymbalWash();
    exportTail();
    partPedal();
    hats();
    hatPedal();
    percussionMutes();
}

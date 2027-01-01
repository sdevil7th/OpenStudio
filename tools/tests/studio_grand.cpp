// Isolated C++17 grand-piano checks. No audio device or project files.
#include "../../Source/StudioKeys.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>

namespace
{
void require(bool condition, const char* message)
{
    if (condition) return;
    std::fprintf(stderr, "%s\n", message);
    std::exit(EXIT_FAILURE);
}

struct Window
{
    double energy = 0, difference = 0;
    void observe(float sample, float previous)
    {
        energy += double(sample)*sample;
        const double delta = double(sample)-previous;
        difference += delta*delta;
    }
    double relativeEdge() const { return difference/energy; }
};

void hammerAndStrings()
{
    // Average several deterministic strike positions. Compare the first
    // 4 ms and the subsequent 50–280 ms separately. More overall gain alone
    // must not satisfy either change in the normalized rate of motion.
    constexpr float hz = 261.625565f;
    constexpr int rate = 48000;
    Window contact[2], strings[2];
    for (int intensity=0;intensity<2;++intensity)
        for (unsigned strike=1;strike<=6;++strike)
        {
            StudioKeys::Voice piano;
            piano.start(0,rate,hz,(intensity ? 100.f : 48.f)/127.f,
                        61u*2654435761u ^ strike*2246822519u);
            float previous=0;
            for (int i=0;i<rate*280/1000;++i)
            {
                const float x=piano.next(hz,0,.53f,0);
                if (i<rate*4/1000) contact[intensity].observe(x,previous);
                if (i>=rate*50/1000) strings[intensity].observe(x,previous);
                previous=x;
            }
        }
    require(contact[1].relativeEdge()>1.6*contact[0].relativeEdge(),
            "Missing velocity response in the first hammer contact");
    require(strings[1].relativeEdge()>1.55*strings[0].relativeEdge(),
            "Missing velocity response after the hammer leaves the string");
}

void upperRegister()
{
    // At .202 cycles per sample the third harmonic would fold to .394.
    // Inspect it after both a direct strike and an upward pitch change.
    constexpr double turn = 6.283185307179586;
    for (int rate : {8000,16000,22050,48000,96000})
        for (bool bent : {false,true})
        {
            const float hz = .202f*rate, start = bent ? .25f*hz : hz;
            StudioKeys::Voice voice;
            voice.start(0,float(rate),start,1,43);
            double re[2] {}, im[2] {};
            for (int i=0;i<int(rate*.15);++i)
            {
                const float x = voice.next(i<int(rate*.015) ? start : hz,0,.53f,0);
                if (i<int(rate*.045)) continue;
                const double weight = .5-.5*std::cos(turn*(double(i)/rate-.045)/.105);
                for (int j : {0,1})
                {
                    const double angle = turn*i*.202*(1+2*j);
                    re[j] += weight*x*std::cos(angle);
                    im[j] += weight*x*std::sin(angle);
                }
            }
            const double root = std::hypot(re[0],im[0]);
            require(root > .001 && std::hypot(re[1],im[1]) < .003*root,
                    "Upper piano generated a folded third harmonic");
        }
}

Window middleC(int velocity)
{
    constexpr float hz = 261.625565f;
    constexpr unsigned seed = 61u*2654435761u ^ 2246822519u;
    StudioKeys::Voice piano;
    piano.start(0,48000,hz,velocity/127.f,seed);
    Window attack, held;
    float previous = 0;
    for (int i=0;i<33600;++i)
    {
        const float x = piano.next(hz,0,.53f,0);
        require(std::isfinite(x) && std::abs(x)<1.f,"Invalid piano sample");
        // Compare a short post-contact window to a held window using
        // amplitude-normalised differences. This checks evolving tone,
        // not whether the result sounds like a particular instrument.
        if (i>=720 && i<3360) attack.observe(x,previous);
        if (i>=10560) held.observe(x,previous);
        previous=x;
    }
    require(held.energy>0 && attack.relativeEdge()>held.relativeEdge(),
            "Piano lost the attack-to-sustain change in tone");
    return attack;
}
}

int main()
{
    hammerAndStrings();
    upperRegister();
    const auto soft=middleC(52), firm=middleC(108);
    require(firm.energy>soft.energy && firm.relativeEdge()>soft.relativeEdge(),
            "Firm strike should excite more upper partials");
    StudioKeys::Voice high;
    constexpr float hz=12543.854f;
    high.start(0,48000,hz,.88f,1337);
    bool audible=false;
    for (int i=0;i<48000*4;++i)
    {
        const float x=high.next(hz,.5f,.47f,0);
        audible=audible || std::abs(x)>.001f;
        require(std::isfinite(x) && std::fpclassify(x)!=FP_SUBNORMAL,
                "Spent piano resonator entered a subnormal state");
        if (i>=48000*3) require(x==0.f,"Highest key failed to decay to digital silence");
    }
    require(audible,"Highest piano key silent throughout");
    std::puts("Studio grand excitation and decay passed.");
}

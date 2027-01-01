// Isolated C++17 drum-voice checks. No device, files or listening required.
#include "../../Source/StudioKeys.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>

namespace
{
void require(bool ok, const char* reason, int key)
{
    if (ok) return;
    std::fprintf(stderr,"MIDI %d: %s\n",key,reason);
    std::exit(EXIT_FAILURE);
}

float frequency(int key)
{
    return 440.f*std::exp2(float(key-69)/12.f);
}

struct Hit
{
    double contact = 0, head = 0, difference = 0, tail = 0;
    double edge() const { return difference/head; }
    double decay() const { return tail/head; }
};

// Multiple reproducible impact sites. Compare energy-normalised changes in
// tone and decay independently of volume, without asserting realism.
Hit measure(int key, int velocity, float colour=.5f, int rate=48000)
{
    const float hz = frequency(key);
    Hit hit;
    for (unsigned seed=1;seed<=5;++seed)
    {
        StudioKeys::Voice kit;
        kit.start(2,float(rate),hz,float(velocity)/127.f,seed*2246822519u);
        double previous = 0;
        for (int i=0;i<rate/8;++i)
        {
            const double sample = kit.next(hz,0,colour,0);
            if (i<rate/250) hit.contact += sample*sample;
            if (i<rate/20)
            {
                hit.head += sample*sample;
                hit.difference += (sample-previous)*(sample-previous);
            }
            if (i>=rate/12) hit.tail += sample*sample;
            previous = sample;
        }
    }
    require(hit.contact>0 && hit.head>0,"Missing attack",key);
    return hit;
}

void checkStrike(int key, int rate)
{
    StudioKeys::Voice a,b;
    const float hz = frequency(key);
    a.start(2,float(rate),hz,0,42);
    for (int i=0;i<64;++i)
        require(a.next(hz,0,.5f,0)==0,"Zero velocity not silent",key);
    a.start(2,float(rate),hz,1,99);
    b.start(2,float(rate),hz,1,99);
    double power = 0;
    for (int i=0;i<rate/250;++i)
    {
        const float x = a.next(hz,1,1,1);
        require(std::isfinite(x) && std::abs(x)<1.f,"Out of range",key);
        require(x==b.next(hz,1,1,1),"State leaked into fresh strike",key);
        power += x*x;
    }
    require(power>0,"Silent first 4 ms",key);
}

void checkVariation(int key)
{
    StudioKeys::Voice a,b;
    const float hz = frequency(key);
    a.start(2,48000,hz,.86f,117);
    b.start(2,48000,hz,.86f,194);
    double aa=0,bb=0,ab=0;
    for (int i=0;i<2400;++i)
    {
        const double x=a.next(hz,0,.5f,0), y=b.next(hz,0,.5f,0);
        aa+=x*x;
        bb+=y*y;
        ab+=x*y;
    }
    require(ab*ab<.9999*aa*bb,"Repeat only changed amplitude",key);
}

void checkTriangle()
{
    // At 8 kHz, nonlinear saturation of a 2760 Hz bar resonance would
    // fold the third harmonic to 280 Hz. Inspect only the pitched tail.
    constexpr int rate=8000, start=rate/20, length=rate/5;
    StudioKeys::Voice kit;
    const float hz=frequency(81);
    kit.start(2,rate,hz,1.f,701u);
    double real=0,imag=0,energy=0;
    for (int i=-start;i<length;++i)
    {
        const double x=kit.next(hz,0,.88f,0);
        if (i<0) continue;
        const double phase=6.283185307179586*i;
        const double sample=x*(.5-.5*std::cos(phase/length));
        real+=sample*std::cos(phase*280/rate);
        imag+=sample*std::sin(phase*280/rate);
        energy+=x*x;
    }
    require(energy>1,"Missing triangle sustain",81);
    require(4*std::hypot(real,imag)/length<.00001,"Folded upper mode in triangle tail",81);
}

void checkPercussion()
{
    for (int key : {54,56,58,67,68,69,70,73,74,75,76,77,80,81})
    {
        checkVariation(key);
        const auto hit=measure(key,110), high=measure(key,110,.5f,192000);
        require(hit.head>measure(key,31).head,"Soft strike exceeds accent",key);
        require(measure(key,110,.9f).edge()>measure(key,110,.1f).edge(),
                "Colour did not change percussion balance",key);
        const double relativePower=high.head/(4.*hit.head);
        require(relativePower>.70 && relativePower<1.35,"Sample rate changed strike energy",key);
    }
    const auto chain=measure(69,110), seeds=measure(70,110);
    require(chain.edge()>1.5*seeds.edge() && seeds.decay()>2*chain.decay(),
            "Cabasa and maracas lost distinct material or motion",69);
    const auto shortStroke=measure(73,110), longStroke=measure(74,110);
    require(longStroke.decay()>3*shortStroke.decay() && shortStroke.edge()<.8*seeds.edge(),
            "Missing scraper cavity or stroke length",73);
    const auto clave=measure(75,110), high=measure(76,110), low=measure(77,110);
    require(clave.decay()<.5*high.decay() && high.decay()<.5*low.decay()
            && clave.edge()>high.edge() && high.edge()>low.edge(),
            "Wooden bars and blocks lost individual damping or pitch",75);
    require(measure(80,110).decay()<.01*measure(81,110).decay(),
            "Triangle mute did not shorten ringing",80);
    checkTriangle();
}
}

int main()
{
    for (int rate : {8000,44100,48000,96000,384000,768000})
    {
        for (int key=35;key<=81;++key) checkStrike(key,rate);
        for (int key : {22,26}) checkStrike(key,rate);
    }
    for (int key : {35,36,37,38,40,41,42,44,46,49,51,52,53,55,57,59})
        checkVariation(key);

    for (int key : {38,40,42,46,49,51})
    {
        const auto ghost=measure(key,27), accent=measure(key,110);
        require(accent.head>ghost.head && accent.edge()>ghost.edge(),
                "Velocity should change both level and upper-band energy",key);
        require(accent.decay()>ghost.decay(),"Missing velocity-dependent sustain",key);
        require(measure(key,110,.9f).edge()>measure(key,110,.1f).edge(),
                "Colour should shift the balance of the hit",key);
        const auto high=measure(key,110,.5f,192000);
        const double relativePower=(high.head/accent.head)/4.;
        require(relativePower>.8 && relativePower<1.25,"Excitation changes with sample rate",key);
    }
    checkPercussion();
    const auto closed=measure(42,105), open=measure(46,105);
    require(open.decay()>closed.decay(),"No difference in hat damping",46);
    require(measure(44,105).contact<closed.contact,"Pedal close has a stick transient",44);
    require(measure(22,105).edge()<closed.edge(),"Closed edge duplicates bow",22);
    require(measure(26,105).edge()<open.edge(),"Open edge duplicates bow",26);
    require(measure(53,105).edge()<measure(51,105).edge(),"Ride bell lost its lower modes",53);
    std::puts("Studio drum excitation, articulation and damping passed.");
}

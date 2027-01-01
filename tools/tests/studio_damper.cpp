// In-memory damper tests. A held strike with the bank's normal quadratic
// fade supplies a reference, independent of the felt implementation.
#include "../../Source/StudioPerformance.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace
{
using Bank = StudioPerformance::VoiceBank<1>;
using Buffer = std::vector<float>;
void check(bool ok, const char* why)
{
    if (ok) return;
    std::fprintf(stderr, "Grand damper: %s\n", why);
    std::exit(1);
}
Buffer render(Bank& bank, int frames, int block=128)
{
    Buffer out(frames);
    for (int i=0; i<frames; i+=block)
        bank.render(out.data()+i,std::min(block,frames-i));
    for (float sample : out)
        check(std::isfinite(sample) && std::abs(sample)<=1.f &&
              std::fpclassify(sample)!=FP_SUBNORMAL,"invalid sample");
    return out;
}
double projected(const Buffer& audio, double hz, int rate)
{
    double re=0, im=0;
    const int first=rate*7/1000, last=rate*65/1000;
    for (int i=first; i<last; ++i)
    {
        constexpr double tau=6.283185307179586;
        const double x=audio[i]*(1.-std::cos(tau*(i-first)/(last-first)));
        re+=x*std::cos(tau*i*hz/rate);
        im+=x*std::sin(tau*i*hz/rate);
    }
    return std::hypot(re,im);
}
double contact(int sr, int key=60, int velocity=108, int pedal=0, int ageMs=180)
{
    Bank open, damped;
    for (auto* b : {&open,&damped})
    {
        b->configure(float(sr), {12,.53f,0,0,320,-6});
        b->noteOn(0,key,velocity);
        b->control(0,64,pedal);
    }
    const int n=sr*ageMs/1000;
    check(render(open,n)==render(damped,n,71),"pre-release divergence");
    damped.noteOff(0,key);
    auto a=render(open,sr/8);
    const auto b=render(damped,sr/8,153);
    const float lift=pedal/64.f;
    const int duration=int(320.f*(1.f+5.f*lift*lift)*.001f*sr+.5f);
    double energy=0, difference=0;
    for (int i=0; i<int(b.size()); ++i)
    {
        const float k=pedal>=64 ? 1.f : float(duration-i-1)/duration;
        a[i]*=k*k;
        const float d=a[i]-b[i];
        if (i<sr*6/1000 || i>=sr/10 || key>=87 || pedal>=64)
            check(std::abs(d)<1.e-6f,"contact outside its allowed window");
        if (i>=sr*7/1000 && i<sr*79/1000)
        {
            difference+=d*d;
            energy+=a[i]*a[i];
        }
    }
    check(energy>0,"empty test");
    if (key==60 && velocity==108 && pedal==0 && ageMs==180)
    {
        const double fundamental=projected(b,261.626,sr)/projected(a,261.626,sr);
        const double third=projected(b,786.,sr)/projected(a,786.,sr);
        check(fundamental>.9 && fundamental<1 && third<.92*fundamental,"no modal contact");
    }
    return std::sqrt(difference/energy);
}
void gestures(int sr, int velocity)
{
    Bank single, repeated;
    for (auto* b : {&single,&repeated})
    {
        b->configure(float(sr), {12,.53f,0,0,320,-6});
        b->noteOn(0,60,velocity);
        b->control(0,64,127);
        render(*b,sr/5);
        b->noteOff(0,60);
        render(*b,sr/10);
        b->control(0,64,40);
    }
    for (int i=0; i<14; ++i)
    {
        repeated.control(0,64,40);
        check(render(single,sr/500)==render(repeated,sr/500,37),"half pedal restarted");
    }
    auto dry=single;
    const auto uncaught=render(dry,sr/5);
    for (auto* b : {&single,&repeated}) b->control(0,64,127);
    auto caught=render(single,sr/5);
    check(caught==render(repeated,sr/5,59) && caught!=Buffer(sr/5),"early catch changed with blocking");
    auto energy=[](const Buffer& audio)
    {
        double total=0;
        for (float x : audio) total+=double(x)*x;
        return total;
    };
    check(energy(caught)>energy(uncaught),"pedal catch did not preserve the moving strings");
    single.control(0,120,0);
    check(!single.active() && render(single,sr/10)==Buffer(sr/10),"panic left a tail");
    repeated.control(0,64,0);
    render(repeated,int(.32f*sr+.5f));
    check(!repeated.active() && render(repeated,200)==Buffer(200),"fade did not end");
}
}

int main()
{
    const double firm=contact(48000);
    check(firm>.02 && firm<.14,"missing or excessive contact");
    check(contact(48000,60,40)<.65*firm && contact(48000,60,108,0,1800)<.65*firm,
          "strike strength or remaining energy ignored");
    check(contact(48000,60,108,40)<.5*firm,"part-pedal grip too strong");
    contact(48000,60,108,64);
    contact(48000,90);
    for (int sr : {8000,22050,44100,48000,96000,192000,384000,768000})
    {
        check(std::abs(contact(sr)/firm-1.)<.02,"rate-dependent contact");
        gestures(sr,108);
        gestures(sr,8);
    }
    Bank spent;
    spent.configure(8000,{12,.53f,0,0,320,-6});
    spent.noteOn(0,84,96);
    spent.control(0,64,127);
    spent.noteOff(0,84);
    for (int i=0; i<70; ++i) render(spent,8000);
    check(spent.active() && render(spent,80)==Buffer(80),"spent fixture");
    spent.control(0,64,0);
    check(render(spent,3200)==Buffer(3200) && !spent.active(),"silent damper generated sound");
    std::puts("Grand damper checks passed.");
}

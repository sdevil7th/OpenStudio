// Long controller fades in IEEE mode. This probe can also be compiled as
// a stand-alone WASM reactor without WebAudio, a device or external data.
#include "../../Source/StudioPerformance.h"
#include <cstdint>
#include <cstring>
#if !defined(__wasm__)
#include <cstdio>
#endif

namespace {
StudioPerformance::VoiceBank<1> bank;

// Check the stored bits independently of a host's flush-to-zero setting.
bool invalid(float x)
{
    std::uint32_t bits;
    static_assert(sizeof bits == sizeof x);
    std::memcpy(&bits,&x,sizeof bits);
    bits &= 0x7fffffffu;
    return (bits > 0 && bits < 0x00800000u) || bits >= 0x7f800000u;
}

bool hatTail(int rate, int key, int velocity)
{
    constexpr int block = 127;
    float left[block], right[block];
    bank.reset();
    StudioPerformance::Settings preset{14};
    preset.gain = -36;
    bank.configure(rate,preset);
    bank.control(0,4,127);
    bank.noteOn(0,key,velocity);
    for (int ms : {1580,80})
    {
        if (ms == 80) bank.control(0,11,0);
        for (int remaining = rate*ms/1000; remaining > 0; remaining -= block)
        {
            const int n = std::min(block,remaining);
            bank.render(left,n,right);
            for (int i=0; i<n; ++i)
                if (invalid(left[i]) || invalid(right[i])) return false;
        }
    }
    return !bank.active();
}

int fade(int model,int rate,int controller)
{
    constexpr int block = 127;
    float left[block],right[block];
    StudioPerformance::Settings p{model};
    p.attack = 20.f;
    bank.reset();
    bank.configure(float(rate),p);
    bank.pressure(0,1.f);
    bank.control(0,1,127);
    bank.control(0,74,127);
    bank.noteOn(0,model==14 ? 49 : 60,107);
    const int warm = rate/20, muted = rate*2/5;
    bool started = false, tail = false, recovered = false;
    int error = 0;
    for(int phase=0;phase<3;++phase)
    {
        if (phase==1)
        {
            bank.pressure(0,0);
            bank.control(0,1,0);
            bank.control(0,74,0);
            bank.control(0,controller,0);
        }
        if (phase==2)
        {
            bank.control(0,controller,127);
            bank.noteOn(0,model==14 ? 51 : 64,103);
        }
        const int samples = phase==1 ? muted : warm;
        for(int at=0;at<samples;at+=block)
        {
            const int n = std::min(block,samples-at);
            bank.render(left,n,right);
            for(int i=0;i<n;++i)
            {
                const bool audible = left[i]!=0 || right[i]!=0;
                if (phase==0) started |= audible;
                if (phase==1 && at+i<rate/100) tail |= audible;
                if (phase==1 && at+i>=rate/5 && audible) error |= 1;
                if (phase==2) recovered |= audible;
                if (invalid(left[i]) || invalid(right[i])) error |= 2;
            }
        }
    }
    if(!started || !tail || !recovered) error |= 4;
    return error;
}
}

extern "C" int studioDenormalProbe()
{
    int failures = 0;
    for(int model=1;model<=18;++model)
    {
        const int error = fade(model,44100,7) | fade(model,48000,11);
        if(error) failures |= 1<<(model-1);
    }
    if(fade(13,768000,11) | fade(16,8000,7)) failures |= 1<<18;
    if (!hatTail(48000,46,127) || !hatTail(8000,26,1)) failures |= 1<<19;
    return failures;
}

#if !defined(__wasm__)
int main()
{
    const int failures=studioDenormalProbe();
    if(failures)std::fprintf(stderr,"Denormal or fade regression, model mask 0x%x\n",unsigned(failures));
    return failures ? 1 : 0;
}
#endif

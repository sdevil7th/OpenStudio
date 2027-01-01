// Sustained synthetic stress for the shared studio bank, without any device,
// file output or wall-clock dependence in the events. Timing is diagnostic.
// Usage: ./studio-endurance [seconds per model] [passes] [--paced]
#include "../../Source/StudioPerformance.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>
#include <vector>

namespace {
using Clock = std::chrono::steady_clock;
constexpr int rate = 48000;
constexpr int block = 256;
using Samples = std::array<float,block>;

[[noreturn]] void fail(int model, int frame, const char* problem)
{
    std::fprintf(stderr,"Model %d frame %d: %s\n", model, frame, problem);
    std::exit(1);
}

std::uint64_t run(int model, int seconds, bool paced)
{
    const int blocks = (seconds * rate + block - 1) / block;
    const auto deadline = std::chrono::nanoseconds(1000000000LL * block / rate);
    auto clock = Clock::now();
    std::vector<double> timings(blocks);
    StudioPerformance::Bank bank;
    StudioPerformance::Settings preset;
    preset.model = model;
    preset.release = model >= 16 ? 3600.f : 850.f;
    preset.attack = model >= 16 ? 600.f : 0.f;
    preset.gain = -12;
    bank.configure(rate,preset);
    Samples samples, other;
    std::uint64_t signature = 14695981039346656037ULL;
    unsigned late = 0, subnormal = 0;
    float peak = 0;
    const bool drums = model == StudioPerformance::drumKit;
    // Hold a single key across the entire trial. Other channels exercise
    // voice stealing, controllers, re-strikes and interruptions independently.
    bank.noteOn(0, drums ? 51 : 57, 84);
    const int interval = drums ? 46 : model == 12 ? 72 : 63;
    for (int i=0; i<blocks; ++i)
    {
        const auto start = Clock::now();
        if (i%375 == 0)
        {
            preset.glide = (i/375)%2 ? 14.f : 0.f;
            bank.configure(rate,preset);
        }
        if (i%9 == 0)
        {
            const int n = i/9;
            const int ch = 1+n%7;
            const int key = drums ? 35 + n%47 : 45 + ch;
            bank.control(ch,64,(n*23)%128);
            bank.control(ch,1,(n*19)%128);
            if (model >= 16) bank.control(ch,74,(n*31)%128);
            bank.noteOn(ch,key,21+(n*13)%107);
            bank.gesture(ch,key,(n%5-2)*.5f,(n%11)*.1f,(n%9-4)*.07f);
        }
        if (i%9 == 7)
        {
            const int ch = 1+(i/9)%7;
            bank.noteOff(ch,drums ? 35 + (i/9)%47 : 45+ch);
        }
        if (i%32 == 0)
        {
            const int index = i/32;
            const int ch = 8 + index%8;
            bank.pressure(ch,index%8*.12f);
            bank.bend(ch,float(index%13-6));
            bank.control(ch,74,index*31%128);
            if (drums) bank.control(ch,4,index*13%128);
            if (index%37 == 0) bank.control(ch,121,0);
            if (index%43 == 0) bank.control(ch,123,0);
            bank.noteOn(ch,drums ? 42 : 60,105);
        }
        if (i%32 == 12)
        {
            const int ch = 8 + (i/32)%8;
            bank.noteOn(ch,interval,60);
        }
        if (i%32 == 24)
        {
            const int ch = 8 + (i/32)%8;
            if (drums && (i/32)%3 == 0) bank.control(ch,4,127);
            bank.noteOff(ch,interval);
            bank.noteOff(ch,drums ? 42 : 60);
        }
        bank.render(samples.data(),block,other.data());
        const auto spent = Clock::now() - start;
        if (spent > deadline) ++late;
        timings[i] = std::chrono::duration<double,std::micro>(spent).count();
        for (auto* plane : {&samples,&other})
        for (float x : *plane)
        {
            if (!std::isfinite(x) || std::abs(x) > 1.f)
                fail(model,i*block,"unbounded audio");
            if (std::fpclassify(x) == FP_SUBNORMAL) ++subnormal;
            peak = std::max(peak,std::abs(x));
            std::uint32_t bits;
            std::memcpy(&bits,&x,sizeof(bits));
            signature ^= bits;
            signature *= 1099511628211ULL;
        }
        if (paced)
        {
            clock += deadline;
            if (clock + std::chrono::milliseconds(50) < Clock::now()) clock = Clock::now();
            std::this_thread::sleep_until(clock);
        }
    }
    if (peak < .001f) fail(model,seconds*rate,"silent bank");
    for (int ch=0; ch<16; ++ch) bank.control(ch,123,0);
    for (int repeat=0; repeat<3; ++repeat) bank.render(samples.data(),block,other.data());
    // A stolen voice may retain a very short independent dezipper.
    for (int ch=0; ch<16; ++ch) bank.control(ch,120,0);
    bank.render(samples.data(),block,other.data());
    for (auto* plane : {&samples,&other})
        for (float x : *plane) if (x != 0.f) fail(model,seconds*rate,"panic left audio");
    std::sort(timings.begin(),timings.end());
    std::printf("model=%02d signature=%016llx peak=%.4f blocks=%d p95_us=%.1f p99_us=%.1f max_us=%.1f late=%u subnormal=%u\n",
                model,static_cast<unsigned long long>(signature),peak,blocks,
                timings[blocks*95/100],timings[blocks*99/100],timings.back(),late,subnormal);
    std::fflush(stdout);
    return signature;
}

int number(const char* arg, int max)
{
    char* end = nullptr;
    const auto n = std::strtol(arg,&end,10);
    return *end || n < 1 || n > max ? 0 : int(n);
}
}

int main(int argc, char** argv)
{
    const int seconds = argc > 1 ? number(argv[1],1800) : 2;
    const int passes = argc > 2 ? number(argv[2],100) : 2;
    const bool paced = argc == 4 && std::strcmp(argv[3],"--paced") == 0;
    if (!seconds || !passes || (argc>=4 && !paced)) return 2;
    std::array<std::uint64_t,19> expected {};
    for (int pass=1; pass<=passes; ++pass)
    {
        std::printf("pass=%d seconds_per_model=%d paced=%d\n",pass,seconds,int(paced));
        for (int model=1; model<=18; ++model)
        {
            const auto result = run(model,seconds,paced);
            if (pass > 1 && expected[model]!=result) fail(model,seconds*rate,"nondeterministic repeat");
            expected[model] = result;
        }
    }
}

// Source positions, side headroom, tails and mono compatibility. No devices.
#include "../../Source/StudioPerformance.h"
#include <cstdio>
#include <cstdlib>
#include <memory>

namespace {
using StudioPerformance::Bank;

void require(bool condition, int model, const char* reason)
{
    if (condition) return;
    std::fprintf(stderr,"Studio model %d: %s\n",model,reason);
    std::exit(EXIT_FAILURE);
}

void compare(int model,int sr,int note,int panSign)
{
    constexpr int block=257;
    auto mono=std::make_unique<Bank>(), stereo=std::make_unique<Bank>();
    StudioPerformance::Settings p{model};
    p.release=700;
    p.attack=80;
    p.gain=0;
    float maxError=0;
    double difference=0, energy=0,left=0,right=0;
    const int count=sr/block;
    std::array<float,block> l{},r{},m{};
    for(auto* b:{mono.get(),stereo.get()})
    {
        b->configure(float(sr),p);
        b->noteOn(0,note,115);
    }
    for(int i=0;i<count;++i)
    {
        for(auto* b:{mono.get(),stereo.get()})
        {
            if(i==count/4)b->control(0,74,112);
            if(i==count/2)b->noteOff(0,note);
        }
        mono->render(m.data(),block);
        stereo->render(l.data(),43,r.data());
        stereo->render(l.data()+43,block-43,r.data()+43);
        for(int j=0;j<block;++j)
        {
            require(std::abs(l[j])<=1 && std::abs(r[j])<=1,model,"unbounded stereo");
            maxError=std::max(maxError,std::abs((l[j]+r[j])*.5f-m[j]));
            left+=l[j]*l[j];right+=r[j]*r[j];
            difference+=(l[j]-r[j])*(l[j]-r[j]);energy+=m[j]*m[j];
        }
    }
    require(maxError<=1.e-6f && energy>.0001,model,"mono fold or block independence failed");
    if(panSign==0)require(difference==0,model,"centre voice moved");
    else if(panSign==2)require(difference>.001*energy && difference<3.5*energy,model,"unusable width");
    else require(panSign*(right-left)>.1*energy,model,"wrong seat");
    if(sr==48000)std::printf("%02d %3d  side/mid RMS %.4f  fold error %.2g\n",
        model,note,std::sqrt(difference/(4*energy)),double(maxError));
}

void stress(int model)
{
    auto bank=std::make_unique<Bank>();
    bank->configure(48000,{model,.7f,.95f,0,900,0,50});
    std::array<float,341> l{},r{};
    for(int i=0;i<256;++i)
    {
        bank->noteOn(i%3,model==14?35+i%47:28+i%63,127);
        bank->render(l.data(),int(l.size()),r.data());
        for(size_t j=0;j<l.size();++j)
            require(std::abs(l[j])<=1 && std::abs(r[j])<=1,model,"steal exceeded headroom");
    }
    for(int ch=0;ch<3;++ch)bank->control(ch,120,0);
    bank->render(l.data(),int(l.size()),r.data());
    for(size_t j=0;j<l.size();++j)require(l[j]==0 && r[j]==0,model,"panic left a side tail");
}
}
int main()
{
    for(int sr:{8000,44100,48000,96000})
    {
        for(int model:{2,13,16,17,18})compare(model,sr,60,2);
        for(int model:{1,3,4,5,6,7,8,9,10,11,15})compare(model,sr,60,0);
        compare(12,sr,41,-1);
        compare(12,sr,77,1);
        compare(14,sr,36,0);
        compare(14,sr,46,-1);
        compare(14,sr,51,1);
    }
    for(int model:{2,12,13,14,16,17,18})stress(model);
}

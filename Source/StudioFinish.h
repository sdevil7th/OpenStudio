#pragma once
#include <array>
#include <atomic>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

// Version 2 master settings. Control thread publishes normalized coefficients
// from masterFinish.ts. Audio reads once per block and never waits for a writer.
struct StudioFinishControl {
    using Params = std::array<float, 12>;
    std::array<std::atomic<float>, 12> values {};
    std::atomic<unsigned> serial {0};

    bool publish(const Params& p) noexcept {
        constexpr Params lo {0, .25f, .25f, .25f, 0, 0, -.1f, 0, 0, .01f, 0, 0};
        constexpr Params hi {4, 3, 3, 3, 1, 1, .5f, .5f, 1, .76f, .7f, .001f};
        for (size_t i=0; i<p.size(); ++i)
            if (!std::isfinite(p[i]) || (p[0]==0 ? p[i]!=0 : (p[i]<lo[i] || p[i]>hi[i]))) return false;
        serial.fetch_add(1);
        for (size_t i=0; i<p.size(); ++i) values[i].store(p[i]);
        serial.fetch_add(1);
        return true;
    }
    bool read(Params& target) const noexcept {
        const auto before=serial.load();
        if (before&1u) return false;
        Params copy {};
        for (size_t i=0; i<copy.size(); ++i) copy[i]=values[i].load();
        if (before!=serial.load()) return false;
        target=copy;
        return true;
    }
};

class StudioFinish {
public:
    // Allocated when the engine is constructed or before an offline pass.
    StudioFinish(): dl(capacity),dr(capacity),rl(8192),rr(8192) {}
    StudioFinishControl::Params p {};
    template<class T> void process(T* left,T* right,int count,double rate,int64_t start) noexcept {
        if (!left || !right || rate<8000 || rate>192000 || !p[0]) { next=-1; return; }
        if (start!=next || rate!=sampleRate) {
            n=0;seed=17;lowL=lowR=highL=highR=fast=slow=0;
            sampleRate=rate;
            a=1-std::exp(-6.283185307179586*220/rate);
            b=1-std::exp(-6.283185307179586*4200/rate);
            f=48000/rate;
        }
        next=start+count;
        const auto delay=static_cast<unsigned>(std::round(rate*p[9]));
        const auto al=static_cast<unsigned>(std::round(1487/f)),ar=static_cast<unsigned>(std::round(1747/f));
        for (int k=0; k<count; ++k) {
            const double x=left[k]*p[0], y=right[k]*p[0];
            lowL+=a*(x-lowL); lowR+=a*(y-lowR);
            highL+=b*(x-highL); highR+=b*(y-highR);
            const auto side=.5*p[6]*(x-lowL-y+lowR);
            double u=lowL*p[1]+(highL-lowL)*p[2]+(x-highL)*p[3]+side;
            double v=lowR*p[1]+(highR-lowR)*p[2]+(y-highR)*p[3]-side;
            const auto peak=std::max(std::abs(u),std::abs(v));
            fast+=(peak-fast)*(peak>fast?.06:.001)*f;
            slow+=(peak-slow)*.00032*f;
            const auto factor=(1+p[7]*std::max(0.,fast-slow))/(1+p[5]*std::max(0.,fast-.18));
            u*=factor; v*=factor;
            if (p[4]>0) { u=std::tanh(p[4]*u)/p[4];v=std::tanh(p[4]*v)/p[4]; }
            if (p[8]) {
                const auto i=n%capacity,j=(i+capacity-delay)%capacity;
                const auto m=n%al,h=n%ar;
                const auto l=n<delay?0.f:dl[j],r=n<delay?0.f:dr[j];
                const auto e=n<al?0.f:rl[m],g=n<ar?0.f:rr[h];
                dl[i]=static_cast<float>(x-lowL+r*p[10]);dr[i]=static_cast<float>(y-lowR+l*p[10]);
                rl[m]=static_cast<float>(l+.45*e+.28*g);rr[h]=static_cast<float>(r+.45*g-.28*e);
                const auto wet=p[8]/(1+fast);
                u+=wet*(r*.43+e*.3);v+=wet*(l*.43+g*.3);
                ++n;
            } else n=0;
            if (p[11]) {
                seed=seed*1664525u+1013904223u;
                const auto noise=p[11]*(seed/2147483648.-1)*std::min(1.,slow*100);
                u+=noise;v+=noise;
            }
            const auto trim=1/std::max(1.,std::max(std::abs(u),std::abs(v))/.89);
            left[k]=static_cast<T>(u*trim);right[k]=static_cast<T>(v*trim);
        }
    }
private:
    static constexpr unsigned capacity=192000;
    std::vector<float> dl,dr,rl,rr;
    double lowL=0,lowR=0,highL=0,highR=0,fast=0,slow=0,sampleRate=0,a=0,b=0,f=0;
    uint32_t seed=17;
    uint64_t n=0;
    int64_t next=-1;
};

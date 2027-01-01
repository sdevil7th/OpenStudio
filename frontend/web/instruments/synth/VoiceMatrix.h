#pragma once
#include "BuiltInSynthMatrix.h"

// One bounded, immutable routing snapshot per offline note. Construct the
// desktop helper's steady-state frame directly, with no selector transitions.
// The controller lane is a single performance shared by all note channels.
namespace {
struct VoiceMatrix {
    BuiltInSynthMatrix::Frame frame {};
    BuiltInSynthMatrix::Destinations values {};
    BuiltInSynthOscillators::Frame oscillators {};
    bool releaseRouted=false;

    bool prepare(const float* inputs, int a, int b) {
        oscillators.selected={a,b};
        if (a<0 || a>3 || b<0 || b>3) return false;
        for (auto& macro:frame.macros) {
            macro=*inputs++;
            if (!(macro>=0 && macro<=1)) return false;
        }
        for (auto& route:frame.routes) {
            const float source=*inputs++, target=*inputs++, amount=*inputs++;
            if (!(source>=0 && source<=12 && source!=8 && source==std::floor(source) &&
                  target>=0 && target<28 && target!=8 && target==std::floor(target) &&
                  amount>=-1 && amount<=1)) return false;
            route.source=int(source);
            route.target=int(target);
            route.amount=amount;
            releaseRouted|=route.target==13 && amount!=0;
        }
        return true;
    }

    void next(float velocity,float expression,float bend,float key,float amp,float filter,float lfo) {
        values=BuiltInSynthMatrix::applyExtended(frame,{0,velocity,expression,bend,key,amp,filter,lfo,0,
            frame.macros[0],frame.macros[1],frame.macros[2],frame.macros[3]});
    }
};
}

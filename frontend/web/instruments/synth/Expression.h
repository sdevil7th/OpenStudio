#pragma once

// One offline voice at a time. JS writes a bounded array of absolute sample
// offsets and normalized targets. Disabled voices take the original path.
namespace {
struct GesturePoint { float frame, ratio, pressure, slide; };
struct PerNote {
    GesturePoint points[512];
    unsigned count=0, index=0;
    float ratio=1, pressure=0, slide=0, low=0;
    void reset(unsigned n) {
        count=n;
        index=0;
        ratio=1;
        pressure=slide=low=0;
    }
    float next(unsigned i) {
        while(index<count && points[index].frame<=i) ++index;
        if(!index) return 1;
        const auto& p=points[index-1];
        const float smoothing=i ? .042f : 1.f;
        ratio+=smoothing*(juce::jlimit(.0625f,16.f,p.ratio)-ratio);
        pressure+=smoothing*(juce::jlimit(0.f,1.f,p.pressure)-pressure);
        slide+=smoothing*(juce::jlimit(-1.f,1.f,p.slide)-slide);
        return ratio;
    }
    float color(float x) {
        low+=.085f*(x-low);
        return (x+slide*(x-low)*.8f)*(1.f+.5f*pressure);
    }
} expressionLane;
}

extern "C" GesturePoint* perNote(unsigned count) {
    if(count>512) return nullptr;
    expressionLane.reset(count);
    return expressionLane.points;
}

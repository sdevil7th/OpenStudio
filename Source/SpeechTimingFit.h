#pragma once
#include <JuceHeader.h>
#include "signalsmith-stretch.h"
#include <atomic>
#include <cmath>
#include <stdexcept>

// Offline only. Consume the whole phrase, compensate algorithmic latency and
// retain exactly the requested sample interval. Never trim input speech to fit.
template<class AfterBlock>
inline juce::AudioBuffer<float> fitSpeechTimingWithProgress(const juce::AudioBuffer<float>& source,
    double sampleRate, int targetSamples, const std::atomic<bool>& cancelled, AfterBlock afterBlock)
{
    const auto length=source.getNumSamples(), channels=source.getNumChannels();
    const double ratio=static_cast<double>(targetSamples)/juce::jmax(1,length);
    if(sampleRate<8000||sampleRate>48000||length<=0||length>sampleRate*30||channels<1||channels>2
        ||targetSamples<sampleRate*.5||targetSamples>sampleRate*30||ratio<.8-1e-6||ratio>1.25+1e-6)
        throw std::runtime_error("Timing fit needs 0.5–30 seconds and 80–125% of the original duration.");
    if(cancelled.load())throw std::runtime_error("Speech timing fit cancelled.");
    if(targetSamples==length)return juce::AudioBuffer<float>(source);
    signalsmith::stretch::SignalsmithStretch<float> stretch{0};
    stretch.presetDefault(channels,static_cast<float>(sampleRate));stretch.setTransposeFactor(1);
    const int inputLatency=stretch.inputLatency(),outputLatency=stretch.outputLatency();
    juce::AudioBuffer<float> padded(channels,length+inputLatency);padded.clear();
    for(int c=0;c<channels;++c)padded.copyFrom(c,0,source,c,0,length);
    stretch.seek(padded.getArrayOfReadPointers(),inputLatency,1/ratio);
    juce::AudioBuffer<float> output(channels,targetSamples+outputLatency);
    int inputCursor=inputLatency;
    for(int cursor=0;cursor<targetSamples;)
    {
        if(cancelled.load())throw std::runtime_error("Speech timing fit cancelled.");
        const int count=juce::jmin(256,targetSamples-cursor);
        const int next=inputLatency+static_cast<int>(std::llround(static_cast<double>(cursor+count)*length/targetSamples));
        const float* input[2]{};float* out[2]{};
        for(int c=0;c<channels;++c){input[c]=padded.getReadPointer(c,inputCursor);out[c]=output.getWritePointer(c,cursor);}
        stretch.process(input,next-inputCursor,out,count);inputCursor=next;cursor+=count;
        afterBlock(cursor);
    }
    float* tail[2]{};for(int c=0;c<channels;++c)tail[c]=output.getWritePointer(c,targetSamples);
    stretch.flush(tail,outputLatency);
    juce::AudioBuffer<float> result(channels,targetSamples);
    for(int c=0;c<channels;++c)result.copyFrom(c,0,output,c,outputLatency,targetSamples);
    return result;
}

inline juce::AudioBuffer<float> fitSpeechTiming(const juce::AudioBuffer<float>& source,
    double sampleRate, int targetSamples, const std::atomic<bool>& cancelled)
{
    return fitSpeechTimingWithProgress(source, sampleRate, targetSamples, cancelled, [](int) {});
}

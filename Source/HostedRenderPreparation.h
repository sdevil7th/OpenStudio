#pragma once
#include <JuceHeader.h>
#include <algorithm>
#include <chrono>
#include <functional>
#include <stdexcept>

namespace HostedRenderPreparation {
// Narrow compatibility rule for the measured asynchronous amp/cab activation.
// Other versions and VST classes keep their normal prepare/reset sequence.
inline bool needsSilentStartup(juce::AudioProcessor& processor) {
   #if JUCE_WINDOWS
    auto* plugin=dynamic_cast<juce::AudioPluginInstance*>(&processor);
    if (!plugin) return false;
    juce::PluginDescription d;
    plugin->fillInPluginDescription(d);
    return d.pluginFormatName=="VST3" && d.uniqueId==0x64d69c5c
        && d.name=="AmpliTube 5" && d.manufacturerName=="IK Multimedia" && d.version=="5.10.7";
   #else
    juce::ignoreUnused(processor); return false;
   #endif
}

template <class Sample>
bool prime(juce::AudioProcessor& processor,int channels,int blockSize,const std::function<bool()>& keepRunning) {
    juce::AudioBuffer<Sample> silence(channels,blockSize);
    juce::MidiBuffer empty;
    for (int n=0;n<128;++n) {
        if (keepRunning && !keepRunning()) return false;
        silence.setNotClear();
        silence.clear();
        empty.clear();
        processor.processBlock(silence,empty);
    }
    // The vendor starts loading from process(). Give its worker the measured
    // completion window. The real event loop stays free during normal exports.
    const auto until=std::chrono::steady_clock::now()+std::chrono::milliseconds(500);
    while (std::chrono::steady_clock::now()<until) {
        if (keepRunning && !keepRunning()) return false;
        juce::Thread::sleep(5);
    }
    return true;
}

inline bool prepare(juce::AudioProcessor& processor,int blockSize,const std::function<bool()>& keepRunning) {
    const auto channels=std::max({2,processor.getTotalNumInputChannels(),processor.getTotalNumOutputChannels()});
    if (channels>32) throw std::runtime_error("Unsupported AmpliTube bus layout during offline preparation.");
    // The project clock, MIDI scheduler, chain, meters and output writer never
    // see these blocks. Reset on the hosted-control thread before real samples.
    return processor.isUsingDoublePrecision()
        ? prime<double>(processor,channels,blockSize,keepRunning)
        : prime<float>(processor,channels,blockSize,keepRunning);
}
}

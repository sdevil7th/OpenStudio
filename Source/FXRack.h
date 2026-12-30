#pragma once
#include "BuiltInEffects.h"
#include <array>
#include <memory>
#include <mutex>

/** A bounded stock-device tree. Graph construction and retirement stay off the
    callback; its lease is nonblocking and all audio/MIDI workspaces are prepared. */
class OpenStudioFXRack final : public OpenStudioBuiltInEffect
{
public:
    struct Graph;
    OpenStudioFXRack();
    ~OpenStudioFXRack() override;
    const juce::String getName() const override { return "OpenStudio FX Rack"; }
    bool acceptsMidi() const override { return true; }
    juce::AudioProcessorEditor* createEditor() override;
    bool isBusesLayoutSupported(const BusesLayout&) const override;
    void prepareToPlay(double, int) override;
    void releaseResources() override;
    void reset() override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    double getTailLengthSeconds() const override { return tail.load(); }
    void setInstrumentAllowed(bool allowed) { instrumentAllowed.store(allowed); }
    bool containsInstrument() const noexcept { return instrument.load(); }
    void getStateInformation(juce::MemoryBlock&) override;
    void setStateInformation(const void*, int) override;
    bool restore(const void*, int);
    static juce::var catalog();
    static juce::var regression();
private:
    std::array<juce::AudioParameterFloat*,8> macros {};
    std::mutex configurationLock;
    std::atomic<bool> instrumentAllowed {true};
    mutable juce::SpinLock graphLock;
    std::unique_ptr<Graph> graph;
    juce::var document;
    double rate = 44100;
    int capacity = 512;
    std::atomic<double> tail { 0 };
    std::atomic<bool> instrument { false };
    std::atomic<int> midiOverflows { 0 };
    bool publish(const juce::var&);
};

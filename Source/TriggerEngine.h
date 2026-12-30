#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <memory>
#include <vector>
#include "OfflinePluginTransport.h"

// Audio-slot launcher. Configuration/decoding and reclamation are control/worker
// work; a callback takes one nonblocking lease and renders preloaded sources.
enum class ClipLaunchMode { OneShot, Loop, Toggle };
enum class FollowAction { None, Next, Previous, Random, Stop };
enum class TriggerQuantizeMode { None, Quarter, Half, Bar, TwoBar, FourBar };
class TriggerEngine
{
public:
    struct Grid;
    static constexpr int maxTracks = 32, maxSlots = 32, maxPopulated = 256, maxBlock = 32768, maxCaptureRows = 4096;
    TriggerEngine() = default;
    ~TriggerEngine();
    static std::shared_ptr<Grid> prepare(const juce::var&, const std::atomic<bool>&, juce::String& error);
    static std::vector<juce::String> routes(const std::shared_ptr<Grid>&);
    static bool isMIDIRoute(const std::shared_ptr<Grid>&, const juce::String&);
    void publish(std::shared_ptr<Grid>, const juce::String& revision);
    void reset();
    bool triggerSlot(int lane, int scene);
    bool stopSlot(int lane, int scene);
    bool stopTrack(int lane);
    bool triggerScene(int scene);
    bool hasStretchPrototype() const;
    bool prepareStretchLaunch(int lane, int scene, bool wholeScene, double now, const juce::String& expectedRevision,
                              const std::function<bool()>& alive);
    void stopAll(); // Immediate return to arrangement, including while stopped.
    void setQuantize(TriggerQuantizeMode mode) { quantize.store(static_cast<int>(mode)); }
    void setBaseTempo(double bpm); // Control thread, like tempo-map publication.
    void setMeter(int n, int d) { numerator.store(n); denominator.store(d); }
    void setTempoMarkers(const juce::String& json);
    bool startCapture(const juce::String& id);
    void finishCapture();
    juce::var getCapture(bool retainFiles = false) const;
    bool discardCapture(const juce::String& id, bool keepFiles = false);
    juce::var getGridState() const;
    // Compatibility calls for older scripts. New UI configures the whole grid.
    bool setSlotClip(int lane, int scene, const juce::String&, double duration, double offset = 0);
    bool clearSlot(int lane, int scene);
    class Block
    {
    public:
        Block(TriggerEngine&, double seconds, int count, double rate, bool playing);
        ~Block();
        void replaceAudio(const juce::String& track, juce::AudioBuffer<float>&, bool mono = false) const;
        const juce::MidiBuffer* midiFor(const juce::String& track) const;
        juce::uint64 midiEpoch() const;
        void midiOverflow(const juce::String& track);
        void stopMIDI(const juce::String& track);
        Block(const Block&) = delete; Block& operator=(const Block&) = delete;
    private:
        TriggerEngine& owner;
        const juce::SpinLock::ScopedTryLockType lease;
        Grid* grid = nullptr;
        int samples = 0; double sampleRate = 0, blockStart = 0;
    };
    static juce::var runRegression();
    static juce::var runMIDIRegression();
    static juce::var runStretchRegression(const juce::File&);
private:
    mutable juce::SpinLock lock;
    std::shared_ptr<Grid> current, captureOwner;
    juce::String revision, captureId;
    std::atomic<int> quantize { 3 }, numerator { 4 }, denominator { 4 };
    std::atomic<double> baseTempo { 120 };
    std::vector<OfflinePluginTransport::TempoPoint> markers;
    double lastTime = 0, lastRate = 0;
    bool hasClock = false;
    double lastBeatEnd = 0, lastBaseTempo = 120;
    juce::uint64 lastTempoGeneration = 0;
    juce::uint64 midiGeneration = 1;
    juce::uint64 launchGeneration = 0;
    std::atomic<juce::uint64> tempoGeneration { 0 };
    double beatAt(double) const;
    double secondsAt(double) const;
    void process(Grid&, double, int, double, bool);
    void stopUnlocked(Grid&, int lane, double time);
    void closeCapture(Grid&, int lane, double time);
    void finishUnlocked();
};

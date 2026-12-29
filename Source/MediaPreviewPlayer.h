#pragma once
#include "PlaybackEngine.h"

// Output-only file audition. Preparation, decoding and reclamation happen on
// one worker; the device callback only uses a prepared reader and fixed scratch.
// It has no connection to project clips, transport, recording or offline render.
class MediaPreviewPlayer final : private juce::Thread
{
public:
    MediaPreviewPlayer();
    ~MediaPreviewPlayer() override;
    juce::var start(const juce::String& owner, const juce::String& path, double startSeconds = 0, double endSeconds = -1, bool levelMatch = false);
    juce::var stop(const juce::String& owner);
    juce::var seek(const juce::String& owner, double seconds);
    juce::var setVolume(const juce::String& owner, float decibels);
    juce::var status(const juce::String& owner);
    void setDeviceAvailable(bool available);
    void stopAll();
    bool mayRender() const noexcept { return state.load(std::memory_order_relaxed) == State::playing; }
    void render(float* const* output, int channels, int count, double sampleRate) noexcept;
    static juce::var runRegression();

private:
    enum class State { idle, loading, playing, stopped, ended, error };
    static const char* name(State) noexcept;
    void run() override;
    void cancelLocked(State next);

    juce::CriticalSection lock;
    std::unique_ptr<PlaybackEngine> player;
    const juce::String trackId { "media-explorer-audition" };
    const juce::int64 continuityKey = PlaybackEngine::prepareTrackContinuityKey(trackId);
    juce::AudioBuffer<float> scratch { 2, 1024 };
    std::atomic<State> state { State::idle };
    juce::String session, filePath, error;
    juce::uint64 generation = 0;
    juce::uint32 heartbeat = 0;
    bool deviceAvailable = false;
    double position = 0, duration = 0;
    double rangeStart = 0, rangeEnd = -1;
    bool matchLevels = false;
    float volumeDb = -12, targetGain = juce::Decibels::decibelsToGain(-12.0f), gain = 0;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MediaPreviewPlayer)
};

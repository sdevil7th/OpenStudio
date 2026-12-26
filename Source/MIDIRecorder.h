#pragma once

#include <JuceHeader.h>
#include "MIDIClip.h"
#include <functional>
#include <map>
#include <vector>

/**
 * MIDIRecorder — thread-safe MIDI event accumulation during recording.
 *
 * MIDI driver and virtual keyboard producers append to a short-lived inbox.
 * The message thread consumes batches for preview. The audio callback never
 * enters this recorder.
 * On stop, completed MIDI clips are collected with metadata.
 *
 * Unlike AudioRecorder, MIDI data is tiny so we accumulate in memory
 * (no disk I/O) and optionally export to .mid files after recording stops.
 */
class MIDIRecorder
{
public:
    MIDIRecorder() = default;
    ~MIDIRecorder() = default;

    struct LivePreviewActiveNote
    {
        int note = 60;
        double startTimestamp = 0.0;
    };

    struct LivePreviewRequest
    {
        juce::String trackId;
        uint64_t generation = 0;
        int knownEventCount = 0;
    };

    struct LivePreviewSnapshot
    {
        juce::String trackId;
        uint64_t generation = 0;
        double recordingStartTime = 0.0;
        int totalEventCount = 0;
        std::vector<MIDIEvent> deltaEvents;
        std::vector<LivePreviewActiveNote> activeNotes;
    };

    /// Start recording for a track. Call on message thread.
    void startRecording(const juce::String& trackId, double sampleRate);

    /// MIDI driver or virtual keyboard only. Never call from the audio callback.
    void recordEvent(const juce::String& trackId, double timeInSeconds, const juce::MidiMessage& message);

    /// Set recording start time from the control/message thread.
    void setRecordingStartTime(const juce::String& trackId, double timeInSeconds);

    /// Check if a track is recording (audio-thread safe).
    bool isRecording(const juce::String& trackId) const;

    /// Result returned when recording finishes.
    struct CompletedMIDIRecording
    {
        juce::String trackId;
        juce::File midiFile;       // Path to exported .mid file (empty if export failed)
        double startTime;          // When recording started (seconds)
        double duration;           // Duration of recorded MIDI data
        std::vector<MIDIEvent> events;  // All recorded events (timestamps relative to clip start)
    };

    /// Convert recorded channel messages to the project's editable MIDI format.
    static juce::Array<juce::var> serializeClipEvents(const std::vector<MIDIEvent>& events);

    /// Stop all recordings, export to .mid files, return completed clips.
    /// Call on message thread.
    std::vector<CompletedMIDIRecording> stopAllRecordings(const juce::File& outputFolder, double tempo);
    std::vector<CompletedMIDIRecording> rolloverRecordings(
        const std::vector<juce::String>& trackIds,
        double sampleRate,
        double newStartTime,
        const juce::File& outputFolder,
        double tempo);

    struct PendingRecordings;
    using Pending = std::shared_ptr<PendingRecordings>;
    Pending detachRecordings();
    Pending detachForRollover(const std::vector<juce::String>& trackIds,
                             double sampleRate, double newStartTime);
    static std::vector<CompletedMIDIRecording> finalizeRecordings(
        Pending recordings, const juce::File& outputFolder, double tempo);

    /// Message thread only. Copy and project events outside the producer lock.
    std::vector<LivePreviewSnapshot> getLivePreviewSnapshots(const std::vector<LivePreviewRequest>& requests);
#if JUCE_DEBUG
    std::function<void()> previewBatchProbe;
#endif

    /// Stop a single track recording.
    void stopRecording(const juce::String& trackId);

private:
    struct HeldPreviewNote
    {
        int note = 60;
        int channel = 1;
        double startTimestamp = 0.0;
    };

    struct ActiveMIDIRecording
    {
        juce::String trackId;
        std::vector<MIDIEvent> incoming, batch;
        std::vector<MIDIEvent> events;
        std::vector<size_t> previewNoteIndices;
        std::vector<HeldPreviewNote> activeHeldNotes;
        double startTime = 0.0;          // Timeline start time in seconds
        double sampleRate = 44100.0;
        uint64_t generation = 0;
        ActiveMIDIRecording();
        void appendBatch(bool updatePreview);
        void updateHeldNotes(const MIDIEvent&);
    };

    std::map<juce::String, ActiveMIDIRecording> activeRecordings;
    static std::vector<CompletedMIDIRecording> finalizeDetachedRecordings(
        std::map<juce::String, ActiveMIDIRecording>& recordings,
        const juce::File& outputFolder,
        double tempo);
    mutable juce::CriticalSection recLock;  // Map and producer inbox only.
    std::atomic<uint64_t> nextPreviewGeneration { 1 };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MIDIRecorder)
};

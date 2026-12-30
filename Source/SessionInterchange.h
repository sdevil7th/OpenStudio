#pragma once

#include <JuceHeader.h>
#include <vector>

/**
 * Preliminary internal RPP/EDL conversion helpers. These are not exposed as
 * supported app workflows and have not been qualified against recipient DAWs.
 * No complete RPP parsing or CMX/Pro Tools compatibility is asserted.
 *
 * The legacy importAAF below only checks a header and returns an error.
 * The reviewed audio AAF app workflow uses SessionExchange instead; see
 * docs/session-interchange.md for its supported subset and limitations.
 *
 * Usage:
 *   SessionInterchange interchange;
 *   auto session = interchange.importRPP(rppFile);
 *   if (session.error.isEmpty()) { ... use session.tracks ... }
 *
 *   interchange.exportRPP(outputFile, session);
 *   interchange.exportEDL(outputFile, session);
 */

/** A single clip (audio item) within a track. */
struct SessionClip
{
    juce::String filePath;       // Absolute or relative path to source audio file
    double position = 0.0;       // Position on timeline in seconds
    double length = 0.0;         // Duration in seconds
    double offset = 0.0;         // Offset into the source audio file in seconds
    float volumeDB = 0.0f;       // Clip volume in dB
};

/** A track containing clips and mix properties. */
struct SessionTrack
{
    juce::String name;
    float volumeDB = 0.0f;
    float pan = 0.0f;            // -1.0 (left) to +1.0 (right)
    bool muted = false;
    bool soloed = false;
    std::vector<SessionClip> clips;
};

/** Complete session data — the result of an import or input to an export. */
struct SessionData
{
    double sampleRate = 44100.0;
    double tempo = 120.0;
    std::vector<SessionTrack> tracks;
    juce::String error;          // Non-empty if import failed
};

class SessionInterchange
{
public:
    SessionInterchange();
    ~SessionInterchange();

    // ── Import ──────────────────────────────────────────────────────

    /**
     * Import a REAPER project (.rpp) file.
     * Parses tracks, clips, volume, pan, mute, solo, tempo, and sample rate.
     * Returns SessionData with error set on failure.
     */
    SessionData importRPP(const juce::File& rppFile);

    /**
     * Import an AAF file.
     * Legacy stub; the supported audio subset uses SessionExchange instead.
     * Always returns SessionData with a descriptive error string.
     */
    SessionData importAAF(const juce::File& aafFile);

    // ── Export ──────────────────────────────────────────────────────

    /**
     * Export session as a REAPER project (.rpp) file.
     * Writes preliminary RPP text; recipient compatibility is unqualified.
     * Returns true on success.
     */
    bool exportRPP(const juce::File& outputFile, const SessionData& session);

    /**
     * Export session as a CMX 3600 Edit Decision List (.edl).
     * Preliminary text helper; recipient compatibility is unqualified.
     * Returns true on success.
     */
    bool exportEDL(const juce::File& outputFile, const SessionData& session);

    /** Returns the last error message from an export operation. */
    juce::String getLastError() const { return lastError; }

private:
    juce::String lastError;

    // ── RPP parsing helpers ─────────────────────────────────────────

    /** Parse a single <TRACK ...> block from RPP text. */
    SessionTrack parseRPPTrack(const juce::StringArray& lines, int& index);

    /** Parse a single <ITEM ...> block from RPP text. */
    SessionClip parseRPPItem(const juce::StringArray& lines, int& index);

    /** Parse a <SOURCE ...> block and return the file path. */
    juce::String parseRPPSource(const juce::StringArray& lines, int& index);

    // ── EDL helpers ─────────────────────────────────────────────────

    /** Convert seconds to SMPTE timecode string (HH:MM:SS:FF at 30fps). */
    static juce::String secondsToTimecode(double seconds, double fps = 30.0);

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SessionInterchange)
};

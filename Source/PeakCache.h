#pragma once

#include <JuceHeader.h>
#include "MessageThreadLifetime.h"
#include <memory>
#include <map>
#include <set>
#include <functional>

/**
 * PeakCache — REAPER-inspired multi-resolution peak file system.
 *
 * Generates `.ospeaks` sidecar files alongside audio files containing
 * pre-computed min/max peak data at multiple resolution levels (mipmaps).
 * Cached viewport queries avoid full audio rescans. A miss may reload a sidecar;
 * trimmed boundary buckets use bounded source reads on waveform workers.
 *
 * Mipmap levels (samples per peak): 64, 256, 1024, 4096
 * File format: header + flat float arrays per level (memory-mappable).
 */
class PeakCache
{
public:
    PeakCache();
    ~PeakCache();

    /**
     * Get peaks at a given resolution.  Picks the closest mipmap level
     * that is at or finer than the requested samplesPerPixel.
     *
     * Returns a flat juce::var array:
     *   [numChannels, min_ch0_px0, max_ch0_px0, min_ch1_px0, max_ch1_px0, ...]
     *
     * Returns an empty array if no cache exists yet (call generateAsync first).
     */
    /** startSample: first sample of the audio file to include (0 = from beginning).
     *  This enables viewport-based fetching — only return peaks for the visible window. */
    juce::var getPeaks(const juce::File& audioFile,
                       int samplesPerPixel,
                       int startSample,
                       int numPixels,
                       juce::int64 sourceRangeStartSample = 0,
                       juce::int64 sourceRangeEndSample = -1) const;

    /** Check if a valid, up-to-date cache exists for this audio file. */
    bool hasCachedPeaks(const juce::File& audioFile) const;

    /** Drop in-memory and sidecar peak data for this audio file. */
    void invalidate(const juce::File& audioFile);

    /**
     * Generate peak cache on a background thread.
     * Calls onComplete (on the message thread) when done.
     * If a cache already exists and is up-to-date, calls onComplete immediately.
     */
    void generateAsync(const juce::File& audioFile,
                       std::function<void()> onComplete = nullptr);

    /**
     * Generate peak cache synchronously (blocks the calling thread).
     * Use this for offline rendering or when you need peaks immediately.
     */
    bool generateSync(const juce::File& audioFile);

    static constexpr juce::int64 MAX_RESIDENT_PEAK_BYTES = 256LL * 1024LL * 1024LL;
    juce::int64 getResidentBytes() const { const juce::ScopedLock guard(cacheLock); return residentBytes; }

private:
    // Mipmap resolution levels (samples per peak)
    static constexpr int NUM_LEVELS = 4;
    static constexpr int LEVEL_STRIDES[NUM_LEVELS] = { 64, 256, 1024, 4096 };

    // Peak file magic number and version
    static constexpr uint32_t MAGIC = 0x4f53504b;  // "OSPK"
    static constexpr uint32_t VERSION = 1;

    // File header structure (written to .ospeaks)
    struct PeakFileHeader
    {
        uint32_t magic;
        uint32_t version;
        int64_t  sourceFileSize;      // For invalidation
        int64_t  sourceModTimeMs;     // For invalidation
        double   sampleRate;
        int32_t  numChannels;
        int64_t  totalSamples;
        int32_t  numLevels;
        // Followed by: for each level: int32_t stride, int32_t numPeaks, then float[numPeaks * numChannels * 2]
    };

    // In-memory representation of a single mipmap level
    struct MipmapLevel
    {
        int stride = 0;      // Samples per peak
        int numPeaks = 0;
        int numChannels = 0;
        std::vector<float> data;  // Flat: [min_ch0, max_ch0, min_ch1, max_ch1, ...] × numPeaks
    };

    // In-memory cache entry for a loaded peak file
    struct CacheEntry
    {
        int numChannels = 0;
        double sampleRate = 0.0;
        juce::int64 totalSamples = 0;
        std::vector<MipmapLevel> levels;
    };

    struct SourceVersion
    {
        juce::String key;
        juce::uint64 generation = 0;
        juce::int64 size = 0, modified = 0;
    };

    SourceVersion captureSourceVersion(const juce::File&) const;
    bool isGenerationCurrent(const SourceVersion&) const;
    static bool sourceMatches(const juce::File&, const SourceVersion&);
    std::shared_ptr<const CacheEntry> publishLoadedEntry(const juce::File&, const SourceVersion&,
                                                        std::shared_ptr<const CacheEntry>) const;
    bool generateSyncForVersion(const juce::File&, const SourceVersion&);
    bool claimPendingGeneration(const SourceVersion&);
    void finishPendingGeneration(const SourceVersion&);
    bool publishGeneratedEntry(const juce::File&, const SourceVersion&,
                               std::shared_ptr<const CacheEntry>, juce::TemporaryFile&, bool stagedReady);

    // Get the .ospeaks file path for an audio file
    static juce::File getPeakFilePath(const juce::File& audioFile);

    // Load peak data from a peak cache file into memory
    bool loadFromFile(const juce::File& peakFile, const juce::File& audioFile, CacheEntry& entry) const;

    // Write peak data to a peak cache file
    static bool writeToFile(const juce::File& peakFile, const CacheEntry& entry,
                            int64_t sourceFileSize, int64_t sourceModTimeMs);
    static bool writeStagedFile(const juce::File&, const CacheEntry&, int64_t, int64_t);

    // Generate all mipmap levels from an audio file
    bool buildPeaks(const juce::File& audioFile, CacheEntry& entry);
    std::atomic<bool> stopping { false };
    MessageThreadLifetime completions;
    friend class RuntimeSafetyRegression;
    friend struct PeakCacheGenerationRegressionAccess;

    // In-memory cache: audioFilePath -> CacheEntry
    mutable std::map<juce::String, std::shared_ptr<const CacheEntry>> memoryCache;
    mutable std::map<juce::String, juce::uint64> memoryAccess;
    mutable juce::uint64 accessSerial = 0;
    mutable juce::int64 residentBytes = 0;
    juce::int64 residentLimitBytes = MAX_RESIDENT_PEAK_BYTES;
    static juce::int64 entryBytes(const CacheEntry&);
    void removeMemoryEntryLocked(const juce::String&) const;
    void retainMemoryEntryLocked(const juce::String&, std::shared_ptr<const CacheEntry>) const;
    mutable std::map<juce::String, juce::uint64> sourceGenerations;
    mutable juce::CriticalSection cacheLock;
    // Only final sidecar rename/delete and brief publication checks share this
    // lock. Full-file scanning, staging writes and reads never hold cacheLock.
    mutable juce::CriticalSection publicationLock;
    // Small immutable edge aggregates, built only by clipped-request workers.
    mutable std::map<juce::String, std::vector<float>> boundaryPeaks;
    mutable juce::CriticalSection boundaryLock;

    // Track files currently being generated to prevent duplicate jobs
    std::map<juce::String, juce::uint64> pendingGenerations;
    juce::CriticalSection pendingLock;

    // Keep waveform generation serialized and low-impact; concurrent full-file
    // peak scans can steal disk/CPU from 32/64-sample monitoring callbacks.
    juce::ThreadPool backgroundPool {
        1,
        juce::Thread::osDefaultStackSize,
        juce::Thread::Priority::low
    };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(PeakCache)
};

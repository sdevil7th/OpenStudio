#pragma once
#include <JuceHeader.h>
#include <atomic>
#include <cmath>
#include <functional>
#include <limits>
#include <stdexcept>
#include <thread>
#if JUCE_WINDOWS
 #ifndef NOMINMAX
  #define NOMINMAX
 #endif
 #include <windows.h>
#else
 #include <sys/stat.h>
#endif

namespace VideoDeliverySpace
{
using Bytes = juce::int64;
constexpr Bytes minimumFree = 64 * 1024 * 1024;
constexpr Bytes admissionMargin = 2 * minimumFree;

inline Bytes add(Bytes a, Bytes b)
{
    if (a < 0 || b < 0 || a > std::numeric_limits<Bytes>::max() - b)
        throw std::runtime_error("Video delivery size exceeds supported storage accounting.");
    return a + b;
}

inline Bytes multiply(Bytes a, Bytes b)
{
    if (a < 0 || b < 0 || (b != 0 && a > std::numeric_limits<Bytes>::max() / b))
        throw std::runtime_error("Video delivery size exceeds supported storage accounting.");
    return a * b;
}

inline int h264Bitrate(int width, int height, double fps)
{
    return juce::jlimit(2000000, 30000000, static_cast<int>(std::llround(width * height * fps * .15)));
}

enum class PictureStaging { applicationWorkspace, destination, insufficientSpace };

struct Plan {
    Bytes destination, workspace;
    bool fits(Bytes availableAtDestination, Bytes availableAtWorkspace, bool sharedVolume) const
    {
        if (workspace == 0) return availableAtDestination >= add(destination, admissionMargin);
        if (sharedVolume) return std::min(availableAtDestination, availableAtWorkspace) >= add(add(destination, workspace), admissionMargin);
        return availableAtDestination >= add(destination, admissionMargin) && availableAtWorkspace >= add(workspace, admissionMargin);
    }

    PictureStaging selectStaging(Bytes availableAtDestination, Bytes availableAtWorkspace, bool sharedVolume) const
    {
        if (fits(availableAtDestination, availableAtWorkspace, sharedVolume))
            return PictureStaging::applicationWorkspace;
        if (workspace > 0 && !sharedVolume && fits(availableAtDestination, availableAtDestination, true))
            return PictureStaging::destination;
        return PictureStaging::insufficientSpace;
    }
};

// Inputs are the already validated, frame-rounded delivery range and output layout.
inline Plan estimate(int width, int height, int frames, double fps, int stems, bool copy, Bytes sourceBytes,
                     bool uhd, bool lossless, bool h264)
{
    const auto seconds = frames / fps;
    const auto pcm = multiply(static_cast<Bytes>(std::ceil(seconds * 48000)), 8);
    const auto wavs = multiply(add(pcm, 4096), 1 + stems);
    const auto movieAudio = lossless ? pcm : static_cast<Bytes>(std::ceil(seconds * 32000));
    if (copy) return { add(add(wavs, movieAudio), sourceBytes), 0 };
    const auto pixels = multiply(width, height);
    // Preserve the UHD full-range, three-bytes-per-pixel allowance for each
    // picture copy. At regular sizes reserve a four-second raw-picture working
    // window. Encoded FFV1 and variable-quality MPEG-4 have data-dependent sizes.
    const auto window = std::min(frames, static_cast<int>(std::ceil(4 * fps)));
    const auto picture = multiply(multiply(pixels, uhd ? frames : window), 3);
    const auto movie = h264 ? std::max(picture, static_cast<Bytes>(std::ceil(seconds * h264Bitrate(width, height, fps) / 8))) : picture;
    return { add(add(wavs, movieAudio), movie), picture };
}

inline bool sameVolume(const juce::File& a, const juce::File& b)
{
#if JUCE_WINDOWS
    // Resolve the volume that owns the directory, including a nested mount.
    const auto serial = [](const juce::File& directory) -> DWORD {
        wchar_t mount[MAX_PATH+1]{};
        DWORD id=0;
        if (!GetVolumePathNameW(directory.getFullPathName().toWideCharPointer(),mount,MAX_PATH)
            || !GetVolumeInformationW(mount,nullptr,0,&id,nullptr,nullptr,nullptr,0)) return 0;
        return id;
    };
    const auto first=serial(a), second=serial(b);
    return first == 0 || second == 0 || first == second;
#else
    struct stat first{}, second{};
    return ::stat(a.getFullPathName().toRawUTF8(), &first) != 0 || ::stat(b.getFullPathName().toRawUTF8(), &second) != 0
        || first.st_dev == second.st_dev;
#endif
}

inline Bytes availableBytes(const juce::File& directory)
{
#if JUCE_WINDOWS
    // A mounted folder may live on a different volume from its drive letter.
    // The first result also respects the calling user's disk quota.
    ULARGE_INTEGER available{};
    if (!GetDiskFreeSpaceExW(directory.getFullPathName().toWideCharPointer(), &available, nullptr, nullptr))
        return -1;
    return static_cast<Bytes>(std::min<ULONGLONG>(available.QuadPart, std::numeric_limits<Bytes>::max()));
#else
    return directory.getBytesFreeOnVolume();
#endif
}

// The existing renderer and owned FFmpeg process both consume atomic
// cancellation. Combine user cancellation with storage pressure without
// issuing filesystem calls from the renderer's audio processing loop.
class Monitor {
public:
    Monitor(const std::atomic<bool>& requested, std::function<bool()> aboveFloor)
        : userCancelled(requested), hasSpace(std::move(aboveFloor)), worker([this] {
            while (!finished.wait(100))
            {
                if (userCancelled.load()) { stopped.store(true); return; }
                if (!hasSpace()) { lowSpace.store(true); stopped.store(true); return; }
            }
        }) {}
    ~Monitor() { finished.signal(); worker.join(); }
    void check()
    {
        if (userCancelled.load()) throw std::runtime_error("Video delivery cancelled.");
        if (lowSpace.load() || !hasSpace())
        {
            lowSpace.store(true);
            stopped.store(true);
            throw std::runtime_error("Video delivery stopped because the workspace or destination ran low on free space.");
        }
    }
    const std::atomic<bool>& cancellation() const { return stopped; }
private:
    const std::atomic<bool>& userCancelled;
    std::function<bool()> hasSpace;
    std::atomic<bool> lowSpace {false}, stopped {false};
    juce::WaitableEvent finished;
    std::thread worker;
};
}

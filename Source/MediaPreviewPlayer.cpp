#include <algorithm>
#include "MediaPreviewPlayer.h"

MediaPreviewPlayer::MediaPreviewPlayer() : juce::Thread("Media Explorer preparation")
{
    startThread(juce::Thread::Priority::normal);
}

MediaPreviewPlayer::~MediaPreviewPlayer()
{
    signalThreadShouldExit();
    notify();
    stopThread(-1); // Called after the audio device has stopped.
}

const char* MediaPreviewPlayer::name(State value) noexcept
{
    switch (value)
    {
        case State::loading: return "loading";
        case State::playing: return "playing";
        case State::stopped: return "stopped";
        case State::ended: return "ended";
        case State::error: return "error";
        default: return "idle";
    }
}

void MediaPreviewPlayer::cancelLocked(State next)
{
    ++generation;
    state = next;
    notify();
}

juce::var MediaPreviewPlayer::start(const juce::String& owner, const juce::String& path, double startSeconds, double endSeconds, bool levelMatch)
{
    {
        const juce::ScopedLock guard(lock);
        if (session != owner || matchLevels != levelMatch)
        {
            volumeDb = -12;
            targetGain = juce::Decibels::decibelsToGain(-12.0f);
        }
        matchLevels = levelMatch;
        session = owner;
        filePath = path;
        rangeStart = startSeconds;
        rangeEnd = endSeconds;
        position = startSeconds;
        duration = 0;
        error.clear();
        heartbeat = juce::Time::getMillisecondCounter();
        if (owner.isEmpty() || !juce::File::isAbsolutePath(path))
            error = "Choose an audio file with an absolute path.";
        else if (!std::isfinite(startSeconds) || startSeconds < 0 || !std::isfinite(endSeconds)
            || (endSeconds != -1 && endSeconds <= startSeconds))
            error = "The audition range is invalid.";
        else if (!deviceAvailable)
            error = "No audio output is available. Choose an output in Audio Settings.";
        cancelLocked(error.isEmpty() ? State::loading : State::error);
    }
    return status(owner);
}

juce::var MediaPreviewPlayer::stop(const juce::String& owner)
{
    {
        const juce::ScopedLock guard(lock);
        if (owner == session) cancelLocked(State::stopped);
    }
    return status(owner);
}

void MediaPreviewPlayer::stopAll()
{
    const juce::ScopedLock guard(lock);
    cancelLocked(State::stopped);
}

void MediaPreviewPlayer::setDeviceAvailable(bool available)
{
    const juce::ScopedLock guard(lock);
    deviceAvailable = available;
    if (state == State::playing || state == State::loading)
    {
        error = "Audio output changed or stopped. Start the preview again when the device is ready.";
        cancelLocked(State::error);
    }
}

juce::var MediaPreviewPlayer::seek(const juce::String& owner, double seconds)
{
    {
        const juce::ScopedLock guard(lock);
        if (owner == session && duration > 0 && deviceAvailable && std::isfinite(seconds))
        {
            position = juce::jlimit(juce::jmin(rangeStart, duration), duration, seconds);
            error.clear();
            heartbeat = juce::Time::getMillisecondCounter();
            cancelLocked(position >= duration ? State::ended : State::loading);
        }
    }
    return status(owner);
}

juce::var MediaPreviewPlayer::setVolume(const juce::String& owner, float decibels)
{
    {
        const juce::ScopedLock guard(lock);
        if (owner == session && std::isfinite(decibels))
        {
            volumeDb = juce::jlimit(-60.0f, 0.0f, decibels);
            targetGain = juce::Decibels::decibelsToGain(volumeDb, -60.0f);
        }
    }
    return status(owner);
}

juce::var MediaPreviewPlayer::status(const juce::String& owner)
{
    State current = State::idle;
    juce::String path, message;
    double cursor = 0, length = 0;
    float level = -12;
    {
        const juce::ScopedLock guard(lock);
        if (owner == session)
        {
            heartbeat = juce::Time::getMillisecondCounter();
            current = state.load();
            path = filePath;
            cursor = position;
            length = duration;
            if (current == State::error) message = error;
        }
        level = volumeDb;
    }
    // Construct bridge objects outside the publication lock. Polling must not
    // hold up the callback while allocating or serialising status properties.
    auto* result = new juce::DynamicObject();
    result->setProperty("state", name(current));
    result->setProperty("path", path);
    result->setProperty("position", cursor);
    result->setProperty("duration", length);
    result->setProperty("volumeDb", level);
    result->setProperty("error", message);
    return result;
}

void MediaPreviewPlayer::run()
{
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    juce::String loadedPath;
    double loadedDuration = 0;
    while (!threadShouldExit())
    {
        std::unique_ptr<PlaybackEngine> prepared;
        juce::String path;
        juce::uint64 ticket = 0;
        double offset = 0;
        double requestedEnd = -1, requestedStart = 0;
        bool match = false;
        float matchedDb = -12.0f;
        bool load = false;
        {
            const juce::ScopedLock guard(lock);
            load = state == State::loading;
            if (state != State::playing) prepared = std::move(player);
            if (load) { path = filePath; ticket = generation; offset = position; requestedEnd = rangeEnd; requestedStart = rangeStart; match = matchLevels; }
        }
        if (!load)
        {
            prepared.reset(); // Never reclaim a reader on the audio callback.
            wait(100);
            continue;
        }

        juce::String failure;
        double length = loadedDuration;
        if (!prepared || path != loadedPath)
        {
            prepared.reset();
            const juce::File file(path);
            std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(file));
            if (!reader || reader->lengthInSamples <= 0 || !std::isfinite(reader->sampleRate)
                || reader->sampleRate < 8000 || reader->sampleRate > 384000
                || reader->numChannels < 1 || reader->numChannels > 2)
                failure = juce::String::fromUTF8("Cannot preview this file. Use a readable mono or stereo audio file (8–384 kHz).");
            else
            {
                length = static_cast<double>(reader->lengthInSamples) / reader->sampleRate;
                reader.reset();
                prepared = std::make_unique<PlaybackEngine>();
                prepared->addClip(file, 0, length, trackId, 0, 0, 0.005, 0.01, "audition");
                if (prepared->getAudioDataCachedFileCount() + prepared->getFullyDecodedSourceCount() == 0)
                {
                    failure = "The audio file could not be opened for playback. It may have moved or become unreadable.";
                    prepared.reset();
                }
                loadedPath = path;
                loadedDuration = length;
            }
        }
        // Speech A/B only. Measure a bounded interval on this preparation
        // thread. RMS matching is audition gain only, never printed to a take.
        if (prepared && match && requestedStart < length)
        {
            std::unique_ptr<juce::AudioFormatReader> meter(formats.createReaderFor(juce::File(path)));
            if(meter && meter->numChannels<=2 && meter->numChannels>0 && meter->sampleRate>=8000 && meter->sampleRate<=384000)
            {
                const double end=juce::jmin(length, requestedStart+60.0, requestedEnd<0?length:requestedEnd);
                const auto limit=juce::jmin(meter->lengthInSamples,static_cast<juce::int64>(std::llround(end*meter->sampleRate)));
                const int channels=static_cast<int>(meter->numChannels);
                juce::AudioBuffer<float> block(channels,4096);
                double energy=0, count=0;
                for(auto cursor=static_cast<juce::int64>(std::llround(requestedStart*meter->sampleRate));cursor<limit && !threadShouldExit();)
                {
                    const int n=static_cast<int>(std::min<juce::int64>(4096,limit-cursor));
                    if(!meter->read(&block,0,n,cursor,true,true)){count=0;break;}
                    for(int ch=0;ch<channels;++ch)
                    {
                        const double rms=block.getRMSLevel(ch,0,n);
                        energy+=rms*rms*n;
                        count+=n;
                    }
                    cursor+=n;
                }
                if(count>0 && std::isfinite(energy) && energy>0)
                    matchedDb=juce::jlimit(-60.0f,0.0f,-30.0f-static_cast<float>(10.0*std::log10(energy/count)));
            }
        }
        if (prepared) prepared->requestReadAheadAtTime(offset);
        {
            const juce::ScopedLock guard(lock);
            if (ticket == generation && state == State::loading && deviceAvailable && !threadShouldExit())
            {
                error = failure;
                duration = failure.isEmpty() ? (requestedEnd < 0 ? length : juce::jmin(length, requestedEnd)) : 0;
                if (failure.isEmpty() && rangeStart >= duration)
                {
                    failure = "The audition range is outside this audio file.";
                    error = failure;
                }
                position = juce::jlimit(0.0, duration, offset);
                if (match)
                {
                    volumeDb=matchedDb;
                    targetGain=juce::Decibels::decibelsToGain(matchedDb,-60.0f);
                }
                gain = 0;
                player = std::move(prepared);
                state = failure.isNotEmpty() ? State::error : position >= duration ? State::ended : State::playing;
            }
        }
        // Superseded requests fall out here; their readers are destroyed on this worker.
    }
    player.reset();
}

void MediaPreviewPlayer::render(float* const* output, int channels, int count, double sampleRate) noexcept
{
    const juce::ScopedTryLock guard(lock);
    if (!guard.isLocked() || state != State::playing || !player || sampleRate < 8000) return;
    if (static_cast<juce::uint32>(juce::Time::getMillisecondCounter() - heartbeat) >= 5000)
    {
        state = State::stopped; // Lost/closed WebView cannot leave an orphaned audition.
        return;
    }
    const float step = static_cast<float>(1.0 / (0.01 * sampleRate));
    for (int startSample = 0; startSample < count && position < duration;)
    {
        const int samples = juce::jmin(1024, count - startSample,
            juce::jmax(1, static_cast<int>(std::ceil(juce::jmin(1024.0, (duration - position) * sampleRate)))));
        scratch.clear(0, samples);
        player->fillTrackBuffer(trackId, scratch, position, samples, sampleRate, false, continuityKey);
        for (int i = 0; i < samples; ++i)
        {
            gain += juce::jlimit(-step, step, targetGain - gain);
            for (int ch = 0; ch < juce::jmin(2, channels); ++ch)
                if (output[ch])
                {
                    const float sample = channels == 1
                        ? 0.5f * (scratch.getSample(0, i) + scratch.getSample(1, i))
                        : scratch.getSample(ch, i);
                    output[ch][startSample + i] += std::isfinite(sample) ? sample * gain : 0;
                }
        }
        position = juce::jmin(duration, position + static_cast<double>(samples) / sampleRate);
        startSample += samples;
    }
    if (position >= duration) state = State::ended;
}

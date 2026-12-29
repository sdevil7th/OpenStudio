#pragma once
#include <JuceHeader.h>
#include "PlaybackEngine.h"

// Worker-only dry comp rendering. The ordinary offline clip mixer owns source
// reads and gain envelopes; the live graph/devices/plugins are never touched.
namespace TakeCompBounce
{
inline juce::File cacheDirectory()
{
    return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
        .getChildFile("OpenStudio/AudioCache/CompBounces");
}
inline bool discard(const juce::String& path)
{
    if (!juce::File::isAbsolutePath(path)) return false;
    const juce::File file(path); const auto name = file.getFileNameWithoutExtension();
    return file.getParentDirectory() == cacheDirectory() && file.hasFileExtension("wav")
        && name.startsWith("comp-") && name.length() == 37
        && name.substring(5).containsOnly("0123456789abcdefABCDEF") && file.deleteFile();
}
inline juce::var process(const juce::var& request, const std::atomic<bool>& cancelled,
                        const std::function<void(juce::int64)>& onBlock = {})
{
    auto* result = new juce::DynamicObject(); juce::var response(result);
    result->setProperty("success", false);
    const auto fail = [&](const juce::String& error) {
        result->setProperty("error", error); result->setProperty("cancelled", cancelled.load()); return response;
    };
    try
    {
        const double duration = request["duration"], rate = request["sampleRate"];
        const auto* clips = request["clips"].getArray();
        if (!request.isObject() || !std::isfinite(duration) || duration <= 0 || duration > 1800
            || !(rate == 44100 || rate == 48000 || rate == 88200 || rate == 96000)
            || !clips || clips->isEmpty() || clips->size() > 2048) return fail("Invalid comp bounce range, rate or clip count.");
        PlaybackEngine playback(false); playback.setOfflineSourceReads(true);
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        struct Identity { juce::File file; juce::int64 size; juce::Time modified; };
        std::vector<Identity> sources;
        size_t envelopePoints = 0;
        for (int index = 0; index < clips->size(); ++index)
        {
            if (cancelled.load()) return fail("Comp bounce cancelled.");
            const auto& clip = clips->getReference(index);
            const auto path = clip["filePath"].toString();
            const double start = clip["startTime"], length = clip["duration"], offset = clip["offset"], gain = clip["volumeDB"];
            if (!juce::File::isAbsolutePath(path) || !std::isfinite(start) || !std::isfinite(length)
                || !std::isfinite(offset) || !std::isfinite(gain) || start < 0 || length <= 0 || offset < 0
                || start + length > duration + 1.0 / rate || gain < -120 || gain > 12) return fail("Invalid comp clip timing/gain.");
            const juce::File file(path);
            std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(file));
            if (!reader || reader->numChannels < 1 || reader->numChannels > 2 || reader->sampleRate <= 0
                || offset + length > static_cast<double>(reader->lengthInSamples) / reader->sampleRate + 1.0 / reader->sampleRate)
                return fail("A comp source is missing, unsupported or shorter than its retained range.");
            sources.push_back({ file, file.getSize(), file.getLastModificationTime() });
            const auto id = juce::String(index);
            if (!static_cast<bool>(clip["muted"])) playback.addClip(file, start, length, "comp", offset, gain, 0, 0, id);
            std::vector<PlaybackEngine::GainEnvelopePoint> points;
            if (const auto* envelope = clip["gainEnvelope"].getArray())
            {
                envelopePoints += static_cast<size_t>(envelope->size());
                if (envelopePoints > 1000000) return fail("Comp gain envelopes exceed the bounce limit.");
                double previous = -1;
                for (const auto& point : *envelope)
                {
                    const double time = point["time"], value = point["gain"];
                    if (!std::isfinite(time) || !std::isfinite(value) || time < 0 || time > length + 1e-8 || time <= previous || value < 0 || value > 2)
                        return fail("Invalid comp gain envelope.");
                    points.push_back({ time, static_cast<float>(value) }); previous = time;
                }
            }
            playback.setClipGainEnvelope("comp", id, points);
        }
        if (cancelled.load()) return fail("Comp bounce cancelled.");
        const auto directory = cacheDirectory();
        if (!directory.createDirectory()) return fail("Cannot create the comp audio cache.");
        const auto output = directory.getChildFile("comp-" + juce::Uuid().toString() + ".wav");
        juce::TemporaryFile staged(output);
        std::unique_ptr<juce::OutputStream> stream = staged.getFile().createOutputStream();
        juce::WavAudioFormat wav;
        auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(2).withBitsPerSample(32));
        if (!writer) return fail("Cannot open the comp bounce output.");
        constexpr int blockSize = 4096;
        juce::AudioBuffer<float> buffer(2, blockSize);
        const auto frames = static_cast<juce::int64>(std::llround(duration * rate));
        for (juce::int64 frame = 0; frame < frames; frame += blockSize)
        {
            if (onBlock) onBlock(frame);
            if (cancelled.load()) return fail("Comp bounce cancelled.");
            const int count = static_cast<int>(juce::jmin(juce::int64(blockSize), frames - frame));
            buffer.clear(); playback.fillTrackBuffer("comp", buffer, static_cast<double>(frame) / rate, count, rate);
            if (playback.hasOfflineSourceReadFailure()) return fail("A comp source could not be read completely.");
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < count; ++sample)
                    if (!std::isfinite(buffer.getSample(channel, sample))) return fail("Comp bounce contains non-finite audio.");
            if (!writer->writeFromAudioSampleBuffer(buffer, 0, count)) return fail("Comp bounce write failed (check free disk space).");
        }
        writer.reset();
        for (const auto& source : sources)
            if (source.file.getSize() != source.size || source.file.getLastModificationTime() != source.modified)
                return fail("A comp source changed while bouncing.");
        if (cancelled.load()) return fail("Comp bounce cancelled.");
        if (output.exists() || !staged.getFile().moveFileTo(output)) return fail("Cannot publish comp bounce audio.");
        result->setProperty("success", true); result->setProperty("filePath", output.getFullPathName());
        result->setProperty("sampleRate", rate); result->setProperty("duration", static_cast<double>(frames) / rate);
        return response;
    }
    catch (const std::exception& error) { return fail("Comp bounce failed: " + juce::String(error.what())); }
    catch (...) { return fail("Comp bounce failed."); }
}
}

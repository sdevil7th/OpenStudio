#include <algorithm>
#include "AudioWarp.h"
#include "signalsmith-stretch.h"
#include <array>
#include <vector>

namespace
{
struct WarpAnchor { double source, target; };
juce::File directory() { return juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("OpenStudio/Audio/Warp"); }
juce::var failure(const juce::String& message, bool cancelled = false)
{
    auto* result = new juce::DynamicObject();
    result->setProperty("success", false); result->setProperty("error", message); result->setProperty("cancelled", cancelled);
    return result;
}
double inverse(const std::vector<WarpAnchor>& points, double target)
{
    size_t index = 1;
    while (index + 1 < points.size() && points[index].target < target) ++index;
    const auto& left = points[index - 1]; const auto& right = points[index];
    return left.source + (target - left.target) * (right.source - left.source) / (right.target - left.target);
}
}

bool AudioWarp::discard(const juce::String& path)
{
    if (!juce::File::isAbsolutePath(path)) return false;
    const juce::File file(path);
    return file.getParentDirectory() == directory() && file.getFileName().startsWith("warp-")
        && file.hasFileExtension("wav") && (!file.existsAsFile() || file.deleteFile());
}

juce::var AudioWarp::process(const juce::var& request, const std::atomic<bool>& cancelled)
{
    try
    {
        const auto path = request["filePath"].toString();
        const auto numeric = [](const juce::var& value) { return value.isInt() || value.isInt64() || value.isDouble(); };
        if (!numeric(request["offset"]) || !numeric(request["duration"])) return failure("Invalid source window timing.");
        const double offset = static_cast<double>(request["offset"]), duration = static_cast<double>(request["duration"]);
        if (!juce::File::isAbsolutePath(path) || !std::isfinite(offset) || offset < 0 || !std::isfinite(duration) || duration <= 0 || duration > 600)
            return failure("Choose a source window between 0 and 600 seconds with valid source timing.");
        if (cancelled.load()) return failure("Audio warp cancelled.", true);
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(juce::File(path)));
        if (!reader || !std::isfinite(reader->sampleRate) || reader->sampleRate < 8000 || reader->sampleRate > 384000
            || reader->numChannels < 1 || reader->numChannels > 2) return failure(juce::String::fromUTF8("A readable mono/stereo source at 8–384 kHz is required."));
        const double rate = reader->sampleRate;
        if (offset > static_cast<double>(reader->lengthInSamples) / rate) return failure("The source window starts beyond the audio file.");
        const auto first = static_cast<juce::int64>(std::llround(offset * rate)), requestedLength = static_cast<juce::int64>(std::llround(duration * rate));
        if (requestedLength < 1 || first >= reader->lengthInSamples
            || offset + duration > static_cast<double>(reader->lengthInSamples) / rate + 0.5 / rate + 1e-10)
            return failure("The source window extends beyond the audio file. Trim or reload the clip first.");
        // Fractional trim endpoints can round both halves upward. Preserve the
        // requested output geometry while bounding reads to the final frame.
        const auto length = juce::jmin(requestedLength, reader->lengthInSamples - first);
        const int channels = static_cast<int>(reader->numChannels);
        auto* result = new juce::DynamicObject(); const juce::var value(result);
        result->setProperty("sampleRate", rate); result->setProperty("duration", static_cast<double>(length) / rate);
        if (request["mode"].toString() == "analyze")
        {
            constexpr int hop = 256, chunkSize = 16384;
            const auto count = static_cast<size_t>((length + hop - 1) / hop);
            std::vector<double> energies; energies.reserve(count);
            juce::AudioBuffer<float> chunk(channels, chunkSize);
            for (juce::int64 start = 0; start < length; start += chunkSize)
            {
                if (cancelled.load()) return failure("Audio warp cancelled.", true);
                const int samples = static_cast<int>(std::min<juce::int64>(chunkSize, length - start));
                chunk.clear(); if (!reader->read(&chunk, 0, samples, first + start, true, true)) return failure("Could not read source audio.");
                for (int i = 0; i < samples; i += hop)
                {
                    const int n = juce::jmin(hop, samples - i); double energy = 0;
                    for (int ch = 0; ch < channels; ++ch) for (int j = 0; j < n; ++j)
                    { const auto sample = chunk.getSample(ch, i + j); if (!std::isfinite(sample)) return failure("The source contains non-finite samples."); energy += static_cast<double>(sample) * sample; }
                    energies.push_back(energy / (n * channels));
                }
            }
            std::vector<double> flux(energies.size()), prefix(energies.size() + 1);
            for (size_t i = 1; i < energies.size(); ++i) flux[i] = juce::jmax(0.0, energies[i] - energies[i - 1]);
            for (size_t i = 0; i < flux.size(); ++i) prefix[i + 1] = prefix[i] + flux[i];
            const double sensitivity = juce::jlimit(0.1, 1.0, static_cast<double>(request.getProperty("sensitivity", 0.5)));
            const double gap = juce::jlimit(0.02, 1.0, static_cast<double>(request.getProperty("minGap", 0.08)));
            double previous = -gap; juce::Array<juce::var> times;
            for (size_t i = 1; i < flux.size(); ++i)
            {
                if (cancelled.load()) return failure("Audio warp cancelled.", true);
                const size_t left = i > 20 ? i - 20 : 0, right = juce::jmin(flux.size(), i + 21);
                const double mean = (prefix[right] - prefix[left]) / static_cast<double>(right - left);
                const double time = static_cast<double>(i * hop) / rate;
                if (energies[i] > 1e-7 && flux[i] > juce::jmax(1e-9, mean * (1 + 9 * sensitivity)) && time - previous >= gap)
                { times.add(time); previous = time; if (times.size() >= 1022) break; }
            }
            result->setProperty("success", true); result->setProperty("transients", times); return value;
        }
        if (request["mode"].toString() != "render") return failure("Unknown audio warp operation.");
        const auto* markers = request["markers"].getArray();
        if (!markers || markers->size() < 2 || markers->size() > 1024) return failure(juce::String::fromUTF8("A warp map needs 2–1024 ordered markers."));
        std::vector<WarpAnchor> points; bool identity = true;
        for (const auto& marker : *markers)
        {
            const double source = static_cast<double>(marker["source"]), target = static_cast<double>(marker["target"]);
            if (!marker["source"].isDouble() && !marker["source"].isInt() && !marker["source"].isInt64()) return failure("Invalid source marker.");
            if (!marker["target"].isDouble() && !marker["target"].isInt() && !marker["target"].isInt64()) return failure("Invalid target marker.");
            if (!std::isfinite(source) || !std::isfinite(target) || source < 0 || target < 0 || target > 600) return failure("Invalid warp marker timing.");
            if (!points.empty())
            {
                const auto& previous = points.back(); const double input = source - previous.source, output = target - previous.target;
                if (input < 1.0 / rate - 1e-12 || output < 1.0 / rate - 1e-12 || output / input < 0.125 - 1e-9 || output / input > 8 + 1e-9)
                    return failure(juce::String::fromUTF8("Markers must stay ordered, at least one sample apart, with each segment between 1/8× and 8× length."));
            }
            points.push_back({ source, target }); identity = identity && std::abs(source - target) < 0.25 / rate;
        }
        if (points.front().source != 0 || points.front().target != 0 || std::abs(points.back().source - duration) > 0.5 / rate)
            return failure("The warp map must include the beginning and end of the source window.");
        const auto outputLength = static_cast<juce::int64>(std::llround(points.back().target * rate));
        if (outputLength < 1) return failure("The output would be empty.");
        const auto folder = directory(); if (folder.createDirectory().failed()) return failure("Could not create the audio warp folder.");
        const auto outputFile = folder.getChildFile("warp-" + juce::Uuid().toString() + ".wav");
        juce::TemporaryFile temporary(outputFile);
        std::unique_ptr<juce::OutputStream> stream = temporary.getFile().createOutputStream();
        juce::WavAudioFormat wav;
        auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(channels)
            .withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        if (!writer) return failure("Could not create the warped audio file.");
        signalsmith::stretch::SignalsmithStretch<float> stretch(0);
        if (!identity) stretch.presetDefault(channels, static_cast<float>(rate));
        const int latency = identity ? 0 : stretch.inputLatency(), outputLatency = identity ? 0 : stretch.outputLatency();
        juce::AudioBuffer<float> input(channels, juce::jmax(16384, latency)), output(channels, 128);
        const auto read = [&](juce::int64 position, int samples) {
            input.clear(); const int available = static_cast<int>(std::max<juce::int64>(0, std::min<juce::int64>(samples, length - position)));
            if (available > 0 && !reader->read(&input, 0, available, first + position, true, true)) return false;
            for (int ch = 0; ch < channels; ++ch) for (int i = 0; i < available; ++i)
                if (!std::isfinite(input.getSample(ch, i))) return false;
            return true;
        };
        juce::int64 inputCursor = latency;
        if (!identity) { if (!read(0, latency)) return failure("Could not read source audio."); stretch.seek(input.getArrayOfReadPointers(), latency,
            (points[1].source - points[0].source) / (points[1].target - points[0].target)); }
        for (juce::int64 cursor = -outputLatency; cursor < outputLength;)
        {
            if (cancelled.load()) return failure("Audio warp cancelled.", true);
            const int n = static_cast<int>(std::min<juce::int64>(128, outputLength - cursor));
            if (identity)
            { if (!read(cursor, n) || !writer->writeFromAudioSampleBuffer(input, 0, n)) return failure("Could not copy source audio."); }
            else
            {
                const auto nextInput = static_cast<juce::int64>(std::llround(inverse(points, static_cast<double>(cursor + n + outputLatency) / rate) * rate)) + latency;
                const auto inputCount = nextInput - inputCursor;
                if (inputCount < 0 || inputCount > input.getNumSamples()) return failure("The warp map exceeds the renderer's block bounds.");
                if (!read(inputCursor, static_cast<int>(inputCount))) return failure("Could not read source audio.");
                stretch.process(input.getArrayOfReadPointers(), static_cast<int>(inputCount), output.getArrayOfWritePointers(), n);
                inputCursor = nextInput;
                const int skip = static_cast<int>(juce::jlimit<juce::int64>(0, n, -cursor));
                for (int ch = 0; ch < channels; ++ch) for (int i = skip; i < n; ++i)
                    if (!std::isfinite(output.getSample(ch, i))) return failure("The warp renderer produced non-finite audio.");
                if (n > skip && !writer->writeFromAudioSampleBuffer(output, skip, n - skip)) return failure("Could not write warped audio.");
            }
            cursor += n;
        }
        writer.reset();
        if (cancelled.load()) return failure("Audio warp cancelled.", true);
        if (!temporary.overwriteTargetFileWithTemporary()) return failure("Could not publish warped audio.");
        result->setProperty("success", true); result->setProperty("filePath", outputFile.getFullPathName());
        result->setProperty("duration", static_cast<double>(outputLength) / rate); result->setProperty("identity", identity);
        return value;
    }
    catch (const std::exception& error) { return failure("Audio warp failed: " + juce::String(error.what())); }
    catch (...) { return failure("Audio warp failed."); }
}

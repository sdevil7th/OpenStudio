#include "DrumPatternPreview.h"
#include "BuiltInEffects2.h"
#include <algorithm>
#include <vector>

namespace
{
juce::File directory() { return juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("OpenStudio/Audio/PatternPreview"); }
juce::var failure(const juce::String& message, bool cancelled = false)
{
    auto* object = new juce::DynamicObject(); object->setProperty("success", false);
    object->setProperty("error", message); object->setProperty("cancelled", cancelled); return object;
}
bool number(const juce::var& value, double minimum, double maximum, bool integral = false)
{
    if (!value.isInt() && !value.isInt64() && !value.isDouble()) return false;
    const auto n = static_cast<double>(value);
    return std::isfinite(n) && n >= minimum && n <= maximum && (!integral || std::floor(n) == n);
}
}

bool DrumPatternPreview::discard(const juce::String& path)
{
    if (!juce::File::isAbsolutePath(path)) return false;
    const juce::File file(path);
    return file.getParentDirectory() == directory() && file.getFileName().startsWith("drum-preview-")
        && file.hasFileExtension("wav") && (!file.existsAsFile() || file.deleteFile());
}

juce::var DrumPatternPreview::render(std::shared_ptr<juce::AudioProcessor> instrument, const juce::var& request, const std::atomic<bool>& cancelled)
{
    try
    {
    if (cancelled.load()) return failure("Pattern audition cancelled.", true);
    auto* drums = dynamic_cast<OpenStudioDrumInstrument*>(instrument.get());
    if (!drums) return failure("Pattern audition requires an OpenStudio Drums instrument on the selected track.");
    if (!number(request["duration"], .001, 60) || !request["events"].isArray()
        || request["events"].getArray()->size() > 32768) return failure("Audition supports phrases up to 60 seconds and 32768 MIDI events.");
    constexpr double rate = 48000;
    constexpr int blockSize = 512;
    const auto duration = static_cast<double>(request["duration"]);
    struct Event { int sample; juce::MidiMessage message; };
    std::vector<Event> events;
    for (const auto& value : *request["events"].getArray())
    {
        if (!number(value["timestamp"], 0, duration) || !number(value["note"], 0, 127, true)
            || !number(value["channel"], 1, 16, true) || !number(value["velocity"], 0, 127, true)
            || (value["type"].toString() != "noteOn" && value["type"].toString() != "noteOff")) return failure("Invalid pattern audition MIDI event.");
        const bool on = value["type"].toString() == "noteOn";
        if (on && static_cast<int>(value["velocity"]) == 0) return failure("Audition note-on velocity must be positive.");
        const int channel = static_cast<int>(value["channel"]), note = static_cast<int>(value["note"]);
        events.push_back({ static_cast<int>(std::llround(static_cast<double>(value["timestamp"]) * rate)), on
            ? juce::MidiMessage::noteOn(channel, note, static_cast<juce::uint8>(static_cast<int>(value["velocity"])))
            : juce::MidiMessage::noteOff(channel, note) });
    }
    if (events.empty()) return failure("Enable at least one audible step before auditioning.");
    std::stable_sort(events.begin(), events.end(), [](const auto& a, const auto& b) {
        return a.sample == b.sample ? a.message.isNoteOff() && !b.message.isNoteOff() : a.sample < b.sample;
    });
    // This is an isolated stereo audition; exclusive auxiliary output routing
    // must not hide a piece. Project routing and the source remain untouched.
    for (auto& output : drums->pieceOutput) output.store(0);
    const double tail = juce::jlimit(0.0, 4.0, instrument->getTailLengthSeconds());
    const int length = static_cast<int>(std::ceil((duration + tail) * rate));
    juce::AudioBuffer<float> rendered(2, length); rendered.clear();
    instrument->setRateAndBufferSizeDetails(rate, blockSize); instrument->prepareToPlay(rate, blockSize); instrument->reset();
    struct Release { juce::AudioProcessor& processor; ~Release() { processor.releaseResources(); } } release { *instrument };
    juce::AudioBuffer<float> block(juce::jmax(2, instrument->getTotalNumOutputChannels()), blockSize);
    juce::MidiBuffer midi; midi.ensureSize(65536); size_t next = 0;
    for (int cursor = 0; cursor < length; cursor += blockSize)
    {
        if (cancelled.load()) return failure("Pattern audition cancelled.", true);
        const int count = juce::jmin(blockSize, length - cursor); block.setSize(block.getNumChannels(), count, false, false, true); block.clear(); midi.clear();
        while (next < events.size() && events[next].sample < cursor + count)
        { midi.addEvent(events[next].message, juce::jmax(0, events[next].sample - cursor)); ++next; }
        instrument->processBlock(block, midi);
        for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < count; ++i)
        {
            const float value = block.getSample(ch, i);
            if (!std::isfinite(value)) return failure("The drum instrument produced invalid audio.");
            rendered.setSample(ch, cursor + i, value);
        }
    }
    const float peak = rendered.getMagnitude(0, length), gain = peak > .25f ? .25f / peak : 1.0f;
    rendered.applyGain(gain);
    const int fade = juce::jmin(length, static_cast<int>(rate * .05));
    rendered.applyGainRamp(length - fade, fade, 1.0f, 0.0f);
    if (cancelled.load()) return failure("Pattern audition cancelled.", true);
    if (directory().createDirectory().failed()) return failure("Could not create the audition directory.");
    const auto file = directory().getChildFile("drum-preview-" + juce::Uuid().toString() + ".wav");
    juce::TemporaryFile temporary(file);
    std::unique_ptr<juce::OutputStream> stream = temporary.getFile().createOutputStream(); juce::WavAudioFormat wav;
    auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(2)
        .withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
    if (!writer || !writer->writeFromAudioSampleBuffer(rendered, 0, length)) return failure("Could not write pattern audition audio.");
    writer.reset();
    if (cancelled.load()) return failure("Pattern audition cancelled.", true);
    if (!temporary.overwriteTargetFileWithTemporary()) return failure("Could not publish pattern audition audio.");
    auto* result = new juce::DynamicObject(); result->setProperty("success", true); result->setProperty("filePath", file.getFullPathName());
    result->setProperty("duration", static_cast<double>(length) / rate); result->setProperty("tailTruncated", instrument->getTailLengthSeconds() > tail);
    result->setProperty("attenuationDb", juce::Decibels::gainToDecibels(gain)); return result;
    }
    catch (const std::exception& error) { return failure("Pattern audition failed: " + juce::String(error.what())); }
    catch (...) { return failure("Pattern audition failed."); }
}

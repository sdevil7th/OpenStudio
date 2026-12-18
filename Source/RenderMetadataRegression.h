#pragma once
#include "RenderMetadata.h"

// The caller supplies the ordinary native render path and independent decode
// helper from the export fixture; tagged output must preserve the control PCM.
template <typename Render, typename Read, typename Check>
void runRenderMetadataRegression(const juce::File& output, double nativeRate,
                                 Render render, Read read, Check check)
{
    auto* object = new juce::DynamicObject();
    juce::var metadata(object);
    object->setProperty("title", "Song " + juce::String::charToString(0x09b8) + juce::String::charToString(0x1f3b8));
    object->setProperty("artist", "Metadata Artist"); object->setProperty("album", "Metadata Album");
    object->setProperty("genre", "Rock"); object->setProperty("year", "2026");
    object->setProperty("description", "Line one\nLine two = literal \"quote\"");
    object->setProperty("isrc", "GB-AAA-26-12345");
    struct Case { const char* id; const char* format; double rate; int bits; bool dither; };
    const double otherRate = nativeRate == 48000.0 ? 44100.0 : 48000.0;
    juce::Array<juce::var> files;
    for (const auto& test : {
        Case {"wav-native", "wav", nativeRate, 24, false},
        Case {"wav-src-dither", "wav", otherRate, 16, true},
        Case {"wav-src-float", "wav", otherRate, 32, false},
        Case {"ogg-native", "ogg", nativeRate, 6, false},
        Case {"ogg-src", "ogg", otherRate, 6, false},
        Case {"mp3", "mp3", 48000.0, 192, false} })
    {
        auto requested = juce::JSON::parse(juce::JSON::toString(metadata));
        if (juce::String(test.format) == "ogg") requested.getDynamicObject()->removeProperty("isrc");
        const auto plain = output.getChildFile("metadata-" + juce::String(test.id) + "-plain." + test.format);
        const auto tagged = output.getChildFile("metadata-" + juce::String(test.id) + "-tagged." + test.format);
        const bool rendered = render(plain, test.format, test.rate, test.bits, test.dither, juce::var())
            && render(tagged, test.format, test.rate, test.bits, test.dither, requested);
        juce::AudioBuffer<float> a, b; double rateA = 0.0, rateB = 0.0;
        bool exact = rendered && read(plain, a, rateA) && read(tagged, b, rateB)
            && rateA == rateB && a.getNumChannels() == b.getNumChannels()
            && a.getNumSamples() == b.getNumSamples() && a.getNumSamples() > 0
            && a.getMagnitude(0, a.getNumSamples()) > .001f;
        if (exact) for (int channel = 0; channel < a.getNumChannels(); ++channel)
            exact = exact && std::memcmp(a.getReadPointer(channel), b.getReadPointer(channel),
                static_cast<size_t>(a.getNumSamples()) * sizeof(float)) == 0;
        check("metadata_pcm_parity_" + juce::String(test.id), exact,
              "Tagged and untagged native render decode to identical non-silent PCM/rate/channels/frames.");
        RenderMetadata::Tags clean; juce::String error;
        RenderMetadata::parse(requested, test.format, clean, error);
        // JUCE's fixed INFO allowlist cannot traverse FFmpeg's IGNR chunk.
        // The independent RIFF parser is the required oracle for that writer.
        if (juce::String(test.format) != "mp3" && juce::String(test.id) != "wav-src-float")
        {
            juce::AudioFormatManager manager; manager.registerBasicFormats();
            std::unique_ptr<juce::AudioFormatReader> reader(manager.createReaderFor(tagged));
            bool tagsMatch = reader != nullptr;
            juce::String mismatches;
            for (const auto& [key, value] : RenderMetadata::writerTags(clean, test.format))
            {
                // JUCE's Vorbis reader constructs String from char* as ASCII;
                // its Unicode readback is not an oracle for valid UTF-8 comments.
                if (juce::String(test.format) != "ogg" || value.getNumBytesAsUTF8() == static_cast<size_t>(value.length()))
                {
                    auto actual = reader ? reader->metadataValues.getValue(key, {}) : juce::String();
                    // Native and FFmpeg WAV writers use different standard /
                    // established INFO aliases; compare the intended field.
                    if (reader && actual.isEmpty() && key == juce::WavAudioFormat::riffInfoComment)
                        actual = reader->metadataValues.getValue(juce::WavAudioFormat::riffInfoComment2, {});
                    if (reader && actual.isEmpty() && key == juce::WavAudioFormat::riffInfoGenre)
                        actual = reader->metadataValues.getValue("IGNR", {});
                    if (reader && actual.isEmpty() && key == juce::WavAudioFormat::internationalStandardRecordingCode)
                        actual = reader->metadataValues.getValue(juce::WavAudioFormat::riffInfoSource, {});
                    tagsMatch = tagsMatch && actual == value;
                    if (actual != value) mismatches += " [" + key + "=" + actual + "]";
                }
            }
            if (juce::String(test.format) == "ogg")
            {
                juce::MemoryBlock encoded; tagsMatch = tagsMatch && tagged.loadFileAsData(encoded);
                const auto* begin = static_cast<const char*>(encoded.getData());
                for (const auto& [key, value] : clean)
                {
                    const auto field = key == "year" ? juce::String("DATE") : key == "description" ? juce::String("COMMENT") : key.toUpperCase();
                    const auto entryText = field + "=" + value;
                    const auto entry = entryText.toUTF8();
                    tagsMatch = tagsMatch && std::search(begin, begin + encoded.getSize(), entry.getAddress(), entry.getAddress() + entry.sizeInBytes() - 1) != begin + encoded.getSize();
                }
            }
            check("metadata_native_tags_" + juce::String(test.id), tagsMatch,
                  "WAV reader/ASCII Vorbis readback and exact UTF-8 encoded comments; independent container parser verifies Unicode." + mismatches);
        }
        auto* file = new juce::DynamicObject();
        file->setProperty("id", test.id); file->setProperty("format", test.format);
        file->setProperty("plain", plain.getFullPathName()); file->setProperty("tagged", tagged.getFullPathName());
        auto* tags = new juce::DynamicObject();
        for (const auto& [key, value] : clean) tags->setProperty(juce::Identifier(key), value);
        file->setProperty("expected", tags); files.add(file);
    }
    const auto preserved = output.getChildFile("metadata-invalid-preserves.wav");
    const bool created = render(preserved, "wav", nativeRate, 24, false, {});
    const auto before = juce::SHA256(preserved).toHexString();
    for (const auto* failure : {"year", "isrc", "control", "length", "type", "unknown", "unsupported-format", "unsupported-ogg-isrc"})
    {
        auto invalid = juce::JSON::parse(juce::JSON::toString(metadata));
        auto* values = invalid.getDynamicObject();
        const juce::String id(failure);
        if (id == "year") values->setProperty("year", "26");
        if (id == "isrc") values->setProperty("isrc", "not a code");
        if (id == "control") values->setProperty("artist", juce::String::charToString(1));
        if (id == "length") values->setProperty("title", juce::String::repeatedString("x", 1025));
        if (id == "type") values->setProperty("artist", 42);
        if (id == "unknown") values->setProperty("arbitrary-encoder-option", "x");
        const juce::String format = id == "unsupported-format" ? "flac" : id == "unsupported-ogg-isrc" ? "ogg" : "wav";
        const bool rejected = !render(preserved, format, nativeRate, 24, false, invalid);
        check("metadata_reject_" + id, created && rejected && juce::SHA256(preserved).toHexString() == before,
              "Invalid or unsupported metadata fails without replacing an existing destination.");
    }
    auto* manifest = new juce::DynamicObject(); manifest->setProperty("files", files);
    check("metadata_manifest", output.getChildFile("metadata-manifest.json").replaceWithText(juce::JSON::toString(juce::var(manifest), true)),
          "Retain exact paths/expected tags for independent RIFF/Vorbis/ID3 verification.");
}

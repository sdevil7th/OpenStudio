#pragma once
#include <JuceHeader.h>
#include <unordered_map>

// Offline-only metadata. Container support is explicit; never accept arbitrary
// encoder keys or silently report success for fields the writer cannot store.
namespace RenderMetadata
{
using Tags = std::unordered_map<juce::String, juce::String>;
inline bool parse(const juce::var& input, const juce::String& format, Tags& tags, juce::String& error)
{
    if (input.isVoid()) return true;
    const auto* object = input.getDynamicObject();
    if (object == nullptr) { error = "Metadata must be an object."; return false; }
    const juce::StringArray fields {"title", "artist", "album", "genre", "year", "description", "isrc"};
    for (const auto& entry : object->getProperties())
    {
        const auto key = entry.name.toString();
        if (!fields.contains(key) || !entry.value.isString())
        { error = "Unsupported metadata field/type: " + key; return false; }
        auto value = entry.value.toString().trim();
        if (key == "isrc") value = value.removeCharacters("-").toUpperCase();
        if (value.isEmpty()) continue;
        if (value.getNumBytesAsUTF8() > (key == "description" ? 4096u : 1024u))
        { error = "Metadata field too long: " + key; return false; }
        for (const auto character : value)
            if ((character < 32 && !(key == "description" && (character == '\n' || character == '\r' || character == '\t')))
                || character == 127)
            { error = "Metadata contains control characters: " + key; return false; }
        if (key == "year" && (value.length() != 4 || !value.containsOnly("0123456789")))
        { error = "Metadata year must contain four digits."; return false; }
        if (key == "isrc" && (value.length() != 12
            || !value.substring(0, 2).containsOnly("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
            || !value.substring(2, 5).containsOnly("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
            || !value.substring(5).containsOnly("0123456789")))
        { error = "Invalid ISRC."; return false; }
        tags.emplace(key, value);
    }
    if (!tags.empty() && format != "wav" && format != "mp3" && format != "ogg")
    { error = "Metadata is supported for WAV, MP3 and Ogg only."; return false; }
    if (format == "ogg" && tags.count("isrc") != 0)
    { error = "This Ogg writer does not support ISRC."; return false; }
    return true;
}

inline Tags writerTags(const Tags& input, const juce::String& format)
{
    Tags result;
    const auto copy = [&](const char* field, const char* target)
    { const auto found = input.find(field); if (found != input.end()) result.emplace(target, found->second); };
    if (format == "wav")
    {
        copy("title", juce::WavAudioFormat::riffInfoTitle);
        copy("artist", juce::WavAudioFormat::riffInfoArtist);
        copy("album", juce::WavAudioFormat::riffInfoProductName);
        copy("genre", juce::WavAudioFormat::riffInfoGenre);
        copy("year", juce::WavAudioFormat::riffInfoDateCreated);
        copy("description", juce::WavAudioFormat::riffInfoComment);
        copy("isrc", juce::WavAudioFormat::internationalStandardRecordingCode);
    }
    else if (format == "ogg")
    {
        copy("title", juce::OggVorbisAudioFormat::id3title);
        copy("artist", juce::OggVorbisAudioFormat::id3artist);
        copy("album", juce::OggVorbisAudioFormat::id3album);
        copy("genre", juce::OggVorbisAudioFormat::id3genre);
        copy("year", juce::OggVorbisAudioFormat::id3date);
        copy("description", juce::OggVorbisAudioFormat::id3comment);
    }
    return result;
}

inline void appendFFmpegArguments(juce::StringArray& args, const Tags& tags, const juce::String& format)
{
    if (tags.empty()) return;
    args.add("-map_metadata"); args.add("-1");
    // Separate argv values; user text never becomes shell syntax or an option.
    for (const auto* field : {"title", "artist", "album", "genre", "year", "description", "isrc"})
    {
        const auto found = tags.find(field);
        if (found == tags.end()) continue;
        const juce::String target = juce::String(field) == "year" ? "date"
            : juce::String(field) == "description" ? "comment"
            : juce::String(field) == "isrc" && format == "wav" ? "ISRC" : field;
        args.add("-metadata"); args.add(target + "=" + found->second);
    }
}
}

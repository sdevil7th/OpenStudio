#pragma once
#include <JuceHeader.h>

namespace GrooveDocumentIO
{
inline juce::var read(const juce::File& file)
{
    auto* result = new juce::DynamicObject(); juce::var response(result);
    result->setProperty("success", false);
    const auto fail = [&](const juce::String& error) { result->setProperty("error", error); return response; };
    constexpr int maximumBytes = 64 * 1024;
    if (!file.existsAsFile() || file.getSize() <= 0 || file.getSize() > maximumBytes) return fail("Choose an existing, non-empty groove file no larger than 64 KiB.");
    juce::FileInputStream stream(file);
    if (!stream.openedOk()) return fail("The groove file could not be opened.");
    juce::MemoryBlock bytes;
    // Remain bounded even if the file grows after the size check.
    stream.readIntoMemoryBlock(bytes, maximumBytes + 1);
    if (bytes.getSize() == 0 || bytes.getSize() > maximumBytes || !stream.getStatus().wasOk()) return fail("The groove file is empty, oversized or unreadable.");
    const auto* data = static_cast<const char*>(bytes.getData());
    if (std::memchr(data, 0, bytes.getSize()) != nullptr || !juce::CharPointer_UTF8::isValidString(data, static_cast<int>(bytes.getSize()))) return fail("Groove files must contain UTF-8 text without null bytes.");
    result->setProperty("json", juce::String::fromUTF8(data, static_cast<int>(bytes.getSize())));
    result->setProperty("success", true); return response;
}
}

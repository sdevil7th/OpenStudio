#pragma once
#include <juce_core/juce_core.h>
#include <stdexcept>

namespace VoiceReferenceProtection
{
// A locked or unavailable credential store says nothing about the health of a
// saved recording. Callers must not offer deletion or repair on this failure.
struct AccessError final : std::runtime_error { using std::runtime_error::runtime_error; };

#if JUCE_MAC || JUCE_LINUX
// Worker threads only. The system credential store may require user interaction.
// Throws on unavailable credentials or invalid data. Reads never provision a key.
enum class Purpose { reference, inventory, collaboration };
juce::MemoryBlock crypt(const juce::MemoryBlock& source, bool protect, Purpose purpose = Purpose::reference);
#endif
}

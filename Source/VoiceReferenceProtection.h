#pragma once
#include <juce_core/juce_core.h>

#if JUCE_MAC || JUCE_LINUX
namespace VoiceReferenceProtection
{
// Worker threads only. The system credential store may require user interaction.
// Throws on unavailable credentials or invalid data. Reads never provision a key.
enum class Purpose { reference, inventory, collaboration };
juce::MemoryBlock crypt(const juce::MemoryBlock& source, bool protect, Purpose purpose = Purpose::reference);
}
#endif

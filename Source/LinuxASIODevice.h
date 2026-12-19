#pragma once

#include <juce_audio_devices/juce_audio_devices.h>

namespace LinuxASIO
{
// Register only for an explicitly configured driver on the control thread.
void registerIfAvailable(juce::AudioDeviceManager&);
}

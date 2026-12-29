#pragma once
#include <JuceHeader.h>
namespace CollaborationPrototype
{
// Control workers only. Network/service work never touches the audio graph.
juce::var request(const juce::String& action, const juce::var& options);
void shutdown();
juce::var regression(const juce::File& directory);
}

#pragma once
#include <JuceHeader.h>

/** Message/worker-thread project asset operations. Never called by audio callbacks. */
namespace ProjectMedia
{
    juce::var collect(const juce::String& json, const juce::File& sourceProject, const juce::File& parent, const juce::String& name,
                      juce::int64 maximumMediaBytes = std::numeric_limits<juce::int64>::max(), bool acknowledgeRecovery = true);
    juce::String resolveRelativePaths(const juce::String& json, const juce::File& project);
    juce::var findCandidates(const juce::File& directory, const juce::StringArray& names);
    juce::var unusedFiles(const juce::File& directory, const juce::StringArray& references);
    bool archiveMatches(const juce::File& archiveFile, const juce::File& collectedDirectory);
    bool archive(const juce::File& project, const juce::File& output);
    bool unarchive(const juce::File& zip, const juce::File& destination);
    juce::var regression();
}

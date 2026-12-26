#pragma once
#include <juce_core/juce_core.h>

namespace OpenStudioProductionData
{
    // Set only during explicit desktop review startup, before creating workers.
    inline juce::File reviewRoot;
    // Selected once at startup. Isolated desktop checks must never request
    // access to a developer's saved voices or collaboration credentials.
    inline bool useReviewCredentials = false;

    inline juce::File directory(const juce::String& name)
    {
        const auto root = reviewRoot == juce::File()
            ? juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("OpenStudio")
            : reviewRoot;
        return root.getChildFile(name);
    }
}

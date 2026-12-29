#pragma once
#include <JuceHeader.h>

namespace SpeechCloneProvider
{
struct IndicPack
{
    const char* id;
    const char* name;
    const char* revision;
    const char* policy;
    bool needsTranscript;
};

inline constexpr IndicPack indicF5 { "indicf5-local", "IndicF5", "b82d286220e3070e171f4ef4b4bd047b9a447c9a", "indicf5-reference-text-v1", true };
inline constexpr IndicPack banglaBox { "banglabox-local", "BanglaBox", "7c3bf8b129050c2c3f3feacd3c90d60dd5e973fc", "banglabox-reference-audio-v1", false };
inline constexpr auto hindiTimingPolicy = "indicf5-reference-text-hi-v2";
inline constexpr auto banglaBoundaryPolicy = "banglabox-reference-audio-v2";

// Some English-reference Hindi requests still use the original duration budget.
// Preserve the actual policy on disk and use the same rules for live and saved takes.
inline bool validIndicPolicy(const IndicPack& pack, const juce::String& language,
                             const juce::var& reference, const juce::var& policy)
{
    if (!policy.isString()) return false;
    if (policy.toString() == pack.policy) return true;
    if (&pack == &banglaBox) return language == "Bengali" && policy.toString() == banglaBoundaryPolicy;
    if (&pack != &indicF5 || language != "Hindi" || policy.toString() != hindiTimingPolicy) return false;
    const auto& transcript = reference["transcript"];
    const auto hash = transcript["sha256"].toString();
    return transcript["language"].toString() == "en" && transcript["sha256"].isString()
        && hash.length() == 64 && hash.containsOnly("0123456789abcdef");
}

inline const IndicPack* indic(const juce::String& provider)
{
    if (provider == indicF5.id) return &indicF5;
    if (provider == banglaBox.id) return &banglaBox;
    return nullptr;
}

inline bool isClone(const juce::String& provider)
{
    return provider == "qwen3-local" || indic(provider) != nullptr;
}

inline int textLimit(const juce::String& provider)
{
    if (provider == "qwen3-local") return 160;
    return indic(provider) != nullptr ? 500 : 1000;
}

inline bool validTranscriptLanguage(const juce::String& language)
{
    return language == "en" || language == "hi" || language == "bn";
}

inline bool validQwenPolicy(const juce::var& reference, const juce::var& policy)
{
    if (!policy.isString()) return false;
    const auto& transcript = reference["transcript"];
    const auto value = policy.toString();
    return transcript["language"].toString() == "en" && transcript["sha256"].toString().isNotEmpty()
        ? (value == "qwen-reference-text-seed42-max250-v1" || value == "qwen-reference-text-seed43-max250-v1")
        : (value == "qwen-default-seed42-max250-v1" || value == "qwen-default-seed43-max250-v1");
}
}

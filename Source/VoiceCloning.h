#pragma once
#include <JuceHeader.h>
#include <atomic>
namespace VoiceCloning
{
juce::StringArray localModelPython(const std::atomic<bool>& cancelled);
// Worker-only, native PCM. The protected excerpt must never cross the JS bridge.
double loadAudition(const juce::File& vault, const juce::var& options, juce::AudioBuffer<float>& pcm);
// Owned by one reviewed batch on its worker thread. Idle/expired children
// retire between cues; the model and single protected prompt never go to disk.
class BatchSession
{
public:
    explicit BatchSession(const juce::File& project, const juce::String& provider = "qwen3-local", bool ownsRuntimeLock = true);
    ~BatchSession();
    juce::var render(const juce::File& folder, const std::atomic<bool>& cancelled, const juce::var& reference);
    void finish();
private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
// Explicit provider language names; an empty result means unsupported, never Auto.
juce::String languageTag(const juce::String& name);
juce::String languageTag(const juce::String& provider, const juce::String& name);
juce::var library(const juce::String& action, const juce::var& options);
juce::File referenceDirectory();
juce::var saveCapturedReference(const juce::var& options, const juce::MemoryBlock& wav, const juce::File& vault);
juce::var setup(const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled);
juce::var uninstall(const juce::var& options, const std::atomic<bool>& cancelled);
juce::var translateCue(const juce::String& mode, const juce::var& options,
                       const juce::File& workspace, const std::atomic<bool>& cancelled);
juce::var transcription(const juce::String& mode, const juce::var& options,
                        const juce::File& workspace, const std::atomic<bool>& cancelled);
juce::var design(const juce::String& mode, const juce::var& options,
                const juce::File& workspace, const std::atomic<bool>& cancelled);
// Called by the existing speech journal/publication owner, never an audio thread.
juce::MemoryBlock generate(const juce::var& options, juce::var& job,
                           const juce::File& folder, const std::atomic<bool>& cancelled, BatchSession* batch = nullptr);
juce::var regression(const juce::File& directory, const juce::String& modelParent = {},
                     const juce::String& banglaSnapshot = {});
}

#include "AudioEngine.h"

bool AudioEngine::publishClipLauncher(std::shared_ptr<TriggerEngine::Grid> grid, const juce::String& revision, juce::String& error)
{
    if (!grid) { error = "Launcher sources were not prepared."; return false; }
    for (const auto& id : TriggerEngine::routes(grid)) {
        if (id.isEmpty()) continue;
        const auto found = trackMap.find(id);
        const bool midi = TriggerEngine::isMIDIRoute(grid, id);
        if (found == trackMap.end() || !found->second || found->second->hasActiveARA()
            || (midi ? found->second->getTrackType() != TrackType::MIDI && found->second->getTrackType() != TrackType::Instrument
                     : found->second->getTrackType() != TrackType::Audio || found->second->getScheduledMIDIClipCount() > 0)) {
            error = "Assign audio lanes to audio tracks and MIDI lanes to MIDI/instrument tracks without active ARA."; return false;
        }
        if (midi) found->second->prepareLauncherMIDI();
    }
    triggerEngine.publish(std::move(grid), revision); return true;
}

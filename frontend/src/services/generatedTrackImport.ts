import { nativeBridge } from "./NativeBridge";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { prepareImportedProjectRateCopy } from "../store/actions/audioConversion";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { recordingInProgress } from "../utils/recordingStop";

const state = useDAWStore.getState;

// Generated outputs are already complete. Unlike a dropped file, they need no
// provisional row. A batch child succeeds only after the engine owns the clip.
export async function importGeneratedTrack(
  request: { name: string; filePath: string; startTime: number; insertIndex?: number },
  checkSource: () => void,
) {
  const epoch = getProjectEpoch(), activation = getProjectActivation();
  const current = () => epoch === getProjectEpoch() && activation === getProjectActivation();
  const trackId = crypto.randomUUID(), clipId = crypto.randomUUID();
  const source = await nativeBridge.probeMediaFile(request.filePath);
  checkSource();
  if (!source?.filePath || !Number.isFinite(source.duration) || source.duration <= 0
      || !Number.isFinite(source.sampleRate) || source.sampleRate <= 0
      || !Number.isInteger(source.numChannels) || source.numChannels < 1 || source.numChannels > 8)
    throw new Error("Could not read the generated audio.");
  const media = state().projectAudioImportPolicy === "project-rate-copy" && source.sampleRate !== state().projectSampleRate
    ? await prepareImportedProjectRateCopy(useDAWStore.setState, state, trackId, clipId, source, current)
    : { ...source, originalFilePath: undefined };
  checkSource();
  const before = state();
  const selection = { selectedTrackId: before.selectedTrackId, selectedTrackIds: before.selectedTrackIds,
    selectedClipId: before.selectedClipId, selectedClipIds: before.selectedClipIds };
  const index = request.insertIndex ?? before.tracks.length;
  const track = createDefaultTrack(trackId, request.name, undefined, "audio", before.tracks);
  track.inputType = media.numChannels === 1 ? "mono" : "stereo";
  track.inputChannelCount = Math.min(2, media.numChannels);
  track.trackChannelCount = media.numChannels;
  const clip: AudioClip = {
    id: clipId, name: request.name, filePath: media.filePath, originalFilePath: media.originalFilePath,
    startTime: request.startTime, duration: media.duration, offset: 0, sampleRate: media.sampleRate,
    sourceLength: media.duration, color: track.color, volumeDB: 0, fadeIn: 0, fadeOut: 0,
    importStatus: "ready", waveformStatus: "building",
  };
  track.clips = [clip];

  let first = true;
  const replay = (undo: boolean) => runClipGraphTransaction(async () => {
    const active = getProjectActivation();
    const live = () => epoch === getProjectEpoch() && active === getProjectActivation();
    const existing = state().tracks.find(t => t.id === trackId);
    if (!live() || state().isProjectLoading || state().projectRestoreError || recordingInProgress(state())) return false;
    if (undo) {
      // Native removeTrack also clears its clips. Removing them separately can
      // leave an empty native track when the track removal is rejected.
      if (!existing || existing.clips.length !== 1 || existing.clips[0].id !== clipId
          || existing.midiClips.length || existing.frozen) return false;
      if (!await nativeBridge.removeTrack(trackId) || !live()) return false;
      useDAWStore.setState(s => ({ tracks: s.tracks.filter(t => t.id !== trackId),
        ...selection, isModified: true }));
      return true;
    }
    if (existing) return false;
    if (first) checkSource();
    else {
      const info = await nativeBridge.probeMediaFile(clip.filePath);
      if (!info || info.sampleRate !== media.sampleRate || info.numChannels !== media.numChannels
          || !Number.isFinite(info.duration) || Math.abs(info.duration - media.duration) > 1 / media.sampleRate)
        throw new Error("The generated audio is missing or has changed. Restore the file and retry Redo.");
    }
    if (!live()) return false;
    let created = "";
    const confirm = async (write: Promise<boolean>) => {
      if (!await write || !live()) throw new Error("The audio engine could not publish the generated track.");
    };
    try {
      created = await nativeBridge.addTrack(trackId, "audio");
      if (created !== trackId || !live()) throw new Error("The audio engine could not create the generated track.");
      await confirm(nativeBridge.setTrackInputChannels(trackId, track.inputStartChannel, track.inputChannelCount));
      await confirm(nativeBridge.setTrackChannelCount(trackId, track.trackChannelCount));
      await confirm(nativeBridge.reorderTrack(trackId, index));
      await confirm(nativeBridge.addPlaybackClip(trackId, clip.filePath, clip.startTime, clip.duration, 0, 0, 0, 0, clip.id));
      if (first) checkSource();
    } catch (error) {
      if (created && live() && !state().tracks.some(t => t.id === created)
          && !await nativeBridge.removeTrack(created).catch(() => false) && live())
        useDAWStore.setState({ projectRestoreError: "Could not restore the audio graph after import. Reopen the saved project." });
      throw error;
    }
    useDAWStore.setState(s => {
      const tracks = [...s.tracks];
      tracks.splice(index, 0, track);
      return { tracks, selectedTrackId: trackId, selectedTrackIds: [trackId],
        selectedClipId: clipId, selectedClipIds: [clipId], isModified: true };
    });
    first = false;
    return true;
  });
  const accepted = await commandManager.withBatchStep(() => commandManager.execute({
    type: "IMPORT_GENERATED_TRACK", description: `Insert ${request.name}`, timestamp: Date.now(),
    execute: () => replay(false), undo: () => replay(true),
  }));
  if (!accepted) throw new Error(commandManager.getError() || "The generated track could not be inserted.");
  return clip;
}

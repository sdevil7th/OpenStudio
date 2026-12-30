import { createDefaultTrack, useDAWStore, type AudioClip, type Track } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { nativeBridge } from "./NativeBridge";
import { runProductionTask } from "./productionJobs";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { editedVideoCrop, parseLinkedVideo, type VideoCrop } from "../utils/linkedVideo";
const state = () => useDAWStore.getState();
export function canEditLinkedVideo() {
  const s = state(); return !s.globalLocked && !s.lockSettings.items && !s.isProjectLoading && !s.projectRestoreError && !s.transport.isPlaying && !s.transport.isRecording;
}
export function sameLinkedClips(current: readonly AudioClip[] | undefined, expected: readonly AudioClip[]) {
  return current === expected || (current?.length === expected.length && current.every((clip, i) =>
    clip === expected[i] || JSON.stringify(clip) === JSON.stringify(expected[i])));
}

function sameVoice(a: AudioClip, b: AudioClip) {
  return a === b || (a.filePath === b.filePath && a.startTime === b.startTime && a.offset === b.offset
    && a.duration === b.duration && a.volumeDB === b.volumeDB && a.fadeIn === b.fadeIn && a.fadeOut === b.fadeOut
    && a.fadeInShape === b.fadeInShape && a.fadeOutShape === b.fadeOutShape
    && a.pitchCorrectionSourceFilePath === b.pitchCorrectionSourceFilePath
    && a.pitchCorrectionSourceOffset === b.pitchCorrectionSourceOffset);
}

export function linkedVoiceChanges(from: AudioClip[], to: AudioClip[], force = false) {
  const previous = new Map(from.map(c => [c.id, c]));
  const audible = to.filter(c => !c.muted);
  const activeIds = new Set(audible.map(c => c.id));
  const remove = from.filter(c => (force || !c.muted) && !activeIds.has(c.id));
  const add = audible.filter(c => {
    const old = previous.get(c.id);
    return force || !old || old.muted || !sameVoice(old, c);
  });
  return { remove, add };
}

export async function publishLinkedVoices(trackId: string, changes: ReturnType<typeof linkedVoiceChanges>) {
  for (const c of changes.remove) {
    if (!await nativeBridge.removePlaybackClipById(trackId, c.id)) throw new Error("Native linked audio removal failed.");
  }
  for (const c of changes.add) {
    if (!await nativeBridge.addPlaybackClip(trackId, c.filePath, c.startTime, c.duration, c.offset,
      c.volumeDB, c.fadeIn, c.fadeOut, c.id, c.pitchCorrectionSourceFilePath, c.pitchCorrectionSourceOffset,
      c.fadeInShape, c.fadeOutShape)) throw new Error("Native linked audio publication failed. Check that the source audio is available.");
  }
}
export async function importLinkedVideo(filePath: string, startTime = 0) {
  if (!canEditLinkedVideo() || commandManager.isBusy() || !Number.isFinite(startTime) || startTime < 0 || startTime > 86400) throw new Error("Stop playback and unlock the project before importing video.");
  const epoch = getProjectEpoch(), activation = getProjectActivation();
  const valid = () => epoch === getProjectEpoch() && activation === getProjectActivation() && canEditLinkedVideo();
  const r = await runProductionTask("linkedVideoImport", { filePath });
  if (!valid()) throw new Error("The project changed during video import. Prepared audio remains in the video import folder.");
  const video = parseLinkedVideo(r.video);
  if (typeof r.filePath !== "string" || !r.filePath || r.sampleRate !== 48000 || r.duration !== video.duration || startTime + video.duration > 86400) throw new Error("Invalid prepared video audio.");
  const name = filePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, "") || "Video";
  const track: Track = { ...createDefaultTrack(crypto.randomUUID(), name, "#3ba4b4", "audio"), linkedVideoOwner: true, recordSafe: true };
  track.clips = [{ id: crypto.randomUUID(), name, filePath: r.filePath, startTime, duration: video.duration, offset: 0, sampleRate: 48000, sourceLength: video.duration,
    color: track.color, volumeDB: 0, fadeIn: 0, fadeOut: 0, locked: true, muted: video.audioRemoved, linkedVideo: video }];
  const replay = async (undo: boolean) => {
    const replayActivation = getProjectActivation();
    const valid = () => epoch === getProjectEpoch() && replayActivation === getProjectActivation() && canEditLinkedVideo();
    return runClipGraphTransaction(async () => {
    if (!valid() || (undo ? !sameLinkedClips(state().tracks.find(t => t.id === track.id)?.clips, track.clips) || !!state().tracks.find(t => t.id === track.id)?.midiClips.length : state().tracks.some(t => t.id === track.id))) return false;
    if (undo) {
      try { if (!await nativeBridge.removeTrack(track.id)) throw new Error("Native video track removal failed."); }
      catch (error) { if (epoch === getProjectEpoch()) useDAWStore.setState({ projectRestoreError: "Video removal could not be confirmed. Reopen the saved project." }); throw error; }
      if (!valid()) return false;
    }
    else {
      let created = false;
      try {
        if (await nativeBridge.addTrack(track.id, "audio") !== track.id) throw new Error("Native video audio track creation failed.");
        created = true;
        if (!await nativeBridge.setTrackRecordSafe(track.id, true)) throw new Error("Video track recording protection failed.");
        await publishLinkedVoices(track.id, linkedVoiceChanges([], track.clips));
        if (!valid()) throw new Error("The video destination changed.");
      } catch (error) {
        if (created && epoch === getProjectEpoch() && (replayActivation !== getProjectActivation() || !await nativeBridge.removeTrack(track.id).catch(() => false))) useDAWStore.setState({ projectRestoreError: "Video import rollback failed. Reopen the saved project." });
        throw error;
      }
    }
    useDAWStore.setState(s => ({ tracks: undo ? s.tracks.filter(t => t.id !== track.id) : [...s.tracks, track], isModified: true,
      selectedTrackId: undo ? null : track.id, selectedTrackIds: undo ? [] : [track.id], lastSelectedTrackId: undo ? null : track.id,
      selectedClipId: undo ? null : track.clips[0].id, selectedClipIds: undo ? [] : [track.clips[0].id], selectedLinkedVideoPart: "picture" }));
    return true;
    });
  };
  if (!await commandManager.execute({ type: "LINKED_VIDEO", description: "Import linked video and audio", timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) })) throw new Error(commandManager.getError() || "Video import was rejected.");
  return track.id;
}
export type VideoEdit = { kind: "placement"; start: number; offset: number; duration: number } | { kind: "split"; time: number } | { kind: "audio"; removed: boolean } | { kind: "picture"; enabled: boolean } | { kind: "crop"; crop: VideoCrop } | { kind: "delete" };
export async function editLinkedVideo(trackId: string, clipId: string, edit: VideoEdit) {
  if (!canEditLinkedVideo() || commandManager.isBusy()) throw new Error("Stop playback and unlock the project before editing linked video.");
  const track = state().tracks.find(t => t.id === trackId), clip = track?.clips.find(c => c.id === clipId);
  if (!track?.linkedVideoOwner || !clip?.linkedVideo || track.frozen) throw new Error("Choose an editable linked video clip.");
  const before = track.clips;
  let replacements: AudioClip[] = [clip];
  if (edit.kind === "placement") {
    if (![edit.start,edit.offset,edit.duration].every(Number.isFinite) || edit.start < 0 || edit.offset < 0 || edit.duration <= 0 || edit.offset + edit.duration > clip.linkedVideo.duration + 1e-8 || edit.start + edit.duration > 86400) throw new Error("The linked interval exceeds its source or timeline.");
    replacements = [{ ...clip, startTime: edit.start, offset: edit.offset, duration: edit.duration }];
  } else if (edit.kind === "split") {
    const left = edit.time - clip.startTime;
    if (!Number.isFinite(left) || left < 1/48000 || clip.duration-left < 1/48000) throw new Error("Place the cursor inside the linked video clip.");
    replacements = [{ ...clip, duration: left }, { ...clip, id: crypto.randomUUID(), startTime: edit.time, offset: clip.offset+left, duration: clip.duration-left }];
  } else if (edit.kind === "audio") {
    if (!clip.linkedVideo.hasAudio) throw new Error("This video has no original audio stream.");
    replacements = [{ ...clip, muted: edit.removed, linkedVideo: { ...clip.linkedVideo, audioRemoved: edit.removed } }];
  } else if (edit.kind === "picture") replacements = [{ ...clip, linkedVideo: { ...clip.linkedVideo, pictureEnabled: edit.enabled } }];
  else if (edit.kind === "crop") replacements = [{ ...clip, linkedVideo: { ...clip.linkedVideo, crop: editedVideoCrop(edit.crop, clip.linkedVideo.displayGeometry) } }];
  else replacements = [];
  const after = before.flatMap(c => c.id === clipId ? replacements : [c]);
  return applyLinkedVideoClips(trackId,before,after,`Edit linked video: ${edit.kind}`);
}
export async function removeLinkedVideoSourceAudio(trackId: string) {
  if (!canEditLinkedVideo() || commandManager.isBusy()) throw new Error("Stop playback and unlock the project before removing source audio.");
  const track=state().tracks.find(t=>t.id===trackId);
  if(!track?.linkedVideoOwner) throw new Error("Select a linked audio header.");
  return applyLinkedVideoClips(trackId,track.clips,track.clips.map(c=>c.linkedVideo?.hasAudio?{...c,muted:true,linkedVideo:{...c.linkedVideo,audioRemoved:true}}:c),"Remove linked source audio");
}
async function applyLinkedVideoClips(trackId:string,before:AudioClip[],after:AudioClip[],description:string) {
  if (sameLinkedClips(before, after)) return;
  const epoch=getProjectEpoch();
  const replay = async (undo: boolean) => {
    const activation = getProjectActivation();
    const from = undo ? after : before, to = undo ? before : after;
    const changes = linkedVoiceChanges(from, to);
    return runClipGraphTransaction(async () => {
    const valid = () => epoch === getProjectEpoch() && activation === getProjectActivation() && canEditLinkedVideo() && sameLinkedClips(state().tracks.find(t => t.id === trackId)?.clips, from);
    if (!valid()) return false;
    try { await publishLinkedVoices(trackId, changes); if (!valid()) throw new Error("The linked edit destination changed."); }
    catch (error) {
      // A failed call may have applied; restore every old voice, not only acknowledged ones.
      try {
        if (epoch !== getProjectEpoch() || activation !== getProjectActivation()) throw new Error("Retired project");
        if (changes.add.length || changes.remove.length) await publishLinkedVoices(trackId, linkedVoiceChanges(to, from, true));
      } catch { if (epoch === getProjectEpoch()) useDAWStore.setState({ projectRestoreError: "Linked video audio rollback failed. Reopen the saved project." }); }
      throw error;
    }
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => t.id === trackId ? { ...t, clips: to } : t), isModified: true })); return true;
    }, changes.add.length || changes.remove.length ? "changed" : "unchanged");
  };
  if (!await commandManager.execute({ type: "LINKED_VIDEO", description, timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) })) throw new Error(commandManager.getError() || "Linked video edit was rejected.");
}

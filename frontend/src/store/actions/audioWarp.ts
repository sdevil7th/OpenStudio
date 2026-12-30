import type { StateCreator } from "zustand";
import type { AudioClip, DAWActions, DAWState } from "../useDAWStore";
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { audioWarpSource, cloneWarpData, createWarpedClip, validTimingGroove, validateWarpMap, warpIsCurrent, type TimingGroove, type WarpMarker } from "../../utils/audioWarp";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { logBridgeError } from "../../utils/bridgeErrorHandler";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
export const audioWarpActions = (set: Set, get: () => Store) => {
  const find = () => {
    const state = get(), id = state.audioWarpTarget;
    const track = state.tracks.find(track => track.clips.some(clip => clip.id === id));
    const clip = track?.clips.find(clip => clip.id === id);
    return track && clip ? { state, track, clip } : null;
  };
  const locked = (entry: NonNullable<ReturnType<typeof find>>) => get().globalLocked || get().lockSettings.items
    || get().transport.isRecording || entry.track.frozen || entry.clip.locked;
  const cancel = () => {
    const job = get().audioWarpJob;
    if (job) void nativeBridge.cancelAudioWarp(job.id).catch(logBridgeError("cancel audio warp"));
    set({ audioWarpJob: null });
  };
  const editClip = (trackId: string, before: AudioClip, after: AudioClip, description: string) => {
    const apply = (snapshot: AudioClip) => {
      set(state => ({ tracks: state.tracks.map(track => track.id === trackId ? { ...track,
        clips: track.clips.map(clip => clip.id === before.id ? cloneWarpData(snapshot) : clip) } : track), isModified: true }));
      void get().syncClipsWithBackend().catch(logBridgeError("sync audio warp"));
    };
    commandManager.execute({ type: "AUDIO_WARP", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) });
    set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
  };
  const work = async (mode: "analyze" | "render", useCurrent: boolean, markers?: WarpMarker[], sensitivity = 0.5) => {
    cancel(); const entry = find();
    if (!entry || locked(entry)) return null;
    if (entry.clip.warp && !warpIsCurrent(entry.clip) && !useCurrent) { set({ audioWarpError: "The clip changed after warping. Restore the original or use the current audio as a new source." }); return null; }
    const source = audioWarpSource(entry.clip, useCurrent);
    if (mode === "render" && !useCurrent && entry.clip.warp && warpIsCurrent(entry.clip)
      && JSON.stringify(markers) === JSON.stringify(entry.clip.warp.markers)) {
      set({ audioWarpError: "" });
      return { success: true, filePath: entry.clip.filePath, duration: entry.clip.duration, sampleRate: entry.clip.sampleRate };
    }
    const problem = mode === "render" ? validateWarpMap(markers ?? [], source.duration, source.sampleRate ?? 48000) : null;
    if (problem) { set({ audioWarpError: problem }); return null; }
    const id = crypto.randomUUID(), epoch = getProjectEpoch();
    set({ audioWarpJob: { id, mode }, audioWarpError: "" });
    try {
      const result = await nativeBridge.processAudioWarp(id, { mode, filePath: source.filePath, offset: source.offset, duration: source.duration, markers, sensitivity, minGap: 0.06 });
      const live = find();
      const stale = get().audioWarpJob?.id !== id || epoch !== getProjectEpoch() || !live || live.clip !== entry.clip || live.track.id !== entry.track.id || locked(live);
      if (stale || !result.success || result.cancelled) {
        if (result.filePath) void nativeBridge.discardAudioWarp(result.filePath).catch(logBridgeError("discard stale audio warp"));
        if (get().audioWarpJob?.id === id) set({ audioWarpJob: null, audioWarpError: stale ? "The clip or project changed; the pending warp was not applied." : result.cancelled ? "" : result.error || "Audio warp failed." });
        return null;
      }
      if (mode === "render") {
        if (typeof result.filePath !== "string" || !result.filePath || !Number.isFinite(result.duration) || result.duration! <= 0
          || !Number.isFinite(result.sampleRate) || result.sampleRate! < 8000 || result.sampleRate! > 384000
          || Math.abs(result.duration! - markers![markers!.length - 1].target) > 1 / result.sampleRate!) {
          if (result.filePath) void nativeBridge.discardAudioWarp(result.filePath);
          set({ audioWarpJob: null, audioWarpError: "The renderer returned invalid output audio." }); return null;
        }
        set({ audioWarpJob: null });
        const output = createWarpedClip(entry.clip, source, markers!, result);
        editClip(entry.track.id, cloneWarpData(entry.clip), output, "Apply audio warp map");
        void nativeBridge.refreshWaveformPeaks(result.filePath).catch(logBridgeError("warped waveform"));
      } else set({ audioWarpJob: null });
      return result;
    } catch (error) {
      if (get().audioWarpJob?.id === id) set({ audioWarpJob: null, audioWarpError: `Audio warp failed: ${String(error)}` });
      return null;
    }
  };
  return {
    openAudioWarpEditor: (clipId?: string) => {
      const id = clipId ?? get().selectedClipId;
      if (!id || !get().tracks.some(track => track.clips.some(clip => clip.id === id))) return;
      cancel(); set({ audioWarpTarget: id, audioWarpError: "" });
    },
    closeAudioWarpEditor: () => { cancel(); set({ audioWarpTarget: null, audioWarpError: "" }); },
    cancelAudioWarpWork: cancel,
    analyzeAudioWarp: async (useCurrent = false, sensitivity = 0.5) => (await work("analyze", useCurrent, undefined, sensitivity))?.transients ?? null,
    applyAudioWarp: async (markers: WarpMarker[], useCurrent = false) => !!(await work("render", useCurrent, markers)),
    restoreAudioWarp: () => {
      cancel(); const entry = find(); if (!entry?.clip.warp || locked(entry)) return;
      const original = cloneWarpData(entry.clip.warp.original);
      const restored: AudioClip = { ...original, id: entry.clip.id, startTime: entry.clip.startTime, name: entry.clip.name,
        color: entry.clip.color, volumeDB: entry.clip.volumeDB, muted: entry.clip.muted, locked: entry.clip.locked, groupId: entry.clip.groupId, warp: undefined };
      editClip(entry.track.id, cloneWarpData(entry.clip), restored, "Restore original pre-warp audio");
    },
    saveTimingGroove: (groove: TimingGroove) => {
      if (!validTimingGroove(groove) || (get().timingGrooves.length >= 64 && !get().timingGrooves.some(item => item.id === groove.id))) { set({ audioWarpError: "Grooves need valid timing and a name. A project can hold up to 64 grooves." }); return; }
      const before = cloneWarpData(get().timingGrooves), after = [...before.filter(item => item.id !== groove.id), cloneWarpData(groove)];
      const apply = (timingGrooves: TimingGroove[]) => set({ timingGrooves: cloneWarpData(timingGrooves), isModified: true });
      commandManager.execute({ type: "SAVE_TIMING_GROOVE", description: `Save timing groove: ${groove.name}`, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },
    deleteTimingGroove: (id: string) => {
      const before = cloneWarpData(get().timingGrooves), after = before.filter(item => item.id !== id);
      if (after.length === before.length) return;
      const apply = (timingGrooves: TimingGroove[]) => set({ timingGrooves: cloneWarpData(timingGrooves), isModified: true });
      commandManager.execute({ type: "DELETE_TIMING_GROOVE", description: "Delete timing groove", timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },
  };
};

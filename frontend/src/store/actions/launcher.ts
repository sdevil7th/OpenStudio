import { launcherMIDISnapshot, capturedLauncherMIDITracks } from "../../utils/launcherMIDI";
import { musicalWarpClock } from "../../utils/audioWarp";
import { syncTrackMIDIClipsToBackend } from "../../utils/midiClipSerialization";
import type { StateCreator } from "zustand";
import type { DAWState, DAWActions } from "../useDAWStore";
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { capturedLauncherTracks, launcherAudioSnapshot, launcherKey, parseLauncherDocument, resizeLauncher, type LauncherDocument, type LauncherSlot } from "../../utils/clipLauncher";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
export const launcherActions = (set: Set, get: () => Store) => {
  let insertingCapture = "", claimedCapture = "";
  const blocked = () => get().globalLocked || get().lockSettings.items || get().transport.isRecording || get().isProjectLoading || !!get().projectRestoreError;
  const error = (error: string) => set(state => ({ launcherRuntime: { ...state.launcherRuntime, error } }));
  const history = () => set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
  const change = (next: LauncherDocument, description: string) => {
    if (blocked() || commandManager.isBusy()) return;
    try {
      const before = structuredClone(get().clipLauncher), after = parseLauncherDocument(next);
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const epoch = getProjectEpoch();
      const apply = (value: LauncherDocument) => { if (epoch !== getProjectEpoch() || blocked()) return false; set({ clipLauncher: structuredClone(value), isModified: true }); return true; };
      commandManager.execute({ type: "CLIP_LAUNCHER_EDIT", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history(); error("");
    } catch (e) { error(String(e)); }
  };
  const validCell = (lane: number, scene: number) => Number.isInteger(lane) && lane >= 0 && lane < get().clipLauncher.numTracks && Number.isInteger(scene) && scene >= 0 && scene < get().clipLauncher.numSlots;
  const ready = () => get().launcherRuntime.ready && get().launcherRuntime.key === launcherKey(get().clipLauncher, get().tracks);
  const play = async (operation: (revision: string) => Promise<boolean>) => {
    if (get().launcherRuntime.launchPending) return;
    if (blocked() || !ready()) { error("Wait for launcher sources to finish preparing, and choose an available audio destination."); return; }
    const epoch = getProjectEpoch(), revision = get().launcherRuntime.revision;
    set(state => ({ launcherRuntime: { ...state.launcherRuntime, launchPending: true } }));
    try {
      if (!get().transport.isPlaying) await get().play();
      if (epoch !== getProjectEpoch() || blocked() || !ready() || revision !== get().launcherRuntime.revision) return;
      if (!get().transport.isPlaying || !await operation(revision)) { error("The launcher rejected this request. Check its destination and source status."); return; }
      const native = await nativeBridge.getClipLauncherState();
      if (epoch === getProjectEpoch() && revision === get().launcherRuntime.revision && native.revision === revision)
        set(state => ({ launcherRuntime: { ...state.launcherRuntime, ...native, error: "" } }));
    } catch (e) { if (epoch === getProjectEpoch()) error(`Launcher request failed: ${String(e)}`); }
    finally { if (epoch === getProjectEpoch()) set(state => ({ launcherRuntime: { ...state.launcherRuntime, launchPending: false } })); }
  };
  return {
    resizeClipLauncher: (lanes: number, scenes: number) => {
      try { change(resizeLauncher(get().clipLauncher, lanes, scenes), "Resize clip launcher"); } catch (e) { error(String(e)); }
    },
    assignLauncherTrack: (lane: number, trackId: string | null) => {
      if (!validCell(lane, 0)) return; const next = structuredClone(get().clipLauncher); next.trackIds[lane] = trackId;
      change(next, "Assign launcher lane destination");
    },
    setSlotClip: (lane: number, scene: number, filePath: string, name: string, duration: number) => {
      if (!validCell(lane, scene)) return;
      const next = structuredClone(get().clipLauncher);
      next.slots[lane][scene] = { id: crypto.randomUUID(), clip: { id: crypto.randomUUID(), filePath, name, startTime: 0, duration, offset: 0, color: "#3b82f6", volumeDB: 0, fadeIn: 0, fadeOut: 0 }, mode: "loop", follow: "none", followBeats: 4 };
      change(next, "Load launcher audio slot");
    },
    copySelectedClipToLauncher: (lane: number, scene: number) => {
      if (!validCell(lane, scene)) return;
      const state = get();
      const midiTrack = state.tracks.find(track => track.midiClips.some(clip => clip.id === state.selectedClipId));
      const midi = midiTrack?.midiClips.find(clip => clip.id === state.selectedClipId);
      if (midi) {
        if (midi.muted) { error("Select an audible MIDI clip first."); return; }
        try { const next = structuredClone(state.clipLauncher); next.slots[lane][scene] = launcherMIDISnapshot(midi, musicalWarpClock(state.transport.tempo, state.tempoMarkers), midiTrack!.midiEffects); change(next, "Copy selected MIDI into launcher"); }
        catch (e) { error(String(e)); } return;
      }
      const source = state.tracks.flatMap(track => track.clips).find(clip => clip.id === state.selectedClipId);
      if (!source || source.muted) { error("Select an audible arrangement audio clip first."); return; }
      if (source.crossfadeLayers?.length) { error("Bounce the linked crossfade to one audio file before copying it into a launcher slot."); return; }
      const next = structuredClone(state.clipLauncher); next.slots[lane][scene] = { id: crypto.randomUUID(), clip: launcherAudioSnapshot(source), mode: "loop", follow: "none", followBeats: 4 };
      change(next, "Copy selected audio into launcher");
    },
    clearSlot: (lane: number, scene: number) => { if (validCell(lane, scene)) { const next = structuredClone(get().clipLauncher); next.slots[lane][scene] = null; change(next, "Clear launcher slot"); } },
    editLauncherSlot: (lane: number, scene: number, patch: Partial<Pick<LauncherSlot, "mode" | "follow" | "followBeats" | "stretch">>) => {
      if (!validCell(lane, scene) || !get().clipLauncher.slots[lane][scene]) return;
      const next = structuredClone(get().clipLauncher); next.slots[lane][scene] = { ...next.slots[lane][scene]!, ...patch }; change(next, "Edit launcher mode and follow action");
    },
    renameLauncherScene: (scene: number, name: string) => { if (!Number.isInteger(scene) || scene < 0 || scene >= get().clipLauncher.numSlots) return; const next = structuredClone(get().clipLauncher); next.sceneNames[scene] = name.trim(); change(next, "Rename launcher scene"); },
    setClipLauncherQuantize: (quantize: string) => change({ ...get().clipLauncher, quantize } as LauncherDocument, "Change launch quantization"),
    triggerSlot: async (lane: number, scene: number) => { if (validCell(lane, scene) && get().clipLauncher.slots[lane][scene]) await play(revision => nativeBridge.triggerSlot(lane, scene, revision)); },
    triggerScene: async (scene: number) => { if (Number.isInteger(scene) && scene >= 0 && scene < get().clipLauncher.numSlots) await play(revision => nativeBridge.triggerScene(scene, revision)); },
    stopSlot: async (lane: number, scene: number) => { try { await nativeBridge.stopSlot(lane, scene, get().launcherRuntime.revision); } catch (e) { error(String(e)); } },
    stopLauncherTrack: async (lane: number) => { try { await nativeBridge.stopLauncherTrack(lane); } catch (e) { error(String(e)); } },
    stopAllSlots: async () => { try { await nativeBridge.stopAllSlots(); } catch (e) { error(String(e)); } },
    startLauncherCapture: async () => {
      if (blocked() || !ready() || get().launcherRuntime.captureId || get().launcherRuntime.launchPending) return;
      const epoch = getProjectEpoch();
      set(state => ({ launcherRuntime: { ...state.launcherRuntime, launchPending: true } }));
      try {
        if (!get().transport.isPlaying) await get().play(); if (epoch !== getProjectEpoch() || !get().transport.isPlaying || !ready()) return;
        claimedCapture="";const id = crypto.randomUUID(); if (!await nativeBridge.startLauncherCapture(id)) { error("Finish or discard the previous performance before starting another capture."); return; }
        if (epoch !== getProjectEpoch()) return;
        set(state => ({ launcherRuntime: { ...state.launcherRuntime, captureEpoch: epoch, captureId: id, capturing: true, error: "" } }));
      } catch (e) { if (epoch === getProjectEpoch()) error(String(e)); }
      finally { if (epoch === getProjectEpoch()) set(state => ({ launcherRuntime: { ...state.launcherRuntime, launchPending: false } })); }
    },
    finishLauncherCapture: async () => { try { await nativeBridge.finishLauncherCapture(); } catch (e) { error(String(e)); } },
    discardLauncherCapture: async () => {
      if(insertingCapture){error("Finish capture insertion before discarding its source.");return;}
      const id = get().launcherRuntime.captureId, epoch = getProjectEpoch();
      try { if (await nativeBridge.discardLauncherCapture(id,claimedCapture===id)) {
        if(claimedCapture===id)claimedCapture="";
        if(epoch===getProjectEpoch()&&get().launcherRuntime.captureId===id)set(state=>({launcherRuntime:{...state.launcherRuntime,captureId:"",captureEpoch:null,captureReady:false,capturing:false,captureRows:0}}));
      }} catch (e) { if (epoch === getProjectEpoch()) error(String(e)); }
    },
    insertLauncherCapture: async (allowPartial = false) => {
      if (blocked() || commandManager.isBusy()) return;
      const epoch = getProjectEpoch(), id = get().launcherRuntime.captureId;
      if(id&&claimedCapture===id){error("This take is already inserted. Discard its retained capture before starting another.");return;}
      if (!id || get().launcherRuntime.captureEpoch !== epoch) { error("This capture belongs to a previous document."); return; }
      const operation = `${epoch}:${id}`;
      if (insertingCapture === operation) return;
      insertingCapture = operation; let inserted = false;
      try {
        const capture = await nativeBridge.getLauncherCapture(true);
        if (epoch !== getProjectEpoch() || blocked() || capture.id !== id) return;
        const before = structuredClone(get().tracks), after = capturedLauncherMIDITracks(capturedLauncherTracks(get().tracks, capture, allowPartial), capture);
        if (!capture.rows.length) { error("The captured performance contains no launched intervals."); return; }
        const changed = new Set(after.filter((track, i) => track !== get().tracks[i]).map(track => track.id));
        const matches = (snapshot: typeof before) => [...changed].every(id => {
          const current = get().tracks.find(track => track.id === id);
          return current && !current.frozen && JSON.stringify([current.clips, current.midiClips]) === JSON.stringify(snapshot.filter(track => track.id === id).map(track => [track.clips, track.midiClips])[0]);
        });
        const publish = (snapshot: typeof before) => set(state => ({ tracks: state.tracks.map(track => changed.has(track.id) ? { ...track, clips: structuredClone(snapshot.find(item => item.id === track.id)!.clips), midiClips: structuredClone(snapshot.find(item => item.id === track.id)!.midiClips) } : track), isModified: true }));
        const sync = async () => {
          await get().syncClipsWithBackend();
          for (const id of changed) {
            const track = get().tracks.find(track => track.id === id);
            if (track && ["midi", "instrument"].includes(track.type) && !await syncTrackMIDIClipsToBackend(id, track.midiClips, track.midiEffects)) throw new Error("MIDI capture schedule was rejected.");
          }
        };
        const apply = async (snapshot: typeof before, previous: typeof before) => {
          if (epoch !== getProjectEpoch() || blocked() || !matches(previous)) return false;
          publish(snapshot);
          try {
            await sync();
            if (epoch !== getProjectEpoch()) return false;
            if (blocked() || !matches(snapshot)) throw new Error("The capture destination changed during audio publication.");
            return true;
          } catch (failure) {
            if (epoch === getProjectEpoch()) {
              if (matches(snapshot)) {
                publish(previous);
                try { await sync(); }
                catch { set({ projectRestoreError: "Launcher audio rollback failed. Reopen a saved/recovery project." }); }
              } else set({ projectRestoreError: "Launcher destination changed during failed publication. Reopen a saved/recovery project." });
            }
            throw failure;
          }
        };
        const accepted = await commandManager.execute({ type: "LAUNCHER_CAPTURE", description: "Insert launcher performance into arrangement", timestamp: Date.now(), execute: () => apply(after, before), undo: () => apply(before, after) }); history();
        if (!accepted) throw new Error(commandManager.getError() || "The audio engine did not accept the capture.");
        inserted = true;claimedCapture=id;
        const discarded = await nativeBridge.discardLauncherCapture(id, true);if(discarded&&claimedCapture===id)claimedCapture="";
        if (epoch === getProjectEpoch() && get().launcherRuntime.captureId === id)
          set(state => ({ launcherRuntime: { ...state.launcherRuntime, ...(discarded ? { captureId: "", captureEpoch: null, captureReady: false, capturing: false, captureRows: 0 } : {}), error: discarded ? "" : "Arrangement inserted. Discard the retained capture before starting another." } }));
      } catch (e) { if (epoch === getProjectEpoch()) error(`${inserted ? "Arrangement inserted; capture cleanup failed" : "Capture was retained"}: ${String(e)}`); }
      finally { if (insertingCapture === operation) insertingCapture = ""; }
    },
  };
};

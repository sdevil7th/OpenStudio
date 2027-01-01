import type { StateCreator } from "zustand";
import { createDefaultTrack, type DAWActions, type DAWState, type MIDIClip } from "../useDAWStore";
import { commandManager } from "../commands";
import { nativeBridge } from "../../services/NativeBridge";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { projectNativeQueue } from "../../utils/projectNativeQueue";
import { syncTrackCoreToBackend } from "./tracks";
import { cloneDrumData, createDrumMIDIClip, createStepSequencer, drumClipIsCurrent, parseDrumPattern,
  patternFromSequencer, resizeDrumPattern, type DrumPattern, type StepSequencerState } from "../../utils/drumPatterns";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
export const stepSequencerActions = (set: Set, get: () => Store) => {
  const locked = () => get().globalLocked || get().lockSettings.items || get().transport.isRecording;
  const error = (message: string) => set({ drumPatternError: message });
  const history = () => set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
  const change = (next: StepSequencerState, description: string) => {
    if (locked()) return;
    try { parseDrumPattern(next); } catch (e) { error(String(e)); return; }
    const before = cloneDrumData(get().stepSequencer), after = cloneDrumData(next);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const apply = (value: StepSequencerState) => set({ stepSequencer: cloneDrumData(value), isModified: true, drumPatternError: "" });
    commandManager.execute({ type: "DRUM_PATTERN_EDIT", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
  };
  const library = (after: DrumPattern[], description: string) => {
    if (locked()) return;
    const before = cloneDrumData(get().drumPatterns);
    const apply = (value: DrumPattern[]) => set({ drumPatterns: cloneDrumData(value), isModified: true, drumPatternError: "" });
    commandManager.execute({ type: "DRUM_PATTERN_LIBRARY", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
  };
  const cell = (row: number, column: number) => Number.isInteger(row) && row >= 0 && row < get().stepSequencer.pitchCount
    && Number.isInteger(column) && column >= 0 && column < get().stepSequencer.stepCount;
  const editStep = (row: number, column: number, patch: { velocity?: number; probability?: number; gate?: number }) => {
    if (!cell(row, column)) return;
    const next = cloneDrumData(get().stepSequencer);
    if (patch.velocity !== undefined) next.velocities[row][column] = patch.velocity;
    if (patch.probability !== undefined) next.probabilities[row][column] = patch.probability;
    if (patch.gate !== undefined) next.gates[row][column] = patch.gate;
    change(next, "Edit drum step expression");
  };
  const setClip = (trackId: string, clipId: string, value: MIDIClip | null) => {
    set(state => ({ tracks: state.tracks.map(track => {
      if (track.id !== trackId) return track;
      const existing = (track.midiClips ?? []).filter(clip => clip.id !== clipId);
      return { ...track, midiClips: value ? [...existing, cloneDrumData(value)] : existing };
    }), isModified: true }));
    void get().syncMIDITrackToBackend(trackId, { debounce: false }).catch(e => error(`MIDI sync failed: ${String(e)}`));
  };
  return {
    toggleStepSequencer: () => set(state => ({ showStepSequencer: !state.showStepSequencer, showDrumEditor: false, drumPatternError: "" })),
    toggleDrumEditor: () => set(state => ({ showDrumEditor: !state.showDrumEditor, showStepSequencer: false, drumPatternError: "" })),
    closeDrumEditor: () => set({ showStepSequencer: false, showDrumEditor: false, drumPatternTarget: null, drumPatternError: "" }),
    selectDrumStep: (row: number, column: number) => { if (cell(row, column) && (row !== get().stepSequencer.selectedPitch || column !== get().stepSequencer.selectedStep)) set(state => ({ stepSequencer: { ...state.stepSequencer, selectedPitch: row, selectedStep: column } })); },
    toggleStep: (row: number, column: number) => {
      if (!cell(row, column)) return;
      const next = cloneDrumData(get().stepSequencer); next.steps[row][column] = !next.steps[row][column]; next.selectedPitch = row; next.selectedStep = column;
      change(next, "Toggle drum step");
    },
    editDrumStep: editStep,
    setStepVelocity: (row: number, column: number, velocity: number) => editStep(row, column, { velocity }),
    setStepCount: (count: number) => { if (Number.isInteger(count) && count >= 4 && count <= 64) change(resizeDrumPattern(get().stepSequencer, count), "Resize drum pattern"); },
    setStepSize: (stepSize: string) => change({ ...get().stepSequencer, stepSize } as StepSequencerState, "Change drum pattern grid"),
    editDrumPattern: (patch: Partial<DrumPattern>) => change({ ...get().stepSequencer, ...patch }, "Edit drum pattern settings"),
    editDrumLane: (row: number, patch: { name?: string; note?: number; muted?: boolean }) => {
      if (!cell(row, 0)) return;
      const next = cloneDrumData(get().stepSequencer);
      if (patch.name !== undefined) next.laneNames[row] = patch.name;
      if (patch.note !== undefined) next.notes[row] = patch.note;
      if (patch.muted !== undefined) next.mutedRows[row] = patch.muted;
      change(next, "Edit drum lane");
    },
    clearStepSequencer: () => change({ ...get().stepSequencer, steps: get().stepSequencer.steps.map(row => row.map(() => false)) }, "Clear drum pattern"),
    newDrumPattern: () => change(createStepSequencer(), "New drum pattern"),
    saveDrumPattern: () => {
      const state = get(), pattern = patternFromSequencer(state.stepSequencer);
      if (state.drumPatterns.length >= 128 && !state.drumPatterns.some(item => item.id === pattern.id)) { error("A project can hold up to 128 patterns."); return; }
      library([...state.drumPatterns.filter(item => item.id !== pattern.id), pattern], `Save drum pattern: ${pattern.name}`);
    },
    loadDrumPattern: (id: string) => { const pattern = get().drumPatterns.find(item => item.id === id); if (pattern) change({ ...cloneDrumData(pattern), selectedPitch: 0, selectedStep: 0 }, "Load drum pattern"); },
    deleteDrumPattern: (id: string) => { if (get().drumPatterns.some(item => item.id === id)) library(get().drumPatterns.filter(item => item.id !== id), "Delete saved drum pattern"); },
    openDrumPatternClip: (id?: string) => {
      const state = get(), clipId = id ?? state.selectedClipId;
      const track = state.tracks.find(track => track.midiClips?.some(clip => clip.id === clipId));
      const clip = track?.midiClips?.find(clip => clip.id === clipId);
      if (!clip?.drumPattern || !track) return;
      if (locked()) return;
      change({ ...cloneDrumData(clip.drumPattern.pattern), selectedPitch: 0, selectedStep: 0 }, "Open clip drum pattern");
      set({ showDrumEditor: true, showStepSequencer: false, drumPatternTarget: { trackId: track.id, clipId: clip.id }, selectedTrackId: track.id,
        drumPatternError: drumClipIsCurrent(clip) ? "" : "This MIDI clip was edited after insertion. Insert a copy to preserve those edits." });
    },
    generateMIDIClipFromSteps: (trackId = get().selectedTrackId ?? "", start = get().transport.currentTime, repeats = 1) => {
      const state = get(), track = state.tracks.find(track => track.id === trackId);
      if (locked() || !track || track.frozen || !["midi", "instrument"].includes(track.type) || get().drumTrackBusy) return null;
      try {
        const clip = createDrumMIDIClip(state.stepSequencer, track.color, start, state.transport.tempo, state.tempoMarkers, repeats);
        if (!clip.events.length) { error("Enable at least one audible step before inserting."); return null; }
        commandManager.execute({ type: "DRUM_PATTERN_INSERT", description: `Insert drum pattern: ${clip.name}`, timestamp: Date.now(), execute: () => setClip(trackId, clip.id, clip), undo: () => setClip(trackId, clip.id, null) }); history();
        set({ selectedClipId: clip.id, selectedClipIds: [clip.id], drumPatternTarget: { trackId, clipId: clip.id }, drumPatternError: "" });
        return clip.id;
      } catch (e) { error(String(e)); return null; }
    },
    updateDrumPatternClip: () => {
      const state = get(), target = state.drumPatternTarget, track = state.tracks.find(track => track.id === target?.trackId);
      const before = track?.midiClips?.find(clip => clip.id === target?.clipId);
      if (locked() || !track || track.frozen || !before || before.locked || !before.drumPattern) return false;
      if (!drumClipIsCurrent(before)) { error("This MIDI clip was edited after insertion. Insert a copy to preserve those edits."); return false; }
      try {
        const after = { ...createDrumMIDIClip(state.stepSequencer, before.color, before.startTime, state.transport.tempo, state.tempoMarkers, before.drumPattern.repeats, before.id), locked: before.locked, groupId: before.groupId };
        commandManager.execute({ type: "DRUM_PATTERN_UPDATE", description: "Update drum pattern clip", timestamp: Date.now(), execute: () => setClip(track.id, before.id, after), undo: () => setClip(track.id, before.id, before) }); history(); error(""); return true;
      } catch (e) { error(String(e)); return false; }
    },
    createDrumTrack: async () => {
      if (locked() || get().drumTrackBusy) return null;
      const id = crypto.randomUUID(), epoch = getProjectEpoch();
      const track = { ...createDefaultTrack(id, "Drums", "#f59e0b", "instrument", get().tracks), inputType: "midi" as const, trackFxCount: 1 };
      set({ drumTrackBusy: id, drumPatternError: "" });
      const current = () => epoch === getProjectEpoch() && get().drumTrackBusy === id && !locked();
      const prepare = async () => {
        const added = await nativeBridge.addTrack(id, "instrument");
        if (added !== id) throw new Error("Could not create the drum track.");
        await syncTrackCoreToBackend(track);
        if (!await nativeBridge.addNewTrackBuiltInFX(id, "OpenStudio Drums", false)) throw new Error("Could not load OpenStudio Drums.");
      };
      try {
        await prepare();
        if (!current()) { await nativeBridge.removeTrack(id); if (get().drumTrackBusy === id) set({ drumTrackBusy: null }); return null; }
        const report = (e: unknown) => error(`Drum track sync failed: ${String(e)}`);
        const queue = projectNativeQueue(epoch, report);
        const append = () => set(state => ({ tracks: [...state.tracks.filter(item => item.id !== id), cloneDrumData(track)], selectedTrackId: id, selectedTrackIds: [id], isModified: true }));
        append();
        commandManager.push({ type: "DRUM_TRACK_CREATE", description: "Create OpenStudio Drums track", timestamp: Date.now(),
          execute: () => { append(); set({ drumTrackBusy: id }); void queue(async isCurrent => {
            try { await prepare(); if (!isCurrent()) await nativeBridge.removeTrack(id); }
            finally { if (get().drumTrackBusy === id) set({ drumTrackBusy: null }); }
          }).catch(report); },
          undo: () => {
            set(state => ({ tracks: state.tracks.filter(item => item.id !== id), selectedTrackId: state.selectedTrackId === id ? null : state.selectedTrackId, selectedTrackIds: state.selectedTrackIds.filter(item => item !== id), isModified: true }));
            void queue(async () => { await nativeBridge.removeTrack(id); }).catch(report);
          } }); history(); set({ drumTrackBusy: null }); return id;
      } catch (e) {
        await nativeBridge.removeTrack(id).catch(() => undefined);
        if (get().drumTrackBusy === id) set({ drumTrackBusy: null, drumPatternError: `Drum track creation failed: ${String(e)}` });
        return null;
      }
    },
  };
};

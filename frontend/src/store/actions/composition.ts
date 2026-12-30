import type { StateCreator } from "zustand";
import type { DAWActions, DAWState, MIDIClip } from "../useDAWStore";
import { commandManager } from "../commands";
import { COMPOSITION_SCALES, createHarmonyClip, diatonicProgression, harmonyClipIsCurrent, parseChordTrack, type ChordRegion, type ChordTrack } from "../../utils/compositionHarmony";
import { applyArticulationToNote, parseArticulationMap, type ArticulationMap } from "../../utils/midiArticulations";
import { bakeNoteExpression, fullMIDISourceProblem, uniqueExpressionNote, type NoteExpressionDraft } from "../../utils/midiNoteExpression";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
export const compositionActions = (set: Set, get: () => Store) => {
  const error = (message: string) => set({ compositionError: message });
  const blocked = () => get().globalLocked || get().lockSettings.items || get().transport.isRecording;
  const history = () => set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
  const find = (trackId: string, clipId?: string) => {
    const track = get().tracks.find(track => track.id === trackId);
    if (!track || track.frozen || !["midi", "instrument"].includes(track.type) || blocked()) return null;
    const clip = track.midiClips.find(clip => clip.id === clipId);
    return { track, clip };
  };
  const chordChange = (next: ChordTrack, description: string) => {
    if (blocked()) return;
    try {
      const before = structuredClone(get().chordTrack), after = parseChordTrack(next);
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const apply = (value: ChordTrack) => set({ chordTrack: structuredClone(value), isModified: true, compositionError: "" });
      commandManager.execute({ type: "CHORD_TRACK_EDIT", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
    } catch (e) { error(String(e)); }
  };
  const clipChange = (trackId: string, before: MIDIClip | null, after: MIDIClip, description: string) => {
    const apply = (value: MIDIClip | null) => {
      set(state => ({ tracks: state.tracks.map(track => track.id === trackId ? { ...track,
        midiClips: value ? track.midiClips.some(clip => clip.id === after.id) ? track.midiClips.map(clip => clip.id === after.id ? structuredClone(value) : clip) : [...track.midiClips, structuredClone(value)] : track.midiClips.filter(clip => clip.id !== after.id) } : track),
        isModified: true, compositionError: "" }));
      void get().syncMIDITrackToBackend(trackId, { debounce: false }).catch(e => error(`MIDI sync failed: ${String(e)}`));
    };
    commandManager.execute({ type: "COMPOSITION_MIDI", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
  };
  const expression = (trackId: string, clipId: string, noteId: string, draft: NoteExpressionDraft) => {
    const entry = find(trackId, clipId); if (!entry?.clip || entry.clip.locked) return false;
    try {
      if (entry.track.midiEffects?.some(effect => effect.enabled && ["arpeggiator", "time"].includes(effect.type))) throw new Error("Bypass timing/arpeggiator MIDI effects before baking note expression.");
      const after = bakeNoteExpression(entry.clip, noteId, draft, entry.track.midiClips);
      clipChange(trackId, structuredClone(entry.clip), after, "Bake per-note MIDI expression"); return true;
    } catch (e) { error(String(e)); return false; }
  };
  return {
    openCompositionEditor: (tab: "harmony" | "articulations" | "expression" = "harmony", clipId?: string, regionId?: string) => {
      const state = get(), id = clipId ?? state.pianoRollClipId ?? state.selectedClipId;
      set({ compositionEditor: { tab, regionId, clipId: state.tracks.some(track => track.midiClips.some(clip => clip.id === id)) ? id! : null }, compositionError: "" });
    },
    closeCompositionEditor: () => set({ compositionEditor: null, compositionError: "" }),
    toggleChordTrack: () => set(state => ({ showChordTrack: !state.showChordTrack })),
    setCompositionKey: (keyRoot: number, scale: ChordTrack["scale"]) => {
      const before = get().chordTrack, intervals = COMPOSITION_SCALES[scale];
      if (!intervals || !Number.isInteger(keyRoot) || keyRoot < 0 || keyRoot > 11) return;
      const regions = before.regions.map(region => {
        if (region.quality !== "diatonic") return region;
        const degree = COMPOSITION_SCALES[before.scale].findIndex(value => (before.keyRoot + value) % 12 === region.rootNote % 12);
        return { ...region, rootNote: Math.floor((region.rootNote - before.keyRoot) / 12) * 12 + keyRoot + intervals[degree] };
      });
      chordChange({ keyRoot, scale, regions }, "Change composition key");
    },
    upsertChordRegion: (region: ChordRegion) => chordChange({ ...get().chordTrack, regions: [...get().chordTrack.regions.filter(item => item.id !== region.id), region] }, "Edit chord region"),
    deleteChordRegion: (id: string) => chordChange({ ...get().chordTrack, regions: get().chordTrack.regions.filter(region => region.id !== id) }, "Delete chord region"),
    addDiatonicProgression: () => {
      const track = get().chordTrack, start = Math.max(0, ...track.regions.map(region => region.startBeat + region.lengthBeats));
      chordChange({ ...track, regions: [...track.regions, ...diatonicProgression(track, start)] }, "Add diatonic 1–5–6–4 progression");
    },
    insertChordTrackMIDI: (trackId: string, channel = 1) => {
      const entry = find(trackId); if (!entry) return null;
      try {
        const clip = createHarmonyClip(get().chordTrack, entry.track.color, get().transport.tempo, get().tempoMarkers, channel);
        clipChange(trackId, null, clip, "Insert chord track as MIDI");
        set({ selectedClipId: clip.id, selectedClipIds: [clip.id], selectedTrackId: trackId, selectedTrackIds: [trackId] }); return clip.id;
      } catch (e) { error(String(e)); return null; }
    },
    updateChordTrackMIDI: (trackId: string, clipId: string) => {
      const entry = find(trackId, clipId); if (!entry?.clip?.harmonySource || entry.clip.locked) return false;
      if (!harmonyClipIsCurrent(entry.clip)) { error("This harmony clip has later MIDI, trim, loop or mute edits. Insert a copy to preserve them."); return false; }
      try {
        const after = { ...createHarmonyClip(get().chordTrack, entry.clip.color, get().transport.tempo, get().tempoMarkers, entry.clip.harmonySource.channel, entry.clip.id), groupId: entry.clip.groupId, locked: entry.clip.locked };
        clipChange(trackId, structuredClone(entry.clip), after, "Update chord-track MIDI at project chord positions"); return true;
      } catch (e) { error(String(e)); return false; }
    },
    saveArticulationMap: (value: ArticulationMap) => {
      if (blocked()) return;
      try {
        const map = parseArticulationMap(value), before = structuredClone(get().articulationMaps);
        if (before.length >= 64 && !before.some(item => item.id === map.id)) throw new Error("A project can hold up to 64 articulation maps.");
        const after = [...before.filter(item => item.id !== map.id), map];
        const apply = (maps: ArticulationMap[]) => set({ articulationMaps: structuredClone(maps), isModified: true, compositionError: "" });
        commandManager.execute({ type: "ARTICULATION_MAP_SAVE", description: `Save articulation map: ${map.name}`, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
      } catch (e) { error(String(e)); }
    },
    deleteArticulationMap: (id: string) => {
      if (blocked() || !get().articulationMaps.some(map => map.id === id)) return;
      const before = structuredClone(get().articulationMaps), after = before.filter(map => map.id !== id);
      const assignments = new Map(get().tracks.filter(track => track.articulationMapId === id).map(track => [track.id, track.articulationMapId]));
      const apply = (maps: ArticulationMap[], restore: boolean) => set(state => ({ articulationMaps: structuredClone(maps), tracks: state.tracks.map(track => assignments.has(track.id) ? { ...track, articulationMapId: restore ? assignments.get(track.id) : undefined } : track), isModified: true, compositionError: "" }));
      commandManager.execute({ type: "ARTICULATION_MAP_DELETE", description: "Delete articulation map and assignments", timestamp: Date.now(), execute: () => apply(after, false), undo: () => apply(before, true) }); history();
    },
    assignArticulationMap: (trackId: string, mapId: string | null) => {
      const entry = find(trackId); if (!entry || mapId && !get().articulationMaps.some(map => map.id === mapId)) return;
      const before = entry.track.articulationMapId, after = mapId ?? undefined;
      if (before === after) return;
      const apply = (value: string | undefined) => set(state => ({ tracks: state.tracks.map(track => track.id === trackId ? { ...track, articulationMapId: value } : track), isModified: true, compositionError: "" }));
      commandManager.execute({ type: "ARTICULATION_MAP_ASSIGN", description: "Assign track articulation map", timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) }); history();
    },
    applyMIDIArticulation: (trackId: string, clipId: string, noteId: string, entryId: string) => {
      const entry = find(trackId, clipId); if (!entry?.clip || entry.clip.locked) return false;
      try {
        const problem = fullMIDISourceProblem(entry.clip); if (problem) throw new Error(problem);
        if (entry.track.midiEffects?.some(effect => effect.enabled && effect.type !== "velocity")) throw new Error("Bypass pitch/timing/arpeggiator MIDI effects before baking articulation switches.");
        const articulation = get().articulationMaps.find(map => map.id === entry.track.articulationMapId)?.entries.find(item => item.id === entryId);
        if (!articulation) throw new Error("Assign a map and select an articulation first.");
        uniqueExpressionNote(entry.clip, noteId);
        const after = applyArticulationToNote(entry.clip, noteId, articulation);
        clipChange(trackId, structuredClone(entry.clip), after, `Bake articulation: ${articulation.name}`); return true;
      } catch (e) { error(String(e)); return false; }
    },
    applyMIDINoteExpression: expression,
    setNoteExpression: (clipId: string, noteId: string, expr: { pitchBend?: number; pressure?: number; slide?: number }) => {
      const entry = find(get().pianoRollTrackId ?? "", clipId); if (!entry?.clip) return;
      try {
        const pair = uniqueExpressionNote(entry.clip, noteId), range = entry.track.midiPitchBendRangeUp ?? 2;
        for (const [key, value] of Object.entries(expr)) if (typeof value !== "number" || !Number.isFinite(value) || value < (key === "pitchBend" ? -1 : 0) || value > 1) throw new Error("Invalid note expression value.");
        const constant = (value: number) => [{ position: 0, value }, { position: 1, value }];
        expression(entry.track.id, clipId, noteId, { channel: pair.channel ?? 1, bendRange: range, sendBendRange: false,
          pitch: constant((expr.pitchBend ?? pair.pitchBend ?? 0) * range), pressure: constant(expr.pressure ?? pair.pressure ?? 0), slide: constant(expr.slide ?? pair.slide ?? .5) });
      } catch (e) { error(String(e)); }
    },
  };
};

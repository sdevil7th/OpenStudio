import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, createFreshProjectDocumentState, useDAWStore, type MIDIEvent } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { compileDrumPattern, createDrumMIDIClip, createStepSequencer, drumClipIsCurrent, parseDrumPattern, resizeDrumPattern } from "../utils/drumPatterns";
import { parseValidatedProject } from "../utils/projectValidation";
import { getVisibleMIDIEventsForClip } from "../utils/midiClipSerialization";
import { exportMIDISelection } from "../utils/midiSelectionExport";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const flush = async () => { for (let i = 0; i < 40; ++i) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const pattern = () => { const value = createStepSequencer(); value.steps[0][0] = true; value.steps[1][4] = true; return value; };
beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [createDefaultTrack("drums", "Drums", "#fff", "instrument")],
    selectedTrackId: "drums", stepSequencer: pattern(), drumPatterns: [], transport: { ...initial.transport, tempo: 120, currentTime: 2, isRecording: false },
    syncMIDITrackToBackend: vi.fn(async () => undefined) });
});
afterEach(() => { vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("drum pattern compilation and migration", () => {
  it("preserves legacy generic pitches and silences legacy zero velocities", () => {
    const legacy = { steps: Array.from({ length: 16 }, () => Array<boolean>(16).fill(false)), velocities: Array.from({ length: 16 }, () => Array<number>(16).fill(100)), pitchCount: 16, stepCount: 16, stepSize: "1/16" };
    legacy.steps[0][0] = true; legacy.steps[15][3] = true; legacy.velocities[15][3] = 0;
    const migrated = parseDrumPattern(legacy);
    expect(migrated.notes[0]).toBe(67); expect(migrated.notes[15]).toBe(52);
    expect(migrated.steps[15][3]).toBe(false); expect(migrated.velocities[15][3]).toBe(1);
    expect(parseDrumPattern({ ...legacy, steps: legacy.steps.map(row => row.map(() => false)) }).notes[0]).toBe(36);
  });
  it("rejects malformed grids, matrices, duplicate mappings and expression ranges", () => {
    const good = pattern();
    for (const patch of [{ stepSize: "__proto__" }, { stepCount: 65 }, { pitchCount: 0 }, { steps: [] }, { notes: good.notes.map(() => 36) }, { swing: NaN }, { channel: 17 }, { seed: 0 }, { probabilities: good.probabilities.map(row => row.map(() => 101)) }])
      expect(() => parseDrumPattern({ ...good, ...patch })).toThrow();
  });
  it("resizes all expression matrices while preserving hits and clamping selection", () => {
    const value = pattern(); value.selectedStep = 15; value.probabilities[0][2] = 40;
    const short = resizeDrumPattern(value, 4), long = resizeDrumPattern(short, 64);
    expect(short.selectedStep).toBe(3); expect(short.steps[0][0]).toBe(true); expect(long.steps[0][4]).toBe(false);
    expect(long.probabilities[0][2]).toBe(40); expect(long.gates[0][63]).toBe(85);
  });
  it("emits channel/velocity/note-off pairs with swing and per-step gate", () => {
    const value = pattern(); value.steps[0][1] = true; value.swing = 100; value.channel = 9; value.velocities[0][1] = 74; value.gates[0][1] = 50;
    const compiled = compileDrumPattern(value, 0, 120, []);
    const on = compiled.events.find(event => event.note === 36 && event.timestamp > 0 && event.type === "noteOn")!;
    expect(on).toMatchObject({ timestamp: .18625, channel: 9, velocity: 74 });
    const off = compiled.events.find(event => event.note === 36 && event.timestamp > on.timestamp && event.type === "noteOff")!;
    expect(off.timestamp).toBeCloseTo(.218125); expect(compiled.duration).toBe(2);
  });
  it("integrates a tempo marker after insertion and supports triplets", () => {
    const value = pattern(); value.steps[0][8] = true;
    const compiled = compileDrumPattern(value, 1, 120, [{ time: 2, tempo: 60 }]);
    expect(compiled.duration).toBe(3); expect(compiled.events.find(event => event.note === 36 && event.type === "noteOn" && event.timestamp > 0)?.timestamp).toBe(1);
    value.stepSize = "1/8T"; expect(compileDrumPattern(value, 0, 120, [], 3).duration).toBeCloseTo(8);
  });
  it("bakes deterministic chance per variation/repeat, honours mute and 0/100 chance", () => {
    const value = pattern(); value.steps[0].fill(true); value.probabilities[0].fill(50); value.mutedRows[1] = true;
    const first = compileDrumPattern(value, 0, 120, [], 4);
    expect(compileDrumPattern(value, 0, 120, [], 4)).toEqual(first);
    expect(compileDrumPattern({ ...value, seed: 2 }, 0, 120, [], 4)).not.toEqual(first);
    expect(first.events.every(event => event.note === 36 && event.probability === undefined)).toBe(true);
    value.probabilities[0].fill(0); expect(compileDrumPattern(value, 0, 120, [], 4).events).toEqual([]);
    value.probabilities[0].fill(100); expect(compileDrumPattern(value, 0, 120, [], 4).events).toHaveLength(128);
  });
  it("protects later piano-roll/trim/loop edits while allowing moves and names", () => {
    const clip = createDrumMIDIClip(pattern(), "#fff", 2, 120, []);
    expect(drumClipIsCurrent({ ...clip, startTime: 5, name: "Moved" })).toBe(true);
    expect(drumClipIsCurrent({ ...clip, duration: 1 })).toBe(false);
    expect(drumClipIsCurrent({ ...clip, loopOffset: .1 })).toBe(false);
    expect(drumClipIsCurrent({ ...clip, events: clip.events.map(event => ({ ...event, note: 50 })) })).toBe(false);
    expect(getVisibleMIDIEventsForClip(clip).map(({ muted: _muted, ...event }) => event)).toEqual(clip.events);
  });
});

describe("pattern commands, clips and saved library", () => {
  it("undoes every working-pattern edit and keeps selection outside history", () => {
    const original = structuredClone(state().stepSequencer);
    state().selectDrumStep(2, 3); expect(commandManager.canUndo()).toBe(false);
    const edits = [() => state().toggleStep(2, 3), () => state().setStepVelocity(2, 3, 22), () => state().setStepCount(32), () => state().setStepSize("1/8T"),
      () => state().editDrumPattern({ swing: 30, channel: 3 }), () => state().editDrumLane(2, { name: "My hat", note: 70, muted: true }),
      () => state().editDrumStep(2, 3, { probability: 25, gate: 40 }), () => state().clearStepSequencer(), () => state().newDrumPattern()];
    edits.forEach(edit => edit()); edits.forEach(() => state().undo());
    expect(state().stepSequencer).toEqual({ ...original, selectedPitch: 2, selectedStep: 3 });
    edits.forEach(() => state().redo()); expect(state().stepSequencer.steps.every(row => row.every(on => !on))).toBe(true);
  });
  it("ignores out-of-bounds edits and rejects invalid maps without history", () => {
    const before = state().stepSequencer;
    state().toggleStep(-1, 0); state().setStepCount(NaN); state().editDrumLane(1, { note: 36 }); state().setStepSize("bad");
    expect(state().stepSequencer).toBe(before); expect(commandManager.canUndo()).toBe(false); expect(state().drumPatternError).not.toBe("");
  });
  it("saves snapshots, loads and deletes with undo, without linking later clip edits", () => {
    state().saveDrumPattern(); const saved = structuredClone(state().drumPatterns[0]);
    state().editDrumPattern({ name: "Changed" }); expect(state().drumPatterns[0]).toEqual(saved);
    state().loadDrumPattern(saved.id); expect(state().stepSequencer.name).toBe(saved.name); state().undo(); expect(state().stepSequencer.name).toBe("Changed");
    state().deleteDrumPattern(saved.id); expect(state().drumPatterns).toEqual([]); state().undo(); expect(state().drumPatterns).toEqual([saved]);
  });
  it("inserts ordinary MIDI with repeat metadata and syncs native execute/undo/redo", () => {
    const id = state().generateMIDIClipFromSteps("drums", 2, 3)!;
    const clip = state().tracks[0].midiClips![0];
    expect(clip).toMatchObject({ id, startTime: 2, duration: 6, drumPattern: { repeats: 3 } });
    expect(clip.events).toEqual(compileDrumPattern(state().stepSequencer, 2, 120, [], 3).events);
    state().undo(); expect(state().tracks[0].midiClips).toEqual([]); state().redo(); expect(state().tracks[0].midiClips).toEqual([clip]);
    expect(state().syncMIDITrackToBackend).toHaveBeenCalledTimes(3);
  });
  it("updates only unchanged generated clips and restores their complete snapshot on undo", () => {
    const id = state().generateMIDIClipFromSteps()!; const before = structuredClone(state().tracks[0].midiClips![0]);
    state().editDrumPattern({ swing: 60 }); state().toggleStep(0, 1); expect(state().updateDrumPatternClip()).toBe(true);
    state().undo(); expect(state().tracks[0].midiClips![0]).toEqual(before);
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], midiClips: [{ ...before, duration: 1 }] }] });
    state().openDrumPatternClip(id); expect(state().updateDrumPatternClip()).toBe(false);
    expect(state().tracks[0].midiClips![0].duration).toBe(1); expect(state().drumPatternError).toContain("Insert a copy");
  });
  it("exports baked notes with the same velocity/channel/timing and a rebased tempo map", async () => {
    const markers = [{ id: "tempo", time: 3, tempo: 90 }]; useDAWStore.setState({ tempoMarkers: markers });
    state().generateMIDIClipFromSteps("drums", 2, 2);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:/beat.mid");
    const exported = vi.spyOn(nativeBridge, "exportProjectMIDI").mockResolvedValue(true);
    await exportMIDISelection(state());
    const [, tracks, options] = exported.mock.calls[0], clip = state().tracks[0].midiClips![0];
    expect(tracks[0].clips[0].startTime).toBe(0); expect(tracks[0].clips[0].duration).toBe(clip.duration);
    expect(tracks[0].clips[0].events.map((event: MIDIEvent) => ({ type: event.type, timestamp: event.timestamp, note: event.note, velocity: event.velocity, channel: event.channel }))).toEqual(clip.events);
    expect(options).toMatchObject({ tempo: 120, tempoMarkers: [{ time: 1, bpm: 90 }] });
  });
  it("honours global/item/recording/frozen/clip locks", () => {
    for (const patch of [{ globalLocked: true }, { lockSettings: { ...initial.lockSettings, items: true } }, { transport: { ...initial.transport, isRecording: true } }]) {
      useDAWStore.setState(patch); const before = state().stepSequencer; state().toggleStep(0, 1); state().saveDrumPattern();
      expect(state().stepSequencer).toBe(before); expect(state().generateMIDIClipFromSteps()).toBeNull();
      useDAWStore.setState({ globalLocked: false, lockSettings: initial.lockSettings, transport: initial.transport });
    }
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], frozen: true }] }); expect(state().generateMIDIClipFromSteps()).toBeNull();
  });
  it("validates working/library/clip metadata and keeps old projects compatible", () => {
    state().generateMIDIClipFromSteps(); state().saveDrumPattern();
    const data = { tracks: state().tracks, stepSequencer: state().stepSequencer, drumPatterns: state().drumPatterns };
    const parsed = parseValidatedProject(JSON.stringify(data)); expect(parsed.drumPatterns).toEqual(data.drumPatterns);
    expect(parsed.tracks[0].midiClips).toEqual(data.tracks[0].midiClips);
    expect(parseValidatedProject('{"tracks":[]}').stepSequencer).toBeUndefined();
    expect(() => parseValidatedProject(JSON.stringify({ ...data, drumPatterns: [...data.drumPatterns, ...data.drumPatterns] }))).toThrow("Duplicate");
    expect(() => parseValidatedProject(JSON.stringify({ ...data, stepSequencer: { ...data.stepSequencer, channel: 99 } }))).toThrow();
    expect(createFreshProjectDocumentState()).toMatchObject({ drumPatterns: [], drumPatternTarget: null, drumTrackBusy: null, showDrumEditor: false, showStepSequencer: false });
  });
});

describe("native stock drum track creation", () => {
  beforeEach(() => {
    vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id!);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
  });
  it("creates the full stock instrument, not the fallback, and orders undo/redo native effects", async () => {
    const id = await state().createDrumTrack(); expect(id).toBeTruthy();
    expect(state().tracks.find(track => track.id === id)).toMatchObject({ type: "instrument", inputType: "midi", trackFxCount: 1 });
    expect(state().tracks.find(track => track.id === id)?.builtInInstrument).toBeUndefined();
    const insert = [id, "OpenStudio Drums", false, "Factory - Starter Acoustic kit"];
    expect(nativeBridge.addTrackBuiltInFX).toHaveBeenCalledWith(...insert);
    state().undo(); state().redo(); state().undo(); await flush();
    expect(vi.mocked(nativeBridge.addTrackBuiltInFX).mock.calls).toEqual([insert, insert]);
    expect(state().tracks.some(track => track.id === id)).toBe(false);
    expect(nativeBridge.addTrack).toHaveBeenCalledTimes(2); expect(nativeBridge.removeTrack).toHaveBeenCalledTimes(2);
    expect(state().drumTrackBusy).toBeNull();
  });
  it("retires a delayed creation when the project changes and never pushes stale history", async () => {
    const pending = deferred<boolean>(); vi.mocked(nativeBridge.addTrackBuiltInFX).mockReturnValue(pending.promise);
    const creating = state().createDrumTrack(); await flush(); const id = state().drumTrackBusy;
    advanceProjectEpoch(); useDAWStore.setState(createFreshProjectDocumentState()); pending.resolve(true);
    expect(await creating).toBeNull(); expect(nativeBridge.removeTrack).toHaveBeenCalledWith(id);
    expect(state().tracks).toEqual([]); expect(commandManager.canUndo()).toBe(false);
  });
  it("cleans up a native failure and prevents overlapping requests", async () => {
    const pending = deferred<boolean>(); vi.mocked(nativeBridge.addTrackBuiltInFX).mockReturnValue(pending.promise);
    const creating = state().createDrumTrack(); expect(await state().createDrumTrack()).toBeNull(); pending.resolve(false);
    expect(await creating).toBeNull(); expect(state().tracks).toHaveLength(1); expect(state().drumTrackBusy).toBeNull();
    expect(state().drumPatternError).toContain("creation failed"); expect(commandManager.canUndo()).toBe(false);
  });
});

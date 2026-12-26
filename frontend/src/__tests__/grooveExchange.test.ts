import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { createDefaultTrack, useDAWStore, type MIDIClip, type MIDIEvent } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { captureTimingGroove, identityWarp, musicalWarpClock, quantizeWarpMarkers, validTimingGroove, type TimingGroove } from "../utils/audioWarp";
import { captureMIDIGroove, parseGrooveDocument, previewMIDIGroove, serializeGrooveDocument } from "../utils/grooveExchange";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const groove: TimingGroove = { id: "g", name: "Late বাংলা 🎵", gridBeats: .25, offsets: [0, .05, -.02, .01], velocities: [100, 64, null, 120] };
const settings = { timingStrength: 1, velocityStrength: 1, swing: 0 };
const note = (id: string, timestamp: number, length = .05, velocity = 80): MIDIEvent[] => [
  { type: "noteOn", notePairId: id, timestamp, note: 60, channel: 2, velocity, pressure: .3, slide: .2, probability: .8, centOffset: 4 },
  { type: "noteOff", notePairId: id, timestamp: timestamp + length, note: 60, channel: 2, velocity: 33, releaseVelocity: 33 },
];
const clip = (): MIDIClip => ({ id: "m", name: "Pattern", startTime: 0, duration: 2, sourceLength: 2, loopLength: 2, loopEnabled: true, offset: 0, color: "#fff",
  events: [...note("a", .13), ...note("b", .38), ...note("c", .63), { type: "cc", timestamp: .14, controller: 74, value: 50, channel: 2 },
    { type: "pitchBend", timestamp: .16, value: .2, channel: 2 }], ccEvents: [{ time: .17, cc: 1, value: 80 }] });
beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, tracks: [{ ...createDefaultTrack("midi", "MIDI", "#fff", "instrument"), midiClips: [clip()] }],
    timingGrooves: [structuredClone(groove)], selectedClipId: "m", selectedClipIds: ["m"], selectedNoteIds: ["m:pair=a:0.130000:60"],
    globalLocked: false, lockSettings: { ...initial.lockSettings, items: false }, isModified: false,
    transport: { ...initial.transport, tempo: 120, isPlaying: false, isRecording: false }, tempoMarkers: [], grooveExchangeError: "" });
  vi.spyOn(nativeBridge, "setTrackMIDIClips").mockResolvedValue(true);
});
afterEach(async () => { await commandManager.whenIdle(); vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("portable groove documents", () => {
  it("round-trips Unicode, timing and sparse velocity targets without project IDs or paths", () => {
    const text = serializeGrooveDocument(groove), loaded = parseGrooveDocument(text);
    expect(loaded).toEqual({ ...groove, id: expect.any(String) }); expect(loaded.id).not.toBe(groove.id);
    expect(Object.keys(JSON.parse(text))).toEqual(["format", "version", "name", "gridBeats", "offsets", "velocities"]);
    expect(serializeGrooveDocument(parseGrooveDocument(text))).toBe(text);
  });
  it("keeps old project timing-only templates valid and exports them explicitly", () => {
    const legacy = { id: "old", name: "Timing only", gridBeats: .5, offsets: [0, .1] };
    expect(validTimingGroove(legacy)).toBe(true); expect(parseGrooveDocument(serializeGrooveDocument(legacy))).not.toHaveProperty("velocities");
    expect(parseValidatedProject(JSON.stringify({ tracks: [], timingGrooves: [legacy] })).timingGrooves).toEqual([legacy]);
    expect(parseValidatedProject('{"tracks":[]}').timingGrooves).toBeUndefined();
  });
  it.each([
    { version: 2 }, { format: "other" }, { projectPath: "C:/private.osproj" }, { name: "" }, { name: "bad\0name" },
    { gridBeats: 0 }, { gridBeats: "0.25" }, { offsets: [0] }, { offsets: Array(65).fill(0) }, { offsets: [0, 10] },
    { velocities: [0, 80, 80, 80] }, { velocities: [128, 80, 80, 80] }, { velocities: [80] }, { velocities: [80, .5, 80, 80] },
  ])("rejects an invalid or unsupported document %j", patch => {
    expect(() => parseGrooveDocument(JSON.stringify({ ...JSON.parse(serializeGrooveDocument(groove)), ...patch }))).toThrow();
  });
  it("rejects oversized and truncated input before it can change a bank", () => {
    expect(() => parseGrooveDocument(" ".repeat(65537))).toThrow(/64 KiB/);
    expect(() => parseGrooveDocument('{"format":')).toThrow();
    const before = state().timingGrooves;
    expect(() => state().importTimingGrooveDocument('{"version":99}')).toThrow(); expect(state().timingGrooves).toBe(before);
  });
  it("imports as a fresh, uniquely named project entry with one Undo and bounded capacity", () => {
    const id = state().importTimingGrooveDocument(serializeGrooveDocument(groove));
    expect(state().timingGrooves[1]).toMatchObject({ id, name: groove.name + " (2)" });
    state().undo(); expect(state().timingGrooves).toHaveLength(1); state().redo(); expect(state().timingGrooves[1].id).toBe(id);
    useDAWStore.setState({ timingGrooves: Array.from({ length: 64 }, (_, i) => ({ ...groove, id: `g${i}` })) });
    expect(() => state().importTimingGrooveDocument(serializeGrooveDocument(groove))).toThrow(/64/);
    state().saveTimingGroove({ ...groove, id: "g0", name: "Replacement" }); expect(state().timingGrooves.find(item => item.id === "g0")!.name).toBe("Replacement");
  });
});

describe("musical timing/velocity projection", () => {
  it("preserves exact zero-strength events and source ownership", () => {
    const source = clip();
    const result = previewMIDIGroove(source, groove, { timingStrength: 0, velocityStrength: 0, swing: 1 }, musicalWarpClock(120, []));
    expect(result.events).toBe(source.events); expect(result.changed).toBe(0); expect(result.idMap.size).toBe(0);
    const map = identityWarp(2); map.splice(1, 0, { id: "middle", source: .128, target: .128 });
    expect(quantizeWarpMarkers(map, 0, musicalWarpClock(120, []), .25, 0, 1, groove)).toEqual(map);
  });
  it("blends actual timing/velocity at half/full strength and preserves note metadata, lengths and controllers", () => {
    const source = clip(), clock = musicalWarpClock(120, []), half = previewMIDIGroove(source, groove, { ...settings, timingStrength: .5, velocityStrength: .5 }, clock);
    const on = half.events.find(event => event.type === "noteOn" && event.notePairId === "a")!, off = half.events.find(event => event.type === "noteOff" && event.notePairId === "a")!;
    expect(on.timestamp).toBeCloseTo(.14); expect(on.velocity).toBe(72); expect(off.timestamp - on.timestamp).toBeCloseTo(.05, 12);
    expect(on).toMatchObject({ channel: 2, pressure: .3, slide: .2, probability: .8, centOffset: 4 }); expect(off.releaseVelocity).toBe(33);
    expect(half.events.filter(event => !["noteOn", "noteOff"].includes(event.type))).toEqual(source.events.filter(event => !["noteOn", "noteOff"].includes(event.type)));
    const full = previewMIDIGroove(source, groove, settings, clock);
    expect(full.rows[0]).toMatchObject({ before: .13, velocityBefore: 80, velocityAfter: 64 }); expect(full.rows[0].after).toBeCloseTo(.15);
    expect(source.ccEvents).toEqual([{ time: .17, cc: 1, value: 80 }]); expect(source.events[0].timestamp).toBe(.13);
  });
  it("preserves sub-10ms durations and gives edited legacy pairs stable linked identities", () => {
    const source = { ...clip(), events: note("short", .255, .004).map(({ notePairId: _id, ...event }) => event) };
    const result = previewMIDIGroove(source, groove, settings, musicalWarpClock(120, []));
    expect(result.events[0].notePairId).toBeTruthy(); expect(result.events[1].notePairId).toBe(result.events[0].notePairId);
    expect(result.events[1].timestamp - result.events[0].timestamp).toBeCloseTo(.004, 12);
  });
  it("respects combined source offsets, protects crossing notes and clamps starts inside the unchanged window", () => {
    const source = { ...clip(), startTime: 2, sourceStart: .1, loopOffset: .2, offset: .1, duration: 1 };
    const result = previewMIDIGroove(source, groove, settings, musicalWarpClock(120, []));
    expect(result.skipped).toBe(1); expect(result.rows[0].before).toBeCloseTo(2.23); expect(result.rows[0].after).toBeCloseTo(2.24);
    expect(result.events.find(event => event.notePairId === "b" && event.type === "noteOn")!.timestamp).toBe(.38);
    expect(source).toMatchObject({ sourceStart: .1, loopOffset: .2, offset: .1, duration: 1, sourceLength: 2 });
  });
  it("uses quarter-note triplets through tempo changes consistently with audio anchor quantise", () => {
    const clock = musicalWarpClock(120, [{ time: 1, tempo: 60 }]), source = { ...clip(), startTime: 1, events: note("triplet", .35), duration: 2 };
    const template = { ...groove, gridBeats: 1 / 3, offsets: [0, 1 / 30, 0, 0], velocities: undefined };
    const result = previewMIDIGroove(source, template, settings, clock);
    const map = identityWarp(2); map.splice(1, 0, { id: "triplet", source: .35, target: .35 });
    const audio = quantizeWarpMarkers(map, 1, clock, 1 / 3, 1, 0, template);
    expect(result.rows[0].after - 1).toBeCloseTo(audio[1].target, 10);
    expect(result.rows[0].after - 1).toBeCloseTo(1 / 3);
  });
  it("combines template swing safely and leaves dense audio anchors ordered within stretch bounds", () => {
    const map = identityWarp(2); map.splice(1, 0, ...[.1, .11, .12, .13, 1.99].map((time, i) => ({ id: `a${i}`, source: time, target: time })));
    const clock = musicalWarpClock(120, []), result = quantizeWarpMarkers(map, 0, clock, .25, 1, 1, groove);
    for (let i = 1; i < result.length; ++i) expect(result[i].target).toBeGreaterThan(result[i - 1].target);
    expect(result[0]).toEqual(map[0]); expect(result[result.length - 1]).toEqual(map[map.length - 1]);
    expect(previewMIDIGroove(clip(), groove, { ...settings, swing: 1 }, clock).rows[0].after).toBeGreaterThan(.15);
  });
  it("captures timing and chord-averaged velocities without source IDs and supports audio timing captures", () => {
    const source = { ...clip(), events: [...note("one", .15, .05, 60), ...note("two", .15, .05, 100)] };
    const captured = captureMIDIGroove(source, "Capture", .25, 4, musicalWarpClock(120, []));
    expect(captured.offsets[1]).toBeCloseTo(.05); expect(captured.velocities).toEqual([null, 80, null, null]);
    const map = identityWarp(2); map.splice(1, 0, { id: "late", source: .15, target: .15 });
    expect(parseGrooveDocument(serializeGrooveDocument(captureTimingGroove("Audio", map, 0, musicalWarpClock(120, []), .25, 4)))).not.toHaveProperty("velocities");
  });
  it("rejects repeated passes and out-of-scope events while leaving ordinary one-pass loops usable", () => {
    expect(() => previewMIDIGroove({ ...clip(), duration: 4 }, groove, settings, musicalWarpClock(120, []))).toThrow(/single source pass/);
    expect(() => previewMIDIGroove({ ...clip(), events: Array(8193).fill(clip().events[0]) }, groove, settings, musicalWarpClock(120, []))).toThrow(/8,192/);
    expect(previewMIDIGroove(clip(), groove, settings, musicalWarpClock(120, [])).rows).not.toHaveLength(0);
  });
  it("exchanges musical offsets across projects with different tempos", () => {
    const captured = captureMIDIGroove({ ...clip(), events: note("capture", .15) }, "Portable", .25, 4, musicalWarpClock(120, []));
    const imported = parseGrooveDocument(serializeGrooveDocument(captured));
    const target = { ...clip(), events: note("target", .26) };
    expect(previewMIDIGroove(target, imported, settings, musicalWarpClock(60, [])).rows[0].after).toBeCloseTo(.3, 10);
  });
});

describe("groove MIDI transactions", () => {
  it("publishes once, retains source fields/CCs and uses stable one-step native-confirmed Undo/Redo", async () => {
    const original = structuredClone(state().tracks[0].midiClips[0]);
    expect(await state().applyTimingGrooveToMIDI("midi", "m", "g", settings)).toBe(true);
    const after = state().tracks[0].midiClips[0]; expect(after.events.find(event => event.type === "noteOn")!.timestamp).toBeCloseTo(.15);
    expect(after).toMatchObject({ duration: original.duration, sourceLength: 2, offset: 0, ccEvents: original.ccEvents });
    state().undo(); await commandManager.whenIdle(); expect(state().tracks[0].midiClips[0]).toEqual(original);
    state().redo(); await commandManager.whenIdle(); expect(state().tracks[0].midiClips[0]).toEqual(after);
    expect(nativeBridge.setTrackMIDIClips).toHaveBeenCalledTimes(3);
  });
  it("creates no dirty state, history entry or bridge call for exact zero strengths", async () => {
    expect(await state().applyTimingGrooveToMIDI("midi", "m", "g", { timingStrength: 0, velocityStrength: 0, swing: 1 })).toBe(true);
    expect(state().isModified).toBe(false); expect(commandManager.canUndo()).toBe(false); expect(nativeBridge.setTrackMIDIClips).not.toHaveBeenCalled();
  });
  it("rolls back a rejected schedule and keeps a failed Redo available", async () => {
    const original = structuredClone(state().tracks[0].midiClips[0]);
    vi.mocked(nativeBridge.setTrackMIDIClips).mockResolvedValueOnce(false);
    expect(await state().applyTimingGrooveToMIDI("midi", "m", "g", settings)).toBe(false); expect(state().tracks[0].midiClips[0]).toEqual(original);
    expect(commandManager.canUndo()).toBe(false); expect(state().grooveExchangeError).toMatch(/rejected/);
    expect(await state().applyTimingGrooveToMIDI("midi", "m", "g", settings)).toBe(true); state().undo(); await commandManager.whenIdle();
    vi.mocked(nativeBridge.setTrackMIDIClips).mockResolvedValueOnce(false); state().redo(); await commandManager.whenIdle();
    expect(commandManager.canRedo()).toBe(true); expect(state().tracks[0].midiClips[0]).toEqual(original);
  });
  it("rejects locks and transport conflicts and never overwrites a retired project", async () => {
    useDAWStore.setState({ globalLocked: true }); expect(await state().applyTimingGrooveToMIDI("midi", "m", "g", settings)).toBe(false);
    useDAWStore.setState({ globalLocked: false }); let release!: (value: boolean) => void;
    vi.mocked(nativeBridge.setTrackMIDIClips).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const pending = state().applyTimingGrooveToMIDI("midi", "m", "g", settings);
    advanceProjectEpoch(); const replacement = createDefaultTrack("new", "New"); useDAWStore.setState({ tracks: [replacement] }); release(true);
    expect(await pending).toBe(false); expect(state().tracks).toEqual([replacement]); expect(commandManager.canUndo()).toBe(false);
  });
  it("compensates owned events while retaining a later metadata edit", async () => {
    const original = structuredClone(state().tracks[0].midiClips[0].events); let release!: (value: boolean) => void;
    vi.mocked(nativeBridge.setTrackMIDIClips).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const pending = state().applyTimingGrooveToMIDI("midi", "m", "g", settings);
    useDAWStore.setState({ tracks: state().tracks.map(track => ({ ...track, midiClips: track.midiClips.map(clip => ({ ...clip, name: "Later name" })) })) });
    release(false); expect(await pending).toBe(false);
    expect(state().tracks[0].midiClips[0]).toMatchObject({ name: "Later name", events: original });
    expect(nativeBridge.setTrackMIDIClips).toHaveBeenCalledTimes(2);
  });
});

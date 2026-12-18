import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDefaultTrack, createFreshProjectDocumentState, useDAWStore, type MIDIClip, type MIDIEvent } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { chordNotes, createChordTrack, createHarmonyClip, diatonicProgression, harmonyClipIsCurrent, parseChordTrack, type ChordTrack } from "../utils/compositionHarmony";
import { createGuitarArticulationMap, parseArticulationMap, applyArticulationToNote } from "../utils/midiArticulations";
import { bakeNoteExpression, fullMIDISourceProblem, midiSourceNoteKey, readNoteExpression, validateExpressionDraft, type NoteExpressionDraft } from "../utils/midiNoteExpression";
import { parseMIDINotePairs } from "../utils/midiNotes";
import { getVisibleMIDIEventsForClip, serializeMIDIClipsForBackend } from "../utils/midiClipSerialization";
import { parseValidatedProject } from "../utils/projectValidation";
import { exportMIDISelection } from "../utils/midiSelectionExport";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const harmony = (): ChordTrack => { const track = createChordTrack(); track.regions = diatonicProgression(track, 2, 2); return track; };
const noteClip = (): MIDIClip => ({ id: "note", name: "Expression", startTime: 1, duration: 2, sourceLength: 2, offset: 0, loopEnabled: false, color: "#fff", ccEvents: [], events: [
  { type: "noteOn", timestamp: .25, note: 60, velocity: 100, channel: 1, notePairId: "voice" }, { type: "noteOff", timestamp: 1.5, note: 60, velocity: 0, channel: 1, notePairId: "voice" },
] });
const curve = (): NoteExpressionDraft => ({ channel: 2, bendRange: 12, sendBendRange: true,
  pitch: [{ position: 0, value: -3 }, { position: .5, value: 3 }, { position: 1, value: 0 }], pressure: [{ position: 0, value: .2 }, { position: 1, value: .8 }], slide: [{ position: 0, value: .5 }, { position: 1, value: 1 }] });
const ref = (clip: MIDIClip, i = 0) => midiSourceNoteKey(parseMIDINotePairs(clip.events, clip.id)[i]);
beforeEach(() => { commandManager.clear(); useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [{ ...createDefaultTrack("midi", "Synth", "#fff", "instrument"), midiClips: [noteClip()] }],
  selectedTrackId: "midi", selectedTrackIds: ["midi"], selectedClipId: "note", selectedClipIds: ["note"], pianoRollTrackId: "midi", pianoRollClipId: "note", chordTrack: harmony(),
  transport: { ...initial.transport, tempo: 120, isPlaying: false, isRecording: false }, tempoMarkers: [], syncMIDITrackToBackend: vi.fn(async () => undefined) }); });
afterEach(() => { vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("project harmony", () => {
  it("voices diatonic qualities and inversions without clamping out-of-range notes", () => {
    const track = harmony(); expect(chordNotes({ rootNote: 57, quality: "diatonic", inversion: 0 }, track)).toEqual([57, 60, 64]);
    expect(chordNotes({ rootNote: 60, quality: "dominant7", inversion: 2 }, track)).toEqual([67, 70, 72, 76]);
    expect(() => chordNotes({ rootNote: 61, quality: "diatonic", inversion: 0 }, track)).toThrow();
    expect(() => chordNotes({ rootNote: 125, quality: "major", inversion: 0 }, track)).toThrow();
    expect(() => chordNotes({ rootNote: 60, quality: "power", inversion: 2 }, track)).toThrow();
  });
  it("rejects overlapping regions, duplicate IDs and malformed project keys", () => {
    const track = harmony();
    for (const patch of [{ keyRoot: 12 }, { scale: "__proto__" }, { regions: [...track.regions, track.regions[0]] }, { regions: [{ ...track.regions[0], lengthBeats: 0 }] }, { regions: track.regions.map((r, i) => ({ ...r, startBeat: i * .1 })) }]) expect(() => parseChordTrack({ ...track, ...patch })).toThrow();
  });
  it("follows the tempo map in project beats, creates paired portable MIDI and protects edits", () => {
    const track = harmony(), clip = createHarmonyClip(track, "#fff", 120, [{ time: 2, tempo: 60 }], 4);
    expect(clip.startTime).toBe(1); expect(clip.duration).toBe(7);
    const pairs = parseMIDINotePairs(clip.events, clip.id); expect(pairs).toHaveLength(12); expect(pairs.every(pair => pair.channel === 4 && pair.noteOn.notePairId === pair.noteOff.notePairId)).toBe(true);
    expect(pairs[3].startTime).toBe(1); expect(pairs[3].duration).toBeCloseTo(1.9);
    expect(harmonyClipIsCurrent({ ...clip, startTime: 10, name: "Moved" })).toBe(true); expect(harmonyClipIsCurrent({ ...clip, duration: 2 })).toBe(false);
  });
  it("tracks all chord changes and scale-degree revoicing through undo/redo", () => {
    const before = structuredClone(state().chordTrack); state().setCompositionKey(2, "minor");
    expect(state().chordTrack.regions.map(r => r.rootNote)).toEqual([50, 57, 58, 55]); state().undo(); expect(state().chordTrack).toEqual(before); state().redo();
    state().upsertChordRegion({ ...state().chordTrack.regions[0], velocity: 110 }); state().deleteChordRegion(before.regions[1].id); state().addDiatonicProgression();
    state().undo(); state().undo(); state().undo(); expect(state().chordTrack.regions).toHaveLength(4); expect(state().chordTrack.regions[0].velocity).toBe(90);
  });
  it("inserts/updates one clip with native sync, undo and a later-MIDI-edit guard", () => {
    const id = state().insertChordTrackMIDI("midi", 3)!; const before = structuredClone(state().tracks[0].midiClips.find(c => c.id === id)!);
    state().setCompositionKey(2, "major"); expect(state().updateChordTrackMIDI("midi", id)).toBe(true); state().undo(); expect(state().tracks[0].midiClips.find(c => c.id === id)).toEqual(before);
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], midiClips: [{ ...before, muted: true }] }] }); expect(state().updateChordTrackMIDI("midi", id)).toBe(false);
    expect(state().compositionError).toContain("Insert a copy"); expect(state().syncMIDITrackToBackend).toHaveBeenCalledTimes(3);
  });
});
describe("articulation maps and standard MIDI switches", () => {
  it("maps stock guitar 24–32 and validates ranges and duplicate identities", () => {
    const map = createGuitarArticulationMap(); expect(map.entries.map(e => e.number)).toEqual([24,25,26,27,28,29,30,31,32]);
    expect(() => parseArticulationMap({ ...map, entries: [map.entries[0], map.entries[0]] })).toThrow();
    expect(() => parseArticulationMap({ ...map, entries: [{ ...map.entries[0], channel: 0 }] })).toThrow();
    expect(() => parseArticulationMap({ ...map, entries: [{ ...map.entries[0], durationMs: 1 }] })).toThrow();
  });
  it("bakes a paired keyswitch with lead and stable controller-before-note ordering", () => {
    const clip = noteClip(), entry = createGuitarArticulationMap().entries[1];
    const output = applyArticulationToNote(clip, ref(clip), entry), key = output.events.filter(e => e.note === 25);
    expect(key[0]).toMatchObject({ timestamp: .23, type: "noteOn", channel: 1, velocity: 100 }); expect(key[1].timestamp).toBeCloseTo(.24);
    expect(key[0].notePairId).toBe(key[1].notePairId); expect(parseMIDINotePairs(output.events, clip.id)).toHaveLength(2);
    const cc = applyArticulationToNote(clip, ref(clip), { ...entry, type: "cc", number: 32, value: 64, leadMs: 0 });
    expect(cc.events.findIndex(e => e.type === "cc")).toBeLessThan(cc.events.findIndex(e => e.type === "noteOn"));
    expect(applyArticulationToNote(clip, ref(clip), { ...entry, type: "program", number: 9 }).events.find(e => e.type === "programChange")?.value).toBe(9);
  });
  it("rejects pre-source lead, out-of-source releases and same-key conflicts", () => {
    const clip = noteClip(), entry = createGuitarArticulationMap().entries[0];
    expect(() => applyArticulationToNote(clip, ref(clip), { ...entry, leadMs: 500 })).toThrow("precedes");
    expect(() => applyArticulationToNote(clip, ref(clip), { ...entry, number: 60, leadMs: 0 })).toThrow("overlaps");
    const short = { ...clip, duration: .255, sourceLength: .255 }; expect(() => applyArticulationToNote(short, ref(clip), { ...entry, leadMs: 0, durationMs: 200 })).toThrow("exceed");
  });
  it("saves, assigns, deletes and restores maps and bindings without altering baked events", () => {
    const map = createGuitarArticulationMap(); state().saveArticulationMap(map); state().assignArticulationMap("midi", map.id);
    expect(state().applyMIDIArticulation("midi", "note", ref(noteClip()), map.entries[0].id)).toBe(true); const baked = structuredClone(state().tracks[0].midiClips[0]);
    state().deleteArticulationMap(map.id); expect(state().tracks[0].articulationMapId).toBeUndefined(); expect(state().tracks[0].midiClips[0]).toEqual(baked);
    state().undo(); expect(state().tracks[0].articulationMapId).toBe(map.id); state().undo(); expect(state().tracks[0].midiClips[0]).toEqual(noteClip());
  });
});
describe("baked per-note channel expression", () => {
  it("emits RPN setup before expression/onset and neutral resets after release", () => {
    const clip = noteClip(), output = bakeNoteExpression(clip, ref(clip), curve());
    const atStart = output.events.filter(e => e.timestamp === .25);
    expect(atStart.slice(0, 6).map(e => [e.controller, e.value])).toEqual([[101,0],[100,0],[6,12],[38,0],[101,127],[100,127]]);
    expect(atStart.slice(6).map(e => e.type)).toEqual(["pitchBend","channelPressure","cc","noteOn"]);
    expect(atStart[6].value).toBe(6144); expect(atStart[9].channel).toBe(2);
    const atEnd = output.events.filter(e => e.timestamp === 1.5); expect(atEnd.map(e => [e.type,e.value])).toEqual([["noteOff",undefined],["pitchBend",8192],["channelPressure",0],["cc",64]]);
    expect(readNoteExpression(output, ref(output), 2).bendRange).toBe(12);
    expect(serializeMIDIClipsForBackend([output])[0].events.find(e => e.type === "pitchBend")?.value).toBe(6144);
  });
  it("retains release/reset at a source boundary with a 1ms tail and pairs the moved note", () => {
    const clip = { ...noteClip(), duration: 1.5, sourceLength: 1.5 }, output = bakeNoteExpression(clip, ref(clip), curve());
    expect(output.duration).toBe(1.501); expect(output.sourceLength).toBe(1.501);
    const visible = getVisibleMIDIEventsForClip(output); expect(visible.filter(e => e.timestamp === 1.5)).toHaveLength(4);
    expect(parseMIDINotePairs(output.events, output.id)[0]).toMatchObject({ channel: 2, duration: 1.25 });
  });
  it("resets before a following note's existing setup on member reuse", () => {
    const clip = noteClip(); clip.events.push({ type: "pitchBend", timestamp: 1.5, channel: 2, value: 11000 }, { type: "noteOn", timestamp: 1.5, note: 64, velocity: 80, channel: 2 }, { type: "noteOff", timestamp: 1.9, note: 64, velocity: 0, channel: 2 });
    const output = bakeNoteExpression(clip, ref(clip), curve()); expect(output.events.filter(e => e.timestamp === 1.5).map(e => e.value ?? e.type)).toEqual(["noteOff",8192,0,64,11000,"noteOn"]);
  });
  it("isolates same-pitch/time legacy notes by source reference without changing their other voices", () => {
    const clip = noteClip(); delete clip.events[0].notePairId; delete clip.events[1].notePairId;
    clip.events.push({ type: "noteOn", timestamp: .25, note: 60, velocity: 33, channel: 3 }, { type: "noteOff", timestamp: 1, note: 60, velocity: 0, channel: 3 });
    const output = bakeNoteExpression(clip, ref(clip), curve()); expect(output.events.find(e => e.type === "noteOn" && e.channel === 3)?.velocity).toBe(33);
    expect(() => bakeNoteExpression(clip, parseMIDINotePairs(clip.events, clip.id)[0].id, curve())).toThrow("uniquely");
  });
  it("rejects overlaps, other clip ownership, CC74 lane conflicts, trims and invalid curves", () => {
    const clip = noteClip(), other = { ...noteClip(), id: "other", events: noteClip().events.map(e => ({ ...e, channel: 2 })) };
    expect(() => bakeNoteExpression(clip, ref(clip), curve(), [other])).toThrow("Another clip");
    const same = { ...clip, events: [...clip.events, ...other.events] }; expect(() => bakeNoteExpression(same, ref(same), curve())).toThrow("overlapping");
    expect(() => bakeNoteExpression({ ...clip, ccEvents: [{ cc: 74, channel: 2, time: .5, value: 100 }] }, ref(clip), curve())).toThrow("CC74");
    expect(fullMIDISourceProblem({ ...clip, offset: .1 })).toContain("untrimmed");
    for (const patch of [{ channel: 0 }, { bendRange: 0 }, { pitch: [{position:0,value:0},{position:0,value:1}] }, { slide: [{position:0,value:2},{position:1,value:1}] }]) expect(() => validateExpressionDraft({ ...curve(), ...patch })).toThrow();
  });
  it("rejects fractional RPN ranges instead of showing misleading semitone values", () => {
    const clip = bakeNoteExpression(noteClip(), ref(noteClip()), curve());
    clip.events.find(e => e.type === "cc" && e.controller === 38)!.value = 50;
    expect(() => readNoteExpression(clip, ref(clip))).toThrow("fractional");
  });
  it("reads final chronological RPN state, separates NRPN and replaces its own range bundle", () => {
    const clip = bakeNoteExpression(noteClip(), ref(noteClip()), curve());
    const rebaked = bakeNoteExpression(clip, ref(clip), curve());
    expect(rebaked.events.filter(e => e.type === "cc" && e.controller === 6)).toHaveLength(1);
    const extra: MIDIEvent[] = [{type:"cc",timestamp:.1,channel:2,controller:101,value:0},{type:"cc",timestamp:.1,channel:2,controller:100,value:0},
      {type:"cc",timestamp:.1,channel:2,controller:38,value:50},{type:"cc",timestamp:.15,channel:2,controller:99,value:0},{type:"cc",timestamp:.15,channel:2,controller:98,value:1},{type:"cc",timestamp:.15,channel:2,controller:6,value:99}];
    const unsorted = { ...clip, events: [...clip.events,...extra] }; expect(readNoteExpression(unsorted, ref(unsorted), 2).bendRange).toBe(12);
  });
  it("syncs apply/undo/redo, makes the old static setter produce MIDI, and respects locks", () => {
    expect(state().applyMIDINoteExpression("midi", "note", ref(noteClip()), curve())).toBe(true); state().undo(); expect(state().tracks[0].midiClips[0]).toEqual(noteClip()); state().redo(); expect(state().syncMIDITrackToBackend).toHaveBeenCalledTimes(3);
    state().undo(); state().setNoteExpression("note", ref(noteClip()), { pitchBend: .5, pressure: .4, slide: .8 }); expect(state().tracks[0].midiClips[0].events.some(e => e.type === "pitchBend" && e.value === 12288)).toBe(true);
    useDAWStore.setState({ globalLocked: true }); expect(state().applyMIDINoteExpression("midi", "note", ref(noteClip()), curve())).toBe(false);
  });
});
describe("composition persistence and export integration", () => {
  it("validates optional harmony/map state and old-project defaults without a schema bump", () => {
    const map = createGuitarArticulationMap(), clip = createHarmonyClip(harmony(), "#fff", 120, []);
    const data = { chordTrack: harmony(), articulationMaps: [map], tracks: [{ ...createDefaultTrack("track", "Track"), articulationMapId: map.id, midiClips: [clip] }] };
    expect(parseValidatedProject(JSON.stringify(data)).articulationMaps).toEqual([map]); expect(parseValidatedProject('{"tracks":[]}').chordTrack).toBeUndefined();
    expect(() => parseValidatedProject(JSON.stringify({ ...data, articulationMaps: [] }))).toThrow("missing articulation");
    expect(() => parseValidatedProject(JSON.stringify({ ...data, articulationMaps: [map,map] }))).toThrow("Duplicate");
    expect(createFreshProjectDocumentState()).toMatchObject({ chordTrack: createChordTrack(), articulationMaps: [], compositionEditor: null, compositionError: "" });
  });
  it("exports the generated standard events and writes a native scheduler/SMF fixture", async () => {
    const map = createGuitarArticulationMap(); let clip = createHarmonyClip(harmony(), "#fff", 120, []);
    clip = applyArticulationToNote(clip, ref(clip, 3), map.entries[1]);
    clip = applyArticulationToNote(clip, ref(clip, 6), { ...map.entries[0], type: "cc", number: 32, value: 64 });
    clip = applyArticulationToNote(clip, ref(clip, 9), { ...map.entries[0], type: "program", number: 5 });
    const target = parseMIDINotePairs(clip.events, clip.id).find(pair => pair.noteNumber === 48)!;
    clip = bakeNoteExpression(clip, midiSourceNoteKey(target), curve());
    const track = { ...state().tracks[0], midiClips: [clip] }; useDAWStore.setState({ tracks: [track], selectedClipId: clip.id, selectedClipIds: [clip.id] });
    vi.spyOn(nativeBridge,"showSaveDialog").mockResolvedValue("C:/composition.mid"); const exported = vi.spyOn(nativeBridge,"exportProjectMIDI").mockResolvedValue(true); await exportMIDISelection(state());
    const events = serializeMIDIClipsForBackend([clip])[0].events; expect(exported.mock.calls[0][1][0].clips[0].events).toEqual(events);
    const out = resolve(process.cwd(), "../output"); mkdirSync(out, { recursive: true });
    const wire = (event: MIDIEvent) => {
      const channel = (event.channel ?? 1) - 1;
      switch (event.type) {
        case "noteOn": return [0x90 + channel, event.note!, event.velocity!];
        case "noteOff": return [0x80 + channel, event.note!, event.releaseVelocity ?? event.velocity ?? 0];
        case "cc": return [0xb0 + channel, event.controller!, event.value!];
        case "pitchBend": return [0xe0 + channel, event.value! & 127, event.value! >> 7];
        case "channelPressure": return [0xd0 + channel, event.value!];
        case "programChange": return [0xc0 + channel, event.value!];
        case "polyPressure": return [0xa0 + channel, event.note!, event.value!];
      }
    };
    writeFileSync(resolve(out, "composition-midi-fixture.json"), JSON.stringify({ tempo: 120, tracks: [{ name: "Composition fixture", clips: serializeMIDIClipsForBackend([clip]) }],
      expected: events.map(event => ({ time: clip.startTime + event.timestamp, bytes: wire(event) })) }, null, 2));
  });
});

import { afterEach, beforeEach, expect, it } from "vitest";
import { commandManager } from "../store/commands";
import { createDefaultTrack, type MIDIEvent, useDAWStore } from "../store/useDAWStore";
import { parseMIDINotePairs } from "../utils/midiNotes";
import { defaultStrum, type StrumOptions } from "../utils/strum";

const initial = useDAWStore.getState();
const state = useDAWStore.getState;
const clip = () => state().tracks[0].midiClips[0];
const strum = (options: Partial<StrumOptions> = {}) =>
  state().strumSelectedMIDINotes("track", "clip", { ...defaultStrum, ...options });

function note(note: number, start: number, end: number, notePairId?: string): MIDIEvent[] {
  return [
    { type: "noteOn", note, timestamp: start, velocity: 90, notePairId, channel: 2, pressure: .4, chance: .8 },
    { type: "noteOff", note, timestamp: end, velocity: 0, notePairId, channel: 2, releaseVelocity: 73 },
  ];
}

function seed(events: MIDIEvent[], excludedPitch?: number) {
  const track = createDefaultTrack("track", "Strum", "#4361ee", "midi", []);
  track.midiClips = [{
    id: "clip", name: "Chords", startTime: 3, duration: 8, loopLength: 4, sourceLength: 4,
    events: events.sort((a, b) => a.timestamp - b.timestamp),
    ccEvents: [{ cc: 64, value: 127, time: .125 }], color: "#4361ee",
  }];
  useDAWStore.setState({ tracks: [track], isModified: false });
  state().openPianoRoll("track", "clip");
  state().setSelectedNoteIds(parseMIDINotePairs(events, "clip")
    .filter(pair => pair.noteNumber !== excludedPitch).map(pair => pair.id));
}

beforeEach(() => { commandManager.clear(); });
afterEach(() => { commandManager.clear(); useDAWStore.setState(initial); });

it("alternates only on selected chords, preserving exact releases, expression, CC and loops through one Undo", () => {
  seed([
    ...note(67, 0, .48, "lead"), ...note(60, 0, .4), ...note(71, 0, .3),
    ...note(50, .5, .502),
    ...note(64, 1, 1.7), ...note(67, 1, 1.8, "high"),
  ], 71);
  const original = clip();
  const before = state().selectedNoteIds;
  const after = strum({ direction: "alternate", spreadMs: 50, velocityDrop: 23 });
  const result = clip();
  expect(result).toEqual({ ...original, events: original.events.map(event =>
    event.type === "noteOn" && (event.notePairId === "lead" || event.note === 64)
      ? { ...event, timestamp: event.timestamp + .05, velocity: 67 } : event
  ).sort((a, b) => a.timestamp - b.timestamp) });
  expect(after).toHaveLength(5);
  expect(new Set(after)).toEqual(new Set(parseMIDINotePairs(result.events, "clip")
    .filter(pair => pair.noteNumber !== 71).map(pair => pair.id)));
  expect(state().selectedNoteIds).toEqual(after);
  expect(state().midiEditorSessions[0].selectedNoteIds).toEqual(after);
  expect(commandManager.undo()).toBe(true);
  expect(commandManager.canUndo()).toBe(false);
  expect(clip()).toEqual(original);
  expect(state().selectedNoteIds).toEqual(before);
  expect(state().midiEditorSessions[0].selectedNoteIds).toEqual(before);
  expect(commandManager.redo()).toBe(true);
  expect(clip()).toEqual(result);
  expect(state().selectedNoteIds).toEqual(after);
});

it("groups at microsecond precision and accepts exactly ten milliseconds after delay", () => {
  seed([...note(60, .0000004, .0460004), ...note(72, 0, .1)]);
  strum({ direction: "up" });
  expect(clip().events.find(e => e.note === 60)?.timestamp).toBeCloseTo(.0360004, 10);
  expect(clip().events.find(e => e.note === 60 && e.type === "noteOff")?.timestamp).toBe(.0460004);
});

it.each([
  ["distinct starts", [...note(60, 0, .5), ...note(72, .000001, .5)], /start together/],
  ["would lengthen a note", [...note(60, 0, .5), ...note(72, 0, .045)], /10 ms/],
  ["would move beyond release", [...note(60, 0, .5), ...note(72, 0, .003)], /before release/],
  ["would swap two releases", [...note(60, 0, .5), ...note(72, 0, .3), ...note(72, .01, .4)], /crossing/],
  ["would precede key pressure", [...note(60, 0, .5), ...note(72, 0, .3),
    { type: "polyPressure", note: 72, timestamp: .01, value: 74, channel: 2 }], /key pressure/],
] as const)("rejects %s atomically", (_, events, message) => {
  seed([...events]);
  const before = state();
  expect(() => strum()).toThrow(message);
  expect(state()).toBe(before);
  expect(commandManager.canUndo()).toBe(false);
});

it("leaves other keys, channels and global expression in place", () => {
  const expression: MIDIEvent[] = [
    { type: "pitchBend", timestamp: .005, value: 10000, channel: 2 },
    { type: "polyPressure", timestamp: .01, value: 55, note: 72, channel: 1 },
    { type: "polyPressure", timestamp: .02, value: 60, note: 60, channel: 2 },
    { type: "polyPressure", timestamp: .06, value: 70, note: 72, channel: 2 },
  ];
  seed([...note(60, 0, .5), ...note(72, 0, .3), ...expression]);
  strum();
  expect(clip().events.filter(e => e.type !== "noteOn" && e.type !== "noteOff")).toEqual(expression);
});

it("rejects invalid options and an empty selection without changing the project", () => {
  seed([...note(60, 0, .5), ...note(72, 0, .5)]);
  expect(() => strum({ spreadMs: 121 })).toThrow(/120/);
  expect(() => strum({ velocityDrop: NaN })).toThrow(/40/);
  state().setSelectedNoteIds([]);
  expect(strum()).toEqual([]);
  expect(state().isModified).toBe(false);
  expect(commandManager.canUndo()).toBe(false);
});

import { describe, expect, it } from "vitest";
import type { useDAWStore, Track } from "../store/useDAWStore";
import { createTrackMeterSelector, createTrackMIDISelector } from "../utils/trackStateSelectors";

type DAWState = ReturnType<typeof useDAWStore.getState>;

describe("allocation-free unchanged track selections", () => {
  it("preserves idle identity across unrelated ticks and follows audio, MIDI and clip reset", () => {
    const read = createTrackMeterSelector();
    const select = (state: Parameters<typeof read>[0]) => read(state, "a", true);
    const state = { meterLevels: { a: .25 }, midiInputLevels: { a: .5 }, clippingStates: { a: true } };
    const first = select(state);
    for (let i = 0; i < 1000; i++) expect(select({ ...state, meterLevels: { ...state.meterLevels, b: i } })).toBe(first);
    expect(select({ ...state, meterLevels: { a: .75 } }).level).toBe(.75);
    expect(select({ ...state, midiInputLevels: { a: .9 } }).midi).toBe(.9);
    expect(select({ ...state, clippingStates: { a: false } }).clipping).toBe(false);
    expect(select({ meterLevels: {}, midiInputLevels: {}, clippingStates: {} })).toEqual({ level: 0, midi: 0, clipping: false });
  });
  it("returns stable hidden values, refreshes on re-entry and ignores unused activity clipping", () => {
    const state = { meterLevels: { a: .7 }, midiInputLevels: { a: 1 }, clippingStates: { a: true } };
    const read = createTrackMeterSelector();
    const hidden = (state: Parameters<typeof read>[0]) => read(state, "a", false);
    const first = hidden(state);
    expect(first).toEqual({ level: 0, midi: 0, clipping: false });
    expect(hidden({ ...state, meterLevels: { a: 1 } })).toBe(first);
    expect(read(state, "a", true).level).toBe(.7);
    const activity = (state: Parameters<typeof read>[0]) => read(state, "a", true, false), active = activity(state);
    expect(activity({ ...state, clippingStates: { a: false } })).toBe(active);
    expect(read(state, "b", true)).toEqual(first);
  });
  it("keeps exact selected identity when idle visibility or equal-valued track identity changes", () => {
    const read = createTrackMeterSelector();
    const idle = { meterLevels: {}, midiInputLevels: {}, clippingStates: {} };
    const first = read(idle, "a", false);
    for (let i = 0; i < 1000; i++) expect(read(idle, i % 2 ? "a" : "b", i % 3 === 0)).toBe(first);
    const active = { ...idle, meterLevels: { a: .7, b: .7 } };
    const displayed = read(active, "a", true);
    expect(read(active, "b", true)).toBe(displayed);
    expect(read(active, "b", false).level).toBe(0);
    expect(read(active, "b", true).level).toBe(.7);
  });
  it("updates MIDI controls for replacement, Undo, removal and changed actions without retaining unrelated tracks", () => {
    const select = createTrackMIDISelector("a");
    const track = { id: "a", midiOutputDevice: "old" } as Track;
    const action: DAWState["setTrackMIDIOutput"] = async () => {};
    const state = { tracks: [track], setTrackMIDIOutput: action };
    const first = select(state);
    expect(select({ ...state, tracks: [track, { id: "b" } as Track] })).toBe(first);
    const updated = { ...track, midiOutputDevice: "new" };
    expect(select({ ...state, tracks: [updated] }).track).toBe(updated);
    expect(select(state).track).toBe(track);
    const replacement = async () => {};
    expect(select({ ...state, setTrackMIDIOutput: replacement }).setTrackMIDIOutput).toBe(replacement);
    expect(select({ ...state, tracks: [] }).track).toBeUndefined();
  });
});

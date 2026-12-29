import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { compIsCurrent, createTakeComp, duplicateTrackCompData, materializeTakeComp, relinkTrackAudio, swipeTakeComp, trackAudioSources } from "../utils/takeComp";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "../utils/clipCrossfades";
import { parseValidatedProject } from "../utils/projectValidation";

const initial = useDAWStore.getState();
const audio = (id: string, changes: Partial<AudioClip> = {}): AudioClip => ({ id, name: id, filePath: `C:/${id}.wav`,
  startTime: 7, duration: 4, offset: 10, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: "#38bdf8", sampleRate: 48000, ...changes });
const source = () => audio("main", { takes: [audio("alternate", { offset: 20 }), audio("short", { duration: 1 })] });
beforeEach(() => {
  commandManager.clear();
  const track = { ...createDefaultTrack("vocal", "Vocal"), clips: [source(), audio("unrelated", { startTime: 50 })] };
  useDAWStore.setState({ ...initial, tracks: [track], selectedClipId: "main", selectedClipIds: ["main"], takeCompTarget: null,
    globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
    transport: { ...initial.transport, isPlaying: false, isRecording: false }, syncClipsWithBackend: vi.fn(async () => undefined) });
});
afterEach(() => { vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("take comp range and playback contract", () => {
  it("keeps handoffs, gain and fade positions inside the recorded part of a late lane", () => {
    const stack = audio("main", { takes: [audio("late", { takeStartOffset: 2, duration: 1, offset: 9,
      pitchCorrectionSourceOffset: 40, fadeIn: .5, gainEnvelope: [{ time: 0, gain: .5 }, { time: 1, gain: 1 }] })] });
    const comp = swipeTakeComp(createTakeComp(stack), 1, 4, 0);
    const [left, lane, right] = materializeTakeComp(comp);
    expect(lane).toMatchObject({ startTime: 9, offset: 9, duration: 1, pitchCorrectionSourceOffset: 40 });
    expect(left.duration).toBeCloseTo(2.0025);
    expect(right.startTime).toBeCloseTo(9.9975);
    expect(interpolateClipGain(getClipPlaybackGainEnvelope(lane), .25)).toBeCloseTo(.3125, 4);
    const partial = materializeTakeComp({ ...swipeTakeComp(createTakeComp(stack), 1, 2.25, 2.75), crossfadeMs: 0 })[1];
    expect(partial).toMatchObject({ startTime: 9.25, duration: .5, offset: 9.25, pitchCorrectionSourceOffset: 40.25 });
    expect(interpolateClipGain(getClipPlaybackGainEnvelope(partial), 0)).toBeCloseTo(.3125, 4);
  });
  it("aligns imported takes at the item even when they have unrelated project timestamps", () => {
    const comp = createTakeComp(audio("main", { takes: [audio("import", { startTime: 50 })] }));
    expect(comp.sources[1].startTime).toBe(comp.startTime);
    expect(comp.duration).toBe(4);
  });
  it("ignores empty alternate slots retained by timeline splits", () => {
    const comp = createTakeComp(audio("main", { takes: [audio("empty", { duration: 0 }), audio("usable")] }));
    expect(comp.sources.map(source => source.id)).toEqual(["main", "usable"]);
  });
  it.each([0, 1, 2, 3, 4])("retains source fade curve %s within the shared envelope tolerance", shape => {
    const original = audio("faded", { fadeIn: 2, fadeOut: 2, fadeInShape: shape, fadeOutShape: shape });
    const comp = createTakeComp(original); comp.regions = [{ id: "part", source: 0, start: 0.1, end: 3.9 }];
    const clip = materializeTakeComp(comp)[0], envelope = getClipPlaybackGainEnvelope(clip);
    const curve = (t: number) => shape === 1 ? Math.sqrt(t) : shape === 2 ? t * t * (3 - 2 * t) : shape === 3 ? Math.log10(1 + t * 9) : shape === 4 ? (10 ** t - 1) / 9 : t;
    for (const t of [0.1, 0.11, 0.2, 0.75, 1.7, 2.8, 3.8, 3.89])
      expect(Math.abs(interpolateClipGain(envelope, t - 0.1) - curve(Math.min(1, t / 2)) * curve(Math.min(1, (4 - t) / 2)))).toBeLessThan(0.0002);
  });
  it("overwrites only swiped intervals, coalesces matching sources and bounds short takes", () => {
    let comp = createTakeComp(source());
    comp = swipeTakeComp(comp, 1, 1, 3);
    expect(comp.regions.map(r => [r.source, r.start, r.end])).toEqual([[0, 0, 1], [1, 1, 3], [0, 3, 4]]);
    comp = swipeTakeComp(comp, 2, -10, 3);
    expect(comp.regions.map(r => [r.source, r.start, r.end])).toEqual([[2, 0, 1], [1, 1, 3], [0, 3, 4]]);
    comp = swipeTakeComp(comp, 1, 0, 1);
    expect(comp.regions.map(r => [r.source, r.start, r.end])).toEqual([[1, 0, 3], [0, 3, 4]]);
    expect(swipeTakeComp(comp, 1, 0, 3)).toBe(comp);
    expect(swipeTakeComp(comp, 99, 0, 4)).toBe(comp);
  });
  it("materializes stable clips with correct offsets and complementary linear handoffs", () => {
    const comp = swipeTakeComp(createTakeComp(source()), 1, 1, 3), clips = materializeTakeComp(comp);
    expect(clips).toHaveLength(3);
    expect(clips[1].offset).toBeCloseTo(20.9975);
    expect(clips[1].startTime).toBeCloseTo(7.9975);
    for (const time of [0, 0.5, 0.998, 0.999, 1, 1.001, 1.002, 2, 2.998, 3, 3.002, 3.9]) {
      const gain = clips.reduce((sum, clip) => {
        const local = time + comp.startTime - clip.startTime;
        return sum + (local >= 0 && local < clip.duration ? interpolateClipGain(getClipPlaybackGainEnvelope(clip), local) : 0);
      }, 0);
      expect(gain, `time ${time}`).toBeCloseTo(1, 4);
    }
    expect(materializeTakeComp(comp).map(clip => clip.id)).toEqual(clips.map(clip => clip.id));
    expect(clips.every(clip => !clip.takes)).toBe(true);
    expect(comp.original).toEqual(source());
  });
  it("windows source envelopes, source fades and immutable pitch offsets", () => {
    const comp = createTakeComp(audio("main", { fadeIn: 2, pitchCorrectionSourceOffset: 30,
      gainEnvelope: [{ time: 0, gain: 0.5 }, { time: 4, gain: 1.5 }] }));
    comp.regions = [{ id: "window", source: 0, start: 1, end: 2 }];
    const clip = materializeTakeComp(comp)[0];
    expect(clip.offset).toBe(11); expect(clip.pitchCorrectionSourceOffset).toBe(31);
    expect(interpolateClipGain(getClipPlaybackGainEnvelope(clip), 0)).toBeCloseTo(0.75 * 0.5, 4);
    expect(interpolateClipGain(getClipPlaybackGainEnvelope(clip), 0.5)).toBeCloseTo(0.875 * 0.75, 4);
  });
  it("saves comp banks as optional project data and rejects malformed sources/ranges", () => {
    const state = useDAWStore.getState(); state.openTakeCompEditor(); state.swipeTakeComp(1, 1, 3);
    const json = JSON.stringify({ tracks: useDAWStore.getState().tracks });
    const parsed = parseValidatedProject(json);
    const track = parsed.tracks[0] as unknown as typeof state.tracks[0];
    expect(compIsCurrent(track, track.takeComps![0])).toBe(true);
    expect(track.takeComps![0].original.takes?.[1].filePath).toBe("C:/short.wav");
    const bad = JSON.parse(json); bad.tracks[0].takeComps[0].regions[0].source = 999;
    expect(() => parseValidatedProject(JSON.stringify(bad))).toThrow(/comp source/);
    bad.tracks[0].takeComps[0].regions[0].source = 0; bad.tracks[0].takeComps[0].regions[0].end = 999;
    expect(() => parseValidatedProject(JSON.stringify(bad))).toThrow(/comp region range/);
    expect(parseValidatedProject(JSON.stringify({ tracks: [createDefaultTrack("legacy", "Legacy")] })).tracks[0].takeComps).toBeUndefined();
  });
});

describe("take comp editing transactions", () => {
  it("keeps recorded passes on their beats when trimming and extending the active clip's left edge", () => {
    const state = useDAWStore.getState;
    const stack = audio("main", { startTime: 4, offset: 2, takes: [
      audio("partial", { startTime: 6, takeStartOffset: 2, duration: 2, offset: 0 }),
      audio("full", { startTime: 4, takeStartOffset: 0, offset: 6 }),
      audio("imported", { startTime: 50, duration: 1 }),
    ] });
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [stack] }] });
    const clip = () => state().tracks[0].clips[0];
    state().resizeClip("main", 5, 3, 3);
    const trimmed = clip();
    expect(trimmed.takes!.map(t => t.takeStartOffset)).toEqual([1, -1, undefined]);
    expect(createTakeComp(trimmed).sources.map(t => [t.startTime, t.offset, t.duration]))
      .toEqual([[5, 3, 3], [6, 0, 2], [4, 6, 4], [5, 10, 1]]);
    state().undo(); expect(clip()).toEqual(stack);
    state().redo(); expect(clip()).toEqual(trimmed);
    state().resizeClip("main", 4, 4, 2);
    expect(clip()).toEqual(stack);
  });
  it("preserves the stack origin when switching to and from a partial pass", () => {
    const state = useDAWStore.getState;
    const stack = audio("main", { takes: [audio("late", { startTime: 9, takeStartOffset: 2, duration: 2 })] });
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [stack] }] });
    state().setActiveClipTake("main", 0);
    const active = state().tracks[0].clips[0];
    expect(active.startTime).toBe(9);
    expect(active.takes![0].takeStartOffset).toBe(-2);
    expect(createTakeComp(active)).toMatchObject({ startTime: 7, duration: 4, regions: [{ source: 0, start: 2, end: 4 }] });
    state().setActiveClipTake("main", 0);
    expect(state().tracks[0].clips[0]).toMatchObject({ startTime: 7, duration: 4 });
    state().undo(); state().undo(); expect(state().tracks[0].clips[0]).toEqual(stack);
  });
  it.each([8, 10])("intersects both halves of a delayed lane on a split at %s seconds", split => {
    const state = useDAWStore.getState;
    const stack = audio("main", { takes: [audio("late", { startTime: 9, takeStartOffset: 2, duration: 2, offset: 0 })] });
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [stack] }] });
    state().splitClipAtPosition("main", split);
    const [left, right] = state().tracks[0].clips;
    expect(left.takes![0].duration).toBe(Math.max(0, split - 9));
    expect(createTakeComp(right).sources[1]).toMatchObject({ startTime: Math.max(split, 9),
      offset: Math.max(0, split - 9), duration: 11 - Math.max(split, 9) });
    state().undo(); expect(state().tracks[0].clips[0]).toEqual(stack);
  });
  it("crops only pre-zero audio when switching to a late pass, moving to zero, splitting and reopening", async () => {
    const state = useDAWStore.getState;
    const stack = audio("main", { pitchCorrectionSourceOffset: 20, fadeIn: 4,
      gainEnvelope: [{ time: 0, gain: .2 }, { time: 4, gain: 1 }],
      takes: [audio("late", { startTime: 9, takeStartOffset: 2, duration: 2 })] });
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [stack] }] });
    state().setActiveClipTake("main", 0);
    await state().moveClipToTrack("main", "vocal", 0);
    const moved = state().tracks[0].clips[0];
    expect(moved.startTime).toBe(0);
    const comp = createTakeComp(moved);
    expect(comp.sources[1]).toMatchObject({ startTime: 0, duration: 2, offset: 12, pitchCorrectionSourceOffset: 22 });
    expect(interpolateClipGain(getClipPlaybackGainEnvelope(comp.sources[1]), 0)).toBeCloseTo(.3, 4);
    expect(comp.original.takes![0]).toMatchObject({ takeStartOffset: -2, duration: 4, offset: 10 });
    state().setActiveClipTake("main", 0);
    expect(state().tracks[0].clips[0]).toMatchObject({ startTime: 0, duration: 2, offset: 12 });
    state().undo();
    state().splitClipAtPosition("main", 1);
    const project = parseValidatedProject(JSON.stringify({ tracks: state().tracks }));
    const clips = project.tracks[0].clips as AudioClip[];
    expect(clips).toHaveLength(2);
    for (const [i, clip] of clips.entries()) {
      expect(clip.takes![0]).toMatchObject({ startTime: i, takeStartOffset: 0, duration: 1, offset: 12 + i, pitchCorrectionSourceOffset: 22 + i });
      const pass = createTakeComp(clip).sources[1];
      expect(interpolateClipGain(getClipPlaybackGainEnvelope(pass), 0)).toBeCloseTo(i ? .6 : .3, 4);
    }
    state().undo(); expect(state().tracks[0].clips[0]).toEqual(moved);
    state().redo(); expect(state().tracks[0].clips).toEqual(clips);
  });
  it("keeps later and longer cycle takes on the right when splitting a short final pass", () => {
    const state = useDAWStore.getState;
    const stack = audio("main", { startTime: 4, duration: 1, takes: [
      audio("late", { startTime: 6, takeStartOffset: 2, duration: 2 }),
      audio("full", { startTime: 4, takeStartOffset: 0, duration: 4 }),
    ] });
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [stack] }] });
    state().splitClipAtPosition("main", 4.5);
    const project = parseValidatedProject(JSON.stringify({ tracks: state().tracks }));
    const [left, right] = project.tracks[0].clips as AudioClip[];
    expect(left.takes!.map(c => c.duration)).toEqual([0, .5]);
    expect(right.takes![0]).toMatchObject({ startTime: 6, takeStartOffset: 1.5, duration: 2, offset: 10 });
    expect(right.takes![1]).toMatchObject({ startTime: 4.5, takeStartOffset: 0, duration: 3.5, offset: 10.5 });
    const comp = createTakeComp(right);
    expect(comp.duration).toBe(3.5);
    const pieces = materializeTakeComp(swipeTakeComp(comp, 1, 0, 3.5));
    expect(pieces[1]).toMatchObject({ startTime: 6, duration: 2, offset: 10 });
    state().undo(); expect(state().tracks[0].clips[0]).toEqual(stack);
  });
  it("switches whole-track lanes without losing the main lane and records each change", () => {
    const state = useDAWStore.getState(), track = state.tracks[0];
    useDAWStore.setState({ tracks: [{ ...track, takes: [[audio("lane-one")], [audio("lane-two")]] }] });
    state.setActiveTake(track.id, 1);
    expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("lane-one");
    state.setActiveTake(track.id, 2);
    expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("lane-two");
    state.setActiveTake(track.id, 0);
    expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("main");
    expect(useDAWStore.getState().tracks[0].takes.map(lane => lane[0].id)).toEqual(["lane-one", "lane-two"]);
    state.undo(); expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("lane-two");
    state.deleteTake(track.id, 2);
    expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("main");
    state.undo(); expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("lane-two");
  });
  it("keeps opening read-only and gives each swipe stable one-step undo/redo and backend sync", () => {
    const before = JSON.stringify(useDAWStore.getState().tracks);
    useDAWStore.getState().openTakeCompEditor(); expect(commandManager.canUndo()).toBe(false);
    expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(before);
    useDAWStore.getState().swipeTakeComp(1, 1, 3);
    const after = JSON.stringify(useDAWStore.getState().tracks);
    expect(useDAWStore.getState().tracks[0].clips.filter(clip => clip.compSessionId)).toHaveLength(3);
    useDAWStore.getState().undo(); expect(JSON.stringify(useDAWStore.getState().tracks).replace(',"takeComps":[]', "")).toBe(before);
    expect(commandManager.canUndo()).toBe(false);
    useDAWStore.getState().redo(); expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(after);
    expect(useDAWStore.getState().syncClipsWithBackend).toHaveBeenCalledTimes(3);
  });
  it("flattens with retained sources and restores the original stack, with undo", () => {
    const state = useDAWStore.getState(); state.openTakeCompEditor(); state.swipeTakeComp(1, 1, 3);
    const comped = JSON.stringify(useDAWStore.getState().tracks[0]);
    state.flattenTakeComp();
    expect(useDAWStore.getState().tracks[0].clips.every(clip => !clip.compSessionId)).toBe(true);
    expect(useDAWStore.getState().tracks[0].takeComps?.[0].flattened).toBe(true);
    state.restoreTakeCompOriginal();
    expect(useDAWStore.getState().tracks[0].clips.find(clip => clip.id === "main")).toEqual(source());
    expect(useDAWStore.getState().tracks[0].clips.some(clip => clip.id === "unrelated")).toBe(true);
    state.undo(); state.undo(); expect(JSON.stringify(useDAWStore.getState().tracks[0])).toBe(comped);
  });
  it("does not reopen a closed editor when undoing a comp", () => {
    const state = useDAWStore.getState(); state.openTakeCompEditor(); state.swipeTakeComp(1, 1, 3); state.closeTakeCompEditor(); state.undo();
    expect(useDAWStore.getState().takeCompTarget).toBeNull();
    expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(source());
  });
  it("protects external edits and locked/recording sessions", () => {
    const state = useDAWStore.getState(); state.openTakeCompEditor(); state.swipeTakeComp(1, 1, 3);
    const track = useDAWStore.getState().tracks[0], clip = track.clips.find(clip => clip.compSessionId)!;
    const toast = vi.fn(); useDAWStore.setState({ showToast: toast, tracks: [{ ...track, clips: track.clips.map(c => c.id === clip.id ? { ...c, offset: c.offset + 1 } : c) }] });
    const before = JSON.stringify(useDAWStore.getState().tracks);
    state.swipeTakeComp(0, 0, 4); expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(before); expect(toast).toHaveBeenCalled();
    state.flattenTakeComp();
    const flattened = JSON.stringify(useDAWStore.getState().tracks);
    state.swipeTakeComp(0, 0, 4); expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(flattened);
    state.restoreTakeCompOriginal();
    useDAWStore.setState({ globalLocked: true }); const locked = JSON.stringify(useDAWStore.getState().tracks);
    state.swipeTakeComp(1, 0, 4); expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(locked);
    useDAWStore.setState({ globalLocked: false, transport: { ...state.transport, isRecording: true } });
    state.swipeTakeComp(1, 0, 4); expect(JSON.stringify(useDAWStore.getState().tracks)).toBe(locked);
  });
  it("includes hidden take files in media inspection, relinking and independent track copies", () => {
    const state = useDAWStore.getState(); state.openTakeCompEditor(); state.swipeTakeComp(1, 0, 4);
    const track = useDAWStore.getState().tracks[0], comp = track.takeComps![0];
    expect(trackAudioSources(track).map(clip => clip.filePath)).toContain("C:/short.wav");
    const relinked = relinkTrackAudio(track, "C:/alternate.wav", "D:/relinked.wav");
    expect(relinked.takeComps![0].sources[1].filePath).toBe("D:/relinked.wav");
    expect(compIsCurrent(relinked, relinked.takeComps![0])).toBe(true);
    const copied = duplicateTrackCompData(track, { ...track, id: "copy", clips: track.clips.map(clip => ({ ...clip, id: `copy:${clip.id}` })) });
    expect(copied.takeComps![0].id).not.toBe(comp.id);
    expect(copied.takeComps![0].original.id).not.toBe(comp.original.id);
    expect(compIsCurrent(copied, copied.takeComps![0])).toBe(true);
  });
  it("switches legacy clip takes with undo and sync while transport is stopped", () => {
    const state = useDAWStore.getState(); state.setActiveClipTake("main", 0);
    expect(useDAWStore.getState().tracks[0].clips[0].filePath).toBe("C:/alternate.wav");
    expect(useDAWStore.getState().tracks[0].clips[0].takes![0].filePath).toBe("C:/main.wav");
    state.undo(); expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(source());
    expect(useDAWStore.getState().syncClipsWithBackend).toHaveBeenCalledTimes(2);
  });
});

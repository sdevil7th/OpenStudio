import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { audioWarpSource, captureTimingGroove, createWarpedClip, identityWarp, mapWarpTime, musicalWarpClock, quantizeWarpMarkers, validateWarpMap, warpIsCurrent, type AudioWarpResult, type WarpMarker } from "../utils/audioWarp";
import { parseValidatedProject } from "../utils/projectValidation";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "../utils/clipCrossfades";
import { relinkTrackAudio, trackAudioSources } from "../utils/takeComp";

const initial = useDAWStore.getState();
const clip = (): AudioClip => ({ id: "warp", name: "Vocal", filePath: "C:/source.wav", startTime: 2, duration: 4, offset: 10,
  sampleRate: 48000, color: "#38bdf8", volumeDB: -3, fadeIn: 0.5, fadeOut: 0.5, gainEnvelope: [{ time: 0, gain: 0.5 }, { time: 4, gain: 1 }] });
const points = (): WarpMarker[] => [{ id: "begin", source: 0, target: 0 }, { id: "anchor", source: 2, target: 1 }, { id: "end", source: 4, target: 4 }];
const rendered: AudioWarpResult = { success: true, filePath: "C:/generated/warped.wav", duration: 4, sampleRate: 48000 };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  commandManager.clear(); const track = { ...createDefaultTrack("vocal", "Vocal"), clips: [clip()] };
  useDAWStore.setState({ ...initial, tracks: [track], selectedClipId: "warp", selectedClipIds: ["warp"], timingGrooves: [],
    audioWarpTarget: null, audioWarpJob: null, audioWarpError: "", globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
    transport: { ...initial.transport, tempo: 120, isPlaying: false, isRecording: false }, syncClipsWithBackend: vi.fn(async () => undefined) });
  vi.spyOn(nativeBridge, "processAudioWarp").mockResolvedValue(rendered);
  vi.spyOn(nativeBridge, "discardAudioWarp").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "cancelAudioWarp").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "refreshWaveformPeaks").mockResolvedValue(true);
});
afterEach(() => { vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("musical audio warp maps", () => {
  it("maps piecewise timing and rejects crossed, missing and extreme anchors", () => {
    expect(validateWarpMap(points(), 4)).toBeNull();
    expect(mapWarpTime(points(), 1)).toBe(0.5); expect(mapWarpTime(points(), 3)).toBe(2.5);
    const crossed = points(); crossed[1].target = 5; expect(validateWarpMap(crossed, 4)).not.toBeNull();
    const excessive = points(); excessive[1].target = .01; expect(validateWarpMap(excessive, 4)).not.toBeNull();
    expect(validateWarpMap(points().slice(1), 4)).not.toBeNull();
    expect(validateWarpMap([{ ...points()[0], source: NaN }, ...points().slice(1)], 4)).not.toBeNull();
  });
  it("integrates and inverts project tempo changes for musical quantise", () => {
    const clock = musicalWarpClock(120, [{ time: 2, tempo: 60 }, { time: 4, tempo: 180 }]);
    expect(clock.toBeats(5)).toBe(9); expect(clock.toSeconds(9)).toBe(5);
    for (const seconds of [0, 0.123, 2, 3.4, 4, 7.5]) expect(clock.toSeconds(clock.toBeats(seconds))).toBeCloseTo(seconds, 10);
    const map = identityWarp(4); map.splice(1, 0, { id: "onset", source: 1.08, target: 1.08 });
    const quantized = quantizeWarpMarkers(map, 2, clock, .25, .5, 0);
    expect(quantized[1].target).toBeCloseTo(1.04); expect(quantized[0].target).toBe(0); expect(quantized[2].target).toBe(4);
  });
  it("keeps dense markers ordered and within stretch bounds", () => {
    const map = identityWarp(2); map.splice(1, 0, ...[.1, .11, .12, .13, 1.99].map((time, i) => ({ id: `event-${i}`, source: time, target: time })));
    const output = quantizeWarpMarkers(map, 0, musicalWarpClock(120, []), .5, 1, 1);
    expect(validateWarpMap(output, 2)).toBeNull();
    expect(output[output.length - 1].target).toBe(2);
  });
  it("captures and reapplies a reusable project timing groove", () => {
    const clock = musicalWarpClock(120, []), map = identityWarp(4);
    map.splice(1, 0, { id: "late", source: .27, target: .27 });
    const groove = captureTimingGroove("Late offbeat", map, 0, clock, .5, 16);
    expect(groove.offsets[1]).toBeCloseTo(.04);
    const target = identityWarp(4); target.splice(1, 0, { id: "note", source: .25, target: .25 });
    expect(quantizeWarpMarkers(target, 0, clock, .5, 1, 0, groove)[1].target).toBeCloseTo(.27);
  });
  it("maps fades/envelopes onto the same output used by ordinary playback", () => {
    const output = createWarpedClip(clip(), clip(), points(), rendered);
    expect(output.offset).toBe(0); expect(output.filePath).toBe(rendered.filePath); expect(output.fadeIn).toBe(0);
    const env = getClipPlaybackGainEnvelope(output);
    expect(interpolateClipGain(env, .125)).toBeCloseTo(.5 * .53125, 4);
    expect(interpolateClipGain(env, 1)).toBeCloseTo(.75, 4);
    expect(output.warp!.original).toEqual(clip()); expect(warpIsCurrent(output)).toBe(true);
    expect(audioWarpSource(output).filePath).toBe("C:/source.wav");
  });
});

describe("audio warp transactions and cancellation", () => {
  it("preserves the source window, commits one undo step and reuses the map without destructive rerenders", async () => {
    const state = useDAWStore.getState(); state.openAudioWarpEditor(); expect(commandManager.canUndo()).toBe(false);
    expect(await state.applyAudioWarp(points())).toBe(true);
    expect(vi.mocked(nativeBridge.processAudioWarp).mock.calls[0][1]).toMatchObject({ offset: 10, duration: 4, filePath: "C:/source.wav" });
    const after = useDAWStore.getState().tracks[0].clips[0]; expect(after.warp!.original).toEqual(clip());
    expect(await state.applyAudioWarp(points())).toBe(true); expect(nativeBridge.processAudioWarp).toHaveBeenCalledOnce();
    state.undo(); expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(clip()); expect(commandManager.canUndo()).toBe(false);
    state.redo(); expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(after);
    state.restoreAudioWarp(); expect(useDAWStore.getState().tracks[0].clips[0].filePath).toBe("C:/source.wav");
    state.undo(); expect(useDAWStore.getState().tracks[0].clips[0].filePath).toBe(rendered.filePath);
  });
  it.each(["close", "edit", "project", "record"])("discards a late render after %s", async reason => {
    const pending = deferred<AudioWarpResult>(); vi.mocked(nativeBridge.processAudioWarp).mockReturnValueOnce(pending.promise);
    const state = useDAWStore.getState(); state.openAudioWarpEditor(); const operation = state.applyAudioWarp(points());
    if (reason === "close") state.closeAudioWarpEditor();
    if (reason === "edit") useDAWStore.setState({ tracks: [{ ...state.tracks[0], clips: [{ ...clip(), startTime: 10 }] }] });
    if (reason === "project") advanceProjectEpoch();
    if (reason === "record") useDAWStore.setState({ transport: { ...state.transport, isRecording: true } });
    pending.resolve(rendered); expect(await operation).toBe(false);
    expect(nativeBridge.discardAudioWarp).toHaveBeenCalledWith(rendered.filePath); expect(commandManager.canUndo()).toBe(false);
  });
  it("reports processing failure and permits retry", async () => {
    const state = useDAWStore.getState(); state.openAudioWarpEditor();
    vi.mocked(nativeBridge.processAudioWarp).mockResolvedValueOnce({ success: false, error: "Missing source" });
    expect(await state.applyAudioWarp(points())).toBe(false); expect(useDAWStore.getState().audioWarpError).toBe("Missing source");
    expect(await state.applyAudioWarp(points())).toBe(true); expect(useDAWStore.getState().audioWarpError).toBe("");
  });
  it("rejects a render whose duration does not match the requested map", async () => {
    const state = useDAWStore.getState(); state.openAudioWarpEditor();
    vi.mocked(nativeBridge.processAudioWarp).mockResolvedValueOnce({ ...rendered, duration: 1 });
    expect(await state.applyAudioWarp(points())).toBe(false);
    expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(clip());
    expect(nativeBridge.discardAudioWarp).toHaveBeenCalledWith(rendered.filePath);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("retains original files for cleanup, relinks source and rendered paths, and validates old projects", async () => {
    const state = useDAWStore.getState(); state.openAudioWarpEditor(); await state.applyAudioWarp(points());
    let track = useDAWStore.getState().tracks[0]; expect(trackAudioSources(track).map(clip => clip.filePath)).toContain("C:/source.wav");
    track = relinkTrackAudio(track, "C:/source.wav", "D:/original.wav");
    track = relinkTrackAudio(track, rendered.filePath!, "D:/rendered.wav");
    expect(track.clips[0].warp!.original.filePath).toBe("D:/original.wav"); expect(warpIsCurrent(track.clips[0])).toBe(true);
    const json = JSON.stringify({ tracks: [track], timingGrooves: [] });
    expect(parseValidatedProject(json).tracks[0].clips).toEqual(JSON.parse(json).tracks[0].clips);
    const bad = JSON.parse(json); bad.tracks[0].clips[0].warp.markers[1].target = 100;
    expect(() => parseValidatedProject(JSON.stringify(bad))).toThrow(/warp map/);
    expect(parseValidatedProject(JSON.stringify({ tracks: [createDefaultTrack("old", "Old")] })).timingGrooves).toBeUndefined();
  });
  it("guards externally edited warped clips and can explicitly use current audio as a fresh source", async () => {
    const state = useDAWStore.getState(); state.openAudioWarpEditor(); await state.applyAudioWarp(points());
    const track = useDAWStore.getState().tracks[0];
    useDAWStore.setState({ tracks: [{ ...track, clips: [{ ...track.clips[0], offset: .2, duration: 3 }] }] });
    expect(await state.applyAudioWarp(points())).toBe(false);
    vi.mocked(nativeBridge.processAudioWarp).mockResolvedValueOnce({ ...rendered, duration: 3 });
    expect(await state.applyAudioWarp(identityWarp(3), true)).toBe(true);
    expect(useDAWStore.getState().tracks[0].clips[0].warp!.original.offset).toBe(.2);
  });
  it("saves/deletes groove templates with undo and rejects malformed project templates", () => {
    const state = useDAWStore.getState(), map = identityWarp(4); map.splice(1, 0, { id: "late", source: .27, target: .27 });
    const groove = captureTimingGroove("Late", map, 0, musicalWarpClock(120, []), .5, 16);
    state.saveTimingGroove(groove); expect(useDAWStore.getState().timingGrooves).toEqual([groove]);
    state.deleteTimingGroove(groove.id); expect(useDAWStore.getState().timingGrooves).toEqual([]);
    state.undo(); expect(useDAWStore.getState().timingGrooves).toEqual([groove]);
    expect(parseValidatedProject(JSON.stringify({ tracks: [], timingGrooves: [groove] })).timingGrooves).toEqual([groove]);
    expect(() => parseValidatedProject(JSON.stringify({ tracks: [], timingGrooves: [{ ...groove, offsets: [99] }] }))).toThrow(/groove/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge, type PitchNoteData } from "../services/NativeBridge";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { cancelPitchEditorGesture, usePitchEditorStore, isCurrentPitchEditorClipEditable } from "../store/pitchEditorStore";
import { commandManager } from "../store/commands";
import { currentPitchSession, mergeRecalledPitchNotes, parsePitchEditSession, pitchSessionSourceRevision, type PitchEditSession } from "../utils/pitchEditSession";
import { parseValidatedProject } from "../utils/projectValidation";
import { relinkMediaDocument, restoreCollectedMediaDocument } from "../utils/projectMedia";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { validPitchAction } from "../utils/pitchSessionProtocol";

const initial = useDAWStore.getState();
const note: PitchNoteData = { id: "n", startTime: .1, endTime: 1, detectedPitch: 60, correctedPitch: 64,
  driftCorrectionAmount: 0, vibratoDepth: 1, vibratoRate: 0, transitionIn: 0, transitionOut: 0, formantShift: 0, gain: 0, voiced: true, pitchDrift: [0, .1] };
const raw: AudioClip = { id: "clip", name: "Vocal", filePath: "C:/source.wav", offset: 2, duration: 4,
  startTime: 12, volumeDB: -3, fadeIn: .02, fadeOut: .03, color: "#123456" };
const session = (clip = raw): PitchEditSession => ({ version: 1, sourceRevision: pitchSessionSourceRevision(clip), duration: 4,
  notes: [{ ...note }], ranges: [[0, 4]], scaleKey: 2, scaleType: "major", snapMode: "scale", status: "ready" });
const corrected = (): AudioClip => ({ ...raw, filePath: "C:/corrected.wav", offset: 0,
  pitchCorrectionSourceFilePath: raw.filePath, pitchCorrectionSourceOffset: raw.offset, pitchSession: session() });
const current = () => useDAWStore.getState().tracks[0].clips[0];
const flush = async () => { for (let n = 0; n < 12; n++) await Promise.resolve(); };
function install(clip: AudioClip) {
  useDAWStore.setState({ tracks: [{ ...createDefaultTrack("track", "Vocal"), clips: [clip] }] });
  usePitchEditorStore.setState({ trackId: null, clipId: null });
  usePitchEditorStore.getState().open("track", "clip", -1);
}
beforeEach(async () => {
  vi.useFakeTimers(); vi.stubGlobal("window", { location: { hostname: "test.local" } });
  cancelPitchEditorGesture(); usePitchEditorStore.getState().close(); await flush(); commandManager.clear();
  useDAWStore.setState({ ...initial, globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
    isProjectLoading: false, transport: { ...initial.transport, isRecording: false },
    syncClipsWithBackend: vi.fn(async () => undefined), showPitchEditor: true, pitchEditorTrackId: "track", pitchEditorClipId: "clip" });
  vi.spyOn(nativeBridge, "replacePlaybackClipSource").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "applyPitchCorrection").mockResolvedValue({ success: true, outputFile: "" });
  install(corrected());
});
afterEach(async () => {
  cancelPitchEditorGesture(); usePitchEditorStore.getState().close(); await flush(); commandManager.clear();
  useDAWStore.setState(initial); vi.clearAllTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe("pitch project recall and recovery", () => {
  it("recalls accepted notes, scale and source offset without scheduling a render", async () => {
    expect(usePitchEditorStore.getState()).toMatchObject({ notes: [note], originalClipFilePath: raw.filePath,
      originalClipOffset: 2, scaleKey: 2, scaleType: "major", snapMode: "scale", retainedNoteRanges: [[0, 4]] });
    await vi.advanceTimersByTimeAsync(500);
    expect(nativeBridge.applyPitchCorrection).not.toHaveBeenCalled();
  });
  it("saves one committed edit, excludes an unfinished gesture, and recalls after closing", async () => {
    const s = usePitchEditorStore.getState(); s.selectAll(); s.moveSelectedPitch(1);
    expect(current().pitchSession?.notes[0].correctedPitch).toBe(65);
    s.beginInteractivePreview("n"); s.pushUndo("unfinished"); s.updateNote("n", { correctedPitch: 70 });
    expect(current().pitchSession?.notes[0].correctedPitch).toBe(65);
    cancelPitchEditorGesture(); usePitchEditorStore.getState().close(); await flush();
    usePitchEditorStore.getState().open("track", "clip", -1);
    expect(usePitchEditorStore.getState().notes[0].correctedPitch).toBe(65);
    commandManager.undo(); expect(current().pitchSession?.notes[0].correctedPitch).toBe(64);
    commandManager.redo(); expect(current().pitchSession?.notes[0].correctedPitch).toBe(65);
  });
  it("round trips the optional session without bumping project format; old projects still load", () => {
    const tracks = useDAWStore.getState().tracks;
    const loaded = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks }));
    expect((loaded.tracks[0].clips as AudioClip[])[0].pitchSession).toEqual(session());
    const old = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: [{ ...tracks[0], clips: [raw] }] }));
    expect((old.tracks[0].clips as AudioClip[])[0].pitchSession).toBeUndefined();
  });
  it("preserves saved notes on timeline movement but rejects a changed source window", () => {
    expect(currentPitchSession({ ...corrected(), startTime: 30 })?.notes).toEqual([note]);
    expect(currentPitchSession({ ...corrected(), duration: 2 })).toBeUndefined();
    install({ ...corrected(), duration: 2 });
    expect(usePitchEditorStore.getState().sessionProblem).toMatch(/source or trim/);
    expect(isCurrentPitchEditorClipEditable()).toBe(false);
    expect(() => parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: useDAWStore.getState().tracks }))).not.toThrow();
  });
  it.each([{ reversed: true }, { playbackRate: 1.5 }, { pitchSemitones: 4 }])("requires rendered source geometry for transformed clips %j", changes => {
    install({ ...raw, ...changes }); expect(isCurrentPitchEditorClipEditable()).toBe(false);
    expect(usePitchEditorStore.getState().sessionProblem).toMatch(/Render or glue/);
  });
  it("rebases valid source signatures during media relink and portable collection", () => {
    const document = useDAWStore.getState();
    const mappings = [{ originalPath: raw.filePath, newPath: "D:/Media/source.wav" },
      { originalPath: "C:/corrected.wav", newPath: "D:/Media/corrected.wav" }];
    const relinked = relinkMediaDocument(document, mappings);
    expect(currentPitchSession(relinked.tracks[0].clips[0])?.notes).toEqual([note]);
    const collected = restoreCollectedMediaDocument({ ...document, tracks: [{ ...document.tracks[0], clips: [{ ...corrected(),
      filePath: mappings[1].newPath, pitchCorrectionSourceFilePath: mappings[0].newPath }] }] }, mappings);
    expect(currentPitchSession(collected.tracks[0].clips[0])?.notes).toEqual([note]);
    const stale = relinkMediaDocument({ ...document, tracks: [{ ...document.tracks[0], clips: [{ ...corrected(), duration: 2 }] }] }, mappings);
    expect(currentPitchSession(stale.tracks[0].clips[0])).toBeUndefined();
  });
  it("retains edited notes and deleted intervals while fresh analysis adds unknown coverage", () => {
    const merged = mergeRecalledPitchNotes([note], [{ ...note, id: "detector", startTime: .5, endTime: 3, correctedPitch: 60 }], [[0, 2]]);
    expect(merged[0]).toEqual(note);
    expect(merged[1]).toMatchObject({ startTime: 2, endTime: 3, correctedPitch: 60 });
    expect(mergeRecalledPitchNotes([], [note], [[0, 2]])).toEqual([]);
  });
  it("fetches source contour without overwriting recalled edits or saved deletions", async () => {
    let complete!: (value: any) => void;
    vi.spyOn(nativeBridge, "onPitchAnalysisComplete").mockImplementation(handler => { complete = handler; return () => undefined; });
    vi.spyOn(nativeBridge, "analyzePitchContourDirect").mockResolvedValue({ started: true } as any);
    vi.spyOn(nativeBridge, "getLastPitchAnalysisResult").mockResolvedValue({ notes: [{ ...note, correctedPitch: 60 }],
      frames: { times: [.1], midi: [60], confidence: [1], rms: [.1], voiced: [true] }, duration: 4 } as any);
    await usePitchEditorStore.getState().analyze(); await complete({ ready: true, noteCount: 1 });
    expect(usePitchEditorStore.getState().notes).toHaveLength(1);
    expect(usePitchEditorStore.getState().notes[0]).toMatchObject(note);
    expect(usePitchEditorStore.getState().contour?.frames.times).toEqual([.1]);
    expect(nativeBridge.analyzePitchContourDirect).toHaveBeenCalledWith(raw.filePath, 2, 4, "clip");
  });
  it("reports analysis failure and permits an explicit retry", async () => {
    vi.spyOn(nativeBridge, "analyzePitchContourDirect").mockRejectedValueOnce(new Error("missing"))
      .mockResolvedValueOnce({ started: true } as any);
    await usePitchEditorStore.getState().analyze(); expect(usePitchEditorStore.getState().analysisError).toMatch(/retry/);
    await usePitchEditorStore.getState().analyze(); expect(usePitchEditorStore.getState().analysisError).toBe("");
    expect(usePitchEditorStore.getState().isAnalyzing).toBe(true);
  });
  it.each(["pending", "error"] as const)("recalls %s edits without silently rerendering", status => {
    install({ ...corrected(), pitchSession: { ...session(), status, error: "Interrupted render" } });
    expect(usePitchEditorStore.getState().notes).toEqual([note]);
    expect(nativeBridge.applyPitchCorrection).not.toHaveBeenCalled();
  });
  it("rejects corrupt note geometry, duplicate IDs and excessive curves before project retirement", () => {
    for (const notes of [[{ ...note, correctedPitch: NaN }], [note, note], [{ ...note, endTime: 8 }], [{ ...note, pitchDrift: Array(16385).fill(0) }]])
      expect(() => parsePitchEditSession({ ...session(), notes })).toThrow();
    expect(() => parsePitchEditSession({ ...session(), version: 2 })).toThrow();
  });
});

describe("native-confirmed original restoration and A/B", () => {
  it("restores the original trim and preserves geometry with native-confirmed Undo/Redo", async () => {
    await usePitchEditorStore.getState().restoreOriginalAudio();
    expect(current()).toMatchObject({ ...raw }); expect(current().pitchSession).toBeUndefined();
    expect(nativeBridge.replacePlaybackClipSource).toHaveBeenLastCalledWith("track", "clip", "C:/corrected.wav", raw.filePath, raw.filePath, 2, 2, 0);
    commandManager.undo(); await commandManager.whenIdle(); expect(current()).toEqual(corrected());
    commandManager.redo(); await commandManager.whenIdle(); expect(current().filePath).toBe(raw.filePath);
    expect(commandManager.getUndoStack()).toHaveLength(1);
  });
  it("retains the clip and history position when a source file cannot be switched", async () => {
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockResolvedValue(false);
    await usePitchEditorStore.getState().restoreOriginalAudio();
    expect(current()).toEqual(corrected()); expect(commandManager.canUndo()).toBe(false);
    expect(usePitchEditorStore.getState().applyState).toBe("error");
  });
  it("does not consume Undo if the prior corrected render is missing", async () => {
    await usePitchEditorStore.getState().restoreOriginalAudio();
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockResolvedValue(false);
    commandManager.undo(); expect(await commandManager.whenIdle()).toBe(false);
    expect(current().filePath).toBe(raw.filePath); expect(commandManager.canUndo()).toBe(true);
  });
  it("restores original audio even when old note geometry is stale", async () => {
    install({ ...corrected(), duration: 2 });
    await usePitchEditorStore.getState().restoreOriginalAudio();
    expect(current().duration).toBe(2); expect(current().pitchSession).toBeUndefined();
    expect(usePitchEditorStore.getState().sessionProblem).toBe("");
  });
  it("blocks restoration on locked or frozen tracks", async () => {
    useDAWStore.setState({ globalLocked: true }); await usePitchEditorStore.getState().restoreOriginalAudio();
    expect(nativeBridge.replacePlaybackClipSource).not.toHaveBeenCalled();
    useDAWStore.setState(s => ({ globalLocked: false, tracks: s.tracks.map(t => ({ ...t, frozen: true })) }));
    await usePitchEditorStore.getState().restoreOriginalAudio(); expect(nativeBridge.replacePlaybackClipSource).not.toHaveBeenCalled();
  });
  it("does not publish a delayed restore into a replacement project", async () => {
    let resolve!: (v: boolean) => void;
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const operation = usePitchEditorStore.getState().restoreOriginalAudio(); await flush();
    advanceProjectEpoch(); resolve(true); await operation;
    expect(current()).toEqual(corrected()); expect(commandManager.canUndo()).toBe(false);
  });
  it("rolls playback forward to a clip changed during a restore", async () => {
    let resolve!: (v: boolean) => void;
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const operation = usePitchEditorStore.getState().restoreOriginalAudio(); await flush();
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c, filePath: "C:/replacement.wav" })) })) }));
    resolve(true); await operation;
    expect(current().filePath).toBe("C:/replacement.wav"); expect(commandManager.canUndo()).toBe(false);
    expect(nativeBridge.replacePlaybackClipSource).toHaveBeenLastCalledWith("track", "clip", raw.filePath, "C:/replacement.wav", raw.filePath, 2, 0, 2);
  });
  it("A/B switches exact offsets, blocks edits on original and returns without dirtying project history", async () => {
    await usePitchEditorStore.getState().toggleABCompare();
    expect(usePitchEditorStore.getState().abCompareMode).toBe(true); expect(isCurrentPitchEditorClipEditable()).toBe(false);
    expect(current()).toEqual(corrected());
    await usePitchEditorStore.getState().toggleABCompare();
    expect(usePitchEditorStore.getState().abCompareMode).toBe(false);
    expect(nativeBridge.replacePlaybackClipSource).toHaveBeenLastCalledWith("track", "clip", raw.filePath, "C:/corrected.wav", raw.filePath, 2, 0, 2);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("A/B rejection retains its previous visible state", async () => {
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockResolvedValue(false);
    await usePitchEditorStore.getState().toggleABCompare(); expect(usePitchEditorStore.getState().abCompareMode).toBe(false);
    expect(usePitchEditorStore.getState().isRestoring).toBe(false);
  });
  it("refuses A/B when normal playback cannot synchronize", async () => {
    useDAWStore.setState({ syncClipsWithBackend: vi.fn(async () => { throw new Error("sync rejected"); }) });
    await usePitchEditorStore.getState().toggleABCompare();
    expect(nativeBridge.replacePlaybackClipSource).not.toHaveBeenCalled();
    expect(usePitchEditorStore.getState().abCompareMode).toBe(false);
  });
  it("retires an A/B audition when the clip changes", async () => {
    const cancel = vi.spyOn(nativeBridge, "cancelPitchCorrectionRequests").mockResolvedValue(true);
    await usePitchEditorStore.getState().toggleABCompare();
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c, volumeDB: -6 })) })) }));
    await flush(); expect(usePitchEditorStore.getState().abCompareMode).toBe(false);
    expect(cancel).toHaveBeenCalledWith("clip", "C:/corrected.wav");
  });
  it("unblocks controls after a pending audition is retired by a clip change", async () => {
    let resolve!: (v: boolean) => void;
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const operation = usePitchEditorStore.getState().toggleABCompare(); await flush();
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c, volumeDB: -9 })) })) }));
    resolve(true); await operation; await flush();
    expect(usePitchEditorStore.getState().isRestoring).toBe(false); expect(isCurrentPitchEditorClipEditable()).toBe(true);
  });
  it("closing during A/B restores the authoritative corrected file after the switch settles", async () => {
    const cancel = vi.spyOn(nativeBridge, "cancelPitchCorrectionRequests").mockResolvedValue(true);
    let resolve!: (v: boolean) => void;
    vi.mocked(nativeBridge.replacePlaybackClipSource).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const operation = usePitchEditorStore.getState().toggleABCompare();
    await flush(); usePitchEditorStore.getState().close(); resolve(true); await operation; await flush();
    expect(cancel).toHaveBeenCalledWith("clip", "C:/corrected.wav");
    expect(usePitchEditorStore.getState().abCompareMode).toBe(false);
  });
  it("permits a source-free restore command in detached views but refuses path injection", () => {
    expect(validPitchAction("restoreOriginalAudio", [])).toBe(true);
    expect(validPitchAction("restoreOriginalAudio", ["C:/evil.wav"])).toBe(false);
  });
});

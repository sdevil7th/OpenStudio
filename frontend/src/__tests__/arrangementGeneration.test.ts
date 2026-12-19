import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { insertArrangementGeneration } from "../services/arrangementGeneration";
import { startAITrackJob, cancelAITrackJob } from "../services/aiTrackJobs";
import { startAIClipJob, cancelAIClipJob, clipJobOwner } from "../services/aiClipJobs";
import { aiRecoveryProblem, resumeRecoveredAIImport } from "../services/workRecovery";
import { captureGenerationArrangement, applyGenerationArrangement, readGenerationArrangement, arrangementGenerationProblem, generatedArrangementPlacement, ARRANGEMENT_REQUEST_KEY } from "../utils/arrangementGeneration";
import { mergeWorkflowParams, ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID } from "../data/aiWorkflows";
import { sourceClipIdentity } from "../utils/sourceClipIdentity";
import { parseAIHistory } from "../utils/aiHistory";
import { parseValidatedProject } from "../utils/projectValidation";

const initial = useDAWStore.getState(), state = useDAWStore.getState;
const source: AudioClip = { id: "source", filePath: "source.wav", name: "Guitar", startTime: 10, offset: 3, duration: 8, color: "#fff", volumeDB: -2, fadeIn: .2, fadeOut: .2 };
const undo = async () => { commandManager.undo(); await commandManager.whenIdle(); };
const redo = async () => { commandManager.redo(); await commandManager.whenIdle(); };
const fakeInfo = (duration: number) => ({ filePath: "generated.wav", duration, sampleRate: 48000, numChannels: 2, format: "wav" });
const scoped = () => captureGenerationArrangement(state(), { arrangementTarget: "selection", useArrangementContext: true });
beforeEach(() => {
  commandManager.clear(); const track = createDefaultTrack("ai", "AI", "#fff", "ai");
  useDAWStore.setState({ ...initial, tracks: [track], timeSelection: { start: 10, end: 18 },
    transport: { ...initial.transport, currentTime: 4, tempo: 120 },
    tempoMarkers: [{ id: "change", time: 14, tempo: 60 }], regions: [{ id: "chorus", name: "Chorus", startTime: 10, endTime: 18, color: "#fff" }],
    chordTrack: { keyRoot: 9, scale: "minor", regions: [{ id: "chord", startBeat: 20, lengthBeats: 8, rootNote: 57, quality: "minor", inversion: 0, velocity: 90 }] } });
  vi.spyOn(nativeBridge, "importMediaFile").mockResolvedValue(fakeInfo(20));
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id!);
  vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
});
afterEach(async () => {
  await cancelAITrackJob("ai"); await cancelAIClipJob(clipJobOwner("ai", "source"));
  vi.restoreAllMocks(); vi.useRealTimers(); commandManager.clear(); useDAWStore.setState(initial);
});

describe("arrangement scope and model capabilities", () => {
  it("captures tempo-map beats, overlapping chords and section context", () => {
    const context = scoped(); expect(context).toMatchObject({ start: 10, end: 18, bpm: 120, meter: "4/4", key: "A minor", bounded: true });
    expect(context.guidance).toContain("12.00 quarter-note beats"); expect(context.guidance).toContain("60 BPM at +4.00s");
    expect(context.guidance).toContain("A minor"); expect(context.guidance).toContain("Chorus");
  });
  it("uses the tempo at the target rather than the cursor", () => {
    useDAWStore.setState({ timeSelection: { start: 15, end: 18 } }); expect(scoped().bpm).toBe(60);
  });
  it("normalizes reversed selections and resolves explicit sections", () => {
    useDAWStore.setState({ timeSelection: { start: 18, end: 10 } }); expect(scoped().start).toBe(10);
    expect(captureGenerationArrangement(state(), { arrangementTarget: "region:chorus" })).toMatchObject({ regionId: "chorus", start: 10, end: 18 });
  });
  it("rejects missing, empty or oversized targets rather than silently using the cursor", () => {
    useDAWStore.setState({ timeSelection: null }); expect(scoped).toThrow(/selection/);
    expect(() => captureGenerationArrangement(state(), { arrangementTarget: "region:missing" })).toThrow(/missing/);
    useDAWStore.setState({ timeSelection: { start: 2, end: 2 } }); expect(scoped).toThrow(/0.01/);
    const context = { ...captureGenerationArrangement(state(), {}), bounded: true, start: 0, end: 361 };
    expect(() => applyGenerationArrangement({}, STABLE_AUDIO_3_MODEL_ID, context)).toThrow(/360/);
  });
  it("enforces model duration floors without lengthening arrangement placement", () => {
    const context = scoped(), request = applyGenerationArrangement({}, ACE_STEP_MODEL_ID, context);
    expect(request).toMatchObject({ duration: 10, bpm: 120, keyscale: "A minor", timesignature: "4/4" });
    expect(generatedArrangementPlacement(context, 10)).toEqual({ startTime: 10, offset: 0, duration: 8 });
  });
  it.each([STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID])("sends descriptive context without unsupported structured arguments to %s", model => {
    const request = applyGenerationArrangement({ prompt: "Gentle bass" }, model, scoped());
    expect(request.prompt).toContain("Gentle bass\n\nArrangement:"); expect(request.bpm).toBeUndefined(); expect(request.keyscale).toBeUndefined();
  });
  it("rejects unsupported ACE musical fields and preserves the context opt-out", () => {
    const context = { ...scoped(), key: "D dorian" };
    expect(() => applyGenerationArrangement({}, ACE_STEP_MODEL_ID, context)).toThrow(/major\/minor/);
    expect(applyGenerationArrangement({ prompt: "Unchanged", bpm: 99 }, ACE_STEP_MODEL_ID, { ...context, musical: false })).toMatchObject({ prompt: "Unchanged", bpm: 99 });
  });
  it("persists only safe preferences through workflow changes", () => {
    const params = mergeWorkflowParams("text-to-music", { arrangementTarget: "region:chorus", useArrangementContext: true, [ARRANGEMENT_REQUEST_KEY]: { bogus: 1 } });
    expect(params).toMatchObject({ arrangementTarget: "region:chorus", useArrangementContext: true }); expect(params[ARRANGEMENT_REQUEST_KEY]).toBeUndefined();
  });
  it("keeps target preferences through model/workflow changes, project save data and Undo", async () => {
    state().setAITrackParams("ai", { arrangementTarget: "region:chorus", useArrangementContext: true });
    state().setAITrackModel("ai", STABLE_AUDIO_3_MODEL_ID);
    expect(state().tracks[0].aiWorkflowParams).toMatchObject({ arrangementTarget: "region:chorus", useArrangementContext: true });
    state().setAITrackWorkflow("ai", "text-to-audio");
    const saved = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: state().tracks }));
    expect(saved.tracks[0].aiWorkflowParams).toMatchObject({ arrangementTarget: "region:chorus", useArrangementContext: true });
    await undo(); await undo(); expect(state().tracks[0].aiMusicModelId).toBe(ACE_STEP_MODEL_ID);
    await undo(); expect(state().tracks[0].aiWorkflowParams?.arrangementTarget).toBeUndefined();
  });
  it("does not retarget for selection/cursor changes but detects musical or section edits", () => {
    const context = scoped(); useDAWStore.setState({ timeSelection: { start: 1, end: 2 }, transport: { ...state().transport, currentTime: 77 } });
    expect(arrangementGenerationProblem(state(), context)).toBeNull();
    useDAWStore.setState({ chordTrack: { ...state().chordTrack, keyRoot: 0 } }); expect(arrangementGenerationProblem(state(), context)).toMatch(/chord/);
    const section = captureGenerationArrangement(state(), { arrangementTarget: "region:chorus" }); useDAWStore.setState({ regions: [] });
    expect(arrangementGenerationProblem(state(), section)).toMatch(/removed/);
  });
  it("recognizes the same musical map after JSON parsing reorders fields and regenerates IDs", () => {
    const context = scoped(), chord = state().chordTrack.regions[0];
    useDAWStore.setState({ tempoMarkers: [{ tempo: 60, time: 14, id: "restored" }],
      chordTrack: { regions: [{ velocity: 90, quality: chord.quality, rootNote: 57, inversion: 0, lengthBeats: 8, startBeat: 20, id: "restored" }], scale: "minor", keyRoot: 9 } });
    expect(arrangementGenerationProblem(state(), context)).toBeNull();
  });
  it("validates saved scope and round trips it through bounded AI history", () => {
    const params = applyGenerationArrangement({}, STABLE_AUDIO_3_MODEL_ID, scoped());
    const record = { id: "job", projectId: state().projectPersistentId, createdAt: 1, updatedAt: 1, label: "Chorus", notes: "", favorite: false, status: "completed", modelId: STABLE_AUDIO_3_MODEL_ID, workflowId: "text-to-audio", trackId: "ai", startTime: 10, params };
    expect(readGenerationArrangement(parseAIHistory(JSON.parse(JSON.stringify([record])))[0].params)).toEqual(scoped());
    expect(() => readGenerationArrangement({ [ARRANGEMENT_REQUEST_KEY]: { ...scoped(), outputOffset: -1 } })).toThrow(/invalid/);
  });
});

describe("native-confirmed bounded alternatives", () => {
  it("crops inpaint placement without changing source data and replays one undo command", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [source] }] });
    const context = captureGenerationArrangement(state(), {}, { clip: source, mode: "inpaint-selection", range: { start: 2, end: 5 } });
    await insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context });
    expect(state().tracks[0].clips[0]).toEqual(source);
    expect(state().tracks[1].clips[0]).toMatchObject({ startTime: 12, duration: 3, offset: 2, sourceLength: 20 });
    const id = state().tracks[1].clips[0].id;
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledWith(state().tracks[1].id, "generated.wav", 12, 3, 2, 0, 0, 0, id);
    await undo(); expect(state().tracks).toHaveLength(1); await redo(); expect(state().tracks[1].clips[0].id).toBe(id);
  });
  it("creates an alternate for overlapping track generation", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [source] }] });
    await insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context: scoped() });
    expect(state().tracks).toHaveLength(2); expect(state().tracks[0].clips).toEqual([source]); expect(state().tracks[1].clips[0].duration).toBe(8);
  });
  it("extends a clear source track and retains adjacent material when continuation collides", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [source] }] });
    const context = captureGenerationArrangement(state(), {}, { clip: source, mode: "continue-clip", extensionDuration: 4 });
    await insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context });
    expect(state().tracks).toHaveLength(1); expect(state().tracks[0].clips[1]).toMatchObject({ startTime: 18, duration: 4, offset: 0 });
    await undo(); useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [source, { ...source, id: "next", startTime: 19 }] }] });
    await insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context });
    expect(state().tracks).toHaveLength(2); expect(state().tracks[0].clips).toHaveLength(2);
  });
  it("keeps early output short and rejects files ending before the selected patch", async () => {
    vi.mocked(nativeBridge.importMediaFile).mockResolvedValue(fakeInfo(2));
    await insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context: scoped() });
    expect(state().tracks[0].clips[0].duration).toBe(2);
    const context = captureGenerationArrangement(state(), {}, { clip: source, mode: "inpaint-selection", range: { start: 3, end: 5 } });
    await expect(insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context })).rejects.toThrow(/ends before/);
  });
  it("rejects changed arrangement during preparation and native rejection without a visible clip", async () => {
    const context = scoped(); vi.mocked(nativeBridge.importMediaFile).mockImplementationOnce(async () => {
      useDAWStore.setState({ tempoMarkers: [] }); return fakeInfo(20);
    });
    await expect(insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context })).rejects.toThrow(/changed/);
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false);
    await expect(insertArrangementGeneration({ trackId: "ai", file: "generated.wav", context: scoped() })).rejects.toThrow(/rejected/);
    expect(state().tracks[0].clips).toHaveLength(0); expect(commandManager.canUndo()).toBe(false);
  });
  it.each([{ reversed: true }, { playbackRate: 2 }, { pitchSemitones: 4 }])("requires baked source transforms: %j", transform => {
    expect(() => captureGenerationArrangement(state(), {}, { clip: { ...source, ...transform }, mode: "variation" })).toThrow(/Render or glue/);
  });
  it("applies identical boundaries for completed journal import and rejects stale musical recovery", async () => {
    const context = scoped(), params = applyGenerationArrangement({}, STABLE_AUDIO_3_MODEL_ID, context);
    const entry = { id: "journal/job", kind: "ai" as const, status: "completed", projectId: state().projectPersistentId, trackId: "ai", modelId: STABLE_AUDIO_3_MODEL_ID, workflowId: "text-to-audio", startTime: 10, params, outputFile: "generated.wav" };
    await resumeRecoveredAIImport(entry); expect(state().tracks[0].clips[0]).toMatchObject({ startTime: 10, duration: 8, recoveryJobId: "journal/job" });
    useDAWStore.setState({ tempoMarkers: [] }); expect(aiRecoveryProblem(entry)).toMatch(/tempo/);
  });
});

describe("application jobs capture arrangement context", () => {
  beforeEach(() => {
    vi.useFakeTimers(); vi.spyOn(nativeBridge, "startAIGeneration").mockResolvedValue({ started: true, requestId: "request" });
    vi.spyOn(nativeBridge, "getAIGenerationProgress").mockResolvedValue({ state: "generating", progress: .2, requestId: "request" });
    vi.spyOn(nativeBridge, "cancelAIGeneration").mockResolvedValue(undefined);
  });
  it("freezes the track selection request and preserves context in history after the cursor moves", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], aiMusicModelId: STABLE_AUDIO_3_MODEL_ID, aiWorkflow: "text-to-audio", aiWorkflowParams: { prompt: "Bass", arrangementTarget: "selection", useArrangementContext: true } }] });
    await startAITrackJob("ai"); const record = state().aiGenerationHistory[0];
    expect(record.params.duration).toBe(8); expect(record.startTime).toBe(10);
    useDAWStore.setState({ timeSelection: { start: 30, end: 40 }, transport: { ...state().transport, currentTime: 99 } });
    vi.mocked(nativeBridge.getAIGenerationProgress).mockResolvedValue({ state: "done", progress: 1, requestId: "request", outputFile: "generated.wav" });
    await vi.advanceTimersByTimeAsync(250); expect(state().tracks[0].clips[0]).toMatchObject({ startTime: 10, duration: 8 });
    expect(readGenerationArrangement(record.params)?.end).toBe(18);
  });
  it("cancels an owned request when its musical context changes", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], aiWorkflowParams: { useArrangementContext: true } }] });
    await startAITrackJob("ai"); useDAWStore.setState({ timeSignature: { numerator: 3, denominator: 4 } });
    await vi.advanceTimersByTimeAsync(250); expect(nativeBridge.cancelAIGeneration).toHaveBeenCalledWith("request"); expect(nativeBridge.importMediaFile).not.toHaveBeenCalled();
  });
  it("captures inpaint source bounds and retains originals in history-aware completion", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [source] }] });
    await startAIClipJob({ trackId: "ai", clipId: "source", modelId: STABLE_AUDIO_3_MODEL_ID, workflowId: "inpaint-selection", extensionDuration: 2,
      params: { prompt: "New notes", source: { filePath: source.filePath, clipOffset: 3, clipDuration: 8, inpaintRange: { start: 2, end: 5 } } } });
    expect(state().aiGenerationHistory[0]).toMatchObject({ startTime: 12, sourceIdentity: sourceClipIdentity(source) });
    vi.mocked(nativeBridge.getAIGenerationProgress).mockResolvedValue({ state: "done", progress: 1, requestId: "request", outputFile: "generated.wav" });
    await vi.advanceTimersByTimeAsync(250); expect(state().tracks[1].clips[0]).toMatchObject({ offset: 2, duration: 3 });
    expect(state().tracks[0].clips).toEqual([source]);
  });
});

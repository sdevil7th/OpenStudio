import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACE_MUSIC_FLASH_MODEL_ID as flash, ACE_STEP_MODEL_ID, DEFAULT_AI_MUSIC_MODEL_ID, getAIModelsForWorkflow,
  getAIWorkflowsForSurface, mergeWorkflowParams, normalizeWorkflowParams, resolveAiMusicModelId,
} from "../data/aiWorkflows";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { cancelAITrackJob, startAITrackJob } from "../services/aiTrackJobs";
import { nativeBridge } from "../services/NativeBridge";
import { flashSongProblem, flashSongTextLength } from "../utils/aceFlashSong";
import { applyGenerationArrangement, captureGenerationArrangement } from "../utils/arrangementGeneration";
import { parseValidatedProject } from "../utils/projectValidation";
import { parseAIHistory } from "../utils/aiHistory";

const state = useDAWStore.getState;
const initial = state();
const instrumental = (params: Record<string, unknown> = {}) =>
  mergeWorkflowParams("text-to-music", { prompt: "Piano", ...params }, flash);
const score = "X:1\nM:4/4\nK:D\nD E F G |] % repeat";

describe("Flash song inputs", () => {
  it("keeps XL as the default and never offers Flash for existing audio", () => {
    expect(DEFAULT_AI_MUSIC_MODEL_ID).toBe(ACE_STEP_MODEL_ID);
    expect(resolveAiMusicModelId(flash)).toBe(flash);
    expect(resolveAiMusicModelId("ace-step-v15-turbo")).toBe(ACE_STEP_MODEL_ID);
    expect(getAIWorkflowsForSurface("ai-track", flash).map(w => w.label)).toEqual(["Instrumental", "Lyrics + Style"]);
    expect(getAIWorkflowsForSurface("clip-context", flash)).toEqual([]);
    for (const id of ["variation", "continue-clip", "inpaint-selection"])
      expect(getAIModelsForWorkflow(id).some(model => model.id === flash)).toBe(false);
  });
  it("drops hidden lyrics, provider settings, stale score transposition and unknown data", () => {
    expect(instrumental({ lyrics: "hidden", language: "hi", inferenceSteps: 53, modelVariant: "int8",
      scoreSemitones: 12, untrusted: true, duration: 999, seed: -99, timesignature: "6/8" })).toEqual({
      prompt: "Piano", duration: 600, seed: -1, bpm: 0, keyscale: "auto", timesignature: "auto",
      score: "", scoreSemitones: 0, abc: false,
    });
    expect(normalizeWorkflowParams("lyrics-style", { lyrics: "आओ", language: "hi", abc: true }, flash))
      .toMatchObject({ language: "hi", lyrics: "आओ", abc: true });
  });
  it("checks input before starting and counts Unicode code points after trimming", () => {
    const full = instrumental({ prompt: "  " + "🎶".repeat(4075) + "\n" });
    expect(flashSongTextLength(full)).toBe(4075);
    expect(flashSongProblem("text-to-music", full)).toBe("");
    expect(flashSongProblem("lyrics-style", { ...full, lyrics: "এ" })).toMatch(/4,075/);
    expect(flashSongProblem("lyrics-style", { ...full, lyrics: " \n" })).toMatch(/Add lyrics/);
    expect(flashSongProblem("text-to-music", instrumental({ prompt: "" }))).toMatch(/Describe/);
    expect(flashSongProblem("text-to-music", instrumental({ bpm: 9 }))).toMatch(/tempo/);
    expect(flashSongProblem("text-to-music", instrumental({ seed: 0.1 }))).toMatch(/whole/);
  });
  it("checks the actual end of a score and UTF-8 request size", () => {
    const check = (value: string) => flashSongProblem("text-to-music", instrumental({ score: value }));
    expect(check(score)).toBe("");
    expect(check("K:D\nD E |:")).toBe("");
    expect(check("D E |")).toMatch(/ABC/);
    expect(check("K:D\nD E | G % |")).toMatch(/ABC/);
    expect(check("K:D\n% " + "গ".repeat(21100) + "\nD E F G |")).toMatch(/63 kB/);
  });
  it("handles long selected ranges, scores, fractional lengths and non-quarter meter", () => {
    const context = { ...captureGenerationArrangement(initial, {}), start: 1.5, end: 450.75, bounded: true,
      musical: true, key: "A minor", bpm: 110, meter: "6/8", guidance: "Tempo 110, 6/8" };
    expect(applyGenerationArrangement(instrumental(), flash, context)).toMatchObject({
      duration: 449.25, bpm: 110, timesignature: "auto", keyscale: "A minor", prompt: "Piano\n\nTempo 110, 6/8",
    });
    const draft = instrumental({ score, abc: true, scoreSemitones: -4, bpm: 98 });
    expect(applyGenerationArrangement(draft, flash, context)).toMatchObject({
      bpm: 0, timesignature: "auto", keyscale: "auto", abc: false, score, scoreSemitones: -4,
    });
    expect(draft.bpm).toBe(98);
    expect(() => applyGenerationArrangement(draft, flash, { ...context, end: 605 })).toThrow(/600 seconds/);
  });
});

describe("Flash AI track integration", () => {
  beforeEach(() => {
    commandManager.clear();
    useDAWStore.setState({ ...initial, tracks: [createDefaultTrack("song", "AI", "#aaa", "ai")],
      transport: { ...initial.transport, currentTime: 7.5 } });
    state().setAITrackModel("song", flash);
  });
  afterEach(async () => {
    await cancelAITrackJob("song");
    vi.restoreAllMocks();
    commandManager.clear();
    useDAWStore.setState(initial);
  });
  it("preserves the draft on workflow changes and round trips the saved track with Undo and Redo", async () => {
    state().beginAITrackParamsEdit("song");
    state().setAITrackParams("song", { prompt: "Pia" });
    state().setAITrackParams("song", { prompt: "Piano", duration: 64, score });
    state().commitAITrackParamsEdit("song");
    state().setAITrackWorkflow("song", "lyrics-style");
    const saved = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: state().tracks }));
    expect(saved.tracks[0]).toMatchObject({ aiMusicModelId: flash, aiWorkflow: "lyrics-style",
      aiWorkflowParams: { prompt: "Piano", duration: 64, lyrics: "", score } });
    for (let i = 0; i < 3; i++) { commandManager.undo(); await commandManager.whenIdle(); }
    expect(state().tracks[0].aiMusicModelId).toBe(ACE_STEP_MODEL_ID);
    for (let i = 0; i < 3; i++) { commandManager.redo(); await commandManager.whenIdle(); }
    expect(state().tracks[0].aiWorkflowParams).toEqual(saved.tracks[0].aiWorkflowParams);
  });
  it("submits only the chosen model and saves the resolved seed and insertion point in history", async () => {
    const launch = vi.spyOn(nativeBridge, "startAIGeneration").mockResolvedValue({ started: true, requestId: "flash-request" });
    vi.spyOn(nativeBridge, "getAIGenerationProgress").mockResolvedValue({ state: "generating", progress: .1, requestId: "flash-request" });
    vi.spyOn(nativeBridge, "cancelAIGeneration").mockResolvedValue(undefined);
    vi.spyOn(nativeBridge, "workRecovery").mockImplementation(async action => action === "createAI" ? "test/song" : true);
    await expect(startAITrackJob("song")).rejects.toThrow(/Describe/);
    expect(launch).not.toHaveBeenCalled();
    state().setAITrackParams("song", { prompt: "Soft strings" });
    await startAITrackJob("song");
    const entries = parseAIHistory(state().aiGenerationHistory);
    const entry = entries[entries.length - 1];
    expect(entry).toMatchObject({ modelId: flash, workflowId: "text-to-music", startTime: 7.5, status: "running" });
    expect(entry.params.seed).toBeGreaterThanOrEqual(0);
    expect(entry.label).toBe(`Instrumental · seed ${entry.params.seed}`);
    expect(launch).toHaveBeenCalledWith("song", flash, "text-to-music", expect.objectContaining({
      prompt: "Soft strings", seed: entry.params.seed, _openStudioRecoveryId: "test/song",
    }));
    vi.mocked(nativeBridge.getAIGenerationProgress).mockResolvedValue({ state: "cancelled", progress: 0, requestId: "flash-request" });
    await cancelAITrackJob("song");
    expect(nativeBridge.cancelAIGeneration).toHaveBeenCalledWith("flash-request");
    expect(state().aiGenerationHistory.slice(-1)[0]?.status).toBe("cancelled");
  });
  it.each(["done", "error"] as const)("honours a %s response during a Flash stop", async terminal => {
    vi.spyOn(nativeBridge, "startAIGeneration").mockResolvedValue({ started: true, requestId: "flash-request" });
    const progress = vi.spyOn(nativeBridge, "getAIGenerationProgress")
      .mockResolvedValue({ state: "generating", progress: .1, requestId: "flash-request" });
    vi.spyOn(nativeBridge, "cancelAIGeneration").mockResolvedValue(undefined);
    vi.spyOn(nativeBridge, "workRecovery").mockImplementation(async action => action === "createAI" ? "test/song" : true);
    state().setAITrackParams("song", { prompt: "Soft strings" });
    await startAITrackJob("song");
    progress.mockResolvedValue({ state: terminal, progress: 1, requestId: "flash-request",
      ...(terminal === "done" ? { outputFile: "late.wav" } : { error: "Could not confirm stop" }) });
    await cancelAITrackJob("song");
    expect(state().tracks[0].clips).toHaveLength(0);
    expect(state().aiGenerationHistory.slice(-1)[0]).toMatchObject(terminal === "done"
      ? { status: "completed", artifact: { filePath: "late.wav" } }
      : { status: "failed", error: expect.stringContaining("confirm stop") });
  });
});

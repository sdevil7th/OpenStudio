import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiFailureGuidance, aiSetupFailureGuidance, aiModelReadiness, audioRuntimeSetup, normalizeAIPreflight } from "../utils/aiReadiness";
import { createAIStatusRefresher } from "../utils/aiStatusRefresh";
import { nativeBridge, type AiToolsStatus } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID } from "../data/aiWorkflows";

const initial = useDAWStore.getState(), state = useDAWStore.getState;
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const status = (): AiToolsStatus => ({ ...initial.aiToolsStatus, state: "ready", available: true, installInProgress: false,
  hardware: { gpuBackend: "cuda" }, musicModels: {
    [ACE_STEP_MODEL_ID]: { id: ACE_STEP_MODEL_ID, ready: true, installed: true, modelReady: true, runtimeReady: true },
    [STABLE_AUDIO_3_MODEL_ID]: { id: STABLE_AUDIO_3_MODEL_ID, ready: true, installed: true, modelReady: true, runtimeReady: true, variants: { int8: { installed: true, ready: true, runtimeReady: true } } },
  } });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); useDAWStore.setState(initial); });

it("keeps installer retries in setup, separate from generation history", () => {
  const guidance = aiSetupFailureGuidance("Verifying the AI tools runtime failed: No module named 'audio_separator'");
  expect(guidance).toContain("install log");
  expect(guidance).not.toMatch(/history|generation checkpoint/);
  expect(aiSetupFailureGuidance("timed out")).toContain("internet connection");
  expect(aiSetupFailureGuidance("out of disk space")).toContain("installation drive");
  expect(aiSetupFailureGuidance("failed", "diffusers_runtime_integrity")).toContain("verification");
});

describe("model and version readiness", () => {
  it("does not borrow ACE or stem readiness for an uninstalled model", () => {
    const data = status(); data.musicGenerationReady = true; data.musicGenerationLayoutValid = true;
    expect(aiModelReadiness(data, MINIMAX_MUSIC_3_MODEL_ID).ready).toBe(false);
    expect(aiModelReadiness(data, ACE_STEP_MODEL_ID).ready).toBe(true);
  });
  it("retains legacy ACE fallback while honoring explicit model rejection", () => {
    const data: AiToolsStatus = { ...status(), musicModels: undefined, features: undefined, musicGenerationReady: true, musicGenerationLayoutValid: true };
    expect(aiModelReadiness(data, ACE_STEP_MODEL_ID).ready).toBe(true);
    data.musicModels = { [ACE_STEP_MODEL_ID]: { id: ACE_STEP_MODEL_ID, ready: false, installed: false } };
    expect(aiModelReadiness(data, ACE_STEP_MODEL_ID).ready).toBe(false);
  });
  it.each(["runtimeReady", "modelReady"] as const)("rejects contradictory ready with %s=false and explains the component", key => {
    const data = status(); data.musicModels![STABLE_AUDIO_3_MODEL_ID]![key] = false;
    const result = aiModelReadiness(data, STABLE_AUDIO_3_MODEL_ID);
    expect(result.ready).toBe(false); expect(result.message).toMatch(/missing|incomplete/);
  });
  it("requires both INT8 files and its runtime on CUDA without requiring Original", () => {
    const data = status(), model = data.musicModels![STABLE_AUDIO_3_MODEL_ID]!;
    model.ready = false; model.modelReady = false; model.runtimeReady = false;
    expect(aiModelReadiness(data, STABLE_AUDIO_3_MODEL_ID, "int8").ready).toBe(true);
    model.variants!.int8!.runtimeReady = false; expect(aiModelReadiness(data, STABLE_AUDIO_3_MODEL_ID, "int8").ready).toBe(false);
  });
  it("explains unsupported INT8 and setup-in-progress without losing installed readiness", () => {
    const data = status(); data.hardware = { gpuBackend: "rocm" };
    expect(aiModelReadiness(data, STABLE_AUDIO_3_MODEL_ID, "int8")).toMatchObject({ ready: false, message: expect.stringContaining("Choose Original") });
    data.installInProgress = true;
    expect(aiModelReadiness(data, STABLE_AUDIO_3_MODEL_ID)).toMatchObject({ ready: false, installed: true, message: expect.stringContaining("Setup is running") });
  });
  it.each([
    ["CUDA out of memory", "shorter request"], ["403 gated access", "read token"], ["runtime_missing", "missing runtime"],
    ["source changed", "current source"], ["generated_audio_import_failed", "retained"], ["cancelled", "cached"], ["unknown worker exit", "install log"],
  ])("offers an actionable recovery for %s", (error, guidance) => expect(aiFailureGuidance(error)).toContain(guidance));
});

describe("managed audio runtime recovery", () => {
  const setup = (id: typeof STABLE_AUDIO_3_MODEL_ID | typeof MINIMAX_MUSIC_3_MODEL_ID) => {
    const data = status();
    const model = { ...data.musicModels![STABLE_AUDIO_3_MODEL_ID]!, id };
    data.musicModels![id] = model;
    return { data, model };
  };

  it.each(["incompatible", "incomplete", "error", "missing"] as const)("repairs %s only when all model files are present", runtimeState => {
    const { data, model } = setup(STABLE_AUDIO_3_MODEL_ID);
    model.runtimeState = runtimeState;
    model.runtimeMessage = "Old interpreter detected";
    expect(aiModelReadiness(data, model.id)).toMatchObject({ ready: false, installed: false, message: "Old interpreter detected" });
    expect(audioRuntimeSetup(data, model.id)).toMatchObject({ repair: true, blocked: false });
    model.modelReady = false;
    expect(audioRuntimeSetup(data, model.id)).toMatchObject({ repair: false, retry: runtimeState !== "missing" });
    expect(audioRuntimeSetup(data, model.id, "int8")).toBeUndefined();
    expect(aiModelReadiness(data, model.id, "int8").ready).toBe(true);
    expect(audioRuntimeSetup(data, ACE_STEP_MODEL_ID)).toBeUndefined();
    delete model.runtimeState;
    expect(audioRuntimeSetup(data, model.id)).toBeUndefined();
  });

  it.each(["checking", "unsupported"] as const)("blocks repair and model requests while %s despite stale readiness flags", async runtimeState => {
    const { data, model } = setup(MINIMAX_MUSIC_3_MODEL_ID);
    model.runtimeState = runtimeState;
    model.runtimeMessage = "A supported Mac is required";
    useDAWStore.setState({ aiToolsStatus: data });
    expect(aiModelReadiness(data, model.id)).toMatchObject({ installed: false, ready: false,
      message: runtimeState === "checking" ? expect.stringContaining("Checking audio runtime") : model.runtimeMessage });
    const send = vi.spyOn(nativeBridge, "installAiTools");
    for (const runtimeOnly of [false, true]) {
      const result = await state().installAiTools({ userConfirmedDownload: true, modelId: model.id, runtimeOnly });
      expect(result?.started).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each([STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID] as const)("repairs %s in session without consent, token or maintenance flags", async id => {
    const { data, model } = setup(id);
    data.state = "pythonMissing";
    model.runtimeState = "incompatible";
    model.runtimeReady = false;
    useDAWStore.setState({ aiToolsStatus: data });
    const send = vi.spyOn(nativeBridge, "installAiTools").mockResolvedValue({ started: true, status: { ...data, state: "installing", installInProgress: true } });
    await state().installAiTools({ userConfirmedDownload: true, modelId: id, runtimeOnly: true,
      repairRuntime: true, stableAudioLicenseAccepted: true, huggingFaceToken: "fixture" });
    expect(send).toHaveBeenCalledExactlyOnceWith({ userConfirmedDownload: true, modelId: id, runtimeOnly: true,
      requestedFeature: "audioGeneration", selectedFeatures: ["audioGeneration"], modelVariant: "original" });
    expect(state().aiToolsStatus.installInProgress).toBe(true);
  });

  it("keeps the existing runtime usable and limits updates to installed Original models", async () => {
    const { data, model } = setup(STABLE_AUDIO_3_MODEL_ID);
    model.runtimeUpdateAvailable = true;
    useDAWStore.setState({ aiToolsStatus: data });
    expect(aiModelReadiness(data, model.id).ready).toBe(true);
    const send = vi.spyOn(nativeBridge, "installAiTools").mockResolvedValue({ started: true });
    const request = { userConfirmedDownload: true, modelId: model.id, runtimeOnly: true, huggingFaceToken: "fixture" };
    expect((await state().installAiTools({ ...request, modelVariant: "int8" }))?.started).toBe(false);
    await state().installAiTools(request);
    expect(send).toHaveBeenCalledExactlyOnceWith({ userConfirmedDownload: true, modelId: model.id, runtimeOnly: true,
      requestedFeature: "audioGeneration", selectedFeatures: ["audioGeneration"], modelVariant: "original" });
  });

  it("honors an explicit local import but rejects a stale repair after files disappear", async () => {
    const { data, model } = setup(MINIMAX_MUSIC_3_MODEL_ID);
    model.runtimeState = "incomplete";
    useDAWStore.setState({ aiToolsStatus: data });
    const send = vi.spyOn(nativeBridge, "installAiTools").mockResolvedValue({ started: true, status: data });
    const options = { userConfirmedDownload: true, modelId: model.id, modelVariant: "original" as const,
      requestedFeature: "audioGeneration" as const, stableAudioLicenseAccepted: true, stableAudioModelPath: "/local/Model Folder" };
    await state().installAiTools(options);
    expect(send).toHaveBeenCalledWith({ ...options, selectedFeatures: ["audioGeneration"] });
    model.modelReady = false;
    expect((await state().installAiTools({ modelId: model.id, runtimeOnly: true, userConfirmedDownload: true }))?.started).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["unsupported", "supported Mac"], ["incompatible", "system Python"], ["busy", "other OpenStudio"],
    ["space", "Free space"], ["integrity", "failed verification"], ["failed", "failed dependency"],
  ])("gives runtime error %s priority over generic memory and token hints", (reason, expected) => {
    expect(aiFailureGuidance("runtime access, out of space", "diffusers_runtime_" + reason)).toContain(expected);
  });
});

describe("hardware report boundary", () => {
  it("keeps the offload advisory visible when both memory budgets passed", () => {
    const row = { label: "GPU", availableBytes: 12, requiredBytes: 11, shortfallBytes: 0 };
    const report = { status: "warning", directOriginal: true, preloadWithOffload: true,
      notes: [], memory: [row, { ...row, label: "RAM" }] };
    expect(normalizeAIPreflight(report)).toMatchObject({ status: "warning", directOriginal: true });
    for (const availableBytes of [null, 9]) {
      expect(normalizeAIPreflight({ ...report, memory: [row, { ...row, availableBytes }] }).directOriginal).toBeUndefined();
    }
    expect(normalizeAIPreflight({ ...report, status: "blocked" }).directOriginal).toBeUndefined();
  });
  it("rejects general warnings and malformed direct Original preload flags", () => {
    const ready = { status: "ready", directOriginal: true, memory: [], notes: [] };
    expect(normalizeAIPreflight(ready).directOriginal).toBe(true);
    for (const status of ["warning", "blocked", "unavailable"])
      expect(normalizeAIPreflight({ ...ready, status }).directOriginal).toBeUndefined();
    expect(normalizeAIPreflight({ ...ready, directOriginal: "true" }).directOriginal).toBeUndefined();
  });
  it("offers another check only for a loading service", () => {
    const loading = { status: "blocked", loading: true, memory: [], notes: [] };
    expect(normalizeAIPreflight(loading)).toEqual(loading);
    expect(normalizeAIPreflight({ ...loading, status: "ready" }).loading).toBeUndefined();
    expect(normalizeAIPreflight({ ...loading, loading: "false" }).loading).toBeUndefined();
  });
  it("preserves unknown memory instead of treating it as zero and retains blocked reports", () => {
    const data = { status: "blocked", memory: [{ label: "GPU", availableBytes: null, requiredBytes: 1024, shortfallBytes: null }], notes: ["Probe unavailable"] };
    expect(normalizeAIPreflight(data)).toEqual(data);
  });
  it.each([null, { status: "ready", memory: [null], notes: [] }, { status: "surprise", memory: [], notes: [] },
    { status: "ready", memory: [], notes: [{}] }, { status: "ready", memory: [{ label: "GPU", availableBytes: Infinity, requiredBytes: 1, shortfallBytes: 0 }], notes: [] }])("turns malformed reports into a recoverable unavailable state: %j", value => {
    expect(normalizeAIPreflight(value)).toMatchObject({ status: "unavailable", memory: [], notes: [expect.stringContaining("Recheck")] });
  });
});

describe("serialized status refresh", () => {
  const fixture = () => {
    let current = 0; const pending = deferred<number>(), loading = vi.fn(), read = vi.fn((_force: boolean) => pending.promise), publish = vi.fn((value: number) => { current = value; });
    const refresher = createAIStatusRefresher({ read, current: () => current, publish, loading, failed: () => current, timeoutMs: 50 });
    return { ...refresher, pending, read, publish, loading, update: (value: number) => { current = value; refresher.invalidate(); } };
  };
  it("coalesces concurrent polls", async () => {
    const f = fixture(), a = f.refresh(), b = f.refresh(); f.pending.resolve(1);
    expect(a).toBe(b); await a; expect(f.read).toHaveBeenCalledTimes(1); expect(f.publish).toHaveBeenCalledWith(1);
  });
  it("upgrades concurrent force requests once after a cached read finishes", async () => {
    const f = fixture(), a = f.refresh(), b = f.refresh(true), c = f.refresh(true);
    f.pending.resolve(1); await Promise.all([a, b, c]); expect(f.read.mock.calls.map(call => call[0])).toEqual([false, true]);
  });
  it("discards an older response when a progress event or local operation intervenes", async () => {
    const f = fixture(), result = f.refresh(); f.update(2); f.pending.resolve(1);
    expect(await result).toBe(2); expect(f.publish).not.toHaveBeenCalled();
  });
  it("times out without publishing a late result and permits an explicit retry", async () => {
    vi.useFakeTimers(); const f = fixture(), result = f.refresh();
    await vi.advanceTimersByTimeAsync(51); expect(await result).toBe(0);
    f.pending.resolve(1); await Promise.resolve(); expect(f.publish).not.toHaveBeenCalled();
    await f.refresh(true); expect(f.publish).toHaveBeenCalledWith(1); expect(f.loading).toHaveBeenLastCalledWith(false);
  });
});

describe("application setup state", () => {
  beforeEach(() => useDAWStore.setState({ ...initial, aiToolsStatus: status() }));
  it("preserves the requested model version while opening and clears it on close", () => {
    state().openAiToolsSetup("audioGeneration", STABLE_AUDIO_3_MODEL_ID, "int8");
    expect(state()).toMatchObject({ showAiToolsSetup: true, aiToolsSetupRequestedModelId: STABLE_AUDIO_3_MODEL_ID, aiToolsSetupRequestedModelVariant: "int8" });
    state().closeAiToolsSetup(); expect(state().aiToolsSetupRequestedModelVariant).toBe("original");
  });
  it("ignores stale ready replies after a newer installer progress event", async () => {
    const pending = deferred<AiToolsStatus>(); vi.spyOn(nativeBridge, "getAiToolsStatus").mockReturnValue(pending.promise);
    const refresh = state().refreshAiToolsStatus();
    state().applyAiToolsStatusUpdate({ ...status(), state: "downloading_model", installInProgress: true, progress: .5 });
    pending.resolve(status()); await refresh;
    expect(state().aiToolsStatus).toMatchObject({ state: "downloading_model", installInProgress: true, progress: .5 });
  });
  it("preserves active setup and its last confirmed timestamp when a status read fails", async () => {
    useDAWStore.setState({ aiToolsStatus: { ...status(), state: "installing", installInProgress: true }, aiToolsStatusLastUpdatedAt: 123 });
    vi.spyOn(nativeBridge, "getAiToolsStatus").mockRejectedValue(new Error("Disconnected"));
    await state().refreshAiToolsStatus();
    expect(state().aiToolsStatus).toMatchObject({ installInProgress: true, statusWarningCode: "status_refresh_failed" });
    expect(state().aiToolsStatusLastUpdatedAt).toBe(123); expect(state().aiToolsStatusLoading).toBe(false);
  });
  it("retains checking and cancellation rather than promoting other available tools to ready", () => {
    state().applyAiToolsStatusUpdate({ ...status(), state: "checking" }); expect(state().aiToolsStatus.state).toBe("checking");
    state().applyAiToolsStatusUpdate({ ...status(), state: "cancelled" }); expect(state().aiToolsStatus.state).toBe("cancelled");
  });
  it("clears a transient read warning after a confirmed checking response", async () => {
    useDAWStore.setState({ aiToolsStatus: { ...status(), statusWarning: "Disconnected", statusWarningCode: "status_refresh_failed" } });
    const checking = { ...status(), state: "checking" as const }; delete checking.statusWarning; delete checking.statusWarningCode;
    vi.spyOn(nativeBridge, "refreshAiToolsStatus").mockResolvedValue(checking);
    await state().refreshAiToolsStatus(true);
    expect(state().aiToolsStatus.state).toBe("checking"); expect(state().aiToolsStatus.statusWarningCode).toBeUndefined();
  });
  it("reports unconfirmed cancellation without pretending setup stopped", async () => {
    useDAWStore.setState({ aiToolsStatus: { ...status(), state: "installing", installInProgress: true } });
    vi.spyOn(nativeBridge, "cancelAiToolsInstall").mockRejectedValue(new Error("No reply"));
    await state().cancelAiToolsInstall();
    expect(state().aiToolsStatus).toMatchObject({ installInProgress: true, statusWarningCode: "cancel_unconfirmed" });
  });
  it("retains a rejected setup attempt for the requested version after native status is reconciled", async () => {
    vi.spyOn(nativeBridge, "installAiTools").mockResolvedValue({ started: false, error: "Disk is full" });
    vi.spyOn(nativeBridge, "refreshAiToolsStatus").mockResolvedValue(status());
    await state().installAiTools({ userConfirmedDownload: true, modelId: STABLE_AUDIO_3_MODEL_ID, selectedFeatures: ["audioGeneration"], requestedFeature: "audioGeneration", modelVariant: "int8" });
    expect(state().aiToolsStatus).toMatchObject({ state: "error", installInProgress: false, error: "Disk is full", requestedModelVariant: "int8" });
  });
});

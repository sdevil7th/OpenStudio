import { nativeBridge, type AIGenerationProgress } from "./NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { getProjectEpoch } from "../utils/projectLifetime";
import { aiCandidateLabel, aiRuntimeProvenance, recordedAISeed } from "../utils/aiHistory";
import { publishFlashPreview } from "./aceFlashPreview";
import { ACE_MUSIC_FLASH_MODEL_ID } from "../data/aiWorkflows";

type Options = {
  owner: string;
  trackId: string;
  modelId: string;
  workflowId: string;
  params: Record<string, unknown>;
  recovery?: Record<string, unknown>;
  valid: () => boolean;
  update: (progress: AIGenerationProgress) => void;
  complete: (file: string, valid: () => boolean, recoveryJobId?: string) => Promise<void>;
};
type Job = Options & {
  epoch: number;
  cancelled: boolean;
  requestId?: string;
  journalId?: string;
  starting?: Promise<void>;
  stopping?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  unsubscribe?: () => void;
  stalePolls: number;
  failedPolls: number;
  idlePolls: number;
};

// One lease for ALL forms using the native music worker. Never tied to a React
// mount, never cancel an unbound request, and never retry a partial import.
let active: Job | undefined;
export const activeGenerationJob = () => active ? { owner: active.owner, id: active.journalId, epoch: active.epoch } : undefined;
const owns = (job: Job) => active === job && !job.cancelled
  && job.epoch === getProjectEpoch() && job.valid();

function release(job: Job) {
  if (active === job) publishFlashPreview(job.owner);
  clearTimeout(job.timer);
  job.unsubscribe?.();
  if (active === job) active = undefined;
}

function fail(job: Job, message: string, phase: string) {
  let provenance: Record<string, unknown> | undefined;
  let completedArtifact = false;
  if (job.journalId && job.epoch === getProjectEpoch()) {
    const entry = useDAWStore.getState().aiGenerationHistory.find(entry => entry.id === job.journalId);
    provenance = entry?.provenance; completedArtifact = !!entry?.artifact;
    useDAWStore.getState().updateAIHistory(job.journalId, { status: entry?.artifact ? "completed" : "failed", error: message.slice(0, 8192) });
  }
  if (active === job && job.epoch === getProjectEpoch())
    job.update({ state: "error", progress: 0, message, error: message, phase });
  release(job);
  if (job.journalId) void nativeBridge.workRecovery("updateAI", job.journalId, { status: completedArtifact ? "completed" : "failed", error: message.slice(0, 8192), ...(provenance ? { provenance } : {}) }).catch(() => {});
}

// Flash cancellation is cooperative. A finished file can win the race with
// Stop. Retain it for audition without inserting it into a cancelled project.
async function waitForFlashStop(job: Job): Promise<boolean> {
  if (job.epoch === getProjectEpoch())
    job.update({ state: "generating", phase: "stopping", progress: 0, phaseProgress: -1, message: "Stopping this song in ACE Music…" });
  // Keep the resource lease while staged ACE Music finishes loading weights.
  // Poll beyond the native 130 s watchdog without blocking the editor.
  const started = performance.now();
  const deadline = started + 135_000;
  let explainedDelay = false;
  do {
    const result = await nativeBridge.getAIGenerationProgress();
    if (result.requestId !== job.requestId) break;
    if (result.state === "cancelled") return false;
    if (result.state === "error") throw new Error(result.error || "Check whether the song stopped in ACE Music.");
    if (result.state === "done" && result.outputFile && job.journalId) {
      const provenance = aiRuntimeProvenance(result);
      if (job.epoch === getProjectEpoch()) {
        useDAWStore.getState().updateAIHistory(job.journalId, { status: "completed", provenance,
          artifact: { filePath: result.outputFile, originalPath: result.outputFile } });
        job.update({ state: "idle", progress: 0 });
        useDAWStore.getState().showToast("The song finished before cancellation. Find it in Alternatives & history.", "info");
      }
      await nativeBridge.workRecovery("updateAI", job.journalId, { status: "completed", outputFile: result.outputFile, provenance });
      return true;
    }
    const elapsed = performance.now() - started;
    if (!explainedDelay && elapsed > 4000 && job.epoch === getProjectEpoch()) {
      explainedDelay = true;
      job.update({ state: "generating", phase: "stopping", progress: 0, phaseProgress: -1,
        message: "Stopping after ACE Music finishes its current step. Loading a model can take a minute." });
    }
    await new Promise(resolve => setTimeout(resolve, elapsed < 1500 ? 120 : 500));
  } while (performance.now() < deadline);
  throw new Error("Could not confirm cancellation. Check the song in ACE Music.");
}

export async function cancelGenerationJob(owner: string, reason?: string): Promise<void> {
  const job = active;
  if (!job || job.owner !== owner) return;
  if (job.stopping) return job.stopping;
  job.cancelled = true;
  publishFlashPreview(job.owner);
  clearTimeout(job.timer);
  job.unsubscribe?.();
  job.stopping = (async () => {
    try {
      await job.starting;
      if (job.requestId) {
        await nativeBridge.cancelAIGeneration(job.requestId);
        if (job.modelId === ACE_MUSIC_FLASH_MODEL_ID && await waitForFlashStop(job)) return;
      }
      if (job.journalId) await nativeBridge.workRecovery("updateAI", job.journalId, { status: "cancelled" });
      if (job.journalId && job.epoch === getProjectEpoch()) useDAWStore.getState().updateAIHistory(job.journalId, { status: "cancelled" });
      if (job.epoch === getProjectEpoch()) job.update(reason
        ? { state: "error", progress: 0, error: reason, message: reason, phase: "source_changed" }
        : { state: "idle", progress: 0 });
    } catch (error) {
      fail(job, String(error), "cancel_failed");
    } finally { release(job); }
  })();
  return job.stopping;
}

async function poll(job: Job): Promise<void> {
  if (!owns(job)) {
    await cancelGenerationJob(job.owner, "The source or project changed. Generate again from the current source.");
    return;
  }
  let importing = false;
  try {
    const progress = await nativeBridge.getAIGenerationProgress();
    if (!owns(job)) return;
    if (progress.requestId !== job.requestId) {
      if (++job.stalePolls >= 3) {
        fail(job, "The generation worker belongs to a different request.", "request_superseded");
        return;
      }
    } else {
      job.stalePolls = 0;
      job.failedPolls = 0;
      if (job.modelId === ACE_MUSIC_FLASH_MODEL_ID)
        publishFlashPreview(job.owner, progress.state === "generating" ? progress.previewFile : undefined);
      if (progress.state === "error") {
        if (job.journalId) useDAWStore.getState().updateAIHistory(job.journalId, { provenance: aiRuntimeProvenance(progress) });
        fail(job, progress.error || progress.message || "Generation failed.", progress.phase || "generation_failed");
        return;
      }
      if (progress.state === "cancelled") {
        if (job.journalId) useDAWStore.getState().updateAIHistory(job.journalId, { status: "cancelled" });
        job.update({ state: "idle", progress: 0 }); release(job); return;
      }
      if (progress.state === "done") {
        if (!progress.outputFile) { fail(job, "Generation finished without an audio file.", "missing_output"); return; }
        importing = true;
        if (job.journalId) useDAWStore.getState().updateAIHistory(job.journalId, {
          status: "completed", artifact: { filePath: progress.outputFile, originalPath: progress.outputFile },
          provenance: aiRuntimeProvenance(progress), error: undefined,
        });
        if (job.journalId) await nativeBridge.workRecovery("updateAI", job.journalId, { status: "completed", outputFile: progress.outputFile });
        if (!owns(job)) return;
        job.update({ ...progress, state: "generating", phase: "importing", message: "Preparing generated audio..." });
        await job.complete(progress.outputFile, () => owns(job), job.journalId);
        // Insertion is not a durable save. Keep the completed journal until
        // ProjectFileStore saves a document containing this recoveryJobId.
        if (owns(job)) job.update({ state: "idle", progress: 0 });
        release(job); return;
      }
      job.idlePolls = progress.state === "idle" ? job.idlePolls + 1 : 0;
      if (job.idlePolls >= 10) {
        await cancelGenerationJob(job.owner, "The generation worker stopped without a result."); return;
      }
      job.update({ ...progress, state: progress.state === "loading" ? "loading" : "generating" });
    }
  } catch (error) {
    if (!owns(job)) return;
    if (importing) { fail(job, String(error), "generated_audio_import_failed"); return; }
    if (++job.failedPolls >= 3) {
      try { await nativeBridge.cancelAIGeneration(job.requestId); } catch { /* Preserve original failure. */ }
      if (!job.cancelled) fail(job, String(error), "generation_session_failed");
      return;
    }
  }
  if (owns(job)) job.timer = setTimeout(() => void poll(job), 250);
}

export async function startGenerationJob(options: Options): Promise<boolean> {
  if (active) {
    useDAWStore.getState().showToast("An AI generation is already running or stopping.", "error");
    return false;
  }
  if (!options.valid()) return false;
  const job: Job = { ...options, params: structuredClone(options.params), recovery: structuredClone(options.recovery), epoch: getProjectEpoch(), cancelled: false,
    stalePolls: 0, failedPolls: 0, idlePolls: 0 };
  active = job;
  job.update({ state: "loading", progress: 0.01, phase: "starting", error: "" });
  job.unsubscribe = useDAWStore.subscribe(() => {
    if (!owns(job) && !job.cancelled)
      void cancelGenerationJob(job.owner, "The source or project changed. Generate again from the current source.");
  });
  // Publish the promise before invoking bridge code (including synchronous mocks).
  job.starting = Promise.resolve().then(async () => {
    try {
      const state = useDAWStore.getState();
      const seed = recordedAISeed(job.params.seed);
      job.params = { ...job.params, seed: seed ?? (crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff) };
      const journalId = await nativeBridge.workRecovery("createAI", "", {
        ...job.recovery, status: "queued", trackId: job.trackId, modelId: job.modelId,
        workflowId: job.workflowId, params: job.params, projectId: state.projectPersistentId,
        projectPath: state.projectPath || "", projectName: state.projectName,
      });
      if (typeof journalId !== "string" || !journalId) throw new Error("Could not save the generation recovery request");
      job.journalId = journalId;
      if (job.epoch === getProjectEpoch()) useDAWStore.getState().recordAIHistory({
        id: journalId, projectId: state.projectPersistentId, createdAt: Date.now(), updatedAt: Date.now(),
        label: aiCandidateLabel(job.modelId, job.workflowId, job.params.seed), notes: "", favorite: false, status: "queued",
        modelId: job.modelId, workflowId: job.workflowId, params: structuredClone(job.params), trackId: job.trackId,
        startTime: typeof job.recovery?.startTime === "number" ? job.recovery.startTime : 0,
        sourceClipId: typeof job.recovery?.sourceClipId === "string" ? job.recovery.sourceClipId : undefined,
        sourceIdentity: typeof job.recovery?.sourceIdentity === "string" ? job.recovery.sourceIdentity : undefined,
        extensionDuration: typeof job.recovery?.extensionDuration === "number" ? job.recovery.extensionDuration : undefined,
      });
      if (!owns(job)) return;
      const result = await nativeBridge.startAIGeneration(job.trackId, job.modelId, job.workflowId,
        { ...job.params, _openStudioRecoveryId: journalId });
      if (result.started && result.requestId) job.requestId = result.requestId;
      if (!owns(job)) return;
      if (!result.started || !job.requestId) {
        fail(job, result.error || "Generation did not return a request identity. Update the app and retry.", "start_failed");
        return;
      }
      if (job.journalId) useDAWStore.getState().updateAIHistory(job.journalId, { status: "running", requestId: job.requestId });
      void poll(job);
    } catch (error) { if (!job.cancelled) fail(job, String(error), "start_failed"); }
  });
  await job.starting;
  return !!job.requestId && !job.cancelled;
}

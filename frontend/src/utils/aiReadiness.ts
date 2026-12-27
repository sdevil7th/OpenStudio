import type { AIGenerationPreflight, AiToolsStatus } from "../services/NativeBridge";
import { ACE_STEP_MODEL_ID, getAiMusicModel, isDiffusersImportModel, type AiMusicModelId } from "../data/aiWorkflows";

// PyTorch also calls ROCm devices "cuda". Preserve the native identifier in
// the report and only translate it for display on a known AMD GPU.
export function placementLabel({ placement, deviceName }: Pick<AIGenerationPreflight, "placement" | "deviceName">) {
  if (placement && /^cuda(?::\d+)?$/i.test(placement) && /\b(?:AMD|Radeon)\b/i.test(deviceName ?? "")) {
    return placement.replace(/^cuda/i, "ROCm");
  }
  return placement;
}

export function canUpdateAudioRuntime(status: AiToolsStatus, modelId?: string, variant: "original" | "int8" = "original") {
  if (variant !== "original" || !isDiffusersImportModel(modelId)) return false;
  const model = status.musicModels?.[modelId as AiMusicModelId];
  return model?.runtimeUpdateAvailable === true && model.modelReady === true && model.runtimeReady === true;
}

/** Only native builds offering managed Original audio setup publish runtimeState. */
export function audioRuntimeSetup(status: AiToolsStatus, modelId?: string, variant: "original" | "int8" = "original") {
  if (variant !== "original" || !isDiffusersImportModel(modelId)) return undefined;
  const model = status.musicModels?.[modelId as AiMusicModelId];
  const state = model?.runtimeState;
  if (!model || !state) return undefined;
  const unsupported = state === "unsupported" || model.compatible === false;
  const checking = state === "checking";
  const blocked = checking || unsupported;
  const healthy = state === "ready" && model.runtimeReady !== false;
  return {
    state, checking, unsupported, blocked, healthy,
    message: model.runtimeMessage?.trim(),
    modelReady: model.modelReady === true,
    repair: !blocked && !healthy && model.modelReady === true,
    retry: !blocked && !healthy && state !== "missing",
  };
}

export function aiModelReadiness(status: AiToolsStatus, modelId: string, variant: "original" | "int8" = "original") {
  const model = status.musicModels?.[modelId as keyof NonNullable<AiToolsStatus["musicModels"]>];
  const setup = audioRuntimeSetup(status, modelId, variant);
  const label = `${getAiMusicModel(modelId).shortLabel} ${variant === "int8" ? "INT8" : "Original"}`;
  const cuda = status.hardware?.gpuBackend?.toLowerCase() === "cuda";
  const legacy = modelId === ACE_STEP_MODEL_ID && !model
    && (status.features?.audioGeneration?.ready ?? (status.musicGenerationReady && status.musicGenerationLayoutValid));
  const runtime = variant === "int8" ? model?.variants?.int8?.runtimeReady : setup?.healthy ?? model?.runtimeReady;
  const files = variant === "int8" ? model?.variants?.int8?.installed : model?.modelReady;
  const installed = variant === "int8" ? model?.variants?.int8?.ready : model?.ready ?? legacy;
  const device = variant === "int8" ? cuda : setup ? !setup.unsupported : model?.compatible !== false;
  const unverified = setup?.checking || (!installed && variant === "original" && !setup && model?.compatible === undefined)
    || (variant === "int8" && !cuda && (!status.hardware?.gpuBackend || status.hardware.gpuBackend === "none"))
    || (!device && !setup?.unsupported && /(?:could not be|was not) detected|web preview|in the desktop app/i.test(model?.blockReason ?? ""));
  const ready = !!installed && runtime !== false && files !== false && device;
  const message = status.installInProgress ? "Setup is running. Wait for its final verification before generating."
    : setup?.checking ? "Checking audio runtime…"
    : setup?.unsupported ? setup.message || model?.blockReason || "This Mac does not support the audio generation runtime."
    : setup && !setup.healthy ? setup.message || (setup.repair
      ? "Your model files are installed. Repair the shared audio generation runtime to use them."
      : "Setup will prepare the shared audio generation runtime before installing this model.")
    : !device && unverified ? "Recheck local AI to confirm the device and driver for this model."
    : !device ? variant === "int8" ? "INT8 requires an NVIDIA CUDA GPU. Choose Original on this device."
      : model?.blockReason || "This device does not support the selected model."
    : runtime === false ? `${label} runtime dependencies are missing. Open setup and recheck or install them.`
    : files === false ? `${label} model files are missing or incomplete. Open setup to download or import them.`
    : !ready ? model?.message || model?.blockReason || `${label} is not ready. Open setup to download or import this version.`
    : `${label} files and runtime are ready. Generation still checks available memory.`;
  return { ready: ready && !status.installInProgress, installed: ready, message,
    checks: [
      { label: "Device", value: unverified ? "Not verified" : device ? "Setup supported" : "Unsupported" },
      { label: "Runtime", value: setup && !setup.healthy
        ? setup.state === "ready" ? "Needs attention" : setup.state[0].toUpperCase() + setup.state.slice(1)
        : runtime === undefined ? ready ? "Verified with model" : "Not verified" : runtime ? "Ready" : "Missing" },
      { label: "Model files", value: files === undefined ? ready ? "Verified with runtime" : "Not verified" : files ? "Ready" : "Missing / incomplete" },
    ], missingFiles: variant === "original" ? (model?.missingFiles ?? []).slice(0, 8) : [] };
}

export function aiSetupFailureGuidance(message: string, code = ""): string {
  if (code.startsWith("diffusers_runtime_")) return aiFailureGuidance(message, code);
  const text = `${code} ${message}`.toLowerCase();
  if (/cancel/.test(text)) return "Retry setup when you’re ready. OpenStudio will check which completed downloads it can reuse.";
  if (/no space|disk space|disk_space|enospc/.test(text)) return "Free space on the installation drive, then retry setup.";
  if (/401|403|gated|license|access token/.test(text)) return "Check the model’s access requirements and sign in with an approved account before retrying setup.";
  if (/network|timed? ?out|connection/.test(text)) return "Check your internet connection, then retry setup.";
  return "Retry setup here. If it fails again, open the install log to see which step failed.";
}

export function aiFailureGuidance(message: string, phase = ""): string {
  switch (phase) {
    case "diffusers_runtime_incompatible":
      return "Retry with OpenStudio’s managed audio runtime. You can leave your system Python unchanged.";
    case "diffusers_runtime_unsupported":
      return "Check the macOS and processor requirements above before retrying on a supported Mac.";
    case "diffusers_runtime_busy":
      return "Wait for setup in the other OpenStudio window to finish, then recheck local AI.";
    case "diffusers_runtime_space":
      return "Free space on the runtime volume, then retry. Your existing model files and projects are kept.";
    case "diffusers_runtime_integrity":
      return "The download failed verification. Check your connection and retry. If it repeats, open the install log.";
    case "diffusers_runtime_failed":
      return "Check the install log for the failed dependency or verification step, then retry setup. Existing model files are kept.";
  }
  const text = `${phase} ${message}`.toLowerCase();
  if (/memory|out of|allocat|oom|vram/.test(text)) return "Close other GPU applications or release idle AI memory, then retry with a shorter request or a supported lower-memory model version. Existing candidates remain in history.";
  if (/token|401|403|gated|access|license/.test(text)) return "Review the model's access and license requirements in setup. Use an approved account's read token, then retry setup. Tokens are not saved in project history.";
  if (/runtime|dependenc|model.*missing|not.*ready|snapshot|checkpoint/.test(text)) return "Recheck the selected model version in AI Tools Setup. Complete any missing runtime or model files, then start a new attempt from history.";
  if (/source|section|arrangement|project.*chang/.test(text)) return "The saved request no longer matches this arrangement. Create a new request from the current source or target; retained audio can still be inserted independently.";
  if (/import|prepare.*audio|unreadable|file.*end/.test(text)) return "The candidate was retained when available. Open Alternatives & history to relink or resume its insertion; generation does not need to run again.";
  if (/cancel/.test(text)) return "Completed cached setup files can be reused. Retry setup explicitly; cancelled generation starts a new attempt rather than resuming a sampling checkpoint.";
  return "Recheck local AI status and inspect the details or install log. Retry explicitly when ready; previous attempts and any completed audio remain in history.";
}

export function normalizeAIPreflight(value: unknown): AIGenerationPreflight {
  const unavailable: AIGenerationPreflight = { status: "unavailable", memory: [], notes: ["Hardware check is unavailable or returned an unsupported report. Recheck in the desktop app; generation validates memory before loading."] };
  if (!value || typeof value !== "object" || Array.isArray(value)) return unavailable;
  const data = value as Record<string, unknown>;
  if (typeof data.status !== "string" || !["ready", "warning", "blocked", "unavailable"].includes(data.status) || !Array.isArray(data.memory) || data.memory.length > 16
    || !Array.isArray(data.notes) || data.notes.length > 64 || data.notes.some(note => typeof note !== "string" || note.length > 8192)) return unavailable;
  const memory: AIGenerationPreflight["memory"] = [];
  for (const raw of data.memory) {
    if (!raw || typeof raw !== "object" || typeof raw.label !== "string" || raw.label.length > 256) return unavailable;
    if ([raw.availableBytes, raw.requiredBytes, raw.shortfallBytes].some(bytes => bytes !== null && (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0))) return unavailable;
    memory.push({ label: raw.label, availableBytes: raw.availableBytes, requiredBytes: raw.requiredBytes, shortfallBytes: raw.shortfallBytes });
  }
  const report: AIGenerationPreflight = { status: data.status as AIGenerationPreflight["status"], memory, notes: data.notes as string[] };
  if (report.status === "blocked" && data.loading === true) report.loading = true;
  const offloadOnly = report.status === "warning" && data.preloadWithOffload === true
    && memory.length === 2 && memory.every(row => row.availableBytes !== null
      && row.requiredBytes !== null && row.availableBytes >= row.requiredBytes && row.shortfallBytes === 0);
  if ((report.status === "ready" || offloadOnly) && data.directOriginal === true) report.directOriginal = true;
  if (report.status === "ready" && data.directInt8 === true) report.directInt8 = true;
  if (report.status === "unavailable" && data.offline === true) report.offline = true;
  for (const key of ["deviceName", "precision", "placement", "estimateBasis"] as const) if (typeof data[key] === "string") report[key] = data[key].slice(0, 8192);
  if (typeof data.checkedAt === "number" && Number.isFinite(data.checkedAt) && data.checkedAt > 0) report.checkedAt = data.checkedAt;
  return report;
}

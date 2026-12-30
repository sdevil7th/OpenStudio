import { AIModelHeading, AISetupBadge, statusDotClass, type SetupCatalogState } from "./AIModelHeading";
import type { SetupModel } from "../utils/aiHardwareGuidance";
import { HubModelSetup } from "./HubModelSetup";
import { isHubModel } from "../services/hubModels";
import { AiVoiceSetup } from "./AiVoiceSetup";
import { AiLanguageSetup } from "./AiLanguageSetup";
import { isVoiceSetup, modelSetupChanged, voiceSetupLabels, openModelSetup, type ModelSetupTarget } from "../services/aiSetup";
import { cancelProductionTask, recheckProductionTask, useProductionJob } from "../services/productionJobs";
import { AIModelVariantSelector, type AIModelVariant } from "./AIModelVariantSelector";
import { AIExecutionOptions } from "./AIExecutionOptions";
import { AIReadinessPanel } from "./AIReadinessPanel";
import { AIStorageEstimate } from "./AIStorageEstimate";
import { aiSetupFailureGuidance, aiModelReadiness, audioRuntimeSetup, canUpdateAudioRuntime } from "../utils/aiReadiness";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  FolderOpen,
  Info,
  Music2,
  Languages,
  Mic,
  LoaderCircle,
  RotateCcw,
  Scissors,

} from "lucide-react";
import { useShallow } from "zustand/shallow";
import { ACE_MUSIC_FLASH_MODEL_ID, ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID, isDiffusersImportModel, type AiMusicModelId } from "../data/aiWorkflows";
import { AceFlashPanel, useFlashManager } from "./AceFlashConnection";
import { nativeBridge, type AiFeatureId, type AiFeatureStatus, type AiToolsStatus } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { Button, Checkbox, Modal, ModalFooter } from "./ui";
import "./AiToolsSetupModal.css";

const IS_WINDOWS = navigator.platform.startsWith("Win") || navigator.userAgent.includes("Windows");

const PYTHON_DOWNLOAD_URL = "https://www.python.org/downloads/";
const STABLE_AUDIO_MODEL_URL = "https://huggingface.co/stabilityai/stable-audio-3-medium";

const AI_FEATURES: AiFeatureId[] = ["stemSeparation", "audioGeneration"];

type SetupCatalogItemId = AiFeatureId | AiMusicModelId;
type SetupCatalogKind = "feature" | "model";

interface SetupCatalogItem {
  id: SetupCatalogItemId;
  kind: SetupCatalogKind;
  label: string;
  shortLabel: string;
  description: string;
  ready: boolean;
  installing: boolean;
  failed: boolean;
  compatible: boolean;
  disabledReason: string;
  primaryAction?: string;
  statusText?: string;
  state: SetupCatalogState;
  featureId?: AiFeatureId;
  modelId?: AiMusicModelId;
  runtime?: ReturnType<typeof audioRuntimeSetup>;
}

const FEATURE_COPY: Record<AiFeatureId, { label: string; requirements: string; description: string; use: string }> = {
  stemSeparation: {
    label: "BS-RoFormer SW",
    requirements: "8 GB system RAM minimum. CPU-only machines are supported.",
    description: "Use BS-RoFormer SW to separate vocals, drums, bass and other instruments from a recording.",
    use: "Right-click an audio clip in the timeline and choose Separate Stems.",
  },
  audioGeneration: {
    label: "Audio Generation",
    requirements: "Apple silicon requires macOS 14 or later and 16 GB of unified memory. For CUDA or ROCm, use at least 16 GB of system RAM and 8 GB of GPU memory.",
    description: "Generate audio with ACE-Step and Stable Audio models.",
    use: "Use AI tracks for prompt-first generation, or right-click clips for Variation, Inpaint, and Continue.",
  },
};

function formatElapsed(ms?: number): string {
  const totalSeconds = Math.max(0, Math.round((ms ?? 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function formatBytes(bytes?: number): string {
  const value = Math.max(0, bytes ?? 0);
  if (value === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  const precision = unitIndex === 0 ? 0 : size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(precision)} ${units[unitIndex]}`;
}

function compactPhaseLabel(phase?: string): string {
  if (!phase) return "Preparing";
  return phase
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function sanitizeSetupMessage(message: string): string {
  const lowered = message.toLowerCase();
  if (
    lowered.includes("vendor_runtime")
    || lowered.includes("nodes_ace.py")
    || lowered.includes("folder_paths.py")
  ) {
    return "ACE-Step runtime files are missing. Repair or reinstall ACE-Step Audio Generation setup.";
  }
  if (message.length > 220) {
    return `${message.slice(0, 220).trim()}...`;
  }
  return message;
}

function isAudioGenerationReady(status: AiToolsStatus): boolean {
  const availableProfiles = status.musicGenerationAvailableProfiles ?? [];
  const nativeProfileReady = availableProfiles.length === 0 || availableProfiles.includes("ace-diffusers");
  return Boolean(status.musicGenerationReady && status.musicGenerationLayoutValid && nativeProfileReady);
}

function getHardwareAudioGenerationCompatible(status: AiToolsStatus): boolean {
  const hardware = status.hardware;
  const backend = String(hardware?.gpuBackend ?? "").toLowerCase();
  if ((hardware?.systemRamMb ?? 0) < 16384) return false;
  if (backend === "mps") {
    // The native probe checks the OS and architecture. Metal uses unified memory.
    return hardware?.platform === "darwin" && hardware.audioGenerationGpuSupported === true;
  }
  return ["cuda", "rocm"].includes(backend) && (hardware?.gpuMemoryMb ?? 0) >= 8192;
}

function getFeatureStatus(status: AiToolsStatus, featureId: AiFeatureId): AiFeatureStatus {
  const existing = status.features?.[featureId];
  if (existing) return existing as AiFeatureStatus;

  if (featureId === "stemSeparation") {
    const systemRamMb = status.hardware?.systemRamMb ?? 0;
    const compatible = systemRamMb <= 0 || systemRamMb >= 8192;
    return {
      id: "stemSeparation",
      label: FEATURE_COPY.stemSeparation.label,
      ready: status.available,
      installed: status.available,
      compatible,
      blocked: !compatible,
      blockReason: compatible ? "" : "This machine needs at least 8 GB system RAM for stem separation.",
      requiresGpu: false,
      minSystemRamMb: 8192,
    };
  }

  const ready = isAudioGenerationReady(status);
  const compatible = ready || getHardwareAudioGenerationCompatible(status);
  return {
    id: "audioGeneration",
    label: FEATURE_COPY.audioGeneration.label,
    ready,
    installed: ready,
    compatible,
    blocked: !compatible,
    blockReason: compatible ? "" : FEATURE_COPY.audioGeneration.requirements,
    message: ready ? "Audio Generation is ready." : compatible ? "Setup required." : FEATURE_COPY.audioGeneration.requirements,
    requiresGpu: true,
    minSystemRamMb: 16384,
    minGpuMemoryMb: 8192,
    supportedGpuBackends: ["cuda", "rocm", "mps"],
  };
}

function defaultSelectedFeatures(status: AiToolsStatus, requestedFeature: AiFeatureId | null): AiFeatureId[] {
  if (requestedFeature) {
    const feature = getFeatureStatus(status, requestedFeature);
    return feature.compatible && !feature.ready ? [requestedFeature] : [];
  }

  const stem = getFeatureStatus(status, "stemSeparation");
  return stem.compatible && !stem.ready ? ["stemSeparation"] : [];
}

function getActiveInstallModelId(status: AiToolsStatus): SetupCatalogItemId | null {
  const requestedModels = status.requestedFeatures ?? [];
  if (!status.installInProgress && status.state !== "error" && status.state !== "cancelled") return null;
  if (status.requestedModelId) return status.requestedModelId;
  if (status.requestedFeature === "stemSeparation" || requestedModels.includes("stemSeparation")) {
    return "stemSeparation";
  }
  return status.setupProgressVersion && (status.requestedFeature === "audioGeneration" || requestedModels.includes("audioGeneration"))
    ? ACE_STEP_MODEL_ID : null;
}

function buildCatalogState(item: Omit<SetupCatalogItem, "state">): SetupCatalogState {
  if (item.installing) return "installing";
  if (item.runtime?.checking) return "checking";
  if (item.runtime?.unsupported) return "blocked";
  if (item.ready) return "ready";
  if (item.failed || item.runtime?.repair || item.runtime?.retry) return "failed";
  if (!item.compatible) return "blocked";
  return "available";
}

function flashCatalogStatus({ status, report, pending, error }: ReturnType<typeof useFlashManager>): [SetupCatalogState, string] {
  if (error) return ["failed", "Needs attention"];
  if (!status || pending || status.state === "checking") return ["checking", "Checking"];
  if (status.state === "installing") {
    const suffix = status.progress === undefined ? "" : ` ${Math.round(status.progress * 100)}%`;
    return ["installing", "Installing" + suffix];
  }
  if (status.state === "starting" || report?.loading) return ["checking", "Starting"];
  if (status.state === "stopping") return ["checking", "Stopping"];
  if (status.busy) return ["blocked", "Busy"];
  if (report?.status === "ready") return ["ready", status.owned ? "Ready" : "External · Ready"];
  if (status.state === "error" && /requires a supported|could not verify the GPU|update the NVIDIA driver/i.test(status.message ?? ""))
    return ["blocked", "Check GPU requirements"];
  if (report?.status === "blocked" || status.state === "error") return ["failed", "Needs attention"];
  if (status.state === "ready" && status.owned)
    return report ? ["failed", "Check connection"] : ["ready", "Ready"];
  if (status.installed) return ["available", "Installed"];
  if (status.state === "available") return ["available", "Verify files"];
  if (status.state === "incomplete") return ["failed", "Incomplete"];
  if (status.state === "unsupported") return ["available", "External service"];
  return ["available", "Set up"];
}

function buildSetupCatalog(status: AiToolsStatus, flash: ReturnType<typeof useFlashManager>): SetupCatalogItem[] {
  const featureStatuses = AI_FEATURES.reduce((accumulator, featureId) => {
    accumulator[featureId] = getFeatureStatus(status, featureId);
    return accumulator;
  }, {} as Record<AiFeatureId, AiFeatureStatus>);
  const stem = featureStatuses.stemSeparation;
  const audio = featureStatuses.audioGeneration;
  const aceStatus = status.musicModels?.[ACE_STEP_MODEL_ID];
  const stableStatus = status.musicModels?.[STABLE_AUDIO_3_MODEL_ID];
  const activeInstallId = getActiveInstallModelId(status);
  const failed = status.state === "error";
  const audioCompatible = Boolean(audio.ready || audio.compatible);

  const stemItem: Omit<SetupCatalogItem, "state"> = {
    id: "stemSeparation",
    kind: "feature",
    label: "BS-RoFormer SW",
    shortLabel: "Stems",
    description: FEATURE_COPY.stemSeparation.description,
    ready: Boolean(stem.ready),
    installing: status.installInProgress && activeInstallId === "stemSeparation",
    failed: failed && activeInstallId === "stemSeparation",
    compatible: Boolean(stem.ready || stem.compatible),
    disabledReason: stem.blockReason || "This machine does not meet the system RAM requirement.",
    primaryAction: "Install BS-RoFormer SW",
    featureId: "stemSeparation",
  };

  const aceReady = aiModelReadiness(status, ACE_STEP_MODEL_ID).installed;
  const aceItem: Omit<SetupCatalogItem, "state"> = {
    id: ACE_STEP_MODEL_ID,
    kind: "model",
    label: "ACE-Step 1.5 XL Turbo",
    shortLabel: "ACE-Step",
    description: "Text-to-music plus source clip variation, inpaint, and continuation.",
    ready: aceReady,
    installing: status.installInProgress && activeInstallId === ACE_STEP_MODEL_ID,
    failed: failed && activeInstallId === ACE_STEP_MODEL_ID,
    compatible: Boolean(aceReady || (aceStatus?.compatible ?? audioCompatible)),
    disabledReason: aceStatus?.blockReason || audio.blockReason || "This machine does not meet the GPU/RAM requirement.",
    primaryAction: "Install ACE-Step",
    featureId: "audioGeneration",
    modelId: ACE_STEP_MODEL_ID,
  };

  const stableReady = aiModelReadiness(status, STABLE_AUDIO_3_MODEL_ID).installed;
  const stableCompatible = Boolean(stableReady || stableStatus?.compatible !== false);
  const stableItem: Omit<SetupCatalogItem, "state"> = {
    id: STABLE_AUDIO_3_MODEL_ID,
    kind: "model",
    label: "Stable Audio 3 Medium",
    shortLabel: "Stable Audio",
    description: "Diffusers text-to-audio, source variation, selected-range replacement and continuation.",
    ready: stableReady,
    installing: status.installInProgress && activeInstallId === STABLE_AUDIO_3_MODEL_ID,
    failed: failed && activeInstallId === STABLE_AUDIO_3_MODEL_ID,
    compatible: stableCompatible,
    disabledReason: stableStatus?.blockReason || audio.blockReason || "This machine does not meet the GPU/RAM requirement.",
    primaryAction: "Download and Set Up",
    featureId: "audioGeneration",
    modelId: STABLE_AUDIO_3_MODEL_ID,
  };

  const miniStatus = status.musicModels?.[MINIMAX_MUSIC_3_MODEL_ID];
  const miniItem: Omit<SetupCatalogItem, "state"> = {
    ...stableItem, id: MINIMAX_MUSIC_3_MODEL_ID, modelId: MINIMAX_MUSIC_3_MODEL_ID,
    label: "MiniMax Music 3", shortLabel: "MiniMax",
    description: "Lyrics and structured songs through Modular Diffusers. No source-audio editing.",
    ready: aiModelReadiness(status, MINIMAX_MUSIC_3_MODEL_ID).installed, compatible: miniStatus?.compatible ?? true,
    disabledReason: miniStatus?.blockReason ?? "",
    installing: status.installInProgress && activeInstallId === MINIMAX_MUSIC_3_MODEL_ID,
    failed: failed && activeInstallId === MINIMAX_MUSIC_3_MODEL_ID,
  };
  const [flashState, statusText] = flashCatalogStatus(flash);
  const flashItem: Omit<SetupCatalogItem, "state"> = {
    id: ACE_MUSIC_FLASH_MODEL_ID, modelId: ACE_MUSIC_FLASH_MODEL_ID, kind: "model",
    label: "ACE Music V1 Flash", shortLabel: "Flash",
    description: "Set up Flash for instrumentals and vocal songs, or connect to a local ACE Music app.",
    ready: flashState === "ready", installing: flashState === "installing", failed: flashState === "failed",
    compatible: true, disabledReason: "", statusText,
  };
  return [stemItem, aceItem, flashItem, stableItem, miniItem].map((item) => {
    if (item.id === ACE_MUSIC_FLASH_MODEL_ID) return { ...item, state: flashState };
    const runtime = audioRuntimeSetup(status, item.modelId);
    if (runtime) {
      item.runtime = runtime;
      item.compatible = !runtime.unsupported;
      if (runtime.unsupported && runtime.message) item.disabledReason = runtime.message;
    }
    if (!item.compatible && /web preview|in the desktop app/i.test(item.disabledReason)) {
      item.disabledReason = "Open the desktop app to check your hardware and install this model.";
      item.statusText = "Desktop app required";
    } else if (!item.compatible && !item.ready && !runtime?.unsupported &&
      (/(?:could not be|was not) detected/i.test(item.disabledReason)
        || (item.id === ACE_STEP_MODEL_ID && !aceStatus && !status.features?.audioGeneration &&
            (!status.hardware?.systemRamMb || (status.hardware.systemRamMb >= 16384 && !status.hardware.gpuMemoryDetected))))) {
      item.disabledReason = "OpenStudio could not confirm the required hardware. Recheck local AI after the driver and device are available.";
      item.statusText = "Check hardware";
    }
    return { ...item, state: buildCatalogState(item) };
  });
}

function statusLabel(item: SetupCatalogItem) {
  if (item.statusText) return item.statusText;
  switch (item.state) {
    case "ready":
      return "Ready";
    case "checking":
      return "Checking";
    case "installing":
      return "Installing";
    case "failed":
      return item.runtime?.repair ? "Repair needed" : "Needs attention";
    case "blocked":
      return "Unsupported";
    default:
      return "Available";
  }
}

function getPrimaryUsage(item: SetupCatalogItem) {
  if (item.id === "stemSeparation") {
    return FEATURE_COPY.stemSeparation.use;
  }
  if (item.id === ACE_STEP_MODEL_ID) {
    return "Use AI tracks for Text to Music or Lyrics + Style. Right-click audio clips for Variation, Inpaint Selection, and Continue Clip.";
  }
  if (item.id === MINIMAX_MUSIC_3_MODEL_ID) return "Select MiniMax Music 3 in an AI track for Lyrics + Style or Structured Song.";
  return "Select Stable Audio 3 in an AI track for Text to Audio, or choose it inside the clip generation modal for source-audio workflows.";
}

const setupJobs = new Set(["hubModelSetup", "speechStockSetup", "speechCloneSetup", "speechCloneUninstall",
  "speechDesignSetup", "speechCloneAsrSetup", "cueTranslationSetup"]);

function ModelJobProgress() {
  const { busy, mode, phase, error } = useProductionJob(useShallow(({ busy, mode, phase, error }) =>
    ({ busy, mode, phase, error })));
  if (!busy || !setupJobs.has(mode)) return null;
  return <div className="flex flex-wrap items-center gap-2 border-b border-daw-border p-3">
    <LoaderCircle size={15} className="animate-spin" />
    <p role="status" className="min-w-0 flex-1 break-words text-sm">{error || phase || "Preparing model…"}</p>
    <Button size="sm" onClick={() => void recheckProductionTask()}>Recheck</Button>
    <Button size="sm" variant="danger" onClick={() => void cancelProductionTask()}>Cancel task</Button>
  </div>;
}

const setupSections = [
  { title: "Stem separation", icon: Scissors, entries: [
    ["stemSeparation", "BS-RoFormer SW", "6 stems"],
    ["deformer", "DeFormer", "12 stems"],
  ] },
  { title: "Music generation", icon: Music2, entries: [
    [ACE_STEP_MODEL_ID, "ACE-Step 1.5 XL Turbo", "Songs and clip editing"],
    [ACE_MUSIC_FLASH_MODEL_ID, "ACE Music V1 Flash", "Local music service"],
    [STABLE_AUDIO_3_MODEL_ID, "Stable Audio 3 Medium", "Audio and variations"],
    [MINIMAX_MUSIC_3_MODEL_ID, "MiniMax Music 3", "Songs from lyrics"],
    ["yue2", "YuE2", "Songs and scores"],
  ] },
  { title: "Speech & voices", icon: Mic, entries: [
    ["stock", voiceSetupLabels.stock, "Built-in voices"],
    ["qwen3-local", voiceSetupLabels["qwen3-local"], "Voice cloning"],
    ["indicf5-local", voiceSetupLabels["indicf5-local"], "Hindi and Bengali"],
    ["banglabox-local", voiceSetupLabels["banglabox-local"], "Bengali"],
    ["voice-design", voiceSetupLabels["voice-design"], "Voices from descriptions"],
  ] },
  { title: "Language", icon: Languages, entries: [
    ["whisper-en", "Whisper", "English"],
    ["whisper-multi", "Whisper", "Spanish and German"],
    ["opus", "OPUS", "English to Spanish"],
    ["m2m100", "M2M100", "Multilingual translation"],
    ["qwen4", "Qwen4", "Dubbing and songwriting"],
  ] },
] as const satisfies ReadonlyArray<{ title: string; icon: typeof Mic; entries: ReadonlyArray<readonly [SetupModel, string, string]> }>;

function SetupNavigation({ catalog, current }: {
  catalog: SetupCatalogItem[];
  current: SetupCatalogItemId | ModelSetupTarget;
}) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return <aside ref={nav} aria-label="AI models" className="min-h-0 overflow-y-auto overscroll-contain border-daw-border bg-daw-dark/60 px-2 pb-3 max-md:max-h-40 max-md:border-b md:border-r">
    {setupSections.map(({ title, icon: Icon, entries }) =>
      <section key={title} aria-label={title}>
        <h3 className="flex items-center gap-2 px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-daw-text-muted">
          <Icon size={14} aria-hidden="true"/>{title}
        </h3>
        {entries.map(([id, name, description]) => {
          const item = catalog.find(entry => entry.id === id);
          const selected = current === id;
          const hint = item && (!item.ready && !item.compatible ? item.disabledReason : statusLabel(item));
          return <button key={id} type="button" data-ai-model={id} aria-pressed={selected}
            aria-label={name + " · " + description} title={hint}
            onClick={() => {
              if (id === "stemSeparation") useDAWStore.getState().openAiToolsSetup(id);
              else if (item?.modelId) useDAWStore.getState().openAiToolsSetup("audioGeneration", item.modelId);
              else openModelSetup(id as ModelSetupTarget);
            }}
            className={"flex min-h-11 w-full items-center gap-2 rounded border px-2 py-1.5 text-left transition-colors " +
              (selected ? "border-daw-accent bg-daw-accent/15 text-daw-text"
                : "border-transparent text-daw-text-secondary hover:bg-daw-hover hover:text-daw-text")}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">{name}</span>
              <span className="block text-[11px] text-daw-text-muted">{description}</span>
            </span>
            {item && ["checking", "installing", "failed"].includes(item.state)
              ? <span className={"h-2 w-2 shrink-0 rounded-full " + statusDotClass(item.state)}/>
              : <ChevronDown size={14} aria-hidden="true" className={"-rotate-90 " + (selected ? "text-daw-accent" : "text-daw-text-muted")}/>}
          </button>;
        })}
      </section>)}
  </aside>;
}

export default function AiToolsSetupModal() {
  const [modelVariant, setModelVariant] = useState<AIModelVariant>("original");
  const {
    showAiToolsSetup,
    aiToolsSetupRequestedFeature,
    aiToolsSetupRequestedModelId,
    aiToolsSetupRequestedModelVariant,
    closeAiToolsSetup,
    installAiTools,
    refreshAiToolsStatus,
    resetAiTools,
    cancelAiToolsInstall,
    aiToolsStatus,
    aiToolsStatusLoading,
  } = useDAWStore(
    useShallow((s) => ({
      showAiToolsSetup: s.showAiToolsSetup,
      aiToolsSetupRequestedFeature: s.aiToolsSetupRequestedFeature,
      aiToolsSetupRequestedModelId: s.aiToolsSetupRequestedModelId,
      aiToolsSetupRequestedModelVariant: s.aiToolsSetupRequestedModelVariant,
      closeAiToolsSetup: s.closeAiToolsSetup,
      installAiTools: s.installAiTools,
      refreshAiToolsStatus: s.refreshAiToolsStatus,
      resetAiTools: s.resetAiTools,
      cancelAiToolsInstall: s.cancelAiToolsInstall,
      aiToolsStatus: s.aiToolsStatus,
      aiToolsStatusLoading: s.aiToolsStatusLoading,
    })),
  );

  // Snapshot the active installer on open. Explicit navigation always wins, and
  // completion while browsing must not move the selection back to the default.
  const [initialTarget] = useState(() => {
    const job = useProductionJob.getState();
    return !aiToolsStatus.installInProgress && job.busy ? job.setupTarget : undefined;
  });
  const [initialItem, setInitialItem] = useState(() =>
    aiToolsStatus.installInProgress ? getActiveInstallModelId(aiToolsStatus) ?? "stemSeparation" : null);
  const modelTarget = aiToolsSetupRequestedFeature === "audioGeneration" || aiToolsSetupRequestedFeature === "stemSeparation"
    ? null : aiToolsSetupRequestedFeature ?? initialTarget;
  const selectedItemId = aiToolsSetupRequestedFeature === "audioGeneration" ? aiToolsSetupRequestedModelId ?? ACE_STEP_MODEL_ID
    : aiToolsSetupRequestedFeature ? "stemSeparation" : initialItem ?? "stemSeparation";
  const [selectedFeatures, setSelectedFeatures] = useState<AiFeatureId[]>([]);
  const [stableAudioLicenseAccepted, setStableAudioLicenseAccepted] = useState(false);
  const [stableAudioSetupError, setStableAudioSetupError] = useState("");
  const [stableAudioSelectedFolder, setStableAudioSelectedFolder] = useState("");
  const [stableAudioSetupBusy, setStableAudioSetupBusy] = useState(false);
  const [huggingFaceToken, setHuggingFaceToken] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [memoryReleasePending, setMemoryReleasePending] = useState(false);
  const [memoryReleaseMessage, setMemoryReleaseMessage] = useState("");
  const [repairMessage, setRepairMessage] = useState("");
  const [cancelPending, setCancelPending] = useState(false);

  useEffect(() => { if (showAiToolsSetup) void refreshAiToolsStatus(true); }, [showAiToolsSetup, refreshAiToolsStatus]);

  useEffect(() => {
    setModelVariant(aiToolsStatus.installInProgress && aiToolsStatus.requestedModelId === selectedItemId
      && aiToolsStatus.requestedModelVariant === "int8" ? "int8"
      : selectedItemId === aiToolsSetupRequestedModelId ? aiToolsSetupRequestedModelVariant : "original");
    setStableAudioLicenseAccepted(false);
    setHuggingFaceToken("");
    setStableAudioSelectedFolder("");
    setStableAudioSetupError("");
    setRepairMessage("");
  }, [modelTarget, selectedItemId, showAiToolsSetup, aiToolsSetupRequestedModelId, aiToolsSetupRequestedModelVariant]);

  const flash = !modelTarget && selectedItemId === ACE_MUSIC_FLASH_MODEL_ID;
  const modelBusy = useProductionJob(s => s.busy);
  const flashManager = useFlashManager(flash && !modelBusy);
  const flashState = flashManager.status?.state;
  useEffect(() => {
    // Flash runs in its own native manager. Use just its first status reply,
    // including an install before the server is owned. Never restart the job.
    if (aiToolsSetupRequestedFeature || initialTarget || initialItem || !flashState) return;
    const active = flashState === "installing" || flashState === "starting" || flashState === "stopping";
    setInitialItem(active ? ACE_MUSIC_FLASH_MODEL_ID : "stemSeparation");
  }, [aiToolsSetupRequestedFeature, initialTarget, initialItem, flashState]);
  const catalog = useMemo(() => buildSetupCatalog(aiToolsStatus, flashManager), [aiToolsStatus, flashManager]);
  const baseSelectedItem = catalog.find((item) => item.id === selectedItemId) ?? catalog[0];
  const int8 = !flash && modelVariant === "int8" && !!baseSelectedItem.modelId;
  const int8Ready = !!(baseSelectedItem.modelId && aiModelReadiness(aiToolsStatus, baseSelectedItem.modelId, "int8").installed);
  const int8Failed = aiToolsStatus.state === "error" && getActiveInstallModelId(aiToolsStatus) === baseSelectedItem.modelId && aiToolsStatus.requestedModelVariant === "int8";
  const selectedItem = int8 ? {
    ...baseSelectedItem, runtime: undefined, ready: int8Ready, state: int8Ready ? "ready" as const : baseSelectedItem.installing ? "installing" as const : int8Failed ? "failed" as const : "available" as const,
    failed: int8Failed,
    compatible: aiToolsStatus.hardware?.gpuBackend?.toLowerCase() === "cuda",
    disabledReason: "The INT8 version currently requires an NVIDIA CUDA GPU.",
    primaryAction: "Download and Prepare INT8",
  } : { ...baseSelectedItem, failed: baseSelectedItem.failed && aiToolsStatus.requestedModelVariant !== "int8" };
  const runtime = selectedItem.runtime;
  const runtimeOnly = runtime?.repair === true;
  const updateAvailable = canUpdateAudioRuntime(aiToolsStatus, selectedItem.modelId, modelVariant);
  const runtimePane = useRef<HTMLElement>(null);
  const licenseRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (runtimePane.current) runtimePane.current.scrollTop = 0;
  }, [modelTarget, selectedItem.id, selectedItem.installing, selectedItem.failed]);
  const installLogPath = aiToolsStatus.detailLogPath;
  const displayActivityLines = (aiToolsStatus.activityLines ?? []).map(sanitizeSetupMessage);
  const activeInstallItem = catalog.find((item) => item.installing && item.id !== ACE_MUSIC_FLASH_MODEL_ID);
  const hasByteProgress = (aiToolsStatus.bytesTotal ?? 0) > 0;
  const bytesRemaining = Math.max(0, (aiToolsStatus.bytesTotal ?? 0) - (aiToolsStatus.bytesDownloaded ?? 0));
  const progressPercent = Math.round(
    hasByteProgress
      ? Math.max(0, Math.min((aiToolsStatus.bytesDownloaded ?? 0) / Math.max(aiToolsStatus.bytesTotal ?? 1, 1), 1)) * 100
      : 0,
  );
  const message = sanitizeSetupMessage(
    aiToolsStatus.error
      || aiToolsStatus.statusWarning
      || aiToolsStatus.message
      || aiToolsStatus.stepLabel
      || "Ready for setup.",
  );
  const isWindowsRuntimeLockFailure =
    IS_WINDOWS &&
    (aiToolsStatus.terminalReason === "runtime_locked_rebuild_failed" ||
      aiToolsStatus.terminalReason === "runtime_rebuild_remove_failed");
  const isReconcilingInstallResult = aiToolsStatus.statusWarningCode === "reconciling_install_state";
  const needsLocalCheck = !int8 && !isDiffusersImportModel(selectedItem.id) && selectedItem.compatible;
  const checking = needsLocalCheck && (aiToolsStatus.state === "checking" || aiToolsStatusLoading);
  const missingPython = needsLocalCheck && aiToolsStatus.state === "pythonMissing";
  const setupBlocked = !selectedItem.compatible || modelBusy || checking || missingPython || runtime?.blocked
    || isReconcilingInstallResult || stableAudioSetupBusy || aiToolsStatus.installInProgress;
  const actionLabel = checking ? "Checking local AI…"
    : runtime?.checking ? "Checking audio runtime…"
    : runtime?.unsupported ? "Unsupported on this Mac"
    : runtimeOnly ? "Repair audio generation runtime"
    : runtime && (runtime.retry || selectedItem.failed) ? "Retry setup"
    : selectedItem.failed ? "Retry selected setup" : selectedItem.primaryAction;

  useEffect(() => {
    if (!showAiToolsSetup) return;
    if (aiToolsSetupRequestedFeature && aiToolsSetupRequestedFeature !== "audioGeneration" && aiToolsSetupRequestedFeature !== "stemSeparation") return;
    setSelectedFeatures(defaultSelectedFeatures(useDAWStore.getState().aiToolsStatus, aiToolsSetupRequestedFeature));
  }, [showAiToolsSetup, aiToolsSetupRequestedFeature, aiToolsSetupRequestedModelId]);

  if (!showAiToolsSetup) return null;

  const handleOpenStableAudioPage = async () => {
    await nativeBridge.openExternalURL(selectedItem.id === MINIMAX_MUSIC_3_MODEL_ID
      ? "https://huggingface.co/MiniMaxAI/MiniMax-Music3" : selectedItem.id === ACE_STEP_MODEL_ID
        ? "https://huggingface.co/ACE-Step/acestep-v15-xl-turbo-diffusers" : STABLE_AUDIO_MODEL_URL);
  };

  const handleOpenInstallLog = async () => {
    if (!installLogPath) return;
    await nativeBridge.revealLocalPath(installLogPath);
  };

  const handleDownloadPython = async () => {
    await nativeBridge.openExternalURL(PYTHON_DOWNLOAD_URL);
  };

  const runStableAudioSetup = async (folder?: string) => {
    if (setupBlocked || useProductionJob.getState().busy) return;
    const repair = (runtimeOnly || updateAvailable) && !folder;
    setStableAudioSetupError("");
    if (!repair && !stableAudioLicenseAccepted) {
      setStableAudioSetupError("Accept the selected model license notices before setup.");
      return;
    }

    setStableAudioSelectedFolder(folder ?? "");
    setStableAudioSetupBusy(true);
    try {
      const result = await installAiTools({
        userConfirmedDownload: true,
        selectedFeatures: ["audioGeneration"],
        requestedFeature: "audioGeneration",
        modelId: selectedItem.modelId ?? STABLE_AUDIO_3_MODEL_ID,
        ...(repair ? { runtimeOnly: true, modelVariant: "original" } : {
          modelVariant,
          stableAudioModelPath: folder,
          huggingFaceToken: folder ? undefined : huggingFaceToken.trim() || undefined,
          stableAudioLicenseAccepted,
        }),
      });

      if (result?.error) {
        setStableAudioSetupError(sanitizeSetupMessage(result.error));
      } else if (result?.started) {
        setHuggingFaceToken("");
        setStableAudioSetupError("");
        await refreshAiToolsStatus(true);
      } else if (result?.message) {
        setStableAudioSetupError(sanitizeSetupMessage(result.message));
      }
    } catch (error) {
      setStableAudioSetupError(error instanceof Error ? sanitizeSetupMessage(error.message) : String(error));
    } finally {
      setStableAudioSetupBusy(false);
    }
  };

  const handleLocalModelImport = async () => {
    setStableAudioSetupError("");
    let folder = "";
    try {
      folder = await nativeBridge.browseForFolder("Select local audio model snapshot");
    } catch (error) {
      setStableAudioSetupError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (folder) await runStableAudioSetup(folder);
  };

  const handleInstallSelected = async () => {
    if (setupBlocked || useProductionJob.getState().busy) return;
    if (int8 || isDiffusersImportModel(selectedItem.id)) {
      await runStableAudioSetup(runtimeOnly ? undefined : stableAudioSelectedFolder || undefined);
      return;
    }

    const feature = selectedItem.featureId ?? "stemSeparation";
    setSelectedFeatures([feature]);
    await installAiTools({
      userConfirmedDownload: true,
      selectedFeatures: [feature],
      requestedFeature: feature,
      ...(selectedItem.modelId === ACE_STEP_MODEL_ID ? { modelId: ACE_STEP_MODEL_ID } : {}),
    });
  };

  const handleReset = async () => {
    await resetAiTools();
  };

  const handleRepairStems = async () => {
    const result = await installAiTools({ userConfirmedDownload: true, repairRuntime: true,
      selectedFeatures: ["stemSeparation"], requestedFeature: "stemSeparation" });
    setRepairMessage(result?.error ?? result?.message ?? "");
  };

  const handlePrepareCompiler = async () => {
    setStableAudioSetupError("");
    const result = await installAiTools({ userConfirmedDownload: true, prepareOptimization: "compile", repairRuntime: true,
      selectedFeatures: ["audioGeneration"], requestedFeature: "audioGeneration",
      modelId: STABLE_AUDIO_3_MODEL_ID, modelVariant: "original" });
    setRepairMessage(result?.error ?? result?.message ?? "");
  };

  const handleReleaseMemory = async () => {
    setMemoryReleasePending(true);
    try {
      const result = await nativeBridge.releaseIdleAIMemory();
      setMemoryReleaseMessage(result.success
        ? result.released ? "Idle AI memory released. The model will reload when needed." : "No idle AI worker was using memory."
        : result.error ?? "AI memory could not be released.");
      await refreshAiToolsStatus();
    } catch (error) {
      setMemoryReleaseMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setMemoryReleasePending(false);
    }
  };

  const renderReadyPane = () => (
    <div className="space-y-4">
      <div className="rounded border border-green-700/40 bg-green-950/20 p-4">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="text-green-400" size={22} />
          <div>
            <p className="text-sm font-semibold text-green-300">Ready to use</p>
            <p className="mt-1 text-xs leading-5 text-daw-text-secondary">{selectedItem.label} is installed and available.</p>
          </div>
        </div>
      </div>
      {updateAvailable && <div className="rounded border border-daw-border p-4">
        <p className="text-sm leading-6 text-daw-text-secondary">
          Stable Audio and MiniMax share an optional runtime update. The download takes several GB.
          Your model files stay in place. The same seed may produce different audio.
        </p>
        <Button className="mt-2" size="sm" disabled={setupBlocked} onClick={() => void runStableAudioSetup()}>
          Update audio generation runtime
        </Button>
        {stableAudioSetupError && <p role="alert" className="mt-2 break-words text-sm text-red-300">{stableAudioSetupError}</p>}
      </div>}
      <div className="rounded border border-neutral-800 bg-neutral-950/60 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-daw-text-muted">Where to use it</p>
        <p className="mt-2 text-sm leading-6 text-daw-text">{getPrimaryUsage(selectedItem)}</p>
      </div>
    </div>
  );

  const renderBlockedPane = () => {
    if (selectedItem.statusText === "Check hardware" || selectedItem.statusText === "Desktop app required" || int8) {
      return <p className="rounded border border-daw-border p-4 text-sm leading-6 text-daw-text-secondary">
        {selectedItem.disabledReason}
      </p>;
    }
    return <div className="flex items-start gap-3 rounded border border-yellow-700/40 bg-yellow-950/20 p-4">
      <AlertTriangle className="mt-0.5 shrink-0 text-yellow-300" size={22} />
      <div>
        <p className="text-sm font-semibold text-yellow-200">Hardware not supported</p>
        <p className="mt-1 text-sm leading-6 text-daw-text-secondary">{selectedItem.disabledReason}</p>
      </div>
    </div>;
  };

  const renderInstallProgress = () => (
    <section aria-label="Setup progress" className="max-h-[35dvh] shrink-0 overflow-y-auto border-b border-daw-border bg-daw-accent/5 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-daw-text">
          <LoaderCircle size={16} aria-hidden="true" className="shrink-0 animate-spin text-daw-accent motion-reduce:animate-none" />
          <span className="break-words">Setting up {activeInstallItem?.label ?? "AI Tools"}{aiToolsStatus.requestedModelVariant === "int8" ? " - INT8" : ""}</span>
        </div>
        <span className="text-xs tabular-nums text-daw-text-muted">Elapsed {formatElapsed(aiToolsStatus.elapsedMs)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-2 text-xs">
        <p role="status" className="min-w-0 break-words text-daw-text-secondary">
          {compactPhaseLabel(aiToolsStatus.stepLabel || aiToolsStatus.state)}
        </p>
        <span className="shrink-0 tabular-nums text-daw-text">{hasByteProgress ? `${progressPercent}% downloaded` : "In progress"}</span>
      </div>
      <progress aria-label="AI setup progress" max={100} value={hasByteProgress ? progressPercent : undefined}
        className="ai-setup-progress mt-2 block h-2 w-full" />
      {hasByteProgress ? (
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
          {[
            ["Downloaded", formatBytes(aiToolsStatus.bytesDownloaded)],
            ["Remaining", formatBytes(bytesRemaining)],
            ["Download size", formatBytes(aiToolsStatus.bytesTotal)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-daw-text-muted">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums text-daw-text">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {hasByteProgress && (aiToolsStatus.bytesCached ?? 0) > 0 ? (
        <p className="mt-2 text-xs text-daw-text-muted">Includes {formatBytes(aiToolsStatus.bytesCached)} reused from cache.</p>
      ) : null}
      <p className="mt-2 text-xs leading-5 text-daw-text-muted">
        {!activeInstallItem?.runtime && !aiToolsStatus.setupProgressVersion && !hasByteProgress
          ? "Restart OpenStudio to enable detailed setup progress. Closing the app interrupts setup; completed cached files can be reused on retry."
          : aiToolsStatus.statusWarning || (aiToolsStatus.downloadHint ? sanitizeSetupMessage(aiToolsStatus.downloadHint) : "Setup is working. You can close this panel and return using the AI button.")}
      </p>
    </section>
  );

  const renderModelDownload = () => (
    <>
      <div className="rounded border border-neutral-800 bg-neutral-950/60 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-daw-text-muted">Download from Hugging Face</p>
        <p className="mt-2 text-sm leading-6 text-daw-text-secondary">
          {selectedItem.id === STABLE_AUDIO_3_MODEL_ID
            ? "OpenStudio downloads Stable Audio 3 Medium and prepares it for generation automatically. Setup needs extra disk space for conversion and can take several minutes."
            : selectedItem.id === ACE_STEP_MODEL_ID ? "OpenStudio prepares an INT8 copy of the official ACE-Step model, reusing cached weights when available."
            : "OpenStudio downloads the MiniMax Music 3 components needed for generation. This is a large download and requires substantial system RAM; CPU offload reduces GPU memory use."}
        </p>
        <p className="mt-2 text-sm leading-6 text-daw-text-secondary">
          {selectedItem.id === STABLE_AUDIO_3_MODEL_ID
            ? "First request access on the Hugging Face model page and accept the Stability AI and Gemma terms. Once access is approved, use a read token from the same account below."
            : "Review the model license on Hugging Face before downloading. A token is optional for public models."}
        </p>
        <Button className="mt-3" variant="secondary" size="sm" onClick={() => void handleOpenStableAudioPage()} icon={<ExternalLink size={14} />}>
          Open Hugging Face Model Page
        </Button>
      </div>

      <div className="rounded border border-neutral-800 bg-neutral-950/60 p-4">
        <label className="block text-sm text-daw-text" htmlFor="ai-hugging-face-token">Hugging Face read token (optional)</label>
        <input id="ai-hugging-face-token" type="password" autoComplete="off" spellCheck={false}
          value={huggingFaceToken} onChange={(event) => setHuggingFaceToken(event.target.value)}
          className="mt-2 w-full rounded border border-neutral-700 bg-daw-dark px-3 py-2 text-sm text-daw-text focus-visible:outline-2 focus-visible:outline-daw-accent"
          aria-describedby="ai-hugging-face-token-help" />
        <p id="ai-hugging-face-token-help" className="mt-2 text-xs leading-5 text-daw-text-muted">
          Used only for this setup, without saving the token. Leave blank to use your existing Hugging Face login or HF_TOKEN environment variable.
        </p>
        <Button className="mt-2" variant="ghost" size="sm" onClick={() => void nativeBridge.openExternalURL("https://huggingface.co/settings/tokens")} icon={<ExternalLink size={14} />}>
          Get a Read Token
        </Button>
      </div>

    </>
  );

  const renderModelConsentAndImport = () => (
    <>
      <label className="flex items-start gap-3 rounded border border-neutral-800 bg-neutral-950/60 p-3">
        <Checkbox ref={licenseRef} checked={stableAudioLicenseAccepted} onChange={(event) => setStableAudioLicenseAccepted(event.target.checked)} />
        <span className="text-xs leading-5 text-daw-text-secondary">
          {selectedItem.id === STABLE_AUDIO_3_MODEL_ID
            ? "I have read and accepted the Stability AI and Gemma model licenses."
            : selectedItem.id === ACE_STEP_MODEL_ID ? "I have read and accepted the ACE-Step model license."
            : "I have read and accepted the MiniMax Music 3 model license."}
        </span>
      </label>

      <div className="rounded border border-neutral-800 bg-neutral-950/60 p-4">
        <p className="text-sm text-daw-text-secondary">{runtimeOnly
          ? "To replace this model with a local copy, accept its license and choose the model folder."
          : "Already downloaded this model? You can import a local folder instead."}</p>
        <Button className="mt-2" variant="secondary" size="sm" onClick={() => void handleLocalModelImport()}
          disabled={setupBlocked || !stableAudioLicenseAccepted} icon={<FolderOpen size={14} />}>
          Import Local Model
        </Button>
      </div>

      {stableAudioSelectedFolder ? (
        <div className="rounded border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-xs text-daw-text-secondary">
          Selected folder: <span className="text-daw-text">{stableAudioSelectedFolder}</span>
        </div>
      ) : null}

    </>
  );

  const renderStableAudioPane = () => (
    <div className="space-y-4">
      {runtimeOnly ? (
        <>
          <div className="rounded border border-daw-accent/50 bg-daw-accent/5 p-4">
            <p className="text-sm font-semibold text-daw-text">Keep the installed model</p>
            <p className="mt-1 text-sm leading-6 text-daw-text-secondary">
              OpenStudio will download and verify only the shared runtime for Stable Audio and MiniMax.
              Your model files and projects stay in place. No Hugging Face token is needed.
            </p>
          </div>
          <details className="rounded border border-daw-border p-3">
            <summary className="cursor-pointer text-sm font-medium">Import a different local model copy</summary>
            <div className="mt-3 space-y-3">{renderModelConsentAndImport()}</div>
          </details>
        </>
      ) : (
        <>
          {runtime && !runtime.healthy && (
            <p className="text-sm leading-6 text-daw-text-secondary">
              OpenStudio will prepare the shared audio runtime and reuse completed downloads.
              Existing model files and projects stay in place.
            </p>
          )}
          {renderModelDownload()}
          {renderModelConsentAndImport()}
        </>
      )}
      {stableAudioSetupError && (!selectedItem.failed || message !== stableAudioSetupError) ? (
        <div role="alert" className="break-words rounded border border-red-700/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {stableAudioSetupError}
        </div>
      ) : null}
    </div>
  );

  const renderInstallPane = () => {
    if (runtime?.blocked) return null;
    if (!selectedItem.compatible) return renderBlockedPane();
    if (int8 || isDiffusersImportModel(selectedItem.id)) return renderStableAudioPane();

    return (
      <div className="space-y-4">
        {aiToolsStatus.requiresExternalPython && !aiToolsStatus.pythonDetected ? (
          <div className="rounded border border-yellow-700/40 bg-yellow-950/20 p-4">
            <p className="text-sm font-semibold text-yellow-200">Python is required</p>
            <p className="mt-1 text-xs leading-5 text-daw-text-secondary">
              This dev fallback path needs {IS_WINDOWS ? "Python 3.11" : "Python 3.10 through 3.12"} before setup can continue.
            </p>
            <Button className="mt-3" variant="secondary" size="sm" onClick={() => void handleDownloadPython()} icon={<ExternalLink size={14} />}>
              Download Python
            </Button>
          </div>
        ) : null}
        {isWindowsRuntimeLockFailure ? (
          <div className="rounded border border-yellow-700/40 bg-yellow-950/20 p-4">
            <p className="text-sm font-semibold text-yellow-200">Runtime file was locked</p>
            <p className="mt-1 text-xs leading-5 text-daw-text-secondary">
              OpenStudio attempted a runtime-only rebuild. Retry keeps the downloaded stem models and ACE-Step Diffusers cache in place. Reset AI Tools performs a full cleanup.
            </p>
          </div>
        ) : null}
      </div>
    );
  };

  const renderDetails = () => {
    if (!detailsOpen) return null;
    return (
      <div className="rounded border border-neutral-800 bg-black/70 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-neutral-500">Installer details</p>
          {installLogPath ? (
            <Button variant="ghost" size="sm" onClick={() => void handleOpenInstallLog()}>
              Open Install Log
            </Button>
          ) : null}
        </div>
        <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-[11px] leading-5 text-green-300">
          {(displayActivityLines.length > 0 ? displayActivityLines : [message]).map((line, index) => (
            <div key={`${index}-${line}`} className="break-words">
              {line}
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-daw-text-muted">
          Selected features: {selectedFeatures.length > 0 ? selectedFeatures.join(", ") : "none"}
        </p>
        {installLogPath ? (
          <p className="mt-2 break-all text-[11px] text-daw-text-muted">Log: {installLogPath}</p>
        ) : null}
      </div>
    );
  };

  const setupFailure = aiToolsStatus.state === "error" && selectedItem.failed
    && !runtime?.blocked && (
      <div role="alert" className="rounded border border-red-700 bg-red-950 p-4 text-red-100">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 shrink-0 text-red-300" size={20} />
          <div className="min-w-0 break-words">
            <p className="text-sm font-semibold text-red-200">Setup needs attention</p>
            <p className="mt-1 text-sm leading-6 text-red-100/80">{message}</p>
            <p className="mt-2 text-xs leading-5 text-red-100">{aiSetupFailureGuidance(message, aiToolsStatus.errorCode)}</p>
          </div>
        </div>
      </div>
    );

  return (
    <Modal isOpen={showAiToolsSetup} onClose={closeAiToolsSetup} size="workspace" title="AI Tools Setup" fullHeight className="h-[min(780px,90dvh)]">
      {repairMessage && <p role="status" aria-label="AI runtime repair" className="mx-4 mb-3 text-sm text-daw-text">{repairMessage}</p>}
      {aiToolsStatus.installInProgress ? renderInstallProgress() : null}
      <ModelJobProgress />
      <div className="grid min-h-48 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[272px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
        <SetupNavigation catalog={catalog} current={modelTarget ?? selectedItem.id} />
        <main ref={runtimePane} className="min-w-0 space-y-4 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] p-5">
          {modelTarget ? (isHubModel(modelTarget)
            ? <HubModelSetup key={modelTarget} model={modelTarget} />
            : isVoiceSetup(modelTarget)
            ? <AiVoiceSetup key={modelTarget} target={modelTarget} />
            : <AiLanguageSetup key={modelTarget} target={modelTarget} />) : <>
            <AIModelHeading model={selectedItem.modelId ?? "stemSeparation"} title={selectedItem.label}
              description={selectedItem.description} variant={int8 ? "int8" : "original"}
              badge={!flash && <AISetupBadge state={selectedItem.state} label={statusLabel(selectedItem)}/>}/>
            {aiToolsStatus.state === "cancelled" && getActiveInstallModelId(aiToolsStatus) === selectedItem.id &&
              <p role="status" className="text-sm text-daw-text-secondary">Setup cancelled. You can retry when you are ready.</p>}
            {flash ? <AceFlashPanel manager={flashManager} setupBusy={modelBusy || aiToolsStatus.installInProgress} /> : <>
            {runtime && setupFailure}
            {selectedItem.modelId && !runtime ? <AIModelVariantSelector modelId={selectedItem.modelId} value={modelVariant}
              status={aiToolsStatus} onChange={setModelVariant} disabled={aiToolsStatus.installInProgress} setup /> : null}
            {selectedItem.modelId && !(runtime && selectedItem.installing) ? <AIReadinessPanel modelId={selectedItem.modelId} variant={modelVariant} status={aiToolsStatus} /> : null}
            {selectedItem.modelId && !runtime ? <AIExecutionOptions modelId={selectedItem.modelId} variant={modelVariant}
                status={aiToolsStatus} disabled={modelBusy || aiToolsStatus.installInProgress} onPrepareCompiler={() => void handlePrepareCompiler()} /> : null}

            {IS_WINDOWS && !runtime && <AIStorageEstimate modelId={selectedItem.modelId} variant={modelVariant} status={aiToolsStatus} />}
            {aiToolsStatus.installInProgress
              ? <div className="space-y-3 rounded border border-daw-border bg-daw-dark/50 p-4">
                  <p className="text-sm leading-6 text-daw-text-secondary">
                    {selectedItem.installing && runtime
                      ? "Keep OpenStudio open. Setup checks each component before marking it ready."
                      : selectedItem.installing
                      ? "Setup will download, prepare, and check the model before marking it ready. Keep OpenStudio open while it finishes."
                      : "Another setup is running. Its progress stays visible above while you browse the available tools."}
                  </p>
                  <Button variant="ghost" size="sm" onClick={() => setDetailsOpen((value) => !value)} icon={<ChevronDown size={14} />} aria-expanded={detailsOpen} aria-label={detailsOpen ? "Hide details" : "Show details"}>
                    {detailsOpen ? "Hide details" : "Show details"}
                  </Button>
                </div>
              : selectedItem.ready
                ? renderReadyPane()
                : renderInstallPane()}

            {!runtime && setupFailure}

            {!modelBusy && !aiToolsStatus.installInProgress && <details className="rounded border border-daw-border p-3">
              <summary className="cursor-pointer text-sm font-medium">Maintenance and diagnostics</summary>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void handleReleaseMemory()} disabled={memoryReleasePending}>{memoryReleasePending ? "Releasing memory..." : "Release idle AI memory"}</Button>
                {selectedItem.featureId === "stemSeparation" && <Button size="sm" onClick={() => void handleRepairStems()} title="Schedule repair for the next launch. Your downloaded models are kept.">Repair Stem Separation</Button>}
                <Button size="sm" onClick={() => setDetailsOpen(value => !value)} aria-expanded={detailsOpen}>{detailsOpen ? "Hide details" : "Show details"}</Button>
                <Button size="sm" variant="ghost" onClick={() => void handleReset()} icon={<RotateCcw size={14} />}>Reset AI Tools</Button>
              </div>
            </details>}
            {renderDetails()}
            {memoryReleaseMessage && <p role="status" className="break-words text-sm text-daw-text-secondary">{memoryReleaseMessage}</p>}
            </>}
          </>}
        </main>
      </div>
      <ModalFooter className="flex-wrap justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={closeAiToolsSetup}>
            Close
          </Button>
          {(modelTarget || !selectedItem.modelId || flash) && <Button size="sm" disabled={aiToolsStatusLoading || modelBusy || aiToolsStatus.installInProgress} onClick={() => {
            if (modelTarget) modelSetupChanged();
            void refreshAiToolsStatus(true);
          }}>{aiToolsStatusLoading ? "Checking local AI…" : "Recheck local AI"}</Button>}
          {!modelTarget && installLogPath && !flash ? (
            <Button variant="ghost" onClick={() => void handleOpenInstallLog()} icon={<Info size={14} />}>
              Open Install Log
            </Button>
          ) : null}
        </div>
        {!modelTarget && runtime && !runtimeOnly && !runtime.blocked && !selectedItem.ready && !stableAudioLicenseAccepted && !aiToolsStatus.installInProgress && (
          <Button size="sm" variant="ghost" onClick={() => licenseRef.current?.focus()}>
            Review model license
          </Button>
        )}
        {aiToolsStatus.installInProgress ? (
          <Button variant="danger" disabled={cancelPending} onClick={() => { setCancelPending(true); void cancelAiToolsInstall().finally(() => setCancelPending(false)); }}>
            {cancelPending ? "Cancelling setup…" : "Cancel Setup"}
          </Button>
        ) : modelTarget || flash ? null : selectedItem.ready ? (
          <Button variant="primary" onClick={closeAiToolsSetup} icon={<CheckCircle2 size={15} />}>
            Continue
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => void handleInstallSelected()}
            disabled={setupBlocked || (!runtimeOnly && (int8 || isDiffusersImportModel(selectedItem.id)) && !stableAudioLicenseAccepted)}
            icon={runtimeOnly ? <RotateCcw size={15} /> : runtime?.blocked ? undefined : <Download size={15} />}
          >
            {actionLabel}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}

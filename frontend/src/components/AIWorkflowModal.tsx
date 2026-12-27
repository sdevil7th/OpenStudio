import { aiFailureGuidance, aiModelReadiness } from "../utils/aiReadiness";
import { AIReadinessPanel } from "./AIReadinessPanel";
import { AIModelVariantSelector } from "./AIModelVariantSelector";
import { AIGenerationProgressBar, formatGenerationStageProgress } from "./AIGenerationProgressBar";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Settings2, Sparkles } from "lucide-react";
import { type AiFeatureId, type AiToolsStatus } from "../services/NativeBridge";
import { useDAWStore, type Track } from "../store/useDAWStore";
import {
  ACE_MUSIC_FLASH_MODEL_ID,
  AI_MUSIC_MODELS,
  AI_WORKFLOW_SECTION_LABELS,
  type AIWorkflowParam,
  type AiMusicModelId,
  type AIWorkflowSection,
  getAIWorkflow,
  getAIWorkflowsForSurface,
  getAiMusicModel,
  mergeWorkflowParams,
  resolveAiMusicModelId,
} from "../data/aiWorkflows";
import {
  Button,
  Checkbox,
  Input,
  Modal,
  ModalContent,
  ModalFooter,
  Select,
  Textarea,
} from "./ui";
import { NumericWorkflowParamField } from "./AIWorkflowParamField";
import { AIGenerationHardwareCheck } from "./AIGenerationHardwareCheck";
import { ArrangementGenerationControls, useArrangementGenerationPreview } from "./ArrangementGenerationControls";
import { AceFlashAttribution, AceFlashConnection, type FlashReadiness } from "./AceFlashConnection";
import { AceFlashPreview } from "./AceFlashPreview";
import { AceFlashSongEditor } from "./AceFlashSongEditor";
import { flashSongProblem } from "../utils/aceFlashSong";
import { YuE2SongEditor } from "./YuE2SongEditor";
import { getProjectActivation } from "../utils/projectLifetime";

const flashHints: Record<FlashReadiness, string> = {
  checking: "Checking the local connection…",
  loading: "Waiting for Flash to load…",
  offline: "Check Flash setup above.",
  license: "Review and accept the Flash license above to generate.",
  ready: "",
  autostart: "",
};

interface AIWorkflowModalProps {
  track: Track;
  aiToolsStatus: AiToolsStatus;
  isOpen: boolean;
  onClose: () => void;
  onGenerate: () => void | Promise<void>;
  onCancel: () => void | Promise<void>;
  onOpenAiToolsSetup: (requestedFeature?: AiFeatureId, modelId?: AiMusicModelId, variant?: "original" | "int8") => void;
  onModelChange: (modelId: AiMusicModelId) => void;
  onWorkflowChange: (workflowId: string) => void;
  onParamsChange: (params: Record<string, unknown>) => void;
  onBeginParamsEdit?: () => void;
  onCommitParamsEdit?: () => void;
}

const SECTION_ORDER: AIWorkflowSection[] = [
  "prompt",
  "source",
  "music",
  "sampling",
  "generation",
  "advanced",
];

const ADVANCED_SECTIONS = new Set<AIWorkflowSection>([
  "sampling",
  "generation",
  "advanced",
]);


function formatPhaseLabel(phase?: string) {
  if (!phase) {
    return "Preparing";
  }

  return phase
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatElapsedLabel(elapsedMs?: number) {
  if (!elapsedMs || elapsedMs <= 0) {
    return "";
  }

  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s elapsed` : `${seconds}s elapsed`;
}

function formatRuntimeProfileLabel(profile?: string) {
  switch (profile) {
    case "ace-diffusers":
      return "ACE-Step Diffusers";
    default:
      return profile ? formatPhaseLabel(profile) : "";
  }
}

function formatLmModelLabel(lmModel?: string) {
  if (!lmModel) {
    return "";
  }
  if (lmModel === "auto") {
    return "Auto LM";
  }
  return lmModel;
}

function formatSessionModeLabel(sessionMode?: string) {
  switch (sessionMode) {
    case "persistent":
      return "Persistent session";
    case "oneshot-fallback":
      return "One-shot fallback";
    case "oneshot":
      return "One-shot";
    default:
      return sessionMode ? formatPhaseLabel(sessionMode) : "";
  }
}

function formatOptionLabel(paramKey: string, option: string) {
  if (paramKey === "runtimeProfile") {
    return formatRuntimeProfileLabel(option);
  }
  return option;
}


function getDetailChips(track: Track) {
  return [
    track.aiGenerationBackend ? track.aiGenerationBackend.toUpperCase() : "",
    track.aiGenerationRunMode ? track.aiGenerationRunMode.toUpperCase() : "",
    formatSessionModeLabel(track.aiGenerationSessionMode),
    formatRuntimeProfileLabel(track.aiGenerationRuntimeProfile),
    formatLmModelLabel(track.aiGenerationLmModel),
  ].filter(Boolean);
}

export function AIWorkflowModal({
  track,
  aiToolsStatus,
  isOpen,
  onClose,
  onGenerate,
  onCancel,
  onOpenAiToolsSetup,
  onModelChange,
  onWorkflowChange,
  onParamsChange,
  onBeginParamsEdit,
  onCommitParamsEdit,
}: AIWorkflowModalProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [flashStatus, setFlashStatus] = useState<FlashReadiness>("checking");
  const [showYuE2, setShowYuE2] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const wasBusyRef = useRef(false);
  const modelId = resolveAiMusicModelId(track.aiMusicModelId);
  const model = getAiMusicModel(modelId);
  const workflow = getAIWorkflow(track.aiWorkflow, modelId, "ai-track");
  const workflows = getAIWorkflowsForSurface("ai-track", modelId);
  const params = useMemo(
    () => mergeWorkflowParams(workflow.id, track.aiWorkflowParams, modelId),
    [modelId, track.aiWorkflowParams, workflow.id],
  );
  const isBusy =
    track.aiGenerationState === "loading"
    || track.aiGenerationState === "generating";
  const arrangement = useArrangementGenerationPreview(params, modelId);
  const flash = modelId === ACE_MUSIC_FLASH_MODEL_ID;
  const flashProblem = flash && !isBusy ? arrangement.error || flashSongProblem(workflow.id, arrangement.params) : "";
  const readiness = flash ? null : aiModelReadiness(aiToolsStatus, modelId, params.modelVariant === "int8" ? "int8" : "original");
  const isMusicGenerationReady = flash ? (flashStatus === "ready" || flashStatus === "autostart") && !aiToolsStatus.installInProgress : !!readiness?.ready;
  const musicGenerationBlockedMessage = readiness?.message;
  const canSubmitGeneration =
    workflow.available !== false && isMusicGenerationReady && !isBusy && !arrangement.error && !flashProblem;

  const paramsBySection = useMemo(() => {
    return SECTION_ORDER.map((section) => ({
      section,
      params: workflow.params.filter((param) => param.section === section),
    })).filter((group) => group.params.length > 0);
  }, [workflow.params]);

  const primaryParamGroups = paramsBySection.filter((group) => !ADVANCED_SECTIONS.has(group.section));
  const advancedParamGroups = paramsBySection.filter((group) => ADVANCED_SECTIONS.has(group.section));
  const advancedControlCount = advancedParamGroups.reduce((count, group) => count + group.params.length, 0);
  const detailChips = getDetailChips(track);
  const hasErrorDetails = Boolean(
    track.aiGenerationPhase
    || track.aiGenerationSessionMode
    || track.aiGenerationWorkerExitCode
    || track.aiGenerationStatusNote
    || track.aiGenerationLastStderrLine
    || track.aiGenerationLastStdoutLine,
  );
  const runningDetails = detailChips.length > 0;

  const handleParamChange = (key: string, value: unknown) => {
    const nextParams = {
      ...params,
      [key]: value,
    };
    onParamsChange(nextParams);
  };

  const scrollStatusIntoView = () => {
    contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    if (isBusy && !wasBusyRef.current) {
      scrollStatusIntoView();
    }
    wasBusyRef.current = isBusy;
  }, [isBusy]);

  const handleGenerateClick = async () => {
    scrollStatusIntoView();
    try { await onGenerate(); }
    catch (error) { useDAWStore.getState().showToast(error instanceof Error ? error.message : String(error), "error"); }
  };

  const renderParam = (param: AIWorkflowParam) => {
    if ((arrangement.context?.musical && ["bpm", "timesignature", "keyscale"].includes(param.key))
      || (arrangement.context?.bounded && param.key === "duration")) return null;
    const value = params[param.key];

    if (param.type === "textarea") {
      return (
        <Textarea
          key={param.key}
          label={param.label}
          value={String(value ?? "")}
          onChange={(event) => handleParamChange(param.key, event.target.value)}
          placeholder={param.placeholder}
          rows={param.key === "lyrics" ? 10 : 6}
          fullWidth
        />
      );
    }

    if (param.type === "slider" || (param.type === "number" && param.min !== undefined && param.max !== undefined)) {
      return (
        <NumericWorkflowParamField
          key={param.key}
          param={param}
          value={value}
          onChange={(nextValue) => handleParamChange(param.key, nextValue)}
          onBeginEdit={onBeginParamsEdit}
          onCommitEdit={onCommitParamsEdit}
        />
      );
    }

    if (param.type === "text" || param.type === "number") {
      return (
        <Input
          key={param.key}
          label={param.label}
          type={param.type === "number" ? "number" : "text"}
          value={String(value ?? "")}
          onChange={(event) =>
            handleParamChange(
              param.key,
              param.type === "number" ? Number(event.target.value) : event.target.value,
            )
          }
          placeholder={param.placeholder}
          size="sm"
          fullWidth
        />
      );
    }

    if (param.type === "toggle") {
      return (
        <label
          key={param.key}
          className="flex items-center justify-between gap-3 rounded border border-neutral-800 bg-neutral-950/70 px-3 py-2.5"
        >
          <span className="text-sm text-daw-text">{param.label}</span>
          <Checkbox
            checked={Boolean(value)}
            onChange={() => handleParamChange(param.key, !Boolean(value))}
          />
        </label>
      );
    }

    return (
      <Select
        key={param.key}
        label={param.label}
        value={String(value ?? "")}
        onChange={(nextValue) => handleParamChange(param.key, String(nextValue))}
        options={(param.options ?? []).map((option) => ({
          value: option,
          label: formatOptionLabel(param.key, option),
        }))}
        size="sm"
        fullWidth
      />
    );
  };

  const renderParamGroup = (group: { section: AIWorkflowSection; params: AIWorkflowParam[] }) => (
    <section
      key={group.section}
      className="rounded border border-neutral-800 bg-neutral-950/50 p-4"
    >
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-daw-text-muted">
        {AI_WORKFLOW_SECTION_LABELS[group.section]}
      </p>
      <div
        className={
          group.section === "prompt"
            ? "space-y-3"
            : "grid grid-cols-1 gap-3 md:grid-cols-2"
        }
      >
        {group.params.map(renderParam)}
      </div>
    </section>
  );

  // The YuE2 editor previews a standalone WAV and adds it on a new audio
  // track. Selecting it must not rewrite the AI track's saved generation recipe.
  const modelPicker = (busy: boolean) => (
    <Select label="Model" disabled={isBusy || busy} value={showYuE2 ? "yue2" : modelId}
      onChange={value => {
        setShowYuE2(value === "yue2");
        if (value !== "yue2" && value !== modelId) onModelChange(resolveAiMusicModelId(String(value)));
      }}
      options={[...AI_MUSIC_MODELS.map(entry => ({ value: entry.id, label: entry.label })),
        { value: "yue2", label: "YuE2 · Songs" }]}
      size={flash || showYuE2 ? "md" : "sm"} fullWidth/>
  );
  if (showYuE2 && isOpen) return <YuE2SongEditor key={getProjectActivation() + "/" + track.id}
    onClose={onClose} modelPicker={modelPicker}/>;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="xl" title="AI Generation" fullHeight={flash}>
      <ModalContent ref={contentRef}>
        <div className="min-w-0 space-y-4" data-qa="ai-workflow-form">
          <section className={flash ? "min-w-0" : "rounded-lg border border-daw-accent/30 bg-daw-accent/5 p-4"}>
            <div className={flash ? "flex min-w-0 flex-wrap items-end gap-3" : "flex min-w-0 flex-col gap-4"}>
              {flash ? <div className="min-w-0 flex-1 basis-44">
                <div className="flex items-center gap-1.5 text-xs text-daw-text-secondary">
                  <Sparkles size={14} aria-hidden /> AI track
                </div>
                <h3 className="truncate text-base font-semibold text-daw-text" title={track.name}>{track.name}</h3>
              </div> : <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-daw-text-muted">
                    <Sparkles size={12} />
                    AI track
                  </span>
                  {isMusicGenerationReady ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-green-700/40 bg-green-950/20 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-green-300">
                      <CheckCircle2 size={12} />
                      Ready
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-3 truncate text-lg font-semibold text-daw-text" title={track.name}>
                  {track.name}
                </h3>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-daw-text-secondary">
                  {workflow.description}
                </p>
              </div>}

              <div className={flash ? "grid min-w-0 flex-1 basis-[28rem] gap-3 sm:grid-cols-2" : "grid min-w-0 gap-3 sm:grid-cols-2"}>
                {modelPicker(false)}
                <Select
                  label="Workflow"
                  disabled={isBusy}
                  value={workflow.id}
                  onChange={(value) => onWorkflowChange(String(value))}
                  options={workflows.map((entry) => ({
                    value: entry.id,
                    label: entry.label,
                    disabled: entry.available === false,
                  }))}
                  size={flash ? "md" : "sm"}
                  fullWidth
                />
              </div>
            </div>
          </section>

          {model.attribution ? (
            <div className="rounded border border-neutral-800 bg-neutral-950/50 px-4 py-2 text-xs text-daw-text-secondary">
              {model.attribution}
            </div>
          ) : null}

          {workflow.available === false ? (
            <div className="rounded border border-yellow-700/40 bg-yellow-950/30 px-4 py-3 text-sm text-yellow-200">
              {workflow.availabilityNote
                ?? "This workflow is not available in the current OpenStudio build."}
            </div>
          ) : null}

          {flash && !isBusy && isOpen && <AceFlashConnection compact onOpenSetup={() => onOpenAiToolsSetup("audioGeneration", modelId)} setupBusy={aiToolsStatus.installInProgress} onReadyChange={setFlashStatus} />}
          {!flash && !isMusicGenerationReady ? (
            <div className="rounded border border-yellow-700/40 bg-yellow-950/20 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 shrink-0 text-yellow-300" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-yellow-200">{model.shortLabel} needs setup</p>
                  <p className="mt-1 text-sm leading-6 text-daw-text-secondary">
                    {musicGenerationBlockedMessage}
                  </p>
                  <Button
                    className="mt-3"
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenAiToolsSetup("audioGeneration", modelId, params.modelVariant === "int8" ? "int8" : "original")}
                  >
                    Open AI Tools Setup
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {!flash && <>
          <AIModelVariantSelector modelId={modelId} value={params.modelVariant === "int8" ? "int8" : "original"}
            status={aiToolsStatus} disabled={isBusy} onChange={(value) => handleParamChange("modelVariant", value)} />
          <AIReadinessPanel modelId={modelId} variant={params.modelVariant === "int8" ? "int8" : "original"} status={aiToolsStatus}
            onOpenSetup={() => onOpenAiToolsSetup("audioGeneration", modelId, params.modelVariant === "int8" ? "int8" : "original")} />
          <ArrangementGenerationControls params={params} preview={arrangement} onChange={onParamsChange} disabled={isBusy} />
          <AIGenerationHardwareCheck modelId={modelId} workflowId={workflow.id} params={arrangement.params}
            enabled={isOpen && isMusicGenerationReady && !isBusy && !arrangement.error} />
          </>}

          {track.aiGenerationState === "error" && track.aiGenerationError ? (
            <div className="rounded border border-red-700/40 bg-red-950/30 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 shrink-0 text-red-300" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-red-200">Generation failed</p>
                  <p className="mt-1 text-sm leading-6 text-red-100/90">{track.aiGenerationError}</p>
                  <p className="mt-2 text-xs leading-5 text-daw-text-secondary">{flash
                    ? "Check the ACE Music connection above and retry. The local library keeps any saved takes."
                    : aiFailureGuidance(track.aiGenerationError, track.aiGenerationPhase)}</p>
                  {hasErrorDetails ? (
                    <Button
                      className="mt-3"
                      variant="ghost"
                      size="sm"
                      onClick={() => setDetailsOpen((value) => !value)}
                      icon={<ChevronDown size={14} />}
                    >
                      {detailsOpen ? "Hide details" : "Show details"}
                    </Button>
                  ) : null}
                </div>
              </div>
              {detailsOpen && hasErrorDetails ? (
                <div className="mt-3 space-y-1 rounded border border-red-800/40 bg-black/30 p-3 text-xs leading-5 text-red-100/80">
                  {track.aiGenerationPhase ? <p>Last phase: {formatPhaseLabel(track.aiGenerationPhase)}</p> : null}
                  {track.aiGenerationSessionMode ? <p>{formatSessionModeLabel(track.aiGenerationSessionMode)}</p> : null}
                  {track.aiGenerationWorkerExitCode ? <p>Exit code: {track.aiGenerationWorkerExitCode}</p> : null}
                  {track.aiGenerationStatusNote ? <p>{track.aiGenerationStatusNote}</p> : null}
                  {track.aiGenerationLastStderrLine ? <p className="break-all">Last stderr: {track.aiGenerationLastStderrLine}</p> : null}
                  {track.aiGenerationLastStdoutLine ? <p className="break-all">Last stdout: {track.aiGenerationLastStdoutLine}</p> : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {isBusy ? (
            <div className="rounded border border-cyan-800/50 bg-cyan-950/20 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-daw-text">
                    {flash ? track.aiGenerationMessage || "Preparing Flash" : formatPhaseLabel(track.aiGenerationPhase)}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-daw-text-secondary">
                    {flash ? track.aiGenerationPhase === "stopping"
                      ? "Waiting for ACE Music to confirm. No partial take will be inserted."
                      : "You can preview the opening when it’s ready. Only the finished take goes on the timeline."
                      : track.aiGenerationMessage || "Audio generation is running."}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-daw-text-muted">
                  <span className="rounded-full border border-neutral-700 bg-neutral-900/80 px-2 py-1 text-daw-text">
                    {formatGenerationStageProgress(track.aiGenerationPhaseProgress)}
                  </span>
                  {track.aiGenerationElapsedMs ? (
                    <span className="rounded-full border border-neutral-700 bg-neutral-900/80 px-2 py-1 text-daw-text">
                      {formatElapsedLabel(track.aiGenerationElapsedMs)}
                    </span>
                  ) : null}
                </div>
              </div>

              <AIGenerationProgressBar value={track.aiGenerationPhaseProgress} />
              {track.aiGenerationStatusNote ? (
                <p role="status" className="mt-3 text-xs leading-5 text-daw-text-secondary">{track.aiGenerationStatusNote}</p>
              ) : null}
              {runningDetails ? (
                <div className="mt-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDetailsOpen((value) => !value)}
                    icon={<ChevronDown size={14} />}
                  >
                    {detailsOpen ? "Hide details" : "Show details"}
                  </Button>
                  {detailsOpen ? (
                    <div className="mt-3 space-y-2 rounded border border-neutral-800 bg-black/30 p-3">
                      {detailChips.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {detailChips.map((chip) => (
                            <span
                              key={chip}
                              className="rounded-full border border-neutral-700 bg-neutral-900/80 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-daw-text-muted"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {flash && isBusy && <>
            <AceFlashPreview track={track} />
            <ArrangementGenerationControls params={params} preview={arrangement} onChange={onParamsChange} disabled />
          </>}
          {flash && !isBusy && <AceFlashSongEditor workflow={workflow} params={params} arrangement={arrangement}
            onChange={onParamsChange} onBeginEdit={onBeginParamsEdit} onCommitEdit={onCommitParamsEdit} />}
          {!flash && workflow.available !== false ? (
            <div className="space-y-4">
              {primaryParamGroups.map(renderParamGroup)}
              {advancedControlCount > 0 ? (
                <section className="rounded border border-neutral-800 bg-neutral-950/50 p-4">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 text-left"
                    onClick={() => setAdvancedOpen((value) => !value)}
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-daw-text-muted">
                      <Settings2 size={14} />
                      Advanced
                    </span>
                    <span className="inline-flex items-center gap-2 text-xs text-daw-text-muted">
                      {advancedControlCount} controls
                      <ChevronDown
                        size={15}
                        className={advancedOpen ? "rotate-180 transition-transform" : "transition-transform"}
                      />
                    </span>
                  </button>
                  {advancedOpen ? (
                    <div className="mt-4 space-y-4">
                      {advancedParamGroups.map((group) => (
                        <div key={group.section}>
                          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-daw-text-muted">
                            {AI_WORKFLOW_SECTION_LABELS[group.section]}
                          </p>
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {group.params.map(renderParam)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      </ModalContent>
      <ModalFooter>
        {flash && <div className="mr-auto min-w-0 flex-1 basis-48 text-xs text-daw-text-secondary">
          <AceFlashAttribution />
          {!isBusy && <p role="status" className="mt-0.5 leading-4">{aiToolsStatus.installInProgress
            ? "Wait for AI setup to finish." : flashHints[flashStatus] || flashProblem}</p>}
        </div>}
        <Button onClick={() => { onClose(); useDAWStore.getState().toggleAIHistory(); }}>Alternatives & history</Button>
        <Button variant="secondary" onClick={onClose} disabled={isBusy}>
          Close
        </Button>
        {isBusy ? (
          <Button variant="danger" disabled={flash && track.aiGenerationPhase === "stopping"} onClick={() => void onCancel()}>
            {flash && track.aiGenerationPhase === "stopping" ? "Stopping…" : "Cancel"}
          </Button>
        ) : (
          <>
            {!flash && !isMusicGenerationReady ? (
              <Button variant="secondary" onClick={() => onOpenAiToolsSetup("audioGeneration", modelId, params.modelVariant === "int8" ? "int8" : "original")}>
                Set Up {model.shortLabel}
              </Button>
            ) : null}
            <Button
              variant="primary"
              onClick={handleGenerateClick}
              disabled={!canSubmitGeneration}
            >
              Generate
            </Button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}

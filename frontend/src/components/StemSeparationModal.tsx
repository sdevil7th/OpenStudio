import { useState, useEffect, useRef } from "react";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { isMac } from "../utils/platform";
import { nativeBridge } from "../services/NativeBridge";
import { useStemJob, startStemJob, cancelStemJob, recheckStemJob, recoverStemHistory, stemSourceProblem, removeStemRecord } from "../services/stemJobs";
import { insertStemSet } from "../services/stemInsertion";
import { MediaPreviewController, emptyMediaPreview } from "../services/mediaPreview";
import { STEM_NAMES, STEM_COLORS, type StemName } from "../utils/stemWorkflow";
import { commandManager } from "../store/commands";
import {
  Button,
  Checkbox,
  Modal,
  ModalContent,
  ModalFooter,
} from "./ui";

const ALL_STEMS = [...STEM_NAMES];

export default function StemSeparationModal() {
  const {
    showStemSeparation,
    stemSepTrackId,
    stemSepClipId,
    stemSepClipName,
    stemSepClipDuration,
    closeStemSeparation,
    aiToolsStatus,
    installAiTools,
    cancelAiToolsInstall,
    openAiToolsSetup, stemSeparations, tracks, historyBusy, globalLocked, lockSettings, canUndo, canRedo, historyError,
  } = useDAWStore(
    useShallow((s) => ({
      showStemSeparation: s.showStemSeparation,
      stemSepTrackId: s.stemSepTrackId,
      stemSepClipId: s.stemSepClipId,
      stemSepClipName: s.stemSepClipName,
      stemSepClipDuration: s.stemSepClipDuration,
      closeStemSeparation: s.closeStemSeparation,
      aiToolsStatus: s.aiToolsStatus,
      installAiTools: s.installAiTools,
      cancelAiToolsInstall: s.cancelAiToolsInstall,
      openAiToolsSetup: s.openAiToolsSetup, stemSeparations: s.stemSeparations, tracks: s.tracks, historyBusy: s.historyBusy, globalLocked: s.globalLocked, lockSettings: s.lockSettings,
      canUndo: s.canUndo, canRedo: s.canRedo, historyError: s.historyError,
    })),
  );

  const [selectedStems, setSelectedStems] = useState<StemName[]>([...ALL_STEMS]);
  const runtime = useStemJob(useShallow(s => ({ phase: s.phase, id: s.id, progress: s.progress, error: s.error })));
  const separating = runtime.phase !== "idle";
  const progress = runtime.progress ?? { state: "idle", progress: 0 };
  const [selectedId, setSelectedId] = useState("");
  const [included, setIncluded] = useState<StemName[]>([]);
  const [replaceId, setReplaceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewState, setPreviewState] = useState(emptyMediaPreview);
  const preview = useRef<MediaPreviewController | null>(null);
  const record = stemSeparations.find(r => r.id === selectedId);
  const placementRevision = JSON.stringify(record?.placements ?? []);
  const stemHistory = (redo: boolean) => {
    const stack = redo ? commandManager.getRedoStack() : commandManager.getUndoStack();
    return ["INSERT_STEMS", "REPLACE_STEMS", "REMOVE_STEM_REQUEST"].includes(stack[stack.length - 1]?.type || "");
  };
  const sourceProblem = record ? stemSourceProblem(record) : undefined;
  // These fields make source lock/deletion changes observable without subscribing to meters.
  void tracks; void globalLocked; void lockSettings;
  useEffect(() => {
    const controller = new MediaPreviewController(nativeBridge, setPreviewState); preview.current = controller;
    const timer = setInterval(() => void controller.poll(), 200);
    return () => { clearInterval(timer); controller.dispose(); preview.current = null; };
  }, []);
  useEffect(() => { setIncluded(record?.requested ?? []); setReplaceId(""); void preview.current?.stop(); }, [record?.id]);
  useEffect(() => {
    if (!replaceId && record) setIncluded(v => v.filter(n => !record.placements.some(p => p.name === n)));
    if (replaceId && record) setIncluded(record.requested);
  }, [placementRevision, record?.id, replaceId]);
  useEffect(() => {
    if (!showStemSeparation) { void preview.current?.stop(); return; }
    const latest = [...stemSeparations].reverse().find(r => r.source.trackId === stemSepTrackId && r.source.clipId === stemSepClipId);
    setSelectedId(latest?.id || stemSeparations[stemSeparations.length - 1]?.id || "");
  }, [showStemSeparation, stemSepTrackId, stemSepClipId]);
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true); setError(""); try { await operation(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const options = () => ({ accelerationMode, chunkDuration, memoryMode, performanceMode });
  const handleClose = async () => { await preview.current?.stop(); closeStemSeparation(); };
  const [accelerationMode, setAccelerationMode] = useState<"auto" | "cpu-only">("auto");
  const [chunkDuration, setChunkDuration] = useState<0 | 30>(0);
  const [memoryMode, setMemoryMode] = useState<"automatic" | "streaming-preview">("automatic");
  const [performanceMode, setPerformanceMode] = useState<"standard" | "qualified-fast">("standard");
  const stemFeature = aiToolsStatus.features?.stemSeparation;
  const isStemSeparationReady = Boolean(stemFeature?.ready ?? aiToolsStatus.available);
  const rollingSupported = aiToolsStatus.hardware?.platform
    ? ["windows", "linux"].includes(aiToolsStatus.hardware.platform.toLowerCase()) : !isMac;
  const isStemSeparationCompatible = stemFeature?.compatible ?? true;
  const stemSeparationBlockMessage =
    stemFeature?.message
    || (stemFeature?.blockReason
      ? `This machine does not meet Stem Separation requirements: ${stemFeature.blockReason}.`
      : "This machine does not meet Stem Separation requirements.");

  const toggleStem = (stem: StemName) => {
    setSelectedStems((prev) =>
      prev.includes(stem) ? prev.filter((s) => s !== stem) : [...prev, stem],
    );
  };

  const formatDuration = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const statusText = () => {
    const backendLabel = progress.backend ? ` (${progress.backend.toUpperCase()})` : "";
    switch (progress.state) {
      case "loading": return `Loading model...${backendLabel}`;
      case "analyzing": return `Separating stems... ${Math.round(progress.progress * 100)}%${backendLabel}`;
      case "writing": return `Writing stem files...${backendLabel}`;
      case "done": return "Separation complete!";
      case "error": return `Error: ${progress.error}`;
      default: return "";
    }
  };

  const handleSeparate = async () => {
    if (!stemSepTrackId || !stemSepClipId || !isStemSeparationReady) return;
    await run(async () => {
      await preview.current?.stop();
      await startStemJob(stemSepTrackId, stemSepClipId, selectedStems, options());
      const id = useStemJob.getState().id;
      if (id) setSelectedId(id);
    });
  };

  const handleInstallAiTools = async () => {
    if (aiToolsStatus.installInProgress || isStemSeparationReady || !isStemSeparationCompatible) return;

    await installAiTools({ requestedFeature: "stemSeparation", selectedFeatures: ["stemSeparation"] });
  };

  const handleCancelInstall = async () => {
    if (!aiToolsStatus.installInProgress) {
      return;
    }

    await cancelAiToolsInstall();
  };

  if (!showStemSeparation) return null;
  const hasSource = Boolean(stemSepTrackId && stemSepClipId);

  return (
    <Modal isOpen={showStemSeparation} title={hasSource ? "Separate Stems" : "Stem Results & History"}
      size={hasSource ? "lg" : "xl"} fullHeight onClose={() => void handleClose()}>
      <ModalContent>
        <div className="space-y-4">
          {hasSource && <div className="bg-daw-dark rounded p-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-daw-text-secondary">Source:</span>
              <span className="min-w-0 break-words text-right">{stemSepClipName || "Audio"}</span>
            </div>
            <div className="flex justify-between mt-1">
              <span className="text-daw-text-secondary">Duration:</span>
              <span>{formatDuration(stemSepClipDuration)}</span>
            </div>
          </div>}

          {hasSource && (!isStemSeparationReady ? (
            <div className="space-y-3 rounded border border-neutral-700 bg-daw-dark p-4">
              <div>
                <p className="text-sm font-medium text-daw-text">Stem Separation Required</p>
                <p className="mt-1 text-xs text-daw-text-secondary">
                  Stem separation is optional and installs on demand so the main app stays smaller.
                </p>
              </div>

              <div className="rounded bg-neutral-900/80 p-3 text-xs text-daw-text-secondary">
                {isStemSeparationCompatible
                  ? aiToolsStatus.message || "Install Stem Separation to enable this workflow."
                  : stemSeparationBlockMessage}
                {aiToolsStatus.error ? (
                  <p className="mt-2 text-daw-record">{aiToolsStatus.error}</p>
                ) : null}
                {aiToolsStatus.lastPhase ? (
                  <p className="mt-2">Last phase: <span className="text-daw-text">{aiToolsStatus.lastPhase}</span></p>
                ) : null}
                {aiToolsStatus.installSessionId ? (
                  <p className="mt-1 break-all">
                    Session: <span className="text-daw-text">{aiToolsStatus.installSessionId}</span>
                  </p>
                ) : null}
                {aiToolsStatus.detailLogPath ? (
                  <p className="mt-1 break-all">
                    Install log: <span className="text-daw-text">{aiToolsStatus.detailLogPath}</span>
                  </p>
                ) : null}
              </div>

              {aiToolsStatus.installInProgress && (
                <div className="space-y-2">
                  <div className="w-full bg-neutral-900 rounded-full h-2">
                    <progress aria-label="Stem setup progress" className="h-2 w-full accent-daw-accent" max={1} value={aiToolsStatus.progress} />
                  </div>
                  <p className="text-xs text-daw-text-secondary text-center">
                    {aiToolsStatus.message || "Installing Stem Separation..."}
                  </p>
                </div>
              )}

              <div className="flex gap-2">
                  <Button
                    variant="primary"
                    onClick={() => void handleInstallAiTools()}
                    disabled={aiToolsStatus.installInProgress || !isStemSeparationCompatible}
                  >
                    {aiToolsStatus.buildRuntimeMode === "downloaded-runtime"
                      ? aiToolsStatus.state === "modelMissing"
                        ? "Finish Stem Separation Setup"
                        : "Download Stem Separation"
                      : aiToolsStatus.requiresExternalPython
                      ? aiToolsStatus.state === "pythonMissing"
                        ? "Get Python"
                        : "Install Stem Separation"
                      : "Install Stem Separation"}
                  </Button>
                  {(aiToolsStatus.state === "pythonMissing"
                    || aiToolsStatus.state === "error"
                    || aiToolsStatus.state === "cancelled"
                    || !isStemSeparationCompatible) && (
                    <Button variant="ghost" onClick={() => void openAiToolsSetup("stemSeparation")}>
                      Open Setup Guide
                    </Button>
                  )}
                </div>
            </div>
          ) : (
            <>
              <div>
                <label className="text-sm text-daw-text-secondary block mb-1">Model</label>
                <div className="bg-daw-dark rounded p-2 text-sm">
                  BS-RoFormer SW - 6 Stems (Vocals / Drums / Bass / Guitar / Piano / Other)
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm text-daw-text-secondary">
                  Processing device
                  <select className="mt-1 block w-full rounded border border-neutral-700 bg-daw-dark p-2 text-daw-text focus-visible:outline-2 focus-visible:outline-daw-accent"
                    value={accelerationMode} disabled={separating}
                    onChange={(event) => setAccelerationMode(event.target.value as "auto" | "cpu-only")}>
                    <option value="auto">Automatic (use GPU when available)</option>
                    <option value="cpu-only">CPU only</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={chunkDuration === 30} disabled={separating || memoryMode === "streaming-preview"}
                    onChange={() => setChunkDuration((value) => value === 0 ? 30 : 0)} />
                  Process in 30-second sections to reduce memory use
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={memoryMode === "streaming-preview"} disabled={separating || !rollingSupported}
                    onChange={() => { setMemoryMode((mode) => mode === "automatic" ? "streaming-preview" : "automatic"); setChunkDuration(0); }} />
                  Use rolling output buffers
                </label>
                {!rollingSupported && <p className="text-xs text-daw-text-secondary">Rolling buffers are currently qualified on Windows and Linux. Use Automatic or 30-second sections on this platform.</p>}
                <p className="text-xs text-daw-text-secondary">Automatic mode uses rolling buffers when RAM is limited and the runtime is supported. Rolling buffers need temporary disk space and preserve the model’s window boundaries. Explicit 30-second sections can change results at section boundaries.</p>
                {aiToolsStatus.hardware?.gpuBackend === "rocm" && (
                  <label className="block text-sm text-daw-text-secondary">
                    AMD performance
                    <select className="mt-1 block w-full rounded border border-neutral-700 bg-daw-dark p-2 text-daw-text focus-visible:outline-2 focus-visible:outline-daw-accent"
                      value={performanceMode} disabled={separating || accelerationMode === "cpu-only"}
                      onChange={(event) => setPerformanceMode(event.target.value as "standard" | "qualified-fast")}>
                      <option value="standard">Standard precision</option>
                      <option value="qualified-fast">Faster when qualified (FP16)</option>
                    </select>
                    <span className="mt-1 block text-xs">Qualified on Linux gfx1151 with the reviewed ROCm 7.2 runtime. Other configurations keep standard precision.</span>
                  </label>
                )}
              </div>

              <div>
                <label className="text-sm text-daw-text-secondary block mb-2">Stems to extract</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {ALL_STEMS.map((stem) => (
                    <label
                      key={stem}
                      className="flex items-center gap-2 p-2 rounded bg-daw-dark hover:bg-daw-surface cursor-pointer"
                    >
                      <Checkbox
                        checked={selectedStems.includes(stem)}
                        onChange={() => toggleStem(stem)}
                        disabled={separating}
                      />
                      <span
                        className="w-3 h-3 rounded-full inline-block"
                        style={{ backgroundColor: STEM_COLORS[stem] }}
                      />
                      <span className="text-sm">{stem}</span>
                    </label>
                  ))}
                </div>
              </div>
            </>
          ))}

          {separating && (
            <div className="space-y-2">
              <p role="status" className="text-xs break-words">{stemSeparations.find(r => r.id === runtime.id)?.source.name || "Stem separation"} · {runtime.phase}</p>
              <div className="w-full bg-daw-dark rounded-full h-2">
                <progress aria-label="Stem separation progress" className="h-2 w-full accent-daw-accent" max={1} value={progress.progress} />
              </div>
              <p className="text-xs text-daw-text-secondary text-center">
                {statusText()}
              </p>
            </div>
          )}

          {progress.fallbackReason && (
            <p role="status" className="break-words text-xs text-daw-text-secondary">{progress.fallbackReason}</p>
          )}
          {progress.diagnostics?.memoryPlan && (
            <details className="rounded border border-daw-border p-2 text-xs text-daw-text-secondary">
              <summary className="cursor-pointer focus-visible:outline focus-visible:outline-daw-accent">Processing details</summary>
              <div className="mt-2 space-y-1 break-words">
                <p>{progress.diagnostics.executionDetails?.deviceReceipt?.cudaDeviceName ?? progress.backend?.toUpperCase()}</p>
                <p>{progress.diagnostics.memoryPlan.reason}</p>
                <p>{progress.diagnostics.memoryPlan.memory_mode === "streaming" ? "Rolling output buffers with temporary disk storage" : progress.diagnostics.memoryPlan.chunk_duration > 0 ? `${progress.diagnostics.memoryPlan.chunk_duration}-second output sections` : "Whole-recording output buffers"}</p>
              </div>
            </details>
          )}
          {progress.diagnostics?.performancePolicy && (
            <p className="text-xs text-daw-text-secondary">{progress.diagnostics.performancePolicy.reason}</p>
          )}

          {progress.state === "error" && !separating && (
            <p className="break-words text-xs text-daw-record text-center">{progress.error}</p>
          )}
          {hasSource && <p className="text-xs leading-5 text-daw-text-secondary">Separation uses the source file before track FX and retains the clip interval. Closing this window keeps the job running.</p>}
          {(error || runtime.error || historyError) && <p role="alert" className="break-words text-sm text-red-300">{error || runtime.error || historyError}</p>}
          <section aria-label="Stem results" className="min-w-0 space-y-3 border-t border-daw-border pt-3">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy || historyBusy || !canUndo || !stemHistory(false)} onClick={() => { if (stemHistory(false)) useDAWStore.getState().undo(); }}>Undo stem edit</Button>
              <Button size="sm" disabled={busy || historyBusy || !canRedo || !stemHistory(true)} onClick={() => { if (stemHistory(true)) useDAWStore.getState().redo(); }}>Redo stem edit</Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium text-sm">Saved stem requests</h3>
              <Button size="sm" variant="secondary" disabled={busy || historyBusy} onClick={() => void run(() => recoverStemHistory())}>Recover stem history</Button>
            </div>
            <label className="block text-sm">Request
              <select aria-label="Stem request" className="mt-1 w-full rounded border border-daw-border bg-daw-dark p-2 text-sm focus-visible:outline-2 focus-visible:outline-daw-accent"
                value={selectedId} onChange={e => setSelectedId(e.target.value)} disabled={busy}>
                <option value="">Choose a saved request</option>
                {[...stemSeparations].reverse().map(r => <option key={r.id} value={r.id}>{r.source.name} · {new Date(r.createdAt).toLocaleString()} · {r.status}</option>)}
              </select>
            </label>
            {record && <>
              <p role="status" className="text-xs leading-5 text-daw-text-secondary break-words">{record.source.name} · {record.source.startTime.toFixed(2)} s on timeline · {record.source.duration.toFixed(2)} s · {record.status}</p>
              {record.error && <p className="break-words text-xs text-red-300">{record.error}</p>}
              {sourceProblem && <p className="break-words text-xs text-amber-300">{sourceProblem}</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" disabled={busy || historyBusy || runtime.id === record.id} onClick={() => void run(async () => {
                  removeStemRecord(record.id); setSelectedId("");
                })}>Remove request (keep files)</Button>
                <Button size="sm" disabled={busy || separating && runtime.id !== record.id} onClick={() => void run(() => recheckStemJob(record.id))}>Recheck request</Button>
                <Button size="sm" disabled={busy || separating || !!sourceProblem} onClick={() => void run(async () => {
                  await startStemJob(record.source.trackId, record.source.clipId, record.requested, record.options);
                  setSelectedId(useStemJob.getState().id || record.id);
                })}>Restart separation</Button>
              </div>
              {record.status === "ready" && <>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void preview.current?.start(record.source.filePath, { start: record.source.offset, end: record.source.offset + record.source.duration })}>Preview source interval</Button>
                  <Button size="sm" variant="ghost" onClick={() => void preview.current?.stop()}>Stop preview</Button>
                </div>
                <ul className="space-y-2">
                  {record.files.map(file => <li key={file.name} className="flex flex-wrap items-center justify-between gap-2 rounded bg-daw-dark p-2">
                    <label className="flex min-w-0 items-center gap-2 text-sm"><Checkbox aria-label={"Include " + file.name} checked={included.includes(file.name)}
                      disabled={busy || !replaceId && record.placements.some(p => p.name === file.name)} onChange={() => setIncluded(v => v.includes(file.name) ? v.filter(n => n !== file.name) : [...v, file.name])} />{file.name}{!replaceId && record.placements.some(p => p.name === file.name) ? " (inserted)" : ""}</label>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void preview.current?.start(file.filePath, { start: record.source.offset, end: record.source.offset + record.source.duration })}>{"Preview " + file.name}</Button>
                  </li>)}
                </ul>
                <p role="status" className="text-xs text-daw-text-secondary break-words">Preview: {previewState.state} · {previewState.position.toFixed(1)} / {previewState.duration.toFixed(1)} s. Isolated audition; no loudness matching.</p>
                {previewState.error && <p role="alert" className="break-words text-xs text-red-300">{previewState.error}</p>}
                <label className="block text-sm">Destination
                  <select aria-label="Stem destination" className="mt-1 w-full rounded border border-daw-border bg-daw-dark p-2 text-sm focus-visible:outline-2 focus-visible:outline-daw-accent"
                    value={replaceId} onChange={e => setReplaceId(e.target.value)} disabled={busy}>
                    <option value="">New stem tracks (mute only the source clip)</option>
                    {stemSeparations.filter(r => r.id !== record.id && r.source.identity === record.source.identity && included.every(n => r.placements.some(p => p.name === n))).map(r =>
                      <option key={r.id} value={r.id}>{"Replace set: " + r.source.name + " · " + new Date(r.createdAt).toLocaleString()}</option>)}
                  </select>
                </label>
                <p className="text-xs leading-5 text-daw-text-secondary">New tracks and the retained source share a group. Replacement keeps destination track/clip identities, mixer settings and FX. Edited, missing or mismatched destinations are rejected. Each complete selected set is one Undo step.</p>
                <Button variant="primary" disabled={busy || historyBusy || !!sourceProblem || !included.length}
                  onClick={() => void run(async () => { await preview.current?.stop(); await insertStemSet(record.id, included, replaceId || undefined); })}>
                  {replaceId ? "Replace selected stems" : "Insert selected stems"}
                </Button>
              </>}
            </>}
          </section>

        </div>
      </ModalContent>
      <ModalFooter>
        {separating && <Button variant="danger" disabled={runtime.phase === "stopping"} onClick={() => void run(() => cancelStemJob())}>Cancel separation</Button>}
        {runtime.phase === "uncertain" && runtime.id && <Button disabled={busy} onClick={() => void run(() => recheckStemJob(runtime.id!))}>Recheck worker</Button>}
        <Button variant="ghost" onClick={() => void handleClose()}>
          Close
        </Button>
        {!separating && aiToolsStatus.installInProgress && (
          <Button variant="secondary" onClick={() => void handleCancelInstall()}>
            Cancel Install
          </Button>
        )}
        {hasSource && !separating && isStemSeparationReady && (
          <Button
            variant="primary"
            onClick={() => void handleSeparate()}
            disabled={busy || historyBusy || selectedStems.length === 0 || !stemSepTrackId || !stemSepClipId}
          >
            Separate
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}

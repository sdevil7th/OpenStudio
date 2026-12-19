import { useEffect, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { assistantSnapshotProblem, captureAssistantContext, describeAssistantAction, type AssistantSnapshot } from "../utils/localAssistant";
import { applyAssistantPlan, cancelAssistant, discoverAssistantModels, recheckAssistant, requestAssistant, restoreAssistantReceipt,
  selectAssistantModel, setAssistantEnabled, useLocalAssistant } from "../services/localAssistant";
import { Button, Checkbox, Modal, ModalContent, ModalFooter, Select, Textarea } from "./ui";

const subscribe = (changed: () => void) => commandManager.subscribe(changed);
const revision = () => commandManager.getRevision();
export function LocalAssistant({ onClose }: { onClose: () => void }) {
  useSyncExternalStore(subscribe, revision, revision);
  const app = useDAWStore(useShallow(state => ({ projectId: state.projectPersistentId, tracks: state.tracks,
    selectedTrackId: state.selectedTrackId, selectedTrackIds: state.selectedTrackIds, markers: state.markers, regions: state.regions,
    loading: state.isProjectLoading, recording: state.transport.isRecording, playing: state.transport.isPlaying,
    locked: state.globalLocked, restoreError: state.projectRestoreError })));
  const assistant = useLocalAssistant(useShallow(state => ({ enabled: state.enabled, model: state.model, models: state.models,
    phase: state.phase, error: state.error, recoveryWarning: state.recoveryWarning, snapshot: state.snapshot, plan: state.plan, receipts: state.receipts })));
  const [scope, setScope] = useState<AssistantSnapshot>();
  const [prompt, setPrompt] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  useEffect(() => { setScope(undefined); setPrompt(""); setMessage(""); setError(""); }, [app.projectId]);
  const busy = !["idle", "preview"].includes(assistant.phase);
  const blocked = busy || app.loading || app.recording || app.playing || app.locked || !!app.restoreError || commandManager.isBusy();
  const snapshot = assistant.snapshot?.projectId === app.projectId ? assistant.snapshot : undefined;
  const plan = snapshot ? assistant.plan : undefined;
  const stale = plan && snapshot ? assistantSnapshotProblem(useDAWStore.getState(), snapshot) : null;
  const history = commandManager.serialize().undoStack, redo = commandManager.serialize().redoStack;
  const canUndo = commandManager.canUndo() && history[history.length - 1]?.type === "ASSISTANT_EDIT";
  const canRedo = commandManager.canRedo() && redo[redo.length - 1]?.type === "ASSISTANT_EDIT";
  const run = async (operation: () => void | Promise<void>) => {
    setError(""); setMessage("");
    try { await operation(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <Modal isOpen onClose={onClose} title="Local Assistant" size="xl">
    <ModalContent>
      <div className="space-y-4">
        <p className="text-sm text-daw-text-secondary">Review proposed names, colors, markers and sections before applying them to the project.</p>
        <Checkbox label="Enable optional local assistant" disabled={assistant.phase === "applying"} checked={assistant.enabled} onChange={event => setAssistantEnabled(event.target.checked)} />
        <details className="text-xs leading-5 text-daw-text-secondary">
          <summary className="cursor-pointer rounded font-medium focus-visible:outline-2 focus-visible:outline-daw-accent">Local model setup and limits</summary>
          <p className="mt-2">Start Ollama with an installed local GGUF model. OpenStudio connects to 127.0.0.1:11434 and requests CPU inference, up to 4,096 context tokens and a 1,024-token response. Ollama manages model memory and cancellation.</p>
        </details>
        <div className="flex flex-wrap items-end gap-2">
          <Button disabled={!assistant.enabled || busy || checking} onClick={() => void run(async () => { setChecking(true); try { await discoverAssistantModels(); } finally { setChecking(false); } })}>{checking ? "Checking local models…" : "Check local models"}</Button>
          <div className="min-w-40 flex-1">
            <Select label="Installed local model" value={assistant.model} onChange={value => selectAssistantModel(String(value))}
              disabled={!assistant.enabled || busy} options={[{ value: "", label: "Choose an installed local model" }, ...assistant.models.map(model => ({ value: model.name, label: model.name + " · " + (model.size / 1024 ** 3).toFixed(1) + " GiB on disk" }))]} fullWidth />
          </div>
        </div>
        <section aria-label="Assistant project context" className="space-y-3 rounded border border-daw-border p-3">
          <p className="text-sm font-medium">Review context before sending</p>
          <p className="text-xs text-daw-text-secondary">Capture 1–8 selected tracks with up to 16 clips. The context contains project metadata only.</p>
          <Button disabled={!assistant.enabled || blocked} onClick={() => void run(() => { setScope(captureAssistantContext(useDAWStore.getState())); })}>Capture selected tracks</Button>
          {scope && <Textarea label="Context sent to the local model" value={JSON.stringify(scope.context, null, 2)} readOnly rows={7} fullWidth textareaClassName="max-h-48" />}
          <Textarea label="Assistant request" value={prompt} maxLength={2000} rows={3} fullWidth disabled={!assistant.enabled || busy}
            placeholder="Rename T1 to Lead vocal and add a Chorus section from 16 to 32 seconds." onChange={event => setPrompt(event.target.value)} />
          <Button variant="primary" disabled={!assistant.enabled || blocked || !scope || !assistant.model || !prompt.trim()}
            onClick={() => void run(() => requestAssistant(prompt, scope!))}>Generate proposal</Button>
        </section>
        {(busy || message) && <p role="status" className="break-words text-xs text-daw-text-secondary">{message || (assistant.phase === "applying" ? "Applying reviewed changes…" : assistant.phase === "cancelling" ? "Cancelling…" : assistant.phase === "unknown" ? "Check request status." : "Generating proposal…")}</p>}
        {(error || assistant.error) && <p role="alert" className="break-words text-sm text-daw-record">{error || assistant.error}</p>}
        {assistant.recoveryWarning && <p role="status" className="break-words text-xs text-amber-300">{assistant.recoveryWarning}</p>}
        {plan && snapshot && <section aria-label="Review assistant changes" className="space-y-3 rounded border border-daw-border p-3">
          <h3 className="text-sm font-semibold">Review proposed changes</h3>
          <p className="break-words text-sm">{plan.summary}</p>
          <ol className="list-inside list-decimal space-y-2 break-words text-sm">{plan.actions.map((action, index) => <li key={index}>{describeAssistantAction(action, snapshot)}</li>)}</ol>
          {!plan.actions.length && <p className="text-sm">No supported edits were proposed. Refine the request within the listed scope.</p>}
          {stale && <p role="alert" className="text-xs text-amber-300">{stale}</p>}
          <Button variant="primary" disabled={!assistant.enabled || blocked || !!stale || !plan.actions.length}
            onClick={() => void run(async () => { await applyAssistantPlan(snapshot, plan); setMessage("Reviewed changes applied. One Undo restores the whole plan."); })}>Apply reviewed changes</Button>
        </section>}
        {assistant.receipts.some(record => record.projectId === app.projectId) && <details className="space-y-2 rounded border border-daw-border p-3" aria-label="Assistant recovery">
          <summary className="cursor-pointer rounded text-sm font-medium focus-visible:outline-2 focus-visible:outline-daw-accent">Recent requests</summary>
          {assistant.receipts.filter(record => record.projectId === app.projectId).slice().reverse().map(record => <div key={record.id} className="space-y-2 rounded border border-daw-border p-2 text-xs">
            <p className="break-words">{record.status} · {record.model} · {record.prompt}</p>
            {record.error && <p className="break-words text-amber-300">{record.error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={blocked || !record.plan} onClick={() => void run(() => restoreAssistantReceipt(record))}>Restore proposal</Button>
              <Button size="sm" disabled={blocked || !assistant.enabled} onClick={() => { setPrompt(record.prompt); selectAssistantModel(record.model); setScope(undefined); setMessage("Request restored. Capture current context and generate explicitly."); }}>Reuse request</Button>
            </div>
          </div>)}
        </details>}
      </div>
    </ModalContent>
    <ModalFooter className="flex-wrap">
      <Button onClick={onClose}>Close</Button>
      <Button disabled={blocked || !canUndo} onClick={() => { commandManager.undo(); }}>Undo assistant edit</Button>
      <Button disabled={blocked || !canRedo} onClick={() => { commandManager.redo(); }}>Redo assistant edit</Button>
      {busy && assistant.phase !== "applying" && <Button variant="danger" disabled={assistant.phase === "cancelling"} onClick={() => void run(cancelAssistant)}>Cancel planning</Button>}
      {assistant.phase === "unknown" && <Button onClick={() => void run(recheckAssistant)}>Recheck owned request</Button>}
    </ModalFooter>
  </Modal>;
}

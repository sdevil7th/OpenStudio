import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { aiHistoryMatches, recordedAISeed } from "../utils/aiHistory";
import { aiFailureGuidance } from "../utils/aiReadiness";
import { ACE_MUSIC_FLASH_MODEL_ID, AI_MUSIC_MODELS, resolveAiMusicModelId } from "../data/aiWorkflows";
import { AceFlashAttribution } from "./AceFlashConnection";
import { activeGenerationJob, cancelGenerationJob } from "../services/aiGenerationJobs";
import { historyRecoveryEntry, insertAIHistory, regenerateAIHistory } from "../services/aiHistory";
import { aiRecoveryProblem, recoveryAlreadyImported, resumeRecoveredAIImport } from "../services/workRecovery";
import { nativeBridge } from "../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { getProjectEpoch } from "../utils/projectLifetime";
import { commandManager } from "../store/commands";
import { MediaPreviewControls } from "./MediaPreviewControls";
import { Button, Input, Modal, NativeSelect, Textarea } from "./ui";

const subscribeHistory = (callback: () => void) => commandManager.subscribe(callback);
const historyRevision = () => commandManager.getRevision();
const modelLabel = (id: string) => AI_MUSIC_MODELS.find(model => model.id === id)?.label ?? id;

export function AIHistory({ onClose }: { onClose: () => void }) {
  useSyncExternalStore(subscribeHistory, historyRevision, historyRevision);
  const { records, tracks, selectedClipIds, selectedClipId, projectId, loading, recording, locked, historyBusy, canUndo, canRedo, restoreError, recover, edit, remove } = useDAWStore(useShallow(s => ({
    records: s.aiGenerationHistory, tracks: s.tracks, selectedClipIds: s.selectedClipIds, selectedClipId: s.selectedClipId,
    projectId: s.projectPersistentId, loading: s.isProjectLoading, recording: s.transport.isRecording,
    locked: s.globalLocked || s.lockSettings.items, historyBusy: s.historyBusy, canUndo: s.canUndo, canRedo: s.canRedo, restoreError: s.projectRestoreError,
    recover: s.recoverAIHistory, edit: s.editAIHistory, remove: s.removeAIHistory,
  })));
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(false);
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState("");
  const [slotA, setSlotA] = useState("");
  const [slotB, setSlotB] = useState("");
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState({ ...emptyMediaPreview });
  const controller = useRef<MediaPreviewController | null>(null);
  useEffect(() => {
    setPreview({ ...emptyMediaPreview });
    if (loading || recording) return;
    const player = new MediaPreviewController(nativeBridge, state => { setPreview(state); if (state.error) setError(state.error); });
    controller.current = player;
    const timer = window.setInterval(() => { void player.poll(); }, 200);
    return () => { window.clearInterval(timer); player.dispose(); controller.current = null; };
  }, [projectId, loading, recording]);
  useEffect(() => { setSlotA(""); setSlotB(""); setTarget(""); setSelected(""); setError(""); setMessage(""); }, [projectId]);
  useEffect(() => {
    const path = preview.path;
    if (!path || records.some(entry => entry.artifact?.filePath === path)) return;
    void controller.current?.stop().then(() => setPreview(current => current.path === path ? { ...emptyMediaPreview } : current));
  }, [records, preview.path]);
  const matches = [...records].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).filter(entry => (!favorites || entry.favorite) && aiHistoryMatches(entry, query));
  const visible = matches.slice(0, limit), entry = visible.find(entry => entry.id === selected) ?? visible[0];
  useEffect(() => { setLabel(entry?.label ?? ""); setNotes(entry?.notes ?? ""); }, [entry?.id, entry?.label, entry?.notes]);
  const blocked = busy || loading || recording || locked || historyBusy || !!restoreError;
  const run = async (operation: () => Promise<unknown>) => {
    if (running.current) return;
    const epoch = getProjectEpoch(); running.current = true; setBusy(true); setError(""); setMessage("");
    try { await operation(); }
    catch (reason) { if (epoch === getProjectEpoch()) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { running.current = false; setBusy(false); }
  };
  const audition = (id: string) => void run(async () => {
    const candidate = useDAWStore.getState().aiGenerationHistory.find(entry => entry.id === id);
    if (!candidate?.artifact) throw new Error("This record has no completed audio artifact.");
    await controller.current?.start(candidate.artifact.filePath);
  });
  const selectedAudio = selectedClipIds.length === 1 ? selectedClipIds[0] : !selectedClipIds.length ? selectedClipId : null;
  const take = tracks.flatMap(track => track.clips).find(clip => clip.id === selectedAudio);
  const request = entry ? historyRecoveryEntry(entry) : null;
  const retryProblem = request ? aiRecoveryProblem(request) : "Select a request.";
  const active = activeGenerationJob();
  const cancelActive = active?.epoch === getProjectEpoch() ? active : undefined;
  const ownsHistory = (type?: string) => ["EDIT_AI_CANDIDATE", "REMOVE_AI_HISTORY", "ADD_AI_TAKE", "ADD_AI_AUDIO"].includes(type ?? "");
  const undoStack = commandManager.getUndoStack(), redoStack = commandManager.getRedoStack();
  const undoEntry = undoStack[undoStack.length - 1], redoEntry = redoStack[redoStack.length - 1];
  const replay = (direction: "undo" | "redo") => void run(async () => {
    const stack = direction === "undo" ? commandManager.getUndoStack() : commandManager.getRedoStack();
    const next = stack[stack.length - 1];
    if (!ownsHistory(next?.type)) throw new Error("The next edit belongs to another workspace. Close this window to review project history.");
    useDAWStore.getState()[direction]();
    if (!await commandManager.whenIdle()) throw new Error(commandManager.getError() || "The audio engine did not accept history replay.");
  });
  return <Modal isOpen title="AI Alternatives & History" size="workspace" fullHeight onClose={() => { if (!busy) onClose(); }} footer={<div className="flex flex-wrap items-center justify-between gap-3">
    {message && <p role="status" className="max-h-20 w-full overflow-y-auto break-words text-xs">{message}</p>}
    {error && <p role="alert" className="max-h-20 w-full overflow-y-auto break-words text-xs text-daw-record">{error}</p>}
    <p className="min-w-0 flex-1 basis-64 text-xs text-daw-text-muted">History is saved with this project. Removing a record keeps its audio file. Closing this window does not cancel generation.</p>
    {records.some(record => record.modelId === ACE_MUSIC_FLASH_MODEL_ID) && <AceFlashAttribution />}
    <Button disabled={busy} onClick={onClose}>Close</Button>
  </div>}>
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-64"><Input fullWidth label="Search AI history" value={query} onChange={event => { setQuery(event.target.value); setLimit(50); }} placeholder="Name, prompt, model, seed or status" /></div>
        <Button aria-pressed={favorites} onClick={() => { setFavorites(!favorites); setLimit(50); }}>Favorites</Button>
        <Button disabled={blocked || !canUndo || !ownsHistory(undoEntry?.type)} title={undoEntry?.description} onClick={() => replay("undo")}>Undo AI edit</Button>
        <Button disabled={blocked || !canRedo || !ownsHistory(redoEntry?.type)} title={redoEntry?.description} onClick={() => replay("redo")}>Redo AI edit</Button>
        <Button disabled={blocked} loading={busy} onClick={() => void run(async () => { const count = await recover(); setMessage(`Recovered ${count} missing history records. Existing candidate details were kept.`); })}>Recover journal entries</Button>
        {cancelActive && <Button variant="danger" disabled={busy} onClick={() => void run(() => cancelGenerationJob(cancelActive.owner))}>Cancel current generation</Button>}
      </div>
      <section aria-label="A/B candidate comparison" className="flex flex-col gap-2 rounded border border-daw-border p-3">
        <h3 className="text-sm font-medium">Compare A / B</h3>
        <div className="flex flex-wrap gap-2">{([["A", slotA], ["B", slotB]] as const).map(([slot, id]) => {
          const candidate = records.find(entry => entry.id === id);
          return <div key={slot} className="flex min-w-0 flex-1 basis-64 items-center gap-2">
            <span className="min-w-0 flex-1 break-words text-sm">{slot}: {candidate?.label ?? "Unassigned"}</span>
            <Button disabled={busy || loading || recording || !candidate?.artifact} onClick={() => audition(id)}>Play {slot}</Button>
          </div>;
        })}</div>
        <p className="text-xs text-daw-text-muted">Each audition starts at the beginning. Only one candidate plays at a time, through the shared preview level; this is not loudness matching or synchronized switching.</p>
        {preview.path && <MediaPreviewControls preview={{ ...preview, error: "" }} onPlay={() => { if (preview.path) void controller.current?.start(preview.path); }} onStop={() => { void controller.current?.stop(); }} onSeek={seconds => { void controller.current?.seek(seconds); }} onVolume={db => { void controller.current?.volume(db); }} />}
      </section>
      <p role="status" className="text-xs text-daw-text-muted">{matches.length} matching records · {visible.length} shown</p>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2" role="group" aria-label="AI history results">
          {visible.map(candidate => <button key={candidate.id} type="button" aria-pressed={candidate.id === entry?.id} onClick={() => setSelected(candidate.id)} className="min-h-11 rounded border border-daw-border bg-daw-dark p-3 text-left text-sm aria-pressed:border-daw-accent aria-pressed:bg-daw-accent/10 focus-visible:outline-2 focus-visible:outline-daw-accent">
            <span className="block break-words font-medium">{candidate.favorite ? "★ " : ""}{candidate.label}</span>
            <span className="block break-words text-xs text-daw-text-muted">{modelLabel(candidate.modelId)} · {candidate.status}{candidate.artifact ? " · audio retained" : ""}</span>
          </button>)}
          {!visible.length && <p className="text-sm text-daw-text-muted">No matching AI history. Generate from an AI track or audio clip, or recover this project's journal entries.</p>}
          {matches.length > limit && <Button onClick={() => setLimit(limit + 50)}>Show 50 more</Button>}
        </div>
        {entry && <section aria-label="Selected AI candidate" className="flex min-w-0 flex-[2] basis-80 flex-col gap-3 rounded border border-daw-border p-3">
          <h3 className="break-words text-base font-semibold">{entry.label}</h3>
          <p className="break-words text-xs text-daw-text-muted">{entry.modelId === ACE_MUSIC_FLASH_MODEL_ID
            ? entry.workflowId === "lyrics-style" ? "Lyrics + Style" : "Instrumental"
            : entry.workflowId} · {modelLabel(entry.modelId)} · seed {String(entry.params.seed ?? "not recorded")} · {new Date(entry.createdAt).toLocaleString()}</p>
          {entry.error && <p className="break-words text-xs text-amber-300">{entry.error}{entry.artifact ? " The audio candidate was retained." : ""}</p>}
          {entry.error && entry.modelId !== ACE_MUSIC_FLASH_MODEL_ID && <p className="break-words text-xs text-daw-text-secondary">{aiFailureGuidance(entry.error)}</p>}
          {entry.error && AI_MUSIC_MODELS.some(model => model.id === entry.modelId) && <Button onClick={() => useDAWStore.getState().openAiToolsSetup("audioGeneration", resolveAiMusicModelId(entry.modelId), entry.params.modelVariant === "int8" ? "int8" : "original")}>Set up request model</Button>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || loading || recording || !entry.artifact} onClick={() => audition(entry.id)}>Preview candidate</Button>
            <Button disabled={!entry.artifact} onClick={() => setSlotA(entry.id)}>Assign selected to A</Button>
            <Button disabled={!entry.artifact} onClick={() => setSlotB(entry.id)}>Assign selected to B</Button>
            <Button disabled={blocked} aria-pressed={entry.favorite} onClick={() => edit(entry.id, { favorite: !entry.favorite })}>Favorite candidate</Button>
          </div>
          <Input fullWidth label="Candidate name" maxLength={160} value={label} onChange={event => setLabel(event.target.value)} disabled={blocked} />
          <Textarea fullWidth label="Candidate notes" rows={3} maxLength={8192} value={notes} onChange={event => setNotes(event.target.value)} disabled={blocked} />
          <Button disabled={blocked || !label.trim() || (label === entry.label && notes === entry.notes)} onClick={() => edit(entry.id, { label: label.trim(), notes })}>Save candidate details</Button>
          <NativeSelect fullWidth label="Insert destination" value={target} onChange={value => setTarget(String(value))} disabled={blocked} options={[{ value: "", label: "New audio track at cursor (included in Undo)" }, ...tracks.filter(track => ["audio", "ai"].includes(track.type) && !track.frozen).map(track => ({ value: track.id, label: `${track.name} at cursor` }))]} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={blocked || !entry.artifact} onClick={() => void run(async () => { await controller.current?.stop(); await insertAIHistory(entry.id, { trackId: target || undefined }); setMessage("Candidate inserted at the captured cursor position. Undo removes this insertion; history remains."); })}>Insert candidate at cursor</Button>
            <Button disabled={blocked || !entry.artifact || !take} onClick={() => void run(async () => { await controller.current?.stop(); await insertAIHistory(entry.id, { takeClipId: take!.id }); setMessage("Added as an alternate take. The active audio was kept; open Take Lanes & Comping to choose passages."); })}>Add to selected clip's takes</Button>
            <Button disabled={blocked || !entry.artifact || !!retryProblem || recoveryAlreadyImported(entry.id)} onClick={() => void run(async () => { await controller.current?.stop(); await resumeRecoveredAIImport(historyRecoveryEntry(entry)); setMessage("Original placement restored. Undo removes the insertion."); })}>Resume original placement</Button>
          </div>
          <p className="text-xs text-daw-text-muted">Take attachment keeps the active audio and uses up to the selected clip's length, without stretching. Original placement requires the unchanged source and destination; cursor insertion can reuse audio independently.</p>
          {retryProblem && <p className="text-xs text-amber-300">Generate again / original placement: {retryProblem}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={blocked || !!retryProblem || !!cancelActive || recordedAISeed(entry.params.seed) === undefined} onClick={() => void run(async () => { if (!await regenerateAIHistory(entry, false)) throw new Error("The generation worker did not accept this request."); setMessage("Generation started with the saved seed. A separate result will be retained."); })}>Generate again — same seed</Button>
            <Button disabled={blocked || !!retryProblem || !!cancelActive} onClick={() => void run(async () => { if (!await regenerateAIHistory(entry, true)) throw new Error("The generation worker did not accept this request."); setMessage("Generation started with a new seed. The previous candidate was kept."); })}>Generate a new-seed alternative</Button>
            <Button disabled={blocked || ["queued", "running"].includes(entry.status)} onClick={() => { if (remove(entry.id)) setMessage("Record removed from this project's history. Undo restores it; the audio file was kept."); }}>Remove history record</Button>
          </div>
          <details className="rounded border border-daw-border px-3 py-2">
            <summary className="cursor-pointer text-sm text-daw-text">Request details</summary>
            <div className="mt-3 space-y-2">
              <p className="text-xs text-daw-text-muted">The seed identifies the request. Results may vary across model versions or hardware.</p>
              <Textarea fullWidth textareaClassName="max-h-[25dvh]" label="Saved request and runtime provenance" readOnly rows={8} value={JSON.stringify({ id: entry.id, requestId: entry.requestId, modelId: entry.modelId, workflowId: entry.workflowId, params: entry.params, sourceIdentity: entry.sourceIdentity, artifact: entry.artifact, provenance: entry.provenance }, null, 2)} />
            </div>
          </details>
        </section>}
      </div>
      {restoreError && <p role="alert" className="text-sm">{restoreError}</p>}
      {recording && <p role="status" className="text-sm">Finish recording before previewing or editing AI candidates.</p>}
    </div>
  </Modal>;
}

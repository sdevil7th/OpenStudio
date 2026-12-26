import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { matchesActionShortcut } from "../utils/globalShortcutDispatcher";
import { isEditableShortcutTarget, isNonTextControlShortcutTarget, shouldPreserveNonTextControlShortcut } from "../utils/shortcutContext";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { useProductionJob, recheckProductionTask, cancelProductionTask } from "../services/productionJobs";
import { SpeechWorkspace } from "./speech/SpeechWorkspace";
import { DialoguePanel } from "./DialoguePanel";
import { LyricsPanel } from "./LyricsPanel";
import { VersionsPanel } from "./VersionsPanel";
import { ScorePanel } from "./ScorePanel";
import { DeliveryPanel } from "./DeliveryPanel";
import { Button, Modal } from "./ui";
import "./ProjectEditors.css";
import {WorkflowHelpProvider,WorkflowHelpButton,WorkflowHelpPanel} from "./WorkflowHelp";
const subscribe = (f: () => void) => commandManager.subscribe(f), revision = () => commandManager.getRevision();
const owned = new Set(["LINKED_VIDEO", "PRODUCTION_DOCUMENT", "INSERT_VOCAL_AUDIO", "INSERT_DIALOGUE_SCENE", "REPLACE_DIALOGUE_PLACEMENT", "DETACH_DIALOGUE_PLACEMENT", "IMPORT_SCORE", "RESTORE_PROJECT_VERSION", "LYRICS_TO_AI", "APPLY_SHARED_PLACEMENTS"]);
const tabs = [{ id: "dialogue", label: "Dialogue", title:"Dialogue & Dubbing" },{ id: "lyrics", label: "Speech & Voices",title:"Speech & Voices" }, { id: "delivery", label: "Video & Export",title:"Video & Export" }, { id: "versions", label: "Versions",title:"Project Versions & Review" }, { id: "score", label: "Score",title:"Score Exchange" }] as const;
export function ProductionToolsModal() {
  const s = useDAWStore(useShallow(s => ({ tab: s.productionPanel, projectId: s.projectPersistentId, historyBusy: s.historyBusy, historyError: s.historyError })));
  const job = useProductionJob(useShallow(s => ({ busy: s.busy, phase: s.phase, error: s.error })));
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useSyncExternalStore(subscribe, revision, revision);
  const trigger = useRef<HTMLElement | null>(null);
  const run = (fn: () => Promise<unknown> | unknown) => {
    const focused = document.activeElement;
    trigger.current = focused instanceof HTMLElement && focused.closest('[role="dialog"]') ? focused : null;
    setBusy(true);
    setError("");
    void Promise.resolve().then(fn).catch(e => setError(String(e))).finally(() => setBusy(false));
  };
  const blocked = busy || job.busy || s.historyBusy;
  useLayoutEffect(() => {
    if (blocked) return;
    const element = trigger.current;
    trigger.current = null;
    // Temporarily disabling a button drops keyboard focus in Chromium. A result or a user
    // may already have chosen a new focus target while the operation was running.
    if (document.activeElement === document.body && element?.isConnected &&
        !element.matches(":disabled") && element.getClientRects().length) {
      element.focus({ preventScroll: true });
    }
  }, [blocked, s.tab, s.projectId]);
  const canReplay = (redo: boolean) => { const stack = redo ? commandManager.getRedoStack() : commandManager.getUndoStack(); return owned.has(stack[stack.length - 1]?.type || ""); };
  const replay = (redo: boolean) => run(async () => { if (redo) commandManager.redo(); else commandManager.undo(); if (!await commandManager.whenIdle()) throw new Error(commandManager.getError()); });
  function handleHistoryShortcut(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.target as Node) || event.defaultPrevented || event.nativeEvent.isComposing || isEditableShortcutTarget(event.target)) return;
    if (isNonTextControlShortcutTarget(event.target) && shouldPreserveNonTextControlShortcut(event.nativeEvent)) return;
    const redo = matchesActionShortcut(event.nativeEvent, "edit.redo");
    if (!redo && !matchesActionShortcut(event.nativeEvent, "edit.undo")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!blocked && !event.repeat && canReplay(redo)) replay(redo);
  }
  if (!s.tab) return null;
  if(s.tab==="narrate" || s.tab==="dub") return <WorkflowHelpProvider>
    <SpeechWorkspace key={s.projectId} dub={s.tab==="dub"} blocked={blocked} run={run} replay={replay} canReplay={canReplay}
      onKeyDown={handleHistoryShortcut} error={error||job.error||s.historyError} clearError={()=>setError("")} />
  </WorkflowHelpProvider>;
  return <WorkflowHelpProvider><Modal isOpen onKeyDown={handleHistoryShortcut} title={s.tab==="legacyNarration"?"Speech & Voices":tabs.find(t=>t.id===s.tab)?.title} size="workspace" fullHeight onClose={() => useDAWStore.setState({ productionPanel: null })}
    footer={<div className="flex w-full flex-wrap justify-between gap-2"><div className="flex flex-wrap gap-2"><Button size="sm" disabled={blocked || !canReplay(false)} onClick={() => replay(false)}>Undo</Button><Button size="sm" disabled={blocked || !canReplay(true)} onClick={() => replay(true)}>Redo</Button></div>
      <div className="flex flex-wrap gap-2">{job.busy && <><Button size="sm" onClick={() => void recheckProductionTask()}>Recheck task</Button><Button size="sm" variant="danger" onClick={() => void cancelProductionTask()}>Cancel task</Button></>}<WorkflowHelpButton/><Button onClick={() => useDAWStore.setState({ productionPanel: null })}>Close</Button></div></div>}>
    <div className="project-editor space-y-4 p-4 text-sm">
      <nav aria-label="Project editors" className="flex flex-wrap gap-1 border-b border-daw-border pb-3">
        <Button size="sm" onClick={()=>useDAWStore.setState({productionPanel:s.tab==="dialogue"?"dub":"narrate",speechClip:null})}>← Voice workspace</Button>{tabs.map(t => <Button key={t.id} variant={s.tab===t.id?"primary":"ghost"} size="sm" aria-current={s.tab===t.id?"page":undefined} aria-label={t.title} onClick={() => useDAWStore.setState({ productionPanel: t.id })}>{t.label}</Button>)}</nav>
      {(error || job.error || s.historyError) && <p role="alert" className="break-words text-red-300">{error || job.error || s.historyError}</p>}
      {job.busy && <p role="status" className="rounded border border-daw-accent/40 bg-daw-accent/10 px-3 py-2 text-xs">{job.phase}</p>}
      <div key={s.projectId + s.tab}>{s.tab === "dialogue" ? <DialoguePanel run={run} blocked={blocked} /> : s.tab === "lyrics" || s.tab === "legacyNarration" ? <LyricsPanel run={run} blocked={blocked} /> : s.tab === "versions" ? <VersionsPanel run={run} blocked={blocked} /> : s.tab === "score" ? <ScorePanel run={run} blocked={blocked} /> : <DeliveryPanel run={run} blocked={blocked} />}</div>
      <WorkflowHelpPanel/>
    </div>
  </Modal></WorkflowHelpProvider>;
}

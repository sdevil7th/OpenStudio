import { useRef, useState, useSyncExternalStore } from "react";
import { Undo2, Redo2 } from "lucide-react";
import { commandManager } from "../store/commands";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { Button } from "./ui";

const subscribe = (callback: () => void) => commandManager.subscribe(callback);
const revision = () => commandManager.getRevision();
export function UndoHistoryPanel() {
  useSyncExternalStore(subscribe, revision, revision);
  const { canUndo, canRedo, historyBusy, historyError, undo, redo } = useDAWStore(useShallow(s => ({
    canUndo: s.canUndo, canRedo: s.canRedo, historyBusy: s.historyBusy, historyError: s.historyError, undo: s.undo, redo: s.redo,
  })));
  const [jumping, setJumping] = useState(false), jumpActive = useRef(false);
  const undoStack = commandManager.getUndoStack(), redoStack = commandManager.getRedoStack(), archived = commandManager.getArchivedHistory();
  const busy = historyBusy || jumping;
  const jump = async (direction: "undo" | "redo", count: number) => {
    if (jumpActive.current || commandManager.isBusy()) return;
    jumpActive.current = true; setJumping(true);
    try {
      for (let i = 0; i < count; i++) {
        if (!commandManager[direction]() || !await commandManager.whenIdle()) break;
      }
    } finally { jumpActive.current = false; setJumping(false); }
  };
  return <div aria-label="Undo history" aria-busy={busy} className="max-h-80 w-72 max-w-full overflow-y-auto rounded-lg border border-daw-border bg-daw-panel p-3">
    <div className="mb-3 flex items-center justify-between">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-daw-text">History</h3>
      <div className="flex gap-1">
        <Button size="xs" onClick={undo} disabled={!canUndo || busy} aria-label="Undo"><Undo2 size={12} /></Button>
        <Button size="xs" onClick={redo} disabled={!canRedo || busy} aria-label="Redo"><Redo2 size={12} /></Button>
      </div>
    </div>
    {busy && <p role="status" className="mb-2 text-xs text-daw-text-muted">Finishing history operation…</p>}
    {historyError && <p role="alert" className="mb-2 text-xs text-daw-record">{historyError}</p>}
    <p className="mb-1 border-l-2 border-daw-accent pl-2 text-xs text-daw-accent">Current state</p>
    {!undoStack.length && !redoStack.length && <p className="py-2 text-xs text-daw-text-muted">No actions to undo in this session</p>}
    {[...undoStack].reverse().map((command, index) => <button type="button" key={`undo-${index}`} disabled={busy} onClick={() => void jump("undo", index + 1)}
      className="block w-full border-l-2 border-daw-border px-2 py-1 text-left text-xs text-daw-text hover:bg-daw-selection focus-visible:outline focus-visible:outline-daw-accent disabled:opacity-50"
      aria-label={`Undo ${index + 1} ${index ? "steps" : "step"}: ${command.description}`}>{command.description}</button>)}
    {!!redoStack.length && <p className="mt-2 border-t border-daw-border pt-2 text-[10px] uppercase text-daw-text-muted">Redo available</p>}
    {[...redoStack].reverse().map((command, index) => <button type="button" key={`redo-${index}`} disabled={busy} onClick={() => void jump("redo", index + 1)}
      className="block w-full border-l-2 border-daw-border px-2 py-1 text-left text-xs text-daw-text-muted hover:bg-daw-selection focus-visible:outline focus-visible:outline-daw-accent disabled:opacity-50"
      aria-label={`Redo ${index + 1} ${index ? "steps" : "step"}: ${command.description}`}>{command.description}</button>)}
    {!!(archived.undoStack.length + archived.redoStack.length) && <details className="mt-3 border-t border-daw-border pt-2 text-xs text-daw-text-muted">
      <summary className="cursor-pointer">Previous document/session — display only</summary>
      <p className="py-2">These saved descriptions contain no replayable edits.</p>
      {[...archived.undoStack].reverse().map((entry, index) => <p key={`previous-${index}`} className="py-1">{entry.description}</p>)}
      {[...archived.redoStack].reverse().map((entry, index) => <p key={`previous-redo-${index}`} className="py-1">Previously undone: {entry.description}</p>)}
    </details>}
  </div>;
}

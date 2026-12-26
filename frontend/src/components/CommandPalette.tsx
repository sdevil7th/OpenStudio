import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal, flushSync } from "react-dom";
import { executeAvailableRegisteredAction, getActionAvailability, getDisplayEffectiveShortcut, getRegisteredActions, type ActionDef } from "../store/actionRegistry";
import { useDAWStore } from "../store/useDAWStore";
import { usePitchEditorStore } from "../store/pitchEditorStore";
import { useShallow } from "zustand/react/shallow";
import { guardModalContextMenu, modalPointerBoundaryProps } from "../utils/modalEventGuards";
import { routeModalShortcutEvent, useModalShortcutScope } from "../utils/modalShortcutScope";
import { activateShortcutContext, getActiveShortcutContext } from "../utils/shortcutContext";
import { commandSearchGroups } from "../utils/commandSearch";

interface CommandPaletteProps { isOpen: boolean; onClose: () => void; }

export function CommandPalette({ isOpen, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const origin = useRef(getActiveShortcutContext());
  const opener = useRef<HTMLElement | null>(null);
  if (isOpen && !wasOpen.current) {
    origin.current = getActiveShortcutContext();
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  wasOpen.current = isOpen;
  const { recentActionIds, keyboardShortcutProfileId, customShortcuts, customActions } = useDAWStore(useShallow(state => ({
    recentActionIds: state.recentActions, keyboardShortcutProfileId: state.keyboardShortcutProfileId, customShortcuts: state.customShortcuts, customActions: state.customActions,
  })));
  // Selection and edits affect availability; meters and playhead ticks do not.
  useDAWStore(useShallow(s => [s.tracks, s.selectedClipIds, s.selectedClipId, s.selectedTrackIds, s.selectedTrackId,
    s.selectedNoteIds, s.clipboard, s.timeSelection, s.razorEdits, s.globalLocked, s.lockSettings,
    s.canUndo, s.canRedo, s.historyBusy, s.isProjectLoading, s.transport.isPlaying, s.transport.isRecording]));
  usePitchEditorStore(useShallow(s => [s.undoStack, s.redoStack]));
  const actions = useMemo(() => getRegisteredActions(), [customActions]);
  useModalShortcutScope(isOpen, onClose);
  const groups = useMemo(() => commandSearchGroups(actions, query, recentActionIds, getDisplayEffectiveShortcut),
    [actions, query, recentActionIds, keyboardShortcutProfileId, customShortcuts]);
  const rows = groups.flatMap(group => group.actions);
  const selected = rows[Math.min(selectedIndex, Math.max(0, rows.length - 1))];
  useEffect(() => { setSelectedIndex(0); }, [query]);
  useEffect(() => {
    if (!isOpen) return;
    setQuery(""); setSelectedIndex(0); inputRef.current?.focus();
    return () => { if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); };
  }, [isOpen]);
  useEffect(() => {
    if (selected) document.getElementById(`command-${selected.id}`)?.scrollIntoView({ block: "nearest" });
  }, [selected?.id, isOpen]);
  const executeAction = (action: ActionDef) => {
    if (!getActionAvailability(action, origin.current).enabled) return;
    // Retire this modal before a command opens another editor or dialog.
    flushSync(onClose);
    if (executeAvailableRegisteredAction(action.id, origin.current) === "handled") useDAWStore.getState().trackRecentAction(action.id);
  };
  const handleKeyDown = (event: React.KeyboardEvent) => {
    const route = routeModalShortcutEvent(event.nativeEvent);
    if (route.result !== "unmatched" || route.suppressedHeadlessEscape) {
      if (route.result !== "unmatched") event.preventDefault();
      event.stopPropagation(); return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex(index => Math.max(0, Math.min(index + (event.key === "ArrowDown" ? 1 : -1), rows.length - 1)));
    } else if (event.key === "Enter" && selected) { event.preventDefault(); executeAction(selected); }
  };
  if (!isOpen) return null;
  let index = 0;
  return createPortal(<div className="fixed inset-0 z-[10000] flex items-start justify-center px-2 pt-[min(15vh,80px)]"
    data-modal-root="true" {...modalPointerBoundaryProps} onClick={onClose} onContextMenu={guardModalContextMenu}
    onPointerDownCapture={() => activateShortcutContext({ kind: "modal" })} onFocusCapture={() => activateShortcutContext({ kind: "modal" })}>
    <div className="absolute inset-0 bg-black/50" />
    <div role="dialog" aria-modal="true" aria-label="Command palette" className="relative flex max-h-[75dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-lg border border-daw-border bg-daw-panel shadow-2xl"
      onClick={event => event.stopPropagation()}>
      <div className="border-b border-daw-border p-3">
        <input ref={inputRef} role="combobox" aria-label="Search commands" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list"
          aria-activedescendant={selected ? `command-${selected.id}` : undefined} type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={handleKeyDown}
          placeholder="Search commands, descriptions or shortcuts…" className="w-full rounded border border-daw-border bg-daw-dark px-3 py-2 text-sm text-daw-text outline-none focus-visible:border-daw-accent focus-visible:ring-1 focus-visible:ring-daw-accent" />
      </div>
      <div ref={listRef} role="listbox" id="command-results" aria-label="Commands" className="min-h-0 flex-1 overflow-y-auto">
        {!rows.length && <div className="px-4 py-6 text-center text-sm text-daw-text-muted">No matching commands</div>}
        {groups.map(group => <div key={group.category} role="presentation">
          <div role="presentation" className="sticky top-0 bg-daw-dark px-3 py-1 text-[10px] uppercase tracking-wider text-daw-text-muted">{group.category}</div>
          {group.actions.map(action => {
            const rowIndex = index++, active = action.id === selected?.id;
            const availability = getActionAvailability(action, origin.current), shortcut = getDisplayEffectiveShortcut(action.id);
            return <button type="button" role="option" aria-selected={active} aria-disabled={!availability.enabled} tabIndex={-1}
              key={action.id} id={`command-${action.id}`} data-command-id={action.id} title={availability.reason || action.description}
              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-daw-accent ${active ? "bg-daw-selection" : "hover:bg-daw-dark"} ${availability.enabled ? "text-daw-text" : "text-daw-text-muted"}`}
              onMouseEnter={() => setSelectedIndex(rowIndex)} onClick={() => executeAction(action)}>
              <span className="min-w-0"><span className="block">{action.name}</span><span className="mt-0.5 block text-xs text-daw-text-muted">{availability.reason || action.description}</span></span>
              {shortcut && <span className="shrink-0 text-xs text-daw-text-muted">{shortcut}</span>}
            </button>;
          })}
        </div>)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-daw-border px-3 py-2 text-[10px] text-daw-text-muted">
        <span>↑↓ navigate</span><span>Enter execute</span><span>{getDisplayEffectiveShortcut("modal.close") || "Unassigned"} close</span><span role="status">{rows.length} commands</span>
      </div>
    </div>
  </div>, document.body);
}

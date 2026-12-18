import { appDialogs } from "../services/appDialogs";
import { useState, useSyncExternalStore } from "react";
import { Plus, Trash2, Check } from "lucide-react";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { executeAvailableRegisteredAction, getActionAvailability, getDisplayEffectiveShortcut, getRegisteredActions } from "../store/actionRegistry";
import { getActiveShortcutContext, subscribeShortcutContext } from "../utils/shortcutContext";
import { Modal, Button, Select } from "./ui";

interface ToolbarEditorProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ToolbarEditor({ isOpen, onClose }: ToolbarEditorProps) {
  const { customToolbars } = useDAWStore(useShallow((s) => ({ customToolbars: s.customToolbars })));
  const [selectedToolbarId, setSelectedToolbarId] = useState<string>();
  const [newActionId, setNewActionId] = useState("");

  const allActions = getRegisteredActions();
  const actionOptions = allActions.map((a) => ({
    value: a.id,
    label: `${a.category}: ${a.name}`,
  }));

  const selectedToolbar = customToolbars.find((t) => t.id === selectedToolbarId) ?? customToolbars[0];

  const handleAddToolbar = async () => {
    const name = (await appDialogs.prompt("Toolbar name:", "My Toolbar"))?.trim();
    if (name) {
      useDAWStore.getState().addCustomToolbar(name);
      const toolbars = useDAWStore.getState().customToolbars;
      setSelectedToolbarId(toolbars[toolbars.length - 1]?.id);
      setNewActionId("");
    }
  };

  const handleDeleteToolbar = async () => {
    if (!selectedToolbar || !await appDialogs.confirm(
      `Delete the toolbar “${selectedToolbar.name}” and its buttons?`,
    )) return;
    useDAWStore.getState().removeCustomToolbar(selectedToolbar.id);
    setSelectedToolbarId(undefined);
    setNewActionId("");
  };

  const handleAddButton = () => {
    if (!selectedToolbar || !newActionId) return;
    const action = allActions.find((a) => a.id === newActionId);
    if (action) {
      useDAWStore.getState().addToolbarButton(
        selectedToolbar.id,
        action.id,
        "",
        action.name,
      );
      setNewActionId("");
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Toolbar Editor"
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="flex min-w-0 flex-col gap-3 text-sm text-daw-text">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">Toolbars</h3>
          <Button variant="secondary" size="sm" className="gap-1 text-xs!" onClick={handleAddToolbar}>
            <Plus size={14} /> New Toolbar
          </Button>
        </div>
        {customToolbars.length === 0 ? (
          <p className="text-daw-text-muted">Create a toolbar to add your favorite actions.</p>
        ) : (
          <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
            {customToolbars.map((toolbar) => {
              const active = toolbar === selectedToolbar;
              return (
                <button
                  key={toolbar.id}
                  aria-pressed={active}
                  className={`flex min-w-0 max-w-full items-center gap-1 rounded border px-2 py-1 text-left ${
                    active ? "border-daw-accent bg-daw-accent/15" : "border-daw-border-light hover:bg-daw-lighter"
                  }`}
                  onClick={() => { setSelectedToolbarId(toolbar.id); setNewActionId(""); }}
                >
                  {active && <Check size={14} className="shrink-0" aria-hidden />}
                  <span className="wrap-anywhere">{toolbar.name}{!toolbar.visible && " (hidden)"}</span>
                </button>
              );
            })}
          </div>
        )}
        {selectedToolbar && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-t border-daw-border-light pt-2">
              <h3 className="mr-auto font-medium">Buttons ({selectedToolbar.buttons.length})</h3>
              <Button variant="secondary" size="sm" className="gap-1 text-xs!" onClick={() => useDAWStore.getState().toggleToolbarVisibility(selectedToolbar.id)}>
                {selectedToolbar.visible ? "Hide" : "Show"}
              </Button>
              <Button variant="danger" size="sm" onClick={handleDeleteToolbar} aria-label="Delete toolbar" title="Delete toolbar">
                <Trash2 size={14} />
              </Button>
            </div>
            <div className="max-h-48 overflow-y-auto rounded border border-daw-border-light bg-daw-dark">
              {selectedToolbar.buttons.length === 0 ? (
                <p className="p-3 text-daw-text-muted">Choose an action below to add your first button.</p>
              ) : (
                selectedToolbar.buttons.map((btn, i) => (
                  <div key={i} className="flex items-center gap-2 px-2 py-1 hover:bg-daw-lighter">
                    <span className="min-w-0 flex-1 wrap-anywhere">{btn.label}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-daw-text-muted! hover:text-daw-text!"
                      aria-label={`Remove ${btn.label}`}
                      title={`Remove ${btn.label}`}
                      onClick={() => useDAWStore.getState().removeToolbarButton(selectedToolbar.id, i)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  label="Action"
                  size="sm"
                  fullWidth
                  value={newActionId}
                  onChange={(val) => setNewActionId(String(val))}
                  options={[{ value: "", label: "Select an action..." }, ...actionOptions]}
                />
              </div>
              <Button variant="primary" size="sm" className="gap-1 text-xs!" onClick={handleAddButton} disabled={!newActionId}>
                <Plus size={14} /> Add
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * CustomToolbarStrip — renders the user's custom toolbars in the main UI.
 * Placed below MainToolbar in App.tsx.
 */
export function CustomToolbarStrip() {
  const { customToolbars } = useDAWStore(useShallow((s) => ({ customToolbars: s.customToolbars })));
  useDAWStore(useShallow(s => [s.customActions, s.customShortcuts, s.keyboardShortcutProfileId, s.tracks,
    s.selectedClipIds, s.selectedClipId, s.selectedTrackIds, s.selectedTrackId, s.timeSelection, s.razorEdits,
    s.clipboard, s.canUndo, s.canRedo, s.historyBusy, s.isProjectLoading, s.globalLocked, s.lockSettings,
    s.transport.isPlaying, s.transport.isRecording]));
  const context = useSyncExternalStore(subscribeShortcutContext, getActiveShortcutContext, getActiveShortcutContext);
  const visibleToolbars = customToolbars.filter((t) => t.visible && t.buttons.length > 0);

  if (visibleToolbars.length === 0) return null;

  const allActions = getRegisteredActions();

  return (
    <div className="min-w-0 max-w-full overflow-x-auto bg-daw-panel border-b border-daw-border-light px-2 py-0.5 flex items-center gap-3 shrink-0">
      {visibleToolbars.map((toolbar) => (
        <div key={toolbar.id} role="group" aria-label={toolbar.name} className="flex shrink-0 items-center gap-0.5">
          <span title={toolbar.name} className="mr-1 max-w-40 truncate text-xs text-daw-text-muted">{toolbar.name}</span>
          {toolbar.buttons.map((btn, i) => {
            const action = allActions.find((a) => a.id === btn.actionId);
            const availability = getActionAvailability(action, context), shortcut = getDisplayEffectiveShortcut(btn.actionId);
            return (
              <button
                key={i}
                className="px-2 py-0.5 text-xs text-daw-text disabled:text-daw-text-muted enabled:hover:bg-daw-lighter rounded transition-colors"
                disabled={!availability.enabled}
                onClick={() => executeAvailableRegisteredAction(btn.actionId, context)}
                title={availability.reason || `${btn.label}${shortcut ? ` (${shortcut})` : ""}`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

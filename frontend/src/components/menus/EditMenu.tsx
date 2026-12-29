import { useCallback, useRef, useSyncExternalStore } from "react";
import { MenuDropdown, type MenuItemProps } from "./MenuDropdown";
import { getDisplayEffectiveShortcut } from "../../store/actionRegistry";
import { useDAWStore } from "../../store/useDAWStore";
import { getActiveShortcutContext, subscribeShortcutContext } from "../../utils/shortcutContext";
import { useShallow } from "zustand/shallow";

export function EditMenu() {
  const { keyboardShortcutProfileId, customShortcuts } = useDAWStore(useShallow(s => ({ keyboardShortcutProfileId: s.keyboardShortcutProfileId, customShortcuts: s.customShortcuts })));
  const context = useSyncExternalStore(subscribeShortcutContext, getActiveShortcutContext, getActiveShortcutContext);
  const origin = useRef(context);
  if (context.kind !== "modal") origin.current = context;
  const trackSelectionOwnsDelete = ["track_control_panel", "mixer"].includes(origin.current.kind);
  const shortcut = useCallback((id: string, fallback: string) => getDisplayEffectiveShortcut(id) ?? fallback, [keyboardShortcutProfileId, customShortcuts]);
  const midi = origin.current.kind === "piano_roll";
  const clipboardAction = (id: string, midiId: string) => midi ? midiId : id;
  const menuItems: MenuItemProps[] = [
    {
      label: "Undo", actionId: "edit.undo",
      shortcut: shortcut("edit.undo", "Ctrl+Z"),
    },
    {
      label: "Redo", actionId: "edit.redo",
      shortcut: shortcut("edit.redo", "Ctrl+Shift+Z"),
      dividerAfter: true,
    },
    {
      label: "Cut", actionId: clipboardAction("edit.cut", "midi.cutSelection"),
      shortcut: shortcut(clipboardAction("edit.cut", "midi.cutSelection"), "Ctrl+X"),
    },
    {
      label: "Copy", actionId: clipboardAction("edit.copy", "midi.copySelection"),
      shortcut: shortcut(clipboardAction("edit.copy", "midi.copySelection"), "Ctrl+C"),
    },
    {
      label: "Paste", actionId: clipboardAction("edit.paste", "midi.pasteSelection"),
      shortcut: shortcut(clipboardAction("edit.paste", "midi.pasteSelection"), "Ctrl+V"),
    },
    {
      label: "Duplicate", actionId: clipboardAction("edit.duplicateClips", "midi.duplicateSelection"),
      shortcut: shortcut(clipboardAction("edit.duplicateClips", "midi.duplicateSelection"), "Ctrl+D"),
    },
    {
      label: "Delete",
      shortcut: shortcut(midi ? "midi.deleteSelection" : trackSelectionOwnsDelete ? "track.deleteSelected" : "edit.delete", "Delete"),
      actionId: midi ? "midi.deleteSelection" : trackSelectionOwnsDelete ? "track.deleteSelected" : "edit.delete",
      dividerAfter: true,
    },
    {
      label: "Split at Playhead", actionId: "edit.splitAtCursor",
      shortcut: shortcut("edit.splitAtCursor", "S"),
    },
    {
      label: "Split at Time Selection", actionId: "edit.splitAtSelection",
    },
    {
      label: "Cut within Time Selection", actionId: "edit.cutWithinSelection",
    },
    {
      label: "Copy within Time Selection", actionId: "edit.copyWithinSelection",
    },
    {
      label: "Delete within Time Selection (Ripple)", actionId: "edit.deleteWithinSelection",
    },
    {
      label: "Insert Silence", actionId: "edit.insertSilence",
    },
    {
      label: "Delete Razor Edit Content", actionId: "edit.deleteRazorContent",
    },
    {
      label: "Dynamic Split...", actionId: "edit.dynamicSplit",
    },
    {
      label: "Reverse Clip", actionId: "edit.reverseClip",
      dividerAfter: true,
    },
    {
      label: "Take Lanes & Comping...", actionId: "edit.takeComp",
    },
    { label: "MIDI Articulations...", actionId: "midi.articulations" },
    { label: "MIDI Note Expression...", actionId: "midi.noteExpression" },
    { label: "Edit Selected Drum Pattern...", actionId: "edit.drumPattern" },
    {
      label: "Audio Warp & Grooves...", actionId: "edit.audioWarp",
    },
    { label: "Groove Exchange...", actionId: "edit.grooveExchange" },
    {
      label: "Group Selected Clips", actionId: "edit.groupClips",
      shortcut: shortcut("edit.groupClips", "Ctrl+G"),
    },
    {
      label: "Ungroup Selected Clips", actionId: "edit.ungroupClips",
      shortcut: shortcut("edit.ungroupClips", "Ctrl+Shift+G"),
    },
    {
      label: "Normalize Selected Clips", actionId: "edit.normalizeClips",
    },
    {
      label: "Quantize Items to Grid", actionId: "edit.quantizeToGrid",
      dividerAfter: true,
    },
    {
      label: "Select All Tracks", actionId: "track.selectAll",
      shortcut: shortcut("track.selectAll", "Ctrl+A"),
    },
    {
      label: "Select All Clips", actionId: "edit.selectAllClips",
      shortcut: shortcut("edit.selectAllClips", "Ctrl+Shift+A"),
    },
    {
      label: "Deselect All",
      shortcut: shortcut(trackSelectionOwnsDelete ? "track.deselectAll" : "edit.deselectAll", "Esc"),
      actionId: trackSelectionOwnsDelete ? "track.deselectAll" : "edit.deselectAll",
    },
  ];

  return <MenuDropdown label="Edit" items={menuItems} />;
}

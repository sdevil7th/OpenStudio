import { createStateKeySelector } from "../utils/stateKeySelector";
import { appDialogs } from "../services/appDialogs";
import React from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, ChevronDown } from "lucide-react";
import { Track, useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/react/shallow";
import { TrackHeader } from "./TrackHeader";
import { VideoTrackHeader } from "./VideoTrackHeader";
import { AITrackHeader } from "./AITrackHeader";
import { TRACK_COLORS } from "./ColorPicker";
import { useContextMenu, MenuItem } from "./ContextMenu";
import { getShortcutPlatform } from "../utils/platform";
import {
  getMouseBehaviorProfile,
  toMouseBehaviorPlatform,
} from "../utils/mouseBehaviorProfiles";
import {
  resolveMouseModifierAction,
  type MouseModifierOverrideMap,
} from "../utils/mouseModifierResolver";
import { getDisplayEffectiveShortcut } from "../store/actionRegistry";

const selectSortableTrackHeaderState = createStateKeySelector<ReturnType<typeof useDAWStore.getState>>()([
  "selectedTrackIds",
  "selectTrack",
  "removeTrack",
  "deleteSelectedTracks",
  "updateTrack",
  "duplicateTrack",
  "toggleTrackMute",
  "toggleTrackSolo",
  "toggleTrackSoloSafe",
  "toggleTrackArmed",
  "trackGroups",
  "addTrackGroup",
  "removeTrackGroup",
  "updateTrackGroup",
  "tracks",
  "toggleFolderCollapsed",
  "moveTracksToFolder",
  "removeTrackFromFolder",
  "keyboardShortcutProfileId",
  "customShortcuts",
]);

interface SortableTrackHeaderProps {
  track: Track;
  children?: React.ReactNode;
  copying?: boolean;
}

/** Compute nesting depth of a track (0 = top-level, 1 = inside one folder, etc.) */
function getTrackNestingLevel(track: Track, allTracks: Track[]): number {
  let depth = 0;
  let current = track;
  while (current.parentFolderId) {
    depth++;
    const parent = allTracks.find((t) => t.id === current.parentFolderId);
    if (!parent) break;
    current = parent;
  }
  return depth;
}

export function SortableTrackHeader({ track, copying = false }: SortableTrackHeaderProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: track.id });

  const {
    selectedTrackIds,
    selectTrack,
    removeTrack,
    deleteSelectedTracks,
    updateTrack,
    duplicateTrack,
    toggleTrackMute,
    toggleTrackSolo,
    toggleTrackSoloSafe,
    toggleTrackArmed,
    trackGroups,
    addTrackGroup,
    removeTrackGroup,
    updateTrackGroup,
    tracks,
    toggleFolderCollapsed,
    moveTracksToFolder,
    removeTrackFromFolder,
    keyboardShortcutProfileId,
    customShortcuts,
  } = useDAWStore(useShallow(selectSortableTrackHeaderState));
  const shortcut = React.useCallback(
    (actionId: string, fallback: string) => getDisplayEffectiveShortcut(actionId) ?? fallback,
    [customShortcuts, keyboardShortcutProfileId],
  );

  const nestingLevel = getTrackNestingLevel(track, tracks);

  const isSelected = selectedTrackIds.includes(track.id);
  const { showContextMenu, ContextMenuComponent } = useContextMenu();

  const handleClick = (e: React.MouseEvent) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    // Prevent selection when clicking on interactive elements or color bar
    const target = e.target as HTMLElement;
    if (
      target.closest(
        "button, input, select, [data-color-bar], [data-no-select]",
      )
    ) {
      return;
    }
    const state = useDAWStore.getState();
    const platform = getShortcutPlatform();
    const behaviorProfile = getMouseBehaviorProfile(
      state.mouseBehaviorProfileId,
      platform,
    );
    const action = resolveMouseModifierAction({
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      getModifierState: (key) => key === "AltGraph" && e.getModifierState("AltGraph"),
    }, "track_header", {
      platform: toMouseBehaviorPlatform(platform),
      profile: behaviorProfile.modifiers,
      overrides: state.mouseModifiers as MouseModifierOverrideMap,
    });

    if (action === "select" && track.linkedVideoOwner) {
      selectTrack(track.id, { linkedVideoPart: target.closest("[data-video-audio-header]") ? "audio" : "picture" });
    }
    else if (action === "select") selectTrack(track.id);
    else if (action === "toggle_select") selectTrack(track.id, { ctrl: true });
    else if (action === "range_select") selectTrack(track.id, { shift: true });
    else if (action === "solo") void toggleTrackSolo(track.id);
    else if (action === "mute") void toggleTrackMute(track.id);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    // If right-clicking a selected track while multiple are selected → bulk menu
    const isMulti = isSelected && selectedTrackIds.length > 1;
    const count = selectedTrackIds.length;

    if (track.linkedVideoOwner && !isMulti) {
      selectTrack(track.id, { linkedVideoPart: (e.target as Element).closest("[data-video-audio-header]") ? "audio" : "picture" });
    } else if (!isSelected) {
      // Right-click on unselected track → select it first (single select)
      selectTrack(track.id);
    }

    // Check if this track belongs to a group
    const trackGroup = trackGroups.find((g) => g.memberTrackIds.includes(track.id));
    // Check if ALL selected tracks are already in the same group
    const allInSameGroup = isMulti && trackGroups.find((g) =>
      selectedTrackIds.every((id) => g.memberTrackIds.includes(id)),
    );

    const ALL_LINKED_PARAMS = ["volume", "pan", "mute", "solo", "armed", "fxBypass"];

    const menuItems: MenuItem[] = isMulti
      ? [
          {
            label: `Delete ${count} Tracks`,
            shortcut: shortcut("track.deleteSelected", "Del"),
            onClick: () => deleteSelectedTracks(),
          },
          { divider: true, label: "" },
          ...(!allInSameGroup
            ? [
                {
                  label: `Link ${count} Tracks`,
                  onClick: () => {
                    addTrackGroup(
                      `Group`,
                      selectedTrackIds[0],
                      [...selectedTrackIds],
                      ALL_LINKED_PARAMS,
                    );
                  },
                },
              ]
            : [
                {
                  label: "Unlink Entire Group",
                  onClick: () => {
                    if (allInSameGroup) removeTrackGroup(allInSameGroup.id);
                  },
                },
              ]),
          { divider: true, label: "" },
          {
            label: `Mute ${count} Tracks`,
            shortcut: shortcut("track.toggleSelectedMute", ""),
            onClick: () => selectedTrackIds.forEach((id) => toggleTrackMute(id)),
          },
          {
            label: `Solo ${count} Tracks`,
            shortcut: shortcut("track.toggleSelectedSolo", ""),
            onClick: () => selectedTrackIds.forEach((id) => toggleTrackSolo(id)),
          },
          {
            label: `Arm ${count} Tracks`,
            shortcut: shortcut("track.toggleSelectedArm", ""),
            onClick: () => { void useDAWStore.getState().toggleSelectedTracksArmed(); },
          },
          { divider: true, label: "" },
          {
            label: "Track Color",
            submenu: TRACK_COLORS.map((c) => ({
              swatchColor: c.value,
              label: c.value === track.color ? `● ${c.name}` : c.name,
              onClick: () =>
                selectedTrackIds.forEach((id) => updateTrack(id, { color: c.value })),
            })),
          },
          { divider: true, label: "" },
          {
            label: `Move ${count} Tracks to Folder`,
            submenu: (() => {
              const folderTracks = tracks.filter((t) => t.isFolder && !selectedTrackIds.includes(t.id));
              if (folderTracks.length === 0) return [{ label: "(no folders)", disabled: true }];
              return folderTracks.map((f) => ({
                label: f.name,
                onClick: () => moveTracksToFolder(selectedTrackIds, f.id),
              }));
            })(),
          },
        ]
      : [
          {
            label: "Delete Track",
            shortcut: shortcut("track.deleteSelected", "Del"),
            onClick: () => removeTrack(track.id),
          },
          {
            label: "Duplicate Track",
            shortcut: shortcut("track.duplicateSelected", ""),
            onClick: async () => duplicateTrack(track.id),
          },
          { divider: true, label: "" },
          {
            label: track.muted ? "Unmute Track" : "Mute Track",
            shortcut: shortcut("track.toggleSelectedMute", "M"),
            onClick: () => toggleTrackMute(track.id),
          },
          {
            label: track.soloed ? "Unsolo Track" : "Solo Track",
            shortcut: shortcut("track.toggleSelectedSolo", "S"),
            onClick: () => toggleTrackSolo(track.id),
          },
          { label: track.soloSafe ? "Disable Solo Safe" : "Enable Solo Safe", onClick: () => toggleTrackSoloSafe(track.id) },
          {
            label: track.armed ? "Disarm Record" : "Arm for Recording",
            shortcut: shortcut("track.toggleSelectedArm", "R"),
            onClick: () => toggleTrackArmed(track.id),
          },
          { divider: true, label: "" },
          {
            label: "Track Color",
            submenu: TRACK_COLORS.map((c) => ({
              swatchColor: c.value,
              label: c.value === track.color ? `● ${c.name}` : c.name,
              onClick: () => updateTrack(track.id, { color: c.value }),
            })),
          },
          ...(trackGroup
            ? [
                { divider: true, label: "" },
                {
                  label: "Unlink This Track",
                  onClick: () => {
                    const remaining = trackGroup.memberTrackIds.filter((id) => id !== track.id);
                    if (remaining.length <= 1) {
                      removeTrackGroup(trackGroup.id);
                    } else {
                      updateTrackGroup(trackGroup.id, { memberTrackIds: remaining });
                    }
                  },
                },
                {
                  label: "Unlink Entire Group",
                  onClick: () => removeTrackGroup(trackGroup.id),
                },
              ]
            : []),
          { divider: true, label: "" },
          {
            label: track.showAutomation ? "Hide Automation" : "Show Automation",
            onClick: () => useDAWStore.getState().toggleTrackAutomation(track.id),
          },
          {
            label: track.spectralView ? "Waveform View" : "Spectral View",
            onClick: () => useDAWStore.getState().toggleSpectralView(track.id),
          },
          {
            label: track.frozen ? "Unfreeze Track" : "Freeze Track",
            onClick: () => {
              const store = useDAWStore.getState();
              track.frozen ? store.unfreezeTrack(track.id) : store.freezeTrack(track.id);
            },
          },
          {
            label: "Consolidate Track...",
            onClick: () => { useDAWStore.getState().consolidateTrack(track.id); },
            disabled: track.clips.length === 0,
          },
          {
            label: "Render Track in Place",
            onClick: () => { void useDAWStore.getState().renderTrackInPlace(track.id); },
            disabled: track.clips.length === 0,
          },
          { divider: true, label: "" },
          {
            label: "Save as Track Template...",
            onClick: async () => {
              const name = (await appDialogs.prompt("Template name:", track.name));
              if (name) useDAWStore.getState().saveTrackTemplate(track.id, name);
            },
          },
          {
            label: "Load Track Template",
            submenu: (() => {
              const templates = useDAWStore.getState().trackTemplates;
              if (templates.length === 0) return [{ label: "(no templates)", disabled: true }];
              return templates.map((t) => ({
                label: t.name,
                onClick: () => useDAWStore.getState().loadTrackTemplate(t.id),
              }));
            })(),
          },
          { divider: true, label: "" },
          {
            label: "Insert Spacer Below",
            onClick: () => useDAWStore.getState().addSpacer(track.id),
          },
          { divider: true, label: "" },
          // Folder operations
          ...(track.parentFolderId
            ? [{
                label: "Remove from Folder",
                onClick: () => removeTrackFromFolder(track.id),
              }]
            : []),
          ...(!track.isFolder
            ? [{
                label: "Move to Folder",
                submenu: (() => {
                  const folderTracks = tracks.filter((t) => t.isFolder && t.id !== track.id);
                  if (folderTracks.length === 0) return [{ label: "(no folders)", disabled: true }];
                  return folderTracks.map((f) => ({
                    label: f.name,
                    onClick: () => moveTracksToFolder([track.id], f.id),
                  }));
                })(),
              }]
            : []),
        ];

    showContextMenu(e, menuItems);
  };

  const style = {
    transform: copying ? undefined : CSS.Transform.toString(transform),
    transition,
    opacity: isDragging && !copying ? 0.5 : 1,
    position: "relative" as const,
    zIndex: isDragging ? 999 : 1,
  };

  // Filter drag listeners so interactive elements (buttons, inputs, selects, color bar)
  // don't initiate drag — only empty space in the track header does.
  const filteredListeners = listeners
    ? Object.fromEntries(
        Object.entries(listeners).map(([key, handler]) => [
          key,
          (e: any) => {
            // Portals bubble through the React owner, even when their DOM is
            // outside this header. They must never activate its drag sensor.
            if (!e.currentTarget.contains(e.target as Node)) return;
            const target = e.target as HTMLElement;
            if (target.closest("button, input, select, textarea, a, [role='slider'], [contenteditable], [data-no-drag], [data-color-bar]")) {
              return;
            }
            (handler as any)?.(e);
          },
        ]),
      )
    : {};

  const indentPx = nestingLevel * 16;

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...filteredListeners}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        data-track-id={track.id}
        className={`cursor-grab active:cursor-grabbing ${isSelected ? "shadow-[inset_0_0_0_2px_#3b82f6]" : ""}`}
      >
        <div className="flex items-stretch">
          {/* Indent spacer for nested tracks */}
          {indentPx > 0 && (
            <div
              className="shrink-0 bg-neutral-900 border-r border-neutral-800"
              style={{ width: indentPx }}
            />
          )}
          {/* Folder collapse/expand chevron */}
          {track.isFolder && (
            <button
              className="shrink-0 w-5 flex items-center justify-center bg-neutral-800 hover:bg-neutral-700 border-r border-neutral-700 text-neutral-400 hover:text-neutral-200 transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                toggleFolderCollapsed(track.id);
              }}
              title={track.folderCollapsed ? "Expand folder" : "Collapse folder"}
              data-no-drag
              data-no-select
            >
              {track.folderCollapsed
                ? <ChevronRight size={14} />
                : <ChevronDown size={14} />}
            </button>
          )}
          <div className="flex-1 min-w-0">
            {track.linkedVideoOwner ? <VideoTrackHeader track={track} /> : track.type === "ai" ? (
              <AITrackHeader track={track} isSelected={isSelected} />
            ) : (
              <TrackHeader track={track} isSelected={isSelected} />
            )}
          </div>
        </div>
      </div>
      {ContextMenuComponent}
    </>
  );
}

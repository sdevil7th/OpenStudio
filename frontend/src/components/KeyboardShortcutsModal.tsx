import { appDialogs } from "../services/appDialogs";
import { nativeBridge } from "../services/NativeBridge";
import { useState, useMemo, useEffect, useCallback } from "react";
import { Search, Printer, ChevronDown, Keyboard, Mouse } from "lucide-react";
import { useShallow } from "zustand/shallow";
import {
  getActionShortcutScopeLabel,
  getActionShortcutScopes,
  getRegisteredActions,
  type ActionDef,
  type ActionShortcutWhen,
} from "../store/actionRegistry";
import { useDAWStore } from "../store/useDAWStore";
import { Button, Input, NativeSelect } from "./ui";
import { InputProfileSelectors } from "./InputProfileSelectors";
import { CustomKeyboardProfileManager } from "./CustomKeyboardProfileManager";
import { InputGestureReference } from "./InputGestureReference";
import { Modal } from "./ui/Modal/Modal";
import { formatShortcut, getShortcutPlatform } from "../utils/platform";
import {
  actionShortcutConditionIsActive,
} from "../utils/globalShortcutDispatcher";
import {
  getKeyboardShortcutProfilePresentation,
  getProfileActionBindings,
} from "../utils/shortcutProfiles";
import { findShortcutAssignmentConflicts } from "../utils/shortcutAssignmentConflicts";
import {
  MAX_CUSTOM_KEYBOARD_PROFILES,
  MAX_CUSTOM_SHORTCUT_BINDINGS_PER_TARGET,
  getCustomShortcutTargetBindings,
  hasCustomShortcutOverride,
  resolveCustomShortcutBindings,
  type CustomShortcutTarget,
} from "../utils/customShortcutProfiles";
import keyboardShortcutsPrintCss from "./KeyboardShortcutsPrint.css?inline";
import {
  activateShortcutContext,
  getActiveShortcutContext,
  registerShortcutSurface,
  shortcutExactlyMatches,
  toPressedShortcut,
} from "../utils/shortcutContext";

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function escapePrintHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface ShortcutActionAvailability {
  available: boolean;
  reason?: string;
}

function shortcutConditionRequirement(condition: ActionShortcutWhen): string {
  switch (condition) {
    case "transport_running":
      return "Available while transport is running";
    case "transport_stopped":
      return "Available while transport is stopped";
    case "step_input_enabled":
      return "Available while MIDI step input is enabled";
    case "step_input_disabled":
      return "Available while MIDI step input is disabled";
    case "always":
      return "Available now";
  }
}

/** Keep modal invocation semantics identical to shortcut dispatch. */
export function getShortcutActionAvailability(action: ActionDef): ShortcutActionAvailability {
  if (!actionShortcutConditionIsActive(action)) {
    return {
      available: false,
      reason: shortcutConditionRequirement(action.shortcutWhen!),
    };
  }
  if (action.canHandleShortcut && !action.canHandleShortcut()) {
    return {
      available: false,
      reason: "Unavailable in the current context",
    };
  }
  return { available: true };
}

export function executeShortcutActionFromModal(
  action: ActionDef,
  onClose: () => void,
): ShortcutActionAvailability {
  const availability = getShortcutActionAvailability(action);
  if (!availability.available) return availability;
  action.execute();
  onClose();
  return availability;
}

type DAWStoreSnapshot = ReturnType<typeof useDAWStore.getState>;

/**
 * Inputs read by actionRegistry shortcutWhen/canHandleShortcut guards.
 *
 * Keep this projection explicit: subscribing to the whole store would make the
 * modal rerender for meters and other high-frequency state, while omitting one
 * of these values leaves an action's displayed availability stale.
 */
export function selectShortcutAvailabilityInputs(state: DAWStoreSnapshot) {
  return {
    tracks: state.tracks,
    trackGroups: state.trackGroups,
    selectedTrackId: state.selectedTrackId,
    selectedTrackIds: state.selectedTrackIds,
    selectedClipId: state.selectedClipId,
    selectedClipIds: state.selectedClipIds,
    selectedNoteIds: state.selectedNoteIds,
    selectedRegionIds: state.selectedRegionIds,
    selectedAutomationTarget: state.selectedAutomationTarget,
    razorEdits: state.razorEdits,
    midiEditRange: state.midiEditRange,
    pianoRollEditCursorTime: state.pianoRollEditCursorTime,
    midiEditorSessions: state.midiEditorSessions,
    timeSelection: state.timeSelection,
    clipboard: state.clipboard,
    markers: state.markers,
    regions: state.regions,
    transportCurrentTime: state.transport.currentTime,
    transportTempo: state.transport.tempo,
    transportIsPlaying: state.transport.isPlaying,
    transportIsRecording: state.transport.isRecording,
    recordSession: state.recordSession,
    recordingClips: state.recordingClips,
    stepInputEnabled: state.stepInputEnabled,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    globalLocked: state.globalLocked,
    lockSettings: state.lockSettings,
    timeSignature: state.timeSignature,
    gridSize: state.gridSize,
    pixelsPerSecond: state.pixelsPerSecond,
    quantizePresets: state.quantizePresets,
    quantizePresetId: state.quantizePresetId,
    masterAutomationLanes: state.masterAutomationLanes,
    masterAutomationReadEnabled: state.masterAutomationReadEnabled,
    masterAutomationWriteEnabled: state.masterAutomationWriteEnabled,
    suspendedMasterAutomationState: state.suspendedMasterAutomationState,
    mixerSnapshots: state.mixerSnapshots,
    detachedPanels: state.detachedPanels,
    recentProjects: state.recentProjects,
    projectTemplates: state.projectTemplates,
    customToolbars: state.customToolbars,
    trackTemplates: state.trackTemplates,
    activeMidiEditorSessionId: state.activeMidiEditorSessionId,
    pianoRollTrackId: state.pianoRollTrackId,
    pianoRollClipId: state.pianoRollClipId,
    showPianoRoll: state.showPianoRoll,
    showPitchEditor: state.showPitchEditor,
    pitchEditorTrackId: state.pitchEditorTrackId,
    pitchEditorClipId: state.pitchEditorClipId,
    trackHeight: state.trackHeight,
    tcpWidth: state.tcpWidth,
  };
}

/**
 * KeyboardShortcutsModal - Searchable, categorized keyboard shortcuts reference
 * with rebinding support.
 */
export function KeyboardShortcutsModal({
  isOpen,
  onClose,
}: KeyboardShortcutsModalProps) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"keyboard" | "gestures">("keyboard");
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [listeningActionId, setListeningActionId] = useState<string | null>(
    null
  );
  const [capturedShortcut, setCapturedShortcut] = useState<string>("");
  const [bindingTarget, setBindingTarget] = useState<CustomShortcutTarget>("common");
  const [actionRunStatus, setActionRunStatus] = useState("");

  const {
    customShortcuts,
    customKeyboardProfiles,
    activeCustomKeyboardProfileId,
    keyboardShortcutProfileId,
    customActions,
    addCustomShortcutBinding,
    removeCustomShortcutBinding,
    setCustomShortcutBindings,
    removeCustomShortcut,
    resetCustomShortcuts,
  } =
    useDAWStore(
      useShallow((s) => ({
        customShortcuts: s.customShortcuts,
        customKeyboardProfiles: s.customKeyboardProfiles,
        activeCustomKeyboardProfileId: s.activeCustomKeyboardProfileId,
        keyboardShortcutProfileId: s.keyboardShortcutProfileId,
        customActions: s.customActions,
        addCustomShortcutBinding: s.addCustomShortcutBinding,
        removeCustomShortcutBinding: s.removeCustomShortcutBinding,
        setCustomShortcutBindings: s.setCustomShortcutBindings,
        removeCustomShortcut: s.removeCustomShortcut,
        resetCustomShortcuts: s.resetCustomShortcuts,
      }))
    );

  // Action availability is contextual. Subscribe only while the modal is open
  // and only to the explicit guard projection (never the entire DAW store).
  const actionAvailabilityInputs = useDAWStore(useShallow((state) => (
    isOpen ? selectShortcutAvailabilityInputs(state) : null
  )));
  void actionAvailabilityInputs;

  const actions = useMemo(() => getRegisteredActions(), [customActions]);
  const implicitProfileCreationBlocked = activeCustomKeyboardProfileId === null
    && customKeyboardProfiles.length >= MAX_CUSTOM_KEYBOARD_PROFILES;

  // Compute every effective binding in dispatch precedence order.
  const getEffectiveShortcuts = useCallback(
    (actionId: string, defaultShortcut?: string, shortcutAliases: readonly string[] = []): string[] => {
      const platform = getShortcutPlatform();
      const custom = resolveCustomShortcutBindings(customShortcuts, actionId, platform);
      if (custom !== undefined) return [...custom];
      const profileBindings = getProfileActionBindings(
        keyboardShortcutProfileId,
        actionId,
        platform,
      );
      if (profileBindings !== undefined) return [...profileBindings];
      return [defaultShortcut, ...shortcutAliases].filter(
        (shortcut): shortcut is string => typeof shortcut === "string" && Boolean(shortcut) && !shortcut.includes("("),
      );
    },
    [customShortcuts, keyboardShortcutProfileId]
  );

  const filtered = useMemo(() => {
    if (!search) return actions;
    const q = search.toLowerCase();
    return actions.filter((a) => {
      const effectiveShortcuts = getEffectiveShortcuts(a.id, a.shortcut, a.shortcutAliases);
      return (
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        effectiveShortcuts.some((shortcut) => shortcut.toLowerCase().includes(q))
      );
    });
  }, [actions, search, getEffectiveShortcuts]);

  // Group by category
  const grouped = useMemo(() => {
    const groups: Record<string, typeof filtered> = {};
    for (const action of filtered) {
      if (!groups[action.category]) groups[action.category] = [];
      groups[action.category].push(action);
    }
    return groups;
  }, [filtered]);

  // Rebinding temporarily owns the shared shortcut router, so capturing a new
  // binding cannot also execute the action currently assigned to that key.
  useEffect(() => {
    if (!listeningActionId) return;
    const previousContext = getActiveShortcutContext();
    const unregister = registerShortcutSurface(
      { kind: "application" },
      (event) => {
        if (shortcutExactlyMatches(event, "Esc")) {
          setListeningActionId(null);
          setCapturedShortcut("");
          return "handled";
        }

        const shortcut = toPressedShortcut(event);
        if (!shortcut) return "claimed_noop";
        setCapturedShortcut(shortcut);
        const conflicts = findShortcutAssignmentConflicts(
          listeningActionId,
          shortcut,
          bindingTarget,
        );
        if (conflicts.length > 0) {
          const conflictSummary = conflicts
            .map((conflict) => {
              const precedence = conflict.precedence === "same_precedence"
                ? "same priority"
                : conflict.precedence === "target_precedes"
                  ? "new assignment takes priority"
                  : conflict.precedence === "existing_precedes"
                    ? "existing assignment takes priority"
                    : "priority changes with focus";
              return `${conflict.actionName} (${conflict.sharedScopes.join(", ")}; ${precedence}; ${conflict.platforms.join(", ")})`;
            })
            .join("\n");
          setListeningActionId(null);
          void appDialogs.confirm(`${formatShortcut(shortcut)} is already used by:\n\n${conflictSummary}\n\nAssign it anyway?`).then(confirmed => {
            if (confirmed) addCustomShortcutBinding(listeningActionId, shortcut, bindingTarget);
            setCapturedShortcut("");
          });
          return "handled";
        }
        addCustomShortcutBinding(listeningActionId, shortcut, bindingTarget);
        setListeningActionId(null);
        setCapturedShortcut("");
        return "handled";
      },
      previousContext,
    );

    activateShortcutContext({ kind: "application" });
    return unregister;
  }, [addCustomShortcutBinding, bindingTarget, listeningActionId]);

  // Cancel listening when modal closes
  useEffect(() => {
    if (!isOpen) {
      setListeningActionId(null);
      setCapturedShortcut("");
      setActionRunStatus("");
    }
  }, [isOpen]);

  const handleStartRebind = (actionId: string) => {
    setListeningActionId(actionId);
    setCapturedShortcut("");
  };

  const handleResetSingle = (actionId: string) => {
    removeCustomShortcut(actionId, bindingTarget);
  };

  const hasAnyCustomShortcuts = Object.keys(customShortcuts).length > 0;
  const exportPrintSheet = nativeBridge.hasNativeBackend();

  const handlePrintCheatSheet = useCallback(() => {
    // Build grouped data for the printable view using all actions (not filtered by search)
    const allActions = getRegisteredActions();
    const platform = getShortcutPlatform();
    const profilePresentation = getKeyboardShortcutProfilePresentation(
      keyboardShortcutProfileId,
      platform,
    );
    const activeCustomProfile = customKeyboardProfiles.find(
      (profile) => profile.id === activeCustomKeyboardProfileId,
    );
    const printedProfileName = activeCustomProfile?.name ?? profilePresentation.profile.name;
    const printGroups: Record<string, { name: string; shortcut: string }[]> = {};
    for (const action of allActions) {
      const effectiveShortcuts = getEffectiveShortcuts(action.id, action.shortcut, action.shortcutAliases);
      if (effectiveShortcuts.length === 0) continue; // Only include actions that have shortcuts
      if (!printGroups[action.category]) printGroups[action.category] = [];
      printGroups[action.category].push({
        name: action.name,
        shortcut: effectiveShortcuts.map((shortcut) => formatShortcut(shortcut)).join(" / "),
      });
    }

    const categoriesHtml = Object.entries(printGroups)
      .map(
        ([category, items]) => `
        <div class="category">
          <h2>${escapePrintHtml(category)}</h2>
          <table>
            ${items
              .map(
                (item) => `
              <tr>
                <td class="action-name">${escapePrintHtml(item.name)}</td>
                <td class="shortcut"><kbd>${escapePrintHtml(item.shortcut)}</kbd></td>
              </tr>`
              )
              .join("")}
          </table>
        </div>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>OpenStudio - Keyboard Shortcuts</title>
  <link rel="stylesheet" href="data:text/css;charset=utf-8,${encodeURIComponent(keyboardShortcutsPrintCss)}">
</head>
<body>
  <h1>OpenStudio Keyboard Shortcuts</h1>
  <p class="subtitle">${escapePrintHtml(printedProfileName)} &middot; ${escapePrintHtml(profilePresentation.policyLabel)} &middot; ${escapePrintHtml(profilePresentation.availabilityLabel)}</p>
  <p class="subtitle">Generated on ${escapePrintHtml(new Date().toLocaleDateString())}</p>
  <div class="no-print print-actions">
    <button class="print-button" onclick="window.print()">
      Print / Save as PDF
    </button>
  </div>
  <div class="grid">
    ${categoriesHtml}
  </div>
</body>
</html>`;

    const printWindow = exportPrintSheet ? null : window.open("", "_blank");
    if (printWindow) {
      printWindow.opener = null;
      printWindow.document.write(html);
      printWindow.document.close();
      return;
    }
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "OpenStudio Keyboard Shortcuts.html";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [
    activeCustomKeyboardProfileId,
    customKeyboardProfiles,
    exportPrintSheet,
    getEffectiveShortcuts,
    keyboardShortcutProfileId,
  ]);

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Keyboard, Mouse & Trackpad"
      size="xl"
      footer={<div className="flex flex-col gap-2 w-full sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-500">
              {filtered.length} action{filtered.length !== 1 ? "s" : ""}
            </span>
            {hasAnyCustomShortcuts && (
              <Button
                variant="ghost"
                size="sm"
                className="text-[10px] text-orange-400 hover:text-orange-300"
                onClick={async () => {
                  if (
                    (await appDialogs.confirm("Reset all custom shortcuts to the selected profile?"))
                  ) {
                    resetCustomShortcuts();
                  }
                }}
              >
                Reset All
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="default" size="sm" onClick={handlePrintCheatSheet}>
              <Printer size={12} className="mr-1.5" aria-hidden="true" />
              {exportPrintSheet ? "Export Cheat Sheet" : "Print Cheat Sheet"}
            </Button>
            <Button variant="default" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {/* Search */}
        <div className="rounded-lg border border-daw-border bg-daw-dark/40 p-3">
          <InputProfileSelectors compact showDescriptions={false} />
          <p className="mt-3 text-xs text-neutral-400">Choose keyboard and mouse behavior independently. Changes apply immediately and are saved automatically.</p>
        </div>
        <div className="flex gap-1 border-b border-daw-border" role="group" aria-label="Input settings view">
          {(["keyboard", "gestures"] as const).map((item) => <button key={item} type="button"
            className={`flex min-h-10 items-center gap-2 border-b-2 px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-daw-accent ${view === item ? "border-daw-accent text-daw-text" : "border-transparent text-neutral-400 hover:text-daw-text"}`}
            aria-pressed={view === item} onClick={() => setView(item)} disabled={Boolean(listeningActionId)}>
            {item === "keyboard" ? <Keyboard size={16} /> : <Mouse size={16} />}
            {item === "keyboard" ? "Keyboard shortcuts" : "Mouse & gestures"}
          </button>)}
        </div>
        {view === "gestures" ? <InputGestureReference /> : <>
        <details className="group rounded-lg border border-daw-border">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-xs font-medium text-neutral-300 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-daw-accent">
            <ChevronDown size={14} className="-rotate-90 transition-transform group-open:rotate-0" />
            Custom profiles & platform overrides
          </summary>
          <div className="flex flex-col gap-3 p-3 pt-0">
        <CustomKeyboardProfileManager />

        <div className="grid gap-2 rounded-lg border border-daw-border bg-daw-dark/40 p-3 sm:grid-cols-[minmax(0,220px)_1fr] sm:items-end">
          <NativeSelect
            label="Edit overrides for"
            options={[
              { value: "common", label: "All platforms" },
              { value: "macos", label: "macOS" },
              { value: "windows", label: "Windows" },
              { value: "linux", label: "Linux" },
              { value: "other", label: "Other / fallback" },
            ]}
            value={bindingTarget}
            onChange={(value) => {
              if (["common", "macos", "windows", "linux", "other"].includes(String(value))) {
                setBindingTarget(String(value) as CustomShortcutTarget);
              }
            }}
            size="sm"
            fullWidth
            showPlaceholder={false}
          />
          <p className="text-[11px] leading-relaxed text-neutral-500">
            A platform-specific list replaces All platforms on that platform. An empty list intentionally disables the action there.
          </p>
        </div>
          </div>
        </details>

        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-neutral-400"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search shortcuts..."
            aria-label="Search keyboard shortcuts"
            className="block w-full"
            inputClassName="pl-9"
            fullWidth
            autoFocus={!listeningActionId}
          />
        </div>

        {/* Listening overlay */}
        {listeningActionId && (
          <div
            className="bg-daw-accent/20 border border-daw-accent rounded px-3 py-2 text-sm text-center"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="text-daw-accent font-semibold">
              Press a key combination...
            </span>
            {capturedShortcut && (
              <span className="ml-2 font-mono bg-neutral-700 px-2 py-0.5 rounded text-white">
                {capturedShortcut}
              </span>
            )}
            <div className="text-xs text-neutral-400 mt-1">
              Press Esc to cancel
            </div>
          </div>
        )}

        <div className="text-xs text-neutral-500 px-1">
          Click an action to run it, or Add key to customize it. Scoped bindings apply only in their named editors.
        </div>
        {actionRunStatus && (
          <div
            className="rounded border border-orange-500/40 bg-orange-500/10 px-2 py-1 text-xs text-orange-200"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {actionRunStatus}
          </div>
        )}

        {/* Shortcuts List */}
        <div className="flex items-center justify-between gap-2 text-xs text-neutral-400">
          <span>{filtered.length} actions</span>
          <div className="flex gap-3">
            <button type="button" className="min-h-8 rounded px-1 hover:text-white focus-visible:ring-2 focus-visible:ring-daw-accent" onClick={() => setCollapsedCategories(new Set())}>Expand all</button>
            <button type="button" className="min-h-8 rounded px-1 hover:text-white focus-visible:ring-2 focus-visible:ring-daw-accent" onClick={() => setCollapsedCategories(new Set(Object.keys(grouped)))}>Collapse all</button>
          </div>
        </div>
        <div className="min-w-0 flex-none">
          {Object.entries(grouped).map(([category, categoryActions]) => (
            <div key={category} className="mb-2 overflow-hidden rounded-lg border border-daw-border">
              <h3><button type="button" className="flex min-h-10 w-full items-center gap-2 bg-white/5 px-3 text-left text-xs font-semibold text-neutral-300 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-daw-accent"
                aria-expanded={Boolean(search) || !collapsedCategories.has(category)} aria-controls={`shortcut-category-${category}`}
                onClick={() => setCollapsedCategories((previous) => { const next = new Set(previous); if (next.has(category)) next.delete(category); else next.add(category); return next; })}>
                <ChevronDown size={14} className={!search && collapsedCategories.has(category) ? "-rotate-90" : ""} />
                {category}<span className="ml-auto rounded bg-black/20 px-2 py-0.5 font-normal text-neutral-400">{categoryActions.length}</span>
              </button></h3>
              <div id={`shortcut-category-${category}`} hidden={!search && collapsedCategories.has(category)} className="p-1">
                {categoryActions.map((action) => {
                  const currentPlatform = getShortcutPlatform();
                  const isCustom = hasCustomShortcutOverride(
                    customShortcuts,
                    action.id,
                    currentPlatform,
                  );
                  const targetBindings = getCustomShortcutTargetBindings(
                    customShortcuts[action.id],
                    bindingTarget,
                  );
                  const hasTargetOverride = targetBindings !== undefined;
                  const targetBindingList = targetBindings ?? [];
                  const targetBindingCapacityReached =
                    targetBindingList.length >= MAX_CUSTOM_SHORTCUT_BINDINGS_PER_TARGET;
                  const effectiveShortcuts = getEffectiveShortcuts(
                    action.id,
                    action.shortcut,
                    action.shortcutAliases,
                  );
                  const profileShortcuts = getProfileActionBindings(
                    keyboardShortcutProfileId,
                    action.id,
                    getShortcutPlatform(),
                  ) ?? [action.shortcut, ...(action.shortcutAliases ?? [])].filter(
                    (shortcut): shortcut is string => typeof shortcut === "string" && Boolean(shortcut) && !shortcut.includes("("),
                  );
                  const shortcutScopeLabels = getActionShortcutScopes(action, keyboardShortcutProfileId).map(
                    (scope) => getActionShortcutScopeLabel(scope),
                  );
                  const shortcutScopeLabel = shortcutScopeLabels.join(", ");
                  const canRebind = true;
                  const isListening = listeningActionId === action.id;
                  const availability = getShortcutActionAvailability(action);
                  const unavailableReasonId = `shortcut-action-unavailable-${action.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

                  return (
                    <div
                      key={action.id}
                      className={`group flex flex-wrap items-center justify-between gap-2 rounded px-2 py-2 text-xs ${
                        isListening
                          ? "bg-daw-accent/10 ring-1 ring-daw-accent"
                          : "hover:bg-neutral-800"
                      }`}
                    >
                      <button
                        type="button"
                        className="min-w-40 flex-1 rounded text-left text-daw-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-daw-accent disabled:cursor-default aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                        onClick={() => {
                          if (!listeningActionId) {
                            const result = executeShortcutActionFromModal(action, onClose);
                            setActionRunStatus(result.available
                              ? ""
                              : `${action.name}: ${result.reason ?? "Unavailable"}`);
                          }
                        }}
                        disabled={Boolean(listeningActionId)}
                        aria-disabled={!availability.available || undefined}
                        aria-describedby={!availability.available ? unavailableReasonId : undefined}
                        title={!availability.available
                          ? `${action.name} — ${availability.reason}`
                          : action.name}
                      >
                        <span className="block break-words">{action.name}</span>
                      </button>
                      {!availability.available && (
                        <span
                          id={unavailableReasonId}
                          className="sr-only"
                        >
                          {availability.reason}
                        </span>
                      )}

                      <div className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1.5">
                        {/* Shortcut badge */}
                        {effectiveShortcuts.length > 0 ? (
                          <>
                            <span className="flex flex-wrap items-center gap-1">
                              {effectiveShortcuts.map((shortcut, index) => (
                                <span
                                  key={`${shortcut}-${index}`}
                                  className={`text-xs px-1.5 py-0.5 rounded font-mono ${
                                    isCustom
                                      ? "bg-daw-accent/30 text-daw-accent font-bold border border-daw-accent/50"
                                      : "text-daw-text-muted bg-neutral-700"
                                  }`}
                                  title={
                                    isCustom
                                      ? `Custom (profile: ${profileShortcuts.map((binding) => formatShortcut(binding)).join(" / ") || "none"})`
                                      : undefined
                                  }
                                >
                                  {formatShortcut(shortcut)}
                                </span>
                              ))}
                            </span>
                          </>
                        ) : (
                          <span
                            className={`text-xs ${isCustom ? "text-orange-300" : "text-neutral-500"}`}
                            title={isCustom ? "Intentionally unassigned by custom binding" : "Unassigned in the selected profile"}
                          >
                            {isCustom ? "Unassigned (custom)" : "Unassigned"}
                          </span>
                        )}
                        <span className="text-[10px] uppercase tracking-wide text-daw-text-muted/70">
                          {shortcutScopeLabel}
                        </span>

                        {hasTargetOverride && (
                          <span className="flex flex-wrap items-center gap-1" aria-label={`${bindingTarget} custom bindings`}>
                            <span className="text-[10px] uppercase text-daw-accent/80">
                              {bindingTarget === "common" ? "All" : bindingTarget}
                            </span>
                            {targetBindingList.length > 0 ? targetBindingList.map((shortcut) => (
                              <button
                                key={shortcut}
                                type="button"
                                className="rounded border border-daw-accent/50 bg-daw-accent/20 px-1.5 py-0.5 font-mono text-[10px] text-daw-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-daw-accent"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  removeCustomShortcutBinding(action.id, shortcut, bindingTarget);
                                }}
                                disabled={Boolean(listeningActionId)}
                                aria-label={`Remove ${formatShortcut(shortcut)} from ${action.name} for ${bindingTarget}`}
                                title="Remove this binding"
                              >
                                {formatShortcut(shortcut)} ×
                              </button>
                            )) : (
                              <span className="text-[10px] text-orange-300">Disabled here</span>
                            )}
                          </span>
                        )}

                        {/* Add another binding */}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-7 px-2 py-0.5 text-[11px] text-neutral-300"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!canRebind) return;
                            handleStartRebind(action.id);
                          }}
                          disabled={!!listeningActionId
                            || !canRebind
                            || targetBindingCapacityReached
                            || implicitProfileCreationBlocked}
                          title={implicitProfileCreationBlocked
                            ? `Delete a custom profile before adding bindings (limit ${MAX_CUSTOM_KEYBOARD_PROFILES})`
                            : targetBindingCapacityReached
                            ? `Maximum of ${MAX_CUSTOM_SHORTCUT_BINDINGS_PER_TARGET} bindings for this target`
                            : canRebind
                              ? `Add a ${bindingTarget} binding`
                              : `${shortcutScopeLabel} shortcut`}
                          aria-label={`Rebind ${action.name}`}
                        >
                          Add key
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-7 px-2 py-0.5 text-[11px] text-orange-300"
                          onClick={(event) => {
                            event.stopPropagation();
                            setCustomShortcutBindings(action.id, [], bindingTarget);
                          }}
                          disabled={Boolean(listeningActionId) || implicitProfileCreationBlocked}
                          aria-label={`Disable ${action.name} for ${bindingTarget}`}
                          title={`Intentionally unassign for ${bindingTarget}`}
                        >
                          Disable
                        </Button>

                        {/* Inherit button (only visible for the selected target override) */}
                        {hasTargetOverride && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-7 px-2 py-0.5 text-[11px] text-orange-300"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleResetSingle(action.id);
                            }}
                            disabled={!!listeningActionId}
                            aria-label={`Remove ${bindingTarget} override for ${action.name}`}
                          >
                            Inherit
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {Object.keys(grouped).length === 0 && (
            <div className="text-center text-daw-text-muted text-sm py-4">
              No shortcuts found for &quot;{search}&quot;
            </div>
          )}
        </div>
        </>}

      </div>
    </Modal>
  );
}

import { createStateFieldSelector } from "../utils/stateFieldSelector";
import { appDialogs } from "../services/appDialogs";
import { useProductionJob, type ProductionJobState } from "../services/productionJobs";
import { placePopup } from "../utils/popupPlacement";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Repeat,
  Circle,
  Play,
  Square,
  Undo2,
  Redo2,
  Grid3x3,
  Check,
  ChevronDown,
  SlidersHorizontal,
  Settings,
  Blend,
  MousePointer,
  Scissors,
  VolumeX,
  Wand2,
} from "lucide-react";
import { usePitchEditorStore } from "../store/pitchEditorStore";
import {
  getActionShortcutScopeLabel,
  registerScopedActionExecutor,
} from "../store/actionRegistry";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { Button, NativeSelect } from "./ui";
import { getEffectiveShortcutLabel } from "../utils/inputProfileHelp";
import {
  activateShortcutContext,
  getActiveShortcutContext,
  subscribeShortcutContext,
} from "../utils/shortcutContext";
import { useTransientOverlayShortcutScope } from "../utils/modalShortcutScope";
import {
  calculateGridInterval,
  GRID_TYPE_MODE_OPTIONS,
  SNAP_TYPE_OPTIONS,
  getGridSizeLabel,
  getQuantizePresetById,
  ticksToSeconds,
  type GridSize,
  type SnapType,
} from "../utils/snapToGrid";

interface MainToolbarProps {
  onOpenSettings: () => void;
  onToggleMixer?: () => void;
  showMixer?: boolean;
}

// A single pack being available or unavailable says nothing about the other tools.
export function aiSetupActivity(job: Pick<ProductionJobState, "mode" | "busy" | "phase" | "error">) {
  if (!job.busy || !(job.mode.endsWith("Setup") || job.mode === "speechCloneUninstall")) return "";
  return job.error ? "Recheck the current task" : job.phase || "Preparing model files…";
}

export function MainToolbar({
  onOpenSettings,
  onToggleMixer,
  showMixer,
}: MainToolbarProps) {
  const [selectMainToolbarShortcuts] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    keyboardShortcutProfileId: (s) => s.keyboardShortcutProfileId,
    customShortcuts: (s) => s.customShortcuts,
  }));
  const [selectMainToolbarControls] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    isPlaying: (s) => s.transport.isPlaying,
    isPaused: (s) => s.transport.isPaused,
    isRecording: (s) => s.transport.isRecording,
    isPreparingToRecord: (s) => s.isPreparingToRecord,
    loopEnabled: (s) => s.transport.loopEnabled,
    play: (s) => s.play,
    toggleRecord: (s) => s.toggleRecord,
    stop: (s) => s.stop,
    toggleLoop: (s) => s.toggleLoop,
    tracks: (s) => s.tracks,
    snapEnabled: (s) => s.snapEnabled,
    snapType: (s) => s.snapType,
    setSnapType: (s) => s.setSnapType,
    gridSize: (s) => s.gridSize,
    setGridSize: (s) => s.setGridSize,
    quantizePresetId: (s) => s.quantizePresetId,
    quantizePresets: (s) => s.quantizePresets,
    setQuantizePresetId: (s) => s.setQuantizePresetId,
    saveQuantizePreset: (s) => s.saveQuantizePreset,
    renameQuantizePreset: (s) => s.renameQuantizePreset,
    removeQuantizePreset: (s) => s.removeQuantizePreset,
    restoreFactoryQuantizePresets: (s) => s.restoreFactoryQuantizePresets,
    toggleSnap: (s) => s.toggleSnap,
    undo: (s) => s.undo,
    redo: (s) => s.redo,
    canUndo: (s) => s.canUndo,
    canRedo: (s) => s.canRedo,
    autoCrossfade: (s) => s.autoCrossfade,
    toggleAutoCrossfade: (s) => s.toggleAutoCrossfade,
    toolMode: (s) => s.toolMode,
    setToolMode: (s) => s.setToolMode,
    toggleSplitTool: (s) => s.toggleSplitTool,
    toggleMuteTool: (s) => s.toggleMuteTool,
    aiToolsStatus: (s) => s.aiToolsStatus,
    openAiToolsSetup: (s) => s.openAiToolsSetup,
  }));

  const [showQuantizePanel, setShowQuantizePanel] = useState(false);
  const [quantizeApplyState, setQuantizeApplyState] = useState<"idle" | "applied">("idle");
  const gridPanelRef = useRef<HTMLSpanElement | null>(null);
  const gridPopupRef = useRef<HTMLDivElement>(null);
  const applyCloseTimerRef = useRef<number | null>(null);
  useTransientOverlayShortcutScope(
    showQuantizePanel,
    () => {
      setShowQuantizePanel(false);
      gridPanelRef.current?.querySelector("button")?.focus({ preventScroll: true });
    },
  );

  useEffect(() => registerScopedActionExecutor(
    { kind: "application" },
    (actionId) => {
      if (actionId === "view.openGridQuantizePanel") {
        setShowQuantizePanel(true);
        return "handled";
      }
      if (actionId === "edit.applyCurrentQuantize") {
        handleApplyQuantize();
        return "handled";
      }
      return "unmatched";
    },
    ["view.openGridQuantizePanel", "edit.applyCurrentQuantize"],
  ), []);
  const { keyboardShortcutProfileId, customShortcuts } = useDAWStore(useShallow(selectMainToolbarShortcuts));
  const shortcuts = useMemo(() => ({
    mixer: getEffectiveShortcutLabel("view.toggleMixer", "Ctrl+M"),
    loop: getEffectiveShortcutLabel("transport.loop", "L"),
    record: getEffectiveShortcutLabel("transport.record", "R"),
    undo: getEffectiveShortcutLabel("edit.undo", "Ctrl+Z"),
    redo: getEffectiveShortcutLabel("edit.redo", "Ctrl+Shift+Z"),
    selectTool: getEffectiveShortcutLabel("tools.selectTool", "V"),
    splitTool: getEffectiveShortcutLabel("tools.splitTool", "B"),
    muteTool: getEffectiveShortcutLabel("tools.muteTool", "X"),
    smartTool: getEffectiveShortcutLabel("tools.smartTool", "Y"),
  }), [keyboardShortcutProfileId, customShortcuts]);
  const mixerShortcut = shortcuts.mixer;
  const loopShortcut = shortcuts.loop;
  const recordShortcut = shortcuts.record;
  const undoShortcut = shortcuts.undo;
  const redoShortcut = shortcuts.redo;
  const selectToolShortcut = shortcuts.selectTool;
  const splitToolShortcut = shortcuts.splitTool;
  const muteToolShortcut = shortcuts.muteTool;
  const smartToolShortcut = shortcuts.smartTool;
  const timelineScopeLabel = getActionShortcutScopeLabel("timeline");
  const {
    isPlaying,
    isPaused,
    isRecording,
    isPreparingToRecord,
    loopEnabled,
    play,
    toggleRecord,
    stop,
    toggleLoop,
    tracks,
    snapEnabled,
    snapType,
    setSnapType,
    gridSize,
    setGridSize,
    quantizePresetId,
    quantizePresets,
    setQuantizePresetId,
    saveQuantizePreset,
    renameQuantizePreset,
    removeQuantizePreset,
    restoreFactoryQuantizePresets,
    toggleSnap,
    undo,
    redo,
    canUndo,
    canRedo,
    autoCrossfade,
    toggleAutoCrossfade,
    toolMode,
    setToolMode,
    toggleSplitTool,
    toggleMuteTool,
    aiToolsStatus,
    openAiToolsSetup,
  } = useDAWStore(
    useShallow(selectMainToolbarControls),
  );

  // Toolbar history follows the last interacted edit surface, not visibility.
  const activeShortcutContext = useSyncExternalStore(
    subscribeShortcutContext,
    getActiveShortcutContext,
    getActiveShortcutContext,
  );
  const peUndo = usePitchEditorStore((s) => s.undo);
  const peRedo = usePitchEditorStore((s) => s.redo);
  const peUndoStack = usePitchEditorStore((s) => s.undoStack);
  const peRedoStack = usePitchEditorStore((s) => s.redoStack);

  const pitchOwnsHistory = activeShortcutContext.kind === "pitch_editor";
  const effectiveUndo = pitchOwnsHistory ? peUndo : undo;
  const effectiveRedo = pitchOwnsHistory ? peRedo : redo;
  const effectiveCanUndo = pitchOwnsHistory ? peUndoStack.length > 0 : canUndo;
  const effectiveCanRedo = pitchOwnsHistory ? peRedoStack.length > 0 : canRedo;
  const hasArmedTracks = tracks.some((t) => t.armed);
  const gridOptions = useMemo(
    () => [...GRID_TYPE_MODE_OPTIONS],
    [],
  );
  const quantizeOptions = useMemo(
    () => quantizePresets.map((preset) => ({
      value: preset.id,
      label: preset.name,
    })),
    [quantizePresets],
  );
  const selectedQuantizePreset = useMemo(
    () => getQuantizePresetById(quantizePresets, quantizePresetId),
    [quantizePresetId, quantizePresets],
  );
  const toolbarGridLabel = getGridSizeLabel(
    gridSize === "use_quantize" ? selectedQuantizePreset.gridSize : gridSize,
  );

  // The grid trigger can wrap to the left edge when text or display scale increases.
  useLayoutEffect(() => {
    const anchor = gridPanelRef.current;
    const popup = gridPopupRef.current;
    if (!showQuantizePanel || !anchor || !popup) return;
    const toolbar = anchor.closest('[role="toolbar"]');
    const place = () => {
      // The native title strip and menu bar sit above the toolbar stacking context.
      const top = Math.max(0, toolbar?.getBoundingClientRect().top ?? 0);
      const height = window.innerHeight - top;
      popup.style.maxHeight = `${Math.max(0, height - 16)}px`;
      const trigger = anchor.getBoundingClientRect();
      const box = popup.getBoundingClientRect();
      const position = placePopup(
        { width: window.innerWidth, height },
        box,
        { x: trigger.right - box.width, y: trigger.bottom - top + 4 },
      );
      popup.style.left = `${position.left}px`;
      popup.style.top = `${top + position.top}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(popup);
    observer.observe(anchor);
    if (toolbar) observer.observe(toolbar);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [showQuantizePanel]);

  useEffect(() => {
    if (!showQuantizePanel) return undefined;
    setQuantizeApplyState("idle");
    const handlePointerDown = (event: MouseEvent) => {
      if (!gridPanelRef.current?.contains(event.target as Node)) {
        setShowQuantizePanel(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [showQuantizePanel]);

  useEffect(() => {
    return () => {
      if (applyCloseTimerRef.current !== null) {
        window.clearTimeout(applyCloseTimerRef.current);
      }
    };
  }, []);

  const handleApplyQuantize = () => {
    const state = useDAWStore.getState();
    const preset = getQuantizePresetById(state.quantizePresets, state.quantizePresetId);
    const gridSeconds = calculateGridInterval(
      state.transport.tempo,
      state.timeSignature,
      preset.gridSize,
      {
        quantizePreset: preset,
        quantizeGridSize: preset.gridSize,
        pixelsPerSecond: state.pixelsPerSecond,
      },
    );

    if (state.pianoRollTrackId && state.pianoRollClipId) {
      state.quantizeSelectedMIDINotes(
        state.pianoRollTrackId,
        state.pianoRollClipId,
        gridSeconds,
        preset.strength,
        {
          presetId: preset.id,
          gridSize: preset.gridSize,
          mode: "start",
          swing: preset.swing,
          groovePreset: preset.groovePreset,
          tupletDivisions: preset.tupletDivisions,
          catchRangeMs: ticksToSeconds(preset.catchRangeTicks, state.transport.tempo) * 1000,
          safeRangeMs: ticksToSeconds(preset.safeRangeTicks, state.transport.tempo) * 1000,
          randomizeMs: ticksToSeconds(preset.roughTicks, state.transport.tempo) * 1000,
          moveControllers: preset.moveControllers,
        },
      );
    } else {
      state.quantizeSelectedClips();
    }

    setQuantizeApplyState("applied");
    if (applyCloseTimerRef.current !== null) {
      window.clearTimeout(applyCloseTimerRef.current);
    }
    applyCloseTimerRef.current = window.setTimeout(() => {
      setShowQuantizePanel(false);
      setQuantizeApplyState("idle");
      applyCloseTimerRef.current = null;
    }, 450);
  };

  const handleSavePreset = async () => {
    const name = (await appDialogs.prompt("Quantize preset name:", selectedQuantizePreset.name));
    if (!name) return;
    saveQuantizePreset(name, selectedQuantizePreset);
  };

  const handleRenamePreset = async () => {
    if (selectedQuantizePreset.isFactory) return;
    const name = (await appDialogs.prompt("Rename quantize preset:", selectedQuantizePreset.name));
    if (!name) return;
    renameQuantizePreset(selectedQuantizePreset.id, name);
  };

  const handleRemovePreset = async () => {
    if (selectedQuantizePreset.isFactory) return;
    if (!(await appDialogs.confirm(`Remove quantize preset "${selectedQuantizePreset.name}"?`))) return;
    removeQuantizePreset(selectedQuantizePreset.id);
  };

  const handleAiToolsClick = () => {
    openAiToolsSetup();
  };

  const modelActivity = useProductionJob(aiSetupActivity);
  const aiSetupBusy = aiToolsStatus.installInProgress || !!modelActivity;
  const aiActivity = modelActivity || (aiToolsStatus.installInProgress ? aiToolsStatus.message || "Installing AI tools…" : "");
  const aiToolsTitle = "AI Tools Setup · " + (aiActivity || "Manage models for music, stems, speech and language");
  const aiButtonProgress = Math.max(0, Math.min(1, aiToolsStatus.progress || 0));

  return (
    <div
      className="relative z-[2000] min-h-12 flex-wrap py-1 overflow-visible bg-neutral-900 border-b border-b-neutral-950 flex items-center px-4 gap-x-4 gap-y-1 shrink-0"
      data-workspace-region="toolbar" tabIndex={-1}
      data-comfortable-controls
      role="toolbar"
      aria-label="Main Toolbar"
    >
      {/* Transport Section */}
      <div
        className="flex items-center gap-1"
        role="group"
        aria-label="Transport Controls"
      >
        <Button
          variant="purple"
          size="icon-lg"
          active={loopEnabled}
          onClick={toggleLoop}
          title={`Toggle Loop (${loopShortcut})`}
          aria-label={loopEnabled ? "Disable Loop" : "Enable Loop"}
        >
          <Repeat size={16} />
        </Button>
        <Button
          variant="danger"
          size="icon-lg"
          active={isRecording}
          disabled={!hasArmedTracks && !isRecording && !isPreparingToRecord}
          onClick={() => toggleRecord()}
          title={isPreparingToRecord ? "Cancel recording preparation" : isRecording || hasArmedTracks ? `Record (${recordShortcut})` : "Arm a track to record"}
          aria-label={isPreparingToRecord ? "Cancel recording preparation" : isRecording || hasArmedTracks ? "Record" : "Arm a track to record"}
        >
          <Circle size={16} fill="currentColor" />
        </Button>
        <Button
          variant="success"
          size="icon-lg"
          active={isPlaying}
          disabled={isPreparingToRecord}
          onClick={() => play()}
          title="Play (Space)"
          aria-label="Play"
        >
          <Play size={16} fill="currentColor" />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          disabled={!isPlaying && !isPaused && !isPreparingToRecord}
          onClick={() => stop()}
          title="Stop (Space)"
          aria-label="Stop"
        >
          <Square size={14} fill="currentColor" />
        </Button>
      </div>

      <div className="w-px h-6 bg-neutral-700"></div>

      {/* Edit Tools */}
      <div
        className="flex items-center gap-1"
        role="group"
        aria-label="Edit Tools"
      >
        <Button
          variant="default"
          size="icon-lg"
          disabled={!effectiveCanUndo}
          onClick={effectiveUndo}
          title={`Undo (${undoShortcut})`}
          aria-label="Undo"
        >
          <Undo2 size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          disabled={!effectiveCanRedo}
          onClick={effectiveRedo}
          title={`Redo (${redoShortcut})`}
          aria-label="Redo"
        >
          <Redo2 size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          active={snapEnabled}
          onClick={toggleSnap}
          title={
            snapEnabled
              ? "Snap Enabled (Click to disable)"
              : "Snap Disabled (Click to enable)"
          }
          aria-label={
            snapEnabled ? "Disable Snap to Grid" : "Enable Snap to Grid"
          }
        >
          <Grid3x3 size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          active={autoCrossfade}
          onClick={toggleAutoCrossfade}
          title={
            autoCrossfade
              ? "Auto-Crossfade On (Click to disable)"
              : "Auto-Crossfade Off (Click to enable)"
          }
          aria-label={
            autoCrossfade ? "Disable Auto-Crossfade" : "Enable Auto-Crossfade"
          }
        >
          <Blend size={16} />
        </Button>
      </div>

      <div className="w-px h-6 bg-neutral-700"></div>

      {/* Tool Mode */}
      <div
        className="flex items-center gap-1"
        role="group"
        aria-label="Tool Mode"
      >
        <Button
          variant="default"
          size="icon-lg"
          active={toolMode === "select"}
          onClick={() => setToolMode("select")}
          title={`Select Tool (${timelineScopeLabel}: ${selectToolShortcut})`}
          aria-label="Select Tool"
        >
          <MousePointer size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          active={toolMode === "split"}
          onClick={toggleSplitTool}
          title={`Split Tool (${timelineScopeLabel}: ${splitToolShortcut})`}
          aria-label="Split Tool"
        >
          <Scissors size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          active={toolMode === "mute"}
          onClick={toggleMuteTool}
          title={`Mute Tool (${timelineScopeLabel}: ${muteToolShortcut})`}
          aria-label="Mute Tool"
        >
          <VolumeX size={16} />
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          active={toolMode === "smart"}
          onClick={() => setToolMode("smart")}
          title={`Smart Tool (${timelineScopeLabel}: ${smartToolShortcut}) - auto-switches between move/trim/fade`}
          aria-label="Smart Tool"
        >
          <Wand2 size={16} />
        </Button>
      </div>

      <div className="w-px h-6 bg-neutral-700"></div>

      {/* View Toggles - Mixer Now Works! */}
      <div
        className="flex items-center gap-1"
        role="group"
        aria-label="View Toggles"
      >
        <Button
          variant="default"
          size="icon-lg"
          active={showMixer}
          onClick={onToggleMixer}
          title={`Toggle Mixer (${mixerShortcut})`}
          aria-label={showMixer ? "Hide Mixer" : "Show Mixer"}
        >
          <SlidersHorizontal size={16} />
        </Button>
      </div>

      <div className="flex-1" />

      {/* Settings */}
      <div className="flex items-center gap-1">
        <span className="relative inline-flex" ref={gridPanelRef}>
          <Button
            variant="default"
            size="sm"
            active={showQuantizePanel}
            aria-expanded={showQuantizePanel}
            aria-controls={showQuantizePanel ? "toolbar-grid-options" : undefined}
            onClick={() => setShowQuantizePanel((value) => !value)}
            title="Grid, Snap, and Quantize settings"
            aria-label="Grid, Snap, and Quantize settings"
          >
            Grid: {toolbarGridLabel}
            <ChevronDown size={14} />
          </Button>
          {showQuantizePanel && (
            <div
              ref={gridPopupRef}
              id="toolbar-grid-options"
              role="group"
              aria-label="Grid, Snap, and Quantize"
              className="fixed z-[3000] max-h-[calc(100dvh-16px)] w-80 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-lg border border-daw-border-light bg-daw-panel p-3 text-xs text-daw-text shadow-xl"
              onPointerDownCapture={() => activateShortcutContext({ kind: "modal" })}
              onFocusCapture={() => activateShortcutContext({ kind: "modal" })}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-normal text-daw-text-muted">Grid / Snap</div>
                  <div className="truncate text-sm font-semibold text-daw-text">{toolbarGridLabel}</div>
                </div>
                <Button
                  variant={quantizeApplyState === "applied" ? "success" : "primary"}
                  size="sm"
                  onClick={handleApplyQuantize}
                  disabled={quantizeApplyState === "applied"}
                >
                  <Check size={13} />
                  {quantizeApplyState === "applied" ? "Applied" : "Apply"}
                </Button>
              </div>

              <div className="grid grid-cols-[min(38%,7rem)_minmax(0,1fr)] items-center gap-x-2 gap-y-2 border-t border-daw-border-light pt-3 text-xs">
                <span className="text-daw-text-muted">Snap Type</span>
                <NativeSelect
                  size="sm"
                  fullWidth
                  className="bg-daw-dark! text-daw-text! border-daw-border-light!"
                  options={[...SNAP_TYPE_OPTIONS]}
                  value={snapType}
                  onChange={(value) => setSnapType(value as SnapType)}
                  aria-label="Snap Type"
                  title="Snap Type"
                />
                <span className="text-daw-text-muted">Grid Mode</span>
                <NativeSelect
                  size="sm"
                  fullWidth
                  className="bg-daw-dark! text-daw-text! border-daw-border-light!"
                  options={gridOptions}
                  value={gridSize}
                  onChange={(value) => setGridSize(value as GridSize)}
                  aria-label="Grid Mode"
                  title="Grid Mode"
                />
                <span className="text-daw-text-muted">Quantize</span>
                <NativeSelect
                  size="sm"
                  fullWidth
                  className="bg-daw-dark! text-daw-text! border-daw-border-light!"
                  options={quantizeOptions}
                  value={quantizePresetId}
                  onChange={(value) => setQuantizePresetId(String(value))}
                  aria-label="Quantize Presets"
                  title="Quantize Presets"
                />
              </div>

              <div className="mt-3 grid grid-cols-[min(38%,7rem)_minmax(0,1fr)] gap-x-2 gap-y-1 border-t border-daw-border-light pt-3 text-xs">
                <span className="text-daw-text-muted">Strength</span>
                <span>{Math.round(selectedQuantizePreset.strength * 100)}%</span>
                <span className="text-daw-text-muted">Swing</span>
                <span>{Math.round(selectedQuantizePreset.swing * 100)}%</span>
                <span className="text-daw-text-muted">Tuplet</span>
                <span>{selectedQuantizePreset.tupletDivisions > 1 ? selectedQuantizePreset.tupletDivisions : "Off"}</span>
                <span className="text-daw-text-muted">Catch/Safe</span>
                <span>{selectedQuantizePreset.catchRangeTicks} / {selectedQuantizePreset.safeRangeTicks} ticks</span>
                <span className="text-daw-text-muted">Rough</span>
                <span>{selectedQuantizePreset.roughTicks} ticks</span>
              </div>

              <div className="mt-3 flex flex-wrap justify-end gap-1.5 border-t border-daw-border-light pt-3">
                <Button variant="secondary" size="sm" onClick={handleSavePreset}>Save</Button>
                <Button variant="secondary" size="sm" onClick={handleRenamePreset} disabled={selectedQuantizePreset.isFactory}>Rename</Button>
                <Button variant="secondary" size="sm" onClick={handleRemovePreset} disabled={selectedQuantizePreset.isFactory}>Remove</Button>
                <Button variant="secondary" size="sm" onClick={restoreFactoryQuantizePresets}>Restore</Button>
              </div>
            </div>
          )}
        </span>
        <Button
          variant={aiSetupBusy ? "primary" : "default"}
          size="icon-lg"
          active={aiSetupBusy}
          onClick={() => void handleAiToolsClick()}
          title={aiToolsTitle}
          aria-label="AI Tools"
          aria-busy={aiSetupBusy}
          aria-description={aiActivity || undefined}
          className="relative"
        >
          <span className="text-[10px] font-black leading-none tracking-normal">AI</span>
          {aiSetupBusy && <span aria-hidden className="absolute inset-x-1 bottom-1 h-0.5 overflow-hidden rounded bg-white/20">
            <span className={"block h-full bg-white " + (modelActivity || !aiButtonProgress ? "motion-safe:animate-pulse" : "")}
              style={{ width: modelActivity || !aiButtonProgress ? "100%" : `${aiButtonProgress * 100}%` }} />
          </span>}
        </Button>
        <Button
          variant="default"
          size="icon-lg"
          onClick={onOpenSettings}
          title="Audio Settings"
          aria-label="Audio Settings"
        >
          <Settings size={16} />
        </Button>
      </div>
    </div>
  );
}

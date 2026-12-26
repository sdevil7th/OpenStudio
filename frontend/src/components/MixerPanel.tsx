import { createStateFieldSelector } from "../utils/stateFieldSelector";
import { appDialogs } from "../services/appDialogs";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";

import { X, Save, Trash2, ExternalLink, ArrowDownToLine, Plus, Power } from "lucide-react";
import { ChannelStrip } from "./ChannelStrip";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { SortableTrack } from "./SortableTrack";
import { DetachablePanel } from "./DetachablePanel";
import { useDAWStore, Track, MixerSnapshot } from "../store/useDAWStore";
import { useShallow } from "zustand/react/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { editFXStage } from "../utils/stageFXHistory";
import { Button } from "./ui";
import { PluginActivity } from "./PluginActivity";
import { paintPluginActivity, waitForPluginEditor } from "../utils/pluginActivity";
import { useCallback, useState, useEffect, useRef, useId } from "react";
import { useTransientOverlayShortcutScope } from "../utils/modalShortcutScope";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import {
  activateShortcutContext,
  registerShortcutSurface,
} from "../utils/shortcutContext";

interface MixerPanelProps {
  dockedHeight?: number;
  maxDockedHeight?: number;
  onResize?: (height: number, persist?: boolean) => void;
  isVisible: boolean;
  isDetached?: boolean;
  renderInOwnWindow?: boolean;
  onDetach?: () => void;
  onAttach?: () => void;
  onClose?: () => void;
}

export function MixerPanel({
  dockedHeight = 340,
  maxDockedHeight = 1200,
  onResize,
  isVisible,
  isDetached = false,
  renderInOwnWindow = false,
  onDetach,
  onAttach,
  onClose,
}: MixerPanelProps) {
  const [selectMixerPanelControls] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    tracks: (s) => s.tracks,
    masterVolume: (s) => s.masterVolume,
    masterPan: (s) => s.masterPan,
    masterFxCount: (s) => s.masterFxCount,
    masterAutomationLanes: (s) => s.masterAutomationLanes,
    showMasterAutomation: (s) => s.showMasterAutomation,
    masterAutomationReadEnabled: (s) => s.masterAutomationReadEnabled,
    masterAutomationWriteEnabled: (s) => s.masterAutomationWriteEnabled,
    toggleMixer: (s) => s.toggleMixer,
    reorderTrack: (s) => s.reorderTrack,
    selectedTrackIds: (s) => s.selectedTrackIds,
    selectTrack: (s) => s.selectTrack,
    deselectAllTracks: (s) => s.deselectAllTracks,
    mixerSnapshots: (s) => s.mixerSnapshots,
    saveMixerSnapshot: (s) => s.saveMixerSnapshot,
    recallMixerSnapshot: (s) => s.recallMixerSnapshot,
    deleteMixerSnapshot: (s) => s.deleteMixerSnapshot,
  }));

  const mixerId = useId();
  const {
    tracks,
    masterVolume,
    masterPan,
    masterFxCount,
    masterAutomationLanes,
    showMasterAutomation,
    masterAutomationReadEnabled,
    masterAutomationWriteEnabled,
    toggleMixer,
    reorderTrack,
    selectedTrackIds,
    selectTrack,
    deselectAllTracks,
    mixerSnapshots,
    saveMixerSnapshot,
    recallMixerSnapshot,
    deleteMixerSnapshot,
  } = useDAWStore(useShallow(selectMixerPanelControls));

  const handleDetach = useCallback(() => onDetach?.(), [onDetach]);
  const handleAttach = useCallback(() => onAttach?.(), [onAttach]);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      reorderTrack(active.id.toString(), over.id.toString());
    }
  };

  // --- Monitoring FX state ---
  interface MonitorFXSlot {
    index: number;
    name: string;
    pluginPath?: string;
    type?: string;
    bypassed?: boolean;
    precisionOverride?: "auto" | "float32";
  }
  const [monitorFXList, setMonitorFXList] = useState<MonitorFXSlot[]>([]);
  const [showMonitorPluginPicker, setShowMonitorPluginPicker] = useState(false);
  const monitorPickerRef = useRef<HTMLDivElement>(null);
  const monitorPickerTriggerRef = useRef<HTMLButtonElement>(null);
  const monitorPickerId = useId();
  const [availablePlugins, setAvailablePlugins] = useState<{
    name: string;
    fileOrIdentifier: string;
    identifier?: string;
  }[]>([]);
  const [monitorPluginSearch, setMonitorPluginSearch] = useState("");
  const [addingMonitorPlugin, setAddingMonitorPlugin] = useState(false);
  const [monitorCatalogLoading, setMonitorCatalogLoading] = useState(false);
  const [monitorActivity, setMonitorActivity] = useState<string | null>(null);
  const monitorBusyRef = useRef(false);
  const [updatingMonitorPrecision, setUpdatingMonitorPrecision] = useState<number | null>(null);

  const closeMonitorPluginPicker = useCallback((restoreFocus = true) => {
    setShowMonitorPluginPicker(false);
    setMonitorPluginSearch("");
    if (restoreFocus && monitorPickerRef.current) monitorPickerTriggerRef.current?.focus();
  }, []);
  useTransientOverlayShortcutScope(isVisible && showMonitorPluginPicker, closeMonitorPluginPicker);

  useEffect(() => {
    if (!isVisible) closeMonitorPluginPicker(false);
    if (!isVisible || !showMonitorPluginPicker) return;
    const ownerDocument = monitorPickerRef.current?.ownerDocument ?? document;
    const ownerWindow = ownerDocument.defaultView;
    const handleOutside = (event: Event) => {
      const path = event.composedPath();
      const picker = monitorPickerRef.current;
      const trigger = monitorPickerTriggerRef.current;
      if ((picker && path.includes(picker)) || (trigger && path.includes(trigger))) return;
      closeMonitorPluginPicker(false);
    };
    const handleWindowBlur = () => closeMonitorPluginPicker(false);
    // Capture sees clicks on canvas/drag surfaces which stop event bubbling.
    ownerDocument.addEventListener("pointerdown", handleOutside, true);
    ownerDocument.addEventListener("focusin", handleOutside);
    ownerWindow?.addEventListener("blur", handleWindowBlur);
    return () => {
      ownerDocument.removeEventListener("pointerdown", handleOutside, true);
      ownerDocument.removeEventListener("focusin", handleOutside);
      ownerWindow?.removeEventListener("blur", handleWindowBlur);
    };
  }, [isVisible, showMonitorPluginPicker, closeMonitorPluginPicker]);

  const refreshMonitorFX = useCallback(async () => {
    try {
      const list = await nativeBridge.getMonitoringFX();
      setMonitorFXList(list);
    } catch (e) {
      console.error("[MixerPanel] Failed to get monitoring FX:", e);
    }
  }, []);

  useEffect(() => {
    if (isVisible) {
      refreshMonitorFX();
    }
  }, [isVisible, refreshMonitorFX]);

  const handleAddMonitorFX = useCallback(async (pluginPath: string) => {
    if (monitorBusyRef.current) return;
    monitorBusyRef.current = true;
    setAddingMonitorPlugin(true);
    setMonitorActivity(`Loading ${availablePlugins.find(p => (p.identifier || p.fileOrIdentifier) === pluginPath)?.name || "monitor effect"}…`);
    try {
      await paintPluginActivity();
      const success = await editFXStage("monitor", "Add monitoring FX", () => nativeBridge.addMonitoringFX(pluginPath));
      if (success) {
        await refreshMonitorFX();
        closeMonitorPluginPicker();
      } else {
        useDAWStore.getState().showToast("Could not add this monitor effect. Check plugin settings and the diagnostic log.", "error");
      }
    } catch (e) {
      console.error("[MixerPanel] Failed to add monitoring FX:", e);
      useDAWStore.getState().showToast("The monitor effect could not be loaded.", "error");
    } finally {
      monitorBusyRef.current = false;
      setMonitorActivity(null);
      setAddingMonitorPlugin(false);
    }
  }, [refreshMonitorFX, closeMonitorPluginPicker, availablePlugins]);

  const handleRemoveMonitorFX = useCallback(async (fxIndex: number) => {
    try {
      await editFXStage("monitor", "Remove monitoring FX", () => nativeBridge.removeMonitoringFX(fxIndex));
      await refreshMonitorFX();
    } catch (e) {
      console.error("[MixerPanel] Failed to remove monitoring FX:", e);
    }
  }, [refreshMonitorFX]);

  const handleBypassMonitorFX = useCallback(async (fxIndex: number, bypassed: boolean) => {
    try {
      await editFXStage("monitor", "Bypass monitoring FX", () => nativeBridge.bypassMonitoringFX(fxIndex, bypassed));
      await refreshMonitorFX();
    } catch (e) {
      console.error("[MixerPanel] Failed to bypass monitoring FX:", e);
    }
  }, [refreshMonitorFX]);

  const handleOpenMonitorFXEditor = useCallback(async (fxIndex: number) => {
    if (monitorBusyRef.current) return;
    monitorBusyRef.current = true;
    const fx = monitorFXList.find(slot => slot.index === fxIndex);
    setMonitorActivity(`Opening ${fx?.name || "monitor effect"} editor…`);
    try {
      await paintPluginActivity();
      const sessionId = JSON.stringify({ address: { trackId: "", chain: "monitor", fxIndex }, title: `${fx?.name} - Monitor FX`, fallbackName: fx?.name });
      const opened = fx?.type === "builtin"
        ? await nativeBridge.openBuiltInPluginEditorWindow(sessionId, { x: 140, y: 70, width: 1320, height: 860 })
        : await nativeBridge.openMonitoringFXEditor(fxIndex);
      if (!opened) throw new Error("Could not open the monitor effect editor.");
      await waitForPluginEditor(fx?.type === "builtin" ? { sessionId } : { scope: "monitoring_fx", trackId: "", fxIndex });
    } catch (e) {
      console.error("[MixerPanel] Failed to open monitoring FX editor:", e);
      useDAWStore.getState().showToast(e instanceof Error ? e.message : "Could not open the monitor effect editor.", "error");
    } finally {
      monitorBusyRef.current = false;
      setMonitorActivity(null);
    }
  }, [monitorFXList]);

  const handleSetMonitorPrecisionOverride = useCallback(async (fxIndex: number, mode: "auto" | "float32") => {
    setUpdatingMonitorPrecision(fxIndex);
    try {
      await nativeBridge.setMonitoringFXPrecisionOverride(fxIndex, mode);
      setMonitorFXList((prev) =>
        prev.map((fx) =>
          fx.index === fxIndex ? { ...fx, precisionOverride: mode } : fx,
        ),
      );
    } catch (e) {
      console.error("[MixerPanel] Failed to set monitor precision override:", e);
    } finally {
      setUpdatingMonitorPrecision(null);
    }
  }, []);

  const refreshAvailableMonitorPlugins = useCallback(async () => {
    setMonitorCatalogLoading(true);
    let builtInPlugins = [{ name: "OpenStudio NAM Rack", fileOrIdentifier: "OpenStudio NAM Rack", identifier: "OpenStudio NAM Rack" }];
    setAvailablePlugins(builtInPlugins);
    try {
      const [builtIns, external] = await Promise.allSettled([nativeBridge.getAvailableBuiltInFX(), nativeBridge.getAvailablePlugins()]);
      if (builtIns.status === "fulfilled") builtInPlugins = builtIns.value.filter(plugin => !plugin.isInstrument && plugin.name !== "OpenStudio FX Rack")
        .map(plugin => ({ name: plugin.name, fileOrIdentifier: plugin.name, identifier: plugin.name }));
      const plugins = external.status === "fulfilled" ? external.value : [];
      setAvailablePlugins(
        [...builtInPlugins, ...plugins
          .filter((p: any) => !p.isInstrument)
          .map((p: any) => ({
            name: p.name,
            fileOrIdentifier: p.fileOrIdentifier,
            identifier: p.identifier,
          }))]
      );
      if (external.status === "rejected") useDAWStore.getState().showToast("Could not load external plugins. Built-in monitoring effects are available.", "error");
      const configuration = await nativeBridge.getPluginScanConfiguration();
      if (configuration.settingsError) useDAWStore.getState().showToast(configuration.settingsError, "error");
    } catch (e) {
      console.error("[MixerPanel] Failed to load plugins for monitor FX:", e);
      useDAWStore.getState().showToast("Could not refresh monitoring plugins. Try opening the list again.", "error");
    } finally {
      setMonitorCatalogLoading(false);
    }
  }, []);

  const handleOpenMonitorPluginPicker = useCallback(async () => {
    setShowMonitorPluginPicker(true);
    await refreshAvailableMonitorPlugins();
  }, [refreshAvailableMonitorPlugins]);

  const handleCloseMixer = useCallback(() => {
    if (onClose) onClose();
    else toggleMixer();
  }, [onClose, toggleMixer]);

  useEffect(() => {
    if (!isVisible) return undefined;
    const context = { kind: "mixer" } as const;
    const unregisterSurface = registerShortcutSurface(
      context,
      () => "unmatched",
      isDetached ? { kind: "application" } : { kind: "timeline" },
    );
    const unregisterActions = registerScopedActionExecutor(
      context,
      (actionId) => {
        if (actionId === "mixer.addMonitorFx") {
          void handleOpenMonitorPluginPicker();
          return "handled";
        }
        if (actionId === "mixer.close") {
          handleCloseMixer();
          return "handled";
        }
        return "unmatched";
      },
      ["mixer.addMonitorFx", "mixer.close"],
    );
    if (isDetached) activateShortcutContext(context);
    return () => {
      unregisterActions();
      unregisterSurface();
    };
  }, [handleCloseMixer, handleOpenMonitorPluginPicker, isDetached, isVisible]);

  useEffect(() => {
    const handleCatalogChanged = () => {
      if (showMonitorPluginPicker) {
        void refreshAvailableMonitorPlugins();
      }
    };

    window.addEventListener(
      "openstudio:plugin-catalog-changed",
      handleCatalogChanged,
    );
    return () => {
      window.removeEventListener(
        "openstudio:plugin-catalog-changed",
        handleCatalogChanged,
      );
    };
  }, [refreshAvailableMonitorPlugins, showMonitorPluginPicker]);

  const filteredMonitorPlugins = availablePlugins.filter((p) =>
    p.name.toLowerCase().includes(monitorPluginSearch.toLowerCase())
  );

  const masterVolumeDB = masterVolume > 0 ? 20 * Math.log10(masterVolume) : -60;

  const activateMixerContext = (target: EventTarget) => {
    // Leave the picker's registered shortcut owner active while editing it.
    if (showMonitorPluginPicker && monitorPickerRef.current?.contains(target as Node)) return;
    activateShortcutContext({ kind: "mixer" });
  };

  // Create a virtual master track for the ChannelStrip component
  const masterTrack: Track = {
    id: "master",
    name: "MASTER",
    color: "#0078d4",
    type: "audio",
    inputType: "stereo",
    volume: masterVolume,
    volumeDB: masterVolumeDB,
    pan: masterPan,
    muted: false,
    soloed: false,
    armed: false,
    recordSafe: false,
    monitorEnabled: false,
    inputChannel: null,
    inputStartChannel: 0,
    inputChannelCount: 2,
    clips: [],
    midiClips: [],
    inputFxCount: 0,
    trackFxCount: masterFxCount,
    fxBypassed: false,
    meterLevel: 0,
    peakLevel: 0,
    clipping: false,
    automationLanes: masterAutomationLanes,
    showAutomation: showMasterAutomation,
    automationReadEnabled: masterAutomationReadEnabled,
    automationWriteEnabled: masterAutomationWriteEnabled,
    automationEnabled: masterAutomationReadEnabled,
    suspendedAutomationState: null,
    frozen: false,
    takes: [],
    activeTakeIndex: 0,
    sends: [],
    phaseInverted: false,
    stereoWidth: 100,
    masterSendEnabled: true,
    outputStartChannel: 0,
    outputChannelCount: 2,
    playbackOffsetMs: 0,
    trackChannelCount: 2,
    midiOutputDevice: "",
  };

  const mixerContent = (
    <section
      id={mixerId}
      inert={!isVisible}
      aria-hidden={!isVisible}
      aria-label="Mixer"
      onPointerDownCapture={(event) => {
        // Resizing is temporary panel geometry, not a change of editing owner.
        // Capture runs before the handle can stop bubbling or prevent focus.
        if ((event.target as Element).closest("[data-panel-resize-handle]")) return;
        activateMixerContext(event.target);
      }}
      onContextMenuCapture={(event) => activateMixerContext(event.target)}
      onFocusCapture={(event) => activateMixerContext(event.target)}
      data-shortcut-context="mixer"
      className="bg-neutral-800 border-t-2 border-neutral-950 flex flex-col shrink-0 overflow-hidden min-h-0 min-w-0"
      style={isDetached
        ? { height: "100%", width: "100%", flex: "1 1 auto" }
        : {
            height: isVisible ? dockedHeight : 0,
            opacity: isVisible ? 1 : 0,
            transition: "opacity 0.15s ease-in-out",
          }
      }
    >
      {/* Keep resize and window actions in one row, with separate hit targets. */}
      <header className="h-7 bg-neutral-900 border-b border-neutral-700 flex items-center justify-between gap-2 px-2 shrink-0">
        <span className="shrink-0 text-[9px] font-semibold text-neutral-400 uppercase tracking-wider">
          Mixer
        </span>
        {!isDetached && isVisible && onResize && (
          <PanelResizeHandle
            label="Resize mixer"
            controls={mixerId}
            height={dockedHeight}
            min={96}
            max={Math.max(96, maxDockedHeight)}
            defaultHeight={340}
            onResize={onResize}
          />
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {isDetached ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleAttach}
              title="Dock Mixer"
              aria-label="Dock mixer back into main window"
            >
              <ArrowDownToLine size={12} />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleDetach}
              title="Pop Out Mixer"
              aria-label="Detach mixer into separate window"
            >
              <ExternalLink size={12} />
            </Button>
          )}
          {!isDetached && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleCloseMixer}
              title="Close Mixer"
              aria-label="Close mixer panel"
            >
              <X size={14} />
            </Button>
          )}
        </div>
      </header>

      {/* Mixer Snapshots Toolbar */}
      <div className="h-6 bg-neutral-900/60 border-b border-neutral-700/50 flex items-center gap-1 px-2 shrink-0 overflow-x-auto">
        <span className="text-[9px] text-neutral-500 uppercase tracking-wider mr-1 whitespace-nowrap">
          Snapshots
        </span>
        {mixerSnapshots.map((snap: MixerSnapshot, idx: number) => (
          <div key={`${snap.name}-${snap.timestamp}`} className="flex items-center gap-0.5 shrink-0">
            <button
              className="px-2 py-0.5 text-[10px] bg-neutral-700 hover:bg-neutral-600 text-neutral-300 rounded cursor-pointer transition-colors whitespace-nowrap"
              onClick={() => recallMixerSnapshot(idx)}
              title={`Recall "${snap.name}" (${new Date(snap.timestamp).toLocaleTimeString()})`}
              aria-label={`Recall mixer snapshot ${snap.name}`}
            >
              {snap.name}
            </button>
            <button
              className="text-neutral-500 hover:text-red-400 cursor-pointer transition-colors"
              onClick={() => deleteMixerSnapshot(idx)}
              title={`Delete "${snap.name}"`}
              aria-label={`Delete mixer snapshot ${snap.name}`}
            >
              <Trash2 size={10} />
            </button>
          </div>
        ))}
        <button
          className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] bg-neutral-700/50 hover:bg-neutral-600 text-neutral-400 hover:text-neutral-200 rounded cursor-pointer transition-colors whitespace-nowrap"
          onClick={async () => {
            const name = (await appDialogs.prompt("Snapshot name:", `Snapshot ${mixerSnapshots.length + 1}`));
            if (name) saveMixerSnapshot(name);
          }}
          title="Save current mixer state as snapshot"
          aria-label="Save mixer snapshot"
        >
          <Save size={10} />
          Save
        </button>
      </div>

      {/* Channel Strips Container */}
      <div
        className="relative flex-1 flex overflow-auto bg-neutral-900 p-1 gap-px pl-0 min-h-0 min-w-0"
        onClick={(e) => {
          if (e.target === e.currentTarget) deselectAllTracks();
        }}
      >
        <ChannelStrip track={masterTrack} trackIndex={-1} isMaster={true} />
        <div className="w-px bg-neutral-600 shrink-0 my-1" />
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={tracks.map((t) => t.id)}
            strategy={horizontalListSortingStrategy}
          >
            {tracks.map((track, index) => (
              <SortableTrack
                key={track.id}
                track={track}
                trackIndex={index}
                isSelected={selectedTrackIds.includes(track.id)}
                onSelect={(e) => selectTrack(track.id, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })}
              />
            ))}
          </SortableContext>
        </DndContext>

        {/* Monitor FX Section */}
        <div className="w-px bg-neutral-600 shrink-0 my-1" />
        <div aria-busy={Boolean(monitorActivity)} className="flex flex-col shrink-0 w-[140px] bg-neutral-800/60 border border-dashed border-amber-700/40 rounded mx-0.5 overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-2 py-1 bg-amber-900/20 border-b border-amber-700/30">
            <span className="text-[9px] font-semibold text-amber-400 uppercase tracking-wider">
              Monitor FX
            </span>
            <button
              ref={monitorPickerTriggerRef}
              className="text-amber-500 hover:text-amber-300 transition-colors cursor-pointer"
              onClick={() => showMonitorPluginPicker ? closeMonitorPluginPicker() : void handleOpenMonitorPluginPicker()}
              title="Add Monitor FX"
              aria-label="Add monitoring effect plugin"
              aria-expanded={showMonitorPluginPicker}
              aria-controls={showMonitorPluginPicker ? monitorPickerId : undefined}
            >
              <Plus size={12} />
            </button>
          </div>

          {/* "Monitor Only" label */}
          <div className="px-2 py-0.5 bg-amber-900/10 border-b border-amber-700/20">
            <span className="text-[8px] text-amber-600 italic">
              Monitor Only — not in renders
            </span>
          </div>

          {/* FX Slots */}
          {monitorActivity && <PluginActivity message={monitorActivity} />}
          <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
            {monitorFXList.length === 0 ? (
              <div className="text-[9px] text-neutral-500 text-center py-4 px-1">
                No monitoring plugins. Click + to add.
              </div>
            ) : (
              monitorFXList.map((fx) => (
                <div
                  key={fx.index}
                  className={`flex items-center gap-1 px-1.5 py-1 rounded text-[10px] transition-colors ${
                    fx.bypassed
                      ? "bg-neutral-700/30 text-neutral-500"
                      : "bg-amber-900/20 text-amber-200"
                  }`}
                >
                  <button
                    className={`shrink-0 transition-colors cursor-pointer ${
                      fx.bypassed
                        ? "text-neutral-600 hover:text-amber-400"
                        : "text-amber-400 hover:text-amber-300"
                    }`}
                    onClick={() => handleBypassMonitorFX(fx.index, !fx.bypassed)}
                    disabled={Boolean(monitorActivity)}
                    title={fx.bypassed ? "Enable" : "Bypass"}
                    aria-label={fx.bypassed ? `Enable monitor effect ${fx.name}` : `Bypass monitor effect ${fx.name}`}
                  >
                    <Power size={10} />
                  </button>
                  <button
                    className={`flex-1 truncate text-left cursor-pointer bg-transparent border-none p-0 text-inherit hover:text-amber-100 transition-colors ${fx.bypassed ? "line-through" : ""}`}
                    onClick={() => handleOpenMonitorFXEditor(fx.index)}
                    disabled={Boolean(monitorActivity)}
                    title={`Open editor for ${fx.name}`}
                    aria-label={`Open editor for monitor effect ${fx.name}`}
                    >
                      {fx.name}
                    </button>
                  <select
                    value={fx.precisionOverride || "auto"}
                    disabled={Boolean(monitorActivity) || updatingMonitorPrecision === fx.index}
                    onChange={(e) => {
                      void handleSetMonitorPrecisionOverride(
                        fx.index,
                        e.target.value as "auto" | "float32",
                      );
                    }}
                    className="shrink-0 bg-neutral-900 border border-neutral-600 rounded px-1 py-0.5 text-[9px] text-neutral-300 outline-none focus:border-amber-500"
                    title="Monitoring FX precision override"
                    aria-label={`Precision override for monitor effect ${fx.name}`}
                  >
                    <option value="auto">Auto</option>
                    <option value="float32">Float32</option>
                  </select>
                  <button
                    className="shrink-0 text-neutral-500 hover:text-red-400 transition-colors cursor-pointer"
                    onClick={() => handleRemoveMonitorFX(fx.index)}
                    disabled={Boolean(monitorActivity)}
                    title="Remove"
                    aria-label={`Remove monitor effect ${fx.name}`}
                  >
                    <X size={9} />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Inline Plugin Picker */}
          {showMonitorPluginPicker && (
            <div ref={monitorPickerRef} id={monitorPickerId} className="border-t border-amber-700/30 bg-neutral-900 flex flex-col max-h-45">
              <div className="flex items-center gap-1 p-1">
                <input
                  type="text"
                  className="min-w-0 flex-1 bg-neutral-800 border border-neutral-600 rounded px-1.5 py-0.5 text-[10px] text-daw-text placeholder-neutral-500 outline-none focus:border-amber-500"
                  placeholder="Search plugins..."
                  value={monitorPluginSearch}
                  onChange={(e) => setMonitorPluginSearch(e.target.value)}
                  autoFocus
                  aria-label="Search monitor effect plugins"
                />
                <button
                  className="size-6 shrink-0 flex items-center justify-center rounded text-neutral-400 hover:text-neutral-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500"
                  onClick={() => closeMonitorPluginPicker()}
                  aria-label="Close plugin picker"
                >
                  <X size={10} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-1 pb-1 space-y-px">
                {monitorCatalogLoading && <PluginActivity message="Loading plugin list…" />}
                {filteredMonitorPlugins.length === 0 && !monitorCatalogLoading ? (
                  <div className="text-[9px] text-neutral-500 text-center py-2">
                    No plugins found
                  </div>
                ) : (
                  filteredMonitorPlugins.map((plugin) => (
                    <button
                      key={plugin.identifier || plugin.fileOrIdentifier}
                      className="w-full text-left px-1.5 py-0.5 text-[10px] text-neutral-300 hover:bg-amber-900/30 hover:text-amber-200 rounded truncate transition-colors cursor-pointer disabled:opacity-50"
                      onClick={() => handleAddMonitorFX(plugin.identifier || plugin.fileOrIdentifier)}
                      disabled={addingMonitorPlugin || Boolean(monitorActivity)}
                      title={plugin.name}
                    >
                      {plugin.name}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );

  if (renderInOwnWindow) {
    return mixerContent;
  }

  return (
    <DetachablePanel
      title="Mixer"
      width={1200}
      height={400}
      isDetached={isDetached}
      onDetach={handleDetach}
      onAttach={handleAttach}
    >
      {mixerContent}
    </DetachablePanel>
  );
}

import { FXRackEditor } from "./FXRackEditor";
import type { RackAddress } from "../services/fxRackSession";
import { appDialogs } from "../services/appDialogs";
import { builtInEditorPluginId, getBuiltInEditor } from "./builtin/editorRegistry";
import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  X,
  GripVertical,
  Waves,
  Timer,
  SlidersHorizontal,
  Gauge,
  Zap,
  Activity,
  AudioWaveform,
  Music,
  Box,
  Code,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ArrowLeftRight,
  Save,
  FolderOpen,
  Trash2,
  List,
  Disc3,
  Radio,
  Link2,
  Star,
  ExternalLink,
} from "lucide-react";
import {
  nativeBridge,
  type BuiltInPluginAddress,
  type PluginParameterInfo,
  type PluginScanReport,
} from "../services/NativeBridge";
import { PitchCorrectorPanel } from "./PitchCorrectorPanel";
import { PitchFXEditorEntry } from "./PitchFXEditorEntry";
import { isPitchCorrectFX } from "../utils/pitchEditorEntry";
import type { PitchFXOrigin } from "../services/pitchEditorFXEntry";
import { BuiltInPluginPanel } from "./BuiltInPluginPanel";
import { MIDIFXControls } from "./MIDIFXControls";
import { useDAWStore } from "../store/useDAWStore";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { automationParameterMetadata, formatAutomationParameterValue, automationParameterChoices, builtInAutomationParamId, pluginAutomationParamId } from "../store/automationParams";
import { editFXStage } from "../utils/stageFXHistory";
import { useShallow } from "zustand/react/shallow";
import { denormalizeParamValue } from "../utils/builtInParamValue";
import { guardModalContextMenu, modalPointerBoundaryProps } from "../utils/modalEventGuards";
import { matchesActionShortcut } from "../utils/globalShortcutDispatcher";
import {
  activateShortcutContext,
  getActiveShortcutContext,
  registerShortcutSurface,
  type ShortcutSurfaceHandler,
} from "../utils/shortcutContext";
import { Button, Input, ProfiledRangeInput, Select } from "./ui";
import {
  EQGraph,
  CompressorGraph,
  GateGraph,
  DelayGraph,
  ReverbGraph,
  SaturationGraph,
  ChorusGraph,
} from "./ParametricGraph";
import {
  getFXChainSlots,
  notifyFXChainChanged,
  notifyInstrumentChanged,
  subscribeToFXChainChanged,
  waitForFXChainLength,
} from "../utils/fxChain";
import "./FXChainPanel.css";
import { PluginActivity } from "./PluginActivity";
import { paintPluginActivity, waitForPluginEditor } from "../utils/pluginActivity";

interface FXChainPanelProps {
  trackId: string;
  trackName: string;
  chainType: "input" | "track" | "master";
  onClose: () => void;
}

interface FXSlot {
  automationPrefix?: string;
  instanceId?: string;
  index: number;
  name: string;
  type?: "vst3" | "lv2" | "clap" | "jsfx" | "builtin" | "";
  pluginPath?: string;
  precisionOverride?: "auto" | "float32";
  bypassed?: boolean;
  runtimeFault?: number;
}

interface JSFXSlider {
  index: number;
  name: string;
  min: number;
  max: number;
  def: number;
  inc: number;
  value: number;
  isEnum: boolean;
  enumNames?: string[];
}

type PluginParam = PluginParameterInfo;

function formatPluginParameterValue(param: PluginParam, normalizedValue: number): string {
  return formatAutomationParameterValue(automationParameterMetadata(param), normalizedValue);
}

interface Plugin {
  name: string;
  manufacturer: string;
  category: string;
  fileOrIdentifier: string;
  identifier?: string;
  isInstrument: boolean;
  hasARA?: boolean;
  snapshot?: string;
  pluginType?: "vst3" | "lv2" | "clap" | "jsfx" | "builtin";
  instrumentMode?: number;
}

function getPluginCategoryTokens(category: string): string[] {
  const categories = new Map<string, string>();
  for (const rawToken of category.split("|")) {
    const token = rawToken.trim();
    if (token) categories.set(token.toLowerCase(), token);
  }
  return Array.from(categories.values());
}

function getPluginReference(plugin: Plugin): string {
  return plugin.pluginType === "jsfx" || plugin.pluginType === "builtin"
    ? plugin.fileOrIdentifier
    : plugin.identifier || plugin.fileOrIdentifier;
}

// Map VST3 category substrings to Lucide icons and colors
const CATEGORY_ICON_MAP: Array<{
  match: string;
  Icon: React.ComponentType<{ size?: number }>;
  color: string;
}> = [
  { match: "Reverb", Icon: Waves, color: "#3b82f6" },
  { match: "Delay", Icon: Timer, color: "#8b5cf6" },
  { match: "EQ", Icon: SlidersHorizontal, color: "#22c55e" },
  { match: "Dynamics", Icon: Gauge, color: "#f59e0b" },
  { match: "Compressor", Icon: Gauge, color: "#f59e0b" },
  { match: "Limiter", Icon: Gauge, color: "#f59e0b" },
  { match: "Distortion", Icon: Zap, color: "#ef4444" },
  { match: "Modulation", Icon: Activity, color: "#06b6d4" },
  { match: "Chorus", Icon: Activity, color: "#06b6d4" },
  { match: "Flanger", Icon: Activity, color: "#06b6d4" },
  { match: "Phaser", Icon: Activity, color: "#06b6d4" },
  { match: "Synth", Icon: AudioWaveform, color: "#a855f7" },
  { match: "Instrument", Icon: Music, color: "#ec4899" },
];

function getCategoryIcon(category: string) {
  const lowerCat = category.toLowerCase();
  for (const entry of CATEGORY_ICON_MAP) {
    if (lowerCat.includes(entry.match.toLowerCase())) {
      return entry;
    }
  }
  return { match: "Other", Icon: Box, color: "#6b7280" };
}

function getPluginDisplayName(
  pluginPath: string | undefined,
  plugins: Plugin[],
) {
  if (!pluginPath) return "Instrument";
  const knownPlugin = plugins.find(
    (plugin) =>
      plugin.fileOrIdentifier === pluginPath || plugin.identifier === pluginPath,
  );
  if (knownPlugin) return knownPlugin.name;

  const fileName = pluginPath.split(/[\\/]/).pop() || pluginPath;
  return fileName.replace(/\.(vst3|dll|clap|lv2)$/i, "");
}

export function FXChainPanel({
  trackId,
  trackName,
  chainType,
  onClose,
}: FXChainPanelProps) {
  const {
    updateTrack,
    addTrackFXWithUndo,
    addTrackBuiltInFXWithUndo,
    reorderTrackFXWithUndo,
    removeTrackFXWithUndo,
    removeMasterFXWithUndo,
    toggleFXSlotBypassWithUndo,
    loadInstrumentWithUndo,
    removeInstrumentWithUndo,
    clearTrackSamplerSampleWithUndo,
    pluginABStates,
    togglePluginAB,
    fxChainPresets,
    saveFXChainPreset,
    loadFXChainPreset,
    deleteFXChainPreset,
    addAutomationLane,
    addMasterAutomationLane,
    setAutomationWriteValue,
    beginAutomationParamTouch,
    endAutomationParamTouch,
    tracks,
  } = useDAWStore(
    useShallow((s) => ({
      updateTrack: s.updateTrack,
      addTrackFXWithUndo: s.addTrackFXWithUndo,
      addTrackBuiltInFXWithUndo: s.addTrackBuiltInFXWithUndo,
      reorderTrackFXWithUndo: s.reorderTrackFXWithUndo,
      removeTrackFXWithUndo: s.removeTrackFXWithUndo,
      removeMasterFXWithUndo: s.removeMasterFXWithUndo,
      toggleFXSlotBypassWithUndo: s.toggleFXSlotBypassWithUndo,
      loadInstrumentWithUndo: s.loadInstrumentWithUndo,
      removeInstrumentWithUndo: s.removeInstrumentWithUndo,
      clearTrackSamplerSampleWithUndo: s.clearTrackSamplerSampleWithUndo,
      pluginABStates: s.pluginABStates,
      togglePluginAB: s.togglePluginAB,
      fxChainPresets: s.fxChainPresets,
      saveFXChainPreset: s.saveFXChainPreset,
      loadFXChainPreset: s.loadFXChainPreset,
      deleteFXChainPreset: s.deleteFXChainPreset,
      addAutomationLane: s.addAutomationLane,
      addMasterAutomationLane: s.addMasterAutomationLane,
      setAutomationWriteValue: s.setAutomationWriteValue,
      beginAutomationParamTouch: s.beginAutomationParamTouch,
      endAutomationParamTouch: s.endAutomationParamTouch,
      tracks: s.tracks,
    })),
  );
  const [rackAddress,setRackAddress] = useState<RackAddress|null>(null);
  const [fxSlots, setFxSlots] = useState<FXSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const fxSlotsListRef = useRef<HTMLDivElement>(null);
  const fxDragRef = useRef<{
    pointerId: number;
    fromIndex: number;
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
    active: boolean;
  } | null>(null);
  const fxDragScrollFrameRef = useRef<number | null>(null);
  const reorderingRef = useRef(false);
  const [reordering, setReordering] = useState(false);
  const reorderFocusRef = useRef<{ instanceId?: string; index: number } | null>(null);
  const [selectedFxIndex, setSelectedFxIndex] = useState<number | null>(null);
  const availablePluginSearchRef = useRef<HTMLInputElement>(null);
  const [addingPlugin, setAddingPlugin] = useState<string | null>(null);
  const [pluginActivity, setPluginActivity] = useState<string | null>(null);
  const [openingEditor, setOpeningEditor] = useState<string | null>(null);
  const [pitchEntry, setPitchEntry] = useState<{ id: number; origin: PitchFXOrigin } | null>(null);
  const pitchEntrySequence = useRef(0);
  const addingRef = useRef(false);
  const openingRef = useRef(false);

  const openEditorWithFeedback = async (name: string, open: () => Promise<boolean>, target: Parameters<typeof waitForPluginEditor>[0]) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpeningEditor(`Opening ${name} editor…`);
    try {
      await paintPluginActivity();
      if (!await open()) throw new Error(`Could not open ${name}.`);
      await waitForPluginEditor(target);
    } catch (error) {
      useDAWStore.getState().showToast(error instanceof Error ? error.message : `Could not open ${name}.`, "error");
    } finally {
      openingRef.current = false;
      setOpeningEditor(null);
    }
  };
  const [bypassedFx, setBypassedFx] = useState<Set<number>>(new Set());
  const [expandedJSFX, setExpandedJSFX] = useState<number | null>(null);
  const [jsfxSliders, setOpenStudiofxSliders] = useState<JSFXSlider[]>([]);
  const [showRawSliders, setShowRawSliders] = useState(false);
  const [expandedPitchCorrector, setExpandedPitchCorrector] = useState<
    number | null
  >(null);
  const [expandedFallbackInstrument, setExpandedFallbackInstrument] =
    useState(false);
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [precisionUpdatingFx, setPrecisionUpdatingFx] = useState<number | null>(
    null,
  );

  useEffect(() => {
    setSelectedFxIndex((current) => (
      current !== null && fxSlots.some((fx) => fx.index === current)
        ? current
        : null
    ));
  }, [fxSlots]);

  // Plugin parameter list state (per-slot)
  const [expandedParamsFx, setExpandedParamsFx] = useState<number | null>(null);
  const [pluginParams, setPluginParams] = useState<PluginParam[]>([]);
  const [paramsLoading, setParamsLoading] = useState(false);

  // Plugin presets state (per-slot)
  const [expandedPresetsFx, setExpandedPresetsFx] = useState<number | null>(
    null,
  );
  const [pluginPresetsList, setPluginPresetsList] = useState<string[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [savePresetName, setSavePresetName] = useState("");

  // MIDI Learn state
  const [midiLearnActive, setMidiLearnActive] = useState<{
    fxIndex: number;
    paramKey: string;
  } | null>(null);
  const midiLearnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleStartMIDILearn = useCallback(
    async (fxIndex: number, param: PluginParam) => {
      // Cancel any existing learn session
      if (midiLearnActive) {
        await nativeBridge.cancelPluginMIDILearn();
        if (midiLearnTimerRef.current) clearTimeout(midiLearnTimerRef.current);
      }
      const paramKey = param.builtIn && param.paramId ? `builtin:${param.paramId}` : `plugin:${param.index}`;
      setMidiLearnActive({ fxIndex, paramKey });
      if (param.builtIn && param.paramId) {
        await nativeBridge.startBuiltInMIDILearn(
          { trackId, chain: chainType === "input" ? "input" : "track", fxIndex },
          param.paramId,
        );
      } else {
        await nativeBridge.startPluginMIDILearn(trackId, fxIndex, param.index, chainType === "input");
      }
      // Auto-cancel after 10 seconds
      midiLearnTimerRef.current = setTimeout(async () => {
        await nativeBridge.cancelPluginMIDILearn();
        setMidiLearnActive(null);
        midiLearnTimerRef.current = null;
      }, 10000);
    },
    [chainType, midiLearnActive, trackId],
  );

  const handleCancelMIDILearn = useCallback(async () => {
    if (midiLearnTimerRef.current) clearTimeout(midiLearnTimerRef.current);
    midiLearnTimerRef.current = null;
    await nativeBridge.cancelPluginMIDILearn();
    setMidiLearnActive(null);
  }, []);

  // Clean up MIDI learn timer on unmount
  useEffect(() => {
    return () => {
      if (midiLearnTimerRef.current) {
        clearTimeout(midiLearnTimerRef.current);
        nativeBridge.cancelPluginMIDILearn();
      }
    };
  }, []);

  // Sidechain routing state: maps fxIndex -> sourceTrackId (empty string = none)
  const [sidechainSources, setSidechainSources] = useState<
    Record<number, string>
  >({});

  // Fetch current sidechain sources when fxSlots change
  useEffect(() => {
    if (chainType !== "track" || fxSlots.length === 0) { setSidechainSources({}); return; }
    let cancelled = false;
    const fetchSidechainSources = async () => {
      const sources: Record<number, string> = {};
      for (const fx of fxSlots) {
        try {
          const src = await nativeBridge.getSidechainSource(trackId, fx.index);
          if (!cancelled) sources[fx.index] = src || "";
        } catch {
          if (!cancelled) sources[fx.index] = "";
        }
      }
      if (!cancelled) setSidechainSources(sources);
    };
    fetchSidechainSources();
    return () => {
      cancelled = true;
    };
  }, [fxSlots, trackId, chainType]);

  // Other tracks available as sidechain sources (exclude current track)
  const sidechainTrackOptions = tracks.filter((t) => t.id !== trackId);

  const handleSetSidechainSource = useCallback(
    async (fxIndex: number, sourceTrackId: string) => {
      try {
        const success = await useDAWStore.getState().setSidechainSourceWithUndo(trackId, fxIndex, sourceTrackId);
        if (success) setSidechainSources((prev) => ({ ...prev, [fxIndex]: sourceTrackId }));
      } catch (e) {
        console.error("[FXChain] Failed to set sidechain source:", e);
      }
    },
    [trackId],
  );

  // Plugin browser state
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [pluginScanReport, setPluginScanReport] =
    useState<PluginScanReport | null>(null);
  const [pluginScanError, setPluginScanError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const currentTrack = tracks.find((track) => track.id === trackId);
  const instrumentPluginPath =
    chainType === "track" ? currentTrack?.instrumentPlugin : undefined;
  const hasLoadedInstrument = Boolean(instrumentPluginPath);
  const isOpenStudioBuiltInInstrument = (name: string) =>
    name === "OpenStudio Piano" ||
    name === "OpenStudio Drums" ||
    name === "OpenStudio Basic Synth" ||
    name === "OpenStudio Clean Guitar";

  const hasBuiltInInstrumentFX =
    chainType === "track" &&
    fxSlots.some(
      (fx) => fx.type === "builtin" && isOpenStudioBuiltInInstrument(fx.name),
    );
  const hasFallbackInstrument =
    chainType === "track" &&
    currentTrack?.type === "instrument" &&
    !instrumentPluginPath &&
    !hasBuiltInInstrumentFX;
  const showMidiFxControls =
    chainType === "track" &&
    Boolean(
      currentTrack &&
      (currentTrack.type === "midi" || currentTrack.type === "instrument"),
    );
  const loadedPluginCount =
    fxSlots.length + (hasLoadedInstrument || hasFallbackInstrument ? 1 : 0);
  const instrumentDisplayName = getPluginDisplayName(
    instrumentPluginPath,
    plugins,
  );
  const fallbackInstrumentDisplayName = currentTrack?.samplerSamplePath
    ? "OpenStudio Basic Sampler"
    : currentTrack?.builtInInstrument === "piano"
      ? "OpenStudio Piano"
      : currentTrack?.builtInInstrument === "drums"
        ? "OpenStudio Drums"
        : "OpenStudio Basic Synth";
  const fallbackInstrumentTitle = currentTrack?.samplerSamplePath
    ? currentTrack.samplerSamplePath
    : currentTrack?.builtInInstrument === "drums"
      ? "Built-in drum instrument with GM/Roland e-drum MIDI mapping"
      : currentTrack?.builtInInstrument === "piano"
        ? "Built-in piano instrument"
        : "Built-in fallback synth used until an instrument plugin is loaded";

  const applyLoadedPlugins = useCallback(
    (loadedPlugins: FXSlot[]) => {
      setFxSlots(loadedPlugins);
      setBypassedFx(
        new Set(
          loadedPlugins
            .filter((fx: FXSlot) => Boolean(fx.bypassed))
            .map((fx: FXSlot) => fx.index),
        ),
      );

      if (chainType === "master") {
        useDAWStore.setState({ masterFxCount: loadedPlugins.length });
      } else {
        void updateFxCounts();
      }
    },
    [chainType, trackId, updateTrack],
  );

  // Sync FX counts to the store so track headers/channel strips can show indicators
  async function updateFxCounts() {
    try {
      const inputFx = await nativeBridge.getTrackInputFX(trackId);
      const trackFx = await nativeBridge.getTrackFX(trackId);
      updateTrack(trackId, {
        inputFxCount: inputFx.length,
        trackFxCount: trackFx.length,
      });
    } catch (e) {
      // Non-critical, ignore
    }
  }

  const loadPlugins = useCallback(async () => {
    setLoading(true);
    try {
      const plugins = await getFXChainSlots(trackId, chainType);
      applyLoadedPlugins(plugins);
    } catch (e) {
      console.error("[FXChain] Failed to load plugins:", e);
    } finally {
      setLoading(false);
    }
  }, [applyLoadedPlugins, chainType, trackId]);

  const loadAvailablePlugins = useCallback(async () => {
    setPluginsLoading(true);
    try {
      const pluginList = await nativeBridge.getAvailablePlugins();
      const configuration = await nativeBridge.getPluginScanConfiguration();
      if (configuration.settingsError) useDAWStore.getState().showToast(configuration.settingsError, "error");
      const vst3Plugins: Plugin[] = pluginList.map((p: any) => {
        const fmt = (p.pluginFormatName || "").toLowerCase();
        let pluginType: Plugin["pluginType"] = "vst3";
        if (fmt.includes("lv2")) pluginType = "lv2";
        else if (fmt.includes("clap")) pluginType = "clap";
        return { ...p, pluginType };
      });

      let jsfxPlugins: Plugin[] = [];
      try {
        const scripts = await nativeBridge.getAvailableJSFX();
        jsfxPlugins = scripts.map((s: any) => ({
          name: s.name,
          manufacturer: s.author || "JSFX",
          category: s.tags?.[0] || "Script",
          fileOrIdentifier: s.filePath,
          isInstrument: false,
          pluginType: "jsfx" as const,
        }));
      } catch {
        // JSFX not available
      }

      // Load built-in effects
      let builtInPlugins: Plugin[] = [];
      try {
        const builtIns = await nativeBridge.getAvailableBuiltInFX();
        builtInPlugins = builtIns.map((b: any) => ({
          name: b.name,
          manufacturer: "OpenStudio",
          category: b.category || "Built-in",
          fileOrIdentifier: b.name,
          isInstrument: Boolean(b.isInstrument),
          pluginType: "builtin" as const,
          instrumentMode:
            typeof b.instrumentMode === "number" ? b.instrumentMode : undefined,
        }));
      } catch {
        // Built-in FX not available
      }

      setPlugins([...builtInPlugins, ...vst3Plugins, ...jsfxPlugins]);
    } catch (e) {
      console.error("[FXChain] Failed to load available plugins:", e);
    } finally {
      setPluginsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlugins();
    void loadAvailablePlugins();
  }, [chainType, loadAvailablePlugins, loadPlugins, trackId]);

  useEffect(() => {
    const handleCatalogChanged = () => {
      void loadAvailablePlugins();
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
  }, [loadAvailablePlugins]);

  useEffect(() => {
    return subscribeToFXChainChanged((detail) => {
      if (detail.trackId !== trackId || detail.chainType !== chainType) {
        return;
      }

      void loadPlugins();
    });
  }, [chainType, loadPlugins, trackId]);

  useEffect(() => nativeBridge.onProcessorFaultsChanged(() => void loadPlugins()), [loadPlugins]);

  const handleScan = async (forceRescan: boolean) => {
    setPluginsLoading(true);
    setPluginScanError("");
    try {
      setPluginScanReport(await nativeBridge.scanForPlugins(forceRescan));
      await loadAvailablePlugins();
    } catch (e) {
      console.error("[FXChain] Failed to scan:", e);
      setPluginScanError(
        "Scan did not complete; the previous plug-in catalog was preserved.",
      );
    } finally {
      setPluginsLoading(false);
    }
  };

  const handleAddPluginScanFolder = async () => {
    setPluginScanError("");
    try {
      const folder = (
        await nativeBridge.browseForFolder("Choose a plug-in scan folder")
      ).trim();
      if (!folder) return;
      if (!(await nativeBridge.addPluginScanPath(folder))) {
        setPluginScanError("That plug-in folder could not be added.");
        return;
      }
      await handleScan(false);
    } catch (error) {
      console.error("[FXChain] Failed to add plug-in scan folder:", error);
      setPluginScanError("That plug-in folder could not be added.");
    }
  };

  const handleAddPlugin = async (plugin: Plugin) => {
    if (addingRef.current || openingRef.current) return;
    addingRef.current = true;
    const pluginReference = getPluginReference(plugin);
    setAddingPlugin(pluginReference);
    setPluginActivity(`Loading ${plugin.name}…`);
    try {
      await paintPluginActivity();
      let success = false;
      const expectedLength =
        chainType === "master" ||
        (plugin.pluginType !== "builtin" &&
          plugin.isInstrument &&
          chainType === "track")
          ? null
          : (await getFXChainSlots(trackId, chainType)).length + 1;

      if (plugin.pluginType === "builtin") {
        if (chainType === "master") {
          success = await editFXStage("master", `Add ${plugin.name} to master`, () => nativeBridge.addMasterBuiltInFX(plugin.name));
        } else {
          success = await addTrackBuiltInFXWithUndo(
            trackId,
            plugin.name,
            chainType,
          );
          if (success && plugin.isInstrument && chainType === "track") {
            updateTrack(trackId, {
              type: "instrument",
              instrumentPlugin: undefined,
            });
            await nativeBridge.setTrackType(trackId, "instrument");
            notifyInstrumentChanged({
              trackId,
              instrumentPlugin: undefined,
            });
          }
        }
      } else if (plugin.pluginType === "jsfx") {
        if (chainType === "master") {
          success = await editFXStage("master", `Add ${plugin.name} to master`, () => nativeBridge.addMasterJSFX(plugin.fileOrIdentifier));
        } else {
          success = await addTrackFXWithUndo(
            trackId,
            plugin.fileOrIdentifier,
            chainType,
            "jsfx",
          );
        }
      } else if (chainType === "master") {
        success = await editFXStage("master", `Add ${plugin.name} to master`, () => nativeBridge.addMasterFX(pluginReference));
      } else if (plugin.isInstrument && chainType === "track" && trackId) {
        // Instrument plugins (VSTi) must be loaded via loadInstrument so the
        // track is set to Instrument type and receives MIDI for synthesis.
        success = await loadInstrumentWithUndo(
          trackId,
          pluginReference,
        );
        if (success) {
          notifyInstrumentChanged({
            trackId,
            instrumentPlugin: pluginReference,
          });
          await handleOpenInstrumentEditor();
        }
      } else if (chainType === "input" || chainType === "track") {
        success = await addTrackFXWithUndo(
          trackId,
          pluginReference,
          chainType,
        );
      }

      if (success) {
        console.log(`[FXChain] Added ${plugin.name} to ${chainType} chain`, {
          hasARA: plugin.hasARA,
          pluginType: plugin.pluginType,
          chainType,
          trackId,
          fileOrIdentifier: plugin.fileOrIdentifier,
          identifier: plugin.identifier,
        });
        let updatedFx: FXSlot[] = [];
        if (chainType === "master") {
          await loadPlugins();
        } else if (expectedLength !== null) {
          updatedFx = await waitForFXChainLength(
            trackId,
            chainType,
            expectedLength,
          );
          applyLoadedPlugins(updatedFx);
        }

        if (
          chainType === "master" ||
          plugin.pluginType === "builtin" ||
          plugin.pluginType === "jsfx"
        ) {
          notifyFXChainChanged({ trackId, chainType });
        }

        // ARA flow: C++ auto-detects ARA support at load time and initializes.
        // For ARA plugins, C++ does NOT open the editor (needs clips first).
        // We sync clips, poll until ARA is ready, feed clips, then open the editor.
        // For non-ARA plugins, C++ opens the editor in its async callback.
        if (chainType === "track" && trackId && updatedFx.length > 0 && plugin.pluginType !== "builtin" && plugin.pluginType !== "jsfx") {
          const lastFx = updatedFx[updatedFx.length - 1];
          const lastIdx = lastFx?.index ?? updatedFx.length - 1;

          try {
            let araStatus = await nativeBridge.getARAStatus(trackId);
            for (let attempt = 0; attempt < 25; attempt++) {
              if (
                araStatus.lastAttemptFxIndex === lastIdx &&
                araStatus.lastAttemptComplete
              ) {
                break;
              }

              await new Promise((resolve) => setTimeout(resolve, 200));
              araStatus = await nativeBridge.getARAStatus(trackId);
            }

            if (
              araStatus.lastAttemptFxIndex === lastIdx &&
              araStatus.lastAttemptComplete &&
              araStatus.lastAttemptWasARAPlugin
            ) {
              if (
                !araStatus.lastAttemptSucceeded ||
                araStatus.activeFxIndex !== lastIdx
              ) {
                void appDialogs.alert(araStatus.error ||
                    `Failed to initialize ${plugin.name} as an ARA plugin.`);
              } else {
                await useDAWStore.getState().syncClipsWithBackend();

                const track = useDAWStore
                  .getState()
                  .tracks.find((t: { id: string }) => t.id === trackId);
                if (!track || track.clips.length === 0) {
                  void appDialogs.alert(`${plugin.name} is ready, but this track has no audio clips to attach yet.`);
                } else {
                  let clipsAttached = 0;
                  let firstClipError = "";

                  for (const clip of track.clips) {
                    const clipResult = await nativeBridge.addARAClip(
                      trackId,
                      clip.id,
                    );
                    if (clipResult.success) {
                      console.log(`[FXChain] Added clip ${clip.id} to ARA`);
                      clipsAttached += 1;
                    } else if (!firstClipError) {
                      firstClipError = clipResult.error || "";
                    }
                  }

                  if (clipsAttached > 0) {
                    const readyStatus =
                      await nativeBridge.getARAStatus(trackId);
                    console.log(
                      "[FXChain] Opening ARA plugin editor after clips are fed",
                      readyStatus,
                    );
                    await handleOpenEditor(lastIdx);
                  } else {
                    void appDialogs.alert(firstClipError ||
                        `Failed to attach clips to ${plugin.name}.`);
                  }
                }
              }
            }
          } catch {
            // Non-ARA plugins or unavailable status — normal editor flow is handled natively.
          }
        }

        // Native non-ARA insertions schedule editor creation after the add call.
        if ((chainType === "track" || chainType === "input") && updatedFx.length > 0
          && plugin.pluginType !== "builtin" && plugin.pluginType !== "jsfx" && !plugin.hasARA) {
          setPluginActivity(`Opening ${plugin.name} editor…`);
          await waitForPluginEditor({ scope: chainType === "input" ? "track_input_fx" : "track_fx", trackId, fxIndex: updatedFx[updatedFx.length - 1].index });
        }

        // Auto-open native editor for built-in plugins after add
        if (plugin.pluginType === "builtin" && updatedFx.length > 0) {
          const lastFx = updatedFx[updatedFx.length - 1];
          if (lastFx) {
            await handleOpenBuiltInEditor(lastFx);
            setExpandedPitchCorrector(null);
          }
        }
      } else {
        useDAWStore.getState().showToast(`Could not load ${plugin.name}. Check the plugin settings and diagnostic log.`, "error");
      }
    } catch (e) {
      console.error("[FXChain] Failed to add plugin:", e);
      useDAWStore.getState().showToast(e instanceof Error ? e.message : `Could not load ${plugin.name}.`, "error");
    } finally {
      addingRef.current = false;
      setPluginActivity(null);
      setAddingPlugin(null);
    }
  };

  const handleOpenEditor = async (fxIndex: number) => {
    await openEditorWithFeedback(fxSlots.find(fx => fx.index === fxIndex)?.name || "plugin",
      () => chainType === "master" ? nativeBridge.openMasterFXEditor(fxIndex) : nativeBridge.openPluginEditor(trackId, fxIndex, chainType === "input"),
      { scope: chainType === "master" ? "master_fx" : chainType === "input" ? "track_input_fx" : "track_fx", trackId: chainType === "master" ? "" : trackId, fxIndex });
  };

  const handleOpenInstrumentEditor = async () => {
    await openEditorWithFeedback("instrument", () => nativeBridge.openInstrumentEditor(trackId), { scope: "instrument", trackId, fxIndex: -1 });
  };

  async function handleOpenBuiltInEditor(fx: FXSlot) {
    if (fx.name === "OpenStudio FX Rack") { setRackAddress({trackId,chain:chainType,fxIndex:fx.index,instanceId:fx.instanceId}); return; }
    if (isPitchCorrectFX(fx)) {
      setPitchEntry({ id: ++pitchEntrySequence.current, origin: { trackId, chain: chainType, fxIndex: fx.index, instanceId: fx.instanceId } });
      return;
    }
    await handleOpenBuiltInControlWindow(fx);
  }

  async function handleOpenBuiltInControlWindow(fx: FXSlot) {
    const title = fx.name || "OpenStudio Plugin";
    const address: BuiltInPluginAddress = {
      trackId,
      chain: chainType,
      fxIndex: fx.index,
    };
    const isNAMRack = title.toLowerCase().includes("nam rack");
    const pluginId = builtInEditorPluginId(title);
    const editor = getBuiltInEditor(pluginId);
    const sessionId = JSON.stringify({
      address,
      title,
      fallbackName: title,
      pluginId,
    });

    await openEditorWithFeedback(title, () => nativeBridge.openBuiltInPluginEditorWindow(
        sessionId,
        {
          x: isNAMRack ? 140 : 220,
          y: isNAMRack ? 70 : 130,
          width: isNAMRack ? 1320 : editor.preferred.width,
          height: isNAMRack ? 860 : editor.preferred.height,
        },
      ), { sessionId });
  }

  const handleRemoveInstrument = async () => {
    try {
      if (currentTrack?.samplerSamplePath && !currentTrack.instrumentPlugin) {
        await clearTrackSamplerSampleWithUndo(trackId);
      } else {
        await removeInstrumentWithUndo(trackId);
      }
      await loadPlugins();
    } catch (e) {
      console.error("[FXChain] Failed to remove instrument:", e);
    }
  };

  const handleRemove = async (fxIndex: number) => {
    try {
      let success = false;
      if (chainType === "master") {
        success = await removeMasterFXWithUndo(fxIndex);
      } else if (chainType === "input" || chainType === "track") {
        success = await removeTrackFXWithUndo(trackId, fxIndex, chainType);
      }

      if (success) {
        console.log(`[FXChain] Removed ${chainType} FX ${fxIndex}`);
        await loadPlugins();
      }
    } catch (e) {
      console.error("[FXChain] Failed to remove plugin:", e);
    }
  };

  const handleToggleBypass = async (fxIndex: number) => {
    try {
      const success = await toggleFXSlotBypassWithUndo(trackId, fxIndex, chainType);
      if (success) {
        await loadPlugins();
      }
    } catch (e) {
      console.error("[FXChain] Failed to toggle bypass:", e);
    }
  };

  const fxShortcutSessionId = `fx-chain:${chainType}:${trackId}`;
  const fxActionExecutorRef = useRef<
    (actionId: string) => ReturnType<ShortcutSurfaceHandler>
  >(() => "unmatched");
  fxActionExecutorRef.current = (actionId) => {
    if (actionId === "fx.close") {
      onClose();
      return "handled";
    }
    if (addingRef.current || openingRef.current || reorderingRef.current) return "claimed_noop";
    if (actionId === "track.openSelectedFxChain") {
      return chainType === "track" && useDAWStore.getState().selectedTrackId === trackId
        ? "handled"
        : "claimed_noop";
    }
    if (actionId === "fx.add") {
      const searchInput = availablePluginSearchRef.current;
      if (!searchInput) return "claimed_noop";
      searchInput.scrollIntoView({ block: "nearest", inline: "nearest" });
      searchInput.focus();
      searchInput.select();
      return "handled";
    }
    if (actionId === "fx.openInstrumentEditor") {
      if (chainType !== "track") return "claimed_noop";
      if (hasLoadedInstrument) void handleOpenInstrumentEditor();
      else if (hasFallbackInstrument) setExpandedFallbackInstrument((expanded) => !expanded);
      else return "claimed_noop";
      return "handled";
    }
    if (actionId === "fx.removeInstrument") {
      if (chainType !== "track" || (!hasLoadedInstrument && !hasFallbackInstrument)) {
        return "claimed_noop";
      }
      void handleRemoveInstrument();
      return "handled";
    }
    if (
      actionId !== "fx.removeSelected"
      && actionId !== "fx.toggleSelectedBypass"
      && actionId !== "fx.openSelectedEditor"
      && actionId !== "fx.toggleSelectedAB"
      && actionId !== "fx.reloadSelectedScript"
      && actionId !== "fx.toggleSelectedParameters"
      && actionId !== "fx.toggleSelectedPresets"
    ) return "unmatched";

    const selectedFx = selectedFxIndex === null
      ? undefined
      : fxSlots.find((fx) => fx.index === selectedFxIndex);
    if (!selectedFx) return "claimed_noop";

    if (actionId === "fx.removeSelected") {
      void handleRemove(selectedFx.index);
      return "handled";
    }
    if (actionId === "fx.toggleSelectedBypass") {
      void handleToggleBypass(selectedFx.index);
      return "handled";
    }
    if (actionId === "fx.toggleSelectedAB") {
      if (selectedFx.type === "jsfx") return "claimed_noop";
      togglePluginAB(trackId, selectedFx.index, chainType === "input");
      return "handled";
    }
    if (actionId === "fx.reloadSelectedScript") {
      if (selectedFx.type !== "jsfx") return "claimed_noop";
      void handleReloadJSFX(selectedFx.index);
      return "handled";
    }
    if (actionId === "fx.toggleSelectedParameters") {
      if (selectedFx.type === "jsfx" || selectedFx.type === "builtin") return "claimed_noop";
      void handleToggleParams(selectedFx.index);
      return "handled";
    }
    if (actionId === "fx.toggleSelectedPresets") {
      if (selectedFx.type === "jsfx") return "claimed_noop";
      void handleTogglePluginPresets(selectedFx.index);
      return "handled";
    }

    if (selectedFx.type === "builtin") {
      void handleOpenBuiltInEditor(selectedFx);
    } else {
      void handleOpenEditor(selectedFx.index);
    }
    return "handled";
  };

  useEffect(() => {
    const context = { kind: "plugin", sessionId: fxShortcutSessionId } as const;
    const fallback = getActiveShortcutContext();
    const unregisterSurface = registerShortcutSurface(
      context,
      (event) => reorderingRef.current
        && (matchesActionShortcut(event, "edit.undo") || matchesActionShortcut(event, "edit.redo"))
        ? "claimed_noop"
        : "unmatched",
      fallback,
    );
    const unregisterActions = registerScopedActionExecutor(
      context,
      (actionId) => fxActionExecutorRef.current(actionId),
      [
        "fx.close",
        "fx.add",
        ...(chainType === "track" ? ["track.openSelectedFxChain"] : []),
        ...(chainType === "track" && (hasLoadedInstrument || hasFallbackInstrument)
          ? ["fx.openInstrumentEditor", "fx.removeInstrument"]
          : []),
        ...(selectedFxIndex !== null ? [
          "fx.removeSelected",
          "fx.toggleSelectedBypass",
          "fx.openSelectedEditor",
          ...(fxSlots.find((slot) => slot.index === selectedFxIndex)?.type !== "jsfx"
            ? ["fx.toggleSelectedAB", "fx.toggleSelectedPresets"]
            : ["fx.reloadSelectedScript"]),
          ...(["jsfx", "builtin"].includes(
            fxSlots.find((slot) => slot.index === selectedFxIndex)?.type ?? "",
          ) ? [] : ["fx.toggleSelectedParameters"]),
        ] : []),
      ],
    );
    return () => {
      unregisterActions();
      unregisterSurface();
    };
  }, [
    chainType,
    fxShortcutSessionId,
    fxSlots,
    hasFallbackInstrument,
    hasLoadedInstrument,
    selectedFxIndex,
  ]);

  const handleSetPrecisionOverride = useCallback(
    async (fxIndex: number, mode: "auto" | "float32") => {
      setPrecisionUpdatingFx(fxIndex);
      try {
        if (chainType === "master") {
          await nativeBridge.setMasterFXPrecisionOverride(fxIndex, mode);
        } else if (chainType === "input") {
          await nativeBridge.setTrackPluginPrecisionOverride(
            trackId,
            fxIndex,
            true,
            mode,
          );
        } else {
          await nativeBridge.setTrackPluginPrecisionOverride(
            trackId,
            fxIndex,
            false,
            mode,
          );
        }

        setFxSlots((prev) =>
          prev.map((fx) =>
            fx.index === fxIndex ? { ...fx, precisionOverride: mode } : fx,
          ),
        );
      } catch (e) {
        console.error("[FXChain] Failed to update precision override:", e);
      } finally {
        setPrecisionUpdatingFx(null);
      }
    },
    [chainType, trackId],
  );

  const handleReorder = async (fromIndex: number, dropIndex: number) => {
    if (reorderingRef.current || fromIndex === dropIndex) return;
    reorderingRef.current = true;
    setReordering(true);
    const focusedHandle = document.activeElement?.matches(".fx-reorder-handle");
    if (focusedHandle) reorderFocusRef.current = { instanceId: fxSlots.find(fx => fx.index === fromIndex)?.instanceId, index: fromIndex };
    try {
      let success = false;
      if (chainType === "master") {
        success = await editFXStage("master", "Reorder master FX", () => nativeBridge.reorderMasterFX(fromIndex, dropIndex));
      } else {
        success = await reorderTrackFXWithUndo(
          trackId,
          fromIndex,
          dropIndex,
          chainType,
        );
      }

      if (success) {
        console.log(
          `[FXChain] Reordered ${chainType} FX from ${fromIndex} to ${dropIndex}`,
        );
        setSelectedFxIndex(dropIndex);
        setExpandedJSFX(null);
        setExpandedPitchCorrector(null);
        setExpandedParamsFx(null);
        setExpandedPresetsFx(null);
        if (reorderFocusRef.current) reorderFocusRef.current.index = dropIndex;
        await loadPlugins();
        notifyFXChainChanged({ trackId, chainType });
      } else {
        useDAWStore.getState().showToast("Could not reorder the FX chain.", "error");
      }
    } catch (e) {
      console.error("[FXChain] Failed to reorder:", e);
      useDAWStore.getState().showToast("Could not reorder the FX chain.", "error");
    } finally {
      reorderingRef.current = false;
      setReordering(false);
    }
  };

  useEffect(() => {
    const focus = reorderFocusRef.current;
    if (loading || reordering || !focus) return;
    const index = focus.instanceId ? fxSlots.find(fx => fx.instanceId === focus.instanceId)?.index : focus.index;
    if (index === undefined) return;
    fxSlotsListRef.current?.querySelector<HTMLButtonElement>(`[data-fx-slot-index="${index}"] .fx-reorder-handle`)?.focus();
    reorderFocusRef.current = null;
  }, [fxSlots, loading, reordering]);

  // Windows registers a file-only OLE drop target over the WebView. Internal
  // HTML5 drag/drop is therefore rejected there; pointer capture stays in the
  // WebView and also handles touch/pen without entering the OS drag loop.
  const fxDropTargetAt = (clientX: number, clientY: number) => {
    const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-fx-slot-index]");
    if (!row || !fxSlotsListRef.current?.contains(row)) return null;
    return Number(row.dataset.fxSlotIndex);
  };

  const clearFXDrag = () => {
    if (fxDragScrollFrameRef.current !== null) cancelAnimationFrame(fxDragScrollFrameRef.current);
    fxDragScrollFrameRef.current = null;
    fxDragRef.current = null;
    setDraggedIndex(null);
    setDropTargetIndex(null);
  };

  useEffect(() => () => {
    if (fxDragScrollFrameRef.current !== null) cancelAnimationFrame(fxDragScrollFrameRef.current);
  }, []);

  const startFXDragScroll = () => {
    if (fxDragScrollFrameRef.current !== null) return;
    let previousTime: number | null = null;
    const scroll = (time: number) => {
      const drag = fxDragRef.current;
      const list = fxSlotsListRef.current;
      if (!drag?.active || !list) {
        fxDragScrollFrameRef.current = null;
        return;
      }
      const elapsed = previousTime === null ? 16 : Math.min(32, time - previousTime);
      previousTime = time;
      const bounds = list.getBoundingClientRect();
      if (drag.clientX >= bounds.left && drag.clientX <= bounds.right
        && drag.clientY >= bounds.top && drag.clientY <= bounds.bottom) {
        const edge = Math.min(48, bounds.height / 4);
        const direction = drag.clientY < bounds.top + edge
          ? -(bounds.top + edge - drag.clientY) / edge
          : drag.clientY > bounds.bottom - edge
            ? (drag.clientY - (bounds.bottom - edge)) / edge
            : 0;
        if (direction !== 0) {
          list.scrollTop += direction * elapsed * 0.6;
          setDropTargetIndex(fxDropTargetAt(drag.clientX, drag.clientY));
        }
      }
      fxDragScrollFrameRef.current = requestAnimationFrame(scroll);
    };
    fxDragScrollFrameRef.current = requestAnimationFrame(scroll);
  };

  const handleFXPointerDown = (event: React.PointerEvent<HTMLButtonElement>, index: number) => {
    if (event.button !== 0 || !event.isPrimary || reorderingRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    setSelectedFxIndex(index);
    fxDragRef.current = {
      pointerId: event.pointerId,
      fromIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleFXPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    drag.active = true;
    setDraggedIndex(drag.fromIndex);
    setDropTargetIndex(fxDropTargetAt(event.clientX, event.clientY));
    startFXDragScroll();
  };

  const handleFXPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const target = drag.active ? fxDropTargetAt(event.clientX, event.clientY) : null;
    clearFXDrag();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (target !== null) void handleReorder(drag.fromIndex, target);
  };

  const handleToggleJSFXSliders = async (fxIndex: number) => {
    if (expandedJSFX === fxIndex) {
      setExpandedJSFX(null);
      setOpenStudiofxSliders([]);
      return;
    }
    try {
      const isInputFX = chainType === "input";
      const sliders = await nativeBridge.getJSFXSliders(
        trackId,
        fxIndex,
        isInputFX,
      );
      setOpenStudiofxSliders(sliders);
      setExpandedJSFX(fxIndex);
    } catch (e) {
      console.error("[FXChain] Failed to load JSFX sliders:", e);
    }
  };

  const handleJSFXSliderChange = async (
    sliderIndex: number,
    value: number,
  ) => {
    if (expandedJSFX === null) return;
    const isInputFX = chainType === "input";
    await nativeBridge.setJSFXSlider(
      trackId,
      expandedJSFX,
      isInputFX,
      sliderIndex,
      value,
    );
    setOpenStudiofxSliders((prev) =>
      prev.map((s) => (s.index === sliderIndex ? { ...s, value } : s)),
    );
  };

  const handleReloadJSFX = async (fxIndex: number) => {
    try {
      const isInputFX = chainType === "input";
      const success = await nativeBridge.reloadJSFX(
        trackId,
        fxIndex,
        isInputFX,
      );
      if (success) {
        console.log("[FXChain] Reloaded JSFX at index", fxIndex);
        await loadPlugins();
        notifyFXChainChanged({ trackId, chainType });
        if (expandedJSFX === fxIndex) {
          const sliders = await nativeBridge.getJSFXSliders(
            trackId,
            fxIndex,
            isInputFX,
          );
          setOpenStudiofxSliders(sliders);
        }
      }
    } catch (e) {
      console.error("[FXChain] Failed to reload JSFX:", e);
    }
  };

  // ---- Plugin Parameter List handlers ----
  const handleToggleParams = async (fxIndex: number) => {
    if (expandedParamsFx === fxIndex) {
      setExpandedParamsFx(null);
      setPluginParams([]);
      return;
    }
    setParamsLoading(true);
    try {
      const isInputFX = chainType === "input";
      const params = await nativeBridge.getPluginParameters(
        trackId,
        fxIndex,
        isInputFX,
      );
      setPluginParams(params);
      setExpandedParamsFx(fxIndex);
      // Close presets panel if open on another slot
      setExpandedPresetsFx(null);
    } catch (e) {
      console.error("[FXChain] Failed to load plugin parameters:", e);
    } finally {
      setParamsLoading(false);
    }
  };

  const handleAutomateParam = (fxIndex: number, param: PluginParam) => {
    const automationParam = param.automationId ?? (param.builtIn && param.paramId
      ? builtInAutomationParamId(chainType === "input", fxIndex, param.paramId)
      : pluginAutomationParamId(chainType === "input", fxIndex, param.index));
    if (chainType === "master") {
      addMasterAutomationLane(automationParam, `${fxSlots.find(f => f.index === fxIndex)?.name}: ${param.name}`, automationParameterMetadata(param));
      return;
    }
    addAutomationLane(
      trackId,
      automationParam,
      `${fxSlots.find((f) => f.index === fxIndex)?.name || "Plugin"}: ${param.name}`,
      automationParameterMetadata(param),
    );
  };

  const handlePluginParamChange = async (
    fxIndex: number,
    changedParam: PluginParam,
    value: number,
  ) => {
    const isInputFX = chainType === "input";
    const automationParam = changedParam.automationId ?? (changedParam.builtIn && changedParam.paramId
      ? builtInAutomationParamId(isInputFX, fxIndex, changedParam.paramId)
      : pluginAutomationParamId(isInputFX, fxIndex, changedParam.index));
    setAutomationWriteValue(trackId, automationParam, value);
    setPluginParams((params) =>
      params.map((param) =>
        param.index === changedParam.index && param.paramId === changedParam.paramId
          ? { ...param, value, text: formatPluginParameterValue(changedParam, value) }
          : param,
      ),
    );
    if (changedParam.builtIn && changedParam.paramId) {
      const minimum = Number(changedParam.min ?? 0);
      const maximum = Number(changedParam.max ?? 1);
      let rawValue = denormalizeParamValue({ id: changedParam.paramId, min: minimum, max: maximum }, value);
      if (changedParam.discrete) rawValue = Math.round(rawValue);
      await nativeBridge.setBuiltInPluginParam(
        { trackId, chain: chainType, fxIndex },
        changedParam.paramId,
        rawValue,
      );
    } else {
      await nativeBridge.setPluginParameter(trackId, fxIndex, isInputFX, changedParam.index, value);
    }
  };

  // ---- Plugin Presets handlers ----
  const handleTogglePluginPresets = async (fxIndex: number) => {
    if (expandedPresetsFx === fxIndex) {
      setExpandedPresetsFx(null);
      setPluginPresetsList([]);
      return;
    }
    setPresetsLoading(true);
    try {
      const isInputFX = chainType === "input";
      const presets = await nativeBridge.getPluginPresets(
        trackId,
        fxIndex,
        isInputFX,
      );
      setPluginPresetsList(presets);
      setExpandedPresetsFx(fxIndex);
      // Close params panel if open on another slot
      setExpandedParamsFx(null);
    } catch (e) {
      console.error("[FXChain] Failed to load plugin presets:", e);
    } finally {
      setPresetsLoading(false);
    }
  };

  const handleLoadPluginPreset = async (
    fxIndex: number,
    presetNameStr: string,
  ) => {
    try {
      const isInputFX = chainType === "input";
      await nativeBridge.loadPluginPreset(
        trackId,
        fxIndex,
        isInputFX,
        presetNameStr,
      );
      console.log(
        `[FXChain] Loaded preset "${presetNameStr}" on FX ${fxIndex}`,
      );
      notifyFXChainChanged({ trackId, chainType });
    } catch (e) {
      console.error("[FXChain] Failed to load plugin preset:", e);
    }
  };

  const handleSavePluginPreset = async (fxIndex: number) => {
    const name = savePresetName.trim();
    if (!name) return;
    try {
      const isInputFX = chainType === "input";
      await nativeBridge.savePluginPreset(trackId, fxIndex, isInputFX, name);
      console.log(`[FXChain] Saved preset "${name}" on FX ${fxIndex}`);
      setSavePresetName("");
      // Refresh the presets list
      const presets = await nativeBridge.getPluginPresets(
        trackId,
        fxIndex,
        isInputFX,
      );
      setPluginPresetsList(presets);
    } catch (e) {
      console.error("[FXChain] Failed to save plugin preset:", e);
    }
  };

  const categoryByIdentity = new Map<string, string>();
  for (const plugin of plugins) {
    for (const category of getPluginCategoryTokens(plugin.category)) {
      const identity = category.toLowerCase();
      if (!categoryByIdentity.has(identity)) {
        categoryByIdentity.set(identity, category);
      }
    }
  }
  const categories = [
    "All",
    ...Array.from(categoryByIdentity.values()).sort((a, b) =>
      a.localeCompare(b),
    ),
  ];
  const filteredPlugins = plugins.filter((p) => {
    if (p.isInstrument && chainType !== "track") return false;
    const term = searchTerm.toLowerCase();
    const matchesSearch =
      p.name.toLowerCase().includes(term) ||
      p.manufacturer.toLowerCase().includes(term) ||
      p.category.toLowerCase().includes(term);
    const matchesCategory =
      categoryFilter === "All" ||
      getPluginCategoryTokens(p.category).some(
        (category) =>
          category.toLowerCase() === categoryFilter.toLowerCase(),
      );
    return matchesSearch && matchesCategory;
  });

  return createPortal(
    <div
      className="fx-chain-overlay"
      data-modal-root="true"
      {...modalPointerBoundaryProps}
      onClick={onClose}
      onContextMenu={guardModalContextMenu}
      role="dialog"
      aria-label={`FX chain for ${trackName}`}
      aria-busy={Boolean(pluginActivity || openingEditor || loading)}
    >
      <div
        className="fx-chain-panel-two-column"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={guardModalContextMenu}
        onPointerDownCapture={() => activateShortcutContext({ kind: "plugin", sessionId: fxShortcutSessionId })}
        onFocusCapture={() => activateShortcutContext({ kind: "plugin", sessionId: fxShortcutSessionId })}
        data-shortcut-context={`plugin:${fxShortcutSessionId}`}
      >
        <div className="fx-chain-header">
          <h3>
            {chainType === "master"
              ? "Master FX Chain"
              : chainType === "input"
                ? "Input FX Chain"
                : "Track FX Chain"}{" "}
            - {trackName}
          </h3>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close FX chain panel"
          >
            <X size={16} />
          </Button>
        </div>

        {pitchEntry && <PitchFXEditorEntry key={pitchEntry.id} origin={pitchEntry.origin}
          onCancel={() => setPitchEntry(null)} onOpened={() => { setPitchEntry(null); onClose(); }} />}

        {rackAddress && <FXRackEditor address={rackAddress} onClose={()=>setRackAddress(null)} />}
        {(openingEditor || pluginActivity || reordering) && <div className="shrink-0 px-4 py-2"><PluginActivity message={openingEditor || pluginActivity || "Reordering FX…"} /></div>}
        <div className="fx-chain-two-column-content min-h-0" inert={Boolean(pluginActivity || openingEditor || reordering)} aria-busy={reordering}>
          {/* Left Column: Loaded FX */}
          <div className="fx-chain-loaded-column min-h-0">
            <div className="fx-column-header">
              <h4>Loaded FX</h4>
              <div className="flex items-center gap-1.5">
                <span className="fx-count">
                  {loadedPluginCount} plugin{loadedPluginCount !== 1 ? "s" : ""}
                </span>
                <button
                  onClick={() => setShowPresetMenu(!showPresetMenu)}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-neutral-400 hover:text-white hover:bg-neutral-700 transition-colors"
                  title="FX Chain Presets"
                  aria-label="Toggle FX chain presets menu"
                  aria-expanded={showPresetMenu}
                >
                  <FolderOpen size={11} />
                  Presets
                </button>
              </div>
            </div>

            {/* FX Chain Presets Panel */}
            {showPresetMenu && (
              <div className="bg-neutral-800 border border-neutral-700 rounded mx-1 mb-1 p-2 space-y-2">
                {/* Save Current Chain */}
                <div className="flex gap-1.5">
                  <Input
                    type="text"
                    variant="default"
                    size="sm"
                    placeholder="Preset name..."
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    className="flex-1 text-xs"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!presetName.trim() || fxSlots.length === 0}
                    onClick={async () => {
                      await saveFXChainPreset(
                        trackId,
                        presetName.trim(),
                        chainType,
                      );
                      setPresetName("");
                    }}
                    title="Save current FX chain as preset"
                  >
                    <Save size={12} />
                  </Button>
                </div>

                {/* Preset List */}
                {fxChainPresets.length === 0 ? (
                  <div className="text-[10px] text-neutral-500 text-center py-1">
                    No presets saved yet
                  </div>
                ) : (
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {fxChainPresets.map((preset, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-neutral-700/50 hover:bg-neutral-700 transition-colors group"
                      >
                        <span className="flex-1 text-xs text-neutral-300 truncate">
                          {preset.name}
                        </span>
                        <span className="text-[9px] text-neutral-500">
                          {preset.plugins.length} fx
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                            onClick={async () => {
                              if (addingRef.current || openingRef.current) return;
                              addingRef.current = true;
                              setPluginActivity(`Loading preset ${preset.name}…`);
                              try {
                                await paintPluginActivity();
                                await loadFXChainPreset(trackId, idx, chainType);
                                await loadPlugins();
                                notifyFXChainChanged({ trackId, chainType });
                                setShowPresetMenu(false);
                              } finally {
                                addingRef.current = false;
                                setPluginActivity(null);
                              }
                          }}
                          title={`Load preset "${preset.name}"`}
                          className="opacity-60 group-hover:opacity-100"
                        >
                          <FolderOpen size={11} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => deleteFXChainPreset(idx)}
                          title={`Delete preset "${preset.name}"`}
                          className="opacity-60 group-hover:opacity-100 hover:text-red-400"
                        >
                          <Trash2 size={11} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showMidiFxControls && currentTrack && (
              <div className="fx-midi-section">
                <div className="fx-midi-section-header">
                  <Music size={12} />
                  MIDI FX
                </div>
                <MIDIFXControls track={currentTrack} />
              </div>
            )}

            <div ref={fxSlotsListRef} className="fx-slots-list overflow-y-auto">
              {loading ? (
                <div className="fx-empty-state">
                  <PluginActivity message="Loading FX chain…" />
                </div>
              ) : loadedPluginCount === 0 ? (
                <div className="fx-empty-state">
                  <p>
                    {chainType === "track" && currentTrack?.type === "midi"
                      ? "No instrument loaded"
                      : "No plugins loaded"}
                  </p>
                  <p className="hint">
                    {chainType === "track" && currentTrack?.type === "midi"
                      ? "Load an instrument to hear MIDI clips."
                      : "Add plugins from the browser →"}
                  </p>
                </div>
              ) : (
                <>
                  {hasFallbackInstrument && (
                    <div>
                      <div
                        className="fx-slot-item border-l-2 border-l-purple-500/70"
                        onClick={() =>
                          setExpandedFallbackInstrument((expanded) => !expanded)
                        }
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setExpandedFallbackInstrument(
                              (expanded) => !expanded,
                            );
                          }
                        }}
                      >
                        <div
                          className="fx-drag-handle"
                          title="Built-in fallback instrument"
                        >
                          <Music size={14} className="text-purple-300" />
                        </div>
                        <div className="fx-slot-info flex-1">
                          <div className="fx-slot-number">
                            <Music size={12} className="text-purple-300" />
                          </div>
                          <div
                            className="fx-slot-name"
                            title={fallbackInstrumentTitle}
                          >
                            {fallbackInstrumentDisplayName}
                          </div>
                        </div>
                        <span className="text-[10px] text-purple-200 border border-purple-500/30 rounded px-1.5 py-0.5">
                          Built-in
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleRemoveInstrument();
                          }}
                          title={`Remove ${fallbackInstrumentDisplayName}`}
                          aria-label={`Remove ${fallbackInstrumentDisplayName}`}
                          className="fx-remove-btn"
                        >
                          <X size={14} />
                        </Button>
                      </div>
                      {expandedFallbackInstrument && (
                        <BuiltInPluginPanel
                          address={{
                            trackId,
                            chain: "instrument",
                            fxIndex: -1,
                          }}
                          fallbackName={fallbackInstrumentDisplayName}
                          onClose={() => setExpandedFallbackInstrument(false)}
                          shortcutSessionId={fxShortcutSessionId}
                        />
                      )}
                    </div>
                  )}
                  {hasLoadedInstrument && (
                    <div>
                      <div
                        className="fx-slot-item border-l-2 border-l-purple-500"
                        onClick={handleOpenInstrumentEditor}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            void handleOpenInstrumentEditor();
                          }
                        }}
                      >
                        <div className="fx-drag-handle" title="Instrument slot">
                          <Music size={14} className="text-purple-400" />
                        </div>
                        <div className="fx-slot-info flex-1">
                          <div className="fx-slot-number">
                            <Music size={12} className="text-purple-400" />
                          </div>
                          <div
                            className="fx-slot-name"
                            title={
                              instrumentPluginPath ||
                              "Click to open instrument editor"
                            }
                          >
                            {instrumentDisplayName}
                          </div>
                        </div>
                        <span className="text-[10px] text-purple-300 border border-purple-500/40 rounded px-1.5 py-0.5">
                          Instrument
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleOpenInstrumentEditor();
                          }}
                          title="Open instrument editor"
                          aria-label={`Open instrument editor for ${instrumentDisplayName}`}
                          className="fx-remove-btn"
                        >
                          <ExternalLink size={12} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleRemoveInstrument();
                          }}
                          title="Remove instrument"
                          aria-label={`Remove instrument ${instrumentDisplayName}`}
                          className="fx-remove-btn"
                        >
                          <X size={14} />
                        </Button>
                      </div>
                    </div>
                  )}
                  {fxSlots.map((fx, index) => {
                    const isJSFX = fx.type === "jsfx";
                    const isBuiltIn = fx.type === "builtin";
                    const isPitchCorrect = isPitchCorrectFX(fx);
                    return (
                      <div key={fx.instanceId || fx.index}>
                        <div
                          className={`fx-slot-item flex-wrap ${draggedIndex === fx.index ? "dragging" : ""} ${dropTargetIndex === fx.index && draggedIndex !== fx.index ? "drop-target" : ""} ${selectedFxIndex === fx.index ? "ring-1 ring-cyan-500/70" : ""} ${isJSFX ? "border-l-2 border-l-lime-500" : ""} ${isBuiltIn ? "border-l-2 border-l-blue-500" : ""}`}
                          tabIndex={0}
                          data-fx-slot-index={fx.index}
                          data-selected={selectedFxIndex === fx.index ? "true" : undefined}
                          onPointerDown={() => setSelectedFxIndex(fx.index)}
                          onFocus={() => setSelectedFxIndex(fx.index)}
                          onClick={() => {
                            if (isJSFX) handleToggleJSFXSliders(fx.index);
                            else if (isBuiltIn) {
                              void handleOpenBuiltInEditor(fx);
                              setExpandedPitchCorrector(null);
                            } else handleOpenEditor(fx.index);
                          }}
                        >
                          <button
                            type="button"
                            className="fx-drag-handle fx-reorder-handle"
                            title="Drag to reorder"
                            aria-label={`Reorder ${fx.name}`}
                            aria-keyshortcuts="ArrowUp ArrowDown"
                            onPointerDown={(event) => handleFXPointerDown(event, fx.index)}
                            onPointerMove={handleFXPointerMove}
                            onPointerUp={handleFXPointerUp}
                            onPointerCancel={clearFXDrag}
                            onLostPointerCapture={clearFXDrag}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                              event.preventDefault();
                              event.stopPropagation();
                              const nextIndex = fx.index + (event.key === "ArrowUp" ? -1 : 1);
                              if (nextIndex >= 0 && nextIndex < fxSlots.length) void handleReorder(fx.index, nextIndex);
                            }}
                          >
                            <GripVertical size={14} />
                          </button>
                          <input
                            type="checkbox"
                            checked={!bypassedFx.has(fx.index)}
                            onChange={(e) => {
                              e.stopPropagation();
                              handleToggleBypass(fx.index);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            title={
                              bypassedFx.has(fx.index)
                                ? "Enable plugin"
                                : "Bypass plugin"
                            }
                            aria-label={
                              bypassedFx.has(fx.index)
                                ? `Enable ${fx.name}`
                                : `Bypass ${fx.name}`
                            }
                            className="fx-bypass-checkbox"
                            style={{
                              accentColor: "#22c55e",
                              width: 14,
                              height: 14,
                              cursor: "pointer",
                              flexShrink: 0,
                            }}
                          />
                          <div
                            className="fx-slot-info min-w-0 order-first basis-full"
                            style={{
                              opacity: bypassedFx.has(fx.index) ? 0.4 : 1,
                            }}
                          >
                            <div className="fx-slot-number">
                              {isJSFX ? (
                                <Code size={12} className="text-lime-400" />
                              ) : (
                                index + 1
                              )}
                            </div>
                            <div
                              className="fx-slot-name min-w-0 flex-1 truncate"
                              title={
                                isJSFX
                                  ? "Click to show sliders"
                                  : isPitchCorrect
                                    ? "Click to edit the pitch of an audio clip"
                                    : "Click to open editor"
                              }
                            >
                              {fx.name}
                            </div>
                            {Boolean(fx.runtimeFault) && (
                              <span role="status" className="shrink-0 whitespace-nowrap rounded bg-red-950 px-1.5 py-0.5 text-[10px] text-red-200"
                                title={fx.runtimeFault === 4
                                  ? "The isolated plugin worker failed. Open its editor and choose Restart worker, or remove/reload it. Other instances stay isolated."
                                  : "This processor was stopped after an audio error. Bypass and re-enable to retry, or remove/reload it. See the crash diagnostics log for details."}>
                                Audio fault
                              </span>
                            )}
                          </div>
                          {isJSFX && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenEditor(fx.index);
                                }}
                                title="Open GFX editor window"
                                aria-label={`Open GFX editor for ${fx.name}`}
                                className="fx-remove-btn"
                              >
                                <ExternalLink size={12} />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReloadJSFX(fx.index);
                                }}
                                title="Reload script"
                                aria-label={`Reload script for ${fx.name}`}
                                className="fx-remove-btn"
                              >
                                <RefreshCw size={12} />
                              </Button>
                            </>
                          )}
                          {isBuiltIn && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                void (isPitchCorrect ? handleOpenBuiltInControlWindow(fx) : handleOpenBuiltInEditor(fx));
                              }}
                              title={isPitchCorrect ? "Open realtime controls" : "Open editor window"}
                              aria-label={isPitchCorrect ? `Open realtime controls for ${fx.name}` : `Open editor window for ${fx.name}`}
                              className="fx-remove-btn"
                            >
                              <ExternalLink size={12} />
                            </Button>
                          )}
                          {/* A/B Comparison Toggle */}
                          {!isJSFX &&
                            (() => {
                              const abKey = `${trackId}-${fx.index}`;
                              const abState = pluginABStates[abKey];
                              const activeSlot = abState?.active || "a";
                              return (
                                <button
                                  className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors shrink-0 ${
                                    activeSlot === "a"
                                      ? "bg-blue-600/30 text-blue-400 border border-blue-500/50"
                                      : "bg-orange-600/30 text-orange-400 border border-orange-500/50"
                                  }`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePluginAB(
                                      trackId,
                                      fx.index,
                                      chainType === "input",
                                    );
                                  }}
                                  title={`A/B Compare - Active: ${activeSlot.toUpperCase()}. Click to toggle.`}
                                  aria-label={`A/B compare for ${fx.name}, active slot ${activeSlot.toUpperCase()}`}
                                >
                                  <ArrowLeftRight size={10} />
                                  {activeSlot.toUpperCase()}
                                </button>
                              );
                            })()}
                          {!isJSFX && (
                            <select
                              value={fx.precisionOverride || "auto"}
                              disabled={precisionUpdatingFx === fx.index}
                              onChange={(e) => {
                                e.stopPropagation();
                                void handleSetPrecisionOverride(
                                  fx.index,
                                  e.target.value as "auto" | "float32",
                                );
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className="shrink-0 bg-neutral-800 border border-neutral-600 rounded px-1 py-0.5 text-[10px] text-neutral-300 outline-none focus:border-sky-500"
                              title="Processing precision override"
                              aria-label={`Precision override for ${fx.name}`}
                            >
                              <option value="auto">Auto</option>
                              <option value="float32">Float32</option>
                            </select>
                          )}
                          {/* Parameters button */}
                          {!isJSFX && !isBuiltIn && (
                            <button
                              className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] transition-colors shrink-0 ${
                                expandedParamsFx === fx.index
                                  ? "bg-cyan-600/30 text-cyan-400 border border-cyan-500/50"
                                  : "text-neutral-400 hover:text-white hover:bg-neutral-700"
                              }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleParams(fx.index);
                              }}
                              title="Browse automatable parameters"
                              aria-label={`Browse parameters for ${fx.name}`}
                            >
                              <List size={10} />
                            </button>
                          )}
                          {/* Presets button */}
                          {!isJSFX && (
                            <button
                              className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] transition-colors shrink-0 ${
                                expandedPresetsFx === fx.index
                                  ? "bg-purple-600/30 text-purple-400 border border-purple-500/50"
                                  : "text-neutral-400 hover:text-white hover:bg-neutral-700"
                              }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTogglePluginPresets(fx.index);
                              }}
                              title="Plugin presets"
                              aria-label={`Presets for ${fx.name}`}
                            >
                              <Disc3 size={10} />
                            </button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemove(fx.index);
                            }}
                            title="Remove plugin"
                            aria-label={`Remove ${fx.name} from FX chain`}
                            className="fx-remove-btn"
                          >
                            <X size={14} />
                          </Button>
                        </div>

                        {/* Sidechain Source Selector */}
                        {chainType === "track" &&
                          (sidechainTrackOptions.length > 0 || !!sidechainSources[fx.index]) && (
                            <div className="flex items-center gap-1.5 px-2 py-1 bg-neutral-900/60 border-x border-neutral-700">
                              <Link2
                                size={11}
                                className={`shrink-0 ${sidechainSources[fx.index] ? "text-amber-400" : "text-neutral-500"}`}
                              />
                              <span className="text-[10px] text-neutral-400 shrink-0">
                                SC
                              </span>
                              <select
                                value={sidechainSources[fx.index] || ""}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  handleSetSidechainSource(
                                    fx.index,
                                    e.target.value,
                                  );
                                }}
                                onClick={(e) => e.stopPropagation()}
                                className="flex-1 bg-neutral-800 border border-neutral-600 rounded px-1 py-0.5 text-[10px] text-neutral-300 outline-none focus:border-amber-500 cursor-pointer min-w-0 truncate"
                                title="Sidechain source track"
                              >
                                <option value="">None</option>
                                {sidechainSources[fx.index] && !sidechainTrackOptions.some(t => t.id === sidechainSources[fx.index]) && <option value={sidechainSources[fx.index]}>Unavailable source (silent)</option>}
                                {sidechainTrackOptions.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                              {sidechainSources[fx.index] && (
                                <span className="text-[9px] font-bold text-amber-400 bg-amber-900/30 px-1 py-0.5 rounded shrink-0">
                                  SC
                                </span>
                              )}
                            </div>
                          )}

                        {/* Plugin Parameter Automation List */}
                        {!isJSFX && expandedParamsFx === fx.index && (
                          <div className="bg-neutral-900 border border-neutral-700 border-t-0 rounded-b p-2">
                            <div className="text-[10px] text-neutral-400 mb-1.5 font-medium">
                              Automatable Parameters
                            </div>
                            {paramsLoading ? (
                              <div className="text-[10px] text-neutral-500 text-center py-2">
                                Loading parameters...
                              </div>
                            ) : pluginParams.length === 0 ? (
                              <div className="text-[10px] text-neutral-500 text-center py-2">
                                No parameters available
                              </div>
                            ) : (
                              <div className="max-h-[200px] overflow-y-auto space-y-0.5">
                                {pluginParams.map((param) => {
                                  const isLearning =
                                    midiLearnActive?.fxIndex === fx.index &&
                                    midiLearnActive?.paramKey === (param.builtIn && param.paramId
                                      ? `builtin:${param.paramId}`
                                      : `plugin:${param.index}`);
                                  const automationParamId = param.automationId ?? (param.builtIn && param.paramId
                                    ? builtInAutomationParamId(chainType === "input", fx.index, param.paramId)
                                    : pluginAutomationParamId(chainType === "input", fx.index, param.index));
                                  return (
                                    <div
                                      key={param.index}
                                      className={`flex items-center gap-1.5 px-1.5 py-1 rounded bg-neutral-800/50 hover:bg-neutral-800 transition-colors group ${isLearning ? "ring-1 ring-amber-500/60" : ""}`}
                                    >
                                      <span
                                        className="flex-1 text-[11px] text-neutral-300 truncate"
                                        title={param.name}
                                      >
                                        {param.name}
                                      </span>
                                      <span
                                        className="text-[9px] text-neutral-500 shrink-0 w-14 text-right truncate"
                                        title={param.text}
                                      >
                                        {param.text}
                                      </span>
                                      {param.type === "toggle" ? (
                                        <button type="button" aria-label={`Set ${param.name}`} aria-pressed={param.value >= .5}
                                          className="px-2 py-1 rounded border border-neutral-600 text-[11px] focus-visible:outline focus-visible:outline-cyan-400"
                                          onClick={() => void handlePluginParamChange(fx.index, param, param.value >= .5 ? 0 : 1)}>
                                          {param.value >= .5 ? "On" : "Off"}
                                        </button>
                                      ) : automationParameterChoices(param).length ? (
                                        <select aria-label={`Set ${param.name}`} value={param.value}
                                          className="max-w-32 rounded border border-neutral-600 bg-neutral-800 px-1 py-1 text-[11px] focus-visible:outline focus-visible:outline-cyan-400"
                                          onChange={event => void handlePluginParamChange(fx.index, param, Number(event.target.value))}>
                                          {automationParameterChoices(param).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                                        </select>
                                      ) : <ProfiledRangeInput
                                        min={0}
                                        max={1}
                                        step={0.001}
                                        value={param.value}
                                        className="w-20 h-1 accent-cyan-500"
                                        onBeginEdit={() => {
                                            beginAutomationParamTouch(
                                              trackId,
                                              automationParamId,
                                            );
                                        }}
                                        onCommitEdit={() => {
                                            endAutomationParamTouch(
                                              trackId,
                                              automationParamId,
                                            );
                                        }}
                                        onValueChange={(value) => {
                                          void handlePluginParamChange(
                                            fx.index,
                                            param,
                                            value,
                                          );
                                        }}
                                        title={`Set ${param.name}`}
                                      />}
                                      {/* MIDI Learn button */}
                                      {chainType !== "master" && (isLearning ? (
                                        <button
                                          className="text-[9px] px-1.5 py-0.5 rounded bg-amber-700/40 text-amber-300 hover:bg-amber-700/70 transition-colors shrink-0 animate-pulse"
                                          onClick={() =>
                                            handleCancelMIDILearn()
                                          }
                                          title="Cancel MIDI Learn"
                                        >
                                          Listening...
                                        </button>
                                      ) : (
                                        <button
                                          className="text-[9px] px-1.5 py-0.5 rounded bg-amber-700/20 text-amber-400 hover:bg-amber-700/50 transition-colors opacity-0 group-hover:opacity-100 shrink-0"
                                          onClick={() =>
                                            handleStartMIDILearn(
                                              fx.index,
                                              param,
                                            )
                                          }
                                          title={`MIDI Learn: assign a CC to "${param.name}"`}
                                        >
                                          <Radio
                                            size={9}
                                            className="inline mr-0.5"
                                          />
                                          Learn
                                        </button>
                                      ))}
                                      {(
                                        <button
                                          className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-700/30 text-cyan-400 hover:bg-cyan-700/60 transition-colors opacity-60 group-hover:opacity-100 shrink-0"
                                          onClick={() =>
                                            handleAutomateParam(fx.index, param)
                                          }
                                          title={`Create automation lane for "${param.name}"`}
                                        >
                                          Automate
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Plugin Presets Browser */}
                        {!isJSFX && expandedPresetsFx === fx.index && (
                          <div className="bg-neutral-900 border border-neutral-700 border-t-0 rounded-b p-2">
                            <div className="text-[10px] text-neutral-400 mb-1.5 font-medium">
                              Plugin Presets
                            </div>
                            {/* Save Preset */}
                            <div className="flex gap-1.5 mb-2">
                              <input
                                type="text"
                                placeholder="Save as..."
                                value={savePresetName}
                                onChange={(e) =>
                                  setSavePresetName(e.target.value)
                                }
                                onClick={(e) => e.stopPropagation()}
                                className="flex-1 bg-neutral-800 border border-neutral-600 rounded px-1.5 py-0.5 text-[11px] text-white placeholder-neutral-500 outline-none focus:border-purple-500"
                              />
                              <button
                                className="text-[9px] px-2 py-0.5 rounded bg-purple-700/40 text-purple-300 hover:bg-purple-700/70 transition-colors disabled:opacity-30"
                                onClick={() => handleSavePluginPreset(fx.index)}
                                disabled={!savePresetName.trim()}
                                title="Save current settings as a preset"
                              >
                                <Save size={10} />
                              </button>
                            </div>
                            {/* Preset List */}
                            {presetsLoading ? (
                              <div className="text-[10px] text-neutral-500 text-center py-2">
                                Loading presets...
                              </div>
                            ) : pluginPresetsList.length === 0 ? (
                              <div className="text-[10px] text-neutral-500 text-center py-2">
                                No presets available
                              </div>
                            ) : (
                              <div className="max-h-[200px] overflow-y-auto space-y-0.5">
                                {pluginPresetsList.map((preset, idx) => (
                                  <button
                                    key={idx}
                                    className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 rounded bg-neutral-800/50 hover:bg-neutral-800 transition-colors text-[11px] text-neutral-300"
                                    onClick={() =>
                                      handleLoadPluginPreset(fx.index, preset)
                                    }
                                    title={`Load preset "${preset}"`}
                                  >
                                    <Disc3
                                      size={10}
                                      className="text-purple-400 shrink-0"
                                    />
                                    <span className="truncate">{preset}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* JSFX inline sliders + advanced graph */}
                        {isJSFX &&
                          expandedJSFX === fx.index &&
                          jsfxSliders.length > 0 &&
                          (() => {
                            const advancedType =
                              fx.pluginPath?.match(/(\w+)_advanced\.jsfx/)?.[1];
                            const hasGraph =
                              !!advancedType &&
                              [
                                "eq",
                                "compressor",
                                "gate",
                                "delay",
                                "reverb",
                                "saturation",
                                "chorus",
                              ].includes(advancedType);
                            const graphProps = {
                              sliders: jsfxSliders,
                              onSliderChange: handleJSFXSliderChange,
                              width: 340,
                              height: 180,
                            };
                            return (
                              <div className="bg-neutral-900 border border-neutral-700 border-t-0 rounded-b p-2 space-y-1.5">
                                {/* Advanced parametric graph */}
                                {advancedType === "eq" && (
                                  <EQGraph {...graphProps} />
                                )}
                                {advancedType === "compressor" && (
                                  <CompressorGraph {...graphProps} />
                                )}
                                {advancedType === "gate" && (
                                  <GateGraph {...graphProps} />
                                )}
                                {advancedType === "delay" && (
                                  <DelayGraph {...graphProps} />
                                )}
                                {advancedType === "reverb" && (
                                  <ReverbGraph {...graphProps} />
                                )}
                                {advancedType === "saturation" && (
                                  <SaturationGraph {...graphProps} />
                                )}
                                {advancedType === "chorus" && (
                                  <ChorusGraph {...graphProps} />
                                )}

                                {/* Raw sliders toggle when graph is present */}
                                {hasGraph && (
                                  <button
                                    onClick={() => setShowRawSliders((v) => !v)}
                                    className="flex items-center gap-1 text-[10px] text-neutral-500 hover:text-neutral-300 transition-colors"
                                  >
                                    {showRawSliders ? (
                                      <ChevronDown size={12} />
                                    ) : (
                                      <ChevronRight size={12} />
                                    )}
                                    {showRawSliders ? "Hide" : "Show"} raw
                                    sliders
                                  </button>
                                )}

                                {/* Raw sliders (always shown if no graph, toggleable if graph present) */}
                                {(!hasGraph || showRawSliders) &&
                                  jsfxSliders.map((slider) => (
                                    <div
                                      key={slider.index}
                                      className="flex items-center gap-2 text-xs"
                                    >
                                      <span
                                        className="text-neutral-400 w-24 truncate shrink-0"
                                        title={slider.name}
                                      >
                                        {slider.name}
                                      </span>
                                      {slider.isEnum && slider.enumNames ? (
                                        <select
                                          value={slider.value}
                                          onChange={(e) =>
                                            handleJSFXSliderChange(
                                              slider.index,
                                              Number(e.target.value),
                                            )
                                          }
                                          className="flex-1 bg-neutral-800 border border-neutral-600 rounded px-1 py-0.5 text-white text-xs"
                                        >
                                          {slider.enumNames.map((name, i) => (
                                            <option key={i} value={i}>
                                              {name}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <ProfiledRangeInput
                                          min={slider.min}
                                          max={slider.max}
                                          step={slider.inc || 0.001}
                                          value={slider.value}
                                          onBeginEdit={() => beginAutomationParamTouch(trackId, fx.automationPrefix ? fx.automationPrefix + slider.index : pluginAutomationParamId(chainType === "input", fx.index, slider.index))}
                                          onCommitEdit={() => endAutomationParamTouch(trackId, fx.automationPrefix ? fx.automationPrefix + slider.index : pluginAutomationParamId(chainType === "input", fx.index, slider.index))}
                                          onValueChange={(value) =>
                                            handleJSFXSliderChange(
                                              slider.index,
                                              value,
                                            )
                                          }
                                          className="flex-1 accent-lime-500"
                                        />
                                      )}
                                      <span className="text-neutral-500 w-12 text-right shrink-0">
                                        {slider.value.toFixed(
                                          slider.inc >= 1 ? 0 : 2,
                                        )}
                                      </span>
                                    </div>
                                  ))}
                              </div>
                            );
                          })()}

                        {/* Pitch Corrector inline panel */}
                        {isBuiltIn &&
                          fx.name.includes("Pitch Correct") &&
                          expandedPitchCorrector === fx.index && (
                            <div className="p-2">
                              <PitchCorrectorPanel
                                trackId={trackId}
                                fxIndex={fx.index}
                                onClose={() => setExpandedPitchCorrector(null)}
                                onOpenGraphicalEditor={() => { void handleOpenBuiltInEditor(fx); }}
                              />
                            </div>
                          )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {/* Right Column: Plugin Browser */}
          <div className="fx-chain-browser-column min-h-0 overflow-y-auto">
            <div className="fx-column-header">
              <h4>Available Plugins</h4>
            </div>

            {/* Search and Filter */}
            <div className="flex gap-2 p-2 bg-neutral-800 items-center">
              <Input
                ref={availablePluginSearchRef}
                type="text"
                variant="default"
                size="lg"
                placeholder="Search by name, manufacturer, or category..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="flex-1 mr-4"
                inputClassName="bg-neutral-900"
                fullWidth={true}
                aria-label="Search available plugins"
              />
              <Select
                variant="default"
                size="md"
                value={categoryFilter}
                onChange={(val) => setCategoryFilter(val as string)}
                options={categories.map((cat) => ({ value: cat, label: cat }))}
                className="min-w-[150px] bg-neutral-900"
                aria-label="Filter plugins by category"
              />
              <Button
                variant="default"
                size="md"
                onClick={() => void handleAddPluginScanFolder()}
                disabled={pluginsLoading}
                aria-label="Add a plug-in scan folder"
                title="Add a vendor or custom VST3, CLAP, or LV2 folder and scan it"
              >
                <FolderOpen size={14} />
                Folder
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => void handleScan(true)}
                disabled={pluginsLoading}
                aria-label="Deep scan for plugins"
                title="Inspect every plug-in in every configured location"
              >
                {pluginsLoading ? "Scanning..." : "Deep Scan"}
              </Button>
            </div>

            {(pluginScanReport || pluginScanError) && (
              <div
                className={`px-3 py-1.5 border-b text-[11px] ${
                  pluginScanError ||
                  !pluginScanReport?.success ||
                  (pluginScanReport?.failedCount ?? 0) > 0 ||
                  (pluginScanReport?.skippedCount ?? 0) > 0
                    ? "border-amber-800/60 bg-amber-950/30 text-amber-200"
                    : "border-emerald-800/50 bg-emerald-950/20 text-emerald-200"
                }`}
                role={pluginScanError ? "alert" : "status"}
              >
                {pluginScanError ||
                  (!pluginScanReport?.success && pluginScanReport?.error) ||
                  `Cataloged ${pluginScanReport?.pluginCount ?? 0} plug-in classes from ${pluginScanReport?.candidateCount ?? 0} candidates${
                    (pluginScanReport?.failedCount ?? 0) > 0
                      ? `; ${pluginScanReport?.failedCount} could not be loaded. Open the full Plugin Browser for details.`
                      : (pluginScanReport?.skippedCount ?? 0) > 0
                        ? `; ${pluginScanReport?.skippedCount} were skipped. Open the full Plugin Browser for details or retry.`
                      : "."
                  }`}
              </div>
            )}

            {/* Plugin List */}
            <div className="flex-1 overflow-y-auto p-2">
                {pluginsLoading ? (
                  <div className="text-center p-10 text-neutral-400">
                    <PluginActivity message="Loading plugin list…" />
                </div>
              ) : filteredPlugins.length === 0 ? (
                <div className="text-center p-10 text-neutral-400">
                  {plugins.length > 0
                    ? "No plug-ins match the current search or category filter."
                    : "No plug-ins are cataloged. Click Deep Scan to inspect the configured folders."}
                </div>
              ) : (
                filteredPlugins.map((plugin) => {
                  const pluginReference = getPluginReference(plugin);
                  const isScript = plugin.pluginType === "jsfx";
                  const isBuiltInPlugin = plugin.pluginType === "builtin";
                  const { Icon, color } = isScript
                    ? { Icon: Code, color: "#84cc16" }
                    : isBuiltInPlugin
                      ? { Icon: Star, color: "#3b82f6" }
                      : getCategoryIcon(plugin.category);
                  return (
                    <div
                      key={pluginReference}
                      className={`flex items-center gap-2 p-2 bg-neutral-800 border rounded mb-2 hover:border-blue-500 transition-colors ${
                        isScript
                          ? "border-lime-700/40"
                          : isBuiltInPlugin
                            ? "border-blue-700/40"
                            : "border-neutral-700"
                      }`}
                    >
                      {plugin.snapshot ? (
                        <img
                          src={plugin.snapshot}
                          alt={plugin.name}
                          className="w-8 h-8 rounded object-cover shrink-0"
                        />
                      ) : (
                        <div
                          className="w-8 h-8 rounded flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: color + "20",
                            border: `1px solid ${color}40`,
                          }}
                        >
                          <Icon size={16} />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-white text-sm truncate">
                          {plugin.name}
                          {isScript && (
                            <span className="ml-1.5 text-[9px] font-normal text-lime-400 bg-lime-900/30 px-1 py-0.5 rounded">
                              JSFX
                            </span>
                          )}
                          {isBuiltInPlugin && (
                            <span className="ml-1.5 text-[9px] font-normal text-blue-400 bg-blue-900/30 px-1 py-0.5 rounded">
                              Built-in
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-neutral-400">
                          {plugin.manufacturer}
                        </div>
                        <div className="text-[9px] text-neutral-500">
                          {isScript
                            ? "JSFX Script"
                            : isBuiltInPlugin
                              ? "OpenStudio Built-in"
                              : plugin.category}
                        </div>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => handleAddPlugin(plugin)}
                        disabled={addingPlugin !== null}
                      >
                        {addingPlugin === pluginReference
                          ? "Adding..."
                          : "Add"}
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

import { createStateKeySelector } from "./utils/stateKeySelector";
import { ArrangementAnnouncement } from "./components/ArrangementAnnouncement";
import { aiModelReadiness } from "./utils/aiReadiness";
import { FirstSessionReminder } from "./components/FirstSessionGuide";
import { requestWorkspaceFocus } from "./utils/workspaceNavigation";
import { PanelResizeHandle } from "./components/PanelResizeHandle";
import { AccessibilitySettings } from "./components/AccessibilitySettings";
import { ClipLauncherSync } from "./components/ClipLauncherSync";
import { ChordTrackLane } from "./components/ChordTrackLane";
import { startPitchEditorSessionController, usePitchWindowState, detachPitchEditor, dockPitchEditor, recoverPitchCheckpoint } from "./utils/pitchEditorSession";
import { usePanelLayout } from "./utils/usePanelLayout";
import { AudioConversionStatus } from "./components/AudioConversionStatus";
import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/shallow";
import { ExternalLink, X } from "lucide-react";
import { nativeBridge, type NativeGlobalShortcutEvent } from "./services/NativeBridge";
import { useAudioMonitoring } from "./store/audioMonitoring";
import { refreshAllMIDIInputs } from "./utils/midiInput";
import { bootstrapTONE3000Session } from "./services/tone3000Session";
import { startPluginAutomationCapture } from "./services/pluginAutomationCapture";
import { startAutomationPreviewLifecycle } from "./services/automationPreviewLifecycle";
import { startBuiltInHostBypassHistory } from "./utils/builtInHostBypassHistory";
import {
  getGlobalShortcutConflicts,
  getRegisteredAction,
  registerScopedActionExecutor,
} from "./store/actionRegistry";
import {
  useDAWStore,
  getEffectiveTrackHeight,
  BOTTOM_INTERACTION_BUFFER,
  DEFAULT_HORIZONTAL_SCROLLBAR_HEIGHT,
  getMasterTrackHeaderHeight,
} from "./store/useDAWStore";
import { dispatchGlobalShortcut } from "./utils/globalShortcutDispatcher";
import { toGlobalShortcutPayload } from "./utils/domShortcutEvent";
import { activateShortcutContext } from "./utils/shortcutContext";
import { trackDragSourceIds } from "./utils/trackCopyPlanning";
import {
  installModalContextMenuLeakGuard,
  shouldSuppressWorkspaceContextMenu,
} from "./utils/modalEventGuards";
import {
  flushPendingMixerRemoteEdit,
  publishCurrentMixerUISnapshot,
  startMixerUISync,
} from "./utils/mixerWindowSync";
import {
  flushPendingMidiRemoteEdits,
  publishMidiEditorSessionSnapshot,
  startMidiEditorUISync,
} from "./utils/midiEditorWindowSync";
import {
  applyDetachedMidiQuantizeRequest,
  applyDetachedLoopRegionRequest,
  executeDetachedMainActionRequest,
  isLiveDetachedMidiSessionId,
} from "./utils/detachedMainActionRouting";
import { maybeRunPitchRegressionDriver } from "./utils/pitchRegressionDriver";
import { shouldAutoStopPlayback, createPlaybackContentBoundsReader } from "./utils/transportAutoStop";
import { isDialogueRehearsalActive } from "./store/dialogueRehearsalStore";
import { getShortcutPlatform } from "./utils/platform";
import { getMouseBehaviorProfile, toMouseBehaviorPlatform } from "./utils/mouseBehaviorProfiles";
import { resolveWheelGesture } from "./utils/wheelGestureResolver";
import { installBrowserZoomWheelGuard } from "./utils/browserWheelGuard";
import { Button } from "./components/ui";
import { Timeline } from "./components/Timeline";
import { TimelineRuler } from "./components/TimelineRuler";
import { MixerPanel } from "./components/MixerPanel";
import { MainToolbar } from "./components/MainToolbar";
import { DesktopFinish } from "./components/DesktopFinish";
import { DesktopImportTempo } from "./components/DesktopImportTempo";
import { TransportBar as BottomTransportBar } from "./components/TransportBar";
import { watchCloud } from "./services/desktopCloud";
import { MenuBar } from "./components/MenuBar";
import { MasterTrackHeader } from "./components/MasterTrackHeader";
import { ProjectTabBar } from "./components/ProjectTabBar";
import { CustomToolbarStrip, ToolbarEditor } from "./components/ToolbarEditor";
import { PluginBrowser } from "./components/PluginBrowser";
import { SortableTrackHeader } from "./components/SortableTrackHeader";
import { AddMultipleTracksModal } from "./components/AddMultipleTracksModal";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { EssentialControlsCard } from "./components/EssentialControlsCard";
import { InputProfileOnboardingCard } from "./components/InputProfileOnboardingCard";
import { UnsavedChangesDialog } from "./components/UnsavedChangesDialog";
import { ProjectRecoveryDialog } from "./components/ProjectRecoveryDialog";
import { RecordingFailureBanner } from "./components/RecordingFailureBanner";
import { StreamingCapacityBanner } from "./components/StreamingCapacityBanner";
import { AppUpdatePanel } from "./components/AppUpdatePanel";
import {
  createMultipleTracks,
  createTrackOfType,
  type InsertableTrackType,
} from "./utils/trackCreation";

const SettingsModal = React.lazy(() => import("./components/SettingsModal").then(m => ({ default: m.SettingsModal })));
const ProjectSettingsModal = React.lazy(() => import("./components/ProjectSettingsModal").then(m => ({ default: m.ProjectSettingsModal })));
const RenderModal = React.lazy(() => import("./components/RenderModal").then(m => ({ default: m.RenderModal })));
const VirtualPianoKeyboard = React.lazy(() => import("./components/VirtualPianoKeyboard").then(m => ({ default: m.VirtualPianoKeyboard })));
const PianoRoll = React.lazy(() => import("./components/PianoRoll").then(m => ({ default: m.PianoRoll })));
const UndoHistoryPanel = React.lazy(() => import("./components/UndoHistoryPanel").then(m => ({ default: m.UndoHistoryPanel })));
const CustomActionsEditor = React.lazy(() => import("./components/CustomActionsEditor").then(m => ({ default: m.CustomActionsEditor })));
const CommandPalette = React.lazy(() => import("./components/CommandPalette").then(m => ({ default: m.CommandPalette })));
const RegionMarkerManager = React.lazy(() => import("./components/RegionMarkerManager").then(m => ({ default: m.RegionMarkerManager })));
const ClipPropertiesPanel = React.lazy(() => import("./components/ClipPropertiesPanel").then(m => ({ default: m.ClipPropertiesPanel })));
const GrooveExchange = React.lazy(() => import("./components/GrooveExchange").then(m => ({ default: m.GrooveExchange })));
const TakeCompEditor = React.lazy(() => import("./components/TakeCompEditor").then(m => ({ default: m.TakeCompEditor })));
const CompositionEditor = React.lazy(() => import("./components/CompositionEditor").then(m => ({ default: m.CompositionEditor })));
const DrumPatternEditor = React.lazy(() => import("./components/DrumPatternEditor").then(m => ({ default: m.DrumPatternEditor })));
const AudioWarpEditor = React.lazy(() => import("./components/AudioWarpEditor").then(m => ({ default: m.AudioWarpEditor })));
const BigClock = React.lazy(() => import("./components/BigClock").then(m => ({ default: m.BigClock })));
const KeyboardShortcutsModal = React.lazy(() => import("./components/KeyboardShortcutsModal").then(m => ({ default: m.KeyboardShortcutsModal })));
const PreferencesModal = React.lazy(() => import("./components/PreferencesModal").then(m => ({ default: m.PreferencesModal })));
const RenderQueuePanel = React.lazy(() => import("./components/RenderQueuePanel").then(m => ({ default: m.RenderQueuePanel })));
const DynamicSplitModal = React.lazy(() => import("./components/DynamicSplitModal").then(m => ({ default: m.DynamicSplitModal })));
const RegionRenderMatrix = React.lazy(() => import("./components/RegionRenderMatrix").then(m => ({ default: m.RegionRenderMatrix })));
const RoutingMatrix = React.lazy(() => import("./components/RoutingMatrix").then(m => ({ default: m.RoutingMatrix })));
const MediaExplorer = React.lazy(() => import("./components/MediaExplorer").then(m => ({ default: m.MediaExplorer })));
const WorkspaceNavigator = React.lazy(() => import("./components/WorkspaceNavigator").then(m => ({default:m.WorkspaceNavigator})));
const StarterLibrary = React.lazy(() => import("./components/StarterLibrary").then(m => ({default:m.StarterLibrary})));
const AIHistory = React.lazy(() => import("./components/AIHistory").then(m => ({default:m.AIHistory})));
const LocalAssistant = React.lazy(() => import("./components/LocalAssistant").then(m => ({default:m.LocalAssistant})));
const ProjectManager = React.lazy(() => import("./components/ProjectManager").then(m => ({ default: m.ProjectManager })));
const CleanProjectModal = React.lazy(() => import("./components/CleanProjectModal").then(m => ({ default: m.CleanProjectModal })));
const BatchConverterModal = React.lazy(() => import("./components/BatchConverterModal").then(m => ({ default: m.BatchConverterModal })));
const CrossfadeEditor = React.lazy(() => import("./components/CrossfadeEditor").then(m => ({ default: m.CrossfadeEditor })));
const ThemeEditor = React.lazy(() => import("./components/ThemeEditor").then(m => ({ default: m.ThemeEditor })));
const VideoWindow = React.lazy(() => import("./components/VideoWindow").then(m => ({ default: m.VideoWindow })));
const ScriptEditor = React.lazy(() => import("./components/ScriptEditor").then(m => ({ default: m.ScriptEditor })));
const PitchEditorLowerZone = React.lazy(() => import("./components/PitchEditorLowerZone").then(m => ({ default: m.PitchEditorLowerZone })));
const DDPExportModal = React.lazy(() => import("./components/DDPExportModal").then(m => ({ default: m.DDPExportModal })));
const ProductionToolsModal = React.lazy(() => import("./components/ProductionToolsModal").then(m => ({ default: m.ProductionToolsModal })));
const ProjectCompareModal = React.lazy(() => import("./components/ProjectCompareModal").then(m => ({ default: m.ProjectCompareModal })));
const EnvelopeManagerModal = React.lazy(() => import("./components/EnvelopeManagerModal").then(m => ({ default: m.EnvelopeManagerModal })));
const ChannelStripEQModal = React.lazy(() => import("./components/ChannelStripEQModal").then(m => ({ default: m.ChannelStripEQModal })));
const TrackRoutingModal = React.lazy(() => import("./components/TrackRoutingModal").then(m => ({ default: m.TrackRoutingModal })));
const ClipLauncherView = React.lazy(() => import("./components/ClipLauncherView").then(m => ({ default: m.ClipLauncherView })));
const MissingMediaResolver = React.lazy(() => import("./components/MissingMediaResolver").then(m => ({ default: m.MissingMediaResolver })));
const TimecodeSettingsPanel = React.lazy(() => import("./components/TimecodeSettingsPanel").then(m => ({ default: m.TimecodeSettingsPanel })));
const HelpOverlay = React.lazy(() => import("./components/HelpOverlay").then(m => ({ default: m.HelpOverlay })));
const GettingStartedGuide = React.lazy(() => import("./components/GettingStartedGuide").then(m => ({ default: m.GettingStartedGuide })));
const SessionInterchangeModal = React.lazy(() => import("./components/SessionInterchangeModal").then(module => ({ default: module.SessionInterchangeModal })));
const StemSeparationModal = React.lazy(() => import("./components/StemSeparationModal"));
const AIClipGenerationModal = React.lazy(() => import("./components/AIClipGenerationModal"));
const TempoDetectionModal = React.lazy(() => import("./components/TempoDetectionModal").then(m => ({ default: m.TempoDetectionModal })));
const AiToolsSetupModal = React.lazy(() => import("./components/AiToolsSetupModal"));
import {
  DndContext,
  DragOverlay,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";

const selectAppLayoutState = createStateKeySelector<ReturnType<typeof useDAWStore.getState>>()([
  "tracks", "addTrack", "showMixer", "showMasterTrackInTCP",
  "toggleMasterTrackInTCP", "toggleMixer", "showSettings", "showProjectSettings",
  "showRenderModal", "showVirtualKeyboard", "openSettings", "closeSettings",
  "closeProjectSettings", "closeRenderModal", "batchUpdateMeterLevels", "reorderTrack",
  "setCurrentTime", "showPianoRoll", "pianoRollTrackId", "pianoRollClipId",
  "midiEditorSessions", "dockedMidiEditorSessionId", "selectedClipIds", "closePianoRoll",
  "lowerZoneHeight", "takeCompTarget", "compositionEditor", "audioWarpTarget", "showGrooveExchange",
  "showStepSequencer", "showDrumEditor", "setLowerZoneHeight", "mixerHeight",
  "setMixerHeight", "tempoDetectionTarget", "showUndoHistory", "showCommandPalette",
  "showRegionMarkerManager", "showClipProperties", "showBigClock", "showKeyboardShortcuts",
  "showPreferences", "showRenderQueue", "showDynamicSplit", "showRegionRenderMatrix",
  "showRoutingMatrix", "showMediaExplorer", "showCleanProject", "showMediaPool",
  "showWorkspaceNavigator", "showStarterLibrary", "showAIHistory", "showLocalAssistant",
  "productionPanel", "showBatchConverter", "showCrossfadeEditor", "showThemeEditor",
  "showScriptEditor", "showPitchEditor", "pitchEditorTrackId", "pitchEditorClipId",
  "showToolbarEditor", "showCustomActions", "showDDPExport", "showProjectCompare",
  "showPluginBrowser", "pluginBrowserTrackId", "showEnvelopeManager", "envelopeManagerTrackId",
  "showChannelStripEQ", "closeChannelStripEQ", "showTrackRouting", "closeTrackRouting",
  "tcpWidth", "setTcpWidth", "detachedPanels", "showClipLauncher",
  "showTimecodeSettings", "showContextualHelp", "showGettingStarted", "showMissingMedia",
  "missingMediaFiles", "resolveMissingNAMAsset", "masterAutomationLanes", "showMasterAutomation",
  "showStemSeparation", "showInterchange", "showAIClipGeneration", "showAiToolsSetup",
  "hydrateRecentProjects",
]);

function App() {
  useEffect(watchCloud, []);
  const startupReadyReportedRef = useRef(false);
  const autoSaveInFlightRef = useRef(false);
  const [isStartupLoading, setIsStartupLoading] = useState(true);
  const [startupLoadingMessage, setStartupLoadingMessage] = useState("Preparing OpenStudio...");

  const reportStartupReady = useCallback((detail: string) => {
    if (startupReadyReportedRef.current) {
      return;
    }

    startupReadyReportedRef.current = true;
    window.dispatchEvent(new CustomEvent("openstudio:app-ready", { detail }));
  }, []);

  // Use useShallow to prevent re-renders when unrelated state changes (like currentTime)
  const {
    tracks,
    addTrack,
    showMixer,
    showMasterTrackInTCP,
    toggleMasterTrackInTCP,
    toggleMixer,
    showSettings,
    showProjectSettings,
    showRenderModal,
    showVirtualKeyboard,
    openSettings,
    closeSettings,
    closeProjectSettings,
    closeRenderModal,
    batchUpdateMeterLevels,
    reorderTrack,
    setCurrentTime,
    showPianoRoll,
    pianoRollTrackId,
    pianoRollClipId,
    midiEditorSessions,
    dockedMidiEditorSessionId,
    selectedClipIds,
    closePianoRoll,
    lowerZoneHeight,
    takeCompTarget, showGrooveExchange,
    audioWarpTarget,
    setLowerZoneHeight,
    mixerHeight,
    setMixerHeight,
    tempoDetectionTarget,
    showUndoHistory,
    showCommandPalette,
    showRegionMarkerManager,
    showClipProperties,
    showBigClock,
    showKeyboardShortcuts,
    showPreferences,
    showRenderQueue,
    showDynamicSplit,
    showRegionRenderMatrix,
    showRoutingMatrix,
    showMediaExplorer, showStepSequencer, showDrumEditor, compositionEditor,
    showCleanProject, showMediaPool, showWorkspaceNavigator, showStarterLibrary, showAIHistory, showLocalAssistant, productionPanel,
    showBatchConverter,
    showCrossfadeEditor,
    showThemeEditor,
    showScriptEditor,
    showPitchEditor,
    pitchEditorTrackId,
    pitchEditorClipId,
    showToolbarEditor,
    showCustomActions,
    showDDPExport,
    showProjectCompare,
    showPluginBrowser,
    pluginBrowserTrackId,
    showEnvelopeManager,
    envelopeManagerTrackId,
    showChannelStripEQ,
    closeChannelStripEQ,
    showTrackRouting,
    closeTrackRouting,
    tcpWidth,
    setTcpWidth,
    detachedPanels,
    showClipLauncher,
    showTimecodeSettings,
    showContextualHelp,
    showGettingStarted,
    showMissingMedia,
    missingMediaFiles,
    resolveMissingNAMAsset,
    masterAutomationLanes,
    showMasterAutomation,
    showStemSeparation, showInterchange,
    showAIClipGeneration,
    showAiToolsSetup,
    hydrateRecentProjects,
  } = useDAWStore(
    useShallow(selectAppLayoutState)
  );


  // Compute visible tracks — hides children of collapsed folder tracks
  const visibleTracks = useMemo(() => {
    const collapsedFolderIds = new Set<string>();
    for (const t of tracks) {
      if (t.isFolder && t.folderCollapsed) collapsedFolderIds.add(t.id);
    }
    if (collapsedFolderIds.size === 0) return tracks;
    return tracks.filter((t) => {
      let current = t;
      while (current.parentFolderId) {
        if (collapsedFolderIds.has(current.parentFolderId)) return false;
        const parent = tracks.find((p) => p.id === current.parentFolderId);
        if (!parent) break;
        current = parent;
      }
      return true;
    });
  }, [tracks]);

  // Ref for workspace wheel handling and lower-zone sizing
  const workspaceRef = useRef<HTMLDivElement>(null);

  const dockedMidiEditorSession = useMemo(
    () => midiEditorSessions.find((session) => session.sessionId === dockedMidiEditorSessionId) ?? null,
    [dockedMidiEditorSessionId, midiEditorSessions],
  );
  const dockedPianoRollTrackId = dockedMidiEditorSession?.trackId ?? pianoRollTrackId;
  const dockedPianoRollClipId = dockedMidiEditorSession?.clipId ?? pianoRollClipId;
  const dockedPianoRollTrack = useMemo(
    () => tracks.find((track) => track.id === dockedPianoRollTrackId) ?? null,
    [dockedPianoRollTrackId, tracks],
  );
  const dockedPianoRollClip = useMemo(
    () => dockedPianoRollTrack?.midiClips.find((clip) => clip.id === dockedPianoRollClipId) ?? null,
    [dockedPianoRollClipId, dockedPianoRollTrack],
  );
  const dockedMidiEditorTitle = useMemo(() => {
    if (!dockedPianoRollTrack || !dockedPianoRollClip) return "MIDI Editor";
    return `${dockedPianoRollTrack.name || "Track"} - ${dockedPianoRollClip.name || "MIDI Clip"}`;
  }, [dockedPianoRollClip, dockedPianoRollTrack]);

  const pianoRollAdditionalClipIds = useMemo(() => {
    if (!dockedPianoRollTrackId || !dockedPianoRollClipId || selectedClipIds.length <= 1) return [];
    const pianoTrack = tracks.find((track) => track.id === dockedPianoRollTrackId);
    if (!pianoTrack) return [];
    const midiClipIds = new Set(pianoTrack.midiClips.map((clip) => clip.id));
    return selectedClipIds.filter((id) => id !== dockedPianoRollClipId && midiClipIds.has(id));
  }, [dockedPianoRollClipId, dockedPianoRollTrackId, selectedClipIds, tracks]);

  const isMixerDetached = detachedPanels.includes("mixer");
  const pitchWindowState = usePitchWindowState();
  const pitchVisible = Boolean(showPitchEditor && pitchEditorTrackId && pitchEditorClipId);
  const midiVisible = Boolean(showPianoRoll && dockedMidiEditorSession && dockedPianoRollTrackId && dockedPianoRollClipId);
  const { rootRef: layoutRootRef, heights: panelHeights, available: panelAvailable } = usePanelLayout({
    ...(pitchVisible ? { pitch: lowerZoneHeight } : {}),
    ...(midiVisible ? { midi: lowerZoneHeight } : {}),
    ...(showMixer && !isMixerDetached ? { mixer: mixerHeight } : {}),
    ...(showClipLauncher ? { launcher: 440 } : {}),
  });
  const panelHeightStyle = (height: number): React.CSSProperties => ({ "--pane-height": `${height}px` } as React.CSSProperties);

  // OS file drag-drop visual indicator
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);
  const hideMixerOnCloseRef = useRef(false);
  const openedMidiEditorWindowsRef = useRef<Set<string>>(new Set());
  const prewarmedMidiEditorSessionRef = useRef<string | null>(null);

  // Project loading state (separate selector to avoid unnecessary re-renders)
  const showMasterFinish=useDAWStore(s=>s.showMasterFinish);
  const { isProjectLoading, projectLoadingMessage, historyBusy, queueRenderId } = useDAWStore(useShallow(state => ({
    isProjectLoading: state.isProjectLoading, projectLoadingMessage: state.projectLoadingMessage, historyBusy: state.historyBusy,
    queueRenderId:state.renderQueueBusy?state.renderQueue.find(job=>job.status==="rendering")?.id:undefined,
  })));

  useEffect(() => {
    void maybeRunPitchRegressionDriver();
  }, []);

  // Toast notification state
  const toastVisible = useDAWStore((state) => state.toastVisible);
  const toastMessage = useDAWStore((state) => state.toastMessage);
  const toastType = useDAWStore((state) => state.toastType);

  // Subscribe only to isPlaying to avoid re-rendering App on every time update
  const isPlaying = useDAWStore((state) => state.transport.isPlaying);
  const aiToolsStatus = useDAWStore((state) => state.aiToolsStatus);
  const aiToolsStatusLastUpdatedAt = useDAWStore((state) => state.aiToolsStatusLastUpdatedAt);
  const refreshAiToolsStatus = useDAWStore((state) => state.refreshAiToolsStatus);
  const applyAiToolsStatusUpdate = useDAWStore((state) => state.applyAiToolsStatusUpdate);
  const cancelAiToolsInstall = useDAWStore((state) => state.cancelAiToolsInstall);
  const openAiToolsSetup = useDAWStore((state) => state.openAiToolsSetup);
  const showToast = useDAWStore((state) => state.showToast);
  const previousAiToolsStateRef = useRef(aiToolsStatus.state);
  const previousAiToolsInstallInProgressRef = useRef(aiToolsStatus.installInProgress);
  const hasNativeMusicProfile =
    (aiToolsStatus.musicGenerationAvailableProfiles ?? []).length === 0
    || (aiToolsStatus.musicGenerationAvailableProfiles ?? []).includes("ace-diffusers");
  const previousAiToolsFullReadyRef = useRef(Boolean(
    aiToolsStatus.musicGenerationReady
    && aiToolsStatus.musicGenerationLayoutValid
    && hasNativeMusicProfile,
  ));
  const [aiToolsInstallStatusStale, setAiToolsInstallStatusStale] = useState(false);
  const [showAiToolsBackgroundInstallPopup, setShowAiToolsBackgroundInstallPopup] = useState(false);
  const previousAiToolsInstallForPopupRef = useRef(aiToolsStatus.installInProgress);
  const aiToolsHasByteProgress = (aiToolsStatus.bytesTotal ?? 0) > 0 && (aiToolsStatus.bytesDownloaded ?? 0) >= 0;
  const aiToolsVisualProgressRatio = aiToolsHasByteProgress
    ? Math.max(0, Math.min((aiToolsStatus.bytesDownloaded ?? 0) / Math.max(aiToolsStatus.bytesTotal ?? 1, 1), 1))
    : Math.max(0, Math.min(aiToolsStatus.progress ?? 0, 1));
  const aiToolsVisualProgressPercent = Math.round(aiToolsVisualProgressRatio * 100);

  useEffect(() => { void useAudioMonitoring.getState().load(); }, []);
  useEffect(() => nativeBridge.onMIDIDevicesChanged(({ inputs }) => {
    void refreshAllMIDIInputs(inputs).catch(error => console.warn("MIDI input refresh failed", error));
  }), []);
  useEffect(() => startMixerUISync(), []);
  useEffect(() => startPluginAutomationCapture(), []);
  useEffect(() => startAutomationPreviewLifecycle(), []);
  useEffect(() => startBuiltInHostBypassHistory(), []);
  useEffect(() => startMidiEditorUISync(), []);
  useEffect(() => startPitchEditorSessionController(), []);

  useEffect(() => {
    let cancelled = false;
    let finishTimer: number | undefined;
    let readyDetail = "main-app-startup-ready";
    const startupGateStartedAt = performance.now();

    const setStartupStep = (message: string) => {
      if (!cancelled) {
        setStartupLoadingMessage(message);
      }
    };

    const finishStartupGate = () => {
      if (cancelled) {
        return;
      }

      setStartupLoadingMessage("Opening workspace...");
      const remainingMs = Math.max(0, 650 - (performance.now() - startupGateStartedAt));
      finishTimer = window.setTimeout(() => {
        if (cancelled) {
          return;
        }

        setIsStartupLoading(false);
        reportStartupReady(readyDetail);
      }, remainingMs);
    };

    const openLaunchProjectIfPresent = async () => {
      const pendingProjectPath = await nativeBridge.consumePendingLaunchProjectPath();
      if (!pendingProjectPath || cancelled) {
        return;
      }

      const lowerPath = pendingProjectPath.toLowerCase();
      if (!lowerPath.endsWith(".osproj")) {
        return;
      }

      const launchProjectName = pendingProjectPath.split(/[\\/]/).pop() || "project";
      setStartupStep(`Opening ${launchProjectName}...`);
      const success = await useDAWStore.getState().requestOpenProject(pendingProjectPath);
      if (!success) {
        readyDetail = "main-app-launch-project-failed";
        console.error("[App] Failed to open launch project:", pendingProjectPath);
      }
    };

    void (async () => {
      try {
        setStartupStep("Loading recent projects...");
        await hydrateRecentProjects();
      } catch (error) {
        readyDetail = "main-app-startup-recovered";
        console.error("[startup] Failed to hydrate recent projects:", error);
      }

      // Network-backed session refresh and optional AI runtime inspection must
      // never hold the workspace behind the startup overlay. Both services
      // publish their own busy/status state when their background checks finish.
      void bootstrapTONE3000Session().catch((error) => {
        console.warn("[startup] TONE3000 silent auth bootstrap failed:", error);
      });
      void refreshAiToolsStatus(true).catch((error) => {
        console.warn("[startup] AI tools status check failed:", error);
      });

      try {
        setStartupStep("Checking startup project...");
        await openLaunchProjectIfPresent();
      } catch (error) {
        readyDetail = "main-app-startup-recovered";
        console.error("[App] Failed to consume launch project path:", error);
      }

      finishStartupGate();
    })();

    return () => {
      cancelled = true;
      if (finishTimer !== undefined) {
        window.clearTimeout(finishTimer);
      }
    };
  }, [hydrateRecentProjects, refreshAiToolsStatus, reportStartupReady]);

  useEffect(() => {
    const unsubscribe = nativeBridge.onAiToolsStatusUpdate((status) => {
      applyAiToolsStatusUpdate(status);
    });

    return () => unsubscribe();
  }, [applyAiToolsStatusUpdate]);

  const checkingAudioRuntime = Object.values(aiToolsStatus.musicModels ?? {}).some(model => model?.runtimeState === "checking");
  useEffect(() => {
    const shouldPollAiToolsStatus = checkingAudioRuntime || aiToolsStatus.state === "checking" || aiToolsStatus.installInProgress;

    if (!shouldPollAiToolsStatus) {
      return;
    }

    const timer = window.setInterval(() => {
      void refreshAiToolsStatus();
    }, aiToolsStatus.installInProgress ? 2000 : 1500);

    return () => window.clearInterval(timer);
  }, [checkingAudioRuntime, aiToolsStatus.installInProgress, aiToolsStatus.state, refreshAiToolsStatus]);

  useEffect(() => {
    if (!aiToolsStatus.installInProgress) {
      setAiToolsInstallStatusStale(false);
      return;
    }

    const timer = window.setInterval(() => {
      const staleMs = Date.now() - aiToolsStatusLastUpdatedAt;
      const isStale = staleMs >= 8000;
      setAiToolsInstallStatusStale(isStale);
      if (isStale) {
        void refreshAiToolsStatus();
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [aiToolsStatus.installInProgress, aiToolsStatusLastUpdatedAt, refreshAiToolsStatus]);

  useEffect(() => {
    const wasInstalling = previousAiToolsInstallForPopupRef.current;

    if (!aiToolsStatus.installInProgress) {
      setShowAiToolsBackgroundInstallPopup(false);
    } else if (!wasInstalling && showAiToolsSetup) {
      setShowAiToolsBackgroundInstallPopup(true);
    }

    previousAiToolsInstallForPopupRef.current = aiToolsStatus.installInProgress;
  }, [aiToolsStatus.installInProgress, showAiToolsSetup]);

  useEffect(() => {
    const previousState = previousAiToolsStateRef.current;
    const previousInstallInProgress = previousAiToolsInstallInProgressRef.current;
    const previousFullReady = previousAiToolsFullReadyRef.current;
    const currentState = aiToolsStatus.state;
    const stemRequest = aiToolsStatus.requestedFeature === "stemSeparation" && !aiToolsStatus.requestedModelId;
    const selectedModelReady = stemRequest
      ? Boolean(aiToolsStatus.features?.stemSeparation?.ready ?? aiToolsStatus.available)
      : aiToolsStatus.requestedModelId
      ? aiModelReadiness(aiToolsStatus, aiToolsStatus.requestedModelId, aiToolsStatus.requestedModelVariant ?? "original").installed : undefined;
    const currentFullReady = selectedModelReady !== undefined ? currentState === "ready" && selectedModelReady : Boolean(
      currentState === "ready"
      && aiToolsStatus.musicGenerationReady
      && aiToolsStatus.musicGenerationLayoutValid
      && hasNativeMusicProfile,
    );
    const currentPartialReady = selectedModelReady !== undefined ? currentState === "ready" && !selectedModelReady : Boolean(
      currentState === "ready"
      && (
        !aiToolsStatus.musicGenerationReady
        || !aiToolsStatus.musicGenerationLayoutValid
        || !hasNativeMusicProfile
      ),
    );
    const installAttemptStates = new Set([
      "fetching_runtime_manifest",
      "downloading_runtime",
      "verifying_runtime_archive",
      "extracting_runtime",
      "installing",
      "creating_venv",
      "verifying_runtime",
      "probing_runtime",
      "downloading_model",
    ]);
    const wasInstallAttempt = previousInstallInProgress || installAttemptStates.has(previousState);
    const readyStateChanged = previousState !== currentState;
    const fullReadyChanged = previousFullReady !== currentFullReady;
    const reopenRequestedSetup = () => {
      if (!useDAWStore.getState().showAiToolsSetup) openAiToolsSetup(aiToolsStatus.requestedFeature,
        aiToolsStatus.requestedModelId, aiToolsStatus.requestedModelVariant ?? "original");
    };

    if (wasInstallAttempt && (readyStateChanged || fullReadyChanged)) {
      if (currentFullReady && (readyStateChanged || !previousFullReady)) {
        showToast(stemRequest ? "Stem Separation is ready" : "AI tools are ready", "success");
      } else if (currentPartialReady && readyStateChanged) {
        showToast(
          (stemRequest ? "Stem Separation needs attention. Recheck the model in AI Tools Setup."
            : aiToolsStatus.requestedModelId ? "The selected model setup still needs attention. Recheck its runtime and model files."
            : !hasNativeMusicProfile
            ? "Stem separation is ready, but the ACE-Step Diffusers backend is still missing required music-generation assets."
            : "")
            ||
          aiToolsStatus.musicGenerationPerformanceStatusMessage
            || "Stem separation is ready, but music generation is not fully ready yet.",
          "info",
        );
        reopenRequestedSetup();
      } else if (currentState === "error" && aiToolsStatus.error) {
        showToast(aiToolsStatus.error, "error");
        reopenRequestedSetup();
      } else if (currentState === "cancelled") {
        showToast("AI tools installation cancelled", "info");
        reopenRequestedSetup();
      } else if (currentState === "pythonMissing" && wasInstallAttempt) {
        reopenRequestedSetup();
      }
    }

    previousAiToolsStateRef.current = currentState;
    previousAiToolsInstallInProgressRef.current = aiToolsStatus.installInProgress;
    previousAiToolsFullReadyRef.current = currentFullReady;
  }, [
    aiToolsStatus.error,
    aiToolsStatus.available,
    aiToolsStatus.features?.stemSeparation?.ready,
    aiToolsStatus.installInProgress,
    aiToolsStatus.musicGenerationAvailableProfiles,
    aiToolsStatus.musicGenerationLayoutValid,
    aiToolsStatus.musicGenerationPerformanceReady,
    aiToolsStatus.musicGenerationPerformanceStatusMessage,
    aiToolsStatus.musicGenerationReady,
    aiToolsStatus.state,
    aiToolsStatus.requestedModelId,
    aiToolsStatus.requestedModelVariant,
    aiToolsStatus.requestedFeature,
    aiToolsStatus.musicModels,
    hasNativeMusicProfile,
    openAiToolsSetup,
    showToast,
  ]);

  useEffect(() => {
    const unsubscribe = nativeBridge.subscribe("mixerWindowClosed", (data) => {
      const bounds = data?.bounds;
      const shouldHideMixer = hideMixerOnCloseRef.current;
      hideMixerOnCloseRef.current = false;

      useDAWStore.setState((state) => ({
        showMixer: shouldHideMixer ? false : true,
        detachedPanels: state.detachedPanels.filter((id) => id !== "mixer"),
        panelPositions: {
          ...state.panelPositions,
          mixer: bounds
            ? {
                ...state.panelPositions.mixer,
                x: typeof bounds.x === "number" ? bounds.x : state.panelPositions.mixer.x,
                y: typeof bounds.y === "number" ? bounds.y : state.panelPositions.mixer.y,
                width:
                  typeof bounds.width === "number"
                    ? bounds.width
                    : state.panelPositions.mixer.width,
                height:
                  typeof bounds.height === "number"
                    ? bounds.height
                    : state.panelPositions.mixer.height,
                visible: !shouldHideMixer,
              }
            : state.panelPositions.mixer,
        },
      }));
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    const unsubscribe = nativeBridge.subscribe("midiEditorWindowClosed", (payload) => {
      const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId : "";
      const reason = typeof payload?.reason === "string" ? payload.reason : "close";
      if (sessionId) {
        openedMidiEditorWindowsRef.current.delete(sessionId);
        if (prewarmedMidiEditorSessionRef.current === sessionId && reason !== "dock") {
          prewarmedMidiEditorSessionRef.current = null;
        }
      }

      if (reason === "dock" || reason === "warmDispose" || reason === "appQuit") {
        useDAWStore.setState((current) => ({
          detachedPanels: current.midiEditorSessions.some((candidate) => candidate.mode === "windowed")
            ? current.detachedPanels
            : current.detachedPanels.filter((id) => id !== "midiEditor"),
        }));
        return;
      }

      const state = useDAWStore.getState();
      const session = sessionId
        ? state.midiEditorSessions.find((candidate) => candidate.sessionId === sessionId)
        : null;
      if (session && session.mode === "windowed") {
        state.closeMidiEditorSession(sessionId);
        return;
      }

      useDAWStore.setState((current) => ({
        detachedPanels: current.midiEditorSessions.some((candidate) => candidate.mode === "windowed")
          ? current.detachedPanels
          : current.detachedPanels.filter((id) => id !== "midiEditor"),
      }));
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    const previousSessionId = prewarmedMidiEditorSessionRef.current;
    const previousSession = previousSessionId
      ? midiEditorSessions.find((session) => session.sessionId === previousSessionId)
      : null;

    if (previousSessionId && previousSessionId !== dockedMidiEditorSessionId) {
      prewarmedMidiEditorSessionRef.current = null;
      if (!previousSession || previousSession.mode !== "windowed") {
        void nativeBridge.closeMidiEditorWindow(previousSessionId, "warmDispose");
      }
    }

    if (!dockedMidiEditorSessionId || previousSessionId === dockedMidiEditorSessionId) {
      return;
    }

    prewarmedMidiEditorSessionRef.current = dockedMidiEditorSessionId;
    void (async () => {
      await publishMidiEditorSessionSnapshot(dockedMidiEditorSessionId);
      await nativeBridge.prewarmMidiEditorWindow(dockedMidiEditorSessionId, {
        x: 120,
        y: 80,
        width: 1400,
        height: 850,
      });
    })();
  }, [dockedMidiEditorSessionId, midiEditorSessions]);

  useEffect(() => {
    midiEditorSessions
      .filter((session) => session.mode === "windowed")
      .forEach((session) => {
        if (openedMidiEditorWindowsRef.current.has(session.sessionId)) {
          return;
        }
        openedMidiEditorWindowsRef.current.add(session.sessionId);
        void (async () => {
          await publishMidiEditorSessionSnapshot(session.sessionId);
          const opened = await nativeBridge.openMidiEditorWindow(session.sessionId, {
            x: 120,
            y: 80,
            width: 1400,
            height: 850,
          });
          if (!opened) {
            openedMidiEditorWindowsRef.current.delete(session.sessionId);
            useDAWStore.getState().showToast("Unable to open the detached MIDI editor window.", "error");
          }
        })();
      });
  }, [midiEditorSessions]);


  useEffect(() => {
    const unsubscribe = nativeBridge.onAppCloseRequested(() => {
      void useDAWStore.getState().requestQuit();
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    const stopNativeRuntimeSurfaces = () => {
      void nativeBridge.setTransportRecording(false);
      void nativeBridge.setTransportPlaying(false);
      void nativeBridge.closeAllPluginWindows();
    };

    stopNativeRuntimeSurfaces();
    window.addEventListener("pagehide", stopNativeRuntimeSurfaces);
    window.addEventListener("beforeunload", stopNativeRuntimeSurfaces);
    return () => {
      window.removeEventListener("pagehide", stopNativeRuntimeSurfaces);
      window.removeEventListener("beforeunload", stopNativeRuntimeSurfaces);
      stopNativeRuntimeSurfaces();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = nativeBridge.subscribe("appCommand", (payload) => {
      if (!payload || typeof payload !== "object") {
        return;
      }

      const command = typeof payload.command === "string" ? payload.command : "";
      const flushDetachedEdits = () => {
        flushPendingMixerRemoteEdit();
        flushPendingMidiRemoteEdits();
      };
      if (command === "action.execute") {
        executeDetachedMainActionRequest(payload, getRegisteredAction, {
          flushPendingEdits: flushDetachedEdits,
        });
        return;
      }

      if (command === "transport.setLoopRegion") {
        applyDetachedLoopRegionRequest(payload);
        return;
      }

      if (command === "automation.action") {
        // Legacy senders are accepted only when they provide the same explicit
        // selection payload as action.execute. Target-less packets are unsafe.
        executeDetachedMainActionRequest({
          ...payload,
          command: "action.execute",
        }, getRegisteredAction, { flushPendingEdits: flushDetachedEdits });
        return;
      }

      const state = useDAWStore.getState();
      const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";

      if (command === "transport.toggle") {
        if (state.transport.isRecording || state.transport.isPlaying) void state.stop();
        else void state.play();
        return;
      }

      if (command === "transport.stop") {
        void state.stop();
        return;
      }

      if (command === "transport.record") {
        void state.toggleRecord();
        return;
      }

      if (command === "transport.seek") {
        if (sessionId && !isLiveDetachedMidiSessionId(sessionId)) return;
        const time = typeof payload.time === "number" ? payload.time : state.transport.currentTime;
        void state.seekTo(Math.max(0, time));
        return;
      }

      if (command === "transport.seekPreview") {
        if (sessionId && !isLiveDetachedMidiSessionId(sessionId)) return;
        const time = typeof payload.time === "number" ? payload.time : state.transport.currentTime;
        const clampedTime = Math.max(0, time);
        state.setCurrentTime(clampedTime);
        void nativeBridge.setTransportPosition(clampedTime);
        return;
      }

      if (command === "edit.undo") {
        flushDetachedEdits();
        useDAWStore.getState().undo();
        return;
      }

      if (command === "edit.redo") {
        flushDetachedEdits();
        useDAWStore.getState().redo();
        return;
      }

      if (command === "midi.quantize") {
        flushDetachedEdits();
        applyDetachedMidiQuantizeRequest(payload);
      }
    });

    return unsubscribe;
  }, []);

  const handleDetachMixer = useCallback(async () => {
    const state = useDAWStore.getState();
    const mixerBounds = state.panelPositions.mixer;

    await publishCurrentMixerUISnapshot();
    const opened = await nativeBridge.openMixerWindow({
      x: mixerBounds.x,
      y: mixerBounds.y,
      width: mixerBounds.width,
      height: mixerBounds.height,
    });

    if (!opened) {
      state.showToast("Unable to open the detached mixer window.", "error");
      return;
    }

    useDAWStore.setState((current) => ({
      showMixer: true,
      detachedPanels: current.detachedPanels.includes("mixer")
        ? current.detachedPanels
        : [...current.detachedPanels, "mixer"],
      panelPositions: {
        ...current.panelPositions,
        mixer: {
          ...current.panelPositions.mixer,
          visible: true,
        },
      },
    }));
  }, []);

  const handleToggleMixerVisibility = useCallback(async () => {
    if (isMixerDetached) {
      hideMixerOnCloseRef.current = true;
      await nativeBridge.closeMixerWindow();
      return;
    }

    toggleMixer();
  }, [isMixerDetached, toggleMixer]);

  const handleDetachMidiEditor = useCallback(async () => {
    const state = useDAWStore.getState();
    const sessionId = state.dockedMidiEditorSessionId || state.activeMidiEditorSessionId;
    if (!sessionId) {
      state.showToast("Open a MIDI clip before detaching the editor.", "error");
      return;
    }

    state.popOutMidiEditorSession(sessionId);
  }, []);

  // Playback Loop - updates time smoothly at 60fps
  // Memoization in Timeline prevents expensive recalculations
  useEffect(() => {
    if (!isPlaying) return;

    let lastTime = performance.now();
    let lastAutoUpdate = 0; // throttle automation value updates to ~30fps
    let autoStopInFlight = false;
    const readContentBounds = createPlaybackContentBoundsReader();
    let frameId: number;

    const loop = () => {
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      const currentState = useDAWStore.getState();
      if (currentState.transport.isPlaying) {
        let newTime = currentState.transport.currentTime + dt;

        const autoStopDecision = shouldAutoStopPlayback({
          rehearsalActive: isDialogueRehearsalActive(),
          contentBounds: readContentBounds(currentState.tracks, currentState.transport),
          tracks: currentState.tracks,
          transport: currentState.transport,
          metronomeEnabled: currentState.metronomeEnabled,
          metronomePracticeEnabled: currentState.metronomePracticeEnabled,
          launcherActive: currentState.launcherRuntime.launchPending || currentState.launcherRuntime.capturing
            || currentState.launcherRuntime.slots.some(slot => slot.state === "playing" || slot.state === "queued"),
          nextTime: newTime,
        });
        if (autoStopDecision.shouldStop) {
          if (!autoStopInFlight) {
            autoStopInFlight = true;
            if (autoStopDecision.stopTime !== null) {
              currentState.setCurrentTime(autoStopDecision.stopTime);
            }
            void currentState.stop().catch((error) => {
              console.warn("[App] Auto-stop silent playback failed", error);
              autoStopInFlight = false;
            });
          }
          return;
        }

        // Loop: wrap back to loopStart when reaching loopEnd
        const { loopEnabled, loopStart, loopEnd } = currentState.transport;
        if (loopEnabled && loopEnd > loopStart && newTime >= loopEnd) {
          newTime = loopStart + (newTime - loopEnd);
          // Sync backend position on loop wrap
          if (!currentState.recordSession?.nativeAudioCycle) nativeBridge.setTransportPosition(newTime);
        }

        currentState.setCurrentTime(newTime);

        // Update automation display values at ~30fps (every ~33ms)
        if (now - lastAutoUpdate > 33) {
          lastAutoUpdate = now;
          currentState.recordAutomationWriteTick();
          currentState.updateAutomatedValues();
        }

        // Auto-scroll is handled by Timeline.tsx's subscription-based scroll
        // (scheduleScroll + RAF batching). Do NOT also scroll here — dual
        // auto-scroll causes conflicting setScroll calls every frame, which
        // is the primary source of playback jank.
      }

      frameId = requestAnimationFrame(loop);
    };

    frameId = requestAnimationFrame(loop);

    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, setCurrentTime]);

  // Sync frontend playhead from backend transport position (10Hz).
  // The RAF loop above provides smooth 60fps interpolation, but drifts over time.
  // The backend's 10Hz transportUpdate corrects that drift, keeping the visual
  // playhead within ~100ms of the true audio position at all times.
  useEffect(() => {
    const unsub = nativeBridge.onTransportUpdate((data) => {
      const state = useDAWStore.getState();
      if (!state.metronomePracticePending
          && typeof data.metronomePracticeEnabled === "boolean"
          && data.metronomePracticeEnabled !== state.metronomePracticeEnabled) {
        useDAWStore.setState({ metronomePracticeEnabled: data.metronomePracticeEnabled });
      }
      if (!nativeBridge.isTransportUpdateCurrent(data)) return;
      const backendPos = data.position;
      const frontendPos = state.transport.currentTime;
      const drift = Math.abs(backendPos - frontendPos);
      const backendPlaying = !!data.isPlaying;
      const frontendPlaying = state.transport.isPlaying;

      if (backendPlaying !== frontendPlaying) {
        useDAWStore.setState((current) => ({
          transport: {
            ...current.transport,
            isPlaying: backendPlaying || Boolean(current.recordSession),
            isPaused: false,
            isRecording: backendPlaying || Boolean(current.recordSession) ? current.transport.isRecording : false,
            currentTime: backendPos,
          },
        }));
        return;
      }

      if (!frontendPlaying) {
        if (drift > 0.001) {
          state.setCurrentTime(backendPos);
        }
        return;
      }

      // Only correct if drift exceeds 30ms — avoids jitter from minor timing differences
      if (drift > 0.03) {
        state.setCurrentTime(backendPos);
      }
    });

    return unsub;
  }, []);

  // Auto-save with rotating backups (Sprint 20.8). Preferences expose the
  // autoBackup fields, so keep one reactive scheduler driven by that setting.
  // The historical autoSave fields remain in persisted state for compatibility
  // but no longer create a second competing timer.
  const { autoBackupEnabled, autoBackupInterval } = useDAWStore(useShallow((s) => ({
    autoBackupEnabled: s.autoBackupEnabled,
    autoBackupInterval: s.autoBackupInterval,
  })));

  useEffect(() => {
    if (!autoBackupEnabled) return;

    const interval = setInterval(async () => {
      const s = useDAWStore.getState();
      if (s.isModified
          && !s.isProjectLoading
          && !autoSaveInFlightRef.current) {
        autoSaveInFlightRef.current = true;
        try {
          await s.saveProject(false, true);
        } catch {
          // Auto-save failure is non-critical
        } finally {
          autoSaveInFlightRef.current = false;
        }
      }
    }, autoBackupInterval);

    return () => clearInterval(interval);
  }, [autoBackupEnabled, autoBackupInterval]);

  // Event-based metering — single batched store update for all tracks + master
  useEffect(() => {
    nativeBridge.onMeterUpdate((data) => {
      const trackLevels: Record<string, number> = data.trackLevels && typeof data.trackLevels === "object" && !Array.isArray(data.trackLevels)
        ? data.trackLevels
        : {};
      const trackClipping: Record<string, boolean> = data.trackClipping && typeof data.trackClipping === "object" && !Array.isArray(data.trackClipping)
        ? data.trackClipping
        : {};
      const midiInputLevels: Record<string, number> = data.midiInputLevels && typeof data.midiInputLevels === "object" && !Array.isArray(data.midiInputLevels)
        ? data.midiInputLevels
        : {};
      const masterLevel = typeof data.masterLevel === "number" ? data.masterLevel : 0;
      const masterClipping = data.masterClipping === true;
      batchUpdateMeterLevels(trackLevels, masterLevel, trackClipping, masterClipping, midiInputLevels);
    });
  }, [batchUpdateMeterLevels]);

  useEffect(() => {
    const conflicts = getGlobalShortcutConflicts();
    if (conflicts.length > 0) {
      console.warn("[shortcuts] conflicting global shortcuts detected", conflicts);
    }
  }, []);

  useEffect(() => {
    activateShortcutContext({ kind: "timeline" });
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      void dispatchGlobalShortcut(toGlobalShortcutPayload(e));
    };

    window.addEventListener("keydown", handleKeyDown, true);
    const unsubscribeNativeShortcuts = nativeBridge.onNativeGlobalShortcut(
      (event: NativeGlobalShortcutEvent) => {
        void dispatchGlobalShortcut({ ...event, source: "pluginWindow" });
      },
    );

    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      unsubscribeNativeShortcuts();
    };
  }, []);

  useEffect(() => installModalContextMenuLeakGuard(), []);

  // Handle audio files dropped from OS file explorer via HTML5 drag-and-drop.
  // WebView2 intercepts OLE drag-drop before JUCE can see it, so we handle it
  // entirely in JS: read file data → send to C++ to save to disk → import.
  useEffect(() => {
    const MEDIA_EXTENSIONS = new Set([
      // Audio
      ".wav", ".mp3", ".flac", ".ogg", ".aiff", ".aif", ".wma", ".m4a", ".aac",
      // MIDI
      ".mid", ".midi",
      // Video (audio will be extracted via FFmpeg)
      ".mp4", ".mkv", ".avi", ".mov", ".webm", ".wmv", ".flv", ".m4v", ".mpeg", ".mpg",
    ]);
    const MIDI_EXTENSIONS = new Set([".mid", ".midi"]);
    const MAX_DROP_SIZE = 500 * 1024 * 1024; // 500MB limit for base64 transfer

    const handleDragOver = (e: DragEvent) => {
      // Must preventDefault on dragover to allow the drop event to fire
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    };

    // Use dragenter/dragleave counter to reliably track drag state across child elements
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current++;
      if (dragCounterRef.current === 1) {
        // Only show overlay for external file drags (not internal Konva/dnd-kit drags)
        if (e.dataTransfer?.types?.includes("Files")) {
          setIsDraggingFiles(true);
        }
      }
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounterRef.current--;
      if (dragCounterRef.current === 0) {
        setIsDraggingFiles(false);
      }
    };

    const handleDrop = async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Reset drag indicator
      dragCounterRef.current = 0;
      setIsDraggingFiles(false);

      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      // Filter to supported media files
      const mediaFiles: File[] = [];
      for (const file of files) {
        const ext = "." + file.name.split(".").pop()?.toLowerCase();
        if (MEDIA_EXTENSIONS.has(ext)) {
          if (file.size > MAX_DROP_SIZE) {
            console.warn(`[App] Skipping "${file.name}" — too large (${Math.round(file.size / 1024 / 1024)}MB, max ${MAX_DROP_SIZE / 1024 / 1024}MB)`);
            continue;
          }
          mediaFiles.push(file);
        }
      }

      if (mediaFiles.length === 0) return;
      if (nativeBridge.usesNativeExternalMediaDrop()) {
        console.warn("[App] Ignoring HTML5 file drop in native mode; native path-based timeline drop handles external media.");
        return;
      }
      console.log(`[App] ${mediaFiles.length} media file(s) dropped from OS`);

      for (const file of mediaFiles) {
        try {
          const ext = "." + file.name.split(".").pop()?.toLowerCase();
          const isMidi = MIDI_EXTENSIONS.has(ext);

          // Read file data and convert to base64 (chunked for performance)
          const arrayBuffer = await file.arrayBuffer();
          const bytes = new Uint8Array(arrayBuffer);
          const CHUNK = 0x8000; // 32KB chunks
          const chunks: string[] = [];
          for (let i = 0; i < bytes.length; i += CHUNK) {
            chunks.push(String.fromCodePoint(...bytes.subarray(i, i + CHUNK)));
          }
          const base64 = btoa(chunks.join(""));

          // Save to disk via C++ backend
          const savedPath = await nativeBridge.saveDroppedFile(file.name, base64);
          if (!savedPath) {
            console.error(`[App] Failed to save dropped file: ${file.name}`);
            continue;
          }

          // Create a new track for this file (MIDI track for .mid/.midi, audio track otherwise)
          if (/\.(mp4|mov|m4v|mkv|avi|webm|wmv|flv|mpeg|mpg)$/i.test(savedPath)) {
            await useDAWStore.getState().importExternalMediaAtTimeline({ filePath: savedPath, startTime: useDAWStore.getState().transport.currentTime });
            continue;
          }
          const { tracks, transport, importMedia } = useDAWStore.getState();
          const result = await nativeBridge.addTrack(undefined, isMidi ? "midi" : "audio");
          const trackId = typeof result === "string" ? result : `${Date.now()}`;
          const trackName = file.name.replace(/\.[^.]+$/, "");

          addTrack({
            id: trackId,
            name: trackName,
            type: isMidi ? "midi" : "audio",
            color: `hsl(${(tracks.length * 60) % 360}, 60%, 50%)`,
          } as any);

          // Import from the saved path
          await importMedia(savedPath, trackId, transport.currentTime);
          console.log(`[App] Imported dropped file: ${file.name} → track ${trackId} (${isMidi ? "MIDI" : "audio"})`);
        } catch (error) {
          console.error(`[App] Failed to import dropped file: ${file.name}`, error);
        }
      }
    };

    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("dragenter", handleDragEnter);
    document.addEventListener("dragleave", handleDragLeave);
    document.addEventListener("drop", handleDrop);
    return () => {
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("dragenter", handleDragEnter);
      document.removeEventListener("dragleave", handleDragLeave);
      document.removeEventListener("drop", handleDrop);
    };
  }, [addTrack]);

  // Track workspace bounds so the fixed-position tcp-master-overlay stays pinned
  // to the bottom of the visible TCP area regardless of scroll position.
  const [workspaceTop, setWorkspaceTop] = useState(0);
  const [tcpOverlayBottom, setTcpOverlayBottom] = useState(0);
  const [tcpOverlayLeft, setTcpOverlayLeft] = useState(0);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const updateOverlayPos = () => {
      const rect = workspace.getBoundingClientRect();
      setWorkspaceTop(rect.top);
      setTcpOverlayBottom(window.innerHeight - rect.bottom);
      setTcpOverlayLeft(rect.left);
    };
    updateOverlayPos();
    const ro = new ResizeObserver(updateOverlayPos);
    ro.observe(workspace);
    return () => ro.disconnect();
  }, []);

  // App-wide wheel guard — prevents WebView/browser zoom (Ctrl/Cmd+scroll)
  // even when focus is in a modal, browser, detached-style panel, or control.
  // Actual zoom logic is handled by Timeline's RAF-batched handler.
  useEffect(() => {
    return installBrowserZoomWheelGuard(document);
  }, []);

  const [showAddMultipleTracksModal, setShowAddMultipleTracksModal] =
    useState(false);
  const [addMultipleTracksType, setAddMultipleTracksType] =
    useState<InsertableTrackType>("audio");
  const [tcpContextMenu, setTcpContextMenu] = useState<{
    x: number;
    y: number;
    items: MenuItem[];
  } | null>(null);

  const visibleMasterLaneCount = useMemo(
    () =>
      showMasterAutomation
        ? masterAutomationLanes.filter((lane) => lane.visible).length
        : 0,
    [masterAutomationLanes, showMasterAutomation],
  );
  const masterFooterHeight = showMasterTrackInTCP
    ? getMasterTrackHeaderHeight(visibleMasterLaneCount)
    : DEFAULT_HORIZONTAL_SCROLLBAR_HEIGHT;
  const tcpBottomSpacerHeight =
    masterFooterHeight + BOTTOM_INTERACTION_BUFFER;

  const handleAddTrack = async () => {
    await createTrackOfType("audio");
  };

  const openAddMultipleTracksModal = useCallback((type: InsertableTrackType = "audio") => {
    if (useDAWStore.getState().globalLocked) return;
    setAddMultipleTracksType(type);
    setShowAddMultipleTracksModal(true);
  }, []);

  useEffect(() => registerScopedActionExecutor(
    { kind: "application" },
    (id) => {
      if (id !== "insert.multipleTracks") return "unmatched";
      openAddMultipleTracksModal();
      return "handled";
    },
    ["insert.multipleTracks"],
  ), [openAddMultipleTracksModal]);

  const handleAddMultipleTracks = async (config: {
    count: number;
    trackType: InsertableTrackType;
    namingPrefix: string;
  }) => {
    const ids = await createMultipleTracks(
      config.count,
      config.trackType,
      config.namingPrefix,
    );
    return ids.length === config.count;
  };

  const openTcpContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (shouldSuppressWorkspaceContextMenu(event.target)) {
      return;
    }
    setTcpContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          label: "Add Track",
          onClick: () => {
            void createTrackOfType("audio");
          },
        },
        {
          label: "Add Multiple Tracks...",
          onClick: () => openAddMultipleTracksModal("audio"),
        },
        { divider: true, label: "" },
        {
          label: "Add Instrument Track",
          onClick: () => {
            void createTrackOfType("instrument");
          },
        },
        {
          label: "Add AI Track",
          onClick: () => {
            void createTrackOfType("ai");
          },
        },
        {
          label: "Add MIDI Track",
          onClick: () => {
            void createTrackOfType("midi");
          },
        },
        { divider: true, label: "" },
        {
          label: showMasterTrackInTCP
            ? "Hide Master Track in TCP"
            : "Show Master Track in TCP",
          onClick: () => toggleMasterTrackInTCP(),
        },
      ],
    });
  };

  // Drag and Drop Sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8, // Require 8px movement to start drag (prevents accidental drags on clicks)
      },
    }),
  );

  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [activeTrackCopy, setActiveTrackCopy] = useState(false);
  const trackDragIdsRef = useRef<string[]>([]);
  const trackCopyRef = useRef(false);

  useEffect(() => {
    if (!activeDragId) return;
    const onModifier = (event: KeyboardEvent) => {
      const copy = event.ctrlKey || event.metaKey;
      trackCopyRef.current = copy;
      setActiveTrackCopy(copy);
    };
    window.addEventListener("keydown", onModifier);
    window.addEventListener("keyup", onModifier);
    return () => {
      window.removeEventListener("keydown", onModifier);
      window.removeEventListener("keyup", onModifier);
    };
  }, [activeDragId]);

  const handleDragStart = (event: DragStartEvent) => {
    const draggedId = event.active.id.toString();
    const state = useDAWStore.getState();
    trackDragIdsRef.current = trackDragSourceIds(state.tracks, state.selectedTrackIds, draggedId);
    const modifiers = event.activatorEvent as PointerEvent | KeyboardEvent;
    trackCopyRef.current = Boolean(modifiers.ctrlKey || modifiers.metaKey);
    setActiveTrackCopy(trackCopyRef.current);
    setActiveDragId(draggedId);
  };

  const clearTrackDrag = () => {
    setActiveDragId(null);
    setActiveTrackCopy(false);
    trackCopyRef.current = false;
    trackDragIdsRef.current = [];
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const copy = trackCopyRef.current;
    const sourceIds = [...trackDragIdsRef.current];
    clearTrackDrag();
    const { active, over } = event;

    if (copy && active && over && sourceIds.length > 0) {
      void useDAWStore.getState().duplicateSelectedTracks({
        trackIds: sourceIds,
        beforeTrackId: active.id !== over.id ? over.id.toString() : undefined,
      });
      return;
    }

    if (active && over && active.id !== over.id) {
      const { selectedTrackIds, reorderMultipleTracks } = useDAWStore.getState();
      // If multiple tracks are selected and the dragged one is among them, move all together
      if (selectedTrackIds.length > 1 && selectedTrackIds.includes(active.id.toString())) {
        reorderMultipleTracks(selectedTrackIds, over.id.toString());
      } else {
        reorderTrack(active.id.toString(), over.id.toString());
      }
    }
  };

  return (
    <div className="app-container" ref={layoutRootRef}>
      <AccessibilitySettings />
      <ArrangementAnnouncement />
      <nav aria-label="Skip to workspace" className="absolute left-3 top-3 z-[9999] flex gap-2">
        <button className="sr-only rounded bg-daw-panel p-2 text-daw-text focus:not-sr-only" onClick={()=>requestWorkspaceFocus("timeline")}>Skip to timeline</button>
        <button className="sr-only rounded bg-daw-panel p-2 text-daw-text focus:not-sr-only" onClick={()=>useDAWStore.getState().toggleWorkspaceNavigator()}>Navigate tracks and clips</button>
      </nav>
      {/* Project Tab Bar (Phase 15C) */}
      <ProjectTabBar />
      {/* Menu Bar */}
      <div role="banner">
        <ClipLauncherSync />
        <MenuBar />
      </div>
      {/* Main Toolbar with Mixer Toggle */}
      <MainToolbar
        onOpenSettings={openSettings}
        onToggleMixer={() => { void handleToggleMixerVisibility(); }}
        showMixer={showMixer || isMixerDetached}
      />

      {/* Custom Toolbars (Phase 15D) */}
      <CustomToolbarStrip />
      <RecordingFailureBanner />
      <StreamingCapacityBanner />

      {/* Media Explorer (left panel) + Main Workspace */}
      <div data-layout-pane="timeline" className="flex flex-1 min-h-[180px] overflow-hidden">
      {showMediaExplorer && (
        <Suspense fallback={null}>
          <MediaExplorer
            isVisible={showMediaExplorer}
            onClose={() => useDAWStore.getState().toggleMediaExplorer()}
          />
        </Suspense>
      )}
      <div
        ref={workspaceRef}
        className="workspace relative flex-1"
        role="main"
        aria-label="Main workspace"
        onPointerDownCapture={() => activateShortcutContext({ kind: "timeline" })}
        onContextMenuCapture={() => activateShortcutContext({ kind: "timeline" })}
        onFocusCapture={() => activateShortcutContext({ kind: "timeline" })}
        data-shortcut-context="timeline"
      >
        <InputProfileOnboardingCard />
        <EssentialControlsCard workspaceTop={workspaceTop} bottomInset={tcpOverlayBottom} />
        {showRegionMarkerManager && (
          <div className="absolute right-2 top-10 z-1000 h-96 max-h-[calc(100%-3rem)] w-80 max-w-[calc(100%-1rem)] overflow-hidden rounded border border-daw-border shadow-lg">
            <Suspense fallback={null}>
              <RegionMarkerManager />
            </Suspense>
          </div>
        )}
        <div className="workspace-sticky-header">
          <div className="workspace-sticky-tcp-header" style={{ width: tcpWidth }}>
            <Button
              variant="primary"
              size="sm"
              onClick={handleAddTrack}
              className="add-track-btn"
              aria-label="Add new audio track"
            >
              + Add Track
            </Button>
          </div>
          <div className="workspace-sticky-resize-spacer" aria-hidden="true" />
          <TimelineRuler />
        </div>
        <ChordTrackLane tcpWidth={tcpWidth} />
        <div className="workspace-main-row">

        {/* Keep positioned track controls in one hit-testing/paint stack. The
            drag overlay uses a portal so it can still cross adjacent panes. */}
        <div id="workspace-tracks" data-workspace-region="tracks" tabIndex={-1} onFocusCapture={()=>activateShortcutContext({kind:"track_control_panel"})} className="track-control-panel isolate" role="region" aria-label="Track control panel" style={{ width: tcpWidth }} onClick={(e) => {
          // Click on empty space (not a track header) → deselect all
          if (e.target === e.currentTarget) {
            useDAWStore.getState().deselectAllTracks();
          }
        }} onWheel={(e) => {
          const shortcutPlatform = getShortcutPlatform();
          const behaviorProfile = getMouseBehaviorProfile(
            useDAWStore.getState().mouseBehaviorProfileId,
            shortcutPlatform,
          );
          const gesture = resolveWheelGesture(e, {
            surface: "tcp",
            subtarget: "track",
            platform: toMouseBehaviorPlatform(shortcutPlatform),
          }, behaviorProfile.wheel);
          if (gesture.preventDefault) e.preventDefault();
          if (gesture.stopPropagation) e.stopPropagation();
          if (gesture.operation === "resize" && gesture.target === "track-height" && gesture.amount !== 0) {
            const store = useDAWStore.getState();
            const curHeight = store.trackHeight;
            const factor = gesture.amount > 0 ? 0.9 : 1.1;
            store.setTrackHeight(curHeight * factor);
          }
        }}>
          <div className="tcp-tracks z-20 min-h-0" onClick={(e) => {
            if (e.target === e.currentTarget) {
              useDAWStore.getState().deselectAllTracks();
            }
          }} onContextMenu={(e) => {
            if (e.target === e.currentTarget) {
              openTcpContextMenu(e);
            }
          }}>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragCancel={clearTrackDrag}
            >
              <SortableContext
                items={visibleTracks.map((t) => t.id)}
                strategy={verticalListSortingStrategy}
              >
                {visibleTracks.map((track) => {
                  const spacer = useDAWStore.getState().spacers.find(
                    (s) => s.afterTrackId === track.id
                  );
                  return (
                    <div key={track.id}>
                      <SortableTrackHeader track={track} copying={activeTrackCopy} />
                      {spacer && (
                        <div
                          className="bg-daw-darker border-b border-daw-border cursor-row-resize group relative"
                          style={{ height: spacer.height }}
                          onDoubleClick={() =>
                            useDAWStore.getState().removeSpacer(spacer.id)
                          }
                          onMouseDown={(e) => {
                            const startY = e.clientY;
                            const startHeight = spacer.height;
                            const onMove = (me: MouseEvent) => {
                              const delta = me.clientY - startY;
                              useDAWStore
                                .getState()
                                .setSpacerHeight(spacer.id, startHeight + delta);
                            };
                            const onUp = () => {
                              window.removeEventListener("mousemove", onMove);
                              window.removeEventListener("mouseup", onUp);
                            };
                            window.addEventListener("mousemove", onMove);
                            window.addEventListener("mouseup", onUp);
                          }}
                          title="Drag to resize, double-click to remove"
                        >
                          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-daw-border group-hover:bg-daw-accent transition-colors" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </SortableContext>
              {createPortal(<DragOverlay dropAnimation={null}>
                {activeDragId && (() => {
                  const dragTracks = tracks.filter((track) => trackDragIdsRef.current.includes(track.id));
                  const isMulti = dragTracks.length > 1;
                  const trackHeight = useDAWStore.getState().trackHeight;
                  return (
                    <div className={`${activeTrackCopy ? "opacity-50" : "opacity-80"} shadow-xl rounded overflow-hidden w-full`} data-track-drag-copy={activeTrackCopy}>
                      {dragTracks.map((t) => (
                        <div
                          key={t.id}
                          className="border-b border-neutral-900 bg-neutral-800 flex items-center px-2"
                          style={{ height: getEffectiveTrackHeight(t, trackHeight) }}
                        >
                          <div className="w-2 h-full shrink-0" style={{ background: t.color || '#666' }} />
                          <span className="ml-2 text-xs text-neutral-200 truncate">{t.name}</span>
                        </div>
                      ))}
                      {(isMulti || activeTrackCopy) && (
                        <div className="bg-blue-600/80 text-white text-[10px] text-center py-0.5">
                          {activeTrackCopy ? "Copy " : ""}{dragTracks.length} track{dragTracks.length === 1 ? "" : "s"}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </DragOverlay>, document.body)}
            </DndContext>

            {/* Empty state prompt in TCP when no tracks */}
            {tracks.length === 0 && (
              <div className="flex flex-col items-center justify-center px-3 py-6 text-center">
                <div className="text-daw-text-muted text-xs mb-2 opacity-60">
                  No tracks in project
                </div>
                <div className="text-neutral-600 text-[11px] leading-relaxed">
                  Click <span className="text-daw-accent font-medium">+ Add Track</span> above,
                  press <kbd className="px-1 py-0.5 rounded bg-neutral-700/80 text-neutral-300 text-[10px] font-mono border border-daw-border">Ctrl+T</kbd>,
                  or drop audio files into the timeline
                </div>
              </div>
            )}
            <div
              className="shrink-0"
              style={{ height: tcpBottomSpacerHeight }}
              onContextMenu={openTcpContextMenu}
            />
          </div>

        </div>

        <PanelResizeHandle label="Resize track panel" controls="workspace-tracks" orientation="vertical" height={tcpWidth} min={150} max={600} defaultHeight={310} onResize={setTcpWidth} className="w-1.5 z-50 bg-neutral-900"/>

        {showMasterTrackInTCP && (
          <div className="tcp-master-overlay" style={{ width: tcpWidth, bottom: tcpOverlayBottom, left: tcpOverlayLeft }}>
            <div className="pointer-events-auto">
              <MasterTrackHeader />
            </div>
          </div>
        )}

        {/* Timeline (Canvas-based) */}
        <Timeline
          tracks={visibleTracks}
          footerHeight={masterFooterHeight}
          masterAutomation={showMasterTrackInTCP ? {
            lanes: masterAutomationLanes,
            showAutomation: showMasterAutomation,
          } : undefined}
          onOpenAddMultipleTracksModal={openAddMultipleTracksModal}
          showRuler={false}
        />
      </div>
      </div>
      </div>{/* Close Media Explorer + Workspace wrapper */}

      {/* Pitch Editor Lower Zone (between workspace and transport) */}
      {pitchVisible && (
        <div data-layout-pane="pitch" className="shrink-0 h-[var(--pane-height)] min-h-0 overflow-hidden" style={panelHeightStyle(panelHeights.pitch ?? 96)}>
          <Suspense fallback={<div className="h-full bg-daw-panel flex items-center justify-center text-neutral-500 text-sm">Loading pitch editor...</div>}>
            {pitchWindowState.detached ? <div className="h-full flex items-center justify-center gap-3 bg-daw-panel text-sm text-neutral-300">
              <span>Pitch editor is open in its own window.</span>
              <button type="button" className="px-3 py-1 rounded bg-neutral-700" onClick={() => { void detachPitchEditor(); }}>Focus</button>
              <button type="button" className="px-3 py-1 rounded bg-neutral-700" onClick={() => { void dockPitchEditor(); }}>Dock</button>
            </div> : <PitchEditorLowerZone height={panelHeights.pitch ?? 96} />}
            {pitchWindowState.recovery && <button type="button" className="text-xs px-3 py-1 text-amber-300" onClick={recoverPitchCheckpoint}>Recover pitch edits from interrupted session</button>}
            {pitchWindowState.error && <div role="alert" className="text-xs text-amber-300 px-3">{pitchWindowState.error}</div>}
          </Suspense>
        </div>
      )}

      {showPianoRoll && dockedMidiEditorSession && dockedPianoRollTrackId && dockedPianoRollClipId && (
        <section
          className="shrink-0 h-[var(--pane-height)] min-h-0 overflow-auto bg-neutral-950 border-t border-neutral-700 flex flex-col"
          data-layout-pane="midi"
          style={panelHeightStyle(panelHeights.midi ?? 96)}
          data-workspace-region="midi"
          id="workspace-midi" tabIndex={-1}
          aria-label="Docked Piano Roll editor"
          data-shortcut-context={`piano_roll:${dockedMidiEditorSession.sessionId}`}
          data-qa="docked-piano-roll"
          onPointerDownCapture={() => activateShortcutContext({
            kind: "piano_roll",
            sessionId: dockedMidiEditorSession.sessionId,
          })}
          onContextMenuCapture={() => activateShortcutContext({
            kind: "piano_roll",
            sessionId: dockedMidiEditorSession.sessionId,
          })}
          onFocusCapture={() => activateShortcutContext({
            kind: "piano_roll",
            sessionId: dockedMidiEditorSession.sessionId,
          })}
        >
          <PanelResizeHandle label="Resize Piano Roll editor" controls="workspace-midi" height={panelHeights.midi??lowerZoneHeight} min={96} max={Math.max(96,panelAvailable-180)} defaultHeight={280} onResize={setLowerZoneHeight} className="h-3 w-full bg-neutral-900"/>
          <div className="h-9 shrink-0 flex items-center justify-between px-3 bg-neutral-850 border-b border-neutral-700">
            <h2 className="text-xs font-semibold text-neutral-100 truncate" data-qa="docked-midi-editor-title">{dockedMidiEditorTitle}</h2>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleDetachMidiEditor}
                title="Pop out this MIDI clip to a separate editor window"
                aria-label="Pop out this MIDI clip to a separate editor window"
                data-qa="docked-midi-editor-pop-out"
              >
                <ExternalLink size={14} />
                Pop Out
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={closePianoRoll}
                title="Close (Esc)"
                aria-label="Close MIDI editor"
              >
                <X size={16} />
              </Button>
            </div>
          </div>
          <div className="flex-1 min-h-[180px] shrink-0 overflow-hidden">
            <Suspense fallback={<div className="flex items-center justify-center h-full text-neutral-500 text-sm">Loading...</div>}>
              <PianoRoll
                sessionId={dockedMidiEditorSession.sessionId}
                trackId={dockedPianoRollTrackId}
                clipId={dockedPianoRollClipId}
                additionalClipIds={pianoRollAdditionalClipIds}
                onDetach={handleDetachMidiEditor}
              />
            </Suspense>
          </div>
        </section>
      )}

      <UnsavedChangesDialog />
      <ProjectRecoveryDialog />
      {takeCompTarget && <Suspense fallback={null}><TakeCompEditor /></Suspense>}
      {compositionEditor && <Suspense fallback={null}><CompositionEditor /></Suspense>}
      {(showStepSequencer || showDrumEditor) && <Suspense fallback={null}><DrumPatternEditor /></Suspense>}
      {audioWarpTarget && <Suspense fallback={null}><AudioWarpEditor /></Suspense>}
      {showGrooveExchange && <Suspense fallback={null}><GrooveExchange /></Suspense>}
      <AppUpdatePanel />

      <FirstSessionReminder />
      {/* Transport Bar (above Mixer like Reaper) */}
      <div data-workspace-region="transport" tabIndex={-1} onFocusCapture={()=>activateShortcutContext({kind:"application"})} role="contentinfo" aria-label="Transport controls" data-comfortable-controls>
        <DesktopImportTempo />
        <BottomTransportBar />
      </div>

      {/* Virtual MIDI Keyboard */}
      {showVirtualKeyboard && (
        <Suspense fallback={null}>
          <VirtualPianoKeyboard />
        </Suspense>
      )}

      {/* Pitch editor kept for standalone/modal use if needed in future */}

      {/* Undo History Panel */}
      {showUndoHistory && (
        <div className="fixed right-2 top-20 z-1000">
          <Suspense fallback={null}>
            <UndoHistoryPanel />
          </Suspense>
        </div>
      )}

      {/* Big Clock */}
      {showBigClock && (
        <div className="fixed left-1/2 top-16 -translate-x-1/2 z-1000">
          <Suspense fallback={null}>
            <BigClock />
          </Suspense>
        </div>
      )}

      {/* Clip Properties Panel */}
      {showClipProperties && (
        <div
          className="fixed left-2 bottom-2 z-[2500] flex flex-col items-start pointer-events-none"
          style={{ top: `min(${workspaceTop + 8}px, 40dvh)` }}
        >
          <Suspense fallback={null}>
            <ClipPropertiesPanel />
          </Suspense>
        </div>
      )}

      {/* Render Queue Panel */}
      {showRenderQueue && (
        <div className="fixed right-2 bottom-16 z-1000">
          <Suspense fallback={null}>
            <RenderQueuePanel />
          </Suspense>
        </div>
      )}

      {/* Preferences Modal */}
      {showPreferences && (
        <Suspense fallback={null}>
          <PreferencesModal
            isOpen={showPreferences}
            onClose={() => useDAWStore.getState().togglePreferences()}
          />
        </Suspense>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showKeyboardShortcuts && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal
            isOpen={showKeyboardShortcuts}
            onClose={() => useDAWStore.getState().toggleKeyboardShortcuts()}
          />
        </Suspense>
      )}

      {/* Command Palette */}
      {showCommandPalette && (
        <Suspense fallback={null}>
          <CommandPalette
            isOpen={showCommandPalette}
            onClose={() => useDAWStore.getState().toggleCommandPalette()}
          />
        </Suspense>
      )}

      {/* Dynamic Split Modal (Phase 9B) */}
      {showDynamicSplit && (
        <Suspense fallback={null}>
          <DynamicSplitModal
            isOpen={showDynamicSplit}
            onClose={() => useDAWStore.getState().closeDynamicSplit()}
          />
        </Suspense>
      )}

      {/* Clip Launcher / Session View */}
      {showClipLauncher && (
        <Suspense fallback={null}>
          <div data-layout-pane="launcher" className="shrink-0 h-[var(--pane-height)] overflow-auto border-t border-neutral-700" style={panelHeightStyle(panelHeights.launcher ?? 96)}>
            <ClipLauncherView />
          </div>
        </Suspense>
      )}

      {/* Mixer Panel */}
      <div data-layout-pane="mixer" data-workspace-region="mixer" tabIndex={-1} onFocusCapture={()=>activateShortcutContext({kind:"mixer"})} className="shrink-0" role="complementary" aria-label="Mixer panel">
      <MixerPanel
        dockedHeight={panelHeights.mixer ?? 0}
        maxDockedHeight={Math.min(1200, Math.max(96, panelAvailable - 180
          - (panelHeights.pitch ?? 0) - (panelHeights.midi ?? 0) - (panelHeights.launcher ?? 0)))}
        onResize={setMixerHeight}
        isVisible={showMixer && !isMixerDetached}
        isDetached={false}
        onDetach={handleDetachMixer}
        onAttach={() => { void nativeBridge.closeMixerWindow(); }}
        onClose={handleToggleMixerVisibility}
      />
      </div>

      <AddMultipleTracksModal
        isOpen={showAddMultipleTracksModal}
        initialType={addMultipleTracksType}
        onClose={() => setShowAddMultipleTracksModal(false)}
        onSubmit={handleAddMultipleTracks}
      />

      {tcpContextMenu && (
        <ContextMenu
          x={tcpContextMenu.x}
          y={tcpContextMenu.y}
          items={tcpContextMenu.items}
          onClose={() => setTcpContextMenu(null)}
        />
      )}

      {/* Settings Modal */}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal isOpen={showSettings} onClose={closeSettings} />
        </Suspense>
      )}

      {/* Project Settings Modal */}
      {showProjectSettings && (
        <Suspense fallback={null}>
          <ProjectSettingsModal
            isOpen={showProjectSettings}
            onClose={closeProjectSettings}
          />
        </Suspense>
      )}

      {/* Project Compare Modal */}
      {showProjectCompare && (
        <Suspense fallback={null}>
          <ProjectCompareModal
            isOpen={showProjectCompare}
            onClose={() => useDAWStore.getState().toggleProjectCompare()}
          />
        </Suspense>
      )}

      {/* Render Modal */}
      {showRenderModal && (
        <Suspense fallback={null}>
          <RenderModal isOpen={showRenderModal} onClose={closeRenderModal} />
        </Suspense>
      )}

      {/* Routing Matrix (Phase 11B) */}
      {showRoutingMatrix && (
        <Suspense fallback={null}>
          <RoutingMatrix
            isOpen={showRoutingMatrix}
            onClose={() => useDAWStore.getState().toggleRoutingMatrix()}
          />
        </Suspense>
      )}

      {/* Region Render Matrix (Phase 10A) */}
      {showRegionRenderMatrix && (
        <Suspense fallback={null}>
          <RegionRenderMatrix
            isOpen={showRegionRenderMatrix}
            onClose={() => useDAWStore.getState().toggleRegionRenderMatrix()}
          />
        </Suspense>
      )}

      {/* Clean Project Directory (Phase 12B) */}
      {showWorkspaceNavigator && <Suspense fallback={null}><WorkspaceNavigator onClose={()=>useDAWStore.getState().toggleWorkspaceNavigator()}/></Suspense>}
      {showStarterLibrary && <Suspense fallback={null}><StarterLibrary onClose={()=>useDAWStore.getState().toggleStarterLibrary()}/></Suspense>}
      {showAIHistory && <Suspense fallback={null}><AIHistory onClose={()=>useDAWStore.getState().toggleAIHistory()}/></Suspense>}
      {productionPanel && <Suspense fallback={null}><ProductionToolsModal /></Suspense>}
      {showLocalAssistant && <Suspense fallback={null}><LocalAssistant onClose={()=>useDAWStore.getState().toggleLocalAssistant()}/></Suspense>}
      {showMediaPool && <Suspense fallback={null}><ProjectManager onClose={() => useDAWStore.getState().toggleMediaPool()} /></Suspense>}
      {showCleanProject && (
        <Suspense fallback={null}>
          <CleanProjectModal
            isOpen={showCleanProject}
            onClose={() => useDAWStore.getState().toggleCleanProject()}
          />
        </Suspense>
      )}

      {/* Batch File Converter (Phase 12E) */}
      {showBatchConverter && (
        <Suspense fallback={null}>
          <BatchConverterModal
            isOpen={showBatchConverter}
            onClose={() => useDAWStore.getState().toggleBatchConverter()}
          />
        </Suspense>
      )}

      {/* Crossfade Editor (Phase 13A) */}
      {showCrossfadeEditor && (
        <Suspense fallback={null}>
          <CrossfadeEditor
            isOpen={showCrossfadeEditor}
            onClose={() => useDAWStore.getState().closeCrossfadeEditor()}
          />
        </Suspense>
      )}

      {/* Theme Editor (Phase 14A+B) */}
      {showThemeEditor && (
        <Suspense fallback={null}>
          <ThemeEditor
            isOpen={showThemeEditor}
            onClose={() => useDAWStore.getState().toggleThemeEditor()}
          />
        </Suspense>
      )}

      {/* Video Window (Phase 15A) */}
      <Suspense fallback={null}>
        <VideoWindow />
      </Suspense>

      {/* Script Editor (Phase 15B) */}
      {showScriptEditor && (
        <Suspense fallback={null}>
          <ScriptEditor />
        </Suspense>
      )}

      {showCustomActions && <Suspense fallback={null}><CustomActionsEditor isOpen={showCustomActions} onClose={() => useDAWStore.getState().toggleCustomActions()} /></Suspense>}

      {/* Toolbar Editor (Phase 15D) */}
      {showToolbarEditor && (
        <Suspense fallback={null}>
          <ToolbarEditor
            isOpen={showToolbarEditor}
            onClose={() => useDAWStore.getState().toggleToolbarEditor()}
          />
        </Suspense>
      )}

      {/* DDP Export (Phase 16C) */}
      {showDDPExport && (
        <Suspense fallback={null}>
          <DDPExportModal
            isOpen={showDDPExport}
            onClose={() => useDAWStore.getState().toggleDDPExport()}
          />
        </Suspense>
      )}

      {/* Timecode Sync Settings */}
      {showTimecodeSettings && (
        <Suspense fallback={null}>
          <TimecodeSettingsPanel
            isOpen={showTimecodeSettings}
            onClose={() => useDAWStore.getState().toggleTimecodeSettings()}
          />
        </Suspense>
      )}

      {/* Envelope Manager Modal */}
      {showEnvelopeManager && envelopeManagerTrackId && (
        <Suspense fallback={null}>
          <EnvelopeManagerModal />
        </Suspense>
      )}

      {/* AI Tools Setup Modal */}
      {showAiToolsSetup && (
        <Suspense fallback={null}>
          <AiToolsSetupModal />
        </Suspense>
      )}

      {showInterchange && <Suspense fallback={null}><SessionInterchangeModal /></Suspense>}
      {/* Stem Separation Modal */}
      {showStemSeparation && (
        <Suspense fallback={null}>
          <StemSeparationModal />
        </Suspense>
      )}

      {/* AI Clip Generation Modal */}
      {showAIClipGeneration && (
        <Suspense fallback={null}>
          <AIClipGenerationModal />
        </Suspense>
      )}

      {showMasterFinish && <DesktopFinish/>}
      {tempoDetectionTarget && (
        <Suspense fallback={null}>
          <TempoDetectionModal />
        </Suspense>
      )}

      {/* Channel Strip EQ Modal */}
      {showChannelStripEQ && (
        <Suspense fallback={null}>
          <ChannelStripEQModal isOpen={showChannelStripEQ} onClose={closeChannelStripEQ} />
        </Suspense>
      )}

      {/* Track Routing Modal (IO) */}
      {showTrackRouting && (
        <Suspense fallback={null}>
          <TrackRoutingModal isOpen={showTrackRouting} onClose={closeTrackRouting} />
        </Suspense>
      )}

      {/* Plugin Browser (from action registry — instrument track creation) */}
      {showPluginBrowser && pluginBrowserTrackId && (
        <Suspense fallback={null}>
          <PluginBrowser
            trackId={pluginBrowserTrackId}
            targetChain={
              tracks.find((t) => t.id === pluginBrowserTrackId)?.type === "instrument"
                ? "instrument"
                : "track"
            }
            trackType={tracks.find((t) => t.id === pluginBrowserTrackId)?.type}
            onClose={() => useDAWStore.getState().closePluginBrowser()}
          />
        </Suspense>
      )}

      {/* Missing Media Resolver */}
      {showMissingMedia && missingMediaFiles.length > 0 && (
        <Suspense fallback={null}>
          <MissingMediaResolver
            isOpen={showMissingMedia}
            onClose={() => useDAWStore.getState().closeMissingMedia()}
            missingFiles={missingMediaFiles}
            onResolve={(originalPath, newPath) =>
              useDAWStore.getState().resolveMissingMedia(originalPath, newPath)
            }
            onResolveNAMAsset={(target, newPath) => resolveMissingNAMAsset(target, newPath)}
            onRebuildLinkedAudio={async path=>(await import("./services/linkedVideoReplacement")).rebuildLinkedAudio(path)}
            onOpenLinkedPicture={path=>{
              const s=useDAWStore.getState();
              const entry=s.missingMediaFiles.find(e=>e.path===path&&e.kind==="linked-picture");
              const track=s.tracks.find(t=>t.linkedVideoOwner&&t.clips.some(c=>entry?.clipIds?.includes(c.id)));
              const clip=track?.clips.find(c=>entry?.clipIds?.includes(c.id));
              if(!track||!clip)return;
              s.selectTrack(track.id,{linkedVideoPart:"picture",linkedClipId:clip.id});
              s.closeMissingMedia();
              useDAWStore.setState({productionPanel:"delivery",linkedVideoRepairClipId:clip.id});
            }}
            onResolveAll={() => useDAWStore.getState().closeMissingMedia()}
          />
        </Suspense>
      )}

      {/* Contextual Help Overlay (F1) */}
      {showContextualHelp && (
        <Suspense fallback={null}>
          <HelpOverlay />
        </Suspense>
      )}

      {/* Getting Started Guide */}
      {showGettingStarted && (
        <Suspense fallback={null}>
          <GettingStartedGuide />
        </Suspense>
      )}

      {/* Startup Loading Overlay */}
      {isStartupLoading && (
        <div className="openstudio-startup-overlay" role="status" aria-live="polite" data-qa="app-startup-loading">
          <div className="openstudio-startup-card">
            <div className="openstudio-startup-spinner" aria-hidden="true" />
            <div className="openstudio-startup-copy">
              <strong>Starting OpenStudio</strong>
              <span>{startupLoadingMessage}</span>
            </div>
          </div>
        </div>
      )}

      {/* Project Loading Overlay */}
      {(isProjectLoading || historyBusy) && (
        <div role="status" aria-label="Session operation in progress" tabIndex={-1}
          ref={element => { if (element && !element.contains(document.activeElement)) element.focus({ preventScroll: true }); }}
          onKeyDown={event => {
            if(!(event.target instanceof HTMLButtonElement&&["Enter"," "].includes(event.key)))event.preventDefault();
            if(event.key==="Tab")event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus();
            event.stopPropagation();
          }}
          className="fixed inset-0 z-[10001] flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-4">
            <div className="w-10 h-10 border-3 border-daw-accent border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-neutral-300 font-medium">
              {projectLoadingMessage || (historyBusy ? "Finishing edit…" : "Loading project...")}
            </p>
            {queueRenderId&&<button type="button" className="rounded border border-daw-border px-4 py-2 text-sm"
              onClick={()=>void useDAWStore.getState().cancelRenderQueueJob(queueRenderId)}>Cancel queued render</button>}
          </div>
        </div>
      )}

      {/* File Drop Overlay — shown when dragging files from OS file explorer */}
      {isDraggingFiles && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-none">
          <div className="flex flex-col items-center gap-3 px-8 py-6 rounded-xl border-2 border-dashed border-daw-accent bg-neutral-900/90 shadow-2xl">
            <svg
              className="text-daw-accent"
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span className="text-white text-base font-medium">Drop files here</span>
            <span className="text-neutral-400 text-xs">Audio, MIDI, or video files</span>
          </div>
        </div>
      )}

      {/* AI Tools Background Install Popup */}
      {!productionPanel && !showInterchange && !showStemSeparation &&
        !showAIClipGeneration &&
        !showAiToolsSetup &&
        showAiToolsBackgroundInstallPopup &&
        aiToolsStatus.installInProgress && (
          <div className="fixed bottom-32 right-6 z-[10001] w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-daw-accent/40 bg-neutral-950/95 p-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-white">
                  {aiToolsStatus.buildRuntimeMode === "downloaded-runtime"
                    ? "AI tools are downloading"
                    : "AI tools are installing"}
                </p>
                <p className="mt-1 text-xs text-neutral-300">
                  {aiToolsStatus.downloadHint
                    ? aiToolsStatus.downloadHint
                    : aiToolsStatus.buildRuntimeMode === "downloaded-runtime"
                      ? "OpenStudio is downloading and preparing its AI runtime in the background. This is a one-time setup and the app will stay usable while it runs."
                      : "OpenStudio is preparing optional AI tooling in the background. You can keep working while this finishes."}
                </p>
              </div>
              <div className="h-3 w-3 rounded-full bg-daw-accent shadow-[0_0_16px_rgba(59,130,246,0.9)] animate-pulse" />
            </div>

            <div className="mt-4">
              <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
                <div
                  className="h-full rounded-full bg-daw-accent transition-all duration-300"
                  style={{ width: `${Math.max(6, Math.min(aiToolsVisualProgressPercent, 100))}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-neutral-400">
                <span>{aiToolsStatus.stepLabel || aiToolsStatus.message || "Preparing optional AI tools..."}</span>
                <span>{aiToolsVisualProgressPercent}%</span>
              </div>
              {aiToolsStatus.statusWarning ? (
                <p className="mt-2 text-[11px] text-yellow-300">{aiToolsStatus.statusWarning}</p>
              ) : aiToolsInstallStatusStale ? (
                <p className="mt-2 text-[11px] text-yellow-300">
                  Progress updates are delayed, but OpenStudio is still checking the installer in the background.
                </p>
              ) : null}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  openAiToolsSetup(aiToolsStatus.requestedFeature, aiToolsStatus.requestedModelId, aiToolsStatus.requestedModelVariant ?? "original");
                }}
                className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-500 hover:bg-neutral-800"
              >
                Open progress
              </button>
              {aiToolsStatus.installInProgress && (
                <button
                  type="button"
                  onClick={() => {
                    void cancelAiToolsInstall();
                  }}
                  className="rounded-lg bg-daw-accent px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-daw-accent/90"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

      {/* Toast Notification */}
      <AudioConversionStatus />
      {toastVisible && (
        <div role={toastType==="error"?"alert":"status"} aria-atomic="true" data-ui-motion className={`pointer-events-none max-w-[calc(100vw-2rem)] break-words fixed bottom-20 left-1/2 -translate-x-1/2 z-[10000] px-4 py-2 rounded-lg shadow-lg text-sm font-medium transition-all animate-in fade-in slide-in-from-bottom-2 duration-200 ${
          toastType === "success" ? "bg-green-600 text-white" :
          toastType === "error" ? "bg-red-600 text-white" :
          "bg-neutral-700 text-white"
        }`}>
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default App;

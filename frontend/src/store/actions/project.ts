// @ts-nocheck
import { checkAssistedMix, stripParameters } from "../../utils/assistedStrip";
import { checkFinish, finishParameters } from "../../utils/masterFinish";
import { isTempoIntent } from "../../utils/importTempo";
import { emptyProductionDocument, parseProductionDocument } from "../../utils/productionDocument";
import { projectPathOwners } from "../../utils/projectTabPaths";
import { parseStemHistory } from "../../utils/stemWorkflow";
import { restoreAIHistory } from "../../utils/aiHistory";
import { buildStarterTracks, findStarterContent, starterNotes, STOCK_SOUNDS } from "../../data/starterContent";
import { emptyLauncherRuntime, parseLauncherDocument } from "../../utils/clipLauncher";
import { createChordTrack } from "../../utils/compositionHarmony";
import { createStepSequencer, parseDrumPattern } from "../../utils/drumPatterns";
import { projectMediaInventory, restoreCollectedMediaDocument } from "../../utils/projectMedia";
import { normalizeTrimDB } from "../../utils/automationTrim";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SetFn = (...args: any[]) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GetFn = () => any;

/**
 * Project management — save, load, new, settings, templates, auto-backup.
 * Extracted from useDAWStore.ts.
 */
import { nativeBridge, type MissingMediaEntry } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { usePitchEditorStore } from "../pitchEditorStore";
import { advanceProjectEpoch, getProjectActivation, getProjectEpoch, getRecoveryDocumentId, getProjectEditRevision, markProjectEdited, projectSaveIsBusy, serializeProjectSave, getProjectSavepoint, setProjectSavepoint } from "../../utils/projectLifetime";
import { currentRecordingStop, recordingInProgress } from "../../utils/recordingStop";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { restoreProjectRouting } from "../../utils/projectRoutingRestore";
import { resetSyncCache } from "./clips";
import { getClipPlaybackGainEnvelope } from "../../utils/clipCrossfades";
import { createDefaultTrack, createFreshProjectDocumentState } from "../useDAWStore";
import { syncAutomationLaneToBackend, syncTempoMarkersToBackend } from "./storeHelpers";
import { parseSendAutomationParamId } from "../automationParams";
import {
  DEFAULT_AI_MUSIC_MODEL_ID,
  getDefaultWorkflowForModel,
  getDefaultWorkflowParams,
  normalizeWorkflowId,
  normalizeWorkflowParams,
  resolveAiMusicModelId,
} from "../../data/aiWorkflows";
import { normalizeMIDIClipLoopLength, serializeMIDIClipsForBackend, syncTrackMIDIClipsToBackend } from "../../utils/midiClipSerialization";
import { FACTORY_QUANTIZE_PRESETS, GRID_SIZE_GROUPS, SNAP_TYPE_OPTIONS } from "../../utils/snapToGrid";
import {
  findNAMAssetByIdentity,
  withStableNAMAssetIdentity,
} from "../../utils/namAssetIdentity";
import {
  collectNAMProjectAssetReferences,
  isNAMRackPluginPath,
  summarizeNAMProjectStateIssues,
  type NAMProjectStateIssue,
} from "../../utils/namProjectState";
import { isRetiredNAMRackAutomationParamId } from "../../utils/namPortableState";
import { migrateLegacyChorusRateAutomationValue } from "../../utils/builtInParamValue";
import { parseValidatedProject, validateUnavailableFXSlots } from "../../utils/projectValidation";
import { restoreMetronomeProjectSounds } from "../../utils/metronomeProjectSounds";
import { compatibleAutomationMetadata, normalizeSavedSafeParameters, savedAutomationAddress, prepareUnavailableFXForLoad, recoveredAutomationLabel, resolveSavedPluginParameter, resolveSavedSafeParameter, reserveUnavailableFXKey } from "../../utils/automationRecovery";
import { automationParameterMetadata } from "../automationParams";
import { normalizeSavedMIDILearnMappings, resolveSavedMIDILearnParameter, savedMIDILearnMapping } from "../../utils/midiLearnRecovery";
import { registerPluginParameterManifest, validatePluginAutomationLane } from "../../utils/pluginParameterManifest";
import { notifyFXChainChanged, notifyInstrumentChanged } from "../../utils/fxChain";

const AUTOMATION_CURVE_VERSION = 2;
const SAVED_GRID_VALUES = new Set([
  ...GRID_SIZE_GROUPS.flatMap(group => [...group.options]),
  "half_bar", "quarter_bar", "eighth_bar", "half_beat", "quarter_beat",
]);

const BUILT_IN_PLUGIN_NAMES = new Set([
  "OpenStudio Piano",
  "OpenStudio Drums",
  "OpenStudio Basic Synth",
  "OpenStudio Clean Guitar",
  "OpenStudio EQ",
  "OpenStudio Compressor",
  "OpenStudio Gate",
  "OpenStudio Limiter",
  "OpenStudio Delay",
  "OpenStudio Reverb",
  "OpenStudio Chorus",
  "OpenStudio Saturator",
  "OpenStudio Preamp",
  "OpenStudio Graphic EQ",
  "OpenStudio Gain Phase",
  "OpenStudio NAM Rack",
  "OpenStudio FX Rack",
  "OpenStudio Pitch Correct",
]);

function isBuiltInPluginPath(pluginPath: string | undefined): boolean {
  return Boolean(pluginPath && BUILT_IN_PLUGIN_NAMES.has(pluginPath));
}

function isBuiltInInstrumentPluginPath(pluginPath: string | undefined): boolean {
  return pluginPath === "OpenStudio Piano" ||
    pluginPath === "OpenStudio Drums" ||
    pluginPath === "OpenStudio Basic Synth" ||
    pluginPath === "OpenStudio Clean Guitar";
}

function pathKey(path: unknown): string {
  return String(path || "").replace(/\\/g, "/").toLowerCase();
}

function buildNAMInstalledPathIndex(installed: any[] = []) {
  const byPath = new Map<string, any>();
  for (const record of installed) {
    const key = pathKey(record?.localPath);
    if (key) byPath.set(key, record);
  }
  return byPath;
}

function enrichNAMAssetTarget(target: any, metadata: any = {}) {
  return withStableNAMAssetIdentity({
    ...target,
    modelId: Number(metadata.modelId ?? metadata.id ?? metadata.model_id ?? target.modelId ?? 0) || undefined,
    toneId: Number(metadata.toneId ?? metadata.tone_id ?? target.toneId ?? 0) || undefined,
    modelUrl: String(metadata.modelUrl ?? metadata.model_url ?? target.modelUrl ?? ""),
    sourceUrl: String(metadata.sourceUrl ?? metadata.source_url ?? target.sourceUrl ?? ""),
    license: String(metadata.license ?? metadata.license_name ?? target.license ?? ""),
    creator: String(metadata.creator ?? metadata.creator_name ?? target.creator ?? ""),
    gearType: String(metadata.gearType ?? metadata.gear_type ?? target.gearType ?? ""),
    toneTitle: String(metadata.toneTitle ?? metadata.tone_title ?? metadata.name ?? target.toneTitle ?? ""),
    architecture: metadata.architecture ?? metadata.architecture_version ?? target.architecture,
    checksum: metadata.fileSha256 ?? metadata.checksum ?? metadata.sha256 ?? target.checksum,
    assetId: metadata.assetId ?? target.assetId,
    fileSizeBytes: Number(metadata.fileSizeBytes ?? target.fileSizeBytes ?? 0) || undefined,
    originalFileName: String(metadata.originalFileName ?? target.originalFileName ?? ""),
    lastSeenMetadata: metadata.lastSeenMetadata ?? target.lastSeenMetadata,
  });
}

function savedNAMAssetKey(asset: any) {
  return `${asset?.trackId || ""}:${asset?.chain || ""}:${Number(asset?.fxIndex ?? -1)}:${asset?.slot || ""}:${asset?.compareSlot || ""}:${pathKey(asset?.path)}`;
}

function collectNAMAssetsFromPluginState(
  state: any,
  baseTarget: any,
  installedByPath: Map<string, any>,
) {
  return collectNAMProjectAssetReferences(state, baseTarget).map((asset) =>
    enrichNAMAssetTarget(asset, installedByPath.get(pathKey(asset.path))),
  );
}

function indexSavedNAMAssets(savedAssets: any[] = []) {
  const byKey = new Map<string, any>();
  const byPath = new Map<string, any>();
  for (const asset of savedAssets) {
    if (!asset?.path) continue;
    byKey.set(savedNAMAssetKey(asset), asset);
    byPath.set(pathKey(asset.path), asset);
  }
  return { byKey, byPath };
}

// Save the original IDs and checksums when an offline rack cannot answer
// getBuiltInPluginState(). Its old numeric index may now belong to a live
// processor, so use the recovery key until the original rack is restored.
function retainOfflineNAMAssets(target, slots, trackId, chain) {
  for (const slot of slots ?? []) {
    for (const asset of slot.retainedNAMAssets ?? []) {
      target.push({ ...asset, trackId, chain: chain ?? slot.chain, retainedFXKey: slot.key ?? slot.automationKey });
    }
  }
}

function matchNAMAssets(assets, paths, activeIndices, recoveryKeys, restoredIndices, offlineSlots, activeAssets) {
  for (const asset of assets) {
    const index = asset.retainedFXKey
      ? [...recoveryKeys].find(([, key]) => key === asset.retainedFXKey)?.[0]
      : activeIndices.get(asset.fxIndex);
    if (index === undefined || !isNAMRackPluginPath(paths[index])) continue;
    const { retainedFXKey, ...saved } = asset;
    const offline = offlineSlots.find(slot => slot.originalIndex === index);
    if (offline) (offline.retainedNAMAssets ??= []).push({ ...saved, fxIndex: index });
    else if (restoredIndices.has(index)) activeAssets.push({ ...saved, fxIndex: restoredIndices.get(index) });
  }
}

function addMissingNAMTarget(entries: any[], target: any) {
  const key = pathKey(target.path);
  if (!key) return;
  let entry = entries.find((candidate) => candidate.kind === "nam" && pathKey(candidate.path) === key);
  if (!entry) {
    entry = { path: target.path, kind: "nam", clipIds: [], namTargets: [] };
    entries.push(entry);
  }
  const targetKey = `${target.trackId}:${target.chain}:${target.fxIndex}:${target.slot}:${target.compareSlot || ""}`;
  if (!entry.namTargets.some((candidate: any) => `${candidate.trackId}:${candidate.chain}:${candidate.fxIndex}:${candidate.slot}:${candidate.compareSlot || ""}` === targetKey)) {
    entry.namTargets.push(target);
  }
}

async function collectRestoredMissingNAMAssets(data: any) {
  const savedAssetIndex = indexSavedNAMAssets(Array.isArray(data.namAssets) ? data.namAssets : []);
  const libraryPayload = await nativeBridge.getNAMLibrary().catch(() => ({ installed: [] }));
  const installedRecords = libraryPayload.installed || [];
  const installedByPath = buildNAMInstalledPathIndex(installedRecords);
  const targets = new Map<string, any>();

  const addTarget = (target: any) => {
    const saved = savedAssetIndex.byKey.get(savedNAMAssetKey(target)) || savedAssetIndex.byPath.get(pathKey(target.path));
    const installed = installedByPath.get(pathKey(target.path))
      || findNAMAssetByIdentity(installedRecords, saved || target);
    targets.set(savedNAMAssetKey(target), enrichNAMAssetTarget(target, installed || saved || {}));
  };

  for (const trackData of data.tracks || []) {
    for (const chainInfo of [
      { chain: "input", paths: trackData.inputFXPaths || [] },
      { chain: "track", paths: trackData.trackFXPaths || [] },
    ]) {
      for (let fxIndex = 0; fxIndex < chainInfo.paths.length; fxIndex++) {
        const pluginPath = chainInfo.paths[fxIndex];
        if (!isNAMRackPluginPath(pluginPath)) continue;
        const state = await nativeBridge.getBuiltInPluginState({
          trackId: trackData.id,
          chain: chainInfo.chain,
          fxIndex,
        }).catch(() => null);
        const assets = collectNAMAssetsFromPluginState(state, {
          trackId: trackData.id,
          trackName: trackData.name,
          chain: chainInfo.chain,
          fxIndex,
          pluginName: pluginPath,
        }, installedByPath);
        for (const asset of assets) addTarget(asset);
      }
    }
  }

  for (let fxIndex = 0; fxIndex < (data.masterFXPaths || []).length; fxIndex++) {
    const pluginPath = data.masterFXPaths[fxIndex];
    if (!isNAMRackPluginPath(pluginPath)) continue;
    const state = await nativeBridge.getBuiltInPluginState({
      trackId: "",
      chain: "master",
      fxIndex,
    }).catch(() => null);
    const assets = collectNAMAssetsFromPluginState(state, {
      trackId: "",
      trackName: "Master",
      chain: "master",
      fxIndex,
      pluginName: pluginPath,
    }, installedByPath);
    for (const asset of assets) addTarget(asset);
  }

  for (const saved of savedAssetIndex.byKey.values()) {
    addTarget(saved);
  }

  const missing: any[] = [];
  for (const target of targets.values()) {
    if (!target.path) continue;
    const exists = await nativeBridge.fileExists(target.path).catch(() => true);
    if (!exists) {
      const installedCandidate = findNAMAssetByIdentity(installedRecords, target);
      const candidatePath = String(installedCandidate?.localPath || "");
      const candidateExists = candidatePath && pathKey(candidatePath) !== pathKey(target.path)
        ? await nativeBridge.fileExists(candidatePath).catch(() => false)
        : false;
      addMissingNAMTarget(missing, candidateExists
        ? { ...target, relinkCandidatePath: candidatePath }
        : target);
    }
  }
  return missing;
}

const TRANSIENT_STATE_KEYS: ReadonlySet<string> = new Set([
  "meterLevels", "midiInputLevels", "peakLevels", "masterLevel", "automatedParamValues",
  "recordingClips", "recordingMIDIPreviews", "playStartPosition", "isPreparingToRecord",
  "selectedTrackId", "selectedTrackIds", "lastSelectedTrackId",
  "selectedClipId", "selectedClipIds", "clipboard", "midiNoteClipboard",
  "selectedAutomationTarget",
  "selectedNoteIds", "pianoRollEditCursorTime", "selectedRegionIds", "razorEdits", "timeSelection",
  "showMixer", "showSettings", "showRenderModal", "showPluginBrowser", "pluginBrowserTrackId",
  "showVirtualKeyboard", "showUndoHistory", "showCommandPalette", "showRegionMarkerManager",
  "showClipProperties", "showBigClock", "showKeyboardShortcuts", "showContextualHelp",
  "showGettingStarted", "showPreferences", "showScriptConsole", "showPianoRoll",
  "showProjectSettings", "showDynamicSplit", "showRenderQueue", "showRoutingMatrix",
  "showMediaExplorer", "showCleanProject", "showBatchConverter", "showCrossfadeEditor",
  "showThemeEditor", "showVideoWindow", "showScriptEditor", "showToolbarEditor",
  "showDDPExport", "showStepSequencer", "showClipLauncher", "showTimecodeSettings",
  "showDrumEditor", "showMediaPool", "showLoudnessMeter",
  "showPhaseCorrelation", "showProjectTemplates",
  "showRegionRenderMatrix", "showMasterTrackInTCP", "showCrosshair", "showProjectCompare",
  "projectCompareData",
  "pianoRollTrackId", "pianoRollClipId", "dynamicSplitClipId", "crossfadeEditorClipIds",
  "tempoDetectionTarget", "audioConversionJobs", "mixerHeight",
  "stepInputEnabled", "stepInputSize", "stepInputPosition",
  "launcherRuntime",
  "audioDeviceSetup", "canUndo", "canRedo",
  "isProjectLoading", "projectLoadingMessage",
  "metronomePracticeEnabled", "metronomePracticePending", "metronomePracticeError",
  "toastMessage", "toastType", "toastVisible",
  "tapTimestamps", "recentActions", "scriptConsoleOutput", "pluginABStates",
]);

export function projectJsonReplacer(key: string, value: unknown): unknown {
  if (key && TRANSIENT_STATE_KEYS.has(key)) return undefined;
  if (key === "meterLevel" || key === "peakLevel" || key === "clipping") return undefined;
  return value;
}

function sanitizeRecentProjects(projects: unknown[]): string[] {
  const seen = new Set<string>();
  const sanitized: string[] = [];
  for (const project of projects) {
    if (typeof project !== "string") continue;
    const path = project.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    sanitized.push(path);
    if (sanitized.length >= 10) break;
  }
  return sanitized;
}

function readBrowserRecentProjects(): string[] {
  try {
    const stored = localStorage.getItem("recentProjects");
    const parsed = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? sanitizeRecentProjects(parsed) : [];
  } catch {
    return [];
  }
}

function persistRecentProjects(projects: string[]) {
  const sanitized = sanitizeRecentProjects(projects);
  try {
    localStorage.setItem("recentProjects", JSON.stringify(sanitized));
  } catch {
    // Native persistence below keeps the list available across WebView origins.
  }
  nativeBridge.setRecentProjects(sanitized).catch(logBridgeError("recent projects"));
}

function normalizeAutomationWriteBehavior(value: unknown) {
  return ["latch", "overwrite", "touch-latch", "cross-over"].includes(String(value)) ? value : "touch";
}

function automationLaneReadFromLegacy(lane: any): boolean {
  if (typeof lane?.readEnabled === "boolean") return lane.readEnabled;
  if (Array.isArray(lane?.points) && lane.points.length > 0) return true;
  return lane?.mode !== "off";
}

function isLegacyPlaceholderAutomationLane(lane: any): boolean {
  return (
    (lane?.id === "vol" && lane?.param === "volume") ||
    (lane?.id === "pan" && lane?.param === "pan") ||
    (lane?.id === "master-vol" && lane?.param === "volume") ||
    (lane?.id === "master-pan" && lane?.param === "pan")
  );
}

function isRetiredNAMRackAutomationLane(lane: any): boolean {
  return isRetiredNAMRackAutomationParamId(lane?.param);
}

function hasMeaningfulAutomationLane(lane: any, ownerData: any = {}): boolean {
  if (isRetiredNAMRackAutomationLane(lane)) return false;
  const hasPoints = Array.isArray(lane?.points) && lane.points.length > 0;
  if (hasPoints) return true;
  if (Boolean(ownerData?.showAutomation) && Boolean(lane?.visible)) return true;
  return !isLegacyPlaceholderAutomationLane(lane);
}

function isNAMRackChorusRateAutomationLane(lane: any) {
  return /^builtin_(?:input|track)_\d+_chorusRateHz$/.test(String(lane?.param || ""));
}

function persistedAutomationPointId(lane: any, point: any, index: number) {
  if (typeof point?.id === "string" && point.id.length > 0) return point.id;
  const laneKey = String(lane?.id || lane?.param || "automation").replace(/[^a-zA-Z0-9_-]/g, "-");
  const time = Math.max(0, Number(point?.time) || 0);
  const value = Math.max(0, Math.min(1, Number(point?.value) || 0));
  return `project-automation-point-${laneKey}-${index}-${Math.round(time * 1_000_000)}-${Math.round(value * 1_000_000)}`;
}

function normalizeAutomationLane(lane: any, automationCurveVersion = 1) {
  const readEnabled = automationLaneReadFromLegacy(lane);
  const migrateChorusRate =
    automationCurveVersion < AUTOMATION_CURVE_VERSION
    && isNAMRackChorusRateAutomationLane(lane);
  const points = Array.isArray(lane?.points)
    ? lane.points
        .map((point: any, index: number) => ({
          id: persistedAutomationPointId(lane, point, index),
          time: Math.max(0, Number(point?.time) || 0),
          value: migrateChorusRate
            ? migrateLegacyChorusRateAutomationValue(Number(point?.value) || 0)
            : Math.max(0, Math.min(1, Number(point?.value) || 0)),
        }))
        .sort((a: any, b: any) => a.time - b.time)
    : [];
  return {
    ...lane,
    id: lane?.id || `lane_${lane?.param || "automation"}_${Date.now()}`,
    param: lane?.param || "volume",
    points,
    visible: Boolean(lane?.visible),
    mode: readEnabled ? "read" : "off",
    armed: false,
    readEnabled,
  };
}

function normalizeAutomationLanes(
  lanes: any[],
  ownerData: any = {},
  automationCurveVersion = 1,
) {
  return (Array.isArray(lanes) ? lanes : [])
    .filter((lane) => hasMeaningfulAutomationLane(lane, ownerData))
    .map((lane) => normalizeAutomationLane(lane, automationCurveVersion));
}

function resolveLoadedAutomationLaneModes(lanes: any[], readEnabled: boolean) {
  return lanes.map((lane) => ({
    ...lane,
    mode: readEnabled && lane.readEnabled ? "read" : "off",
    armed: false,
  }));
}

function deriveAutomationReadEnabled(data: any, lanes: any[]): boolean {
  if (lanes.length === 0) return false;
  if (typeof data?.automationReadEnabled === "boolean") return data.automationReadEnabled;
  if (typeof data?.automationEnabled === "boolean") return data.automationEnabled;
  if (lanes.some((lane) => lane.readEnabled || (lane.points || []).length > 0)) return true;
  return false;
}

function serializeAutomationLanesForProject(lanes: any[]) {
  return (Array.isArray(lanes) ? lanes : []).map((lane) => {
    const readEnabled = automationLaneReadFromLegacy(lane);
    const { referenceGeneration: _runtimeGeneration, ...persistentMetadata } = lane.metadata ?? {};
    return {
      ...lane,
      ...(lane.metadata ? { metadata: persistentMetadata } : {}),
      points: (Array.isArray(lane?.points) ? lane.points : []).map((point: any, index: number) => ({
        ...point,
        id: persistedAutomationPointId(lane, point, index),
      })),
      readEnabled,
      mode: readEnabled ? "read" : "off",
      armed: false,
    };
  });
}

function buildProjectResetState() {
  const freshProjectState = createFreshProjectDocumentState();
  return {
    lastTouchedAutomationParameter: null,
    masterAutomationSafeParams: [],
    masterAutomationSafeParameters: [],
    unavailableFXStages: {},
    automationTouchReturnSeconds: 0,
    automationTrimCoalesce: "manual",
    automationAutoJoinEnabled:false,
    automationJoinSession:null,
    automationRecoveryBusy: false,
    projectRestoreError: "",
    ...freshProjectState,
    showPluginBrowser: false,
    pluginBrowserTrackId: null,
    showEnvelopeManager: false,
    envelopeManagerTrackId: null,
    showChannelStripEQ: false,
    channelStripEQTrackId: null,
    showTrackRouting: false,
    trackRoutingTrackId: null,
    showPianoRoll: false,
    pianoRollTrackId: null,
    pianoRollClipId: null,
    showPitchEditor: false,
    pitchEditorTrackId: null,
    pitchEditorClipId: null,
    pitchEditorFxIndex: 0,
    showClipProperties: false,
    showDynamicSplit: false,
    dynamicSplitClipId: null,
    showCrossfadeEditor: false,
    tempoDetectionTarget: null,
    audioConversionJobs: {},
    crossfadeEditorClipIds: null,
    showClipLauncher: false,
    showStemSeparation: false,
    stemSepTrackId: null,
    stemSepClipId: null,
    stemSepClipName: "",
    stemSepClipDuration: 0,
    showAIClipGeneration: false,
    aiClipGenerationTrackId: null,
    aiClipGenerationClipId: null,
    aiClipGenerationWorkflowId: null,
    aiClipGenerationModelId: DEFAULT_AI_MUSIC_MODEL_ID,
    aiClipGenerationParams: {},
    aiClipGenerationRange: null,
    aiClipGenerationError: "",
    showProjectCompare: false,
    projectCompareData: null,
    showRegionRenderMatrix: false,
    showUnsavedChangesDialog: false,
    pendingProjectAction: null,
    pendingProjectActionLabel: "",
  };
}

function buildSerializedProjectData(
  state: any,
  serializedTracks: any[],
  masterFXPaths: string[],
  masterFXStates: string[],
  namAssets: any[] = [],
  midiLearnMappings: any[] = [],
) {
  return {
    version: "1.2.0",
    automationCurveVersion: AUTOMATION_CURVE_VERSION,
    savedAt: Date.now(),
    projectName: state.projectName,
    projectPersistentId: state.projectPersistentId,
    projectNotes: state.projectNotes,
    aiGenerationHistory: state.aiGenerationHistory,
    stemSeparations: state.stemSeparations,
    productionDocument: state.productionDocument ?? emptyProductionDocument(),
    projectSampleRate: state.projectSampleRate,
    projectAudioImportPolicy: state.projectAudioImportPolicy,
    projectBitDepth: state.projectBitDepth,
    processingPrecision: state.processingPrecision,
    tempo: state.transport.tempo,
    tempoIntent: state.transport.tempoIntent ?? "inherited",
    timeSignature: state.timeSignature,
    metronomeEnabled: state.metronomeEnabled,
    metronomeVolume: state.metronomeVolume,
    metronomeAccentBeats: state.metronomeAccentBeats,
    metronomeClickPath: state.metronomeClickPath,
    metronomeAccentPath: state.metronomeAccentPath,
    metronomeTrackId: state.metronomeTrackId,
    projectRange: state.projectRange,
    snapEnabled: state.snapEnabled,
    snapType: state.snapType,
    gridSize: state.gridSize,
    quantizePresetId: state.quantizePresetId,
    quantizePresets: state.quantizePresets,
    chordTrack: state.chordTrack, articulationMaps: state.articulationMaps, showChordTrack: state.showChordTrack,
    timingGrooves: state.timingGrooves,
    stepSequencer: state.stepSequencer, drumPatterns: state.drumPatterns,
    markers: state.markers,
    regions: state.regions,
    tempoMarkers: state.tempoMarkers,
    masterVolume: state.masterVolume,
    masterPan: state.masterPan,
    masterFinish:state.masterFinish,
    masterTrimVolumeDB: normalizeTrimDB(state.masterTrimVolumeDB),
    isMasterMuted: state.isMasterMuted,
    masterMono: state.masterMono,
    masterAutomationLanes: serializeAutomationLanesForProject(state.masterAutomationLanes),
    showMasterAutomation: state.showMasterAutomation,
    masterAutomationReadEnabled: deriveAutomationReadEnabled(
      {
        automationReadEnabled: state.masterAutomationReadEnabled,
        automationEnabled: state.masterAutomationEnabled,
      },
      state.masterAutomationLanes || [],
    ),
    masterAutomationWriteEnabled: false,
    masterAutomationTrimWriteEnabled: false,
    masterAutomationEnabled: deriveAutomationReadEnabled(
      {
        automationReadEnabled: state.masterAutomationReadEnabled,
        automationEnabled: state.masterAutomationEnabled,
      },
      state.masterAutomationLanes || [],
    ),
    automationWriteBehavior: normalizeAutomationWriteBehavior(state.automationWriteBehavior),
    automationTouchReturnSeconds: Math.max(0, Math.min(5, state.automationTouchReturnSeconds ?? 0)),
    automationTrimCoalesce: state.automationTrimCoalesce ?? "manual",
    automationAutoJoinEnabled: state.automationAutoJoinEnabled ?? false,
    masterAutomationSafeParams: state.masterAutomationSafeParams ?? [],
    masterAutomationSafeParameters: state.masterAutomationSafeParameters ?? [],
    unavailableFXStages: Object.fromEntries(Object.entries(state.unavailableFXStages ?? {}).map(([chain, slots]) =>
      [chain, slots?.map(({ retainedNAMAssets, ...slot }) => slot)])),
    suspendedMasterAutomationState: null,
    tracks: serializedTracks,
    masterFXPaths,
    masterFXStates,
    namAssets,
    midiLearnMappings,
    mixerSnapshots: state.mixerSnapshots,
    trackGroups: state.trackGroups,
    clipLauncher: state.clipLauncher,
    renderMetadata: state.renderMetadata,
    renderDialogOptions: state.renderDialogOptions,
    secondaryOutputEnabled: state.secondaryOutputEnabled,
    secondaryOutputFormat: state.secondaryOutputFormat,
    secondaryOutputBitDepth: state.secondaryOutputBitDepth,
    onlineRender: state.onlineRender,
    addToProjectAfterRender: state.addToProjectAfterRender,
    projectAuthor: state.projectAuthor,
    projectRevisionNotes: state.projectRevisionNotes,
    undoHistory: commandManager.serialize(),
  };
}

function documentFingerprint(state: any, tracks = state.tracks) {
  const document = buildSerializedProjectData(state, tracks, [], []);
  return JSON.stringify({ ...document, savedAt: 0, undoHistory: undefined }, projectJsonReplacer);
}

// A newly opened document can be clean before its first explicit Save.
// Compare only persisted data after replay. Selection and history are UI
// state, while native edits may be absent from the frontend snapshot.
export function rememberCleanProject(state: any) {
  if (!state.isModified) setProjectSavepoint(documentFingerprint(state));
}

export function modifiedAfterReplay(state: any) {
  const saved = getProjectSavepoint();
  return !saved || saved.editRevision !== getProjectEditRevision()
    || saved.fingerprint !== documentFingerprint(state);
}

// A slow read, recovery write or confirmation can outlive the decision to
// replace this document. Native edits can arrive even with the UI locked,
// and a dirty flag alone cannot distinguish two successive edits.
export function watchProjectEdits(get: GetFn, { insideCommand = false } = {}) {
  const before = get(), epoch = getProjectEpoch();
  const history = commandManager.getRevision(), edits = getProjectEditRevision();
  return () => {
    const now = get();
    // Loading UI updates replace the store but leave the immutable timeline
    // intact. Skip serializing the same clips and automation twice.
    const tracks = before.tracks === now.tracks ? [] : undefined;
    return epoch === getProjectEpoch() && before.activeTabId === now.activeTabId
      && before.projectPath === now.projectPath && before.isModified === now.isModified
      && before.pictureDialogueDraft === now.pictureDialogueDraft
      // Starting an async command itself bumps the history revision. Its
      // pending state already excludes other commands until it settles.
      && (insideCommand || history === commandManager.getRevision()) && edits === getProjectEditRevision()
      && (now === before || documentFingerprint(before, tracks) === documentFingerprint(now, tracks));
  };
}

function recordingBlocksProjectChange(get: GetFn) {
  if (!recordingInProgress(get())) return false;
  get().showToast("Stop recording and wait for the take to finish before changing or closing the project.", "info");
  return true;
}

// Loading a second copy of an inactive tab's file would prevent either tab
// from saving. Keep its in-memory edits and history when opening it again.
async function openRetainedTab(get: GetFn, path: string, options?: { bypassFX?: boolean; recoveryCopy?: boolean }) {
  if (!path || options?.recoveryCopy) return;
  const other = projectPathOwners(get, get().activeTabId);
  try {
    const id = await other.find(path);
    if (!other.current()) {
      get().showToast("The project changed while checking open files. Try opening it again.", "info");
      return false;
    }
    if (!id) return;
    if (options?.bypassFX) {
      get().showToast("Close the existing tab before reopening that project in Safe Mode.", "info");
      return false;
    }
    return get().switchProjectTab(id);
  } catch (error) {
    get().showToast(`Could not check open project files: ${String(error)}`, "error");
    return false;
  }
}

async function teardownCurrentProject(get: GetFn, set: SetFn, transaction = false) {
  const epoch = getProjectEpoch(), unchanged = watchProjectEdits(get);
  const blocker = () => {
    if (!unchanged()) return { location: "Project", phase: "remove", detail: "The project changed. Review your edits and try again." };
    if (recordingInProgress(get())) return { location: "Recording", phase: "remove", detail: "wait for the take to finish" };
  };
  if (!await get().cancelAutomationPreview()) return [{ location: "Automation Preview", phase: "remove", detail: "temporary values could not be restored" }];
  const beforeReset = blocker();
  if (beforeReset) return [beforeReset];
  const retiredDocumentId = getRecoveryDocumentId();
  await nativeBridge.resetClipLauncher();
  const abortReset = (issue: NAMProjectStateIssue) => {
    // The native grid was retired, but the document and its slots are still
    // live. Ask ClipLauncherSync to prepare them again under a fresh revision.
    if (epoch === getProjectEpoch()) set(state => ({
      launcherRuntime: { ...emptyLauncherRuntime(), retry: state.launcherRuntime.retry + 1 },
    }));
    return [issue];
  };
  const afterReset = blocker();
  if (afterReset) return abortReset(afterReset);
  get().closeAudioWarpEditor();
  const freshProjectState = createFreshProjectDocumentState();
  const removalIssues: NAMProjectStateIssue[] = [];
  await get().stop();
  // Stop the session-only clock before changing any routing or removing FX.
  // A failed native stop must not be hidden by replacing the frontend state.
  if (!await get().setMetronomePracticeEnabled(false)) {
    return abortReset({ phase: "remove", location: "Metronome", detail: "could not stop click-only playback" });
  }
  const editorsClosed=await nativeBridge.closeAllPluginWindows().catch(() => false);
  if(transaction&&!editorsClosed)return abortReset({location:"Plugin editors",phase:"remove",detail:"could not close the previous project's editors"});
  // A final plugin edit can arrive while playback or its editor is stopping.
  // Retire the document only when we are ready to remove its native graph.
  const beforeRemoval = blocker();
  if (beforeRemoval) return abortReset(beforeRemoval);
  advanceProjectEpoch();
  for (const lane of get().masterAutomationLanes) {
    await nativeBridge.setAutomationMode("master", lane.param, "off");
    await nativeBridge.clearAutomation("master", lane.param);
  }

  const currentMasterFX = await nativeBridge.getMasterFX().catch((error) => {
    removalIssues.push({
      phase: "remove",
      location: "Master FX",
      detail: `could not inspect the current chain (${String(error)})`,
    });
    return null;
  });
  if (currentMasterFX) {
    for (let index = currentMasterFX.length - 1; index >= 0; index--) {
      const plugin = currentMasterFX[index];
      const removed = await nativeBridge.removeMasterFX(plugin.index).catch(() => false);
      if (!removed) {
        removalIssues.push({
          phase: "remove",
          location: `Master FX ${plugin.name || plugin.pluginPath || plugin.index}`,
          detail: "native removal failed",
        });
      }
    }

    const remainingMasterFX = await nativeBridge.getMasterFX().catch(() => currentMasterFX);
    for (const plugin of remainingMasterFX) {
      const location = `Master FX ${plugin.name || plugin.pluginPath || plugin.index}`;
      if (!removalIssues.some((issue) => issue.location === location)) {
        removalIssues.push({
          phase: "remove",
          location,
          detail: "remained in the native chain after project reset",
        });
      }
    }
  }

  if (removalIssues.length > 0) {
    return removalIssues;
  }

  if (typeof get().closePitchEditor === "function")
    get().closePitchEditor();
  usePitchEditorStore.getState().close();
  if (typeof get().closePianoRoll === "function")
    get().closePianoRoll();
  if (typeof get().closePluginBrowser === "function")
    get().closePluginBrowser();
  if (typeof get().closeEnvelopeManager === "function")
    get().closeEnvelopeManager();
  if (typeof get().closeChannelStripEQ === "function")
    get().closeChannelStripEQ();
  if (typeof get().closeTrackRouting === "function")
    get().closeTrackRouting();
  if (typeof get().closeStemSeparation === "function")
    get().closeStemSeparation();
  if (typeof get().closeDynamicSplit === "function")
    get().closeDynamicSplit();
  if (typeof get().closeCrossfadeEditor === "function")
    get().closeCrossfadeEditor();

  await resetSyncCache();

  const tracks = [...get().tracks];
  for (let i = tracks.length - 1; i >= 0; i--) {
    if (!await nativeBridge.removeTrack(tracks[i].id)) {
      removalIssues.push({ phase: "remove", location: tracks[i].name, detail: "native track removal failed" });
      return removalIssues;
    }
    set({ tracks: get().tracks.filter(track => track.id !== tracks[i].id) });
  }

  set({ ...buildProjectResetState(), ...(transaction ? { isProjectLoading: true, projectLoadingMessage: "Restoring session..." } : {}) });
  if (!transaction) await nativeBridge.dismissProjectRecovery(retiredDocumentId, true).catch(logBridgeError("sync"));
  await nativeBridge.setProcessingPrecision(freshProjectState.processingPrecision).catch(logBridgeError("sync"));
  await nativeBridge.setTempo(freshProjectState.transport.tempo).catch(logBridgeError("sync"));
  await nativeBridge.setTimeSignature(
    freshProjectState.timeSignature.numerator,
    freshProjectState.timeSignature.denominator,
  ).catch(logBridgeError("sync"));
  await nativeBridge.setMetronomeEnabled(false).catch(logBridgeError("sync"));
  await nativeBridge.resetMetronomeSounds().catch(logBridgeError("sync"));
  await nativeBridge.setMetronomeAccentBeats(freshProjectState.metronomeAccentBeats).catch(logBridgeError("sync"));
  await nativeBridge.setMetronomeVolume(freshProjectState.metronomeVolume).catch(logBridgeError("sync"));
  await nativeBridge.setMasterVolume(freshProjectState.masterVolume).catch(logBridgeError("sync"));
  await nativeBridge.setAutomationTrimValue("master", 0).catch(logBridgeError("sync"));
  await nativeBridge.setMasterMute(false).catch(logBridgeError("sync"));
  await nativeBridge.setStudioFinish([]);
  await nativeBridge.setMasterPan(freshProjectState.masterPan).catch(logBridgeError("sync"));
  await nativeBridge.setMasterMono(Boolean(freshProjectState.masterMono)).catch(logBridgeError("sync"));
  await nativeBridge.setMIDILearnMappings([]).catch(logBridgeError("sync"));
  syncTempoMarkersToBackend([]);
  for (const lane of freshProjectState.masterAutomationLanes) {
    syncAutomationLaneToBackend("master", lane);
  }
  if (!transaction) commandManager.clear();
  return removalIssues;
}

// Ordinary New and Open share a destructive reset. Once graph removal starts,
// even a rejected native call can leave the remaining tracks or FX incomplete.
// Protect the last saved file and recovery copy until a successful reset.
async function resetCurrentProject(get: GetFn, set: SetFn) {
  const epoch = getProjectEpoch();
  let detail: string;
  try {
    const issues = await teardownCurrentProject(get, set);
    if (!issues.length) return true;
    detail = issues.slice(0, 3).map(issue => `${issue.location}: ${issue.detail}`).join("; ");
  } catch (error) {
    detail = String(error);
  }
  let message = `Could not reset project. ${detail}`;
  if (epoch !== getProjectEpoch()) {
    message += " Reopen the saved project or recovery copy before saving.";
    set({ projectRestoreError: message });
  }
  console.error("[newProject]", message);
  get().showToast(message, "error");
  return false;
}

async function performPendingProjectAction(action: any, get: GetFn) {
  if (!action) return false;
  if (get().pictureDialogueDraft?.lines.length) {
    const unchanged = watchProjectEdits(get);
    if (!await get().confirmPictureDraftLoss([get().activeTabId])) return false;
    if (!unchanged()) {
      get().showToast("The project changed during confirmation. Review the edits and try again.", "info");
      return false;
    }
  }
  if (recordingBlocksProjectChange(get)) return false;

  switch (action.type) {
    case "newProject":
    case "closeProject":
      return Boolean(await get().newProject());
    case "openProject":
      return await get().loadProject(action.path, action.options);
    case "quit":
      await nativeBridge.quitApplication();
      return true;
    case "loadStarterContent":
      return await get().loadStarterContent(action.id);
    case "loadTemplate": {
      const index = action.template ? get().projectTemplates.indexOf(action.template) : action.index;
      if (index < 0) { get().showToast("The selected template is no longer available. Choose it again.", "error"); return false; }
      return await get().loadTemplate(index);
    }
    default:
      return false;
  }
}

async function verifyAndRepairLoadedMIDISync(get: GetFn) {
  const midiTracks = get().tracks.filter((track: any) =>
    track.type === "midi" || track.type === "instrument" || (track.midiClips || []).length > 0,
  );
  if (midiTracks.length === 0) return;

  const diagnostics = await nativeBridge.getMidiDiagnostics().catch(() => null);
  const diagnosticTracks = new Map<string, any>();
  for (const track of diagnostics?.tracks || []) {
    if (track?.trackId) diagnosticTracks.set(track.trackId, track);
  }

  const mismatches: Array<{ trackId: string; expectedClips: number; expectedEvents: number; actualClips: number; actualEvents: number }> = [];
  for (const track of midiTracks) {
    const serialized = serializeMIDIClipsForBackend(track.midiClips || [], track.midiEffects || []);
    const expectedClips = serialized.length;
    const expectedEvents = serialized.reduce((sum: number, clip: any) => sum + (clip.events?.length || 0), 0);
    const actual = diagnosticTracks.get(track.id);
    const actualClips = Number(actual?.scheduledMIDIClipCount ?? 0);
    const actualEvents = Number(actual?.scheduledMIDIEventCount ?? 0);

    if (expectedClips !== actualClips || expectedEvents !== actualEvents) {
      mismatches.push({ trackId: track.id, expectedClips, expectedEvents, actualClips, actualEvents });
      await syncTrackMIDIClipsToBackend(track.id, track.midiClips || [], track.midiEffects || []).catch(logBridgeError("midi load repair"));
    }
  }

  if (mismatches.length > 0) {
    console.warn("[loadProject] MIDI backend schedule mismatch repaired", mismatches);
    await nativeBridge.panicMIDI().catch(() => false);
    get().showToast(`Re-synced ${mismatches.length} MIDI track${mismatches.length === 1 ? "" : "s"} after load`, "success");
  }
}


export async function captureSerializedProject(state: any, strict = false) {
      const namLibraryPayload = await nativeBridge.getNAMLibrary().catch(() => ({ installed: [] }));
      const namInstalledByPath = buildNAMInstalledPathIndex(namLibraryPayload.installed || []);

      // 1. Serialize Tracks with Plugin States
      const serializedTrackResults = await Promise.all(
        state.tracks.map(async (track) => {
          const inputFXStates: string[] = [];
          const trackNAMAssets: any[] = [];

          const inputFXList = await nativeBridge.getTrackInputFX(track.id);
          const inputFXTypes = inputFXList.map(item => item.type || "plugin");
          const inputFXPaths: string[] = [];
          for (let i = 0; i < inputFXList.length; i++) {
            const item = inputFXList[i];
            if (!item.pluginPath) throw new Error(`Cannot save input FX ${i + 1} on ${track.name}: missing plugin identity`);
            inputFXPaths.push(item.pluginPath);
            const fxState = await nativeBridge.getPluginState(track.id, i, true);
            inputFXStates.push(fxState || "");
            if (isNAMRackPluginPath(item.pluginPath)) {
              const builtInState = await nativeBridge.getBuiltInPluginState({ trackId: track.id, chain: "input", fxIndex: i }).catch(() => null);
              trackNAMAssets.push(...collectNAMAssetsFromPluginState(builtInState, {
                trackId: track.id,
                trackName: track.name,
                chain: "input",
                fxIndex: i,
                pluginName: item.pluginPath,
              }, namInstalledByPath));
            }
          }

          const trackFXSidechains: string[] = [];
          const trackFXStates: string[] = [];
          const trackFXPaths: string[] = [];
          const trackFXList = await nativeBridge.getTrackFX(track.id);
          const trackFXTypes = trackFXList.map(item => item.type || "plugin");
          for (let i = 0; i < trackFXList.length; i++) {
            const item = trackFXList[i];
            if (!item.pluginPath) throw new Error(`Cannot save track FX ${i + 1} on ${track.name}: missing plugin identity`);
            trackFXPaths.push(item.pluginPath);
            const fxState = await nativeBridge.getPluginState(track.id, i, false);
            trackFXStates.push(fxState || "");
            trackFXSidechains.push(await nativeBridge.getSidechainSource(track.id, i));
            if (isNAMRackPluginPath(item.pluginPath)) {
              const builtInState = await nativeBridge.getBuiltInPluginState({ trackId: track.id, chain: "track", fxIndex: i }).catch(() => null);
              trackNAMAssets.push(...collectNAMAssetsFromPluginState(builtInState, {
                trackId: track.id,
                trackName: track.name,
                chain: "track",
                fxIndex: i,
                pluginName: item.pluginPath,
              }, namInstalledByPath));
            }
          }

          // Safe Mode and a failed instrument load leave no native instance to
          // query. Keep its patch in the original fields for older readers.
          const offlineInstrument = track.instrumentPlugin ? undefined : track.unavailableInstrument;
          const instrumentState = track.instrumentPlugin
            ? await nativeBridge.getInstrumentState(track.id)
            : offlineInstrument?.state ?? "";
          const trackAutomationReadEnabled = deriveAutomationReadEnabled(track, track.automationLanes || []);

          const automationSafeParameters = [];
          const safeSchemas = new Map<string, Awaited<ReturnType<typeof nativeBridge.getPluginParameters>>>();
          for (const param of track.automationSafeParams ?? []) {
            const address = /^(builtin|plugin)_(input|track|instrument)_(\d+)_(.+)$/.exec(param);
            if (!address) continue;
            const input = address[2] === "input", index = address[2] === "instrument" ? -1 : Number(address[3]);
            const expected = index === -1 ? track.instrumentPlugin || (address[1] === "builtin" && ["instrument", "midi"].includes(track.type)) : (input ? inputFXList : trackFXList)[index];
            if (!expected) throw new Error(`Cannot save Automation Safe control ${param}: its FX is unavailable`);
            const schemaKey = `${address[2]}:${index}`;
            if (!safeSchemas.has(schemaKey)) safeSchemas.set(schemaKey, await nativeBridge.getPluginParameters(track.id, index, input));
            const parameter = resolveSavedSafeParameter({ param }, safeSchemas.get(schemaKey)!);
            if (!parameter) throw new Error(`Cannot save Automation Safe control ${param}: its parameter is unavailable`);
            const { referenceGeneration: _generation, ...metadata } = automationParameterMetadata(parameter);
            automationSafeParameters.push({ param, metadata });
          }
          if (automationSafeParameters.length) {
            for (const [input, expected] of [[true, inputFXList], [false, trackFXList]] as const) {
              const current = await (input ? nativeBridge.getTrackInputFX(track.id) : nativeBridge.getTrackFX(track.id));
              if (current.length !== expected.length || expected.some((item, index) => item.instanceId
                ? item.instanceId !== current[index]?.instanceId : item.pluginPath !== current[index]?.pluginPath))
                throw new Error("The FX chain changed while saving Automation Safe controls. Save again after the edit finishes.");
            }
          }

          // Never write a document whose FX counts the project reader would
          // reject on the next Open, including Save As and recovery copies.
          if (inputFXPaths.length > 256 || trackFXPaths.length > 256 || (track.unavailableFX?.length ?? 0) > 512)
            throw new Error(`Cannot save ${track.name}: too many FX slots for the project format`);
          const serializedTrack = {
            ...track,
            id: track.id,
            name: track.name,
            color: track.color,
            type: offlineInstrument?.savedTrackType ?? track.type,
            inputType: track.inputType,
            inputStartChannel: track.inputStartChannel,
            inputChannelCount: track.inputChannelCount,
            volumeDB: track.volumeDB,
            sends: (track.sends ?? []).map(send => ({ ...send, sourceChannel: send.sourceChannel ?? 0 })),
            masterSendEnabled: track.masterSendEnabled !== false,
            phaseInverted: !!track.phaseInverted,
            stereoWidth: track.stereoWidth ?? 100,
            outputStartChannel: track.outputStartChannel ?? 0,
            outputChannelCount: track.outputChannelCount ?? 2,
            playbackOffsetMs: track.playbackOffsetMs ?? 0,
            trackChannelCount: track.trackChannelCount ?? 2,
            pan: track.pan,
            notes: track.notes,
            waveformZoom: track.waveformZoom,
            spectralView: track.spectralView,
            isFolder: track.isFolder,
            parentFolderId: track.parentFolderId,
            folderCollapsed: track.folderCollapsed,
            takes: track.takes,
            takeComps: track.takeComps,
            takeLaneClipId: track.takeLaneClipId,
            activeTakeIndex: track.activeTakeIndex,
            recordSafe: track.recordSafe,
            muted: track.muted,
            soloed: track.soloed,
            soloSafe: !!track.soloSafe,
            armed: track.armed,
            monitorEnabled: track.previewMonitorActive ? false : track.monitorEnabled,
            monitorAutoOff: track.armed && track.monitorAutoOff ? true : undefined,
            inputChannel: track.inputChannel,
            clips: track.clips,
            midiClips: track.midiClips,
            articulationMapId: track.articulationMapId,
            midiEffects: track.midiEffects || [],
            midiInputDevice: track.midiInputDevice,
            midiChannel: track.midiChannel,
            midiOutputDevice: track.midiOutputDevice,
            midiOutputMergeKeys: Boolean(track.midiOutputMergeKeys),
            midiPitchBendRangeUp: track.midiPitchBendRangeUp ?? 2,
            midiPitchBendRangeDown: track.midiPitchBendRangeDown ?? track.midiPitchBendRangeUp ?? 2,
            midiPitchBendRangeLinked: track.midiPitchBendRangeLinked ?? true,
            samplerSamplePath: track.samplerSamplePath,
            samplerRootNote: track.samplerRootNote ?? 60,
            samplerSourceType: track.samplerSourceType,
            builtInInstrument: track.builtInInstrument,
            icon: track.icon,
            aiMusicModelId: track.aiMusicModelId,
            aiWorkflow: track.aiWorkflow,
            aiWorkflowParams: track.aiWorkflowParams,
            inputFXBypassed: inputFXList.map(item => !!item.bypassed),
            inputFXForceFloat: inputFXList.map(item => item.precisionOverride === "float32"),
            trackFXBypassed: trackFXList.map(item => !!item.bypassed),
            trackFXForceFloat: trackFXList.map(item => item.precisionOverride === "float32"),
            inputFXPaths,
            inputFXTypes,
            inputFXStates,
            trackFXPaths,
            trackFXTypes,
            trackFXStates,
            trackFXSidechains,
            instrumentPlugin: track.instrumentPlugin || offlineInstrument?.pluginPath,
            instrumentPrecisionOverride: offlineInstrument?.precisionOverride ?? track.instrumentPrecisionOverride,
            instrumentState,
            automationLanes: serializeAutomationLanesForProject(track.automationLanes),
            automationSafeParams: [...(track.automationSafeParams ?? []), ...(offlineInstrument?.safeParams ?? [])],
            automationSafeParameters: [...automationSafeParameters, ...(offlineInstrument?.safeParameters ?? [])],
            unavailableFX: (track.unavailableFX ?? []).map(({ retainedNAMAssets, ...slot }) => slot),
            showAutomation: Boolean(track.showAutomation),
            automationReadEnabled: trackAutomationReadEnabled,
            automationWriteEnabled: false,
            automationTrimWriteEnabled: false,
            trimVolumeDB: normalizeTrimDB(track.trimVolumeDB),
            automationEnabled: trackAutomationReadEnabled,
            suspendedAutomationState: null,
          };

          validateUnavailableFXSlots(serializedTrack);
          delete serializedTrack.previewMonitorActive;
          delete serializedTrack.unavailableInstrument;
          return { track: serializedTrack, namAssets: trackNAMAssets };
        }),
      );
      const serializedTracks = serializedTrackResults.map((result) => result.track);
      const rawNAMAssets = serializedTrackResults.flatMap((result) => result.namAssets);

      // 2. Master Bus FX serialization
      const masterFXPaths: string[] = [];
      const masterFXStates: string[] = [];
      try {
        const masterFXList = await nativeBridge.getMasterFX();
        for (let i = 0; i < masterFXList.length; i++) {
          const path = masterFXList[i].pluginPath || masterFXList[i].name;
          masterFXPaths.push(path || "");
          const fxState = await nativeBridge.getMasterPluginState(i);
          masterFXStates.push(fxState || "");
          if (isNAMRackPluginPath(path)) {
            const builtInState = await nativeBridge.getBuiltInPluginState({
              trackId: "",
              chain: "master",
              fxIndex: i,
            }).catch(() => null);
            rawNAMAssets.push(...collectNAMAssetsFromPluginState(builtInState, {
              trackId: "",
              trackName: "Master",
              chain: "master",
              fxIndex: i,
              pluginName: path,
            }, namInstalledByPath));
          }
        }
      } catch (e) {
        if (strict) throw e;
        console.warn("[saveProject] Failed to serialize master FX:", e);
      }

      const inspectionByPath = new Map<string, Promise<any>>();
      const namAssets = await Promise.all(rawNAMAssets.map(async (asset) => {
        const identified = withStableNAMAssetIdentity(asset);
        const key = pathKey(asset.path);
        if (!inspectionByPath.has(key)) {
          inspectionByPath.set(key, nativeBridge.inspectNAMAsset(asset.path).catch(() => null));
        }
        const inspection = await inspectionByPath.get(key);
        if (!inspection?.success) return identified;
        return withStableNAMAssetIdentity({
          ...identified,
          checksum: inspection.checksum,
          assetId: inspection.assetId,
          fileSizeBytes: inspection.fileSizeBytes,
          originalFileName: inspection.fileName,
        });
      }));
      for (const track of state.tracks) retainOfflineNAMAssets(namAssets, track.unavailableFX, track.id);
      retainOfflineNAMAssets(namAssets, state.unavailableFXStages?.master, "", "master");
      // A failed snapshot must not overwrite the last save with an empty CC map.
      const activeMIDILearnMappings = await nativeBridge.getMIDILearnMappings();
      const midiParameters = new Map();
      const midiLearnMappings = await Promise.all(activeMIDILearnMappings.map(async mapping => {
        const key = `${mapping.trackId}:${mapping.chainType}:${mapping.pluginIndex}`;
        if (!midiParameters.has(key)) midiParameters.set(key,
          nativeBridge.getPluginParameters(mapping.trackId, mapping.pluginIndex, mapping.chainType === "input"));
        const parameters = await midiParameters.get(key);
        return savedMIDILearnMapping(mapping, resolveSavedMIDILearnParameter(mapping, parameters));
      }));

      const projectData = buildSerializedProjectData(
        state,
        serializedTracks,
        masterFXPaths,
        masterFXStates,
        namAssets,
        midiLearnMappings,
      );
      // Optional fields preserve old-project compatibility and slot identities.
      const [masterFXStageState, monitorFXStageState] = await Promise.all([
        nativeBridge.getFXStageState("master"), nativeBridge.getFXStageState("monitor"),
      ]);
      if (masterFXStageState) projectData.masterFXStageState = masterFXStageState;
      if (monitorFXStageState) projectData.monitorFXStageState = monitorFXStageState;
      const stageSafeParameters = [];
      for (const chain of ["master", "monitor"]) {
        const safe = (state.masterAutomationSafeParams ?? []).filter(param => savedAutomationAddress(param)?.chain === chain);
        if (!safe.length) continue;
        const slots = await (chain === "master" ? nativeBridge.getMasterFX() : nativeBridge.getMonitoringFX());
        const schemas = await Promise.all(slots.map(slot => nativeBridge.getPluginParameters(chain, slot.index, false)));
        for (const param of safe) {
          const address = savedAutomationAddress(param);
          const schema = schemas.find(parameters => parameters.some(parameter => parameter.automationId?.startsWith(address.prefix)));
          const parameter = schema && resolveSavedSafeParameter({ param }, schema);
          if (!parameter) {
            const retained = state.masterAutomationSafeParameters?.find(entry => entry.param === param);
            if (state.unavailableFXStages?.[chain]?.length && retained) { stageSafeParameters.push(retained); continue; }
            throw new Error(`Cannot save Automation Safe control ${param}: its stage parameter is unavailable`);
          }
          const { referenceGeneration: _generation, ...metadata } = automationParameterMetadata(parameter);
          stageSafeParameters.push({ param, metadata });
        }
        const current = await nativeBridge.getFXStageState(chain);
        const expected = chain === "master" ? masterFXStageState : monitorFXStageState;
        const identities = items => items?.map(item => [item.automationKey, item.pluginPath, item.type]);
        if (JSON.stringify(identities(current)) !== JSON.stringify(identities(expected)))
          throw new Error("The FX stage changed while saving Automation Safe controls. Save again after the edit finishes.");
      }
      projectData.masterAutomationSafeParameters = stageSafeParameters;

  return projectData;
}

type PendingInputs = Map<string, { name: string; armed: boolean; monitorEnabled: boolean; monitorAutoOff: boolean }>;

// Both switches can admit live audio or MIDI. Keep them off until the entire
// graph is ready, including downstream sends, monitor FX and NAM resources.
async function restoreProjectInputs(bridge: typeof nativeBridge, inputs: PendingInputs, activation: number) {
  const disable: Array<() => Promise<boolean>> = [];
  try {
    for (const [id, track] of inputs) {
      if (activation !== getProjectActivation()) return;
      if (track.monitorAutoOff) {
        disable.push(() => bridge.setTrackInputMonitoring(id, false, false));
        if (!await bridge.setTrackInputMonitoring(id, false, true))
          throw new Error(`${track.name}: could not suppress automatic input monitoring`);
      }
      if (track.monitorEnabled) {
        disable.push(() => bridge.setTrackInputMonitoring(id, false));
        if (!await bridge.setTrackInputMonitoring(id, true))
          throw new Error(`${track.name}: input monitoring was rejected`);
      }
      if (track.armed) {
        if (activation !== getProjectActivation()) return;
        disable.push(() => bridge.setTrackRecordArm(id, false));
        if (!await bridge.setTrackRecordArm(id, true))
          throw new Error(`${track.name}: record arm was rejected`);
      }
    }
    return "";
  } catch (error) {
    // A replacement document may already have reused the same track IDs.
    if (activation !== getProjectActivation()) return;
    // An exception can arrive after a switch changed. Reset every attempted
    // switch, even if another reset fails, before reporting a partial restore.
    const results = await Promise.allSettled(disable.map(async reset => reset()));
    if (results.some(result => result.status === "rejected" || !result.value))
      throw new Error(`Could not confirm that live inputs were disabled after ${String(error)}`);
    return String(error);
  }
}

// Ports are shared. Preserve named requests (including disconnected devices
// the native host can watch), then include available ports for live omni tracks.
async function restoreProjectMIDIPorts(
  bridge: typeof nativeBridge, tracks: Track[], inputs: PendingInputs, activation: number,
) {
  const ports = new Set<string>();
  const livePorts = new Set<string>();
  let allInputs = false;
  for (const track of tracks) {
    const live = inputs.has(track.id);
    if (track.midiInputDevice) {
      ports.add(track.midiInputDevice);
      if (live) livePorts.add(track.midiInputDevice);
    } else if (live && (track.type === "midi" || track.type === "instrument" || track.inputType === "midi")) {
      allInputs = true;
    }
  }
  let warning = "";
  if (allInputs) {
    if (activation !== getProjectActivation()) return "";
    const devices = await bridge.getMIDIInputDevices().catch(logBridgeError("restore MIDI inputs"));
    if (activation !== getProjectActivation()) return "";
    if (!Array.isArray(devices) || !devices.every(name => typeof name === "string" && name)) {
      warning = "Could not check MIDI inputs. Check the input meter before recording.";
    } else {
      for (const name of devices) {
        ports.add(name);
        livePorts.add(name);
      }
      if (!devices.length) warning = "No MIDI inputs found. The virtual keyboard still works.";
    }
  }
  const unavailable: string[] = [];
  for (const name of ports) {
    if (activation !== getProjectActivation()) return "";
    const opened = await bridge.openMIDIDevice(name).catch(logBridgeError("restore MIDI input"));
    if (!opened && livePorts.has(name)) unavailable.push(name);
  }
  return unavailable.length ? `MIDI input unavailable: ${unavailable.join(", ")}. Check the connection before recording.` : warning;
}

export async function applyProjectDocument(json: string, path: string, options: any, get: GetFn, set: SetFn) {
  const bypassFX = options?.bypassFX ?? false, recoveryCopy = options?.recoveryCopy ?? false;
  let resetEpoch: number | undefined;
  const nativeFailures: string[] = [];
  const bridge = options?.transaction ? new Proxy(nativeBridge, { get(target, key) {
    const value = Reflect.get(target, key);
    if (typeof value !== "function") return value;
    return async (...args: any[]) => {
      try {
        const result = await value.apply(target, args);
        if ((result === false || (key === "addTrack" && !result)) && /^(add|set|remove|bypass|restore|loadInstrument)/.test(String(key))) {
          throw new Error(`${String(key)} was rejected`);
        }
        return result;
      } catch (error) { nativeFailures.push(`${String(key)}: ${String(error)}`); throw error; }
    };
  } }) : nativeBridge;
      try {
        const data = parseValidatedProject(json);
        if(data.mediaRelinks!==undefined){
          const media=restoreCollectedMediaDocument({tracks:data.tracks.map(track=>({...createDefaultTrack(track.id,track.name,track.color,track.type),...track})),
            clipLauncher:parseLauncherDocument(data.clipLauncher||createFreshProjectDocumentState().clipLauncher,data.tracks),
            metronomeClickPath:data.metronomeClickPath||"",metronomeAccentPath:data.metronomeAccentPath||"",aiGenerationHistory:data.aiGenerationHistory,stemSeparations:data.stemSeparations,productionDocument:data.productionDocument},data.mediaRelinks);
          Object.assign(data,media);delete data.mediaRelinks;
        }
        const namProjectStateIssues: NAMProjectStateIssue[] = [];
        const pluginRestoreIssues: string[] = [];
        const routingIssues: string[] = [];
        const recordNAMProjectStateIssue = (
          phase: NAMProjectStateIssue["phase"],
          location: string,
          detail: string,
        ) => {
          namProjectStateIssues.push({ phase, location, detail });
          console.error(`[loadProject] NAM ${phase} failure at ${location}: ${detail}`);
        };
        console.log(`[DEBUG LOAD] Parsed project. ${data.tracks?.length || 0} tracks.`);
        for (const t of data.tracks || []) {
          console.log(`[DEBUG LOAD] Saved track "${t.name}": inputFXPaths=${JSON.stringify(t.inputFXPaths || [])}, trackFXPaths=${JSON.stringify(t.trackFXPaths || [])}, inputFXStates=${(t.inputFXStates || []).length} states, trackFXStates=${(t.trackFXStates || []).length} states`);
        }
        if (data.masterFXPaths) {
          console.log(`[DEBUG LOAD] Saved masterFXPaths=${JSON.stringify(data.masterFXPaths)}`);
        }

        set({ projectLoadingMessage: "Resetting current project..." });
        await new Promise((r) => setTimeout(r, 0));

        if (options?.canReplace && !options.canReplace())
          throw new Error("The project changed while opening. Review your edits and try again.");
        resetEpoch = getProjectEpoch();
        const issues = options?.transaction ? await teardownCurrentProject(get, set, true) : undefined;
        if (issues?.length && options.projectTab && resetEpoch === getProjectEpoch())
          throw new Error(issues[0].detail);
        const resetSucceeded = issues ? issues.length === 0 : await resetCurrentProject(get, set);
        if (!resetSucceeded) {
          set({ isProjectLoading: false, projectLoadingMessage: "" });
          return false;
        }
        const activation = getProjectActivation();
        const freshProjectState = createFreshProjectDocumentState();
        const loadedTempo = data.tempo || 120;
        const loadedTimeSignature = data.timeSignature || freshProjectState.timeSignature;
        const loadedMasterVolume = data.masterVolume ?? 1.0;
        const loadedMasterPan = data.masterPan ?? 0.0;
        if(data.masterFinish!==undefined) checkFinish(data.masterFinish);
        for (const track of data.tracks || []) if (track.assistedMix !== undefined) checkAssistedMix(track.assistedMix);
        if (Array.isArray(data.mixerSnapshots)) for (const snapshot of data.mixerSnapshots) {
          if (snapshot?.masterFinish != null) checkFinish(snapshot.masterFinish);
          if (Array.isArray(snapshot?.tracks)) for (const row of snapshot.tracks)
            if (row.assistedMix != null) checkAssistedMix(row.assistedMix);
        }
        const loadedProcessingPrecision =
          data.processingPrecision || freshProjectState.processingPrecision;
        const loadedMetronomeVolume = data.metronomeVolume ?? freshProjectState.metronomeVolume;
        const loadedMetronomeAccentBeats =
          Array.isArray(data.metronomeAccentBeats) && data.metronomeAccentBeats.length > 0
            ? data.metronomeAccentBeats
            : freshProjectState.metronomeAccentBeats;
        const loadedMasterAutomationLanesRaw =
          Array.isArray(data.masterAutomationLanes) && data.masterAutomationLanes.length > 0
            ? data.masterAutomationLanes
            : freshProjectState.masterAutomationLanes;
        const loadedMasterAutomationLanesNormalized = normalizeAutomationLanes(
          loadedMasterAutomationLanesRaw,
          { showAutomation: Boolean(data.showMasterAutomation) },
          Number(data.automationCurveVersion) || 1,
        );
        const loadedMasterAutomationRead = deriveAutomationReadEnabled(
          {
            automationReadEnabled: data.masterAutomationReadEnabled,
            automationEnabled: data.masterAutomationEnabled,
          },
          loadedMasterAutomationLanesNormalized,
        );
        const loadedMasterAutomationLanes = resolveLoadedAutomationLaneModes(
          loadedMasterAutomationLanesNormalized,
          loadedMasterAutomationRead,
        );
        const loadedAutomationWriteBehavior = normalizeAutomationWriteBehavior(data.automationWriteBehavior);
        const loadedRenderMetadata = {
          ...freshProjectState.renderMetadata,
          ...(data.renderMetadata || {}),
        };
        const loadedRenderDialogOptions = {
          ...freshProjectState.renderDialogOptions,
          ...(data.renderDialogOptions || {}),
        };
        const loadedClipLauncher = parseLauncherDocument(data.clipLauncher || freshProjectState.clipLauncher, data.tracks);
        const loadedQuantizePresets = Array.isArray(data.quantizePresets) && data.quantizePresets.length > 0
          ? data.quantizePresets
          : [...FACTORY_QUANTIZE_PRESETS];
        const loadedQuantizePresetId = loadedQuantizePresets.some((preset) => preset.id === data.quantizePresetId)
          ? data.quantizePresetId
          : "factory-1/16";

        await bridge.setProcessingPrecision(loadedProcessingPrecision).catch(logBridgeError("sync"));
        await bridge.setTempo(loadedTempo).catch(logBridgeError("sync"));
        await bridge.setTimeSignature(
          loadedTimeSignature.numerator,
          loadedTimeSignature.denominator,
        ).catch(logBridgeError("sync"));
        await bridge.setMetronomeAccentBeats(loadedMetronomeAccentBeats).catch(logBridgeError("sync"));
        await bridge.setMetronomeVolume(loadedMetronomeVolume).catch(logBridgeError("sync"));
        const restoredClicks = await restoreMetronomeProjectSounds(data);
        await bridge.setMetronomeEnabled(Boolean(data.metronomeEnabled)).catch(logBridgeError("sync"));
        if (!await bridge.setMasterVolume(loadedMasterVolume).catch(logBridgeError("sync")))
          routingIssues.push("Master volume could not be restored");
        if(!await bridge.setStudioFinish(finishParameters(data.masterFinish,loadedTempo))) throw Error("Cannot restore master processing.");
        await bridge.setMasterPan(loadedMasterPan).catch(logBridgeError("sync"));
        await bridge.setAutomationTrimValue("master", normalizeTrimDB(data.masterTrimVolumeDB)).catch(logBridgeError("sync"));
        await bridge.setMasterMono(Boolean(data.masterMono)).catch(logBridgeError("sync"));

        set({
          projectName: data.projectName || "Untitled Project",
          projectPersistentId: typeof data.projectPersistentId === "string" && /^[a-f0-9-]{36}$/i.test(data.projectPersistentId)
            ? data.projectPersistentId : freshProjectState.projectPersistentId,
          projectNotes: data.projectNotes || "",
          aiGenerationHistory: restoreAIHistory(data.aiGenerationHistory),
          stemSeparations: parseStemHistory(data.stemSeparations, true),
          productionDocument: parseProductionDocument(data.productionDocument),
          projectSampleRate: data.projectSampleRate || 44100,
          projectAudioImportPolicy: data.projectAudioImportPolicy === "project-rate-copy" ? "project-rate-copy" : "preserve",
          projectBitDepth: data.projectBitDepth || 24,
          processingPrecision: loadedProcessingPrecision,
          projectAuthor: data.projectAuthor || "",
          projectRevisionNotes: data.projectRevisionNotes || [],
          transport: { ...freshProjectState.transport, tempo: loadedTempo,
            tempoIntent: isTempoIntent(data.tempoIntent) ? data.tempoIntent : "inherited" },
          timeSignature: loadedTimeSignature,
          metronomeEnabled: Boolean(data.metronomeEnabled),
          metronomeVolume: loadedMetronomeVolume,
          metronomeAccentBeats: loadedMetronomeAccentBeats,
          metronomeClickPath: restoredClicks.metronomeClickPath,
          metronomeAccentPath: restoredClicks.metronomeAccentPath,
          metronomeTrackId: data.metronomeTrackId ?? null,
          projectRange: data.projectRange || freshProjectState.projectRange,
          snapEnabled: typeof data.snapEnabled === "boolean" ? data.snapEnabled : freshProjectState.snapEnabled,
          snapType: SNAP_TYPE_OPTIONS.some(option => option.value === data.snapType) ? data.snapType : freshProjectState.snapType,
          gridSize: SAVED_GRID_VALUES.has(data.gridSize) ? data.gridSize : freshProjectState.gridSize,
          quantizePresetId: loadedQuantizePresetId,
          quantizePresets: loadedQuantizePresets,
            chordTrack: data.chordTrack || createChordTrack(), articulationMaps: data.articulationMaps || [], showChordTrack: data.showChordTrack !== false,
            timingGrooves: data.timingGrooves || [],
            stepSequencer: data.stepSequencer ? { ...parseDrumPattern(data.stepSequencer), selectedPitch: 0, selectedStep: 0 } : createStepSequencer(),
            drumPatterns: data.drumPatterns || [],
          markers: Array.isArray(data.markers) ? data.markers : freshProjectState.markers,
          regions: Array.isArray(data.regions) ? data.regions : freshProjectState.regions,
          tempoMarkers: Array.isArray(data.tempoMarkers) ? data.tempoMarkers : freshProjectState.tempoMarkers,
          masterVolume: loadedMasterVolume,
          masterPan: loadedMasterPan,
          masterFinish:data.masterFinish,
          masterTrimVolumeDB: normalizeTrimDB(data.masterTrimVolumeDB),
          automationTrimLiveValues: {},
          automationPreviewSession: null,
          automationCapturedPreview: null,
          isMasterMuted: Boolean(data.isMasterMuted),
          masterMono: Boolean(data.masterMono),
          masterAutomationLanes: loadedMasterAutomationLanes,
          showMasterAutomation: Boolean(data.showMasterAutomation),
          masterAutomationReadEnabled: loadedMasterAutomationRead,
          masterAutomationWriteEnabled: false,
          masterAutomationTrimWriteEnabled: false,
          masterAutomationEnabled: loadedMasterAutomationRead,
          automationWriteBehavior: loadedAutomationWriteBehavior,
          automationTouchReturnSeconds: Math.max(0, Math.min(5, Number(data.automationTouchReturnSeconds) || 0)),
          automationTrimCoalesce: ["after-pass","on-exit"].includes(data.automationTrimCoalesce) ? data.automationTrimCoalesce : "manual",
          automationAutoJoinEnabled:data.automationAutoJoinEnabled === true,
          masterAutomationSafeParams: Array.isArray(data.masterAutomationSafeParams) ? data.masterAutomationSafeParams.filter(param => typeof param === "string") : [],
          masterAutomationSafeParameters: normalizeSavedSafeParameters(data.masterAutomationSafeParameters),
          // Suspension is an in-session editing state. Never carry its saved
          // owner/lane snapshot into a newly loaded project.
          suspendedMasterAutomationState: null,
          mixerSnapshots: Array.isArray(data.mixerSnapshots) ? data.mixerSnapshots : [],
          trackGroups: Array.isArray(data.trackGroups) ? data.trackGroups : [],
          clipLauncher: loadedClipLauncher,
          renderMetadata: loadedRenderMetadata,
          renderDialogOptions: loadedRenderDialogOptions,
          secondaryOutputEnabled: Boolean(data.secondaryOutputEnabled),
          secondaryOutputFormat:
            data.secondaryOutputFormat || freshProjectState.secondaryOutputFormat,
          secondaryOutputBitDepth:
            data.secondaryOutputBitDepth ?? freshProjectState.secondaryOutputBitDepth,
          onlineRender: Boolean(data.onlineRender),
          addToProjectAfterRender: Boolean(data.addToProjectAfterRender),
        });
        if (restoredClicks.warnings.length > 0)
          get().showToast(restoredClicks.warnings.join(" "), "warning");
        syncTempoMarkersToBackend(
          Array.isArray(data.tempoMarkers) ? data.tempoMarkers : [],
        );
        if (!await bridge.setMasterMute(Boolean(data.isMasterMuted)).catch(logBridgeError("sync")))
          routingIssues.push("Master mute could not be restored");

        const pendingSidechains: Array<{ trackId: string; fxIndex: number; sourceTrackId: string }> = [];
        const namCheck = { tracks: [], masterFXPaths: [], namAssets: [] };
        const savedNAMByTrack = new Map();
        for (const asset of Array.isArray(data.namAssets) ? data.namAssets : []) {
          if (!asset?.path) continue;
          const owner = asset.trackId ?? "";
          if (!savedNAMByTrack.has(owner)) savedNAMByTrack.set(owner, []);
          savedNAMByTrack.get(owner).push(asset);
        }
        const pendingInputs: PendingInputs = new Map();
        const restoredMIDILearnMappings = [];
        const savedMIDILearnMappings = normalizeSavedMIDILearnMappings(data.midiLearnMappings);
        const totalTracks = data.tracks.length;
        let lastTrackLoadYield = performance.now();
        for (let ti = 0; ti < totalTracks; ti++) {
          const trackData = prepareUnavailableFXForLoad(data.tracks[ti]);
          const armed = trackData.armed === true && !trackData.recordSafe;
          const monitorEnabled = trackData.monitorEnabled === true;
          const monitorAutoOff = armed && trackData.type === "audio" && trackData.monitorAutoOff === true;
          if (armed || monitorEnabled)
            pendingInputs.set(trackData.id, { name: trackData.name, armed, monitorEnabled, monitorAutoOff });
          // Neither the rollback placeholder nor the staged track should
          // advertise live inputs before the native host has accepted them.
          trackData.armed = false;
          trackData.monitorEnabled = false;
          trackData.monitorAutoOff = false;
          delete trackData.previewMonitorActive;
          const plannedMIDILearnMappings = savedMIDILearnMappings.filter(mapping => mapping.trackId === trackData.id).flatMap(mapping => {
            const index = trackData.liveIndices[mapping.chainType].get(mapping.pluginIndex);
            return index === undefined ? [] : [{ ...mapping, pluginIndex: index }];
          });
          for (const slot of trackData.unavailableFX ?? []) {
            const index = [...trackData.recoveryKeys[slot.chain]].find(([, key]) => key === slot.key)?.[0];
            if (index !== undefined) plannedMIDILearnMappings.push(...(slot.midiLearnMappings ?? [])
              .filter(mapping => mapping.trackId === trackData.id && mapping.chainType === slot.chain)
              .map(mapping => ({ ...mapping, pluginIndex: index })));
          }
          const unavailableFX = [];
          // Reserve both chains up front, including slots later in the load order.
          const usedFXKeys = new Set((trackData.unavailableFX ?? []).map(slot => slot.key));
          const restoredParameters = { input: new Map(), track: new Map() };
          const verifyParameters = async (chain, originalIndex, index) => {
            const candidates = (trackData.automationLanes ?? []).filter(lane => new RegExp(`^(builtin|plugin)_${chain}_${originalIndex}_`).test(lane.param));
            const midiCandidates = plannedMIDILearnMappings.filter(mapping => mapping.chainType === chain && mapping.pluginIndex === originalIndex);
            const safeCandidates = (trackData.automationSafeParameters ?? []).filter(entry => new RegExp(`^(builtin|plugin)_${chain}_${originalIndex}_`).test(entry.param));
            if (!candidates.length && !midiCandidates.length && !safeCandidates.length) return true;
            const parameters = await bridge.getPluginParameters(trackData.id, index, chain === "input");
            restoredParameters[chain].set(originalIndex, parameters);
            if (!safeCandidates.every(entry => resolveSavedSafeParameter(entry, parameters))) return false;
            if (!trackData.recoveryKeys[chain].has(originalIndex)) return true;
            return midiCandidates.every(mapping => resolveSavedMIDILearnParameter(mapping, parameters)) && candidates.every(lane => {
              const parameter = resolveSavedPluginParameter(lane, parameters);
              return parameter && compatibleAutomationMetadata(lane.metadata, automationParameterMetadata(parameter));
            });
          };
          const retainUnavailableFX = (chain, index, pluginPath) => {
            const input = chain === "input";
            const key = trackData.recoveryKeys[chain].get(index) ?? reserveUnavailableFXKey(usedFXKeys, chain, index, pluginPath);
            const existing = trackData.unavailableFX?.find(slot => slot.key === key);
            unavailableFX.push({ key, chain, pluginPath, originalIndex: index,
              pluginType: (input ? trackData.inputFXTypes : trackData.trackFXTypes)?.[index] || (isBuiltInPluginPath(pluginPath) ? "builtin" : /\.jsfx$/i.test(pluginPath) ? "jsfx" : "plugin"),
              state: (input ? trackData.inputFXStates : trackData.trackFXStates)?.[index] ?? existing?.state ?? "",
              sidechain: input ? "" : trackData.trackFXSidechains?.[index] ?? existing?.sidechain ?? "",
              bypassed: (input ? trackData.inputFXBypassed : trackData.trackFXBypassed)[index],
              forceFloat: (input ? trackData.inputFXForceFloat : trackData.trackFXForceFloat)[index],
              safeParams: (trackData.automationSafeParams ?? []).filter(param => new RegExp(`^(builtin|plugin)_${chain}_${index}_`).test(param)),
              safeParameters: (trackData.automationSafeParameters ?? []).filter(entry => new RegExp(`^(builtin|plugin)_${chain}_${index}_`).test(entry.param)),
              midiLearnMappings: plannedMIDILearnMappings.filter(mapping => mapping.chainType === chain && mapping.pluginIndex === index),
            });
            return key;
          };
          set({ projectLoadingMessage: `Loading track ${ti + 1}/${totalTracks}: ${trackData.name}` });
          await new Promise((r) => setTimeout(r, 0));

          console.log("Loading track:", trackData.name, trackData.id);

          try {
            // The native host promotes MIDI to Instrument on a successful
            // load. Starting an absent plug-in as Instrument instead would
            // unexpectedly play the default synth, including in Safe Mode.
            const restoredTrackType = trackData.type === "instrument" && trackData.instrumentPlugin
              && !trackData.samplerSamplePath && !trackData.builtInInstrument ? "midi" : trackData.type || "audio";
            if (!await bridge.addTrack(trackData.id, restoredTrackType)) throw new Error(`Could not create track ${trackData.name}`);
            // A rollback must also see tracks whose FX/properties fail before
            // normal frontend publication at the end of this iteration.
            if (options?.transaction) set(state => ({ tracks: [...state.tracks, { ...createDefaultTrack(trackData.id, trackData.name, trackData.color, restoredTrackType), ...trackData }] }));
            await bridge.setTrackType(trackData.id, restoredTrackType).catch(logBridgeError("sync"));
            if (!await bridge.setTrackVolume(trackData.id, trackData.volumeDB))
              routingIssues.push(`${trackData.name}: volume could not be restored`);
            await bridge.setTrackPan(trackData.id, trackData.pan);
            if (trackData.assistedMix?.strip && !await bridge.setAssistedStrip(trackData.id, stripParameters(trackData.assistedMix.strip)))
              throw new Error(`Could not restore channel processing on ${trackData.name}`);
            await bridge.setAutomationTrimValue(trackData.id, normalizeTrimDB(trackData.trimVolumeDB));
            if (trackData.frozen === true && trackData.freezeCaptureStage === "postInsert"
                && !await bridge.setTrackFreezePlayback(trackData.id, true))
              throw new Error(`Could not restore frozen playback on ${trackData.name}`);
            // Set the track's channel layout before preparing its FX processors.
            routingIssues.push(...await restoreProjectRouting([trackData]));

            if (trackData.muted && !await bridge.setTrackMute(trackData.id, true))
              routingIssues.push(`${trackData.name}: mute could not be restored`);
            await bridge.setTrackSoloSafe(trackData.id, !!trackData.soloSafe);
            await bridge.setTrackRecordSafe(trackData.id, !!trackData.recordSafe);
            if (trackData.soloed)
              await bridge.setTrackSolo(trackData.id, true);
            const inputStartCh = trackData.inputStartChannel ?? 0;
            const inputChCount = trackData.inputChannelCount ?? 2;
            if (!await bridge.setTrackInputChannels(
              trackData.id,
              inputStartCh,
              inputChCount,
            )) throw new Error(`Could not restore input channels on ${trackData.name}`);

            if (
              trackData.type === "midi" ||
              trackData.type === "instrument" ||
              trackData.inputType === "midi" ||
              trackData.midiInputDevice
            ) {
              const routed = await bridge.setTrackMIDIInput(
                trackData.id,
                trackData.midiInputDevice || "",
                trackData.midiChannel ?? 0,
              ).catch(logBridgeError("sync"));
              if (!routed && nativeBridge.hasNativeBackend())
                routingIssues.push(`${trackData.name}: MIDI input could not be restored`);
            }

            await bridge.setTrackMIDIOutputMergeKeys(trackData.id, Boolean(trackData.midiOutputMergeKeys)).catch(logBridgeError("sync"));
            if (trackData.midiOutputDevice) {
              await bridge.setTrackMIDIOutput(trackData.id, trackData.midiOutputDevice)
                .catch(logBridgeError("sync"));
            }

            let restoredInstrumentPlugin: string | undefined;
            if (!bypassFX && trackData.instrumentPlugin) {
              set({ projectLoadingMessage: `Restoring instrument for ${trackData.name}...` });
              await new Promise((r) => setTimeout(r, 0));
              const success = await bridge.loadInstrument(trackData.id, trackData.instrumentPlugin);
              console.log(`[DEBUG LOAD]   loadInstrument result: ${success}`);
              if (success) {
                const restored = !trackData.instrumentState
                  || await bridge.setInstrumentState(trackData.id, trackData.instrumentState).catch(() => false);
                if (restored && (trackData.instrumentPrecisionOverride !== "float32"
                  || await bridge.setInstrumentPrecisionOverride(trackData.id, "float32"))) {
                  restoredInstrumentPlugin = trackData.instrumentPlugin;
                } else {
                  if (!await bridge.removeInstrument(trackData.id)) throw new Error("Could not roll back rejected instrument state");
                  pluginRestoreIssues.push(`${trackData.name}: instrument state or precision could not be restored; original data retained`);
                }
              } else {
                pluginRestoreIssues.push(`${trackData.name}: ${trackData.instrumentPlugin} could not be loaded; original data retained`);
              }
            }

            if (trackData.clips) {
              for (const clip of trackData.clips) {
                if (clip.filePath && !clip.muted) {
                  const published=await nativeBridge.addPlaybackClip(
                    trackData.id,
                    clip.filePath,
                    clip.startTime,
                    clip.duration,
                    clip.offset || 0,
                    clip.volumeDB || 0,
                    clip.fadeIn || 0,
                    clip.fadeOut || 0,
                    clip.id,
                    clip.pitchCorrectionSourceFilePath,
                    clip.pitchCorrectionSourceOffset,
                    clip.fadeInShape ?? 0,
                    clip.fadeOutShape ?? 0,
                  );
                  if(published===false){
                    if(await bridge.fileExists(clip.filePath)){
                      const issue=`${trackData.name}: audio could not be read from ${clip.filePath}`;
                      if(options?.transaction)throw new Error(issue);
                      nativeFailures.push(issue);
                    }else{
                      const remembered=await bridge.addPlaybackClipsBatch([{
                        trackId:trackData.id,clipId:clip.id,filePath:clip.filePath,startTime:clip.startTime,duration:clip.duration,
                        offset:clip.offset||0,volumeDB:clip.volumeDB||0,fadeIn:clip.fadeIn||0,fadeOut:clip.fadeOut||0,
                        fadeInCurve:clip.fadeInShape??0,fadeOutCurve:clip.fadeOutShape??0,missingProjectMedia:true,
                      }]);
                      if(!remembered)throw new Error(`Could not retain the missing audio clip on ${trackData.name}.`);
                    }
                  }
                  const envelope = getClipPlaybackGainEnvelope(clip);
                  if (envelope.length) await bridge.setClipGainEnvelope(trackData.id, clip.id, envelope);
                }
              }
            }

            console.log(`[DEBUG LOAD] Track "${trackData.name}" FX data from file: bypassFX=${bypassFX}, inputFXPaths=${JSON.stringify(trackData.inputFXPaths || "MISSING")}, trackFXPaths=${JSON.stringify(trackData.trackFXPaths || "MISSING")}`);
            let inputFxRestored = 0;
            const restoredInputIndices = new Map<number, number>();
            const restoredTrackIndices = new Map<number, number>();
            if (!bypassFX && trackData.inputFXPaths && trackData.inputFXPaths.length > 0) {
              set({ projectLoadingMessage: `Restoring input FX for ${trackData.name}...` });
              await new Promise((r) => setTimeout(r, 0));
              for (let i = 0; i < trackData.inputFXPaths.length; i++) {
                console.log(`[DEBUG LOAD]   Restoring input FX[${i}]: "${trackData.inputFXPaths[i]}"`);
                const fxPath = trackData.inputFXPaths[i];
                const isNAMRack = isNAMRackPluginPath(fxPath);
                const restoredFxIndex = inputFxRestored;
                const success = await (
                  isBuiltInPluginPath(fxPath)
                    ? bridge.addTrackBuiltInFX(trackData.id, fxPath, true)
                    : trackData.inputFXTypes?.[i] === "jsfx" || /\.jsfx$/i.test(fxPath)
                      ? bridge.addTrackJSFX(trackData.id, fxPath, true)
                    : bridge.addTrackInputFX(trackData.id, fxPath, false)
                ).catch((error) => {
                  if (isNAMRack) {
                    recordNAMProjectStateIssue(
                      "add",
                      `${trackData.name} / Input FX ${i + 1}`,
                      `${fxPath} threw while being added (${String(error)})`,
                    );
                  }
                  return false;
                });
                console.log(`[DEBUG LOAD]   addInputFX result: ${success}`);
                if (!success) retainUnavailableFX("input", i, fxPath);
                if (!isNAMRack && !success) pluginRestoreIssues.push(`${trackData.name} / Input FX ${i + 1}: ${fxPath} could not be loaded`);
                if (success) {
                  restoredInputIndices.set(i, restoredFxIndex);
                  if (trackData.inputFXStates && trackData.inputFXStates[i]) {
                    const stateResult = await bridge
                      .setPluginState(trackData.id, restoredFxIndex, true, trackData.inputFXStates[i])
                      .catch(() => false);
                    console.log(`[DEBUG LOAD]   setPluginState(input) result: ${stateResult}`);
                    if (!stateResult) {
                      if (isNAMRack) recordNAMProjectStateIssue("restore", `${trackData.name} / Input FX ${i + 1}`, `${fxPath} was added, but its saved NAM state was rejected`);
                      retainUnavailableFX("input", i, fxPath);
                      restoredInputIndices.delete(i);
                      if (!await bridge.removeTrackInputFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back rejected input FX recovery");
                      pluginRestoreIssues.push(`${trackData.name} / Input FX ${i + 1}: ${fxPath} state could not be restored; original data retained`);
                      continue;
                    }

                  }
                  if (!await verifyParameters("input", i, restoredFxIndex)) {
                    retainUnavailableFX("input", i, fxPath); restoredInputIndices.delete(i);
                    if (!await bridge.removeTrackInputFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back incompatible input FX recovery");
                    pluginRestoreIssues.push(`${trackData.name} / Input FX ${i + 1}: saved automation parameters changed; original data retained`);
                    continue;
                  }
                  if ((trackData.inputFXBypassed[i] && !await bridge.bypassTrackInputFX(trackData.id, restoredFxIndex, true))
                    || (trackData.inputFXForceFloat[i] && !await bridge.setTrackPluginPrecisionOverride(trackData.id, restoredFxIndex, true, "float32"))) {
                    retainUnavailableFX("input", i, fxPath); restoredInputIndices.delete(i);
                    if (!await bridge.removeTrackInputFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back input FX settings");
                    pluginRestoreIssues.push(`${trackData.name} / Input FX ${i + 1}: bypass or precision could not be restored; original data retained`);
                    continue;
                  }
                  inputFxRestored++;
                } else if (isNAMRack && !namProjectStateIssues.some((issue) =>
                  issue.phase === "add" && issue.location === `${trackData.name} / Input FX ${i + 1}`)) {
                  recordNAMProjectStateIssue(
                    "add",
                    `${trackData.name} / Input FX ${i + 1}`,
                    `${fxPath} could not be added`,
                  );
                }
              }
            }

            let trackFxRestored = 0;
            let restoredBuiltInInstrumentFX = false;
            if (!bypassFX && trackData.trackFXPaths && trackData.trackFXPaths.length > 0) {
              set({ projectLoadingMessage: `Restoring track FX for ${trackData.name}...` });
              await new Promise((r) => setTimeout(r, 0));
              for (let i = 0; i < trackData.trackFXPaths.length; i++) {
                console.log(`[DEBUG LOAD]   Restoring track FX[${i}]: "${trackData.trackFXPaths[i]}"`);
                const fxPath = trackData.trackFXPaths[i];
                const isNAMRack = isNAMRackPluginPath(fxPath);
                const restoredFxIndex = trackFxRestored;
                restoredBuiltInInstrumentFX = restoredBuiltInInstrumentFX || isBuiltInInstrumentPluginPath(fxPath);
                const success = await (
                  isBuiltInPluginPath(fxPath)
                    ? bridge.addTrackBuiltInFX(trackData.id, fxPath, false)
                    : trackData.trackFXTypes?.[i] === "jsfx" || /\.jsfx$/i.test(fxPath)
                      ? bridge.addTrackJSFX(trackData.id, fxPath, false)
                    : bridge.addTrackFX(trackData.id, fxPath, false)
                ).catch((error) => {
                  if (isNAMRack) {
                    recordNAMProjectStateIssue(
                      "add",
                      `${trackData.name} / Track FX ${i + 1}`,
                      `${fxPath} threw while being added (${String(error)})`,
                    );
                  }
                  return false;
                });
                console.log(`[DEBUG LOAD]   addTrackFX result: ${success}`);
                if (!success) retainUnavailableFX("track", i, fxPath);
                if (!isNAMRack && !success) pluginRestoreIssues.push(`${trackData.name} / Track FX ${i + 1}: ${fxPath} could not be loaded`);
                if (success) {
                  restoredTrackIndices.set(i, restoredFxIndex);
                  if (trackData.trackFXStates && trackData.trackFXStates[i]) {
                    const stateResult = await bridge
                      .setPluginState(trackData.id, restoredFxIndex, false, trackData.trackFXStates[i])
                      .catch(() => false);
                    console.log(`[DEBUG LOAD]   setPluginState(track) result: ${stateResult}`);
                    if (!stateResult) {
                      if (isNAMRack) recordNAMProjectStateIssue("restore", `${trackData.name} / Track FX ${i + 1}`, `${fxPath} was added, but its saved NAM state was rejected`);
                      retainUnavailableFX("track", i, fxPath);
                      restoredTrackIndices.delete(i);
                      if (!await bridge.removeTrackFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back rejected track FX recovery");
                      pluginRestoreIssues.push(`${trackData.name} / Track FX ${i + 1}: ${fxPath} state could not be restored; original data retained`);
                      continue;
                    }

                  }
                  if (!await verifyParameters("track", i, restoredFxIndex)) {
                    retainUnavailableFX("track", i, fxPath); restoredTrackIndices.delete(i);
                    if (!await bridge.removeTrackFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back incompatible track FX recovery");
                    pluginRestoreIssues.push(`${trackData.name} / Track FX ${i + 1}: saved automation parameters changed; original data retained`);
                    continue;
                  }
                  if ((trackData.trackFXBypassed[i] && !await bridge.bypassTrackFX(trackData.id, restoredFxIndex, true))
                    || (trackData.trackFXForceFloat[i] && !await bridge.setTrackPluginPrecisionOverride(trackData.id, restoredFxIndex, false, "float32"))) {
                    retainUnavailableFX("track", i, fxPath); restoredTrackIndices.delete(i);
                    if (!await bridge.removeTrackFX(trackData.id, restoredFxIndex)) throw new Error("Could not roll back track FX settings");
                    pluginRestoreIssues.push(`${trackData.name} / Track FX ${i + 1}: bypass or precision could not be restored; original data retained`);
                    continue;
                  }
                  const sourceTrackId = trackData.trackFXSidechains?.[i];
                  if (typeof sourceTrackId === "string" && sourceTrackId)
                    pendingSidechains.push({ trackId: trackData.id, fxIndex: restoredFxIndex, sourceTrackId });
                  trackFxRestored++;
                } else if (isNAMRack && !namProjectStateIssues.some((issue) =>
                  issue.phase === "add" && issue.location === `${trackData.name} / Track FX ${i + 1}`)) {
                  recordNAMProjectStateIssue(
                    "add",
                    `${trackData.name} / Track FX ${i + 1}`,
                    `${fxPath} could not be added`,
                  );
                }
              }
            }

            if (restoredBuiltInInstrumentFX) {
              await bridge.setTrackType(trackData.id, "instrument").catch(logBridgeError("built-in instrument type restore"));
            }

            if (bypassFX) for (const chain of ["input", "track"]) {
              const paths = chain === "input" ? trackData.inputFXPaths : trackData.trackFXPaths;
              (paths ?? []).forEach((path, index) => retainUnavailableFX(chain, index, path));
            }
            const trackAssets = savedNAMByTrack.get(trackData.id) ?? [];
            for (const chain of ["input", "track"]) {
              const paths = chain === "input" ? trackData.inputFXPaths : trackData.trackFXPaths;
              matchNAMAssets(trackAssets.filter(asset => asset.chain === chain), paths, trackData.liveIndices[chain],
                trackData.recoveryKeys[chain], chain === "input" ? restoredInputIndices : restoredTrackIndices,
                unavailableFX.filter(slot => slot.chain === chain), namCheck.namAssets);
            }
            namCheck.tracks.push({ id: trackData.id, name: trackData.name,
              inputFXPaths: [...restoredInputIndices.keys()].map(index => trackData.inputFXPaths[index]),
              trackFXPaths: [...restoredTrackIndices.keys()].map(index => trackData.trackFXPaths[index]) });
            for (const mapping of plannedMIDILearnMappings) {
              const index = (mapping.chainType === "input" ? restoredInputIndices : restoredTrackIndices).get(mapping.pluginIndex);
              if (index === undefined) continue;
              const parameters = restoredParameters[mapping.chainType].get(mapping.pluginIndex) ?? [];
              const parameter = resolveSavedMIDILearnParameter(mapping, parameters);
              if (parameter) restoredMIDILearnMappings.push({ ...mapping, pluginIndex: index, paramIndex: parameter.index });
              else pluginRestoreIssues.push(`${trackData.name}: MIDI CC ${mapping.ccNumber} parameter is unavailable; relearn this control`);
            }

            console.log(`[DEBUG LOAD] Track "${trackData.name}" restored ${inputFxRestored} input FX and ${trackFxRestored} track FX`);

            const restoredMidiClips = (trackData.midiClips || []).map((clip: any) =>
              normalizeMIDIClipLoopLength(clip),
            );
            const instrumentSafe = (trackData.automationSafeParams ?? []).filter(param => savedAutomationAddress(param)?.chain === "instrument");
            // Never remap an unavailable vendor instrument's controls onto
            // unrelated controls exposed by the fallback synth.
            const unavailableInstrument = trackData.instrumentPlugin && !restoredInstrumentPlugin ? {
              pluginPath: trackData.instrumentPlugin,
              state: trackData.instrumentState ?? "",
              savedTrackType: trackData.type,
              precisionOverride: trackData.instrumentPrecisionOverride === "float32" ? "float32" : undefined,
              safeParams: instrumentSafe,
              safeParameters: trackData.automationSafeParameters.filter(entry => savedAutomationAddress(entry.param)?.chain === "instrument"),
            } : undefined;
            const needsInstrumentSchema = instrumentSafe.length || (trackData.automationLanes ?? []).some(lane => savedAutomationAddress(lane.param)?.chain === "instrument");
            let samplerLoaded = false;
            if (trackData.samplerSamplePath) {
              samplerLoaded = await bridge.setTrackSamplerSample(trackData.id, trackData.samplerSamplePath, trackData.samplerRootNote ?? 60)
                .catch(logBridgeError("sampler load"));
            } else if (trackData.type === "instrument" && trackData.builtInInstrument) {
              const modeMap = { synth: 0, piano: 1, drums: 2 };
              await bridge.setBuiltInPluginParam({ trackId: trackData.id, chain: "instrument", fxIndex: -1 },
                "instrumentMode", modeMap[trackData.builtInInstrument] ?? 0).catch(logBridgeError("built-in instrument load"));
            }
            const instrumentParameters = !unavailableInstrument && (restoredInstrumentPlugin || ["instrument", "midi"].includes(trackData.type)) && needsInstrumentSchema
              ? await bridge.getPluginParameters(trackData.id, -1, false) : undefined;
            if (instrumentParameters) for (const kind of ["plugin", "builtin"])
              registerPluginParameterManifest(trackData.id, `${kind}_instrument_0_`, instrumentParameters, restoredInstrumentPlugin);
            if (!unavailableInstrument && instrumentSafe.some(param => !instrumentParameters || !resolveSavedSafeParameter(
              trackData.automationSafeParameters?.find(entry => entry.param === param) ?? { param,
                metadata: trackData.automationLanes?.find(lane => lane.param === param)?.metadata }, instrumentParameters)))
              throw new Error(`${trackData.name}: the saved instrument Automation Safe control is unavailable or changed meaning. Restore the compatible instrument before saving.`);
            const normalizedAutomationLanes = normalizeAutomationLanes(
              trackData.automationLanes || [],
              trackData,
              Number(data.automationCurveVersion) || 1,
            ).map(lane => {
              if (savedAutomationAddress(lane.param)?.chain === "instrument") {
                if (instrumentParameters) return validatePluginAutomationLane(trackData.id, lane);
                return { ...lane, param: `unavailable_parameter:${lane.param}`, unavailableParameter: {
                  param: lane.param, pluginPath: trackData.instrumentPlugin ?? "", parameterOnly: true } };
              }
              const address = /^(builtin|plugin)_(input|track)_(\d+)_(.+)$/.exec(lane.param);
              if (!address) return lane;
              const mapping = address[2] === "input" ? restoredInputIndices : restoredTrackIndices;
              const originalIndex = Number(address[3]);
              const restoredIndex = mapping.get(originalIndex);
              if (restoredIndex !== undefined) {
                const parameters = restoredParameters[address[2]].get(originalIndex);
                const parameter = parameters && resolveSavedPluginParameter(lane, parameters);
                const bound = { ...lane, param: `${address[1]}_${address[2]}_${restoredIndex}_${parameter && address[1] === "plugin" ? parameter.index : address[4]}`,
                  ...(lane.unavailableParameter ? { unavailableParameter: undefined, label: (recoveredAutomationLabel(lane) ?? lane.metadata?.name ?? lane.param).replace(/ \(parameter unavailable\)$/, "") } : {}) };
                if (parameters) {
                  const prefix = `${address[1]}_${address[2]}_${restoredIndex}_`;
                  const path = (address[2] === "input" ? trackData.inputFXPaths : trackData.trackFXPaths)?.[originalIndex] ?? "";
                  registerPluginParameterManifest(trackData.id, prefix, parameters, path);
                  return validatePluginAutomationLane(trackData.id, bound);
                }
                return bound;
              }
              const pluginPath = (address[2] === "input" ? trackData.inputFXPaths : trackData.trackFXPaths)?.[originalIndex] ?? "";
              return { ...lane, param: `unavailable:${lane.param}:${encodeURIComponent(pluginPath)}`,
                label: `${recoveredAutomationLabel(lane) || lane.metadata?.name || lane.param} (FX unavailable)`,
                unavailableParameter: { param: lane.param, pluginPath,
                  fxKey: unavailableFX.find(slot => slot.chain === address[2] && slot.originalIndex === originalIndex)?.key,
                  safe: (trackData.automationSafeParams ?? []).includes(lane.param) } };
            });
            const restoredSafeParams = (Array.isArray(trackData.automationSafeParams) ? trackData.automationSafeParams : [])
              .filter(param => typeof param === "string").flatMap(param => {
                const instrumentAddress = savedAutomationAddress(param);
                if (instrumentAddress?.chain === "instrument") {
                  if (unavailableInstrument) return [];
                  const parameter = resolveSavedSafeParameter(trackData.automationSafeParameters?.find(entry => entry.param === param)
                    ?? { param, metadata: trackData.automationLanes?.find(lane => lane.param === param)?.metadata }, instrumentParameters);
                  return [parameter.automationId ?? `${instrumentAddress.prefix}${instrumentAddress.kind === "builtin" ? parameter.paramId : parameter.index}`];
                }
                const address = /^(builtin|plugin)_(input|track)_(\d+)_(.+)$/.exec(param);
                if (!address) return [param];
                const index = (address[2] === "input" ? restoredInputIndices : restoredTrackIndices).get(Number(address[3]));
                if (index === undefined) return [];
                const contract = trackData.automationSafeParameters?.find(entry => entry.param === param);
                const parameters = restoredParameters[address[2]].get(Number(address[3]));
                const parameter = parameters && resolveSavedSafeParameter(contract ?? { param }, parameters);
                return [`${address[1]}_${address[2]}_${index}_${parameter && address[1] === "plugin" ? parameter.index : address[4]}`];
              });
            const automationReadEnabled = deriveAutomationReadEnabled(trackData, normalizedAutomationLanes);
            const restoredAutomationLanes = resolveLoadedAutomationLaneModes(
              normalizedAutomationLanes,
              automationReadEnabled,
            );

            const aiMusicModelId = trackData.type === "ai"
              ? resolveAiMusicModelId(trackData.aiMusicModelId)
              : trackData.aiMusicModelId;
            const aiWorkflowId = trackData.type === "ai"
              ? (
                  normalizeWorkflowId(trackData.aiWorkflow)
                  ?? getDefaultWorkflowForModel(aiMusicModelId, "ai-track").id
                )
              : trackData.aiWorkflow;

            const frontendTrack: Track = {
              ...createDefaultTrack(trackData.id, trackData.name, trackData.color, trackData.type),
              ...trackData,
              type: restoredInstrumentPlugin || restoredBuiltInInstrumentFX ? "instrument" : restoredTrackType,
              aiMusicModelId,
              aiWorkflow:
                trackData.type === "ai"
                  ? aiWorkflowId
                  : trackData.aiWorkflow,
              aiWorkflowParams:
                trackData.type === "ai"
                  ? normalizeWorkflowParams(
                      aiWorkflowId,
                      trackData.aiWorkflowParams || getDefaultWorkflowParams(aiWorkflowId, aiMusicModelId),
                      aiMusicModelId,
                    )
                  : trackData.aiWorkflowParams,
              aiGenerationState:
                trackData.type === "ai"
                  ? "idle"
                  : trackData.aiGenerationState,
              aiGenerationProgress:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationProgress,
              aiGenerationError:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationError,
              aiGenerationPhase:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationPhase,
              aiGenerationMessage:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationMessage,
              aiGenerationBackend:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationBackend,
              aiGenerationElapsedMs:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationElapsedMs,
              aiGenerationHeartbeatTs:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationHeartbeatTs,
              aiGenerationPhaseProgress:
                trackData.type === "ai"
                  ? undefined
                  : trackData.aiGenerationPhaseProgress,
              aiGenerationEtaMs:
                trackData.type === "ai"
                  ? undefined
                  : trackData.aiGenerationEtaMs,
              aiGenerationRunMode:
                trackData.type === "ai"
                  ? undefined
                  : trackData.aiGenerationRunMode,
              aiGenerationRuntimeProfile:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationRuntimeProfile,
              aiGenerationLmModel:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationLmModel,
              aiGenerationStatusNote:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationStatusNote,
              aiGenerationFailureKind:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationFailureKind,
              aiGenerationSessionMode:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationSessionMode,
              aiGenerationWorkerExitCode:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationWorkerExitCode,
              aiGenerationLastStdoutLine:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationLastStdoutLine,
              aiGenerationLastStderrLine:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationLastStderrLine,
              aiGenerationAttemptMode:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationAttemptMode,
              aiGenerationAttemptIndex:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationAttemptIndex,
              aiGenerationProtocolVersion:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationProtocolVersion,
              aiGenerationScriptVersion:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationScriptVersion,
              aiGenerationRequestId:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationRequestId,
              aiGenerationPriorFailure:
                trackData.type === "ai"
                  ? ""
                  : trackData.aiGenerationPriorFailure,
              aiGenerationLastProgressAgeMs:
                trackData.type === "ai"
                  ? 0
                  : trackData.aiGenerationLastProgressAgeMs,
              clips: trackData.clips || [],
              midiClips: restoredMidiClips,
              articulationMapId: trackData.articulationMapId,
              midiEffects: trackData.midiEffects || [],
              samplerSamplePath: trackData.samplerSamplePath || undefined,
              samplerRootNote: trackData.samplerRootNote ?? 60,
              samplerSourceType: trackData.samplerSourceType || (String(trackData.samplerSamplePath || "").toLowerCase().endsWith(".sf2") ? "soundfont" : undefined),
              builtInInstrument: trackData.builtInInstrument || undefined,
              midiPitchBendRangeUp: trackData.midiPitchBendRangeUp ?? 2,
              midiPitchBendRangeDown: trackData.midiPitchBendRangeDown ?? trackData.midiPitchBendRangeUp ?? 2,
              midiPitchBendRangeLinked: trackData.midiPitchBendRangeLinked ?? true,
              automationLanes: restoredAutomationLanes,
              inputFxCount: inputFxRestored,
              trackFxCount: trackFxRestored,
              automationSafeParams: restoredSafeParams,
              unavailableFX,
              showAutomation: Boolean(trackData.showAutomation),
              automationReadEnabled,
              automationWriteEnabled: false,
              automationTrimWriteEnabled: false,
              trimVolumeDB: normalizeTrimDB(trackData.trimVolumeDB),
              automationEnabled: automationReadEnabled,
              meterLevel: 0,
              peakLevel: 0,
              clipping: false,
              instrumentPlugin: restoredInstrumentPlugin,
              unavailableInstrument,
              instrumentPrecisionOverride: restoredInstrumentPlugin ? trackData.instrumentPrecisionOverride : undefined,
              suspendedAutomationState: null,
            };

            if (frontendTrack.samplerSamplePath) {
              if (samplerLoaded && !frontendTrack.instrumentPlugin) {
                frontendTrack.type = "instrument";
              }
            }

            if (
              frontendTrack.type === "midi" ||
              frontendTrack.type === "instrument" ||
              (frontendTrack.midiClips || []).length > 0
            ) {
              await syncTrackMIDIClipsToBackend(frontendTrack.id, frontendTrack.midiClips || [], frontendTrack.midiEffects || [])
                .catch(logBridgeError("midi load sync"));
            }

            set((state) => ({ tracks: options?.transaction
              ? state.tracks.map(track => track.id === frontendTrack.id ? frontendTrack : track)
              : [...state.tracks, frontendTrack] }));
            notifyFXChainChanged({ trackId: frontendTrack.id, chainType: "input" });
            notifyFXChainChanged({ trackId: frontendTrack.id, chainType: "track" });
            notifyInstrumentChanged({ trackId: frontendTrack.id });
            for (const lane of frontendTrack.automationLanes) {
              if (!parseSendAutomationParamId(lane.param)) syncAutomationLaneToBackend(frontendTrack.id, lane);
            }
            // A cached/mock bridge can resolve every await in the same task.
            // Give input, progress paint and React's external-store updates a
            // turn during large restores instead of chaining all tracks in
            // microtasks; the yield does not alter restoration order.
            if (performance.now() - lastTrackLoadYield >= 8 || (ti + 1) % 8 === 0) {
              await new Promise<void>(resolve => setTimeout(resolve, 0));
              lastTrackLoadYield = performance.now();
            }
          } catch (trackError) {
            console.error(`[DEBUG LOAD] Failed to load track "${trackData.name}"`, trackError);
            set({ projectRestoreError: String(trackError) });
            throw trackError;
          }
        }

        // Restore graph edges only after all destination tracks and their processors exist.
        for (const track of get().tracks) {
          try {
            if (!await bridge.replaceTrackSends(track.id, track.sends ?? []))
              throw new Error("complete send configuration rejected");
            for (const lane of track.automationLanes)
              if (parseSendAutomationParamId(lane.param)) await syncAutomationLaneToBackend(track.id, lane);
          } catch (error) {
            // Native rejection leaves this newly-created track with no sends.
            // Reflect that safe state; the saved file remains available to retry.
            set(state => ({ tracks: state.tracks.map(item => item.id === track.id
              ? { ...item, sends: [] } : item) }));
            routingIssues.push(`Sends from ${track.name} could not be restored: ${String(error)}`);
          }
        }

        for (const route of pendingSidechains) {
          const restored = await bridge.setSidechainSource(route.trackId, route.fxIndex, route.sourceTrackId).catch(() => false);
          if (!restored) pluginRestoreIssues.push(`Sidechain for ${route.trackId} / FX ${route.fxIndex + 1}: source ${route.sourceTrackId} could not be restored`);
        }
        set({ projectLoadingMessage: "Verifying MIDI signal path..." });
        await verifyAndRepairLoadedMIDISync(get);

        let restoredMasterFxCount = 0;
        const unavailableFXStages = {};
        const stagePlan = (chain, saved) => {
          const pending = data.unavailableFXStages?.[chain];
          if (!Array.isArray(pending)) return saved;
          const keys = new Set(pending.map(slot => slot.automationKey));
          return [...pending, ...(Array.isArray(saved) ? saved.filter(slot => !keys.has(slot.automationKey)) : [])];
        };
        const legacyMasterStage = Array.isArray(data.masterFXPaths) ? data.masterFXPaths.map((pluginPath, index) => {
          const builtIn = isBuiltInPluginPath(pluginPath), script = /\.jsfx$/i.test(pluginPath);
          return { automationKey: crypto.randomUUID(), name: pluginPath.split(/[\\/]/).pop() || pluginPath,
            type: builtIn ? "builtin" : script ? "jsfx" : "plugin", pluginPath,
            pluginFormat: builtIn ? "Built-in" : script ? "JSFX" : /\.vst3$/i.test(pluginPath) ? "VST3" : /\.clap$/i.test(pluginPath) ? "CLAP" : "Plugin",
            state: typeof data.masterFXStates?.[index] === "string" ? data.masterFXStates[index] : "", bypassed: false, forceFloat: false };
        }) : undefined;
        const masterStagePlan = stagePlan("master", data.masterFXStageState ?? legacyMasterStage);
        const monitorStagePlan = stagePlan("monitor", data.monitorFXStageState);
        const restoredStageChains = [];
        if (Array.isArray(masterStagePlan)) {
          const restored = !bypassFX && await bridge.setFXStageState("master", masterStagePlan).catch(() => false);
          if (restored) { restoredMasterFxCount = masterStagePlan.length; restoredStageChains.push("master"); }
          else if (masterStagePlan.length) {
            unavailableFXStages.master = masterStagePlan;
            pluginRestoreIssues.push("The saved master FX stage could not be restored; its settings and envelopes are retained for recovery.");
          }
        }

        if (Array.isArray(monitorStagePlan)) {
          const restored = !bypassFX && await bridge.setFXStageState("monitor", monitorStagePlan).catch(() => false);
          if (restored) restoredStageChains.push("monitor");
          if (!restored && monitorStagePlan.length) {
            unavailableFXStages.monitor = monitorStagePlan;
            pluginRestoreIssues.push("The saved monitor FX stage could not be restored; its settings and envelopes are retained for recovery.");
          }
        }
        if (Array.isArray(masterStagePlan)) {
          const activeMaster = data.masterFXStageState ?? legacyMasterStage;
          for (const slot of masterStagePlan) delete slot.retainedNAMAssets;
          for (const asset of savedNAMByTrack.get("") ?? []) {
            if (asset.chain !== "master") continue;
            const key = asset.retainedFXKey || activeMaster?.[asset.fxIndex]?.automationKey;
            const index = masterStagePlan.findIndex(slot => slot.automationKey === key);
            if (index < 0 || !isNAMRackPluginPath(masterStagePlan[index].pluginPath)) continue;
            const { retainedFXKey, ...saved } = asset;
            if (unavailableFXStages.master) (unavailableFXStages.master[index].retainedNAMAssets ??= []).push({ ...saved, fxIndex: index });
            else namCheck.namAssets.push({ ...saved, fxIndex: index });
          }
          if (!unavailableFXStages.master) namCheck.masterFXPaths = masterStagePlan.map(slot => slot.pluginPath);
        }
        set({ masterFxCount: restoredMasterFxCount, unavailableFXStages });
        let stageSafe = [...(get().masterAutomationSafeParams ?? [])];
        for (const chain of restoredStageChains) {
          const slots = await (chain === "master" ? bridge.getMasterFX() : bridge.getMonitoringFX());
          const schemas = await Promise.all(slots.map(slot => bridge.getPluginParameters(chain, slot.index, false)));
          schemas.forEach((parameters, index) => {
            const prefixes = new Set(parameters.map(parameter => parameter.automationId && savedAutomationAddress(parameter.automationId)?.prefix).filter(Boolean));
            for (const prefix of prefixes) registerPluginParameterManifest("master", prefix, parameters, slots[index]?.pluginPath ?? "");
          });
          stageSafe = stageSafe.map(param => {
            const address = savedAutomationAddress(param);
            if (address?.chain !== chain) return param;
            const schema = schemas.find(parameters => parameters.some(parameter => parameter.automationId?.startsWith(address.prefix)));
            const contract = get().masterAutomationSafeParameters?.find(entry => entry.param === param)
              ?? { param, metadata: get().masterAutomationLanes.find(lane => lane.param === param)?.metadata };
            const parameter = schema && resolveSavedSafeParameter(contract, schema);
            if (!parameter) throw new Error(`The saved ${chain} Automation Safe control is unavailable or changed meaning. Restore compatible FX before saving.`);
            return parameter.automationId ?? `${address.prefix}${address.kind === "builtin" ? parameter.paramId : parameter.index}`;
          });
        }
        set({ masterAutomationSafeParams: stageSafe, masterAutomationLanes: get().masterAutomationLanes.map(lane => validatePluginAutomationLane("master", lane)) });
        notifyFXChainChanged({ trackId: "master", chainType: "master" });
        notifyFXChainChanged({ trackId: "master", chainType: "monitor" });
        for (const lane of get().masterAutomationLanes) {
          syncAutomationLaneToBackend("master", lane);
        }

        if (data.undoHistory && !options?.transaction) {
          commandManager.deserialize(data.undoHistory);
          set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
        }

        set((ctx) => {
          const newRecent = recoveryCopy || options?.transaction ? ctx.recentProjects : [
            path,
            ...ctx.recentProjects.filter((p) => p !== path),
          ].slice(0, 10);

          return {
            projectPath: options?.transaction ? options.projectPath : recoveryCopy ? null : path,
            isModified: options?.transaction ? options.isModified : recoveryCopy || routingIssues.length > 0,
            recentProjects: newRecent,
          };
        });
        if (!options?.transaction) persistRecentProjects(get().recentProjects);

        try {
          if (!await bridge.setMIDILearnMappings(restoredMIDILearnMappings))
            throw new Error("The native host rejected the saved MIDI Learn controls");
        } catch (error) {
          set({ projectRestoreError: `MIDI Learn restoration failed: ${String(error)}` });
          throw error;
        }

        set({ projectLoadingMessage: "Checking media files..." });
        await new Promise((r) => setTimeout(r, 0));
        const missingFiles: MissingMediaEntry[] = [];
        const {missingProjectAsset}=await import("../../services/linkedMediaRecovery");
        for (const item of projectMediaInventory(get())) {
          const missing=await missingProjectAsset(item,!!options?.projectTab);
          if(missing)missingFiles.push(missing);
        }
        const missingNAMAssets = await collectRestoredMissingNAMAssets(namCheck);
        if (activation !== getProjectActivation()) return false;
        missingFiles.push(...missingNAMAssets);
        set({ showMissingMedia: missingFiles.length>0, missingMediaFiles: missingFiles });
        if(missingFiles.length&&options?.projectTab)throw new Error(`The destination tab has missing media: ${missingFiles.map(item=>item.path).join("; ")}`);

        if (options?.transaction && (nativeFailures.length || routingIssues.length || pluginRestoreIssues.length || namProjectStateIssues.length))
          throw new Error([...nativeFailures, ...routingIssues, ...pluginRestoreIssues, ...namProjectStateIssues.map(issue => `${issue.location}: ${issue.detail}`)].join("; "));
        let inputWarning = "";
        const incompleteGraph = bypassFX || routingIssues.length || pluginRestoreIssues.length
          || namProjectStateIssues.length || missingNAMAssets.length;
        if (pendingInputs.size) {
          const error = !incompleteGraph && await restoreProjectInputs(bridge, pendingInputs, activation);
          if (activation !== getProjectActivation()) return false;
          if (error) routingIssues.push(error);
          if (incompleteGraph || error) {
            inputWarning = "Record arm and input monitoring are off. Check routing and FX before enabling them.";
            if (options?.transaction) throw new Error([...routingIssues, inputWarning].join(" "));
            set({ isModified: true });
          } else {
            set(state => ({ tracks: state.tracks.map(track => {
              const input = pendingInputs.get(track.id);
              return input ? { ...track, armed: input.armed, monitorEnabled: input.monitorEnabled, monitorAutoOff: input.monitorAutoOff } : track;
            }) }));
          }
        }
        if (!incompleteGraph && !inputWarning) {
          inputWarning = await restoreProjectMIDIPorts(bridge, get().tracks, pendingInputs, activation);
          if (activation !== getProjectActivation()) return false;
        }
        set({ isProjectLoading: false, projectLoadingMessage: "" });
        const reportError = (message: string) => get().showToast(inputWarning ? `${inputWarning} ${message}` : message, "error");
        if (routingIssues.length > 0) {
          reportError(`Project opened with routing errors: ${routingIssues.join("; ")}`);
        } else if (pluginRestoreIssues.length > 0) {
          reportError(`Project opened with plugin errors: ${pluginRestoreIssues.join("; ")}${namProjectStateIssues.length ? "; " + summarizeNAMProjectStateIssues(namProjectStateIssues) : ""}`);
        } else if (namProjectStateIssues.length > 0) {
          reportError(summarizeNAMProjectStateIssues(namProjectStateIssues));
        } else if (nativeFailures.length) {
          reportError(`Project opened with audio errors: ${nativeFailures.join("; ")}`);
        } else if (missingNAMAssets.length > 0) {
          reportError(`Project loaded with ${missingNAMAssets.length} missing NAM resource file${missingNAMAssets.length === 1 ? "" : "s"}. Relink or reinstall them in Missing Media.`);
        } else if (inputWarning) {
          get().showToast(inputWarning, "warning");
        } else {
          get().showToast(`Loaded project "${data.projectName || "Untitled Project"}"`, "success");
        }
        return true;
      } catch (e) {
        // Validation and edit checks run before teardown advances the epoch.
        // A rejected destination must not lock an untouched source out of Save.
        const startedReset = resetEpoch !== undefined && resetEpoch !== getProjectEpoch();
        if (!startedReset && options?.projectTab) throw e;
        console.error("[loadProject]", e);
        set({ isProjectLoading: false, projectLoadingMessage: "",
          ...(startedReset && { projectRestoreError: get().projectRestoreError || String(e) }) });
        get().showToast("Failed to load project: " + String(e), "error");
        return false;
      }
}

// Template layouts and starter arrangements share the same recovery/document
// transaction. Resource Undo/Redo owns complete snapshots, not retired callbacks.
async function replaceWithStartingPoint(label, prepare, get: GetFn, set: SetFn, type = "LOAD_TEMPLATE") {
  const state = get();
  if (state.isProjectLoading || recordingInProgress(state) || state.projectRestoreError || commandManager.isBusy() || projectSaveIsBusy()) return false;
  const sameProject = type === "RESTORE_PROJECT_VERSION";
  set({ isProjectLoading: true, projectLoadingMessage: "Preserving current session..." });
  try {
    if (!await state.cancelAutomationPreview()) return false;
    const unchanged = watchProjectEdits(get);
    const before = { data: await captureSerializedProject(get(), true), projectPath: get().projectPath, isModified: get().isModified,
      view: type === "LOAD_STARTER_CONTENT" ? { scrollX: get().scrollX, scrollY: get().scrollY, pixelsPerSecond: get().pixelsPerSecond } : undefined };
    parseValidatedProject(JSON.stringify(before.data, projectJsonReplacer));
    const data = await prepare();
    if (!sameProject) data.projectPersistentId = crypto.randomUUID();
    data.undoHistory = undefined;
    parseValidatedProject(JSON.stringify(data, projectJsonReplacer));
    if (!unchanged()) return false;
    if (!await nativeBridge.saveProjectToFile(before.projectPath || "", JSON.stringify(before.data, projectJsonReplacer), true, state.autoSaveMaxVersions, getRecoveryDocumentId()))
      throw new Error("The session recovery copy could not be written. The starting point was not applied.");
    if (!unchanged()) return false;
    const after = { data, projectPath: null, isModified: true,
      view: type === "LOAD_STARTER_CONTENT" ? { scrollX: 0, scrollY: 0, pixelsPerSecond: 50 } : undefined };
    // A named version replaces content in the same document. Only one side of
    // this boundary can own the latest Save, even when their frontend fields
    // match and the only differences are native plug-in states. Teardown clears
    // the live savepoint, so carry it across and reactivate it on its side only.
    let savedSide = before.isModified ? undefined : before;
    let saved: ReturnType<typeof getProjectSavepoint>;
    let appliedRevision: number | undefined;
    const restore = async (target, fallback) => {
      if (projectSaveIsBusy() || recordingInProgress(get())) return false;
      const current = get();
      const draft = current.pictureDialogueDraft;
      if (sameProject && appliedRevision !== undefined) {
        const checkpoint = getProjectSavepoint();
        if (checkpoint) {
          // A native-only edit (for example, a hosted effect's controls)
          // does not change the frontend fingerprint. A Save after that edit
          // belongs to neither immutable version in this history entry.
          const matches = checkpoint.editRevision === appliedRevision;
          savedSide = matches ? fallback : undefined;
          saved = matches ? checkpoint : undefined;
        }
      }
      const epoch = getProjectEpoch();
      const mayReplace = watchProjectEdits(get, { insideCommand: true });
      set({ isProjectLoading: true, projectLoadingMessage: "Restoring session..." });
      const apply = async snapshot => {
        const revision = getProjectEditRevision();
        const ok = await applyProjectDocument(JSON.stringify(snapshot.data, projectJsonReplacer), "", {
          transaction: true, projectPath: sameProject ? current.projectPath : snapshot.projectPath,
          isModified: sameProject || snapshot.isModified, canReplace: snapshot === target ? mayReplace : undefined,
        }, get, set);
        if (ok && sameProject) appliedRevision = revision;
        if (ok && sameProject && snapshot === savedSide) {
          // The original clean file can gain normalized defaults on the
          // first round trip. Its captured contents are still the baseline.
          setProjectSavepoint(saved?.fingerprint ?? documentFingerprint(get()), revision);
          set({ isModified: modifiedAfterReplay(get()) });
        }
        if (ok && snapshot.view) set(snapshot.view);
        return ok;
      };
      try {
        if (await apply(target)) return true;
        if (epoch === getProjectEpoch()) return false; // No teardown. Keep any intervening edits.
        const reason = get().projectRestoreError || "Session restoration failed";
        if (!await apply(fallback)) set({ projectRestoreError: `${reason}. Rollback also failed. Open the retained recovery copy before saving.` });
        get().showToast(`${reason}. ${get().projectRestoreError ? "The recovery copy was retained." : "The previous session was restored."}`, "error");
        return false;
      } finally {
        // Drafts are tab-local and excluded from project/recovery JSON. Keep
        // edits across version changes, including rollback, while invalidating
        // stale editor events. Import still checks the original clip identity.
        set({ isProjectLoading: false, projectLoadingMessage: "",
          ...(sameProject && draft && epoch !== getProjectEpoch()
            && { pictureDialogueDraft: { ...draft, epoch: getProjectEpoch() } }) });
      }
    };
    return await commandManager.execute({ type, description: label, timestamp: Date.now(), documentBoundary: true,
      execute: () => restore(after, before), undo: () => restore(before, after) });
  } catch (error) { get().showToast(`Could not load starting point: ${String(error)}`, "error"); return false; }
  finally { set({ isProjectLoading: false, projectLoadingMessage: "" }); }
}

export const projectActions = (set: SetFn, get: GetFn) => ({
    captureProjectSnapshot: async () => {
      const state = get(), epoch = getProjectEpoch(), fingerprint = documentFingerprint(state);
      if (state.isProjectLoading || recordingInProgress(state) || commandManager.isBusy() || state.projectRestoreError) throw new Error("Finish the current project operation first.");
      const data = await captureSerializedProject(state, true);
      if (epoch !== getProjectEpoch() || fingerprint !== documentFingerprint(get())) throw new Error("The project changed during snapshot preparation.");
      const json = JSON.stringify(data, projectJsonReplacer); parseValidatedProject(json); return json;
    },
    restoreProjectVersion: (json: string) => replaceWithStartingPoint("Restore named project version", async () => {
      const data = parseValidatedProject(json);
      if (data.projectPersistentId !== get().projectPersistentId) throw new Error("This version belongs to another project.");
      for (const item of projectMediaInventory({ ...data, tracks: data.tracks, clipLauncher: data.clipLauncher } as any))
        if (!await nativeBridge.fileExists(item.path)) throw new Error("A version asset is missing: " + item.name);
      return data;
    }, get, set, "RESTORE_PROJECT_VERSION"),
    getProjectMediaReferences: async () => {
      const state=get(),epoch=getProjectEpoch(),fingerprint=documentFingerprint(state);
      if(state.isProjectLoading||recordingInProgress(state)||commandManager.isBusy())throw new Error("Finish the current project operation first.");
      const document=await captureSerializedProject(state,true);
      if(epoch!==getProjectEpoch()||fingerprint!==documentFingerprint(get()))throw new Error("The project changed. Scan again.");
      return [...projectMediaInventory(state).map(item=>item.path),...(document.namAssets??[]).map(asset=>asset.path).filter(Boolean)];
    },
    collectProjectMedia: async (parent:string) => {
      const epoch=getProjectEpoch();
      if(get().isProjectLoading||recordingInProgress(get())||commandManager.isBusy()||get().projectRestoreError)return {success:false,error:"Finish the current project operation before collecting."};
      if(!await get().cancelAutomationPreview())return {success:false,error:"Automation preview could not be restored."};
      const state=get(),fingerprint=documentFingerprint(state);
      try{
        const document=await captureSerializedProject(state,true);
        if(epoch!==getProjectEpoch()||fingerprint!==documentFingerprint(get()))return {success:false,error:"The project changed while its snapshot was captured. Collect again."};
        return await nativeBridge.collectProjectMedia(JSON.stringify(document,projectJsonReplacer),state.projectPath||"",parent,state.projectName||"Project");
      }catch(error){return {success:false,error:String(error)};}
    },
    hydrateRecentProjects: async () => {
      const browserRecent = readBrowserRecentProjects();
      const nativeRecent = await nativeBridge.getRecentProjects().catch(() => []);
      const merged = sanitizeRecentProjects([...browserRecent, ...nativeRecent]);
      if (merged.length === 0) return;

      const current = sanitizeRecentProjects(get().recentProjects || []);
      if (JSON.stringify(current) !== JSON.stringify(merged)) {
        set({ recentProjects: merged });
      }
      persistRecentProjects(merged);
    },

    newProject: async () => {
      if (get().projectTabBusy || get().isProjectLoading || projectSaveIsBusy() || recordingBlocksProjectChange(get)) return false;
      set({ isProjectLoading: true, projectLoadingMessage: "Resetting current project..." });
      try {
        return await resetCurrentProject(get, set);
      } finally {
        set({ isProjectLoading: false, projectLoadingMessage: "" });
      }
    },

    requestNewProject: async () => {
      if (recordingBlocksProjectChange(get)) return false;
      const action = { type: "newProject" };
      if (!get().isModified)
        return performPendingProjectAction(action, get);

      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: action,
        pendingProjectActionLabel: "before creating a new project",
      });
      return true;
    },

    requestOpenProject: async (path, options) => {
      if (get().projectTabBusy || recordingBlocksProjectChange(get)) return false;
      if (!path && get().projectTabs.length > 1) {
        const activation = getProjectActivation();
        path = await nativeBridge.showOpenDialog();
        if (!path || activation !== getProjectActivation() || get().projectTabBusy || recordingBlocksProjectChange(get)) return false;
      }
      if (get().projectTabs.length > 1 && (get().isModified || get().pictureDialogueDraft?.lines.length)) {
        const retained = await openRetainedTab(get, path, options);
        if (retained !== undefined) return retained;
      }
      const action = { type: "openProject", path, options };
      if (!get().isModified)
        return performPendingProjectAction(action, get);

      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: action,
        pendingProjectActionLabel: "before opening another project",
      });
      return true;
    },

    requestCloseProject: async () => {
      if (recordingBlocksProjectChange(get)) return false;
      if(get().projectTabs.length>1)return get().closeProjectTab(get().activeTabId);
      const action = { type: "closeProject" };
      if (!get().isModified)
        return performPendingProjectAction(action, get);

      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: action,
        pendingProjectActionLabel: "before closing the current project",
      });
      return true;
    },

    requestQuit: async (installPreparedUpdate = false) => {
      if(get().projectTabBusy || get().isProjectLoading || recordingBlocksProjectChange(get))return false;
      if(!installPreparedUpdate&&(get().projectTabs.length>1||get().projectTabsEnabled))return get().requestQuitProjectTabs();
      if (installPreparedUpdate) {
        const state = get();
        // Update consent cannot survive a deferred unsaved-changes dialog.
        if (state.isModified || state.projectTabs.some(tab=>tab.id!==state.activeTabId&&tab.isModified) || state.isProjectLoading || state.automationRecoveryBusy
          || state.projectRestoreError || commandManager.isBusy()
          || state.transport.isPlaying || state.transport.isRecording)
          return false;
        if(!await get().confirmPictureDraftLoss(state.projectTabs.map(tab => tab.id), false))return false;
        if(state.projectTabsEnabled&&!await get().saveProjectTabSession())return false;
        if (recordingBlocksProjectChange(get) || get().isModified) return false;
        await nativeBridge.quitApplication(true);
        return true;
      }
      const action = { type: "quit" };
      if (!get().isModified)
        return performPendingProjectAction(action, get);

      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: action,
        pendingProjectActionLabel: "before closing OpenStudio",
      });
      return true;
    },

    requestLoadTemplate: async (index) => {
      if (recordingBlocksProjectChange(get)) return false;
      const template = get().projectTemplates[index];
      if (!template) return false;
      const action = { type: "loadTemplate", index, template };
      if (!get().isModified)
        return performPendingProjectAction(action, get);

      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: action,
        pendingProjectActionLabel: "before loading a project template",
      });
      return true;
    },

    requestLoadStarterContent: async (id: string) => {
      if (recordingBlocksProjectChange(get)) return false;
      if (!findStarterContent(id) || get().isProjectLoading || get().transport.isPlaying || get().transport.isRecording || get().projectRestoreError || commandManager.isBusy()) return false;
      const action = { type: "loadStarterContent", id };
      if (!get().isModified) return performPendingProjectAction(action, get);
      set({ showUnsavedChangesDialog: true, pendingProjectAction: action,
        pendingProjectActionLabel: "before opening starter content as a new project" });
      return true;
    },

    dismissUnsavedChangesDialog: () =>
      set({
        showUnsavedChangesDialog: false,
        pendingProjectAction: null,
        pendingProjectActionLabel: "",
      }),

    resolveUnsavedChanges: async (choice) => {
      if (choice !== "cancel" && recordingBlocksProjectChange(get)) return;
      const pendingAction = get().pendingProjectAction;
      if(pendingAction?.type==="closeTab"||pendingAction?.type==="closeRetainedTab"||pendingAction?.type==="quitTabs")return get().resolveProjectTabUnsaved(choice);
      if (!pendingAction) {
        get().dismissUnsavedChangesDialog();
        return;
      }

      if (choice === "cancel") {
        get().dismissUnsavedChangesDialog();
        return;
      }

      if (choice === "save") {
        const saved = await get().saveProject(!get().projectPath);
        if (!saved || get().pendingProjectAction !== pendingAction) return;
        if (get().isModified) {
          get().showToast("There were new edits during Save. Save again before continuing.", "info");
          return;
        }
      }

      set({
        showUnsavedChangesDialog: false,
        pendingProjectAction: null,
        pendingProjectActionLabel: "",
      });

      await performPendingProjectAction(pendingAction, get);
    },

    setModified: (modified) => { if (modified) markProjectEdited(); set({ isModified: modified }); },

    saveProject: (saveAs = false, recoveryOnly = false, newVersion = false) => serializeProjectSave(async () => {
      const activation = getProjectActivation();
      const canSave = () => activation === getProjectActivation() && !get().projectTabBusy && !get().isProjectLoading
        && (recoveryOnly || get().pendingProjectAction?.type !== "closeRetainedTab");
      if (!canSave()) return false;
      // The transport is already idle while the native take is being drained.
      // Never capture that transient document for Save or a recovery backup.
      const stopping = currentRecordingStop();
      if (stopping) await stopping.done;
      if (!canSave() || !await get().cancelAutomationPreview() || !canSave()) return false;
      if (get().projectRestoreError) {
        get().showToast("Project restoration was incomplete. Reopen the original saved project before saving so its retained data is not overwritten.", "error");
        return false;
      }
      const documentId = getRecoveryDocumentId();
      let path = get().projectPath;
      // Resolve inside the save queue. A rejected/cancelled write must never
      // change the path targeted by the next ordinary Save.
      const createOnly = Boolean(newVersion && path && !saveAs && !recoveryOnly);
      if (createOnly) {
        const base = path.replace(/\.osproj$/i, "");
        const version = base.match(/_v(\d+)$/);
        path = version ? base.slice(0, -version[0].length) + "_v" + (BigInt(version[1]) + 1n) + ".osproj"
          : base + "_v2.osproj";
      }

      try {
        if (!recoveryOnly && (!path || saveAs)) {
          path = await nativeBridge.showSaveDialog(path || undefined);
          if (!path) return false;
        }

        const stopAfterDialog = currentRecordingStop();
        if (stopAfterDialog) await stopAfterDialog.done;
        if (!canSave() || currentRecordingStop()) return false;
        const other = projectPathOwners(get, get().activeTabId);
        const conflict = !recoveryOnly && path && other.paths.length && await other.find(path);
        if (!canSave() || !other.current() || get().projectRestoreError || currentRecordingStop()) return false;
        if (conflict) {
          get().showToast("That file belongs to another open project tab. Switch to it or choose another save path.","error");return false;
        }
        const state = get();
        const savedRevision = commandManager.getRevision();
        const savedEditRevision = getProjectEditRevision();
        const savedFingerprint = documentFingerprint(state);
        const projectData = await captureSerializedProject(state, true);

        if (!canSave() || !other.current() || get().projectRestoreError || currentRecordingStop()) return false;
        const options = !recoveryOnly && (createOnly || other.paths.length) ? [{
          ...(createOnly && { createOnly: true }),
          ...(other.paths.length && { otherPaths: other.paths }),
        }] : [];
        const success = await nativeBridge.saveProjectToFile(
          path || "",
          JSON.stringify(projectData, projectJsonReplacer, 2),
          recoveryOnly,
          state.autoSaveMaxVersions,
          documentId,
          ...options,
        );

        if (!canSave() || !other.current() || get().projectRestoreError) return false;
        if (recoveryOnly) {
          if (!success) get().showToast("Recovery backup failed; your last saved project was retained.", "error");
          return success; // A recovery copy does not replace Save or clear dirty state.
        }
        if (success) {
          setProjectSavepoint(savedFingerprint, savedEditRevision);
          get().showToast("Project saved", "success");
          set((ctx) => {
            const newRecent = [
              path!,
              ...ctx.recentProjects.filter((p) => p !== path),
            ].slice(0, 10);
            return {
              projectPath: path,
              isModified: commandManager.getRevision() !== savedRevision
                || getProjectEditRevision() !== savedEditRevision
                || documentFingerprint(ctx) !== savedFingerprint,
              recentProjects: newRecent,
            };
          });
          persistRecentProjects(get().recentProjects);
          // The cloud job must never hold the local save transaction open.
          if (!get().isModified && typeof window !== "undefined" && window.__JUCE__?.backend?.desktopCloud)
            window.dispatchEvent(new Event("openstudio:desktop-saved"));
          if (!get().isModified)
            await nativeBridge.dismissProjectRecovery(documentId, true).catch(logBridgeError("sync"));
        } else {
          console.error(`[saveProject] Save failed for path: ${path}`);
          get().showToast(createOnly
            ? "Could not create the new version. The file may already exist. Use Save As to choose a different name."
            : "Failed to save project", "error");
        }

        return success;
      } catch (e) {
        console.error("[saveProject] Exception during save:", e);
        get().showToast("Save failed: " + String(e), "error");
        return false;
      }
    }),

    saveNewVersion: () => get().saveProject(false, false, true),

    loadProject: async (path, options) => {
      const activation = getProjectActivation();
      const canOpen = () => activation === getProjectActivation() && !get().projectTabBusy
        && !get().isProjectLoading && !projectSaveIsBusy() && !recordingBlocksProjectChange(get);
      if (!canOpen()) return false;
      const unchanged = watchProjectEdits(get);
      if (!path) {
        path = await nativeBridge.showOpenDialog();
        if (!path) return false;
      }

      if (!canOpen()) return false;
      if (get().projectTabs.length > 1) {
        const retained = await openRetainedTab(get, path, options);
        if (retained !== undefined) return retained;
        if (!canOpen()) return false;
      }
      if (!await get().cancelAutomationPreview()) return false;
      await resetSyncCache();
      if (!canOpen()) return false;
      set({ isProjectLoading: true, projectLoadingMessage: "Opening project..." });
      // Give the loading message a chance to paint. A hidden WebView may
      // suspend animation frames, including one requested just before hiding.
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame !== "function" || (typeof document !== "undefined" && document.hidden)) {
          setTimeout(resolve, 0);
          return;
        }
        const timeout = setTimeout(() => {
          if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
          resolve();
        }, 100);
        const frame = requestAnimationFrame(() => {
          clearTimeout(timeout);
          resolve();
        });
      });

      let json: string;
      try {
        json = await nativeBridge.loadProjectFromFile(path);
        if (!json) throw new Error("The project file could not be read");
      } catch (error) {
        set({ isProjectLoading: false, projectLoadingMessage: "" });
        console.error("[loadProject] File read failed", path, error);
        get().showToast(`Could not open project: ${String(error)}`, "error");
        return false;
      }

      set({ projectLoadingMessage: "Parsing project..." });
      await new Promise((r) => setTimeout(r, 0));

      return applyProjectDocument(json, path, { ...options, canReplace: unchanged }, get, set);
    },


    saveAsTemplate: async (name: string) => {
      const state = get(), epoch = getProjectEpoch();
      if (!name.trim() || state.isProjectLoading || commandManager.isBusy()) return false;
      try {
        const captured = await captureSerializedProject(state, true);
        if (epoch !== getProjectEpoch()) return false;
        const tracks = captured.tracks.map(track => ({ ...track, articulationMapId: undefined,
          clips: [], midiClips: [], takes: [], takeComps: [], frozen: false, freezeFilePath: undefined,
          freezeCaptureStage: undefined,
          frozenOriginalClips: undefined, frozenOriginalMIDIClips: undefined,
          frozenOriginalFxBypassed: undefined, frozenInputFXBypassSnapshot: undefined, frozenTrackFXBypassSnapshot: undefined,
          automationWriteEnabled: false, automationTrimWriteEnabled: false }));
        const fresh = createFreshProjectDocumentState();
        const document = { ...buildSerializedProjectData({ ...fresh, projectName: name.trim(),
          transport: { ...fresh.transport, tempo: state.transport.tempo }, timeSignature: state.timeSignature,
          masterVolume: state.masterVolume, masterPan: state.masterPan, masterTrimVolumeDB: state.masterTrimVolumeDB,
          processingPrecision: state.processingPrecision }, tracks, captured.masterFXPaths, captured.masterFXStates, captured.namAssets, captured.midiLearnMappings),
          masterFXStageState: captured.masterFXStageState, monitorFXStageState: captured.monitorFXStageState, undoHistory: undefined };
        const template = { name: name.trim(), automationCurveVersion: AUTOMATION_CURVE_VERSION, tracks,
          masterVolume: state.masterVolume, masterPan: state.masterPan, tempo: state.transport.tempo,
          timeSignature: { ...state.timeSignature }, document };
        const updated = [...get().projectTemplates, template];
        localStorage.setItem("openstudio_projectTemplates", JSON.stringify(updated));
        set({ projectTemplates: updated });
        get().showToast(`Template "${template.name}" saved`, "success");
        return true;
      } catch (error) { get().showToast(`Could not save template: ${String(error)}`, "error"); return false; }
    },

    loadTemplate: async (index: number) => {
      const template = get().projectTemplates[index];
      if (!template) return false;
      return replaceWithStartingPoint(`Load template "${template.name}"`, async () => {
        const fresh = createFreshProjectDocumentState();
        const data = structuredClone(template.document ?? buildSerializedProjectData({ ...fresh,
          transport: { ...fresh.transport, tempoIntent:"inherited", tempo: template.tempo }, timeSignature: template.timeSignature,
          masterVolume: template.masterVolume, masterPan: template.masterPan, projectName: template.name }, template.tracks, [], []));
        const ids = new Map(data.tracks.map(track => [track.id, crypto.randomUUID()]));
        for (const track of data.tracks) {
          track.id = ids.get(track.id); track.articulationMapId = undefined;
          track.parentFolderId = ids.get(track.parentFolderId) ?? null;
          track.sends = (track.sends ?? []).filter(send => ids.has(send.destTrackId)).map(send => ({ ...send, destTrackId: ids.get(send.destTrackId) }));
          track.trackFXSidechains = (track.trackFXSidechains ?? []).map(id => ids.get(id) ?? "");
          track.clips = []; track.midiClips = []; track.takes = []; track.takeComps = [];
        }
        data.midiLearnMappings = (data.midiLearnMappings ?? []).map(mapping => ({ ...mapping, trackId: ids.get(mapping.trackId) ?? mapping.trackId }));
        return data;
      }, get, set);
    },

    loadStarterContent: async (id: string) => {
      const entry = findStarterContent(id);
      if (!entry || get().transport.isPlaying) return false;
      return replaceWithStartingPoint(`Open starter "${entry.name}"`, async () => {
        const states = new Map();
        for (const soundId of entry.sounds) {
          const sound = STOCK_SOUNDS.find(candidate => candidate.id === soundId);
          if (!sound) throw new Error("Unknown stock sound");
          // Explicit factory-only lookup prevents same-name user presets from
          // silently changing an original starter arrangement.
          const fullState = await nativeBridge.getBuiltInFXPresetData(sound.plugin, sound.preset, true);
          if (!fullState) throw new Error(`Factory sound ${sound.name} is unavailable`);
          states.set(soundId, fullState);
        }
        const fresh = createFreshProjectDocumentState();
        const tracks = buildStarterTracks(entry, states, (trackId, name, color) => createDefaultTrack(trackId, name, color, "instrument"));
        const duration = entry.bars * 4 * 60 / entry.tempo;
        return buildSerializedProjectData({ ...fresh, transport: { ...fresh.transport, tempoIntent:"inherited", tempo: entry.tempo },
          timeSignature: { numerator: 4, denominator: 4 }, projectName: entry.name,
          projectNotes: starterNotes(entry), projectRange: { start: 0, end: duration } }, tracks, [], []);
      }, get, set, "LOAD_STARTER_CONTENT");
    },

    deleteTemplate: (index: number) => {
      set((s) => {
        const updated = s.projectTemplates.filter((_, i) => i !== index);
        localStorage.setItem("openstudio_projectTemplates", JSON.stringify(updated));
        return { projectTemplates: updated };
      });
    },

    // toggleProjectCompare → store/actions/uiState.ts

    compareWithSavedProject: async () => {
      const state = get();
      const filePath = state.projectPath;
      if (!filePath) {
        set({ projectCompareData: { tracksDiff: [], clipsDiff: [], settingsDiff: [{ field: "Project", oldValue: "-", newValue: "Project has not been saved yet" }] } });
        set({ showProjectCompare: true });
        return;
      }

      try {
        const json = await nativeBridge.loadProjectFromFile(filePath);
        if (!json) {
          get().showToast("Could not read saved project file", "error");
          return;
        }
        const saved = JSON.parse(json);

        // --- Settings diff ---
        const settingsDiff: Array<{ field: string; oldValue: string; newValue: string }> = [];
        const savedProduction = parseProductionDocument(saved.productionDocument);
        if (JSON.stringify(savedProduction) !== JSON.stringify(state.productionDocument)) {
          const describe = value => value.cues.length + " cues / " + value.voices.length + " vocal sources / " + value.reviews.length + " comments / " + (value.video ? "video linked" : "no video");
          settingsDiff.push({ field: "Production notes / content", oldValue: describe(savedProduction), newValue: describe(state.productionDocument) + " (content differs)" });
        }

        if (saved.projectName !== state.projectName) {
          settingsDiff.push({ field: "Project Name", oldValue: saved.projectName || "", newValue: state.projectName });
        }
        if ((saved.tempo || 120) !== state.transport.tempo) {
          settingsDiff.push({ field: "Tempo (BPM)", oldValue: String(saved.tempo || 120), newValue: String(state.transport.tempo) });
        }
        if (saved.timeSignature) {
          const savedTS = `${saved.timeSignature.numerator}/${saved.timeSignature.denominator}`;
          const currentTS = `${state.timeSignature.numerator}/${state.timeSignature.denominator}`;
          if (savedTS !== currentTS) {
            settingsDiff.push({ field: "Time Signature", oldValue: savedTS, newValue: currentTS });
          }
        }
        if ((saved.masterVolume ?? 1.0) !== state.masterVolume) {
          settingsDiff.push({ field: "Master Volume", oldValue: String(saved.masterVolume ?? 1.0), newValue: String(state.masterVolume) });
        }
        if ((saved.masterPan ?? 0.0) !== state.masterPan) {
          settingsDiff.push({ field: "Master Pan", oldValue: String(saved.masterPan ?? 0.0), newValue: String(state.masterPan) });
        }
        if ((saved.projectSampleRate || 44100) !== state.projectSampleRate) {
          settingsDiff.push({ field: "Sample Rate", oldValue: String(saved.projectSampleRate || 44100), newValue: String(state.projectSampleRate) });
        }
        if ((saved.projectBitDepth || 24) !== state.projectBitDepth) {
          settingsDiff.push({ field: "Bit Depth", oldValue: String(saved.projectBitDepth || 24), newValue: String(state.projectBitDepth) });
        }
        if ((saved.processingPrecision || "float32") !== state.processingPrecision) {
          settingsDiff.push({ field: "Processing Precision", oldValue: String(saved.processingPrecision || "float32"), newValue: String(state.processingPrecision) });
        }

        // --- Tracks diff ---
        const savedTrackMap = new Map<string, any>();
        for (const t of saved.tracks || []) savedTrackMap.set(t.id, t);
        const currentTrackMap = new Map<string, any>();
        for (const t of state.tracks) currentTrackMap.set(t.id, t);

        const tracksDiff: Array<{ type: "added" | "removed" | "modified"; id: string; name: string; details?: string }> = [];

        // Added tracks (in current but not saved)
        for (const t of state.tracks) {
          if (!savedTrackMap.has(t.id)) {
            tracksDiff.push({ type: "added", id: t.id, name: t.name });
          }
        }
        // Removed tracks (in saved but not current)
        for (const t of saved.tracks || []) {
          if (!currentTrackMap.has(t.id)) {
            tracksDiff.push({ type: "removed", id: t.id, name: t.name });
          }
        }
        // Modified tracks
        for (const t of state.tracks) {
          const st = savedTrackMap.get(t.id);
          if (!st) continue;
          const changes: string[] = [];
          if (st.name !== t.name) changes.push(`renamed: "${st.name}" -> "${t.name}"`);
          if (st.volumeDB !== t.volumeDB) changes.push(`volume: ${st.volumeDB}dB -> ${t.volumeDB}dB`);
          if (st.pan !== t.pan) changes.push(`pan: ${st.pan} -> ${t.pan}`);
          if (st.muted !== t.muted) changes.push(`muted: ${st.muted} -> ${t.muted}`);
          if (st.soloed !== t.soloed) changes.push(`soloed: ${st.soloed} -> ${t.soloed}`);
          if (changes.length > 0) {
            tracksDiff.push({ type: "modified", id: t.id, name: t.name, details: changes.join(", ") });
          }
        }

        // --- Clips diff ---
        const clipsDiff: Array<{ type: "added" | "removed" | "modified"; id: string; name: string; trackName: string; details?: string }> = [];

        // Build clip maps: clipId -> { clip, trackName }
        const savedClipMap = new Map<string, { clip: any; trackName: string }>();
        for (const t of saved.tracks || []) {
          for (const c of t.clips || []) {
            savedClipMap.set(c.id, { clip: c, trackName: t.name });
          }
        }
        const currentClipMap = new Map<string, { clip: any; trackName: string }>();
        for (const t of state.tracks) {
          for (const c of t.clips || []) {
            currentClipMap.set(c.id, { clip: c, trackName: t.name });
          }
        }

        // Added clips
        for (const [id, { clip, trackName }] of currentClipMap) {
          if (!savedClipMap.has(id)) {
            clipsDiff.push({ type: "added", id, name: clip.name || clip.filePath?.split(/[/\\]/).pop() || id, trackName });
          }
        }
        // Removed clips
        for (const [id, { clip, trackName }] of savedClipMap) {
          if (!currentClipMap.has(id)) {
            clipsDiff.push({ type: "removed", id, name: clip.name || clip.filePath?.split(/[/\\]/).pop() || id, trackName });
          }
        }
        // Modified clips
        for (const [id, { clip: cur, trackName }] of currentClipMap) {
          const saved = savedClipMap.get(id);
          if (!saved) continue;
          const sc = saved.clip;
          const changes: string[] = [];
          if (Math.abs((sc.startTime || 0) - (cur.startTime || 0)) > 0.001) changes.push(`moved: ${sc.startTime?.toFixed(3)}s -> ${cur.startTime?.toFixed(3)}s`);
          if (Math.abs((sc.duration || 0) - (cur.duration || 0)) > 0.001) changes.push(`duration: ${sc.duration?.toFixed(3)}s -> ${cur.duration?.toFixed(3)}s`);
          if ((sc.volumeDB || 0) !== (cur.volumeDB || 0)) changes.push(`volume: ${sc.volumeDB || 0}dB -> ${cur.volumeDB || 0}dB`);
          if (sc.muted !== cur.muted) changes.push(`muted: ${sc.muted} -> ${cur.muted}`);
          if (JSON.stringify(sc.crossfadeLayers ?? []) !== JSON.stringify(cur.crossfadeLayers ?? [])) changes.push("crossfade handoffs changed");
          if (changes.length > 0) {
            clipsDiff.push({ type: "modified", id, name: cur.name || cur.filePath?.split(/[/\\]/).pop() || id, trackName, details: changes.join(", ") });
          }
        }

        set({ projectCompareData: { tracksDiff, clipsDiff, settingsDiff }, showProjectCompare: true });
      } catch (e) {
        console.error("[compareWithSavedProject]", e);
        get().showToast("Failed to compare project: " + String(e), "error");
      }
    },

    // ========== Collaborative Metadata ==========
    setProjectAuthor: (author) => {
      set({ projectAuthor: author, isModified: true });
    },
    addRevisionNote: (note) => {
      set((s) => ({
        projectRevisionNotes: [...s.projectRevisionNotes, { date: new Date().toISOString(), note }],
        isModified: true,
      }));
    },
    deleteRevisionNote: (index) => {
      set((s) => ({
        projectRevisionNotes: s.projectRevisionNotes.filter((_, i) => i !== index),
        isModified: true,
      }));
    },
});

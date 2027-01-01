import type { ModelSetupTarget } from "../services/aiSetup";
import { hasLinkedVideoAudio } from "../utils/linkedVideo";
import { emptyProductionDocument, type ProductionDocument, type LyricCue } from "../utils/productionDocument";
import type { StemRecord } from "../utils/stemWorkflow";
import type { StrumOptions } from "../utils/strum";
import { createAIStatusRefresher } from "../utils/aiStatusRefresh";
import type { PitchEditSession } from "../utils/pitchEditSession";
import { aiModelReadiness, audioRuntimeSetup, canUpdateAudioRuntime } from "../utils/aiReadiness";
import { aiHistoryActions, commitGeneratedClip } from "./actions/aiHistory";
import type { AIHistoryRecord } from "../utils/aiHistory";
import { readAccessibilityPreferences, type MotionPreference } from "../utils/accessibilityPreferences";
import { launcherActions } from "./actions/launcher";
import { projectManagementActions } from "./actions/projectManagement";
import { parseCustomActions } from "../utils/customActions";
import type { EditShortcutContext } from "../utils/shortcutContext";
import { createLauncherDocument, emptyLauncherRuntime, type LauncherDocument, type LauncherRuntime, type LauncherSlot } from "../utils/clipLauncher";
import { compositionActions } from "./actions/composition";
import { createChordTrack, type ChordTrack, type ChordRegion, type HarmonySource } from "../utils/compositionHarmony";
import type { ArticulationMap } from "../utils/midiArticulations";
import type { NoteExpressionDraft } from "../utils/midiNoteExpression";
import type { FXStageSlotState } from "../services/fxStageState";
import { type DitherType } from "../utils/renderDither";
import { create } from "zustand";
import { getProjectEpoch } from "../utils/projectLifetime";
import { sourceClipIdentity } from "../utils/sourceClipIdentity";
import { graphProblem } from "../utils/projectValidation";
import { subscribeWithSelector } from "zustand/middleware";
import { nativeBridge, type AiFeatureId, type AiToolsStatus, type InstallAiToolsResponse, type InstallAiToolsOptions, type MissingMediaEntry, type NAMProjectAssetTarget, type MIDIExportOptions, type ClipTempoAnalysis } from "../services/NativeBridge";
import { Command, commandManager } from "./commands";
import {
  FACTORY_QUANTIZE_PRESETS,
  type GridSize,
  type QuantizePreset,
  type SnapType,
} from "../utils/snapToGrid";
// automationToBackend moved to store/actions/automation.ts
import { logBridgeError } from "../utils/bridgeErrorHandler";
import { isClipEditLocked } from "../utils/clipEditLock";
import { uiStateActions } from "./actions/uiState";
import { meteringActions } from "./actions/metering";
import { transportActions } from "./actions/transport";
import { metronomePracticeActions } from "./actions/metronomePractice";
import { clipActions } from "./actions/clips";
import { takeCompActions, type TakeCompTarget } from "./actions/takeComp";
import { takeLaneHeight, type TakeComp } from "../utils/takeComp";
import { stepSequencerActions } from "./actions/stepSequencer";
import { createStepSequencer, type StepSequencerState, type DrumPattern, type DrumPatternSource } from "../utils/drumPatterns";
import { audioWarpActions } from "./actions/audioWarp";
import { libraryInsertionActions } from "./actions/libraryInsertion";
import { grooveExchangeActions } from "./actions/grooveExchange";
import type { GrooveSettings } from "../utils/grooveExchange";
import type { AudioWarpState, TimingGroove, WarpMarker } from "../utils/audioWarp";
import { clipEditingActions } from "./actions/clipEditing";
import { timelineEnhancementActions, type ClipCrossfadeOptions, type NewTimelineTrackRequest } from "./actions/timelineEnhancements";
import type { ClipCrossfadeLayer } from "../utils/clipCrossfades";
import type { TimelineClipCopyOptions, TimelineClipCopyPlacement } from "./actions/timelineClipCopy";
import { mixerActions } from "./actions/mixer";
import { timelineActions } from "./actions/timeline";
import { trackActions } from "./actions/tracks";
import { automationActions } from "./actions/automation";
import { automationTrimActions } from "./actions/automationTrim";
import { automationPreviewActions } from "./actions/automationPreview";
import { renderingActions } from "./actions/rendering";
import { projectTabActions } from "./actions/projectTabs";
import type { ProjectTab } from "../utils/projectTabs";
import { projectActions } from "./actions/project";
import { midiActions } from "./actions/midi";
import { audioToMidiActions } from "./actions/audioToMidi";
import { audioConversionActions, type AudioConversionJob } from "./actions/audioConversion";
import { routingActions } from "./actions/routing";
import { clipLauncherActions } from "./actions/clipLauncher";
import { markerActions } from "./actions/markers";
import { screensetActions } from "./actions/screensets";
import { macroActions } from "./actions/macros";
import { renderQueueActions } from "./actions/renderQueue";
import { quantizeActions } from "./actions/quantize";
import { timeSelectionEditingActions } from "./actions/timeSelectionEditing";
import {
  isKeyboardShortcutProfileId,
  type KeyboardShortcutProfileId,
} from "../utils/shortcutProfiles";
import {
  CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION,
  CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY,
  LEGACY_CUSTOM_SHORTCUTS_STORAGE_KEY,
  MAX_CUSTOM_KEYBOARD_PROFILES,
  createCustomKeyboardProfileId,
  exportCustomKeyboardProfile,
  getCustomShortcutTargetBindings,
  migrateLegacyCustomShortcuts,
  normalizeCustomProfileName,
  normalizeCustomShortcutMap,
  parseImportedCustomKeyboardProfile,
  parsePersistedCustomKeyboardProfiles,
  removeCustomShortcutTarget,
  setCustomShortcutTargetBindings,
  type CustomKeyboardProfileImportResult,
  type CustomKeyboardShortcutProfile,
  type CustomShortcutMap,
  type CustomShortcutTarget,
  type PersistedCustomKeyboardProfiles,
} from "../utils/customShortcutProfiles";
import { loadStoredMouseModifierOverrides } from "../utils/mouseModifierPersistence";
import {
  DEFAULT_AI_MUSIC_MODEL_ID,
  ACE_MUSIC_FLASH_MODEL_ID,
  isDiffusersImportModel,
  type AIWorkflowId,
  type AiMusicModelId,
  getAIWorkflow,
  getDefaultWorkflowForModel,
  getDefaultWorkflowParams,
  mergeWorkflowParams,
  normalizeWorkflowId,
  normalizeWorkflowParams,
  resolveAiMusicModelId,
} from "../data/aiWorkflows";

export type { InstallAiToolsOptions } from "../services/NativeBridge";


// Module-level helpers moved to store/actions/: _editSnapshots → tracks.ts,
// syncAutomationLaneToBackend → automation.ts, syncTempoMarkersToBackend → markers.ts,
// _linkingInProgress + getLinkedTrackIds → tracks.ts, projectJsonReplacer → project.ts

interface AITrackParamsEditSnapshot {
  trackId: string;
  trackName: string;
  previousParams: Record<string, unknown>;
}

let activeAITrackParamsEdit: AITrackParamsEditSnapshot | null = null;

function areAITrackParamsEqual(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => Object.is(left[key], right[key]));
}

// Group colors for visual linking brackets/tints
export const TRACK_GROUP_COLORS = [
  "#3b82f6", "#ef4444", "#22c55e", "#eab308",
  "#8b5cf6", "#ec4899", "#f97316", "#14b8a6",
];

// Helper: find the group a track belongs to and return its color index
export function getTrackGroupInfo(
  trackId: string,
  trackGroups: Array<{ id: string; memberTrackIds: string[] }>,
): { groupId: string; colorIndex: number } | null {
  for (let i = 0; i < trackGroups.length; i++) {
    if (trackGroups[i].memberTrackIds.includes(trackId)) {
      return { groupId: trackGroups[i].id, colorIndex: i % TRACK_GROUP_COLORS.length };
    }
  }
  return null;
}

// Diff-based sync cache moved to store/actions/clips.ts
import { resetSyncCache } from "./actions/clips";
export { resetSyncCache };

function getBrowserStorage(): Storage | undefined {
  return typeof localStorage !== "undefined" ? localStorage : undefined;
}

function getStoredJSON<T>(key: string, fallback: T): T {
  try {
    const raw = getBrowserStorage()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function getStoredString(key: string, fallback = ""): string {
  try {
    return getBrowserStorage()?.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function isMusicGenerationFullyReady(
  status: Pick<
    AiToolsStatus,
    | "musicGenerationReady"
    | "musicGenerationLayoutValid"
    | "musicGenerationAvailableProfiles"
  >,
): boolean {
  const availableProfiles = status.musicGenerationAvailableProfiles ?? [];
  const nativeProfileReady =
    availableProfiles.length === 0 || availableProfiles.includes("ace-diffusers");
  return Boolean(
    status.musicGenerationReady
    && status.musicGenerationLayoutValid
    && nativeProfileReady
  );
}

function isAiFeatureReady(status: AiToolsStatus, featureId: AiFeatureId): boolean {
  if (featureId === "stemSeparation") {
    return Boolean(status.features?.stemSeparation?.ready ?? status.available);
  }

  return Boolean(status.features?.audioGeneration?.ready ?? isMusicGenerationFullyReady(status));
}

function getAiToolsReadyMessage(status: AiToolsStatus): string {
  if (isMusicGenerationFullyReady(status)) {
    return status.message || "AI tools are ready.";
  }

  if (status.musicGenerationReady && status.musicGenerationLayoutValid && status.musicGenerationPerformanceStatusMessage) {
    return status.musicGenerationPerformanceStatusMessage;
  }

  if ((status.musicGenerationAvailableProfiles ?? []).length > 0
      && !(status.musicGenerationAvailableProfiles ?? []).includes("ace-diffusers"))
  {
    return "Stem separation is ready, but the ACE-Step Diffusers backend is still missing required music-generation assets.";
  }

  return status.musicGenerationStatusMessage
    || "Stem separation is ready, but music generation still needs the ACE-Step Diffusers backend.";
}

const DEFAULT_AI_TOOLS_STATUS: AiToolsStatus = {
  state: "checking",
  progress: 0,
  stepIndex: 0,
  stepCount: 0,
  elapsedMs: 0,
  bytesDownloaded: 0,
  bytesTotal: 0,
  available: false,
  installerAvailable: false,
  pythonDetected: false,
  scriptAvailable: false,
  runtimeInstalled: false,
  modelInstalled: false,
  installInProgress: false,
  requiresExternalPython: false,
  isLargeDownload: false,
  message: "Checking AI tools...",
  stepLabel: "Checking AI tools...",
  installSource: "downloadedRuntime",
  buildRuntimeMode: "downloaded-runtime",
  activityLines: [],
  supportedBackends: ["cpu"],
  selectedBackend: "cpu",
  musicGenerationPerformanceReady: true,
  musicGenerationPerformanceStatusMessage: "",
  musicModels: {
    [DEFAULT_AI_MUSIC_MODEL_ID]: {
      id: DEFAULT_AI_MUSIC_MODEL_ID,
      label: "ACE-Step 1.5 XL Turbo",
      installed: false,
      ready: false,
      compatible: false,
      blocked: true,
      blockReason: "AI tools are still being checked.",
      message: "Checking ACE-Step setup...",
    },
    "stable-audio-3-medium": {
      id: "stable-audio-3-medium",
      label: "Stable Audio 3 Medium",
      installed: false,
      ready: false,
      compatible: false,
      blocked: true,
      blockReason: "Stable Audio 3 has not been imported yet.",
      message: "Import the Stable Audio 3 Medium Hugging Face snapshot to enable this model.",
      attribution: "Powered by Stability AI",
      licenseAccepted: false,
    },
  },
  lastPhase: "checking",
  fallbackAttempted: false,
  restartRequired: false,
  selectedFeatures: ["stemSeparation"],
  requestedFeatures: ["stemSeparation"],
  installedFeatures: [],
  hardware: {
    schemaVersion: 1,
    gpuBackend: "none",
    systemRamMb: 0,
    systemRamGb: 0,
    gpuMemoryMb: 0,
    gpuMemoryGb: 0,
    gpuMemoryDetected: false,
    audioGenerationGpuSupported: false,
    requirements: {
      stemSeparation: { minSystemRamMb: 8192 },
      audioGeneration: { minSystemRamMb: 16384, minGpuMemoryMb: 8192, supportedGpuBackends: ["cuda", "rocm"] },
    },
  },
  features: {
    stemSeparation: {
      id: "stemSeparation",
      label: "Stem Separation",
      selected: true,
      installed: false,
      ready: false,
      compatible: false,
      blocked: false,
      requiresGpu: false,
      minSystemRamMb: 8192,
    },
    audioGeneration: {
      id: "audioGeneration",
      label: "Audio Generation",
      installed: false,
      ready: false,
      compatible: false,
      blocked: true,
      blockReason: "supported GPU with at least 8 GB memory was not detected",
      requiresGpu: true,
      minSystemRamMb: 16384,
      minGpuMemoryMb: 8192,
      supportedGpuBackends: ["cuda", "rocm"],
    },
  },
};

// ============================================
// Type Definitions
// ============================================

export type TrackType = "audio" | "midi" | "instrument" | "bus" | "ai";
export type InputType = "mono" | "stereo" | "midi";
export type AITrackGenerationState = "idle" | "loading" | "generating" | "error";
export type PianoRollTool =
  | "select"
  | "draw"
  | "erase"
  | "range"
  | "trim"
  | "split"
  | "glue"
  | "mute"
  | "velocity"
  | "line"
  | "zoom"
  | "pan";
export type PianoRollLaneKind =
  | "velocity"
  | "noteOffVelocity"
  | "chance"
  | "velocityVariance"
  | "pitchBend"
  | "programBank"
  | "channelPressure"
  | "polyPressure"
  | "cc7"
  | "cc14";
export type PianoRollLaneInterpolation = "step" | "linear" | "curve" | "parabola";

export interface PianoRollVisibleLane {
  id: string;
  kind: PianoRollLaneKind;
  label: string;
  height: number;
  cc?: number;
  interpolation?: PianoRollLaneInterpolation;
  preset?: string;
}

export const DEFAULT_PIANO_ROLL_VISIBLE_LANES: PianoRollVisibleLane[] = [
  { id: "velocity", kind: "velocity", label: "Velocity", height: 72, interpolation: "step" },
  { id: "pitch-bend", kind: "pitchBend", label: "Pitch Bend", height: 96, interpolation: "linear" },
  { id: "cc-1", kind: "cc7", label: "CC#1 Modulation", height: 88, cc: 1, interpolation: "linear", preset: "modulation" },
];

export type MidiEditorSessionMode = "docked" | "windowed";

export interface MidiEditorSession {
  sessionId: string;
  trackId: string;
  clipId: string;
  mode: MidiEditorSessionMode;
  selectedNoteIds: string[];
  midiEditRange: MIDIEditRange | null;
  editCursorTime: number | null;
  activeTool: PianoRollTool;
  visibleLanes: PianoRollVisibleLane[];
  activeLaneId: string;
  scrollY: number;
  windowPixelsPerSecond: number;
  windowScrollX: number;
  openedAt: number;
  updatedAt: number;
}

// MIDI Event structure
export interface MIDIEvent {
  notePairId?: string; // Optional editor identity linking a note's onset and release; never a MIDI wire field.
  timestamp: number; // Time in seconds from clip start
  type: "noteOn" | "noteOff" | "cc" | "pitchBend" | "programChange" | "channelPressure" | "polyPressure";
  channel?: number; // 1-16 for serialized/scheduled MIDI, undefined = track/default channel
  note?: number; // 0-127 for note events
  velocity?: number; // 0-127 for note events
  releaseVelocity?: number; // 0-127 note-off velocity when available
  controller?: number; // CC number
  value?: number; // CC value or pitch bend
  pitchBend?: number; // Per-note pitch bend, -1.0 to +1.0
  pressure?: number; // Per-note pressure/aftertouch, 0.0 to 1.0
  slide?: number; // Per-note slide (CC74), 0.0 to 1.0
  probability?: number; // 0.0-1.0 deterministic playback chance
  chance?: number; // Alias for probability; accepts 0.0-1.0 or 0-100 project data
  playCount?: number; // Maximum loop iteration count, 1 = first visible pass only
  velocityVariance?: number; // +/- velocity randomization, deterministic per rendered event
  centOffset?: number; // Per-note detune metadata in cents
  muted?: boolean;
}

// CC Event for MIDI CC lane editing
export interface MIDICCEvent {
  cc: number;       // CC number (e.g. 1=Mod, 7=Vol, 10=Pan, 11=Expr, 64=Sustain)
  time: number;     // Time in seconds from clip start
  value: number;    // 0-127
  channel?: number; // 1-16, undefined = track/default channel
  probability?: number;
  chance?: number;
  playCount?: number;
  interpolation?: "step" | "linear" | "curve" | "parabola";
}

// MIDI Clip structure
export interface MIDIClip {
  preserveExactTiming?: boolean; // Captured MIDI retains same-sample releases, including chased pedal-held voices.
  id: string;
  name: string;
  startTime: number; // Position on timeline in seconds
  duration: number; // Duration in seconds
  offset?: number; // Non-destructive trim offset into the MIDI source, in seconds
  sourceStart?: number; // Start inside the editable MIDI source, in seconds
  sourceLength?: number; // Editable MIDI source length, in seconds
  loopEnabled?: boolean; // When true, timeline expansion repeats the source
  loopOffset?: number; // Phase offset into the MIDI source loop, in seconds
  loopLength?: number; // Legacy/source loop length for repeated MIDI phrase editing
  events: MIDIEvent[];
  ccEvents?: MIDICCEvent[]; // CC lane events for piano roll editing
  quantizeBackup?: {
    events: MIDIEvent[];
    ccEvents?: MIDICCEvent[];
  };
  color: string;
  groupId?: string; // Timeline item group shared with audio or MIDI clips
  muted?: boolean;
  locked?: boolean;
  harmonySource?: HarmonySource;
  drumPattern?: DrumPatternSource;
  sourceTempoInfo?: MIDIExportOptions; // Original imported musical map; optional for recorded/legacy clips
}

// Type guards for clip discrimination
export function isMIDIClip(clip: AudioClip | MIDIClip): clip is MIDIClip {
  return "events" in clip && Array.isArray(clip.events);
}
export function isAudioClip(clip: AudioClip | MIDIClip): clip is AudioClip {
  return "filePath" in clip;
}

export type MIDITrackEffectType = "arpeggiator" | "pitch" | "velocity" | "time";
export type MIDIArpeggiatorMode = "up" | "down" | "upDown" | "asPlayed";

export interface MIDITrackEffect {
  id: string;
  type: MIDITrackEffectType;
  enabled: boolean;
  semitones?: number;
  scale?: number;
  offset?: number;
  offsetMs?: number;
  gridSeconds?: number;
  swing?: number;
  rateSeconds?: number;
  gate?: number;
  mode?: MIDIArpeggiatorMode;
  octaves?: number;
}

export interface MIDINoteClipboardItem {
  noteNumber: number;
  startTime: number;
  duration: number;
  velocity: number;
  pitchBend?: number;
  pressure?: number;
  slide?: number;
  muted?: boolean;
}

export interface MIDIEditRange {
  startTime: number;
  endTime: number;
  minNote: number;
  maxNote: number;
  includeCC: boolean;
}

export interface MIDIQuantizeSettings {
  presetId?: string;
  gridSize?: GridSize;
  gridSeconds: number;
  strength: number;
  mode?: "start" | "starts" | "end" | "ends" | "both" | "startsAndEnds" | "length" | "fixedLength";
  swing?: number;
  groovePreset?: "straight" | "swingLight" | "swingHeavy" | "laidBack16" | "push16";
  tupletDivisions?: number;
  catchRangeMs?: number;
  safeRangeMs?: number;
  randomizeMs?: number;
  fixedLength?: number;
  moveControllers?: boolean;
}

export interface MIDIRangeClipboard {
  rangeLength: number;
  notes: MIDINoteClipboardItem[];
  ccEvents: Array<{ cc: number; time: number; value: number }>;
  sourceTrackId: string | null;
  sourceClipId: string | null;
  isCut: boolean;
}

// Supports built-in params plus plugin params like "plugin_0_3" (fxIndex_paramIndex)
export type AutomationParam = "volume" | "pan" | "mute" | (string & {});
export type AutomationModeType = "off" | "read" | "write" | "touch" | "latch";
export type AutomationWriteBehavior = "touch" | "latch" | "overwrite" | "touch-latch" | "cross-over";
export const AUTOMATION_LANE_HEIGHT = 60; // px per visible automation lane
export const MIN_AUTOMATION_LANE_HEIGHT = 24;
export const MAX_AUTOMATION_LANE_HEIGHT = 240;
export const DEFAULT_HORIZONTAL_SCROLLBAR_HEIGHT = 16;
export const BOTTOM_INTERACTION_BUFFER = 32;
export const TRACK_CLIP_VERTICAL_PADDING = 5;
export const MASTER_TRACK_HEADER_BASE_HEIGHT = 38;

export interface AutomationPoint {
  /** Stable frontend identity; legacy project points are assigned one on load/use. */
  id?: string;
  time: number; // Position in seconds
  value: number; // 0.0 to 1.0 normalized value
}

export interface AutomationLane {
  id: string;
  label?: string;
  metadata?: import("./automationParams").AutomationParameterMetadata;
  unavailableParameter?: { param: string; pluginPath: string; fxKey?: string; safe?: boolean; parameterOnly?: boolean; manualRecoveryRequired?: boolean };
  param: AutomationParam;
  points: AutomationPoint[];
  visible: boolean;
  mode: AutomationModeType;
  armed: boolean;
  readEnabled: boolean;
  /** Per-lane editor height. Omitted lanes use AUTOMATION_LANE_HEIGHT. */
  height?: number;
}

export interface AutomationSuspendSnapshot {
  showAutomation: boolean;
  automationReadEnabled?: boolean;
  automationWriteEnabled?: boolean;
  automationEnabled?: boolean;
  lanes: Record<string, { visible: boolean; armed: boolean; mode: AutomationModeType; readEnabled?: boolean }>;
}

export interface AutomationPreviewValue {
  laneId: string;
  param: string;
  label: string;
  value: number;
  originalValue: number;
  revision: number;
  pending: boolean;
  beforePoints: string;
  metadataKey: string;
}
export interface AutomationPreviewSession {
  id: string;
  trackId: string;
  projectEpoch: number;
  phase: "active" | "punching" | "writing" | "restoring";
  values: Record<string, AutomationPreviewValue>;
}

export interface AutomationJoinSession {
  projectEpoch:number;
  time:number;
  prepared?:boolean;
  preparing?:boolean;
  entries:Array<{trackId:string;laneId:string;param:string;value:number;metadataKey:string;pointsKey:string;punched:boolean}>;
}

/** Runtime editor ownership for a track or master automation lane/point. */
export type AutomationSelectionTarget =
  | {
      kind: "track";
      trackId: string;
      laneId: string;
      pointId: string | null;
    }
  | {
      kind: "master";
      laneId: string;
      pointId: string | null;
    };

export type AutomationLaneSelectionTarget =
  | { kind: "track"; trackId: string; laneId: string }
  | { kind: "master"; laneId: string };

// ===== Automation Layout Helpers =====

export function getAutomationLaneHeight(
  lane: Pick<AutomationLane, "height">,
): number {
  const height = Number.isFinite(lane.height)
    ? lane.height as number
    : AUTOMATION_LANE_HEIGHT;
  return Math.max(
    MIN_AUTOMATION_LANE_HEIGHT,
    Math.min(MAX_AUTOMATION_LANE_HEIGHT, height),
  );
}

export function getAutomationLaneOffset(
  lanes: readonly Pick<AutomationLane, "height">[],
  laneIndex: number,
): number {
  let offset = 0;
  for (let index = 0; index < Math.max(0, laneIndex); index += 1) {
    const lane = lanes[index];
    if (lane) offset += getAutomationLaneHeight(lane);
  }
  return offset;
}

export function getEffectiveTrackHeight(
  track: Pick<Track, "showAutomation" | "automationLanes"> & Partial<Pick<Track, "clips" | "takeComps" | "takeLaneClipId" | "linkedVideoOwner">>,
  baseTrackHeight: number,
): number {
  const compHeight = takeLaneHeight({ clips: track.clips ?? [], takeComps: track.takeComps, takeLaneClipId: track.takeLaneClipId });
  const contentHeight = baseTrackHeight * (hasLinkedVideoAudio(track) ? 2 : 1);
  if (!track.showAutomation) return contentHeight + compHeight;
  const visibleLanes = track.automationLanes.filter((l) => l.visible);
  return contentHeight + compHeight + visibleLanes.reduce(
    (height, lane) => height + getAutomationLaneHeight(lane),
    0,
  );
}

function getTrackHeaderControlWidth(track: Pick<Track, "type">): number {
  const commonWidth = 30 + 20 + 126 + 50 + 50 + 50;
  if (track.type === "audio") return commonWidth + 96;
  if (track.type === "ai") return commonWidth + 128;
  if (track.type === "instrument") return commonWidth + 188;
  if (track.type === "midi") return commonWidth + 170;
  return commonWidth;
}

export function getMinTrackHeaderHeight(
  track: Pick<Track, "type">,
  tcpWidth: number,
): number {
  const usable = Math.max(60, tcpWidth - 44);
  const rowHeight = 24;
  const gapY = 2;
  const padY = 8;
  const rows = Math.max(
    1,
    Math.ceil(getTrackHeaderControlWidth(track) / usable),
  );
  return rows * rowHeight + (rows - 1) * gapY + padY;
}

export function getTrackClipBodyHeight(
  track: Pick<Track, "type">,
  baseTrackHeight: number,
): number {
  const minBodyHeight =
    track.type === "midi" || track.type === "instrument" ? 56 : 32;
  return Math.max(minBodyHeight, baseTrackHeight - 10);
}

export function getTimelineClipMetrics(
  track: Pick<Track, "type">,
  baseTrackHeight: number,
) {
  const clipHeight = Math.min(
    baseTrackHeight - 2,
    getTrackClipBodyHeight(track, baseTrackHeight),
  );
  const clipInsetY = Math.max(
    2,
    Math.floor((baseTrackHeight - clipHeight) / 2),
  );

  return {
    clipHeight,
    clipInsetY,
    clipTopPadding: clipInsetY,
    clipBottomPadding: Math.max(2, baseTrackHeight - clipInsetY - clipHeight),
  };
}

export function getTimelineRowMetrics(
  track: Pick<Track, "type" | "showAutomation" | "automationLanes"> & Partial<Pick<Track, "clips" | "takeComps" | "takeLaneClipId" | "linkedVideoOwner">>,
  baseTrackHeight: number,
) {
  return {
    rowHeight: getEffectiveTrackHeight(track, baseTrackHeight),
    contentHeight: baseTrackHeight * (hasLinkedVideoAudio(track) ? 2 : 1),
    ...getTimelineClipMetrics(track, baseTrackHeight),
  };
}

export function getMasterTrackHeaderHeight(visibleLaneCount: number) {
  return (
    MASTER_TRACK_HEADER_BASE_HEIGHT +
    visibleLaneCount * AUTOMATION_LANE_HEIGHT
  );
}

export function getMinimumVisibleTrackHeight(
  tracks: Pick<Track, "type">[],
  tcpWidth: number,
): number {
  if (tracks.length === 0) {
    return getMinTrackHeaderHeight({ type: "audio" }, tcpWidth);
  }
  return tracks.reduce(
    (maxHeight, track) =>
      Math.max(maxHeight, getMinTrackHeaderHeight(track, tcpWidth)),
    0,
  );
}

export function getTrackYPositions(
  tracks: Track[],
  baseTrackHeight: number,
): { trackYs: number[]; totalHeight: number } {
  const trackYs: number[] = [];
  let y = 0;
  for (const track of tracks) {
    trackYs.push(y);
    y += getEffectiveTrackHeight(track, baseTrackHeight);
  }
  return { trackYs, totalHeight: y };
}

export function getTrackAtY(
  y: number,
  tracks: Track[],
  trackYs: number[],
  baseTrackHeight: number,
): { trackIndex: number; isInClipArea: boolean; laneIndex: number } | null {
  // Binary search for the track containing y
  let lo = 0;
  let hi = tracks.length - 1;
  let trackIndex = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (trackYs[mid] <= y) {
      trackIndex = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (trackIndex < 0 || trackIndex >= tracks.length) return null;

  const localY = y - trackYs[trackIndex];
  const contentHeight = baseTrackHeight * (hasLinkedVideoAudio(tracks[trackIndex]) ? 2 : 1);
  if (localY < contentHeight) {
    return { trackIndex, isInClipArea: true, laneIndex: -1 };
  }
  // In automation lane area
  const laneY = localY - contentHeight - takeLaneHeight(tracks[trackIndex]);
  if (laneY < 0) return { trackIndex, isInClipArea: false, laneIndex: -1 };
  const visibleLanes = tracks[trackIndex].automationLanes.filter((l) => l.visible);
  let laneTop = 0;
  for (let laneIndex = 0; laneIndex < visibleLanes.length; laneIndex += 1) {
    laneTop += getAutomationLaneHeight(visibleLanes[laneIndex]);
    if (laneY < laneTop) {
      return { trackIndex, isInClipArea: false, laneIndex };
    }
  }
  return null;
}

export interface AudioClip {
  dialoguePlacement?: import("../utils/dialoguePlacement").DialoguePlacement;
  linkedVideo?: import("../utils/linkedVideo").LinkedVideo;
  launcherStretch?: { version: 1; source: AudioClip; beats: number; downbeatSeconds: number; loopCrossfadeSamples: number; latencyCompensated: true };
  speechSynthesis?: import("../utils/speechSynthesis").SpeechProvenance;
  pitchSession?: PitchEditSession;
  recoveryJobId?: string;
  id: string;
  filePath: string;
  pitchCorrectionSourceFilePath?: string; // Immutable source audio for repeated pitch renders
  name: string;
  startTime: number; // Position on timeline in seconds
  duration: number; // Duration in seconds
  offset: number; // Start offset within source file
  pitchCorrectionSourceOffset?: number; // Offset into the immutable source audio
  color: string;
  volumeDB: number; // Per-clip gain (-60 to +12 dB)
  fadeIn: number; // Fade in length (seconds)
  fadeOut: number; // Fade out length (seconds)
  sampleRate?: number; // Source file sample rate (for waveform display)
  muted?: boolean; // Per-clip mute (skipped during playback)
  groupId?: string; // Clip group ID for grouped editing
  locked?: boolean; // Prevent moving/resizing/deleting
  reversed?: boolean; // True if audio has been reversed (Phase 9A)
  fadeInShape?: number; // 0=linear, 1=equal_power, 2=s_curve, 3=log, 4=exp
  fadeOutShape?: number;
  playbackRate?: number; // Time stretch factor (1.0 = normal)
  pitchSemitones?: number; // Pitch shift in semitones
  originalFilePath?: string; // Original file before time stretch/pitch shift (for undo)
  freeY?: number; // Free positioning Y offset in pixels
  takes?: AudioClip[]; // Alternative takes for comping
  takeStartOffset?: number; // Nested pass start relative to its parent clip, in seconds (not a file offset)
  activeTakeIndex?: number; // Which take is active (undefined = main clip)
  compSessionId?: string;
  warp?: AudioWarpState;
  sourceLength?: number; // Full duration of source audio file (for resize clamping after split)
  gainEnvelope?: Array<{ time: number; gain: number }>; // Per-clip gain envelope (time relative to clip start, gain 0.0-2.0)
  crossfadeLayers?: ClipCrossfadeLayer[]; // Independent multiplicative handoffs; manual envelope/fades remain intact
  importStatus?: "probing" | "preparingPlayback" | "ready" | "failed";
  waveformStatus?: "preview" | "building" | "ready";
}

export interface AIClipGenerationRange {
  start: number;
  end: number;
}

export interface AddGeneratedSourceAudioOptions {
  recoveryJobId?: string;
  sourceTrackId: string;
  sourceClipId: string;
  workflowId: AIWorkflowId;
  filePath: string;
  clipName?: string;
  extensionDuration?: number;
  stillValid?: () => boolean;
}

export interface AddTrackOptions {
  backendAlreadyCreated?: boolean;
  /** Internal compound edits can own track insertion in their parent command. */
  recordUndo?: boolean;
}

export interface TempoMarker {
  id: string;
  time: number; // Position in seconds
  tempo: number; // BPM at this point
}

export interface Marker {
  id: string;
  time: number;
  name: string;
  color: string;
}

export interface Region {
  id: string;
  name: string;
  startTime: number;
  endTime: number;
  color: string;
}

export interface Track {
  assistedMix?: import("../utils/assistedStrip").AssistedMix;
  linkedVideoOwner?: boolean;
  id: string;
  name: string;
  color: string;
  type: TrackType; // 'audio', 'midi', or 'instrument'
  inputType: InputType; // 'mono', 'stereo', or 'midi'

  // Audio Controls
  volume: number; // 0.0 to 1.0 (linear)
  volumeDB: number; // -60 to +12 dB
  pan: number; // -1.0 (L) to 1.0 (R)

  // States
  muted: boolean;
  soloed: boolean;
  soloSafe?: boolean;
  armed: boolean;
  monitorEnabled: boolean;
  /** Suppress automatic input return until this track is disarmed. */
  monitorAutoOff?: boolean;
  /** A NAM audition owns the explicit switch. Never persist that temporary return. */
  previewMonitorActive?: boolean;
  recordSafe: boolean; // Phase 3.3 — prevents arming

  // Metering
  meterLevel: number;
  peakLevel: number;
  clipping: boolean;

  // Input Configuration (Audio tracks)
  inputChannel: string | null;
  inputStartChannel: number;
  inputChannelCount: number;

  // MIDI Configuration (MIDI/Instrument tracks)
  midiInputDevice?: string;
  midiChannel?: number; // 0 = all, 1-16 = specific channel
  midiPitchBendRangeUp?: number;
  midiPitchBendRangeDown?: number;
  midiPitchBendRangeLinked?: boolean;
  instrumentPlugin?: string;
  /** Retain an offline dedicated instrument without advertising a live processor. */
  unavailableInstrument?: {
    pluginPath: string;
    state: string;
    savedTrackType: Track["type"];
    precisionOverride?: "float32";
    safeParams: string[];
    safeParameters: import("../utils/automationRecovery").SavedSafeParameter[];
  };
  builtInInstrument?: "synth" | "piano" | "drums";
  samplerSamplePath?: string;
  samplerRootNote?: number;
  samplerSourceType?: "audio" | "soundfont";
  articulationMapId?: string;
  midiEffects?: MIDITrackEffect[];

  // FX counts (for visual indicators)
  inputFxCount: number;
  trackFxCount: number;
  fxBypassed: boolean; // All FX bypassed (on/off toggle)

  // Automation
  automationLanes: AutomationLane[];
  automationSafeParams?: string[];
  unavailableFX?: import("../utils/automationRecovery").UnavailableFXSlot[];
  showAutomation: boolean;
  automationReadEnabled: boolean;
  automationWriteEnabled: boolean;
  automationTrimWriteEnabled?: boolean;
  trimVolumeDB?: number;
  automationEnabled: boolean;
  suspendedAutomationState?: AutomationSuspendSnapshot | null;

  // Freeze
  frozen: boolean;
  freezeFilePath?: string;
  freezeCaptureStage?: "postInsert";
  frozenOriginalClips?: AudioClip[]; // Saved clips before freeze (for unfreeze restore)
  frozenOriginalMIDIClips?: MIDIClip[];
  frozenOriginalFxBypassed?: boolean;
  frozenInputFXBypassSnapshot?: boolean[];
  frozenTrackFXBypassSnapshot?: boolean[];

  // Comping / Takes
  takes: AudioClip[][]; // Array of take lanes (each lane is an array of clips)
  takeComps?: TakeComp[];
  takeLaneClipId?: string;
  activeTakeIndex: number; // Which take lane is active (0 = main clips)

  // Sends (Phase 11)
  sends: Array<{
    destTrackId: string;
    level: number;
    pan: number;
    enabled: boolean;
    preFader: boolean;
    phaseInvert: boolean;
    sourceChannel?: number; // Zero-based start of a stereo plugin-output pair; old projects use 0.
    trimDB?: number;
  }>;

  // Routing (Track IO)
  phaseInverted: boolean;
  stereoWidth: number;           // 0-200%, 100% = normal
  masterSendEnabled: boolean;
  outputStartChannel: number;
  outputChannelCount: number;
  playbackOffsetMs: number;
  trackChannelCount: number;     // 1-8
  midiOutputDevice: string;
  midiOutputMergeKeys?: boolean;

  // Visual
  icon?: string; // Track icon ID (microphone, guitar, bass-guitar, drums, keys, bus, master, midi, folder, piano)
  notes?: string; // Free-form track notes/comments
  waveformZoom?: number; // Waveform vertical zoom factor (0.1 to 5.0, default 1.0)
  spectralView?: boolean; // Show spectrogram instead of waveform
  aiMusicModelId?: AiMusicModelId;
  aiWorkflow?: string;
  aiWorkflowParams?: Record<string, unknown>;
  aiGenerationState?: AITrackGenerationState;
  aiGenerationProgress?: number;
  aiGenerationError?: string;
  aiGenerationPhase?: string;
  aiGenerationMessage?: string;
  aiGenerationBackend?: string;
  aiGenerationElapsedMs?: number;
  aiGenerationHeartbeatTs?: number;
  aiGenerationPhaseProgress?: number;
  aiGenerationEtaMs?: number;
  aiGenerationRunMode?: "cold" | "warm";
  aiGenerationRuntimeProfile?: string;
  aiGenerationLmModel?: string;
  aiGenerationStatusNote?: string;
  aiGenerationFailureKind?: string;
  aiGenerationSessionMode?: "persistent" | "oneshot" | "oneshot-fallback" | string;
  aiGenerationWorkerExitCode?: number;
  aiGenerationLastStdoutLine?: string;
  aiGenerationLastStderrLine?: string;
  aiGenerationAttemptMode?: "lm_dit" | "dit_only" | "dit_only_retry" | string;
  aiGenerationAttemptIndex?: number;
  aiGenerationProtocolVersion?: number;
  aiGenerationScriptVersion?: string;
  aiGenerationRequestId?: string;
  aiGenerationPriorFailure?: string;
  aiGenerationLastProgressAgeMs?: number;
  aiGenerationTracePath?: string;
  aiGenerationFailureDetail?: string;
  aiGenerationLmBackend?: string;
  aiGenerationLmStage?: string;

  // Folder tracks
  isFolder?: boolean; // True if this track is a folder track
  parentFolderId?: string; // ID of parent folder track (for nesting)
  folderCollapsed?: boolean; // Whether folder children are hidden

  // VCA fader
  vcaGroupId?: string; // VCA group this track belongs to (leader track acts as VCA fader)
  isVCALeader?: boolean; // True if this track is the VCA fader controlling the group

  // Clips
  clips: AudioClip[];
  midiClips: MIDIClip[];
}

export interface TransportState {
  isPlaying: boolean;
  isRecording: boolean; // True when transport is playing AND tracks are armed
  isPaused: boolean;
  currentTime: number; // Playhead position in seconds
  tempo: number; // BPM
  tempoIntent?: import("../utils/importTempo").TempoIntent;
  importBatch?: string[];
  loopEnabled: boolean;
  loopStart: number; // seconds
  loopEnd: number; // seconds
  punchEnabled: boolean; // Phase 3.1 — punch in/out
  punchStart: number; // seconds
  punchEnd: number; // seconds
}

// Recording clip info for live visualization
export interface RecordingClip {
  trackId: string;
  startTime: number;
}

export interface RecordSession {
  id: string;
  startTime: number;
  trackIds: string[];
  dialoguePunch?: DialoguePunch;
  nativeAudioCycle?: boolean;
}

export interface DialoguePunch {
  inputLatencySeconds: number;
  sampleRate: number;
  id: string;
  trackId: string;
  start: number;
  end: number;
}

export interface RecordingMIDIPreviewActiveNote {
  note: number;
  startTimestamp: number;
}

export interface RecordingMIDIPreview {
  generation: number;
  recordingStartTime: number;
  totalEventCount: number;
  events: MIDIEvent[];
  activeNotes: RecordingMIDIPreviewActiveNote[];
}

// Audio Device Setup (for dynamic input channel list)
export interface AudioDeviceSetup {
  deviceType: string;
  inputDevice: string;
  outputDevice: string;
  sampleRate: number;
  bufferSize: number;
  numInputChannels: number;
  numOutputChannels: number;
  numActiveInputChannels?: number;
  numActiveOutputChannels?: number;
  inputChannelNames?: string[];
  outputChannelNames?: string[];
  activeInputChannelIndices?: number[];
  activeOutputChannelIndices?: number[];
  channelActivationPolicy?: string;
  forcesAllDeviceChannels?: boolean;
}

const INPUT_PROFILE_SETTINGS_KEY = "openstudio.inputProfiles.v1";

interface PersistedInputProfileSettings {
  schemaVersion: 1;
  keyboardProfileId: KeyboardShortcutProfileId;
  mouseProfileId: KeyboardShortcutProfileId;
  onboardingSeen: boolean;
}

const DEFAULT_INPUT_PROFILE_SETTINGS: PersistedInputProfileSettings = {
  schemaVersion: 1,
  keyboardProfileId: "openstudio",
  mouseProfileId: "openstudio",
  onboardingSeen: false,
};

function getStoredInputProfileSettings(): PersistedInputProfileSettings {
  const stored = getStoredJSON<Partial<PersistedInputProfileSettings>>(
    INPUT_PROFILE_SETTINGS_KEY,
    DEFAULT_INPUT_PROFILE_SETTINGS,
  );
  return {
    schemaVersion: 1,
    keyboardProfileId: isKeyboardShortcutProfileId(stored.keyboardProfileId)
      ? stored.keyboardProfileId
      : "openstudio",
    mouseProfileId: isKeyboardShortcutProfileId(stored.mouseProfileId)
      ? stored.mouseProfileId
      : "openstudio",
    onboardingSeen: stored.onboardingSeen === true,
  };
}

function persistInputProfileSettings(settings: Omit<PersistedInputProfileSettings, "schemaVersion">): boolean {
  try {
    const storage = getBrowserStorage();
    if (!storage) return false;
    storage.setItem(INPUT_PROFILE_SETTINGS_KEY, JSON.stringify({
      schemaVersion: 1,
      ...settings,
    } satisfies PersistedInputProfileSettings));
    return true;
  } catch {
    // Storage can be unavailable in private/embedded browser contexts.
    return false;
  }
}

const initialInputProfileSettings = getStoredInputProfileSettings();
const initialMouseModifierOverrides = loadStoredMouseModifierOverrides();

function persistCustomKeyboardProfiles(
  profiles: readonly CustomKeyboardShortcutProfile[],
  activeProfileId: string | null,
): boolean {
  const payload = {
    schemaVersion: CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION,
    activeProfileId,
    profiles,
  } satisfies PersistedCustomKeyboardProfiles;
  if (!parsePersistedCustomKeyboardProfiles(payload)) return false;
  try {
    const storage = getBrowserStorage();
    if (!storage) return false;
    storage.setItem(CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // Storage can be unavailable in private/embedded browser contexts.
    return false;
  }
}

function restoreStoredValue(storage: Storage, key: string, value: string | null): void {
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

/**
 * Custom-profile activation spans two local-storage records: the profile
 * collection owns the active overlay, while the input settings own its base
 * keyboard profile. Snapshot both records and roll both back if either write
 * fails so the next launch cannot observe a half-committed selection.
 */
function persistInputAndCustomKeyboardProfiles(
  settings: Omit<PersistedInputProfileSettings, "schemaVersion">,
  profiles: readonly CustomKeyboardShortcutProfile[],
  activeProfileId: string | null,
): boolean {
  const inputPayload = JSON.stringify({
    schemaVersion: 1,
    ...settings,
  } satisfies PersistedInputProfileSettings);
  const customPayload = {
    schemaVersion: CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION,
    activeProfileId,
    profiles,
  } satisfies PersistedCustomKeyboardProfiles;
  if (!parsePersistedCustomKeyboardProfiles(customPayload)) return false;

  try {
    const storage = getBrowserStorage();
    if (!storage) return false;
    const previousInput = storage.getItem(INPUT_PROFILE_SETTINGS_KEY);
    const previousCustom = storage.getItem(CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY);
    try {
      storage.setItem(INPUT_PROFILE_SETTINGS_KEY, inputPayload);
      storage.setItem(CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY, JSON.stringify(customPayload));
      return true;
    } catch {
      // localStorage has no multi-key transaction. Best-effort restoration is
      // safe here because both snapshots were captured before either write.
      try {
        restoreStoredValue(storage, CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY, previousCustom);
      } catch {
        // A hostile/unavailable Storage implementation may reject rollback too.
      }
      try {
        restoreStoredValue(storage, INPUT_PROFILE_SETTINGS_KEY, previousInput);
      } catch {
        // See note above; frontend state still remains unchanged.
      }
      return false;
    }
  } catch {
    // Storage can be unavailable in private/embedded browser contexts.
    return false;
  }
}

function getStoredCustomKeyboardProfiles(): PersistedCustomKeyboardProfiles {
  try {
    const storage = getBrowserStorage();
    const raw = storage?.getItem(CUSTOM_KEYBOARD_PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = parsePersistedCustomKeyboardProfiles(JSON.parse(raw));
      if (parsed) return parsed;
    }

    const legacyRaw = storage?.getItem(LEGACY_CUSTOM_SHORTCUTS_STORAGE_KEY);
    const migrated = migrateLegacyCustomShortcuts(
      legacyRaw ? JSON.parse(legacyRaw) : {},
      initialInputProfileSettings.keyboardProfileId,
    );
    if (migrated.profiles.length > 0) {
      persistCustomKeyboardProfiles(migrated.profiles, migrated.activeProfileId);
    }
    return migrated;
  } catch {
    return {
      schemaVersion: CUSTOM_KEYBOARD_PROFILE_SCHEMA_VERSION,
      activeProfileId: null,
      profiles: [],
    };
  }
}

const initialCustomKeyboardProfiles = getStoredCustomKeyboardProfiles();
const initialActiveCustomKeyboardProfile = initialCustomKeyboardProfiles.profiles.find(
  (profile) => profile.id === initialCustomKeyboardProfiles.activeProfileId,
);

interface CustomKeyboardProfileStateSlice {
  customShortcuts: CustomShortcutMap;
  customKeyboardProfiles: readonly CustomKeyboardShortcutProfile[];
  activeCustomKeyboardProfileId: string | null;
  keyboardShortcutProfileId: KeyboardShortcutProfileId;
}

function uniqueCustomKeyboardProfileName(
  profiles: readonly CustomKeyboardShortcutProfile[],
  requested: string,
  excludedId?: string,
): string {
  const base = normalizeCustomProfileName(requested);
  const occupied = new Set(
    profiles
      .filter((profile) => profile.id !== excludedId)
      .map((profile) => profile.name.toLocaleLowerCase()),
  );
  if (!occupied.has(base.toLocaleLowerCase())) return base;
  let suffix = 2;
  while (true) {
    const suffixText = ` ${suffix}`;
    const candidate = `${base.slice(0, 64 - suffixText.length).trimEnd()}${suffixText}`;
    if (!occupied.has(candidate.toLocaleLowerCase())) return candidate;
    suffix += 1;
  }
}

function commitActiveCustomShortcutBindings(
  state: CustomKeyboardProfileStateSlice,
  bindings: CustomShortcutMap,
): Pick<
  CustomKeyboardProfileStateSlice,
  "customShortcuts" | "customKeyboardProfiles" | "activeCustomKeyboardProfileId"
> | null {
  const normalizedBindings = normalizeCustomShortcutMap(bindings);
  if (!normalizedBindings) {
    return {
      customShortcuts: state.customShortcuts,
      customKeyboardProfiles: state.customKeyboardProfiles,
      activeCustomKeyboardProfileId: state.activeCustomKeyboardProfileId,
    };
  }
  const timestamp = Date.now();
  let activeProfileId = state.activeCustomKeyboardProfileId;
  let profiles = [...state.customKeyboardProfiles];
  const activeIndex = profiles.findIndex((profile) => profile.id === activeProfileId);
  if (activeIndex >= 0) {
    profiles[activeIndex] = {
      ...profiles[activeIndex],
      bindings: normalizedBindings,
      updatedAt: timestamp,
    };
  } else {
    if (profiles.length >= MAX_CUSTOM_KEYBOARD_PROFILES) {
      return {
        customShortcuts: state.customShortcuts,
        customKeyboardProfiles: state.customKeyboardProfiles,
        activeCustomKeyboardProfileId: state.activeCustomKeyboardProfileId,
      };
    }
    activeProfileId = createCustomKeyboardProfileId();
    profiles.push({
      id: activeProfileId,
      name: uniqueCustomKeyboardProfileName(profiles, "Custom Shortcuts"),
      baseProfileId: state.keyboardShortcutProfileId,
      bindings: normalizedBindings,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }
  if (!persistCustomKeyboardProfiles(profiles, activeProfileId)) return null;
  return {
    customShortcuts: normalizedBindings,
    customKeyboardProfiles: profiles,
    activeCustomKeyboardProfileId: activeProfileId,
  };
}

// Render Queue Job
export interface RenderJob {
  id: string;
  /** Legacy session-only identity; durable jobs carry a native snapshot. */
  projectEpoch?: number;
  durable?: boolean;
  createdAt?: number;
  projectName?: string;
  warnings?: string[];
  outputCount?: number;
  completedFiles?: string[];
  options: {
    source: RenderSource;
    bounds: RenderBounds;
    startTime: number;
    endTime: number;
    tailLength: number;
    addTail: boolean;
    directory: string;
    fileName: string;
    format: AudioFormat;
    sampleRate: number;
    bitDepth: number;
    channels: string;
    normalize: boolean;
    dither: boolean;
    mp3Bitrate: number;
    oggQuality: number;
    projectName?: string;
    metadata?: import("../utils/renderMetadata").RenderMetadata;
    tracks?: Array<{ id: string; name: string }>;
    selectedTrackIds?: string[];
    selectedClipIds?: string[];
    regions?: Region[];
    selectedRegionIds?: string[];
    razorEdits?: Array<{ trackId: string; start: number; end: number }>;
    ditherType?: DitherType;
    secondaryOutputEnabled?: boolean;
    secondaryOutputFormat?: string;
    secondaryOutputBitDepth?: number;
  };
  status: "pending" | "rendering" | "done" | "error" | "interrupted" | "cancelled";
  error?: string;
}

export type RenderSource = "master" | "selected_tracks" | "stems" | "selected_items" | "selected_items_master" | "razor";
export type RenderBounds = "entire" | "custom" | "time_selection" | "project_regions" | "selected_regions";
export type AudioFormat = "wav" | "aiff" | "flac" | "mp3" | "ogg" | "raw";
export type SampleRate = 44100 | 48000 | 88200 | 96000 | 192000;
export type BitDepth = 16 | 18 | 20 | 22 | 24 | 32;

export interface RenderDialogOptions {
  source: RenderSource;
  bounds: RenderBounds;
  startTime: number;
  endTime: number;
  tailLength: number;
  addTail: boolean;
  directory: string;
  fileName: string;
  format: AudioFormat;
  sampleRate: SampleRate;
  bitDepth: BitDepth;
  channels: "stereo" | "mono";
  normalize: boolean;
  dither: boolean;
  mp3Bitrate: number;
  oggQuality: number;
}

// ============================================
// Mixer Snapshot
// ============================================

export interface MixerSnapshot {
  /** Absent on legacy track-only snapshots. Null captures an empty master stage. */
  masterFinish?: import("../utils/masterFinish").Finish | null;
  name: string;
  timestamp: number;
  tracks: Array<{ id: string; volume: number; pan: number; mute: boolean; solo: boolean; assistedMix?: import("../utils/assistedStrip").AssistedMix | null }>;
}

// ============================================
// Project Template
// ============================================

export interface ProjectTemplate {
  name: string;
  /** Optional complete layout snapshot; legacy templates retain their fields. */
  document?: Record<string, unknown>;
  automationCurveVersion?: number;
  tracks: Track[];
  masterVolume: number;
  masterPan: number;
  masterFinish?: import("../utils/masterFinish").Finish;
  tempo: number;
  timeSignature: { numerator: number; denominator: number };
}

// ============================================
// Store State Interface
// ============================================

export interface DAWState {
  // Tracks
  tracks: Track[];
  selectedTrackId: string | null; // Legacy single selection
  selectedTrackIds: string[]; // Multi-selection support
  lastSelectedTrackId: string | null; // For shift-click range selection

  // Transport
  transport: TransportState;
  recordingClips: RecordingClip[]; // Tracks currently being recorded (for live visualization)
  isPreparingToRecord: boolean;
  recordSession: RecordSession | null; // Runtime-only snapshot used to finalize recording if backend transport updates race
  recordingMIDIPreviews: Record<string, RecordingMIDIPreview>; // Runtime-only MIDI note preview data for in-progress recording
  playStartPosition: number; // Position where play/record was started (for stop behavior)
  timeSelection: { start: number; end: number } | null; // Time selection for rendering/looping

  // Metronome
  metronomeEnabled: boolean;
  metronomePracticeEnabled: boolean;
  metronomePracticePending: boolean;
  metronomePracticeError: string;
  metronomeVolume: number; // 0.0 to 1.0 (linear volume for metronome click)
  metronomeAccentBeats: boolean[]; // Which beats in the bar should be accented (index 0 = beat 1, etc.)
  metronomeTrackId: string | null; // Track ID for the rendered metronome track
  timeSignature: { numerator: number; denominator: number };
  tapTimestamps: number[]; // For tap tempo feature (stores last 8 taps)

  // Project Range
  projectRange: { start: number; end: number }; // Project bounds in seconds

  // Clip Editing
  selectedClipId: string | null; // Last selected (for single-target actions)
  selectedClipIds: string[];     // All selected clips (multi-select)
  selectedLinkedVideoPart: "picture" | "audio";
  linkedVideoRepairClipId: string | null;
  clipboard: {
    clip: AudioClip | MIDIClip | null;
    clips: Array<{ clip: AudioClip | MIDIClip; trackId: string }>; // Multi-clip with track info
    isCut: boolean;
    /** Immediate-cut clipboard: source items were already removed by the cut command. */
    sourceRemoved?: boolean;
    /** Immutable automation source used by Automation Follows Events on paste. */
    automationTracks?: Array<Pick<Track, "id" | "automationLanes">>;
  };
  midiNoteClipboard: {
    notes: MIDINoteClipboardItem[];
    sourceTrackId: string | null;
    sourceClipId: string | null;
    isCut: boolean;
  };
  midiRangeClipboard: MIDIRangeClipboard;

  // Markers and Regions
  markers: Marker[];
  regions: Region[];
  tempoMarkers: TempoMarker[];

  // Master
  masterVolume: number;
  masterPan: number;
  masterFinish?: import("../utils/masterFinish").Finish;
  masterLevel: number;
  masterFxCount: number;
  isMasterMuted: boolean;
  masterMono: boolean;
  masterAutomationLanes: AutomationLane[];
  lastTouchedAutomationParameter?: { trackId: string; param: string; name?: string; value?: number } | null;
  showMasterAutomation: boolean;
  masterAutomationReadEnabled: boolean;
  masterAutomationWriteEnabled: boolean;
  masterAutomationTrimWriteEnabled?: boolean;
  masterTrimVolumeDB?: number;
  automationTrimLiveValues?: Record<string, number>;
  automationPreviewSession?: AutomationPreviewSession | null;
  automationCapturedPreview?: AutomationPreviewSession | null;
  beginAutomationPreview: (trackId: string, laneId: string) => Promise<boolean>;
  setAutomationPreviewValue: (trackId: string, param: string, value: number) => Promise<boolean>;
  captureAutomationPreview: () => Promise<boolean>;
  cancelAutomationPreview: () => Promise<boolean>;
  discardAutomationPreviewCapture: () => void;
  commitAutomationPreview: () => Promise<boolean>;
  punchAutomationPreview: () => Promise<boolean>;
  writeAutomationToBoundary: (boundary: "start" | "end") => boolean;
  automationAutoJoinEnabled?:boolean;
  automationJoinSession?:AutomationJoinSession|null;
  setAutomationAutoJoin: (enabled:boolean) => void;
  prepareAutomationAutoJoin: (startTime:number) => Promise<boolean>;
  setAutomationTrimWrite: (trackId: string, enabled: boolean) => void;
  beginAutomationTrimEdit: (trackId: string, param?: string) => void;
  setAutomationTrimValue: (trackId: string, db: number, param?: string) => void;
  commitAutomationTrimEdit: (trackId: string, param?: string) => void;
  restoreAutomationTrimLiveValues: () => void;
  freezeAutomationTrim: (trackId: string, param?: string, options?: { undoable?: boolean; disarm?: boolean }) => boolean;
  setAutomationTrimCoalesce: (policy: "manual" | "after-pass" | "on-exit") => void;
  masterAutomationEnabled: boolean;
  suspendedMasterAutomationState: AutomationSuspendSnapshot | null;
  automationWriteBehavior: AutomationWriteBehavior;
  masterAutomationSafeParams?: string[];
  masterAutomationSafeParameters?: import("../utils/automationRecovery").SavedSafeParameter[];
  unavailableFXStages?: Partial<Record<"master" | "monitor", FXStageSlotState[]>>;
  retryUnavailableFXStage: (chain: "master" | "monitor") => Promise<boolean>;
  automationTouchReturnSeconds?: number;
  automationTrimCoalesce?: "manual" | "after-pass" | "on-exit";
  automationRecoveryBusy?: boolean;
  retryUnavailableFX: (trackId: string, key: string) => Promise<boolean>;
  refreshPluginAutomationParameters: (trackId: string, prefix: string, parameters: import("../services/NativeBridge").PluginParameterInfo[], pluginPath: string) => void;
  retirePluginAutomationReferences: (trackId: string, param: string) => void;
  setPluginAutomationSafe: (trackId: string, params: string[], safe: boolean) => void;
  setAutomationTouchReturnSeconds: (seconds: number) => void;
  applyAutomationEnvelopeEdit: (trackId: string, laneId: string, points: { id?: string; time: number; value: number }[], description: string) => boolean;
  selectedAutomationTarget: AutomationSelectionTarget | null;

  // Meter state — stored separately from `tracks` so that 10Hz meter updates
  // never give tracks a new array reference.  Only ChannelStrip / TrackHeader
  // subscribe to these; Timeline and App are completely unaffected.
  meterLevels: Record<string, number>;
  midiInputLevels: Record<string, number>;
  peakLevels: Record<string, number>;
  clippingStates: Record<string, boolean>;
  // Automation-interpolated display values — trackId → paramId → display-unit value
  // Updated at ~30fps during playback. Separate from tracks[] to avoid mass re-renders.
  automatedParamValues: Record<string, Record<string, number>>;

  // Record & Edit Modes
  recordMode: "normal" | "overdub" | "replace";
  rippleMode: "off" | "per_track" | "all_tracks";
  playheadStopBehavior: "return-to-start" | "stop-in-place";

  // Auto-Crossfade
  autoCrossfade: boolean;
  defaultCrossfadeLength: number; // seconds

  // Razor Edits (per-track time selections)
  razorEdits: Array<{ trackId: string; start: number; end: number }>;

  // Timeline View
  isTimelineRulerHeld: boolean; // Suppress automatic scrolling for the full press
  isTimelineRulerZooming: boolean; // Runtime-only ownership of a pending or vertical ruler gesture
  pixelsPerSecond: number;
  scrollX: number;
  scrollY: number;
  trackHeight: number; // For Vertical Zoom
  tcpWidth: number; // Track Control Panel width (draggable)
  snapEnabled: boolean;
  snapType: SnapType;
  gridSize: GridSize;
  quantizePresetId: string;
  quantizePresets: QuantizePreset[];
  toolMode: "select" | "split" | "mute" | "smart";

  // UI State
  showMixer: boolean;
  showMasterTrackInTCP: boolean;
  showSettings: boolean;
  showRenderModal: boolean;
  showPluginBrowser: boolean;
  pluginBrowserTrackId: string | null;
  showEnvelopeManager: boolean;
  envelopeManagerTrackId: string | null;
  showChannelStripEQ: boolean;
  channelStripEQTrackId: string | null;
  showTrackRouting: boolean;
  trackRoutingTrackId: string | null;
  showVirtualKeyboard: boolean;
  showUndoHistory: boolean;
  showCommandPalette: boolean;
  showRegionMarkerManager: boolean;
  showClipProperties: boolean;
  showBigClock: boolean;
  bigClockFormat: "time" | "beats";
  showKeyboardShortcuts: boolean;
  showContextualHelp: boolean;
  showGettingStarted: boolean;
  showPreferences: boolean;
  timecodeMode: "time" | "beats" | "smpte";
  smpteFrameRate: 24 | 25 | 29.97 | 30;

  // Accessibility: UI font scaling (0.75 - 1.5, default 1.0)
  uiFontScale: number;
  motionPreference: MotionPreference;
  comfortableControls: boolean;
  showWorkspaceNavigator: boolean;
  showStarterLibrary: boolean;
  showAIHistory: boolean;
  showLocalAssistant: boolean;
  aiGenerationHistory: AIHistoryRecord[];
  stemSeparations: StemRecord[];
  productionDocument: ProductionDocument;
  productionCueId: string;
  cueDrafts: Map<string, { base: LyricCue; value: LyricCue }>;
  pictureDialogueDraft: import("../services/pictureDialogue").PictureDraft | null;
  translationDrafts: Map<string, import("../services/dubbingPreparation").CueTranslationDraft>;
  speechClip?: {trackId:string; clipId:string; projectId:string;range?:{start:number;end:number}|null} | null;
  productionPanel: "legacyNarration" | "narrate" | "dub" | "dialogue" | "lyrics" | "versions" | "score" | "delivery" | null;

  // AI Tools Setup Modal
  showAiToolsSetup: boolean;
  modelSetupRevision: number;
  aiToolsSetupRequestedFeature: AiFeatureId | ModelSetupTarget | null;
  aiToolsSetupRequestedModelId: AiMusicModelId | null;
  aiToolsSetupRequestedModelVariant: "original" | "int8";

  // Stem Separation Modal
  showInterchange: boolean;
  interchangeMode: "import" | "export";
  showStemSeparation: boolean;
  stemSepTrackId: string | null;
  stemSepClipId: string | null;
  stemSepClipName: string;
  stemSepClipDuration: number;
  showAIClipGeneration: boolean;
  aiClipGenerationTrackId: string | null;
  aiClipGenerationClipId: string | null;
  aiClipGenerationWorkflowId: AIWorkflowId | null;
  aiClipGenerationModelId: AiMusicModelId;
  aiClipGenerationParams: Record<string, unknown>;
  aiClipGenerationRange: AIClipGenerationRange | null;
  aiClipGenerationError: string;
  aiToolsStatus: AiToolsStatus;
  aiToolsStatusLoading: boolean;
  aiToolsStatusLastUpdatedAt: number;

  // Script Console
  showScriptConsole: boolean;

  // Piano Roll
  showPianoRoll: boolean;
  pianoRollTrackId: string | null;
  pianoRollClipId: string | null;
  midiEditorSessions: MidiEditorSession[];
  activeMidiEditorSessionId: string | null;
  dockedMidiEditorSessionId: string | null;
  selectedNoteIds: string[];
  midiEditRange: MIDIEditRange | null;
  pianoRollEditCursorTime: number | null;
  activeMidiTool: PianoRollTool;
  pianoRollVisibleLanes: PianoRollVisibleLane[];
  pianoRollActiveLaneId: string;
  pianoRollScaleRoot: number; // 0=C, 1=C#, ..., 11=B
  pianoRollScaleType: string; // 'chromatic', 'major', 'minor', 'dorian', 'mixolydian', 'pentatonic_major', 'pentatonic_minor', 'blues'
  pianoRollInsertVelocity: number;
  pianoRollAuditionEnabled: boolean;

  // Step Input Mode (Piano Roll)
  stepInputEnabled: boolean;
  stepInputSize: number;     // Duration in beats (0.125=1/32, 0.25=1/16, 0.5=1/8, 1=1/4)
  stepInputPosition: number; // Current step cursor time in seconds (relative to clip start)
  midiInputQuantizeEnabled: boolean;
  midiInputQuantizeGridBeats: number;
  midiInputQuantizeStrength: number;
  lastMIDIQuantizeSettings: MIDIQuantizeSettings;

  // Audio Device
  audioDeviceSetup: AudioDeviceSetup | null;

  // Undo/Redo System
  historyBusy: boolean;
  historyError: string;
  canUndo: boolean;
  canRedo: boolean;

  // Project State (F2)
  projectPath: string | null;
  isModified: boolean;
  recentProjects: string[];
  hydrateRecentProjects: () => Promise<void>;
  showUnsavedChangesDialog: boolean;
  pendingProjectAction: PendingProjectAction | null;
  pendingProjectActionLabel: string;

  // Project Settings/Metadata
  showProjectSettings: boolean;
  projectName: string;
  projectPersistentId: string;
  projectNotes: string;
  projectSampleRate: 44100 | 48000 | 88200 | 96000 | 192000;
  projectAudioImportPolicy: "preserve" | "project-rate-copy";
  projectBitDepth: 16 | 24 | 32;
  processingPrecision: "float32" | "hybrid64";

  // Auto-Backup / Auto-Save
  autoBackupEnabled: boolean;
  autoBackupInterval: number; // milliseconds
  autoSaveEnabled: boolean;
  autoSaveIntervalMinutes: number; // minutes (default 5)
  autoSaveMaxVersions: number; // max rotating backup versions (default 3)

  // Custom Keyboard Shortcuts (multi-binding and per-platform overrides)
  customShortcuts: CustomShortcutMap;
  customKeyboardProfiles: readonly CustomKeyboardShortcutProfile[];
  activeCustomKeyboardProfileId: string | null;
  keyboardShortcutProfileId: KeyboardShortcutProfileId;
  mouseBehaviorProfileId: KeyboardShortcutProfileId;
  inputProfileOnboardingSeen: boolean;

  // Track Templates
  trackTemplates: Array<{ id: string; name: string; trackConfig: Partial<Track> }>;

  // Project Loading
  isProjectLoading: boolean;
  projectRestoreError?: string;
  projectLoadingMessage: string;

  // Toast notifications
  toastMessage: string;
  toastType: "success" | "error" | "info";
  toastVisible: boolean;

  // Lock Settings (granular)
  lockSettings: {
    items: boolean;
    envelopes: boolean;
    timeSelection: boolean;
    markers: boolean;
  };
  globalLocked: boolean;

  // Track Spacers
  spacers: Array<{ id: string; afterTrackId: string; height: number }>;

  // Recent Actions (for Command Palette)
  recentActions: string[];

  // Screensets / Layouts
  screensets: Array<{
    id: string;
    name: string;
    layout: {
      showMixer: boolean;
      showPianoRoll: boolean;
      showBigClock: boolean;
      showClipProperties: boolean;
      showUndoHistory: boolean;
      showRegionMarkerManager: boolean;
      pixelsPerSecond: number;
      trackHeight: number;
      tcpWidth?: number;
      showScriptConsole?: boolean;
    };
  }>;

  // Custom Actions (Macros)
  customActions: Array<{
    id: string;
    name: string;
    steps: string[];
    shortcut?: string;
  }>;

  // Render Queue
  renderQueue: RenderJob[];
  renderQueueBusy: boolean;
  renderQueueError: string;
  showRenderQueue: boolean;

  // Phase 9: Audio Engine Enhancements
  showDynamicSplit: boolean;
  dynamicSplitClipId: string | null;
  metronomeClickPath: string; // Prepared local sample or builtin:<id>; empty = original
  metronomeAccentPath: string;
  ditherType: DitherType; // Render dither setting
  resampleQuality: "fast" | "good" | "best"; // Render resample quality

  // Phase 10: Render Pipeline Expansion
  selectedRegionIds: string[]; // For region-based rendering
  renderMetadata: {
    enabled?: boolean;
    title: string;
    artist: string;
    album: string;
    genre: string;
    year: string;
    description: string;
    isrc: string;
  };
  renderDialogOptions: RenderDialogOptions;
  lastRenderDirectory: string;
  secondaryOutputEnabled: boolean;
  secondaryOutputFormat: string;
  secondaryOutputBitDepth: number;
  onlineRender: boolean; // 1x speed render for live monitoring
  addToProjectAfterRender: boolean;
  showRegionRenderMatrix: boolean;

  // Phase 11C: Track Groups (VCA)
  trackGroups: Array<{ id: string; name: string; leadTrackId: string; memberTrackIds: string[]; linkedParams: string[] }>;
  showRoutingMatrix: boolean;

  // Phase 12: Media & File Management
  showMediaExplorer: boolean;
  mediaExplorerPath: string;
  mediaExplorerRecentPaths: string[];
  showCleanProject: boolean;
  showBatchConverter: boolean;

  // Phase 13: Advanced Editing
  showCrossfadeEditor: boolean;
  crossfadeEditorClipIds: string[] | null; // Selected overlapping audio clips
  freePositioning: boolean;

  // Phase 14: Theming & Customization
  theme: string; // Active theme preset name
  customThemeOverrides: Record<string, string>; // User overrides for CSS variables
  showThemeEditor: boolean;
  mouseModifiers: Record<string, Record<string, string>>; // context -> modifiers -> action
  panelPositions: Record<string, { dock: "floating" | "left" | "right" | "bottom" | "tab"; x: number; y: number; width: number; height: number; visible: boolean; tabGroup?: string }>;

  // Phase 15: Platform & Extensibility
  showVideoWindow: boolean;
  videoFilePath: string;
  videoInfo: { width: number; height: number; duration: number; fps: number } | null;
  showScriptEditor: boolean;
  showPitchEditor: boolean;
  pitchEditorTrackId: string | null;
  pitchEditorClipId: string | null;
  pitchEditorFxIndex: number;
  lowerZoneHeight: number; // pitch editor lower zone height in px
  takeCompTarget: TakeCompTarget | null;
  takeCompBounceJob?: { id: string; compId: string } | null;
  takeCompError?: string;
  audioWarpTarget: string | null;
  audioWarpJob: { id: string; mode: "analyze" | "render" } | null;
  audioWarpError: string;
  chordTrack: ChordTrack;
  articulationMaps: ArticulationMap[];
  showChordTrack: boolean;
  compositionEditor: { tab: "harmony" | "articulations" | "expression"; clipId: string | null; regionId?: string } | null;
  compositionError: string;
  timingGrooves: TimingGroove[];
  showGrooveExchange: boolean;
  grooveExchangeTarget: { trackId: string; clipId: string } | null;
  grooveExchangeId: string;
  grooveExchangeError: string;
  mixerHeight: number; // Preferred docked mixer height; local UI preference
  showMasterFinish:boolean;
  tempoDetectionTarget: { trackId: string; clipId: string } | null;
  audioConversionJobs: Record<string, AudioConversionJob>;
  scriptConsoleOutput: string[];
  userScripts: Array<{ id: string; name: string; code: string; filePath?: string }>;
  projectTabs: ProjectTab[];
  projectTabBusy: boolean;
  projectTabRestoring: boolean;
  projectTabError: string;
  projectTabsEnabled: boolean;
  activeTabId: string;
  customToolbars: Array<{ id: string; name: string; visible: boolean; buttons: Array<{ actionId: string; icon: string; label: string }> }>;
  showToolbarEditor: boolean;
  showCustomActions: boolean;
  ltcEnabled: boolean;
  ltcOutputChannel: number;
  ltcFrameRate: 24 | 25 | 29.97 | 30;

  // Phase 16: Pro Audio & Compatibility
  trackChannelFormats: Record<string, "mono" | "stereo" | "5.1" | "7.1">; // per-track channel format
  masterChannelFormat: "mono" | "stereo" | "5.1" | "7.1";
  pluginBridgeEnabled: boolean;
  pluginBridge32Paths: string[]; // 32-bit plugin paths detected during scan
  liveCaptureEnabled: boolean;
  liveCaptureFilePath: string;
  liveCaptureDuration: number;
  showDDPExport: boolean;

  // Phase 4.2: Step Sequencer
  stepSequencer: StepSequencerState;
  drumPatterns: DrumPattern[];
  drumPatternTarget: { trackId: string; clipId: string } | null;
  drumTrackBusy: string | null;
  drumPatternError: string;
  showStepSequencer: boolean;

  // Phase 4.1: Clip Launcher
  clipLauncher: LauncherDocument;
  launcherRuntime: LauncherRuntime;
  showClipLauncher: boolean;

  // Missing Media Resolver
  showMissingMedia: boolean;
  missingMediaFiles: MissingMediaEntry[];

  // Sprint 17: Visual Improvements
  recentColors: string[];

  // Sprint 18: Interaction/Workflow
  autoScrollDuringPlayback: boolean;
  showDrumEditor: boolean;

  // Sprint 19: Plugin + Mixing
  showMediaPool: boolean;

  // Plugin A/B Comparison — per-plugin state slots keyed by "trackId-fxIndex"
  pluginABStates: Record<string, { a?: string; b?: string; active: "a" | "b" }>;

  // FX Chain Presets — save/load entire FX chains
  fxChainPresets: Array<{ name: string; plugins: Array<{ pluginId: string; state?: string }> }>;

  // Sprint 20: Metering + Analysis
  showLoudnessMeter: boolean;
  showPhaseCorrelation: boolean;
  showProjectTemplates: boolean;

  // Sprint 21: Timeline Interaction
  showCrosshair: boolean;

  // Mixer Snapshots
  mixerSnapshots: MixerSnapshot[];

  // Project Templates
  projectTemplates: ProjectTemplate[];

  // Project Compare
  showProjectCompare: boolean;
  projectCompareData: {
    tracksDiff: Array<{ type: "added" | "removed" | "modified"; id: string; name: string; details?: string }>;
    clipsDiff: Array<{ type: "added" | "removed" | "modified"; id: string; name: string; trackName: string; details?: string }>;
    settingsDiff: Array<{ field: string; oldValue: string; newValue: string }>;
  } | null;

  // Collaborative Metadata
  projectAuthor: string;
  projectRevisionNotes: Array<{ timestamp: number; author: string; note: string }>;

  // Timecode Sync Settings
  showTimecodeSettings: boolean;

  // Detachable Panels (multi-monitor support)
  detachedPanels: string[];
}

// ============================================
// Store Actions Interface
// ============================================

export interface DAWActions {
  // Toast
  showToast: (message: string, type?: "success" | "error" | "info") => void;

  // Project Management (F2)
  newProject: () => Promise<boolean>;
  saveProject: (saveAs?: boolean, recoveryOnly?: boolean, newVersion?: boolean) => Promise<boolean>;
  saveNewVersion: () => Promise<boolean>;
  loadProject: (path?: string, options?: { bypassFX?: boolean; recoveryCopy?: boolean }) => Promise<boolean>;
  requestNewProject: () => Promise<boolean>;
  requestOpenProject: (path?: string, options?: { bypassFX?: boolean; recoveryCopy?: boolean }) => Promise<boolean>;
  requestCloseProject: () => Promise<boolean>;
  requestQuit: (installPreparedUpdate?: boolean) => Promise<boolean>;
  requestLoadTemplate: (index: number) => Promise<boolean>;
  insertStarterContent: (id: string, includePattern?: boolean) => Promise<boolean>;
  requestLoadStarterContent: (id: string) => Promise<boolean>;
  loadStarterContent: (id: string) => Promise<boolean>;
  resolveUnsavedChanges: (choice: "save" | "discard" | "cancel") => Promise<void>;
  dismissUnsavedChangesDialog: () => void;
  setModified: (modified: boolean) => void;
  clearRecentProjects: () => void;

  // Auto-Backup
  setAutoBackupEnabled: (enabled: boolean) => void;
  setAutoBackupInterval: (ms: number) => void;

  // Auto-Save
  toggleAutoSave: () => void;
  setAutoSaveInterval: (minutes: number) => void;
  setAutoSaveMaxVersions: (max: number) => void;

  // Custom Keyboard Shortcuts
  setCustomShortcut: (actionId: string, shortcut: string) => void;
  setCustomShortcutBindings: (
    actionId: string,
    shortcuts: readonly string[],
    target?: CustomShortcutTarget,
  ) => void;
  addCustomShortcutBinding: (
    actionId: string,
    shortcut: string,
    target?: CustomShortcutTarget,
  ) => void;
  removeCustomShortcutBinding: (
    actionId: string,
    shortcut: string,
    target?: CustomShortcutTarget,
  ) => void;
  removeCustomShortcut: (actionId: string, target?: CustomShortcutTarget) => void;
  resetCustomShortcuts: () => void;
  createCustomKeyboardProfile: (name: string, baseProfileId?: KeyboardShortcutProfileId) => string | null;
  duplicateKeyboardProfile: (name?: string) => string | null;
  renameCustomKeyboardProfile: (profileId: string, name: string) => boolean;
  deleteCustomKeyboardProfile: (profileId: string) => boolean;
  activateCustomKeyboardProfile: (profileId: string | null) => boolean;
  exportActiveCustomKeyboardProfile: () => string | null;
  importCustomKeyboardProfile: (
    serialized: string,
    knownActionIds?: readonly string[],
  ) => CustomKeyboardProfileImportResult;
  setKeyboardShortcutProfile: (profileId: KeyboardShortcutProfileId) => void;
  setMouseBehaviorProfile: (profileId: KeyboardShortcutProfileId) => void;
  markInputProfileOnboardingSeen: () => void;

  // Track Templates
  saveTrackTemplate: (trackId: string, name: string) => void;
  loadTrackTemplate: (templateId: string) => void;
  deleteTrackTemplate: (templateId: string) => void;

  // Track Folder Management
  createFolderTrack: (name: string) => void;
  moveTracksToFolder: (trackIds: string[], folderId: string) => void;
  toggleFolderCollapsed: (folderId: string) => void;
  removeTrackFromFolder: (trackId: string) => void;
  removeTracksFromFolders: (trackIds: string[]) => void;
  getVisibleTracks: () => Track[];

  // VCA Faders
  createVCAFader: (name: string, memberTrackIds: string[]) => void;
  removeVCAGroup: (vcaGroupId: string) => void;

  // Track Management
  addTrack: (
    track: Partial<Track> & { id: string; name: string },
    options?: AddTrackOptions,
  ) => void;
  duplicateTrack: (trackId: string) => Promise<void>;
  duplicateSelectedTracks: (options?: { trackIds?: readonly string[]; beforeTrackId?: string }) => Promise<string[]>;
  removeTrack: (id: string) => Promise<void>;
  updateTrack: (id: string, updates: Partial<Track>) => void;
  setTracksColorWithUndo: (trackIds: string[], color: string) => void;
  renameTracks: (trackIds: string[], baseName: string) => void;
  setTrackMIDIEffects: (trackId: string, midiEffects: MIDITrackEffect[]) => void;
  beginTrackReorderEdit: (trackId: string) => void;
  previewTrackReorder: (trackId: string, direction: -1 | 1) => boolean;
  commitTrackReorderEdit: (trackId: string) => void;
  reorderTrack: (activeId: string, overId: string) => void;
  reorderMultipleTracks: (trackIds: string[], overId: string) => void;
  canMoveSelectedTracks: (direction: "up" | "down") => boolean;
  moveSelectedTracks: (direction: "up" | "down") => boolean;
  canGroupSelectedTracksIntoFolder: () => boolean;
  groupSelectedTracksIntoFolder: () => boolean;
  selectTrack: (
    id: string | null,
    modifiers?: { shift?: boolean; ctrl?: boolean; linkedVideoPart?: "picture" | "audio"; linkedClipId?: string },
  ) => void;
  selectAllTracks: () => void;
  deselectAllTracks: () => void;
  /** Clear every transient selection owned by the main DAW realm. */
  deselectAll: () => void;
  deleteSelectedTracks: (options?: { trackIds?: readonly string[] }) => Promise<void>;

  // Track Notes
  setTrackNotes: (trackId: string, notes: string) => void;
  setAITrackModel: (trackId: string, modelId: AiMusicModelId) => void;
  setAITrackWorkflow: (trackId: string, workflowId: string) => void;
  setAITrackParams: (
    trackId: string,
    params: Record<string, unknown>,
  ) => void;
  addTracksBatch: (tracks: Array<Partial<Track> & { id: string; name: string }>) => Promise<string[]>;
  clearSelectedTrackSamplerSamples: () => Promise<boolean>;
  removeSelectedTrackInstruments: () => Promise<boolean>;
  toggleSelectedTracksFreeze: (trackIds?: string[]) => Promise<boolean>;
  beginAITrackParamsEdit: (trackId: string) => boolean;
  commitAITrackParamsEdit: (trackId: string) => boolean;
  setAITrackGenerationState: (
    trackId: string,
    generationState: AITrackGenerationState,
    updates?: {
      progress?: number;
      error?: string;
      phase?: string;
      message?: string;
      backend?: string;
      elapsedMs?: number;
      heartbeatTs?: number;
      phaseProgress?: number;
      etaMs?: number;
      runMode?: "cold" | "warm";
      runtimeProfile?: string;
      lmModel?: string;
      statusNote?: string;
      failureKind?: string;
      sessionMode?: "persistent" | "oneshot" | "oneshot-fallback" | string;
      workerExitCode?: number;
      lastStdoutLine?: string;
      lastStderrLine?: string;
      attemptMode?: "lm_dit" | "dit_only" | "dit_only_retry" | string;
      attemptIndex?: number;
      protocolVersion?: number;
      scriptVersion?: string;
      requestId?: string;
      priorFailure?: string;
      lastProgressAgeMs?: number;
      tracePath?: string;
      failureDetail?: string;
      lmBackend?: string;
      lmStage?: string;
    },
  ) => void;
  addGeneratedAudioClip: (
    trackId: string,
    filePath: string,
    startTime: number,
    clipName?: string,
    stillValid?: () => boolean,
    recoveryJobId?: string,
  ) => Promise<void>;
  addGeneratedSourceAudioClip: (
    options: AddGeneratedSourceAudioOptions,
  ) => Promise<void>;

  // Track Audio Controls
  setTrackVolume: (id: string, volumeDB: number) => Promise<void>;
  setTrackPan: (id: string, pan: number) => Promise<void>;
  toggleTrackMute: (id: string) => Promise<void>;
  toggleTrackSolo: (id: string) => Promise<void>;
  toggleTrackSoloSafe: (id: string) => void;
  toggleTrackArmed: (id: string) => Promise<void>;
  toggleTrackFXBypass: (id: string) => Promise<void>;
  toggleTrackMonitor: (id: string) => Promise<void>;
  setTrackMonitorTransient: (id: string, enabled: boolean) => Promise<boolean>;
  toggleSelectedTracksMute: () => boolean;
  toggleSelectedTracksSolo: () => boolean;
  toggleSelectedTracksArmed: () => Promise<boolean>;
  toggleSelectedTracksFXBypass: () => boolean;
  toggleSelectedTracksMonitor: () => Promise<boolean>;
  toggleSelectedTracksPhaseInvert: () => boolean;
  setTrackInput: (
    id: string,
    startChannel: number,
    channelCount: number,
  ) => Promise<void>;
  setTrackMidiPitchBendRange: (
    id: string,
    up: number,
    down?: number,
    linked?: boolean,
  ) => void;

  // Continuous edit begin/commit (for undo/redo of fader drags)
  beginTrackVolumeEdit: (id: string) => void;
  commitTrackVolumeEdit: (id: string) => void;
  beginTrackVolumeBatchEdit: (trackIds: readonly string[]) => boolean;
  adjustTrackVolumeBatch: (deltaDB: number) => boolean;
  commitTrackVolumeBatchEdit: () => boolean;
  beginTrackPanEdit: (id: string) => void;
  commitTrackPanEdit: (id: string) => void;
  beginClipVolumeEdit: (clipId: string) => void;
  commitClipVolumeEdit: (clipId: string) => void;
  cancelClipVolumeEdit: (clipId: string) => boolean;

  // FX undo/redo actions
  addTrackFXWithUndo: (trackId: string, pluginPath: string, chainType: "input" | "track", pluginType?: "jsfx") => Promise<boolean>;
  addTrackBuiltInFXWithUndo: (trackId: string, effectName: string, chainType: "input" | "track") => Promise<boolean>;
  reorderTrackFXWithUndo: (
    trackId: string,
    fromIndex: number,
    toIndex: number,
    chainType: "input" | "track",
  ) => Promise<boolean>;
  removeTrackFXWithUndo: (trackId: string, fxIndex: number, chainType: "input" | "track") => Promise<boolean>;
  removeMasterFXWithUndo: (fxIndex: number) => Promise<boolean>;
  setSidechainSourceWithUndo: (trackId: string, fxIndex: number, sourceTrackId: string) => Promise<boolean>;
  setFXSlotBypassedWithUndo: (
    trackId: string,
    fxIndex: number,
    chainType: "input" | "track" | "master",
    bypassed: boolean,
  ) => Promise<boolean>;
  toggleFXSlotBypassWithUndo: (
    trackId: string,
    fxIndex: number,
    chainType: "input" | "track" | "master",
  ) => Promise<boolean>;
  loadInstrumentWithUndo: (trackId: string, pluginPath: string) => Promise<boolean>;
  setBuiltInInstrumentWithUndo: (trackId: string, instrument: "synth" | "piano" | "drums") => Promise<boolean>;
  removeInstrumentWithUndo: (trackId: string) => Promise<boolean>;
  setTrackSamplerSampleWithUndo: (trackId: string, samplePath: string, rootNote?: number) => Promise<boolean>;
  clearTrackSamplerSampleWithUndo: (trackId: string) => Promise<boolean>;

  // Record & Edit Modes
  setRecordMode: (mode: "normal" | "overdub" | "replace") => void;
  setRippleMode: (mode: "off" | "per_track" | "all_tracks") => void;
  setPlayheadStopBehavior: (mode: "return-to-start" | "stop-in-place") => void;

  // Auto-Crossfade
  toggleAutoCrossfade: () => void;
  applyAutoCrossfades: (trackId: string) => void;

  // Clip Lock & Color
  toggleClipLock: (clipId: string) => void;
  setClipColor: (clipId: string, color: string) => void;

  // Transport Controls
  play: () => Promise<void>;
  record: (dialoguePunch?: DialoguePunch) => Promise<void>;
  toggleRecord: () => Promise<void>;
  pause: () => void;
  stop: () => Promise<void>;
  togglePlayPause: () => Promise<void>;
  setCurrentTime: (time: number) => void;
  seekTo: (time: number) => Promise<void>;
  goToStart: () => Promise<void>;
  setTempo: (tempo: number, intent?: import("../utils/importTempo").TempoIntent) => Promise<void>;
  toggleLoop: () => void;
  setLoopRegion: (start: number, end: number) => void;
  togglePunch: () => void;
  setPunchRange: (start: number, end: number) => void;
  setTrackRecordSafe: (trackId: string, safe: boolean) => void;
  setTimeSelection: (start: number, end: number) => void;
  clearTimeSelection: () => void;
  setLoopToSelection: () => void;
  toggleMetronome: () => void;
  setMetronomePracticeEnabled: (enabled: boolean) => Promise<boolean>;
  toggleMetronomePractice: () => Promise<boolean>;
  setMetronomeVolume: (volume: number) => Promise<void>;
  setMetronomeAccentBeats: (accentBeats: boolean[]) => void;
  setTimeSignature: (numerator: number, denominator: number) => void;
  tapTempo: () => void;
  generateMetronomeTrack: () => Promise<void>;
  removeMetronomeTrack: () => Promise<void>;
  setProjectRange: (start: number, end: number) => void;

  // Master Controls
  setMasterVolume: (volume: number) => Promise<void>;
  setMasterPan: (pan: number) => Promise<void>;
  beginMasterVolumeEdit: () => void;
  commitMasterVolumeEdit: () => void;
  beginMasterPanEdit: () => void;
  commitMasterPanEdit: () => void;
  toggleMasterMute: () => void;
  toggleMasterMono: () => void;
  toggleMasterAutomation: () => void;
  setMasterAutomationRead: (enabled: boolean) => void;
  toggleMasterAutomationRead: () => void;
  setMasterAutomationWrite: (enabled: boolean) => void;
  toggleMasterAutomationWrite: () => void;
  toggleMasterAutomationEnabled: () => void;
  addMasterAutomationLane: (param: string, label?: string, metadata?: AutomationLane["metadata"], options?: import("./automationParams").AutomationLaneCreationOptions) => string | null;
  toggleMasterAutomationLaneVisibility: (laneId: string) => void;
  setMasterAutomationLaneRead: (laneId: string, enabled: boolean) => void;
  toggleMasterAutomationLaneRead: (laneId: string) => void;
  setMasterAutomationLaneMode: (laneId: string, mode: AutomationModeType) => void;
  armMasterAutomationLane: (laneId: string, armed: boolean) => void;
  setMasterTrackAutomationMode: (mode: AutomationModeType) => void;
  showAllActiveMasterEnvelopes: () => void;
  hideAllMasterEnvelopes: () => void;
  armAllVisibleMasterAutomationLanes: () => void;
  disarmAllMasterAutomationLanes: () => void;
  addMasterAutomationPoint: (laneId: string, time: number, value: number) => void;
  removeMasterAutomationPoint: (laneId: string, pointIndex: number) => void;
  moveMasterAutomationPoint: (laneId: string, pointIndex: number, time: number, value: number) => void;
  clearMasterAutomationLane: (laneId: string) => void;

  // Metering
  setTrackMeterLevel: (trackId: string, level: number) => void;
  batchUpdateMeterLevels: (
    levels: Record<string, number>,
    masterLevel: number,
    clippingStates: Record<string, boolean>,
    masterClipping: boolean,
    midiInputLevels?: Record<string, number>,
  ) => void;
  setMasterLevel: (level: number) => void;
  updateAutomatedValues: () => void;

  // Timeline View
  setZoom: (pixelsPerSecond: number) => void;
  setScroll: (x: number, y: number) => void;
  setTrackHeight: (height: number) => void;
  setTcpWidth: (width: number) => void;
  toggleSnap: () => void;
  setGridSize: (size: GridSize) => void;
  setSnapType: (type: SnapType) => void;
  setQuantizePresetId: (presetId: string) => void;
  saveQuantizePreset: (name: string, preset?: Partial<QuantizePreset>) => string;
  renameQuantizePreset: (presetId: string, name: string) => void;
  removeQuantizePreset: (presetId: string) => void;
  restoreFactoryQuantizePresets: () => void;

  // Clips
  addClip: (trackId: string, clip: AudioClip) => void;
  removeClip: (trackId: string, clipId: string) => void;
  importExternalMediaAtTimeline: (request: {
    filePath: string;
    name?: string;
    trackId?: string;
    insertIndex?: number;
    startTime: number;
    duration?: number;
    sampleRate?: number;
    waveformStatus?: "preview" | "building" | "ready";
  }) => Promise<void>;
  importExternalMIDIAtTimeline: (request: {
    filePath: string;
    name?: string;
    targetTrackId?: string;
    insertIndex?: number;
    startTime: number;
    parsedTracks?: Array<{ name?: string; channel?: number; events: any[] }>;
    sourceTempoInfo?: MIDIExportOptions;
  }) => Promise<void>;
  syncClipsWithBackend: () => Promise<void>;
  importMedia: (
    filePath: string,
    trackId: string,
    startTime: number,
  ) => Promise<void>;

  // Tool Mode
  setToolMode: (mode: "select" | "split" | "mute" | "smart") => void;
  toggleSplitTool: () => void;
  toggleMuteTool: () => void;

  // Clip Editing
  splitClipAtPlayhead: () => void;
  splitClipAtPosition: (clipId: string, splitTime: number) => void;
  splitMIDIClipAtPosition: (clipId: string, splitTime: number) => void;
  selectClip: (clipId: string | null, modifiers?: { ctrl?: boolean }) => void;
  moveClipToTrack: (
    clipId: string,
    newTrackId: string,
    newStartTime: number,
    options?: { recordUndo?: boolean; moveAutomation?: boolean },
  ) => Promise<void>;
  resizeClip: (
    clipId: string,
    newStartTime: number,
    newDuration: number,
    newOffset: number,
  ) => void;
  stretchClip: (
    clipId: string,
    newStartTime: number,
    newDuration: number,
  ) => Promise<boolean>;
  setMIDIClipSourceWindow: (
    clipId: string,
    patch: Partial<Pick<MIDIClip, "offset" | "sourceLength" | "loopLength" | "loopEnabled" | "loopOffset">>,
    description?: string,
  ) => void;
  toggleClipMute: (clipId: string) => void;
  setSelectedClipsMuted: (muted: boolean) => boolean;
  toggleSelectedClipsMuted: () => boolean;
  toggleSelectedClipsLocked: () => boolean;
  setClipName: (clipId: string, name: string) => void;
  setClipVolume: (clipId: string, volumeDB: number) => void;
  beginClipFadeEdit: (clipId: string) => void;
  previewClipFades: (clipId: string, fadeIn: number, fadeOut: number) => void;
  commitClipFadeEdit: (clipId: string) => void;
  cancelClipFadeEdit: (clipId: string) => void;
  setClipFades: (clipId: string, fadeIn: number, fadeOut: number) => void;
  selectAllClips: () => void;
  setSelectedClipIds: (clipIds: string[]) => void;
  selectAdjacentClip: (direction: "previous" | "next") => boolean;
  copyClip: (clipId: string) => void;
  cutClip: (clipId: string) => void;
  copySelectedClips: () => void;
  cutSelectedClips: () => void;
  copySelectedTimelineClips: () => void;
  pasteSelectedTimelineClips: () => void;
  pasteClip: (targetTrackId: string, targetTime: number) => void;
  pasteClips: (targetTrackId?: string, targetTime?: number) => void; // Smart or explicit deep paste
  beginClipNudgeEdit: (clipId: string) => void;
  previewClipNudge: (clipId: string, direction: "left" | "right", fine?: boolean) => boolean;
  commitClipNudgeEdit: (clipId: string) => void;
  nudgeClips: (direction: "left" | "right", fine?: boolean) => void;
  deleteClip: (clipId: string) => void;
  deleteSelectedClips: () => boolean;
  duplicateClip: (clipId: string) => void;
  duplicateSelectedClips: () => string[];
  duplicateClipToPosition: (
    clipId: string,
    targetTrackId: string,
    targetStartTime: number,
  ) => string | null;
  duplicateClipsToPositions: (
    placements: readonly TimelineClipCopyPlacement[],
    options?: TimelineClipCopyOptions,
  ) => string[];
  repeatClip: (clipId: string, repeatCount?: number) => void;

  // Clip Gain Envelope
  addClipGainPoint: (clipId: string, time: number, gain: number) => void;
  removeClipGainPoint: (clipId: string, pointIndex: number) => void;
  moveClipGainPoint: (clipId: string, pointIndex: number, time: number, gain: number) => void;

  // Advanced Clip Editing (Phase 4)
  splitAtTimeSelection: () => void;
  groupSelectedClips: () => boolean;
  ungroupSelectedClips: () => boolean;
  normalizeSelectedClips: () => Promise<boolean>;

  // Razor Edits
  addRazorEdit: (trackId: string, start: number, end: number) => void;
  clearRazorEdits: () => void;
  deleteRazorEditContent: () => void;

  // Track Automation (Phase 5)
  setAutomationWriteBehavior: (behavior: AutomationWriteBehavior) => void;
  setSelectedAutomationTarget: (target: AutomationSelectionTarget | null) => void;
  setSelectedAutomationLane: (target: AutomationLaneSelectionTarget) => void;
  setSelectedAutomationPoint: (target: AutomationSelectionTarget) => void;
  clearSelectedAutomationTarget: () => void;
  selectAdjacentAutomationPoint: (direction: "next" | "previous") => void;
  selectAdjacentAutomationLane: (direction: "next" | "previous") => void;
  deleteSelectedAutomationPoint: () => void;
  nudgeSelectedAutomationPoint: (axis: "time" | "value", direction: -1 | 1) => void;
  addAutomationPointAtPlayhead: () => void;
  clearSelectedAutomationLane: () => void;
  setSelectedAutomationLaneVisibility: (visible: boolean) => void;
  setSelectedAutomationLaneRead: (enabled: boolean) => void;
  setSelectedAutomationLaneWrite: (enabled: boolean) => void;
  setSelectedAutomationLaneMode: (mode: AutomationModeType) => void;
  beginAutomationPointEdit: (target: AutomationSelectionTarget) => boolean;
  beginAutomationPointCopyEdit: (target: AutomationSelectionTarget) => boolean;
  previewAutomationPointEdit: (time: number, value: number) => boolean;
  commitAutomationPointEdit: () => boolean;
  cancelAutomationPointEdit: () => boolean;
  toggleArrangementAutomationView: () => void;
  setTracksAutomationRead: (trackIds: readonly string[], enabled: boolean) => void;
  toggleTracksAutomationRead: (trackIds: readonly string[]) => void;
  setTracksAutomationWrite: (trackIds: readonly string[], enabled: boolean) => void;
  toggleTracksAutomationWrite: (trackIds: readonly string[]) => void;
  setTracksAutomationMode: (trackIds: readonly string[], mode: AutomationModeType) => void;
  toggleTracksAutomationModes: (
    trackIds: readonly string[],
    firstMode: AutomationModeType,
    secondMode: AutomationModeType,
  ) => void;
  setTracksAutomationVisibility: (trackIds: readonly string[], visible: boolean) => void;
  suspendAutomation: () => void;
  resumeAutomation: () => void;
  toggleTrackAutomation: (trackId: string) => void;
  setTrackAutomationRead: (trackId: string, enabled: boolean) => void;
  toggleTrackAutomationRead: (trackId: string) => void;
  setTrackAutomationWrite: (trackId: string, enabled: boolean) => void;
  toggleTrackAutomationWrite: (trackId: string) => void;
  toggleTrackAutomationEnabled: (trackId: string) => void;
  addAutomationLane: (trackId: string, param: AutomationParam, label?: string, metadata?: AutomationLane["metadata"], options?: import("./automationParams").AutomationLaneCreationOptions) => string | null;
  addAutomationPoint: (trackId: string, laneId: string, time: number, value: number) => void;
  removeAutomationPoint: (trackId: string, laneId: string, pointIndex: number) => void;
  moveAutomationPoint: (trackId: string, laneId: string, pointIndex: number, time: number, value: number) => void;
  setAutomationLanePoints: (
    trackId: string,
    laneId: string,
    points: AutomationPoint[],
    options?: {
      undoable?: boolean;
      description?: string;
      oldPoints?: AutomationPoint[];
      oldTrackRead?: boolean;
      oldTrackWrite?: boolean;
      oldLaneRead?: boolean;
      oldLaneMode?: AutomationModeType;
    },
  ) => void;
  toggleAutomationLaneVisibility: (trackId: string, laneId: string) => void;
  setAutomationLaneRead: (trackId: string, laneId: string, enabled: boolean) => void;
  toggleAutomationLaneRead: (trackId: string, laneId: string) => void;
  clearAutomationLane: (trackId: string, laneId: string) => void;
  setAutomationLaneMode: (trackId: string, laneId: string, mode: AutomationModeType) => void;
  setTrackAutomationMode: (trackId: string, mode: AutomationModeType) => void;
  armAutomationLane: (trackId: string, laneId: string, armed: boolean) => void;
  armAllVisibleAutomationLanes: (trackId: string) => void;
  disarmAllAutomationLanes: (trackId: string) => void;
  showAllActiveEnvelopes: (trackId: string) => void;
  hideAllEnvelopes: (trackId: string) => void;
  recordAutomationWriteTick: (nowMs?: number, capture?: { trackId: string; param: string; time: number; allowStopped?: boolean; deferSync?: boolean }) => void;
  endAutomationWriteSession: (stopTime?: number) => void;
  setAutomationWriteValue: (trackId: string, param: string, value: number, capture?: { time: number; allowStopped?: boolean }) => void;
  beginAutomationParamTouch: (trackId: string, param: string, capture?: { time: number; allowStopped?: boolean; initialValue?: number }) => void;
  endAutomationParamTouch: (trackId: string, param: string, capture?: { time: number; allowStopped?: boolean }) => void;

  // Strip Silence (Phase 3.12)
  stripSilence: (clipId: string, thresholdDb: number, minSilenceMs: number,
                 minSoundMs: number, preAttackMs: number, postReleaseMs: number) => void;

  // Track Freeze (Phase 3.13)
  freezeTrack: (trackId: string) => void;
  unfreezeTrack: (trackId: string) => void;

  // Comping / Takes (Phase 6)
  openTakeCompEditor: (clipId?: string) => void;
  openAudioWarpEditor: (clipId?: string) => void;
  closeAudioWarpEditor: () => void;
  cancelAudioWarpWork: () => void;
  analyzeAudioWarp: (useCurrent?: boolean, sensitivity?: number) => Promise<number[] | null>;
  applyAudioWarp: (markers: WarpMarker[], useCurrent?: boolean) => Promise<boolean>;
  restoreAudioWarp: () => void;
  saveTimingGroove: (groove: TimingGroove) => void;
  deleteTimingGroove: (id: string) => void;
  openGrooveExchange: (trackId?: string, clipId?: string) => void;
  closeGrooveExchange: () => void;
  importTimingGrooveDocument: (json: string) => string;
  captureMIDITimingGroove: (trackId: string, clipId: string, name: string, grid: number, steps: number) => string;
  applyTimingGrooveToMIDI: (trackId: string, clipId: string, grooveId: string, settings: GrooveSettings) => Promise<boolean>;
  closeTakeCompEditor: () => void;
  swipeTakeComp: (source: number, start: number, end: number, crossfadeMs?: number, target?: TakeCompTarget) => void;
  toggleTakeCompLanes: (trackId: string, clipId?: string) => void;
  saveTakeCompPlaylist: (name: string, replaceId?: string) => void;
  selectTakeCompPlaylist: (id: string) => void;
  renameTakeCompPlaylist: (id: string, name: string) => void;
  deleteTakeCompPlaylist: (id: string) => void;
  bounceTakeComp: () => Promise<boolean>;
  cancelTakeCompBounce: () => void;
  flattenTakeComp: () => void;
  restoreTakeCompOriginal: () => void;
  promoteClipsToTake: (trackId: string) => void; // Move current clips to a new take lane
  setActiveTake: (trackId: string, takeIndex: number) => void;
  deleteTake: (trackId: string, takeIndex: number) => void;

  // Markers and Regions
  addMarker: (time: number, name?: string) => void;
  removeMarker: (id: string) => void;
  updateMarker: (id: string, updates: Partial<Marker>) => void;
  addRegion: (start: number, end: number, name?: string) => void;
  removeRegion: (id: string) => void;
  updateRegion: (id: string, updates: Partial<Region>) => void;

  // Tempo Map
  addTempoMarker: (time: number, tempo: number) => void;
  removeTempoMarker: (id: string) => void;
  updateTempoMarker: (id: string, updates: Partial<TempoMarker>) => void;
  getTempoAtTime: (time: number) => number;

  // UI State
  toggleMixer: () => void;
  toggleMasterTrackInTCP: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  openProjectSettings: () => void;
  closeProjectSettings: () => void;
  openRenderModal: () => void;
  closeRenderModal: () => void;
  openPluginBrowser: (trackId: string) => void;
  closePluginBrowser: () => void;
  openEnvelopeManager: (trackId: string) => void;
  closeEnvelopeManager: () => void;
  openChannelStripEQ: (trackId: string) => void;
  closeChannelStripEQ: () => void;
  openTrackRouting: (trackId: string) => void;
  closeTrackRouting: () => void;
  toggleVirtualKeyboard: () => void;
  toggleUndoHistory: () => void;
  toggleCommandPalette: () => void;
  toggleRegionMarkerManager: () => void;
  toggleClipProperties: () => void;
  toggleBigClock: () => void;
  toggleBigClockFormat: () => void;
  toggleKeyboardShortcuts: () => void;
  toggleContextualHelp: () => void;
  toggleGettingStarted: () => void;
  togglePreferences: () => void;
  toggleScriptConsole: () => void;
  openAiToolsSetup: (requestedFeature?: AiFeatureId | ModelSetupTarget, modelId?: AiMusicModelId, variant?: "original" | "int8") => void;
  closeAiToolsSetup: () => void;
  openStemSeparation: (trackId: string, clipId: string, name: string, duration: number) => void;
  openStemHistory: () => void;
  openInterchange: (mode: "import" | "export") => void;
  closeInterchange: () => void;
  closeStemSeparation: () => void;
  reopenStemSeparation: () => void;
  openAIClipGeneration: (
    trackId: string,
    clipId: string,
    workflowId: AIWorkflowId,
    modelId?: AiMusicModelId,
  ) => void;
  closeAIClipGeneration: () => void;
  setAIClipGenerationModel: (modelId: AiMusicModelId) => void;
  setAIClipGenerationParams: (params: Record<string, unknown>) => void;
  setAIClipGenerationRange: (range: AIClipGenerationRange | null) => void;
  setAIClipGenerationError: (error: string) => void;
  refreshAiToolsStatus: (force?: boolean) => Promise<AiToolsStatus>;
  applyAiToolsStatusUpdate: (status: AiToolsStatus) => void;
  installAiTools: (options?: InstallAiToolsOptions) => Promise<InstallAiToolsResponse | undefined>;
  resetAiTools: () => Promise<void>;
  cancelAiToolsInstall: () => Promise<void>;
  setTimecodeMode: (mode: "time" | "beats" | "smpte") => void;
  setSmpteFrameRate: (rate: 24 | 25 | 29.97 | 30) => void;
  setUIFontScale: (scale: number) => void;
  setAccessibilityOptions: (updates: Partial<{motionPreference:MotionPreference;comfortableControls:boolean}>) => void;
  toggleWorkspaceNavigator: () => void;
  toggleStarterLibrary: () => void;
  toggleAIHistory: () => void;
  toggleLocalAssistant: () => void;
  recordAIHistory: (entry: AIHistoryRecord) => void;
  updateAIHistory: (id: string, changes: Partial<AIHistoryRecord>) => void;
  editAIHistory: (id: string, changes: { label?: string; notes?: string; favorite?: boolean }) => boolean;
  removeAIHistory: (id: string) => boolean;
  recoverAIHistory: () => Promise<number>;

  // Detachable Panels
  detachPanel: (panelId: string) => void;
  attachPanel: (panelId: string) => void;

  // Cut/Copy/Delete within Time Selection
  cutWithinTimeSelection: () => void;
  copyWithinTimeSelection: () => void;
  deleteWithinTimeSelection: () => void;
  insertSilenceAtTimeSelection: () => void;

  // Piano Roll
  openPianoRoll: (trackId: string, clipId: string) => void;
  closePianoRoll: () => void;
  openMidiEditorForClip: (trackId: string, clipId: string) => string | null;
  focusMidiEditorSession: (sessionId: string) => void;
  closeMidiEditorSession: (sessionId: string) => void;
  dockMidiEditorSession: (sessionId: string) => void;
  popOutMidiEditorSession: (sessionId: string) => void;
  updateMidiEditorSession: (sessionId: string, patch: Partial<MidiEditorSession>) => void;
  syncActiveMidiEditorSessionFromGlobals: (patch?: Partial<MidiEditorSession>) => void;
  addMIDIClip: (trackId: string, startTime: number, duration?: number) => string;
  convertAudioClipToMIDI: (trackId: string, clipId: string) => Promise<{ trackId: string; clipId: string } | null>;

  // Project Settings Actions
  setProjectName: (name: string) => void;
  setProjectNotes: (notes: string) => void;
  setProjectSampleRate: (sampleRate: 44100 | 48000 | 88200 | 96000 | 192000) => void;
  setProjectAudioImportPolicy: (policy: "preserve" | "project-rate-copy") => void;
  createProjectRateCopy: (trackId: string, clipId: string) => Promise<void>;
  cancelProjectRateCopy: (clipId: string) => void;
  setProjectBitDepth: (bitDepth: 16 | 24 | 32) => void;
  setProcessingPrecision: (mode: "float32" | "hybrid64") => Promise<void>;

  // Audio Device
  setAudioDeviceSetup: (setup: AudioDeviceSetup) => void;
  refreshAudioDeviceSetup: () => Promise<void>;

  // Undo/Redo
  undo: () => void;
  redo: () => void;
  executeCommand: (command: Command) => void;

  // Empty Item (silent clip)
  addEmptyClip: (trackId: string, startTime: number, duration: number) => void;

  // Lock Settings (granular)
  toggleGlobalLock: () => void;
  setLockSetting: (key: keyof DAWState["lockSettings"], value: boolean) => void;

  // Track Spacers
  addSpacer: (afterTrackId: string) => void;
  removeSpacer: (spacerId: string) => void;
  setSpacerHeight: (spacerId: string, height: number) => void;

  // Recent Actions
  trackRecentAction: (actionId: string) => void;

  // Quantize Clips to Grid
  quantizeSelectedClips: () => boolean;

  // Move Envelope Points with Items
  moveEnvelopesWithItems: boolean;
  toggleMoveEnvelopesWithItems: () => void;

  // Screensets / Layouts
  saveScreenset: (slotIndex: number, name?: string) => void;
  loadScreenset: (slotIndex: number) => void;
  deleteScreenset: (slotIndex: number) => void;

  // Custom Actions (Macros)
  addCustomAction: (name: string, steps: string[], shortcut?: string) => boolean;
  updateCustomAction: (actionId: string, name: string, steps: string[]) => boolean;
  removeCustomAction: (actionId: string) => boolean;
  executeCustomAction: (actionId: string, context?: EditShortcutContext) => Promise<boolean>;

  // Render Queue
  addToRenderQueue: (options: RenderJob["options"]) => Promise<boolean>;
  removeFromRenderQueue: (jobId: string) => Promise<void>;
  clearRenderQueue: () => Promise<void>;
  refreshRenderQueue: () => Promise<void>;
  retryRenderQueueJob: (jobId: string) => Promise<void>;
  cancelRenderQueueJob: (jobId: string) => Promise<void>;
  runRenderQueueTransaction: (source: string | null | (() => Promise<string>), work: (captured: string) => Promise<void>) => Promise<void>;
  executeRenderQueue: () => Promise<void>;
  toggleRenderQueue: () => void;

  // Phase 9: Audio Engine Enhancements
  reverseClip: (clipId: string) => Promise<void>;
  openDynamicSplit: (clipId?: string) => void;
  closeDynamicSplit: () => void;
  executeDynamicSplit: (clipId: string, transientTimes: number[]) => void;
  setMetronomeClickSound: (filePath: string) => Promise<boolean>;
  setMetronomeAccentSound: (filePath: string) => Promise<boolean>;
  resetMetronomeSounds: () => Promise<boolean>;
  setDitherType: (type: DitherType) => void;
  setResampleQuality: (quality: "fast" | "good" | "best") => void;

  // Phase 11: Send/Bus Routing
  addTrackSend: (sourceTrackId: string, destTrackId: string) => Promise<void>;
  removeTrackSend: (sourceTrackId: string, sendIndex: number) => Promise<void>;
  beginTrackSendLevelEdit: (sourceTrackId: string, sendIndex: number) => void;
  setTrackSendLevel: (sourceTrackId: string, sendIndex: number, level: number) => Promise<void>;
  commitTrackSendLevelEdit: (sourceTrackId: string, sendIndex: number) => void;
  beginTrackSendPanEdit: (sourceTrackId: string, sendIndex: number) => void;
  setTrackSendPan: (sourceTrackId: string, sendIndex: number, pan: number) => Promise<void>;
  commitTrackSendPanEdit: (sourceTrackId: string, sendIndex: number) => void;
  setTrackSendEnabled: (sourceTrackId: string, sendIndex: number, enabled: boolean) => Promise<void>;
  setTrackSendPreFader: (sourceTrackId: string, sendIndex: number, preFader: boolean) => Promise<void>;
  setTrackSendPhaseInvert: (sourceTrackId: string, sendIndex: number, invert: boolean) => Promise<void>;
  setTrackSendSourceChannel: (sourceTrackId: string, sendIndex: number, sourceChannel: number) => Promise<void>;
  setTrackPhaseInvert: (trackId: string, invert: boolean) => Promise<void>;
  beginTrackStereoWidthEdit: (trackId: string) => void;
  setTrackStereoWidth: (trackId: string, widthPercent: number) => Promise<void>;
  commitTrackStereoWidthEdit: (trackId: string) => void;
  setTrackMasterSendEnabled: (trackId: string, enabled: boolean) => Promise<void>;
  setTrackOutputChannels: (trackId: string, startChannel: number, numChannels: number) => Promise<void>;
  setTrackPlaybackOffset: (trackId: string, offsetMs: number) => Promise<void>;
  setTrackChannelCount: (trackId: string, numChannels: number) => Promise<void>;
  setTrackMIDIOutput: (trackId: string, deviceName: string) => Promise<void>;
  setTrackMIDIOutputMergeKeys: (trackId: string, merge: boolean) => Promise<void>;

  // Phase 11B: Routing Matrix
  toggleRoutingMatrix: () => void;

  // Phase 11C: Track Groups (VCA)
  addTrackGroup: (name: string, leadTrackId: string, memberTrackIds: string[], linkedParams: string[]) => void;
  removeTrackGroup: (groupId: string) => void;
  updateTrackGroup: (groupId: string, updates: Partial<{ name: string; leadTrackId: string; memberTrackIds: string[]; linkedParams: string[] }>) => void;
  unlinkTracksFromGroups: (trackIds: string[]) => void;

  // Phase 10: Render Pipeline Expansion
  selectRegion: (id: string, modifiers?: { ctrl?: boolean }) => void;
  deselectAllRegions: () => void;
  setRenderMetadata: (metadata: Partial<DAWState["renderMetadata"]>) => void;
  setRenderDialogOptions: (options: Partial<RenderDialogOptions>) => void;
  resetRenderDialogOptions: () => void;
  setLastRenderDirectory: (dir: string) => void;
  setSecondaryOutputEnabled: (enabled: boolean) => void;
  setSecondaryOutputFormat: (format: string) => void;
  setSecondaryOutputBitDepth: (bitDepth: number) => void;
  setOnlineRender: (enabled: boolean) => void;
  setAddToProjectAfterRender: (enabled: boolean) => void;
  toggleRegionRenderMatrix: () => void;

  // Phase 12: Media & File Management
  toggleMediaExplorer: () => void;
  setMediaExplorerPath: (path: string) => void;
  addMediaExplorerRecentPath: (path: string) => void;
  toggleCleanProject: () => void;
  toggleBatchConverter: () => void;
  exportProjectMIDI: () => Promise<boolean>;
  joinSelectedMIDIClips: () => boolean;
  crossfadeSelectedClips: () => boolean;
  editSelectedCrossfade: () => boolean;
  applyClipCrossfade: (clipId1: string, clipId2: string, options?: ClipCrossfadeOptions) => boolean;
  applyClipCrossfades: (clipIds: string[], options?: ClipCrossfadeOptions) => boolean;
  clearClipCrossfades: (clipIds: string[]) => boolean;
  moveTimelineClipsToNewTrack: (request: NewTimelineTrackRequest) => Promise<string | null>;
  openTempoDetection: (trackId: string, clipId: string) => void;
  closeTempoDetection: () => void;
  analyzeTempoDetectionTarget: (rangeStartSeconds?: number, rangeDurationSeconds?: number, requestId?: string) => Promise<ClipTempoAnalysis>;
  applyDetectedTempo: (bpm: number) => boolean;
  consolidateTrack: (trackId: string) => Promise<string | null>;
  renderClipInPlace: (clipId: string) => Promise<void>;
  renderTrackInPlace: (trackId: string) => Promise<void>;

  // Phase 13: Advanced Editing
  setClipFadeInShape: (clipId: string, shape: number) => void;
  setClipFadeOutShape: (clipId: string, shape: number) => void;
  openCrossfadeEditor: (clipId1: string, clipId2: string) => void;
  closeCrossfadeEditor: () => void;
  addClipTake: (clipId: string, take: AudioClip) => void;
  setActiveClipTake: (clipId: string, takeIndex: number) => void;
  explodeTakes: (clipId: string) => Promise<void>;
  implodeTakes: (clipIds: string[]) => void;
  setClipPlaybackRate: (clipId: string, rate: number) => Promise<void>;
  setClipPitch: (clipId: string, semitones: number) => Promise<void>;
  toggleFreePositioning: () => void;
  setClipFreeY: (clipId: string, freeY: number) => void;

  // Phase 14: Theming & Customization
  setTheme: (themeName: string) => void;
  setCustomThemeOverride: (property: string, value: string) => void;
  clearCustomThemeOverrides: () => void;
  toggleThemeEditor: () => void;
  setMouseModifier: (context: string, modifiers: string, action: string) => void;
  resetMouseModifiers: () => void;
  setPanelPosition: (panelId: string, position: Partial<DAWState["panelPositions"][string]>) => void;
  togglePanelDock: (panelId: string, dock: "floating" | "left" | "right" | "bottom" | "tab") => void;

  // Phase 15: Platform & Extensibility
  toggleVideoWindow: () => void;
  openVideoFile: (filePath: string) => Promise<void>;
  closeVideoFile: () => void;
  toggleScriptEditor: () => void;
  openPitchEditor: (trackId: string, clipId: string, fxIndex: number) => void;
  closePitchEditor: () => void;
  setLowerZoneHeight: (h: number) => void;
  setMixerHeight: (h: number, persist?: boolean) => void;
  executeScript: (code: string) => Promise<void>;
  addUserScript: (name: string, code: string) => void;
  removeUserScript: (scriptId: string) => void;
  appendScriptConsole: (line: string) => void;
  clearScriptConsole: () => void;
  addProjectTab: (name?: string) => Promise<boolean>;
  closeProjectTab: (tabId: string) => Promise<boolean>;
  switchProjectTab: (tabId: string) => Promise<boolean>;
  openProjectTab: (path?: string) => Promise<boolean>;
  saveProjectTabSession: () => Promise<boolean>;
  restoreProjectTabSession: () => Promise<boolean>;
  requestQuitProjectTabs: () => Promise<boolean>;
  confirmPictureDraftLoss: (tabIds: string[], allowDialog?: boolean) => Promise<boolean>;
  resolveProjectTabUnsaved: (choice:"save"|"discard"|"cancel") => Promise<boolean>;
  addCustomToolbar: (name: string) => void;
  removeCustomToolbar: (toolbarId: string) => void;
  addToolbarButton: (toolbarId: string, actionId: string, icon: string, label: string) => void;
  removeToolbarButton: (toolbarId: string, buttonIndex: number) => void;
  toggleToolbarVisibility: (toolbarId: string) => void;
  toggleToolbarEditor: () => void;
  toggleCustomActions: () => void;
  setLTCEnabled: (enabled: boolean) => Promise<void>;
  setLTCOutputChannel: (channel: number) => void;
  setLTCFrameRate: (rate: 24 | 25 | 29.97 | 30) => void;

  // Phase 16: Pro Audio & Compatibility
  setTrackChannelFormat: (trackId: string, format: "mono" | "stereo" | "5.1" | "7.1") => void;
  setMasterChannelFormat: (format: "mono" | "stereo" | "5.1" | "7.1") => void;
  togglePluginBridge: () => void;
  startLiveCapture: () => Promise<void>;
  stopLiveCapture: () => Promise<void>;
  toggleDDPExport: () => void;
  exportDDP: (sourceWavPath: string, outputDir: string, catalogNumber?: string) => Promise<boolean>;

  openCompositionEditor: (tab?: "harmony" | "articulations" | "expression", clipId?: string, regionId?: string) => void;
  closeCompositionEditor: () => void;
  toggleChordTrack: () => void;
  setCompositionKey: (root: number, scale: ChordTrack["scale"]) => void;
  upsertChordRegion: (region: ChordRegion) => void;
  deleteChordRegion: (id: string) => void;
  addDiatonicProgression: () => void;
  insertChordTrackMIDI: (trackId: string, channel?: number) => string | null;
  updateChordTrackMIDI: (trackId: string, clipId: string) => boolean;
  saveArticulationMap: (map: ArticulationMap) => void;
  deleteArticulationMap: (id: string) => void;
  assignArticulationMap: (trackId: string, mapId: string | null) => void;
  applyMIDIArticulation: (trackId: string, clipId: string, noteId: string, entryId: string) => boolean;
  applyMIDINoteExpression: (trackId: string, clipId: string, noteId: string, draft: NoteExpressionDraft) => boolean;

  // Phase 4.2: Step Sequencer
  toggleStep: (pitch: number, step: number) => void;
  setStepVelocity: (pitch: number, step: number, velocity: number) => void;
  setStepCount: (count: number) => void;
  setStepSize: (size: string) => void;
  clearStepSequencer: () => void;
  generateMIDIClipFromSteps: (trackId?: string, start?: number, repeats?: number) => string | null;
  updateDrumPatternClip: () => boolean;
  openDrumPatternClip: (clipId?: string) => void;
  closeDrumEditor: () => void;
  editDrumPattern: (patch: Partial<DrumPattern>) => void;
  selectDrumStep: (row: number, step: number) => void;
  editDrumStep: (row: number, step: number, patch: { velocity?: number; probability?: number; gate?: number }) => void;
  editDrumLane: (row: number, patch: { name?: string; note?: number; muted?: boolean }) => void;
  newDrumPattern: () => void;
  saveDrumPattern: () => void;
  loadDrumPattern: (id: string) => void;
  deleteDrumPattern: (id: string) => void;
  createDrumTrack: () => Promise<string | null>;
  toggleStepSequencer: () => void;

  // Phase 4.1: Clip Launcher
  triggerSlot: (trackIndex: number, slotIndex: number) => Promise<void>;
  resizeClipLauncher: (lanes: number, scenes: number) => void;
  assignLauncherTrack: (lane: number, trackId: string | null) => void;
  editLauncherSlot: (lane: number, scene: number, patch: Partial<Pick<LauncherSlot, "mode" | "follow" | "followBeats" | "stretch">>) => void;
  renameLauncherScene: (scene: number, name: string) => void;
  copySelectedClipToLauncher: (lane: number, scene: number) => void;
  stopLauncherTrack: (lane: number) => Promise<void>;
  startLauncherCapture: () => Promise<void>;
  finishLauncherCapture: () => Promise<void>;
  insertLauncherCapture: (allowPartial?: boolean) => Promise<void>;
  discardLauncherCapture: () => Promise<void>;
  stopSlot: (trackIndex: number, slotIndex: number) => void;
  triggerScene: (slotIndex: number) => void;
  stopAllSlots: () => void;
  setSlotClip: (trackIndex: number, slotIndex: number, filePath: string, name: string, duration: number) => void;
  clearSlot: (trackIndex: number, slotIndex: number) => void;
  setClipLauncherQuantize: (quantize: string) => void;
  toggleClipLauncher: () => void;

  // Timecode Sync Settings
  toggleTimecodeSettings: () => void;

  // Missing Media Resolver
  resolveMissingMedia: (originalPath: string, newPath: string) => Promise<boolean>;
  getProjectMediaReferences: () => Promise<string[]>;
  relinkProjectMedia: (mappings:ReadonlyArray<{originalPath:string;newPath:string}>) => Promise<boolean>;
  revealProjectTrack: (id:string) => boolean;
  captureProjectSnapshot: () => Promise<string>;
  restoreProjectVersion: (json: string) => Promise<boolean>;
  collectProjectMedia: (parent:string) => Promise<{success:boolean;error?:string;projectPath?:string;copied?:number;missing?:string[];limitations?:string}>;
  resolveMissingNAMAsset: (target: NAMProjectAssetTarget, newPath: string) => Promise<boolean>;
  closeMissingMedia: () => void;

  // Sprint 17: Visual Improvements
  addRecentColor: (color: string) => void;

  // Sprint 18: Interaction/Workflow
  toggleAutoScroll: () => void;
  zoomToSelection: () => void;
  toggleDrumEditor: () => void;
  selectAllMIDINotes: () => void;
  setSelectedNoteIds: (ids: string[]) => void;
  setMIDIEditRange: (range: MIDIEditRange | null) => void;
  clearMIDIEditRange: () => void;
  setActiveMidiTool: (tool: PianoRollTool) => void;
  setPianoRollVisibleLanes: (lanes: PianoRollVisibleLane[]) => void;
  setPianoRollActiveLane: (laneId: string) => void;
  updatePianoRollVisibleLane: (laneId: string, patch: Partial<PianoRollVisibleLane>) => void;
  addPianoRollVisibleLane: (lane: PianoRollVisibleLane) => void;
  removePianoRollVisibleLane: (laneId: string) => void;
  setPianoRollEditCursorTime: (time: number | null) => void;
  setPianoRollInsertVelocity: (velocity: number) => void;
  setPianoRollAuditionEnabled: (enabled: boolean) => void;
  updateMIDINotes: (clipId: string, notes: MIDIEvent[]) => void;

  // Piano Roll: Velocity & CC editing
  syncMIDITrackToBackend: (trackId: string, options?: { debounce?: boolean }) => Promise<void>;
  previewMIDIClipEvents: (trackId: string, clipId: string, events: MIDIEvent[]) => void;
  commitMIDIClipEvents: (trackId: string, clipId: string, oldEvents: MIDIEvent[], newEvents: MIDIEvent[], description?: string) => void;
  glueSelectedMIDINotes: (trackId: string, clipId: string, noteIds: string[]) => string[];
  addMIDINote: (trackId: string, clipId: string, startTime: number, noteNumber: number, duration: number, velocity?: number) => string;
  removeMIDINotes: (trackId: string, clipId: string, noteIds: string[]) => string[];
  moveMIDINotes: (trackId: string, clipId: string, noteIds: string[], deltaTime: number, deltaNote: number) => string[];
  resizeMIDINote: (trackId: string, clipId: string, noteId: string, startTime: number, duration: number) => string[];
  updateMIDINoteVelocity: (trackId: string, clipId: string, noteTimestamp: number, noteNumber: number, velocity: number, options?: { transient?: boolean; oldEvents?: MIDIEvent[] }) => void;
  updateMIDICCEvents: (trackId: string, clipId: string, ccEvents: MIDICCEvent[], options?: { transient?: boolean; oldCCEvents?: MIDICCEvent[]; description?: string }) => void;
  commitMIDICCEvents: (trackId: string, clipId: string, oldCCEvents: MIDICCEvent[], newCCEvents: MIDICCEvent[], description?: string) => void;
  setPianoRollScaleRoot: (root: number) => void;
  setPianoRollScaleType: (scaleType: string) => void;
  setMIDIInputQuantize: (settings: {
    midiInputQuantizeEnabled?: boolean;
    midiInputQuantizeGridBeats?: number;
    midiInputQuantizeStrength?: number;
  }) => void;
  copySelectedMIDINotes: (trackId: string, clipId: string) => void;
  cutSelectedMIDINotes: (trackId: string, clipId: string) => void;
  copyMIDIRange: (trackId: string, clipId: string) => void;
  cutMIDIRange: (trackId: string, clipId: string) => void;
  deleteMIDIRange: (trackId: string, clipId: string) => void;
  pasteMIDIRange: (trackId: string, clipId: string, pasteTime?: number) => string[];
  duplicateMIDIRange: (trackId: string, clipId: string) => string[];
  repeatMIDISelection: (trackId: string, clipId: string) => string[];
  pasteMIDINotes: (trackId: string, clipId: string, pasteTime?: number) => string[];
  duplicateSelectedMIDINotes: (trackId: string, clipId: string) => string[];
  invertMIDISelection: (clipId: string) => void;
  selectMIDINotesByPitch: (clipId: string, noteNumber?: number) => void;
  selectMIDINotesInRange: (clipId: string, range: { startTime: number; endTime: number; minNote: number; maxNote: number }, mode?: "replace" | "add" | "toggle") => void;
  quantizeSelectedMIDINotes: (trackId: string, clipId: string, gridSeconds: number, strength?: number, options?: {
    presetId?: string;
    gridSize?: GridSize;
    mode?: "start" | "starts" | "end" | "ends" | "both" | "startsAndEnds" | "length" | "fixedLength";
    swing?: number;
    groovePreset?: "straight" | "swingLight" | "swingHeavy" | "laidBack16" | "push16";
    tupletDivisions?: number;
    catchRangeSeconds?: number;
    catchRangeMs?: number;
    safeRangeSeconds?: number;
    safeRangeMs?: number;
    randomizeSeconds?: number;
    randomizeMs?: number;
    fixedLength?: number;
    moveControllers?: boolean;
  }) => string[];
  quantizeSelectedMIDINotesUsingLast: (trackId?: string, clipId?: string) => string[];
  resetMIDIQuantize: (trackId: string, clipId: string) => boolean;
  freezeMIDIQuantize: (trackId: string, clipId: string) => boolean;
  humanizeSelectedMIDINotes: (trackId: string, clipId: string, options?: { timingMs?: number; velocity?: number }) => string[];
  strumSelectedMIDINotes: (trackId: string, clipId: string, options: StrumOptions) => string[];
  setSelectedMIDINoteVelocity: (trackId: string, clipId: string, velocity: number) => string[];
  scaleSelectedMIDINoteVelocity: (trackId: string, clipId: string, factor: number) => string[];
  randomizeSelectedMIDINoteVelocity: (trackId: string, clipId: string, amount?: number) => string[];
  setSelectedMIDINoteLength: (trackId: string, clipId: string, duration: number) => string[];
  legatoSelectedMIDINotes: (trackId: string, clipId: string) => string[];
  reverseSelectedMIDINotes: (trackId: string, clipId: string) => string[];
  invertSelectedMIDINotePitches: (trackId: string, clipId: string) => string[];
  mirrorSelectedMIDINotePitches: (trackId: string, clipId: string, centerNote?: number) => string[];
  snapSelectedMIDINotesToScale: (trackId: string, clipId: string, scaleRoot: number, scaleType: string) => string[];
  toggleSelectedMIDINoteMute: (trackId: string, clipId: string, muted?: boolean) => string[];
  insertMIDIChord: (trackId: string, clipId: string, startTime: number, rootNote: number, chordType?: "major" | "minor" | "power" | "diatonic") => string[];
  cropMIDIClipToSelectedNotes: (trackId: string, clipId: string) => void;

  // Step Input Mode (Piano Roll)
  toggleStepInput: () => void;
  setStepInputSize: (beats: number) => void;
  setStepInputPosition: (time: number) => void;
  advanceStepInput: () => void;

  // MIDI Transform
  transposeMIDINotes: (clipId: string, semitones: number) => void;
  scaleMIDINoteVelocity: (clipId: string, factor: number) => void;
  reverseMIDINotes: (clipId: string) => void;
  invertMIDINotes: (clipId: string) => void;

  // Note Expression / MPE
  setNoteExpression: (clipId: string, noteId: string, expr: { pitchBend?: number; pressure?: number; slide?: number }) => void;

  // Sprint 19: Plugin + Mixing
  toggleMediaPool: () => void;

  // Plugin A/B Comparison
  storePluginState: (trackId: string, fxIndex: number, slot: "a" | "b", isInputFX: boolean) => Promise<void>;
  recallPluginState: (trackId: string, fxIndex: number, slot: "a" | "b", isInputFX: boolean) => Promise<void>;
  togglePluginAB: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<void>;

  // FX Chain Presets
  saveFXChainPreset: (trackId: string, name: string, chainType: "input" | "track" | "master") => Promise<void>;
  loadFXChainPreset: (trackId: string, presetIndex: number, chainType: "input" | "track" | "master") => Promise<void>;
  deleteFXChainPreset: (index: number) => void;

  // Sprint 20: Metering + Analysis + Project
  toggleLoudnessMeter: () => void;
  togglePhaseCorrelation: () => void;
  toggleProjectTemplates: () => void;
  archiveSession: () => Promise<void>;

  // Sprint 21: Timeline Interaction
  setTrackWaveformZoom: (trackId: string, zoom: number) => void;
  beginAutomationLaneHeightEdit: (trackId: string, laneId: string) => void;
  setAutomationLaneHeight: (trackId: string, laneId: string, height: number) => void;
  commitAutomationLaneHeightEdit: (trackId: string, laneId: string) => void;
  toggleSpectralView: (trackId: string) => void;
  toggleCrosshair: () => void;
  slipEditClip: (clipId: string, newOffset: number) => void;

  // Mixer Snapshots
  saveMixerSnapshot: (name: string) => void;
  recallMixerSnapshot: (index: number) => void;
  deleteMixerSnapshot: (index: number) => void;

  // Bus/Group Creation
  createBusFromSelectedTracks: () => void;

  // Project Templates
  saveAsTemplate: (name: string) => Promise<boolean>;
  loadTemplate: (index: number) => Promise<boolean>;
  deleteTemplate: (index: number) => void;

  // Project Compare
  toggleProjectCompare: () => void;
  compareWithSavedProject: () => Promise<void>;

  // Collaborative Metadata
  setProjectAuthor: (author: string) => void;
  addRevisionNote: (note: string) => void;
  deleteRevisionNote: (index: number) => void;
}

export type PendingProjectAction =
  | { type: "closeTab"; tabId:string }
  | { type: "closeRetainedTab"; tabId:string; quitDiscardedTabIds?: readonly string[] }
  | { type: "quitTabs"; tabId: string; discardedTabIds: readonly string[] }
  | { type: "newProject" }
  | { type: "openProject"; path?: string; options?: { bypassFX?: boolean; recoveryCopy?: boolean } }
  | { type: "closeProject" }
  | { type: "quit" }
  | { type: "loadTemplate"; index: number; template?: ProjectTemplate }
  | { type: "loadStarterContent"; id: string };

// ============================================
// Default Values
// ============================================

const TRACK_COLOR_PALETTES: Record<TrackType, string[]> = {
  audio: [
    "#38bdf8",
    "#34d399",
    "#f59e0b",
    "#fb7185",
    "#a78bfa",
    "#22d3ee",
    "#f97316",
    "#84cc16",
    "#60a5fa",
    "#f472b6",
  ],
  midi: [
    "#7dd3fc",
    "#86efac",
    "#fde68a",
    "#c4b5fd",
    "#67e8f9",
    "#f9a8d4",
    "#bef264",
    "#93c5fd",
    "#fcd34d",
    "#5eead4",
  ],
  instrument: [
    "#a7f3d0",
    "#bfdbfe",
    "#fbcfe8",
    "#ddd6fe",
    "#fed7aa",
    "#bbf7d0",
    "#bae6fd",
    "#fecdd3",
    "#fde68a",
    "#ccfbf1",
  ],
  bus: [
    "#94a3b8",
    "#64748b",
    "#38bdf8",
    "#2dd4bf",
    "#a3e635",
    "#fbbf24",
  ],
  ai: [
    "#f0abfc",
    "#c084fc",
    "#818cf8",
    "#22d3ee",
    "#2dd4bf",
    "#fb7185",
    "#facc15",
    "#60a5fa",
  ],
};

export const getRandomTrackColor = (
  type: TrackType = "audio",
  existingTracks: Array<Pick<Track, "type" | "color">> = [],
): string => {
  const palette = TRACK_COLOR_PALETTES[type] || TRACK_COLOR_PALETTES.audio;
  const sameTypeTracks = existingTracks.filter((track) => track.type === type && track.color);
  const lastColor = sameTypeTracks[sameTypeTracks.length - 1]?.color;
  const lastIndex = lastColor ? palette.indexOf(lastColor) : -1;
  const recentlyUsed = new Set(sameTypeTracks.slice(-Math.min(4, palette.length)).map((track) => track.color));
  const preferred = palette.filter((color, index) => {
    if (recentlyUsed.has(color)) return false;
    if (lastIndex < 0) return true;
    return Math.abs(index - lastIndex) > 1;
  });
  const candidates = preferred.length > 0
    ? preferred
    : palette.filter((color) => color !== lastColor);
  const pool = candidates.length > 0 ? candidates : palette;
  return pool[Math.floor(Math.random() * pool.length)];
};

export const createDefaultTrack = (
  id: string,
  name: string,
  color?: string,
  type: TrackType = "audio",
  existingTracks: Array<Pick<Track, "type" | "color">> = [],
): Track => ({
  id,
  name,
  color: color || getRandomTrackColor(type, existingTracks),
  type,
  inputType: "stereo",
  volume: 0.8,
  volumeDB: 0,
  pan: 0,
  muted: false,
  soloed: false,
  soloSafe: false,
  armed: false,
  recordSafe: false,
  monitorEnabled: false,
  inputChannel: null,
  inputStartChannel: 0,
  inputChannelCount: 2,
  midiInputDevice: undefined,
  midiChannel: 0,
  midiPitchBendRangeUp: 2,
  midiPitchBendRangeDown: 2,
  midiPitchBendRangeLinked: true,
  instrumentPlugin: undefined,
  builtInInstrument: undefined,
  samplerSamplePath: undefined,
  samplerRootNote: 60,
  samplerSourceType: undefined,
  midiEffects: [],
  clips: [],
  midiClips: [],
  inputFxCount: 0,
  trackFxCount: 0,
  fxBypassed: false,
  meterLevel: 0,
  peakLevel: 0,
  clipping: false,
  automationLanes: [],
  showAutomation: false,
  automationReadEnabled: false,
  automationWriteEnabled: false,
  automationTrimWriteEnabled: false,
  trimVolumeDB: 0,
  automationEnabled: false,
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
  midiOutputMergeKeys: false,
  aiMusicModelId: DEFAULT_AI_MUSIC_MODEL_ID,
  aiWorkflow: "text-to-music",
  aiWorkflowParams: getDefaultWorkflowParams("text-to-music", DEFAULT_AI_MUSIC_MODEL_ID),
  aiGenerationState: "idle",
  aiGenerationProgress: 0,
  aiGenerationError: "",
  aiGenerationPhase: "",
  aiGenerationMessage: "",
  aiGenerationBackend: "",
  aiGenerationElapsedMs: 0,
  aiGenerationHeartbeatTs: 0,
  aiGenerationPhaseProgress: undefined,
  aiGenerationEtaMs: undefined,
  aiGenerationRunMode: undefined,
  aiGenerationRuntimeProfile: "",
  aiGenerationLmModel: "",
  aiGenerationStatusNote: "",
  aiGenerationFailureKind: "",
  aiGenerationSessionMode: "",
  aiGenerationWorkerExitCode: 0,
  aiGenerationLastStdoutLine: "",
  aiGenerationLastStderrLine: "",
  aiGenerationAttemptMode: "",
  aiGenerationAttemptIndex: 0,
  aiGenerationProtocolVersion: 0,
  aiGenerationScriptVersion: "",
  aiGenerationRequestId: "",
  aiGenerationPriorFailure: "",
  aiGenerationLastProgressAgeMs: 0,
});

export const initialTransport: TransportState = {
  isPlaying: false,
  isRecording: false,
  isPaused: false,
  currentTime: 0,
  tempo: 120,
  tempoIntent: "unset",
  loopEnabled: false,
  loopStart: 0,
  loopEnd: 16,
  punchEnabled: false,
  punchStart: 0,
  punchEnd: 0,
};

export function createDefaultMasterAutomationLanes(): AutomationLane[] {
  return [];
}

export function createDefaultRenderMetadata() {
  return {
    enabled: false,
    title: "",
    artist: "",
    album: "",
    genre: "",
    year: "",
    description: "",
    isrc: "",
  };
}

export function createDefaultRenderDialogOptions(): RenderDialogOptions {
  return {
    source: "master",
    bounds: "entire",
    startTime: 0,
    endTime: 0,
    tailLength: 1000,
    addTail: true,
    directory: "",
    fileName: "$project",
    format: "wav",
    sampleRate: 44100,
    bitDepth: 24,
    channels: "stereo",
    normalize: false,
    dither: false,
    mp3Bitrate: 320,
    oggQuality: 6,
  };
}

export function createDefaultClipLauncherState(): LauncherDocument { return createLauncherDocument(); }

/**
 * Canonical defaults for document-scoped project state.
 * New-project teardown and project save/load should derive from this helper
 * so new project fields do not silently leak across sessions.
 */
export function createFreshProjectDocumentState(): Partial<DAWState> {
  return {
    pluginABStates: {}, razorEdits: [],
    meterLevels: {}, peakLevels: {}, clippingStates: {}, midiInputLevels: {}, automatedParamValues: {},
    tracks: [],
    chordTrack: createChordTrack(), articulationMaps: [], compositionEditor: null, compositionError: "", showChordTrack: true,
    stepSequencer: createStepSequencer(), drumPatterns: [], drumPatternTarget: null, drumTrackBusy: null, drumPatternError: "", showStepSequencer: false, showDrumEditor: false,
    timingGrooves: [], showGrooveExchange: false, grooveExchangeTarget: null, grooveExchangeId: "", grooveExchangeError: "", audioWarpTarget: null, audioWarpJob: null, audioWarpError: "", takeCompTarget: null, takeCompBounceJob: null, takeCompError: "",
    selectedTrackId: null,
    selectedTrackIds: [],
    lastSelectedTrackId: null,
    selectedRegionIds: [],
    clipboard: {
      clip: null,
      clips: [],
      isCut: false,
    },
    midiNoteClipboard: {
      notes: [],
      sourceTrackId: null,
      sourceClipId: null,
      isCut: false,
    },
    midiRangeClipboard: {
      rangeLength: 0,
      notes: [],
      ccEvents: [],
      sourceTrackId: null,
      sourceClipId: null,
      isCut: false,
    },
    transport: { ...initialTransport },
    recordingClips: [],
    isPreparingToRecord: false,
    recordSession: null,
    recordingMIDIPreviews: {},
    isTimelineRulerHeld: false,
    isTimelineRulerZooming: false,
    playStartPosition: 0,
    timeSelection: null,
    metronomeEnabled: false,
    metronomePracticeEnabled: false,
    metronomePracticePending: false,
    metronomePracticeError: "",
    metronomeVolume: 0.5,
    metronomeAccentBeats: [true, false, false, false],
    metronomeTrackId: null,
    timeSignature: { numerator: 4, denominator: 4 },
    projectRange: { start: 0, end: 0 },
    snapEnabled: true,
    snapType: "grid",
    gridSize: "use_quantize",
    selectedClipId: null,
    selectedClipIds: [],
    selectedLinkedVideoPart: "picture" as const,
    linkedVideoRepairClipId: null,
    midiEditorSessions: [],
    activeMidiEditorSessionId: null,
    dockedMidiEditorSessionId: null,
    selectedNoteIds: [],
    midiEditRange: null,
    pianoRollEditCursorTime: null,
    activeMidiTool: "select",
    pianoRollVisibleLanes: DEFAULT_PIANO_ROLL_VISIBLE_LANES.map((lane) => ({ ...lane })),
    pianoRollActiveLaneId: "velocity",
    markers: [],
    regions: [],
    tempoMarkers: [],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterFinish: undefined,
    showMasterFinish:false,
    masterLevel: 0,
    masterFxCount: 0,
    isMasterMuted: false,
    masterMono: false,
    masterAutomationLanes: createDefaultMasterAutomationLanes(),
    showMasterAutomation: false,
    masterAutomationReadEnabled: false,
    masterAutomationWriteEnabled: false,
    masterAutomationTrimWriteEnabled: false,
    masterTrimVolumeDB: 0,
    automationTrimLiveValues: {},
    automationPreviewSession: null,
    automationCapturedPreview: null,
    masterAutomationEnabled: false,
    suspendedMasterAutomationState: null,
    automationWriteBehavior: "touch",
    selectedAutomationTarget: null,
    projectPath: null,
    automationRecoveryBusy: false,
    unavailableFXStages: {},
    masterAutomationSafeParams: [],
    masterAutomationSafeParameters: [],
    projectRestoreError: "",
    isModified: false,
    projectName: "Untitled Project",
    projectPersistentId: crypto.randomUUID(),
    projectNotes: "",
    aiGenerationHistory: [],
    stemSeparations: [], productionDocument: emptyProductionDocument(), productionPanel: null, speechClip: null, productionCueId: "", cueDrafts: new Map(), translationDrafts: new Map(), pictureDialogueDraft: null,
    projectSampleRate: 44100,
    projectAudioImportPolicy: "preserve",
    projectBitDepth: 24,
    processingPrecision: "float32",
    mixerSnapshots: [],
    projectAuthor: "",
    projectRevisionNotes: [],
    historyBusy: false, historyError: "",
    canUndo: false,
    canRedo: false,
    trackGroups: [],
    renderMetadata: createDefaultRenderMetadata(),
    renderDialogOptions: createDefaultRenderDialogOptions(),
    lastRenderDirectory: "",
    secondaryOutputEnabled: false,
    secondaryOutputFormat: "mp3",
    secondaryOutputBitDepth: 16,
    onlineRender: false,
    addToProjectAfterRender: false,
    clipLauncher: createDefaultClipLauncherState(), launcherRuntime: emptyLauncherRuntime(),
    showMissingMedia: false,
    missingMediaFiles: [],
    showAIClipGeneration: false,
    aiClipGenerationTrackId: null,
    aiClipGenerationClipId: null,
    aiClipGenerationWorkflowId: null,
    aiClipGenerationModelId: DEFAULT_AI_MUSIC_MODEL_ID,
    aiClipGenerationParams: {},
    aiClipGenerationRange: null,
    aiClipGenerationError: "",
  };
}

// ============================================
// ============================================
// Helpers
// ============================================

/**
// getMinTrackHeight → moved to store/actions/timeline.ts

// ============================================
// State Serialization Helper
// ============================================

/**
 * Keys that represent transient/runtime state and should NOT be persisted
 * when saving a project. These include metering data (updated at 10-60 Hz),
 * UI interaction state, drag state, and ephemeral display flags.
 */
export const TRANSIENT_STATE_KEYS: ReadonlySet<string> = new Set([
  // Metering / automation display — updated at high frequency, meaningless after reload
  "meterLevels",
  "midiInputLevels",
  "peakLevels",
  "clippingStates",
  "masterLevel",
  "automatedParamValues",

  // Transport runtime (position is reset on load; tempo/loop are saved explicitly)
  "recordingClips",
  "isPreparingToRecord",
  "recordSession",
  "playStartPosition",
  "isTimelineRulerHeld",
  "isTimelineRulerZooming",

  // Selection state — ephemeral, not part of the "document"
  "selectedTrackId",
  "selectedTrackIds",
  "lastSelectedTrackId",
  "selectedClipId",
  "selectedClipIds",
  "selectedLinkedVideoPart",
  "pictureDialogueDraft",
  "clipboard",
  "midiNoteClipboard",
  "midiRangeClipboard",
  "midiEditorSessions",
  "activeMidiEditorSessionId",
  "dockedMidiEditorSessionId",
  "selectedNoteIds",
  "selectedAutomationTarget",
  "midiEditRange",
  "pianoRollEditCursorTime",
  "activeMidiTool",
  "pianoRollInsertVelocity",
  "pianoRollAuditionEnabled",
  "selectedRegionIds",
  "razorEdits",
  "timeSelection",

  // UI modal/panel visibility — restored from defaults or user preferences
  "showMixer",
  "showSettings",
  "showRenderModal",
  "showPluginBrowser",
  "pluginBrowserTrackId",
  "showVirtualKeyboard",
  "showUndoHistory",
  "showCommandPalette",
  "showRegionMarkerManager",
  "showClipProperties",
  "showBigClock",
  "showKeyboardShortcuts",
  "showContextualHelp",
  "showGettingStarted",
  "showPreferences",
  "showScriptConsole",
  "showPianoRoll",
  "showProjectSettings",
  "showDynamicSplit",
  "showRenderQueue",
  "showRoutingMatrix",
  "showMediaExplorer",
  "showCleanProject",
  "showBatchConverter",
  "showCrossfadeEditor",
  "takeCompTarget", "takeCompBounceJob", "takeCompError",
  "audioWarpTarget", "audioWarpJob", "audioWarpError",
  "showGrooveExchange", "grooveExchangeTarget", "grooveExchangeId", "grooveExchangeError",
  "showThemeEditor",
  "showVideoWindow",
  "showScriptEditor",
  "showToolbarEditor",
  "showCustomActions", "showStarterLibrary", "showAIHistory", "showLocalAssistant",
  "showDDPExport",
  "launcherRuntime", "historyBusy", "historyError",
  "compositionEditor", "compositionError",
  "drumPatternTarget", "drumTrackBusy", "drumPatternError",
  "showStepSequencer",
  "showClipLauncher",
  "showTimecodeSettings",
  "showDrumEditor",
  "showMediaPool",
  "showLoudnessMeter",
  "showPhaseCorrelation",
  "showProjectTemplates",
  "showRegionRenderMatrix",
  "showMasterTrackInTCP",
  "showCrosshair",
  "showProjectCompare",
  "showAIClipGeneration",
  "projectCompareData",

  // Piano Roll editing context — ephemeral
  "pianoRollTrackId",
  "pianoRollClipId",
  "dynamicSplitClipId",
  "crossfadeEditorClipIds",
  "tempoDetectionTarget",
  "audioConversionJobs",
  "mixerHeight",
  "aiClipGenerationTrackId",
  "aiClipGenerationClipId",
  "aiClipGenerationWorkflowId",
  "aiClipGenerationModelId",
  "aiClipGenerationParams",
  "aiClipGenerationRange",
  "aiClipGenerationError",

  // Step Input state — runtime only
  "stepInputEnabled",
  "stepInputSize",
  "stepInputPosition",

  // Audio device setup — always re-read from backend on start
  "audioDeviceSetup",

  // Undo/redo flags — restored from deserialized CommandManager
  "canUndo",
  "canRedo",

  // Project loading overlay
  "isProjectLoading",
  "projectLoadingMessage",

  // Toast notifications — ephemeral
  "toastMessage",
  "toastType",
  "toastVisible",

  // Tap tempo timestamps — runtime only
  "tapTimestamps",

  // Recent actions for Command Palette — session-only
  "recentActions",

  // Script console output — session-only
  "scriptConsoleOutput",

  // Live MIDI note preview while recording — runtime only
  "recordingMIDIPreviews",

  // Plugin A/B states — runtime comparison, not document state
  "pluginABStates",
]);

// projectJsonReplacer → moved to store/actions/project.ts

// Store Creation
// ============================================

export const useDAWStore = create<DAWState & DAWActions>()(
  subscribeWithSelector((set, get, api) => ({
    // Initial State
    tracks: [],
    selectedTrackId: null,
    selectedTrackIds: [],
    lastSelectedTrackId: null,
    transport: initialTransport,
    recordingClips: [],
    isPreparingToRecord: false,
    recordSession: null,
    recordingMIDIPreviews: {},
    playStartPosition: 0,
    timeSelection: null,
    metronomeEnabled: false,
    metronomePracticeEnabled: false,
    metronomePracticePending: false,
    metronomePracticeError: "",
    metronomeVolume: 0.5,
    metronomeAccentBeats: [true, false, false, false], // Accent beat 1 by default (4/4 time)
    metronomeTrackId: null,
    timeSignature: { numerator: 4, denominator: 4 },
    tapTimestamps: [],
    projectRange: { start: 0, end: 0 },
    selectedClipId: null,
    selectedClipIds: [],
    selectedLinkedVideoPart: "picture" as const,
    linkedVideoRepairClipId: null,
    clipboard: {
      clip: null,
      clips: [],
      isCut: false,
    },
    midiNoteClipboard: {
      notes: [],
      sourceTrackId: null,
      sourceClipId: null,
      isCut: false,
    },
    midiRangeClipboard: {
      rangeLength: 0,
      notes: [],
      ccEvents: [],
      sourceTrackId: null,
      sourceClipId: null,
      isCut: false,
    },
    markers: [],
    regions: [],
    tempoMarkers: [],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterFinish: undefined,
    showMasterFinish:false,
    masterLevel: 0,
    masterFxCount: 0,
    isMasterMuted: false,
    masterMono: false,
    masterAutomationLanes: createDefaultMasterAutomationLanes(),
    showMasterAutomation: false,
    masterAutomationReadEnabled: false,
    masterAutomationWriteEnabled: false,
    masterAutomationTrimWriteEnabled: false,
    masterTrimVolumeDB: 0,
    automationTrimLiveValues: {},
    automationPreviewSession: null,
    automationCapturedPreview: null,
    masterAutomationEnabled: false,
    suspendedMasterAutomationState: null,
    automationWriteBehavior: "touch",
    selectedAutomationTarget: null,
    meterLevels: {},
    automationRecoveryBusy: false,
    unavailableFXStages: {},
    masterAutomationSafeParams: [],
    masterAutomationSafeParameters: [],
    projectRestoreError: "",
    midiInputLevels: {},
    peakLevels: {},
    clippingStates: {},
    automatedParamValues: {},
    pixelsPerSecond: 50,
    isTimelineRulerHeld: false,
    isTimelineRulerZooming: false,
    scrollX: 0,
    scrollY: 0,
    trackHeight: 100,
    tcpWidth: 310,
    recordMode: "normal",
    rippleMode: "off",
    playheadStopBehavior: "return-to-start",
    autoCrossfade: true,
    defaultCrossfadeLength: 0.05,
    razorEdits: [],
    snapEnabled: true,
    snapType: "grid",
    gridSize: "use_quantize",
    quantizePresetId: "factory-1/16",
    quantizePresets: [...FACTORY_QUANTIZE_PRESETS],
    toolMode: "select" as const,
    showMixer: true,
    showMasterTrackInTCP: false,
    showSettings: false,
    showRenderModal: false,
    showPluginBrowser: false,
    pluginBrowserTrackId: null,
    showEnvelopeManager: false,
    envelopeManagerTrackId: null,
    showChannelStripEQ: false,
    channelStripEQTrackId: null,
    showTrackRouting: false,
    trackRoutingTrackId: null,
    showVirtualKeyboard: false,
    showUndoHistory: false,
    showClipProperties: false,
    showBigClock: false,
    bigClockFormat: "time",
    showKeyboardShortcuts: false,
    showContextualHelp: false,
    showGettingStarted: false,
    showPreferences: false,
    timecodeMode: "time",
    smpteFrameRate: 24,
    uiFontScale: readAccessibilityPreferences().fontScale,
    motionPreference: readAccessibilityPreferences().motion,
    comfortableControls: readAccessibilityPreferences().comfortableControls,
    showWorkspaceNavigator: false,
    showStarterLibrary: false,
    showAIHistory: false,
    showLocalAssistant: false,
    showCommandPalette: false,
    showRegionMarkerManager: false,
    showScriptConsole: false,
    showAiToolsSetup: false,
    modelSetupRevision: 0,
    aiToolsSetupRequestedFeature: null,
    aiToolsSetupRequestedModelId: null,
    aiToolsSetupRequestedModelVariant: "original" as const,
    showInterchange: false, interchangeMode: "import",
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
    aiToolsStatus: DEFAULT_AI_TOOLS_STATUS,
    aiToolsStatusLoading: true,
    aiToolsStatusLastUpdatedAt: Date.now(),
    showPianoRoll: false,
    pianoRollTrackId: null,
    pianoRollClipId: null,
    midiEditorSessions: [],
    activeMidiEditorSessionId: null,
    dockedMidiEditorSessionId: null,
    selectedNoteIds: [],
    midiEditRange: null,
    pianoRollEditCursorTime: null,
    activeMidiTool: "select",
    pianoRollVisibleLanes: DEFAULT_PIANO_ROLL_VISIBLE_LANES.map((lane) => ({ ...lane })),
    pianoRollActiveLaneId: "velocity",
    pianoRollScaleRoot: 0,
    pianoRollScaleType: "chromatic",
    pianoRollInsertVelocity: 80,
    pianoRollAuditionEnabled: true,
    stepInputEnabled: false,
    stepInputSize: 0.25,     // 1/16 note by default
    stepInputPosition: 0,
    midiInputQuantizeEnabled: false,
    midiInputQuantizeGridBeats: 0.25,
    midiInputQuantizeStrength: 1,
    lastMIDIQuantizeSettings: {
      presetId: "factory-1/16",
      gridSize: "1/16",
      gridSeconds: 0.125,
      strength: 1,
      mode: "start",
      swing: 0,
      groovePreset: "straight",
      tupletDivisions: 1,
      catchRangeMs: 0,
      safeRangeMs: 0,
      randomizeMs: 0,
      moveControllers: true,
    },
    audioDeviceSetup: null,
    historyBusy: false, historyError: "",
    canUndo: false,
    canRedo: false,

    // Project State (F2)
    projectPath: null,
    isModified: false,
    recentProjects: (() => {
      try {
        const stored = localStorage.getItem("recentProjects");
        return stored ? JSON.parse(stored) : [];
      } catch {
        return [];
      }
    })(),
    showUnsavedChangesDialog: false,
    pendingProjectAction: null,
    pendingProjectActionLabel: "",

    // Project Settings/Metadata
    showProjectSettings: false,
    projectName: "Untitled Project",
    projectPersistentId: crypto.randomUUID(),
    projectNotes: "",
    aiGenerationHistory: [],
    stemSeparations: [], productionDocument: emptyProductionDocument(), productionPanel: null, speechClip: null, productionCueId: "", cueDrafts: new Map(), translationDrafts: new Map(), pictureDialogueDraft: null,
    projectSampleRate: 44100,
    projectAudioImportPolicy: "preserve",
    projectBitDepth: 24,
    processingPrecision: "float32",

    autoBackupEnabled: false,
    autoBackupInterval: 300000, // 5 minutes
    autoSaveEnabled: false,
    autoSaveIntervalMinutes: 5,
    autoSaveMaxVersions: 3,

    // Custom Keyboard Shortcuts (versioned named profiles, persisted in localStorage)
    customShortcuts: initialActiveCustomKeyboardProfile?.bindings ?? {},
    customKeyboardProfiles: initialCustomKeyboardProfiles.profiles,
    activeCustomKeyboardProfileId: initialActiveCustomKeyboardProfile?.id ?? null,
    keyboardShortcutProfileId: initialActiveCustomKeyboardProfile?.baseProfileId
      ?? initialInputProfileSettings.keyboardProfileId,
    mouseBehaviorProfileId: initialInputProfileSettings.mouseProfileId,
    inputProfileOnboardingSeen: initialInputProfileSettings.onboardingSeen,

    trackTemplates: getStoredJSON("openstudio_trackTemplates", []),

    // Project Loading
    isProjectLoading: false,
    projectLoadingMessage: "",

    // Toast notifications
    toastMessage: "",
    toastType: "info" as const,
    toastVisible: false,

    // Lock Settings (granular)
    lockSettings: { items: false, envelopes: false, timeSelection: false, markers: false },
    globalLocked: false,

    // Track Spacers
    spacers: [],

    // Recent Actions
    recentActions: [],

    // Screensets / Layouts
    screensets: getStoredJSON("openstudio_screensets", []),

    // Custom Actions (Macros)
    customActions: parseCustomActions(getStoredJSON("openstudio_customActions", [])),

    // Move Envelope Points with Items
    moveEnvelopesWithItems: true,

    // Render Queue
    renderQueue: [],
    renderQueueBusy: false,
    renderQueueError: "",
    showRenderQueue: false,

    // Phase 9: Audio Engine Enhancements
    showDynamicSplit: false,
    dynamicSplitClipId: null,
    metronomeClickPath: "",
    metronomeAccentPath: "",
    ditherType: "none" as const,
    resampleQuality: "good" as const,

    // Phase 11: Routing & Mixing
    trackGroups: [],
    showRoutingMatrix: false,

    // Phase 10: Render Pipeline Expansion
    selectedRegionIds: [],
    renderMetadata: createDefaultRenderMetadata(),
    renderDialogOptions: createDefaultRenderDialogOptions(),
    lastRenderDirectory: "",
    secondaryOutputEnabled: false,
    secondaryOutputFormat: "mp3",
    secondaryOutputBitDepth: 16,
    onlineRender: false,
    addToProjectAfterRender: false,
    showRegionRenderMatrix: false,

    // Phase 12: Media & File Management
    showMediaExplorer: false,
    mediaExplorerPath: "",
    mediaExplorerRecentPaths: [],
    showCleanProject: false,
    showBatchConverter: false,

    // Phase 13: Advanced Editing
    showCrossfadeEditor: false,
    crossfadeEditorClipIds: null,
    freePositioning: false,

    // Phase 14: Theming & Customization
    theme: "dark",
    customThemeOverrides: {},
    showThemeEditor: false,
    // Sparse persisted user overrides. The selected mouse profile supplies defaults.
    mouseModifiers: initialMouseModifierOverrides,
    panelPositions: {
      mixer: { dock: "bottom", x: 0, y: 0, width: 0, height: 250, visible: false },
      mediaExplorer: { dock: "left", x: 0, y: 0, width: 260, height: 0, visible: false },
      undoHistory: { dock: "floating", x: -1, y: 80, width: 240, height: 300, visible: false },
      clipProperties: { dock: "floating", x: 8, y: 80, width: 240, height: 300, visible: false },
      renderQueue: { dock: "floating", x: -1, y: -1, width: 320, height: 250, visible: false },
    },

    // Phase 15: Platform & Extensibility
    showVideoWindow: false,
    videoFilePath: "",
    videoInfo: null,
    showScriptEditor: false,
    showPitchEditor: false,
    pitchEditorTrackId: null,
    pitchEditorClipId: null,
    pitchEditorFxIndex: 0,
    lowerZoneHeight: 280,
    takeCompTarget: null, takeCompBounceJob: null, takeCompError: "",
    audioWarpTarget: null, audioWarpJob: null, audioWarpError: "", timingGrooves: [], showGrooveExchange: false, grooveExchangeTarget: null, grooveExchangeId: "", grooveExchangeError: "",
    mixerHeight: (() => { const height = getStoredJSON<number>("openstudio_mixerHeight", 340); return Number.isFinite(height) ? Math.max(96, Math.min(1200, height)) : 340; })(),
    tempoDetectionTarget: null,
    scriptConsoleOutput: [],
    userScripts: [],
    projectTabs: [{ id: "default", name: "Untitled Project", isActive: true }],
    projectTabBusy: false,
    projectTabRestoring: false,
    projectTabError: "",
    projectTabsEnabled: false,
    activeTabId: "default",
    customToolbars: [],
    showToolbarEditor: false,
    showCustomActions: false,
    ltcEnabled: false,
    ltcOutputChannel: 0,
    ltcFrameRate: 30,

    // Phase 16: Pro Audio & Compatibility
    trackChannelFormats: {},
    masterChannelFormat: "stereo",
    pluginBridgeEnabled: false,
    pluginBridge32Paths: [],
    liveCaptureEnabled: false,
    liveCaptureFilePath: "",
    liveCaptureDuration: 0,
    showDDPExport: false,

    // Phase 4.2: Step Sequencer
    chordTrack: createChordTrack(), articulationMaps: [], compositionEditor: null, compositionError: "", showChordTrack: true,
    stepSequencer: createStepSequencer(), drumPatterns: [], drumPatternTarget: null, drumTrackBusy: null, drumPatternError: "",
    showStepSequencer: false,

    // Phase 4.1: Clip Launcher
    clipLauncher: createDefaultClipLauncherState(), launcherRuntime: emptyLauncherRuntime(),
    showClipLauncher: false,
    showMissingMedia: false,
    missingMediaFiles: [],

    // Sprint 17: Visual Improvements
    recentColors: [],

    // Sprint 18: Interaction/Workflow
    autoScrollDuringPlayback: true,
    showDrumEditor: false,

    // Sprint 19: Plugin + Mixing
    showMediaPool: false,

    // Plugin A/B Comparison
    pluginABStates: {},

    // FX Chain Presets
    fxChainPresets: [],

    // Sprint 20: Metering + Analysis
    showLoudnessMeter: false,
    showPhaseCorrelation: false,
    showProjectTemplates: false,

    // Sprint 21: Timeline Interaction
    showCrosshair: false,

    // Mixer Snapshots
    mixerSnapshots: [],

    // Project Templates
    projectTemplates: getStoredJSON("openstudio_projectTemplates", []),

    // Project Compare
    showProjectCompare: false,
    projectCompareData: null,

    // Collaborative Metadata
    projectAuthor: (() => {
      try {
        return getStoredString("openstudio_projectAuthor", "Unknown Author");
      } catch {
        return "Unknown Author";
      }
    })(),
    projectRevisionNotes: [],

    // Timecode Sync Settings
    showTimecodeSettings: false,

    // Detachable Panels (multi-monitor support)
    detachedPanels: [],

    // ========== Toast ==========
    showToast: (message, type = "info") => {
      set({ toastMessage: message, toastType: type, toastVisible: true });
      setTimeout(() => set({ toastVisible: false }), 3000);
    },
    refreshAiToolsStatus: (force = false): Promise<AiToolsStatus> => aiStatusRefresher.refresh(force),
    applyAiToolsStatusUpdate: (status) => {
      aiStatusRefresher.invalidate();
      const currentStatus = get().aiToolsStatus;
      const nextStatus =
        !status.installInProgress && status.state !== "checking" && status.state !== "error" && status.state !== "cancelled"
          && (status.available || status.state === "ready")
          ? {
              ...currentStatus,
              ...status,
              state: "ready" as const,
              available: Boolean(status.available ?? currentStatus.available),
              installInProgress: false,
              error: undefined,
              errorCode: undefined,
              terminalReason: undefined,
              statusWarning: undefined,
              statusWarningCode: undefined,
              message: getAiToolsReadyMessage({ ...currentStatus, ...status }),
            }
          : {
              ...currentStatus,
              ...status,
            };

      set({
        aiToolsStatus: nextStatus,
        aiToolsStatusLoading: false,
        aiToolsStatusLastUpdatedAt: Date.now(),
      });
    },
    installAiTools: async (options = {}) => {
        const currentStatus = get().aiToolsStatus;
        const isStableAudioImport = isDiffusersImportModel(options.modelId) || options.modelVariant === "int8";
        const runtime = audioRuntimeSetup(currentStatus, options.modelId, options.modelVariant);
        const runtimeOnlyAllowed = runtime?.repair || canUpdateAudioRuntime(currentStatus, options.modelId, options.modelVariant);
        if (runtime?.blocked || (options.runtimeOnly && (!runtimeOnlyAllowed || options.stableAudioModelPath))
          || (runtime?.repair && !options.runtimeOnly && !options.stableAudioModelPath)) {
          return { started: false, error: runtime?.blocked && runtime.message
            ? runtime.message : "Recheck local AI before starting audio generation setup." };
        }
        if (options.runtimeOnly) {
          // An environment repair must never forward credentials, model consent
          // or the next-launch stem/compiler maintenance options.
          options = { runtimeOnly: true, userConfirmedDownload: options.userConfirmedDownload,
            modelId: options.modelId, modelVariant: "original", selectedFeatures: ["audioGeneration"], requestedFeature: "audioGeneration" };
        }
        const isCompilerSetup = options.prepareOptimization === "compile";
        const selectedFeatures = options.selectedFeatures?.length
          ? options.selectedFeatures
          : [options.requestedFeature ?? "stemSeparation"];
        const selectedFeaturesReady = selectedFeatures.every((featureId) => featureId === "audioGeneration" && options.modelId
          ? aiModelReadiness(currentStatus, options.modelId, options.modelVariant ?? "original").installed : isAiFeatureReady(currentStatus, featureId));
        if (currentStatus.installInProgress || (!isStableAudioImport && selectedFeaturesReady && !options.repairRuntime && !isCompilerSetup)) return undefined;
        if (!options.userConfirmedDownload) {
          get().openAiToolsSetup(options.requestedFeature ?? (options.modelId ? "audioGeneration" : "stemSeparation"), options.modelId, options.modelVariant);
          get().showToast("Confirm the selected AI feature download before setup starts.", "info");
          return undefined;
        }

        if (options.repairRuntime || isCompilerSetup) {
          aiStatusRefresher.invalidate();
          try {
            const result = await nativeBridge.installAiTools({ ...options, selectedFeatures });
            if (result.status) get().applyAiToolsStatusUpdate(result.status);
            const message = result.error ?? result.message;
            if (message) get().showToast(message, result.error ? "error" : "info");
            return result;
          } catch (error) {
            get().showToast(error instanceof Error ? error.message : "Could not request AI maintenance.", "error");
            return undefined;
          }
        }

        if (!isStableAudioImport && currentStatus.state === "checking") {
          get().openAiToolsSetup(options.requestedFeature ?? (options.modelId ? "audioGeneration" : "stemSeparation"), options.modelId, options.modelVariant);
          get().showToast("Wait for the current AI runtime check to finish before setup.", "info");
          return undefined;
        }

        if (!isStableAudioImport && currentStatus.statusWarningCode === "reconciling_install_state") {
          get().openAiToolsSetup(options.requestedFeature ?? (options.modelId ? "audioGeneration" : "stemSeparation"), options.modelId, options.modelVariant);
          get().showToast("OpenStudio is still confirming the previous AI tools install result.", "info");
          return undefined;
        }

        if (!isStableAudioImport && currentStatus.state === "pythonMissing") {
          get().openAiToolsSetup(options.requestedFeature ?? (options.modelId ? "audioGeneration" : "stemSeparation"), options.modelId, options.modelVariant);
          return undefined;
        }


      get().showToast(
        isStableAudioImport
          ? "Diffusers audio setup is starting in the background."
          : "Selected AI features are being installed in the background.",
        "info",
      );

      aiStatusRefresher.invalidate();
      const pendingMessage = options.runtimeOnly ? "Repairing audio runtime…" : isStableAudioImport
        ? "Preparing Diffusers audio model setup..."
        : currentStatus.buildRuntimeMode === "downloaded-runtime"
          ? "Checking OpenStudio AI runtime downloads..."
          : "Preparing AI tools installation...";

      set({
        aiToolsStatus: {
          ...currentStatus,
          state:
            isStableAudioImport
              ? "installing"
              : currentStatus.buildRuntimeMode === "downloaded-runtime"
              ? "fetching_runtime_manifest"
              : "checking",
          installInProgress: true,
          available: false,
          selectedFeatures,
          requestedFeatures: selectedFeatures,
          requestedModelId: options.modelId,
          requestedModelVariant: options.modelVariant ?? "original",
          requestedFeature: options.requestedFeature,
          error: undefined,
          statusWarning: undefined,
          statusWarningCode: undefined,
          message: pendingMessage,
          stepLabel: pendingMessage,
          elapsedMs: 0,
          progress: 0,
          bytesDownloaded: 0,
          bytesTotal: 0,
          bytesCached: 0,
          errorCode: undefined,
          terminalReason: undefined,
          activityLines: [pendingMessage],
        },
        aiToolsStatusLastUpdatedAt: Date.now(),
      });

      try {
        const result = await nativeBridge.installAiTools({
          ...options,
          userConfirmedDownload: true,
          selectedFeatures,
          requestedFeature: options.requestedFeature,
        });
        if (result.status) {
          get().applyAiToolsStatusUpdate(result.status);
        } else {
          await get().refreshAiToolsStatus(true);
        }

        if (!result.started && result.error) {
          if (!get().aiToolsStatus.installInProgress) get().applyAiToolsStatusUpdate({ ...get().aiToolsStatus,
            state: "error", installInProgress: false, error: result.error, requestedModelId: options.modelId,
            requestedModelVariant: options.modelVariant ?? "original", requestedFeature: options.requestedFeature,
            requestedFeatures: selectedFeatures, message: "The selected setup did not start." });
          get().showToast(result.error, "error");
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (get().aiToolsStatus.installInProgress) {
          set({
            aiToolsStatus: {
              ...get().aiToolsStatus,
              statusWarning: "Setup start was not confirmed. Recheck status; the installer may still be running in the background.",
              statusWarningCode: "bridge_timeout",
            },
            aiToolsStatusLoading: false,
            aiToolsStatusLastUpdatedAt: Date.now(),
          });
          return undefined;
        }
        set({
          aiToolsStatus: {
            ...get().aiToolsStatus,
            state: "error",
            installInProgress: false,
            message: "AI tools installation failed.",
            error: message,
          },
          aiToolsStatusLoading: false,
          aiToolsStatusLastUpdatedAt: Date.now(),
        });
        get().showToast(message, "error");
        return undefined;
      }
    },
    resetAiTools: async () => {
      aiStatusRefresher.invalidate();
      const currentStatus = get().aiToolsStatus;
      if (currentStatus.installInProgress) {
        await nativeBridge.cancelAiToolsInstall();
      }

      try {
        const result = await nativeBridge.resetAiTools();
        if (result.status) {
          get().applyAiToolsStatusUpdate(result.status);
        } else {
          await get().refreshAiToolsStatus(true);
        }

        if (result.success) {
          get().showToast(result.message || "AI tools data was removed.", "success");
        } else if (result.error) {
          get().showToast(result.error, "error");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        get().showToast(message, "error");
      }
    },
    cancelAiToolsInstall: async () => {
      aiStatusRefresher.invalidate();
      try { await nativeBridge.cancelAiToolsInstall(); await get().refreshAiToolsStatus(true); }
      catch (error) {
        set(state => ({ aiToolsStatus: { ...state.aiToolsStatus, statusWarningCode: "cancel_unconfirmed",
          statusWarning: "Cancellation was not confirmed. Recheck status before retrying setup." } }));
        get().showToast(error instanceof Error ? error.message : String(error), "error");
      }
    },


    // ========== Project Management → store/actions/project.ts ==========

    // ========== Auto-Backup ==========
    setAutoBackupEnabled: (enabled) => set({ autoBackupEnabled: enabled }),
    setAutoBackupInterval: (ms) => set({ autoBackupInterval: Math.max(30000, ms) }),

    // ========== Auto-Save ==========
    toggleAutoSave: () => set((s) => ({ autoSaveEnabled: !s.autoSaveEnabled })),
    setAutoSaveInterval: (minutes) =>
      set({ autoSaveIntervalMinutes: Math.max(1, Math.min(60, minutes)) }),
    setAutoSaveMaxVersions: (max) =>
      set({ autoSaveMaxVersions: Math.max(1, Math.min(20, max)) }),

    // ========== Custom Keyboard Shortcuts ==========
    setCustomShortcut: (actionId, shortcut) => {
      let persistenceFailed = false;
      set((s) => {
        const updated = setCustomShortcutTargetBindings(
          s.customShortcuts,
          actionId,
          "common",
          shortcut ? [shortcut] : [],
        );
        const committed = commitActiveCustomShortcutBindings(s, updated);
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcut could not be saved to local storage.", "error");
    },
    setCustomShortcutBindings: (actionId, shortcuts, target = "common") => {
      let persistenceFailed = false;
      set((s) => {
        const updated = setCustomShortcutTargetBindings(
          s.customShortcuts,
          actionId,
          target,
          shortcuts,
        );
        const committed = commitActiveCustomShortcutBindings(s, updated);
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcut could not be saved to local storage.", "error");
    },
    addCustomShortcutBinding: (actionId, shortcut, target = "common") => {
      let persistenceFailed = false;
      set((s) => {
        const current = getCustomShortcutTargetBindings(s.customShortcuts[actionId], target) ?? [];
        const updated = setCustomShortcutTargetBindings(
          s.customShortcuts,
          actionId,
          target,
          [...current, shortcut],
        );
        const committed = commitActiveCustomShortcutBindings(s, updated);
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcut could not be saved to local storage.", "error");
    },
    removeCustomShortcutBinding: (actionId, shortcut, target = "common") => {
      let persistenceFailed = false;
      set((s) => {
        const current = getCustomShortcutTargetBindings(s.customShortcuts[actionId], target);
        if (current === undefined) return {};
        const updated = setCustomShortcutTargetBindings(
          s.customShortcuts,
          actionId,
          target,
          current.filter((binding) => binding !== shortcut),
        );
        const committed = commitActiveCustomShortcutBindings(s, updated);
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcut could not be saved to local storage.", "error");
    },
    removeCustomShortcut: (actionId, target) => {
      let persistenceFailed = false;
      set((s) => {
        const updated = removeCustomShortcutTarget(s.customShortcuts, actionId, target);
        if (updated === s.customShortcuts) return {};
        const committed = commitActiveCustomShortcutBindings(s, updated);
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcut could not be saved to local storage.", "error");
    },
    resetCustomShortcuts: () => {
      let persistenceFailed = false;
      set((s) => {
        const committed = commitActiveCustomShortcutBindings(s, {});
        if (!committed) persistenceFailed = true;
        return committed ?? {};
      });
      if (persistenceFailed) get().showToast("The custom shortcuts could not be saved to local storage.", "error");
    },
    createCustomKeyboardProfile: (name, baseProfileId) => {
      let id: string | null = null;
      set((state) => {
        if (state.customKeyboardProfiles.length >= MAX_CUSTOM_KEYBOARD_PROFILES) return {};
        const candidateId = createCustomKeyboardProfileId();
        const timestamp = Date.now();
        const resolvedBase = isKeyboardShortcutProfileId(baseProfileId)
          ? baseProfileId
          : state.keyboardShortcutProfileId;
        const profile: CustomKeyboardShortcutProfile = {
          id: candidateId,
          name: uniqueCustomKeyboardProfileName(state.customKeyboardProfiles, name),
          baseProfileId: resolvedBase,
          bindings: {},
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        const profiles = [...state.customKeyboardProfiles, profile];
        if (!persistInputAndCustomKeyboardProfiles({
          keyboardProfileId: resolvedBase,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        }, profiles, candidateId)) return {};
        id = candidateId;
        return {
          customKeyboardProfiles: profiles,
          activeCustomKeyboardProfileId: id,
          customShortcuts: {},
          keyboardShortcutProfileId: resolvedBase,
        };
      });
      return id;
    },
    duplicateKeyboardProfile: (name) => {
      let id: string | null = null;
      set((state) => {
        if (state.customKeyboardProfiles.length >= MAX_CUSTOM_KEYBOARD_PROFILES) return {};
        const candidateId = createCustomKeyboardProfileId();
        const source = state.customKeyboardProfiles.find(
          (profile) => profile.id === state.activeCustomKeyboardProfileId,
        );
        const timestamp = Date.now();
        const sourceName = source?.name
          ?? `${state.keyboardShortcutProfileId.replace(/_/g, " ")} shortcuts`;
        const profile: CustomKeyboardShortcutProfile = {
          id: candidateId,
          name: uniqueCustomKeyboardProfileName(
            state.customKeyboardProfiles,
            name ?? `${sourceName} Copy`,
          ),
          baseProfileId: source?.baseProfileId ?? state.keyboardShortcutProfileId,
          bindings: source
            ? JSON.parse(JSON.stringify(source.bindings)) as CustomShortcutMap
            : {},
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        const profiles = [...state.customKeyboardProfiles, profile];
        if (!persistInputAndCustomKeyboardProfiles({
          keyboardProfileId: profile.baseProfileId,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        }, profiles, candidateId)) return {};
        id = candidateId;
        return {
          customKeyboardProfiles: profiles,
          activeCustomKeyboardProfileId: id,
          customShortcuts: profile.bindings,
          keyboardShortcutProfileId: profile.baseProfileId,
        };
      });
      return id;
    },
    renameCustomKeyboardProfile: (profileId, name) => {
      let renamed = false;
      set((state) => {
        const index = state.customKeyboardProfiles.findIndex((profile) => profile.id === profileId);
        if (index < 0 || !name.trim()) return {};
        const profiles = [...state.customKeyboardProfiles];
        profiles[index] = {
          ...profiles[index],
          name: uniqueCustomKeyboardProfileName(profiles, name, profileId),
          updatedAt: Date.now(),
        };
        if (!persistCustomKeyboardProfiles(profiles, state.activeCustomKeyboardProfileId)) return {};
        renamed = true;
        return { customKeyboardProfiles: profiles };
      });
      return renamed;
    },
    deleteCustomKeyboardProfile: (profileId) => {
      let deleted = false;
      set((state) => {
        const removed = state.customKeyboardProfiles.find((profile) => profile.id === profileId);
        if (!removed) return {};
        const profiles = state.customKeyboardProfiles.filter((profile) => profile.id !== profileId);
        const wasActive = state.activeCustomKeyboardProfileId === profileId;
        const activeProfileId = wasActive ? null : state.activeCustomKeyboardProfileId;
        const persisted = wasActive
          ? persistInputAndCustomKeyboardProfiles({
            keyboardProfileId: removed.baseProfileId,
            mouseProfileId: state.mouseBehaviorProfileId,
            onboardingSeen: state.inputProfileOnboardingSeen,
          }, profiles, activeProfileId)
          : persistCustomKeyboardProfiles(profiles, activeProfileId);
        if (!persisted) return {};
        deleted = true;
        return {
          customKeyboardProfiles: profiles,
          activeCustomKeyboardProfileId: activeProfileId,
          customShortcuts: wasActive ? {} : state.customShortcuts,
          keyboardShortcutProfileId: wasActive ? removed.baseProfileId : state.keyboardShortcutProfileId,
        };
      });
      return deleted;
    },
    activateCustomKeyboardProfile: (profileId) => {
      let activated = false;
      set((state) => {
        if (profileId === null) {
          const activeProfile = state.customKeyboardProfiles.find(
            (candidate) => candidate.id === state.activeCustomKeyboardProfileId,
          );
          const baseProfileId = activeProfile?.baseProfileId ?? state.keyboardShortcutProfileId;
          if (!persistInputAndCustomKeyboardProfiles({
            keyboardProfileId: baseProfileId,
            mouseProfileId: state.mouseBehaviorProfileId,
            onboardingSeen: state.inputProfileOnboardingSeen,
          }, state.customKeyboardProfiles, null)) return {};
          activated = true;
          return {
            activeCustomKeyboardProfileId: null,
            customShortcuts: {},
            keyboardShortcutProfileId: baseProfileId,
          };
        }
        const profile = state.customKeyboardProfiles.find((candidate) => candidate.id === profileId);
        if (!profile) return {};
        if (!persistInputAndCustomKeyboardProfiles({
          keyboardProfileId: profile.baseProfileId,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        }, state.customKeyboardProfiles, profile.id)) return {};
        activated = true;
        return {
          activeCustomKeyboardProfileId: profile.id,
          customShortcuts: profile.bindings,
          keyboardShortcutProfileId: profile.baseProfileId,
        };
      });
      return activated;
    },
    exportActiveCustomKeyboardProfile: () => {
      const state = get();
      const profile = state.customKeyboardProfiles.find(
        (candidate) => candidate.id === state.activeCustomKeyboardProfileId,
      );
      return profile ? exportCustomKeyboardProfile(profile) : null;
    },
    importCustomKeyboardProfile: (serialized, knownActionIds) => {
      const result = parseImportedCustomKeyboardProfile(
        serialized,
        knownActionIds ? new Set(knownActionIds) : undefined,
      );
      if (!result.success) return result;
      if (get().customKeyboardProfiles.length >= MAX_CUSTOM_KEYBOARD_PROFILES) {
        return {
          success: false,
          error: `OpenStudio supports up to ${MAX_CUSTOM_KEYBOARD_PROFILES} custom keyboard profiles. Delete one before importing another.`,
        };
      }
      let importedProfile = result.profile;
      let persistenceFailed = false;
      set((state) => {
        importedProfile = {
          ...importedProfile,
          name: uniqueCustomKeyboardProfileName(
            state.customKeyboardProfiles,
            importedProfile.name,
          ),
        };
        const profiles = [...state.customKeyboardProfiles, importedProfile];
        if (!persistInputAndCustomKeyboardProfiles({
          keyboardProfileId: importedProfile.baseProfileId,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        }, profiles, importedProfile.id)) {
          persistenceFailed = true;
          return {};
        }
        return {
          customKeyboardProfiles: profiles,
          activeCustomKeyboardProfileId: importedProfile.id,
          customShortcuts: importedProfile.bindings,
          keyboardShortcutProfileId: importedProfile.baseProfileId,
        };
      });
      if (persistenceFailed) {
        return {
          success: false,
          error: "The imported profile could not be saved to local storage.",
        };
      }
      return { success: true, profile: importedProfile };
    },
    setKeyboardShortcutProfile: (profileId) => {
      if (!isKeyboardShortcutProfileId(profileId)) return;
      let persistenceFailed = false;
      set((state) => {
        if (state.keyboardShortcutProfileId === profileId
          && state.activeCustomKeyboardProfileId === null) return {};
        if (!persistInputAndCustomKeyboardProfiles({
          keyboardProfileId: profileId,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        }, state.customKeyboardProfiles, null)) {
          persistenceFailed = true;
          return {};
        }
        return {
          keyboardShortcutProfileId: profileId,
          activeCustomKeyboardProfileId: null,
          customShortcuts: {},
        };
      });
      if (persistenceFailed) {
        get().showToast("The keyboard profile could not be saved to local storage.", "error");
      }
    },
    setMouseBehaviorProfile: (profileId) => {
      if (!isKeyboardShortcutProfileId(profileId)) return;
      let persistenceFailed = false;
      set((state) => {
        if (state.mouseBehaviorProfileId === profileId) return {};
        if (!persistInputProfileSettings({
          keyboardProfileId: state.keyboardShortcutProfileId,
          mouseProfileId: profileId,
          onboardingSeen: state.inputProfileOnboardingSeen,
        })) {
          persistenceFailed = true;
          return {};
        }
        return { mouseBehaviorProfileId: profileId };
      });
      if (persistenceFailed) {
        get().showToast("The mouse profile could not be saved to local storage.", "error");
      }
    },
    markInputProfileOnboardingSeen: () => {
      let persistenceFailed = false;
      set((state) => {
        if (state.inputProfileOnboardingSeen) return {};
        if (!persistInputProfileSettings({
          keyboardProfileId: state.keyboardShortcutProfileId,
          mouseProfileId: state.mouseBehaviorProfileId,
          onboardingSeen: true,
        })) {
          persistenceFailed = true;
          return {};
        }
        return { inputProfileOnboardingSeen: true };
      });
      if (persistenceFailed) {
        get().showToast("Input profile setup could not be saved to local storage.", "error");
      }
    },

    // ========== Track Templates ==========
    saveTrackTemplate: (trackId, name) => {
      const track = get().tracks.find((t) => t.id === trackId);
      if (!track) return;

      const template = {
        id: crypto.randomUUID(),
        name,
        trackConfig: {
          type: track.type,
          inputType: track.inputType,
          color: track.color,
          volumeDB: track.volumeDB,
          pan: track.pan,
          inputStartChannel: track.inputStartChannel,
          inputChannelCount: track.inputChannelCount,
        },
      };

      set((s) => {
        const templates = [...s.trackTemplates, template];
        localStorage.setItem("openstudio_trackTemplates", JSON.stringify(templates));
        return { trackTemplates: templates };
      });
    },

    loadTrackTemplate: (templateId) => {
      const template = get().trackTemplates.find((t) => t.id === templateId);
      if (!template) return;

      get().addTrack({
        id: crypto.randomUUID(),
        name: template.name,
        ...template.trackConfig,
      });
    },

    deleteTrackTemplate: (templateId) => {
      set((s) => {
        const templates = s.trackTemplates.filter((t) => t.id !== templateId);
        localStorage.setItem("openstudio_trackTemplates", JSON.stringify(templates));
        return { trackTemplates: templates };
      });
    },

    clearRecentProjects: () => {
      set({ recentProjects: [] });
      localStorage.removeItem("recentProjects");
      nativeBridge.setRecentProjects([]).catch(logBridgeError("recent projects"));
    },

    // ========== Project Settings ==========
    setProjectName: (name) => {
      set({ projectName: name, isModified: true });
    },

    setProjectNotes: (notes) => {
      set({ projectNotes: notes, isModified: true });
    },

    setProjectSampleRate: (sampleRate) => {
      set({ projectSampleRate: sampleRate, isModified: true });
    },
    setProjectAudioImportPolicy: (policy) => {
      const old = get().projectAudioImportPolicy;
      if (policy === old || !["preserve", "project-rate-copy"].includes(policy)) return;
      const apply = (value: "preserve" | "project-rate-copy") => set({ projectAudioImportPolicy: value, isModified: true });
      commandManager.execute({ type: "SET_AUDIO_IMPORT_POLICY", description: "Set audio import conversion policy", timestamp: Date.now(),
        execute: () => apply(policy), undo: () => apply(old) });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    setProjectBitDepth: (bitDepth) => {
      set({ projectBitDepth: bitDepth, isModified: true });
    },
    setProcessingPrecision: async (mode) => {
      await nativeBridge.setProcessingPrecision(mode);
      set({ processingPrecision: mode, isModified: true });
    },

    // ========== Track Folder Management ==========
    createFolderTrack: (name) => {
      if (get().globalLocked) return;
      const id = crypto.randomUUID();
      const newTrack = createDefaultTrack(id, name);
      const folderTrack: Track = { ...newTrack, isFolder: true, folderCollapsed: false, icon: "folder" };

      const command: Command = {
        type: "ADD_FOLDER_TRACK",
        description: `Add folder track "${name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((state) => ({ tracks: [...state.tracks, folderTrack] }));
        },
        undo: () => {
          set((state) => ({
            tracks: state.tracks
              .filter((t) => t.id !== id)
              .map((t) => (t.parentFolderId === id ? { ...t, parentFolderId: undefined } : t)),
          }));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    moveTracksToFolder: (trackIds, folderId) => {
      const state = get();
      if (state.globalLocked) return;
      const folder = state.tracks.find((t) => t.id === folderId && t.isFolder);
      if (!folder) return;
      const problem = graphProblem(state.tracks.map(track => trackIds.includes(track.id)
        ? { ...track, parentFolderId: folderId } : track));
      if (problem) { state.showToast(problem, "error"); return; }
      // Capture old parentFolderIds for undo
      const oldParents = new Map<string, string | undefined>();
      for (const tid of trackIds) {
        const t = state.tracks.find((tr) => tr.id === tid);
        if (t) oldParents.set(tid, t.parentFolderId);
      }

      const command: Command = {
        type: "MOVE_TRACKS_TO_FOLDER",
        description: `Move ${trackIds.length} track(s) to folder "${folder.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks.map((t) =>
              trackIds.includes(t.id) ? { ...t, parentFolderId: folderId } : t,
            ),
          }));
        },
        undo: () => {
          set((s) => ({
            tracks: s.tracks.map((t) => {
              const old = oldParents.get(t.id);
              return old !== undefined || oldParents.has(t.id)
                ? { ...t, parentFolderId: old }
                : t;
            }),
          }));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    toggleFolderCollapsed: (folderId) => {
      const state = get();
      const folder = state.tracks.find((t) => t.id === folderId && t.isFolder);
      if (!folder) return;
      const oldCollapsed = Boolean(folder.folderCollapsed);
      const newCollapsed = !oldCollapsed;
      const applyCollapsed = (folderCollapsed: boolean) => set((current) => ({
        tracks: current.tracks.map((track) => track.id === folderId
          ? { ...track, folderCollapsed }
          : track),
        isModified: true,
      }));

      commandManager.execute({
        type: "TOGGLE_FOLDER_COLLAPSED",
        description: newCollapsed ? `Collapse folder "${folder.name}"` : `Expand folder "${folder.name}"`,
        timestamp: Date.now(),
        execute: () => applyCollapsed(newCollapsed),
        undo: () => applyCollapsed(oldCollapsed),
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    removeTrackFromFolder: (trackId) => {
      const state = get();
      if (state.globalLocked) return;
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track || !track.parentFolderId) return;
      const oldFolderId = track.parentFolderId;

      const command: Command = {
        type: "REMOVE_TRACK_FROM_FOLDER",
        description: `Remove track "${track.name}" from folder`,
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks.map((t) =>
              t.id === trackId ? { ...t, parentFolderId: undefined } : t,
            ),
          }));
        },
        undo: () => {
          set((s) => ({
            tracks: s.tracks.map((t) =>
              t.id === trackId ? { ...t, parentFolderId: oldFolderId } : t,
            ),
          }));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    removeTracksFromFolders: (trackIds) => {
      const state = get();
      if (state.globalLocked) return;
      const oldParents = new Map<string, string>();
      for (const trackId of new Set(trackIds)) {
        const parentFolderId = state.tracks.find((track) => track.id === trackId)?.parentFolderId;
        if (parentFolderId) oldParents.set(trackId, parentFolderId);
      }
      if (oldParents.size === 0) return;
      const applyParents = (restore: boolean) => set((current) => ({
        tracks: current.tracks.map((track) => oldParents.has(track.id)
          ? { ...track, parentFolderId: restore ? oldParents.get(track.id) : undefined }
          : track),
        isModified: true,
      }));
      commandManager.execute({
        type: "REMOVE_TRACKS_FROM_FOLDERS",
        description: oldParents.size === 1 ? "Remove track from folder" : `Remove ${oldParents.size} tracks from folders`,
        timestamp: Date.now(),
        execute: () => applyParents(false),
        undo: () => applyParents(true),
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    getVisibleTracks: () => {
      const { tracks } = get();
      // Collect all collapsed folder IDs
      const collapsedFolderIds = new Set<string>();
      for (const t of tracks) {
        if (t.isFolder && t.folderCollapsed) collapsedFolderIds.add(t.id);
      }
      if (collapsedFolderIds.size === 0) return tracks;

      // Build set of all ancestor folder IDs for each track; if any ancestor is collapsed, hide
      const byId = new Map(tracks.map(track => [track.id, track]));
      return tracks.filter((t) => {
        let current = t;
        const visited = new Set<string>();
        while (current.parentFolderId) {
          if (visited.has(current.id)) break; // Defensive even for in-memory/undo state.
          visited.add(current.id);
          if (collapsedFolderIds.has(current.parentFolderId)) return false;
          const parent = byId.get(current.parentFolderId);
          if (!parent) break;
          current = parent;
        }
        return true;
      });
    },

    // ========== VCA Faders ==========
    createVCAFader: (name, memberTrackIds) => {
      const vcaGroupId = crypto.randomUUID();
      const vcaTrackId = crypto.randomUUID();
      const vcaTrack = createDefaultTrack(vcaTrackId, name, undefined, "bus", get().tracks);
      const faderTrack: Track = { ...vcaTrack, isVCALeader: true, vcaGroupId, type: "bus" as TrackType, icon: "bus" };

      const command: Command = {
        type: "CREATE_VCA_FADER",
        description: `Create VCA fader "${name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((state) => ({
            tracks: [
              ...state.tracks.map((t) =>
                memberTrackIds.includes(t.id) ? { ...t, vcaGroupId } : t,
              ),
              faderTrack,
            ],
          }));
        },
        undo: () => {
          set((state) => ({
            tracks: state.tracks
              .filter((t) => t.id !== vcaTrackId)
              .map((t) => (t.vcaGroupId === vcaGroupId ? { ...t, vcaGroupId: undefined } : t)),
          }));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    removeVCAGroup: (vcaGroupId) => {
      const state = get();
      const vcaLeader = state.tracks.find((t) => t.isVCALeader && t.vcaGroupId === vcaGroupId);
      const memberIds = state.tracks.filter((t) => t.vcaGroupId === vcaGroupId).map((t) => t.id);
      if (!vcaLeader) return;

      const command: Command = {
        type: "REMOVE_VCA_GROUP",
        description: `Remove VCA group "${vcaLeader.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks
              .filter((t) => !(t.isVCALeader && t.vcaGroupId === vcaGroupId))
              .map((t) => (t.vcaGroupId === vcaGroupId ? { ...t, vcaGroupId: undefined } : t)),
          }));
        },
        undo: () => {
          set((s) => ({
            tracks: [
              ...s.tracks.map((t) =>
                memberIds.includes(t.id) ? { ...t, vcaGroupId } : t,
              ),
              vcaLeader,
            ],
          }));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },


    // ========== Track Management + Audio Controls + Continuous Edit → store/actions/tracks.ts ==========

    // ========== FX Undo/Redo → store/actions/automation.ts ==========

    // ========== Razor Edits ==========
    addRazorEdit: (trackId, start, end) => {
      set((s) => ({
        razorEdits: [...s.razorEdits, { trackId, start: Math.min(start, end), end: Math.max(start, end) }],
      }));
    },

    clearRazorEdits: () => {
      set({ razorEdits: [] });
    },

    _legacyDeleteRazorEditContent: () => {
      const state = get();
      if (state.razorEdits.length === 0) return;

      // Snapshot for undo
      const oldTracks = state.tracks.map(t => ({ ...t, clips: [...t.clips] }));
      const oldRazorEdits = [...state.razorEdits];

      set((s) => ({
        tracks: s.tracks.map((track) => {
          const editsForTrack = s.razorEdits.filter((r) => r.trackId === track.id);
          if (editsForTrack.length === 0) return track;

          let clips = [...track.clips];
          for (const razor of editsForTrack) {
            const newClips: AudioClip[] = [];
            for (const clip of clips) {
              const clipEnd = clip.startTime + clip.duration;

              if (clipEnd <= razor.start || clip.startTime >= razor.end) {
                newClips.push(clip);
                continue;
              }

              if (clip.startTime < razor.start) {
                newClips.push({
                  ...clip,
                  id: crypto.randomUUID(),
                  duration: razor.start - clip.startTime,
                  fadeOut: 0,
                });
              }

              if (clipEnd > razor.end) {
                const trimmedOffset = razor.end - clip.startTime;
                newClips.push({
                  ...clip,
                  id: crypto.randomUUID(),
                  startTime: razor.end,
                  duration: clipEnd - razor.end,
                  offset: clip.offset + trimmedOffset,
                  fadeIn: 0,
                });
              }
            }
            clips = newClips;
          }

          return { ...track, clips };
        }),
        razorEdits: [],
        isModified: true,
      }));

      const newTracks = get().tracks.map(t => ({ ...t, clips: [...t.clips] }));

      commandManager.push({
        type: "DELETE_RAZOR_EDIT",
        description: "Delete razor edit content",
        timestamp: Date.now(),
        execute: () => {
          set({ tracks: newTracks, razorEdits: [], isModified: true });
          if (get().transport.isPlaying) get().syncClipsWithBackend();
        },
        undo: () => {
          set({ tracks: oldTracks, razorEdits: oldRazorEdits, isModified: true });
          if (get().transport.isPlaying) get().syncClipsWithBackend();
        },
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
      // Sync backend immediately if playing
      if (get().transport.isPlaying) get().syncClipsWithBackend();
    },


    // ========== Track Automation → store/actions/automation.ts ==========

    // ========== Strip Silence (Phase 3.12) ==========
    stripSilence: (clipId, thresholdDb, minSilenceMs, minSoundMs, preAttackMs, postReleaseMs) => {
      const state = get();
      let sourceTrack: Track | undefined;
      let sourceClip: AudioClip | undefined;
      for (const t of state.tracks) {
        const c = t.clips.find((cl) => cl.id === clipId);
        if (c) { sourceTrack = t; sourceClip = c; break; }
      }
      if (!sourceTrack || !sourceClip) return;

      const trackId = sourceTrack.id;
      const clip = sourceClip;

      nativeBridge.detectSilentRegions(clip.filePath, thresholdDb, minSilenceMs, minSoundMs, preAttackMs, postReleaseMs)
        .then((regions) => {
          if (!regions || regions.length === 0) return;

          const oldClips = get().tracks.find((t) => t.id === trackId)?.clips ?? [];

          // Create new clips from detected regions
          const newClips: AudioClip[] = [];
          for (let i = 0; i < regions.length; i++) {
            const r = regions[i];
            // Region times are relative to the file; clip may have offset
            const regionStartInFile = r.startTime;
            const regionEndInFile = r.endTime;

            // Only include regions that overlap with the clip's content window
            const clipContentStart = clip.offset;
            const clipContentEnd = clip.offset + clip.duration;
            const overlapStart = Math.max(regionStartInFile, clipContentStart);
            const overlapEnd = Math.min(regionEndInFile, clipContentEnd);
            if (overlapEnd <= overlapStart) continue;

            const overlapDuration = overlapEnd - overlapStart;
            const timelineOffset = overlapStart - clipContentStart;

            newClips.push({
              ...clip,
              id: clip.id + "_ss_" + i,
              name: clip.name + " (" + (i + 1) + ")",
              startTime: clip.startTime + timelineOffset,
              duration: overlapDuration,
              offset: overlapStart,
              fadeIn: i === 0 ? clip.fadeIn : 0,
              fadeOut: i === regions.length - 1 ? clip.fadeOut : 0,
            });
          }

          if (newClips.length === 0) return;

          // Replace the original clip with the new clips
          const updatedClips = oldClips.filter((c) => c.id !== clipId).concat(newClips);

          const command: Command = {
            type: "strip-silence",
            description: `Strip silence from "${clip.name}"`,
            timestamp: Date.now(),
            execute: () => {
              set((s) => ({
                tracks: s.tracks.map((t) =>
                  t.id === trackId ? { ...t, clips: updatedClips } : t
                ),
                isModified: true,
              }));
            },
            undo: () => {
              set((s) => ({
                tracks: s.tracks.map((t) =>
                  t.id === trackId ? { ...t, clips: oldClips } : t
                ),
                isModified: true,
              }));
            },
          };
          commandManager.execute(command);
          set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
        })
        .catch((err) => console.error("stripSilence failed:", err));
    },

    // ========== Track Freeze (Phase 3.13) ==========
    _legacyFreezeTrack: (trackId: string) => {
      const state = get();
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track || track.frozen) return;

      // Save current clips before freeze
      const originalClips = [...track.clips];

      nativeBridge.freezeTrack(trackId)
        .then((result) => {
          if (!result.success || !result.filePath) {
            console.error("freezeTrack failed:", result.error);
            return;
          }

          const freezeClip: AudioClip = {
            id: trackId + "_freeze",
            filePath: result.filePath,
            name: track.name + " (frozen)",
            startTime: result.startTime ?? 0,
            duration: result.duration ?? 0,
            offset: 0,
            color: "#60a5fa", // blue tint for frozen
            volumeDB: 0,
            fadeIn: 0,
            fadeOut: 0,
            sampleRate: result.sampleRate,
          };
          let hasExecutedOnce = false;

          const command: Command = {
            type: "freeze-track",
            description: `Freeze track "${track.name}"`,
            timestamp: Date.now(),
            execute: () => {
              set((s) => ({
                tracks: s.tracks.map((t) =>
                  t.id === trackId
                    ? { ...t, frozen: true, freezeFilePath: result.filePath, frozenOriginalClips: originalClips, clips: [freezeClip] }
                    : t
                ),
                isModified: true,
              }));
              if (hasExecutedOnce) {
                nativeBridge.freezeTrack(trackId)
                  .then((redoResult) => {
                    if (!redoResult.success || !redoResult.filePath) return;
                    set((s) => ({
                      tracks: s.tracks.map((candidate) => candidate.id === trackId && candidate.frozen
                        ? {
                            ...candidate,
                            freezeFilePath: redoResult.filePath,
                            clips: candidate.clips.map((clip) => clip.id === freezeClip.id
                              ? {
                                  ...clip,
                                  filePath: redoResult.filePath!,
                                  startTime: redoResult.startTime ?? clip.startTime,
                                  duration: redoResult.duration ?? clip.duration,
                                  sampleRate: redoResult.sampleRate ?? clip.sampleRate,
                                }
                              : clip),
                          }
                        : candidate),
                    }));
                  })
                  .catch(logBridgeError("redo freeze track"));
              }
              hasExecutedOnce = true;
            },
            undo: () => {
              set((s) => ({
                tracks: s.tracks.map((t) =>
                  t.id === trackId
                    ? { ...t, frozen: false, freezeFilePath: undefined, frozenOriginalClips: undefined, clips: originalClips }
                    : t
                ),
                isModified: true,
              }));
              nativeBridge.unfreezeTrack(trackId).catch(logBridgeError("sync"));
            },
          };
          commandManager.execute(command);
          set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
        })
        .catch((err) => console.error("freezeTrack failed:", err));
    },

    _legacyUnfreezeTrack: (trackId: string) => {
      const state = get();
      const track = state.tracks.find((t) => t.id === trackId);
      if (!track || !track.frozen) return;

      const restoredClips = track.frozenOriginalClips ?? [];
      const frozenClips = [...track.clips];
      const frozenFilePath = track.freezeFilePath;

      const command: Command = {
        type: "unfreeze-track",
        description: `Unfreeze track "${track.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks.map((t) =>
              t.id === trackId
                ? { ...t, frozen: false, freezeFilePath: undefined, frozenOriginalClips: undefined, clips: restoredClips }
                : t
            ),
            isModified: true,
          }));
          nativeBridge.unfreezeTrack(trackId).catch(logBridgeError("sync"));
        },
        undo: () => {
          set((s) => ({
            tracks: s.tracks.map((t) =>
              t.id === trackId
                ? { ...t, frozen: true, freezeFilePath: frozenFilePath, frozenOriginalClips: restoredClips, clips: frozenClips }
                : t
            ),
            isModified: true,
          }));
          nativeBridge.freezeTrack(trackId)
            .then((redoResult) => {
              if (!redoResult.success || !redoResult.filePath) return;
              set((s) => ({
                tracks: s.tracks.map((candidate) => candidate.id === trackId && candidate.frozen
                  ? {
                      ...candidate,
                      freezeFilePath: redoResult.filePath,
                      clips: candidate.clips.map((clip) => clip.id === frozenClips[0]?.id
                        ? {
                            ...clip,
                            filePath: redoResult.filePath!,
                            startTime: redoResult.startTime ?? clip.startTime,
                            duration: redoResult.duration ?? clip.duration,
                            sampleRate: redoResult.sampleRate ?? clip.sampleRate,
                          }
                        : clip),
                    }
                  : candidate),
              }));
            })
            .catch(logBridgeError("undo unfreeze track"));
        },
      };
      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    // Comping / Takes → store/actions/takeComp.ts


    // ========== Markers + Tempo Map → store/actions/markers.ts ==========

    // ========== UI State (extracted to store/actions/uiState.ts) ==========
    // setTimecodeMode, setSmpteFrameRate, setUIFontScale → store/actions/uiState.ts

    // ========== Detachable Panels ==========
    detachPanel: (panelId) =>
      set((state) => ({
        detachedPanels: state.detachedPanels.includes(panelId)
          ? state.detachedPanels
          : [...state.detachedPanels, panelId],
      })),
    attachPanel: (panelId) =>
      set((state) => ({
        detachedPanels: state.detachedPanels.filter((id) => id !== panelId),
      })),

    // ========== Record & Edit Modes ==========
    setRecordMode: (mode) => set({ recordMode: mode }),
    setRippleMode: (mode) => set({ rippleMode: mode }),
    setPlayheadStopBehavior: (mode) => set({ playheadStopBehavior: mode }),

    // ========== Auto-Crossfade ==========
    toggleAutoCrossfade: () => set((s) => ({ autoCrossfade: !s.autoCrossfade })),

    applyAutoCrossfades: (trackId) => {
      const state = get();
      if (!state.autoCrossfade) return;

      set((s) => ({
        tracks: s.tracks.map((track) => {
          if (track.id !== trackId) return track;
          const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime);
          const updated = sorted.map((clip, i) => {
            if (i === 0) return clip;
            const prev = sorted[i - 1];
            const prevEnd = prev.startTime + prev.duration;
            const overlap = prevEnd - clip.startTime;
            if (overlap > 0) {
              // Crossfade length matches the actual overlap
              return { ...clip, fadeIn: overlap };
            }
            return { ...clip, fadeIn: 0 };
          });
          // Also set fadeOut on clips that have a following overlap
          const final = updated.map((clip, i) => {
            if (i >= sorted.length - 1) return clip;
            const next = sorted[i + 1];
            const clipEnd = clip.startTime + clip.duration;
            const overlap = clipEnd - next.startTime;
            if (overlap > 0) {
              return { ...clip, fadeOut: overlap };
            }
            return { ...clip, fadeOut: 0 };
          });
          return { ...track, clips: final };
        }),
      }));
    },

    // ========== Clip Lock & Color ==========
    toggleClipLock: (clipId) => {
      const state = get();
      const clip = state.tracks.flatMap(t => [...t.clips, ...t.midiClips]).find(c => c.id === clipId);
      if (!clip || state.globalLocked || state.lockSettings.items) return;
      const wasLocked = !!clip.locked;
      const isMidi = Array.isArray((clip as MIDIClip).events);
      const midiTrackId = isMidi ? get().tracks.find((t) => t.midiClips.some((c) => c.id === clipId))?.id : null;

      set((s) => ({
        tracks: s.tracks.map((track) => ({
          ...track,
          clips: track.clips.map((c) =>
            c.id === clipId ? { ...c, locked: !c.locked } : c,
          ),
          midiClips: track.midiClips.map((c) =>
            c.id === clipId ? { ...c, locked: !c.locked } : c,
          ),
        })),
        isModified: true,
      }));
      if (midiTrackId) void get().syncMIDITrackToBackend(midiTrackId, { debounce: false });

      commandManager.push({
        type: "TOGGLE_CLIP_LOCK",
        description: wasLocked ? "Unlock clip" : "Lock clip",
        timestamp: Date.now(),
        execute: () => set((s) => ({
          tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => c.id === clipId ? { ...c, locked: !wasLocked } : c), midiClips: t.midiClips.map((c) => c.id === clipId ? { ...c, locked: !wasLocked } : c) })),
          isModified: true,
        })),
        undo: () => set((s) => ({
          tracks: s.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => c.id === clipId ? { ...c, locked: wasLocked } : c), midiClips: t.midiClips.map((c) => c.id === clipId ? { ...c, locked: wasLocked } : c) })),
          isModified: true,
        })),
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    setClipColor: (clipId, color) => {
      const state = get();
      const clip = state.tracks.flatMap(t => [...t.clips, ...t.midiClips]).find(c => c.id === clipId);
      if (!clip || isClipEditLocked(state, clip) || clip.color === color) return;
      const oldColor = clip.color;
      const isMidi = Array.isArray((clip as MIDIClip).events);
      const midiTrackId = isMidi ? get().tracks.find((t) => t.midiClips.some((c) => c.id === clipId))?.id : null;

      const applyColor = (nextColor: string) => {
        set((s) => ({
        tracks: s.tracks.map((track) => ({
          ...track,
          clips: track.clips.map((c) =>
            c.id === clipId ? { ...c, color: nextColor } : c,
          ),
          midiClips: track.midiClips.map((c) =>
            c.id === clipId ? { ...c, color: nextColor } : c,
          ),
        })),
        isModified: true,
        }));
        if (midiTrackId) void get().syncMIDITrackToBackend(midiTrackId, { debounce: false });
      };

      applyColor(color);

      commandManager.push({
        type: "SET_CLIP_COLOR",
        description: "Change clip color",
        timestamp: Date.now(),
        execute: () => applyColor(color),
        undo: () => applyColor(oldColor),
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },


    // ========== Piano Roll → store/actions/midi.ts ==========

    setAudioDeviceSetup: (setup) => set({ audioDeviceSetup: setup }),
    refreshAudioDeviceSetup: async () => {
      try {
        const response = await nativeBridge.getAudioDeviceSetup();
        // Backend returns { current: {...}, availableTypes: [...] }
        // We want to store just the 'current' part which matches AudioDeviceSetup interface
        const raw = response.current || response;
        set({ audioDeviceSetup: {
          deviceType: raw.audioDeviceType ?? raw.deviceType ?? "",
          inputDevice: raw.inputDevice ?? "",
          outputDevice: raw.outputDevice ?? "",
          sampleRate: raw.sampleRate ?? 44100,
          bufferSize: raw.bufferSize ?? 512,
          numInputChannels: (raw as Record<string, unknown>).numInputChannels as number ?? 2,
          numOutputChannels: (raw as Record<string, unknown>).numOutputChannels as number ?? 2,
          numActiveInputChannels: (raw as Record<string, unknown>).numActiveInputChannels as number ?? undefined,
          numActiveOutputChannels: (raw as Record<string, unknown>).numActiveOutputChannels as number ?? undefined,
          inputChannelNames: (raw as Record<string, unknown>).inputChannelNames as string[] | undefined,
          outputChannelNames: (raw as Record<string, unknown>).outputChannelNames as string[] | undefined,
          activeInputChannelIndices: (raw as Record<string, unknown>).activeInputChannelIndices as number[] | undefined,
          activeOutputChannelIndices: (raw as Record<string, unknown>).activeOutputChannelIndices as number[] | undefined,
          channelActivationPolicy: (raw as Record<string, unknown>).channelActivationPolicy as string | undefined,
          forcesAllDeviceChannels: (raw as Record<string, unknown>).forcesAllDeviceChannels as boolean | undefined,
        } });
      } catch (error) {
        console.error("Failed to refresh audio device setup:", error);
      }
    },

    // ========== Undo/Redo ==========
    undo: () => {
      if (commandManager.undo()) {
        set({
          canUndo: commandManager.canUndo(),
          canRedo: commandManager.canRedo(),
        });
      }
    },

    redo: () => {
      if (commandManager.redo()) {
        set({
          canUndo: commandManager.canUndo(),
          canRedo: commandManager.canRedo(),
        });
      }
    },

    executeCommand: (command) => {
      commandManager.execute(command);
      set({
        canUndo: commandManager.canUndo(),
        canRedo: commandManager.canRedo(),
      });
    },

    setAITrackModel: (trackId, modelId) => {
      const state = get();
      const track = state.tracks.find((entry) => entry.id === trackId);
      if (!track || track.type !== "ai") return;

      const previousModelId = resolveAiMusicModelId(track.aiMusicModelId);
      const previousWorkflow = track.aiWorkflow ?? "text-to-music";
      const previousParams = { ...(track.aiWorkflowParams ?? {}) };
      const nextModelId = resolveAiMusicModelId(modelId);
      const currentWorkflowId = normalizeWorkflowId(previousWorkflow);
      const nextWorkflow =
        currentWorkflowId
        && getAIWorkflow(currentWorkflowId, nextModelId, "ai-track").id === currentWorkflowId
          ? getAIWorkflow(currentWorkflowId, nextModelId, "ai-track")
          : getDefaultWorkflowForModel(nextModelId, "ai-track");
      const nextParams = mergeWorkflowParams(nextWorkflow.id, { ...getDefaultWorkflowParams(nextWorkflow.id, nextModelId),
        arrangementTarget: previousParams.arrangementTarget, useArrangementContext: previousParams.useArrangementContext }, nextModelId);

      set((store) => ({
        tracks: store.tracks.map((entry) =>
          entry.id === trackId
            ? {
                ...entry,
                aiMusicModelId: nextModelId,
                aiWorkflow: nextWorkflow.id,
                aiWorkflowParams: nextParams,
              }
            : entry,
        ),
      }));

      commandManager.push({
        type: "UPDATE_TRACK",
        description: `Set AI model on "${track.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? {
                    ...entry,
                    aiMusicModelId: nextModelId,
                    aiWorkflow: nextWorkflow.id,
                    aiWorkflowParams: nextParams,
                  }
                : entry,
            ),
          }));
        },
        undo: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? {
                    ...entry,
                    aiMusicModelId: previousModelId,
                    aiWorkflow: previousWorkflow,
                    aiWorkflowParams: previousParams,
                  }
                : entry,
            ),
          }));
        },
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    setAITrackWorkflow: (trackId, workflowId) => {
      const state = get();
      const track = state.tracks.find((entry) => entry.id === trackId);
      if (!track || track.type !== "ai") return;

      const modelId = resolveAiMusicModelId(track.aiMusicModelId);
      const workflow = getAIWorkflow(workflowId, modelId, "ai-track");
      const previousWorkflow = track.aiWorkflow ?? "text-to-music";
      const previousParams = { ...(track.aiWorkflowParams ?? {}) };
      const nextParams = modelId === ACE_MUSIC_FLASH_MODEL_ID
        ? mergeWorkflowParams(workflow.id, previousParams, modelId) : {
        ...getDefaultWorkflowParams(workflow.id, modelId),
        modelVariant: previousParams.modelVariant === "int8" ? "int8" : "original",
        arrangementTarget: previousParams.arrangementTarget,
        useArrangementContext: previousParams.useArrangementContext === true,
      };

      set((store) => ({
        tracks: store.tracks.map((entry) =>
          entry.id === trackId
            ? {
                ...entry,
                aiWorkflow: workflow.id,
                aiWorkflowParams: nextParams,
              }
            : entry,
        ),
      }));

      commandManager.push({
        type: "UPDATE_TRACK",
        description: `Set AI workflow on "${track.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? {
                    ...entry,
                    aiWorkflow: workflow.id,
                    aiWorkflowParams: nextParams,
                  }
                : entry,
            ),
          }));
        },
        undo: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? {
                    ...entry,
                    aiWorkflow: previousWorkflow,
                    aiWorkflowParams: previousParams,
                  }
                : entry,
            ),
          }));
        },
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    beginAITrackParamsEdit: (trackId) => {
      if (activeAITrackParamsEdit?.trackId === trackId) return false;
      if (activeAITrackParamsEdit) {
        get().commitAITrackParamsEdit(activeAITrackParamsEdit.trackId);
      }
      const track = get().tracks.find((entry) => entry.id === trackId);
      if (!track || track.type !== "ai") return false;
      activeAITrackParamsEdit = {
        trackId,
        trackName: track.name,
        previousParams: { ...(track.aiWorkflowParams ?? {}) },
      };
      return true;
    },

    commitAITrackParamsEdit: (trackId) => {
      const snapshot = activeAITrackParamsEdit;
      if (!snapshot || snapshot.trackId !== trackId) return false;
      activeAITrackParamsEdit = null;
      const track = get().tracks.find((entry) => entry.id === trackId);
      if (!track || track.type !== "ai") return false;
      const nextParams = { ...(track.aiWorkflowParams ?? {}) };
      if (areAITrackParamsEqual(snapshot.previousParams, nextParams)) return false;

      commandManager.push({
        type: "UPDATE_TRACK",
        description: `Update AI parameters on "${snapshot.trackName}"`,
        timestamp: Date.now(),
        execute: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? { ...entry, aiWorkflowParams: nextParams }
                : entry,
            ),
          }));
        },
        undo: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? { ...entry, aiWorkflowParams: snapshot.previousParams }
                : entry,
            ),
          }));
        },
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
      return true;
    },

    setAITrackParams: (trackId, params) => {
      if (activeAITrackParamsEdit && activeAITrackParamsEdit.trackId !== trackId) {
        get().commitAITrackParamsEdit(activeAITrackParamsEdit.trackId);
      }
      const state = get();
      const track = state.tracks.find((entry) => entry.id === trackId);
      if (!track || track.type !== "ai") return;

      const previousParams = { ...(track.aiWorkflowParams ?? {}) };
      const nextParams = normalizeWorkflowParams(
        track.aiWorkflow ?? "text-to-music",
        params,
        track.aiMusicModelId,
      );
      if (areAITrackParamsEqual(previousParams, nextParams)) return;

      set((store) => ({
        tracks: store.tracks.map((entry) =>
          entry.id === trackId
            ? { ...entry, aiWorkflowParams: nextParams }
          : entry,
        ),
      }));

      if (activeAITrackParamsEdit?.trackId === trackId) return;

      commandManager.push({
        type: "UPDATE_TRACK",
        description: `Update AI parameters on "${track.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? { ...entry, aiWorkflowParams: nextParams }
                : entry,
            ),
          }));
        },
        undo: () => {
          set((store) => ({
            tracks: store.tracks.map((entry) =>
              entry.id === trackId
                ? { ...entry, aiWorkflowParams: previousParams }
                : entry,
            ),
          }));
        },
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    setAITrackGenerationState: (trackId, generationState, updates = {}) => {
      set((state) => ({
        tracks: state.tracks.map((entry) =>
          entry.id === trackId
            ? {
                ...entry,
                aiGenerationState: generationState,
                aiGenerationProgress:
                  updates.progress
                  ?? (generationState === "idle"
                    ? 0
                    : entry.aiGenerationProgress ?? 0),
                aiGenerationError:
                  updates.error
                  ?? (generationState === "idle" ? "" : entry.aiGenerationError ?? ""),
                aiGenerationPhase:
                  updates.phase
                  ?? (generationState === "idle" ? "" : entry.aiGenerationPhase ?? ""),
                aiGenerationMessage:
                  updates.message
                  ?? (generationState === "idle" ? "" : entry.aiGenerationMessage ?? ""),
                aiGenerationBackend:
                  updates.backend
                  ?? (generationState === "idle" ? "" : entry.aiGenerationBackend ?? ""),
                aiGenerationElapsedMs:
                  updates.elapsedMs
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationElapsedMs ?? 0),
                aiGenerationHeartbeatTs:
                  updates.heartbeatTs
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationHeartbeatTs ?? 0),
                aiGenerationPhaseProgress:
                  updates.phaseProgress
                  ?? (generationState === "idle" ? undefined : entry.aiGenerationPhaseProgress),
                aiGenerationEtaMs:
                  updates.etaMs
                  ?? (generationState === "idle" ? undefined : entry.aiGenerationEtaMs),
                aiGenerationRunMode:
                  updates.runMode
                  ?? (generationState === "idle" ? undefined : entry.aiGenerationRunMode),
                aiGenerationRuntimeProfile:
                  updates.runtimeProfile
                  ?? (generationState === "idle" ? "" : entry.aiGenerationRuntimeProfile ?? ""),
                aiGenerationLmModel:
                  updates.lmModel
                  ?? (generationState === "idle" ? "" : entry.aiGenerationLmModel ?? ""),
                aiGenerationStatusNote:
                  updates.statusNote
                  ?? (generationState === "idle" ? "" : entry.aiGenerationStatusNote ?? ""),
                aiGenerationFailureKind:
                  updates.failureKind
                  ?? (generationState === "idle" ? "" : entry.aiGenerationFailureKind ?? ""),
                aiGenerationSessionMode:
                  updates.sessionMode
                  ?? (generationState === "idle" ? "" : entry.aiGenerationSessionMode ?? ""),
                aiGenerationWorkerExitCode:
                  updates.workerExitCode
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationWorkerExitCode ?? 0),
                aiGenerationLastStdoutLine:
                  updates.lastStdoutLine
                  ?? (generationState === "idle" ? "" : entry.aiGenerationLastStdoutLine ?? ""),
                aiGenerationLastStderrLine:
                  updates.lastStderrLine
                  ?? (generationState === "idle" ? "" : entry.aiGenerationLastStderrLine ?? ""),
                aiGenerationAttemptMode:
                  updates.attemptMode
                  ?? (generationState === "idle" ? "" : entry.aiGenerationAttemptMode ?? ""),
                aiGenerationAttemptIndex:
                  updates.attemptIndex
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationAttemptIndex ?? 0),
                aiGenerationProtocolVersion:
                  updates.protocolVersion
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationProtocolVersion ?? 0),
                aiGenerationScriptVersion:
                  updates.scriptVersion
                  ?? (generationState === "idle" ? "" : entry.aiGenerationScriptVersion ?? ""),
                aiGenerationRequestId:
                  updates.requestId
                  ?? (generationState === "idle" ? "" : entry.aiGenerationRequestId ?? ""),
                aiGenerationPriorFailure:
                  updates.priorFailure
                  ?? (generationState === "idle" ? "" : entry.aiGenerationPriorFailure ?? ""),
                aiGenerationLastProgressAgeMs:
                  updates.lastProgressAgeMs
                  ?? (generationState === "idle" ? 0 : entry.aiGenerationLastProgressAgeMs ?? 0),
                aiGenerationTracePath:
                  updates.tracePath
                  ?? (generationState === "idle" ? "" : entry.aiGenerationTracePath ?? ""),
                aiGenerationFailureDetail:
                  updates.failureDetail
                  ?? (generationState === "idle" ? "" : entry.aiGenerationFailureDetail ?? ""),
                aiGenerationLmBackend:
                  updates.lmBackend
                  ?? (generationState === "idle" ? "" : entry.aiGenerationLmBackend ?? ""),
                aiGenerationLmStage:
                  updates.lmStage
                  ?? (generationState === "idle" ? "" : entry.aiGenerationLmStage ?? ""),
              }
            : entry,
        ),
      }));
    },

    addGeneratedAudioClip: async (trackId, filePath, startTime, clipName, stillValid, recoveryJobId) => {
      const epoch = getProjectEpoch();
      const track = get().tracks.find((entry) => entry.id === trackId);
      if (!track) {
        throw new Error(`Track not found: ${trackId}`);
      }

      const mediaInfo = await nativeBridge.importMediaFile(filePath);
      if (!mediaInfo?.filePath || !Number.isFinite(mediaInfo.duration) || mediaInfo.duration <= 0) {
        throw new Error(`Failed to prepare generated audio: ${filePath}`);
      }
      if (epoch !== getProjectEpoch() || (stillValid && !stillValid()) || !get().tracks.some(entry => entry.id === trackId)) {
        throw new Error("Generation was cancelled or its target track was removed during import.");
      }

      const newClip: AudioClip = {
        recoveryJobId,
        id: crypto.randomUUID(),
        filePath: mediaInfo.filePath,
        name:
          clipName
          || mediaInfo.filePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, "")
          || "Generated Clip",
        startTime,
        duration: mediaInfo.duration,
        offset: 0,
        color: track.color || "#4cc9f0",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
        sampleRate: mediaInfo.sampleRate,
        sourceLength: mediaInfo.duration,
      };

      await commitGeneratedClip(set, get, { clip: newClip, trackId,
        description: `Add generated clip to "${track.name}"`, stillValid });
    },

    addGeneratedSourceAudioClip: async (options) => {
      if (options.stillValid && !options.stillValid()) return;
      const epoch = getProjectEpoch();
      const state = get();
      const sourceTrack = state.tracks.find((entry) => entry.id === options.sourceTrackId);
      const sourceClip = sourceTrack?.clips.find((clip) => clip.id === options.sourceClipId);
      if (!sourceTrack || !sourceClip) {
        throw new Error("Source clip is no longer available.");
      }
      const identity = sourceClipIdentity(sourceClip);

      const workflow = getAIWorkflow(options.workflowId, DEFAULT_AI_MUSIC_MODEL_ID, "clip-context");
      const mediaInfo = await nativeBridge.importMediaFile(options.filePath);
      if (options.stillValid && !options.stillValid()) return;
      if (!mediaInfo?.filePath || !Number.isFinite(mediaInfo.duration) || mediaInfo.duration <= 0) {
        throw new Error(`Failed to prepare generated audio: ${options.filePath}`);
      }

      const currentSourceTrack = get().tracks.find((entry) => entry.id === options.sourceTrackId);
      const currentSourceClip = currentSourceTrack?.clips.find(clip => clip.id === options.sourceClipId);
      if (epoch !== getProjectEpoch() || !currentSourceClip || sourceClipIdentity(currentSourceClip) !== identity) {
        throw new Error("Source clip or project changed while generated audio was being imported.");
      }

      const sourceName = sourceClip.name || "Audio";
      const requestedDuration =
        options.workflowId === "continue-clip"
          ? Math.max(0.001, options.extensionDuration || mediaInfo.duration)
          : sourceClip.duration;
      // Models can finish early. Never publish a clip extending beyond the
      // actual file and manufacture an unexplained silent tail.
      const visibleDuration = Math.min(requestedDuration, mediaInfo.duration);
      const generatedClip: AudioClip = {
        recoveryJobId: options.recoveryJobId,
        id: crypto.randomUUID(),
        filePath: mediaInfo.filePath,
        name:
          options.clipName
          || mediaInfo.filePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, "")
          || workflow.label,
        startTime:
          options.workflowId === "continue-clip"
            ? sourceClip.startTime + sourceClip.duration
            : sourceClip.startTime,
        duration: visibleDuration,
        offset: 0,
        color: sourceTrack.color || "#4cc9f0",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
        sampleRate: mediaInfo.sampleRate,
        sourceLength: mediaInfo.duration,
      };

      const continuationEnd = generatedClip.startTime + generatedClip.duration;
      const continuationClear =
        options.workflowId === "continue-clip"
        && currentSourceTrack!.clips.every((clip) => {
          if (clip.id === sourceClip.id) return true;
          const clipEnd = clip.startTime + clip.duration;
          return clip.startTime >= continuationEnd || clipEnd <= generatedClip.startTime;
        });
      const placeOnSourceTrack = options.workflowId === "continue-clip" && continuationClear;
      const newTrackId = placeOnSourceTrack ? null : crypto.randomUUID();
      const newTrackName =
        options.workflowId === "variation"
          ? `AI Variation - ${sourceName}`
          : options.workflowId === "inpaint-selection"
            ? `AI Inpaint - ${sourceName}`
            : `AI Continuation - ${sourceName}`;
      const newTrack = newTrackId
        ? {
            ...createDefaultTrack(newTrackId, newTrackName, sourceTrack.color, "audio", state.tracks),
            clips: [generatedClip],
          }
        : null;
      const targetTrackId = placeOnSourceTrack ? sourceTrack.id : newTrackId!;
      await commitGeneratedClip(set, get, { clip: generatedClip, trackId: targetTrackId,
        newTrack: newTrack ?? undefined, insertAfterTrackId: sourceTrack.id,
        description: `Add ${workflow.label.toLowerCase()} for "${sourceName}"`,
        stillValid: () => epoch === getProjectEpoch() && (!options.stillValid || options.stillValid()) });
    },

    // ========== Empty Item (silent clip) ==========
    addEmptyClip: (trackId, startTime, duration) => {
      const state = get();
      const track = state.tracks.find((candidate) => candidate.id === trackId);
      if (!track
          || track.type !== "audio"
          || track.frozen
          || isClipEditLocked(state)
          || !Number.isFinite(startTime)
          || !Number.isFinite(duration)
          || duration <= 0.000001) return;
      const clip: AudioClip = {
        id: crypto.randomUUID(),
        filePath: "",
        name: "(empty)",
        startTime: Math.max(0, startTime),
        duration,
        offset: 0,
        color: "#555555",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
      };
      const apply = () => set((current) => ({
        tracks: current.tracks.map((candidate) => candidate.id === trackId
          ? {
              ...candidate,
              clips: candidate.clips.some((entry) => entry.id === clip.id)
                ? candidate.clips
                : [...candidate.clips, clip],
            }
          : candidate),
        isModified: true,
      }));
      const undo = () => set((current) => ({
        tracks: current.tracks.map((candidate) => candidate.id === trackId
          ? { ...candidate, clips: candidate.clips.filter((entry) => entry.id !== clip.id) }
          : candidate),
        selectedClipIds: current.selectedClipIds.filter((clipId) => clipId !== clip.id),
        selectedClipId: current.selectedClipId === clip.id ? null : current.selectedClipId,
        isModified: true,
      }));
      commandManager.execute({
        type: "ADD_EMPTY_CLIP",
        description: "Insert empty item",
        timestamp: Date.now(),
        execute: apply,
        undo,
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    // ========== Lock Settings (granular) ==========
    toggleGlobalLock: () => set((state) => ({ globalLocked: !state.globalLocked })),
    setLockSetting: (key, value) =>
      set((state) => ({
        lockSettings: { ...state.lockSettings, [key]: value },
      })),

    // ========== Track Spacers ==========
    addSpacer: (afterTrackId) =>
      set((state) => ({
        spacers: [
          ...state.spacers,
          { id: crypto.randomUUID(), afterTrackId, height: 24 },
        ],
      })),
    removeSpacer: (spacerId) =>
      set((state) => ({
        spacers: state.spacers.filter((s) => s.id !== spacerId),
      })),
    setSpacerHeight: (spacerId, height) =>
      set((state) => ({
        spacers: state.spacers.map((s) =>
          s.id === spacerId ? { ...s, height: Math.max(8, Math.min(120, height)) } : s
        ),
      })),

    // ========== Recent Actions ==========
    trackRecentAction: (actionId: string) =>
      set((state: any) => ({
        recentActions: [actionId, ...state.recentActions.filter((a: string) => a !== actionId)].slice(0, 10),
      })),

    // ========== Quantize Clips → store/actions/quantize.ts ==========
    toggleMoveEnvelopesWithItems: () => set((s: any) => ({ moveEnvelopesWithItems: !s.moveEnvelopesWithItems })),
    // ========== Screensets → store/actions/screensets.ts ==========
    // ========== Custom Actions (Macros) → store/actions/macros.ts ==========
    // ========== Render Queue → store/actions/renderQueue.ts ==========

    // ========== Engine Enhancements + Send/Bus + Render Pipeline → store/actions/rendering.ts ==========

    // ========== Step Sequencer → store/actions/midi.ts ==========

    // ========== Clip Launcher → store/actions/clipLauncher.ts ==========

    // ========== Step Input + MIDI Transform → store/actions/midi.ts ==========

    // ========== Plugin A/B + FX Chain Presets + Mixer Snapshots → store/actions/routing.ts ==========

    // ========== Bus/Group Creation (kept inline — small) ==========
    // ========== Bus/Group Creation ==========
    _legacyCreateBusFromSelectedTracks: () => {
      const state = get();
      const selectedIds = state.selectedTrackIds;
      if (selectedIds.length === 0) {
        get().showToast("Select tracks first to create a bus.", "info");
        return;
      }

      const busId = crypto.randomUUID();
      const busName = `Bus ${state.tracks.filter((t) => t.type === "bus").length + 1}`;

      // Create the bus track (through addTrack which handles undo for the track creation)
      get().addTrack({ id: busId, name: busName, type: "bus" });

      // Set up sends from each selected track to the new bus
      for (const trackId of selectedIds) {
        get().addTrackSend(trackId, busId);
      }

      get().showToast(`Created bus "${busName}" with ${selectedIds.length} sends`, "success");
    },


    // ========== Project Templates → store/actions/project.ts ==========

    // ========== Collaborative Metadata → store/actions/project.ts ==========

    // Extracted domain actions (spread last to override any inline duplicates)
    ...uiStateActions(set),
    ...meteringActions(set, get),
    ...transportActions(set, get, api.subscribe),
    ...metronomePracticeActions(set, get),
    ...clipActions(set, get),
    ...clipEditingActions(set, get),
    ...timelineEnhancementActions(set, get),
    ...mixerActions(set, get),
    ...timelineActions(set, get),
    ...trackActions(set, get),
    ...automationActions(set, get),
    ...automationTrimActions(set, get),
    ...automationPreviewActions(set, get),
    ...renderingActions(set, get),
    ...takeCompActions(set, get),
    ...audioWarpActions(set, get),
    ...grooveExchangeActions(set, get),
    ...libraryInsertionActions(set, get),
    ...stepSequencerActions(set, get),
    ...compositionActions(set, get),
    ...projectActions(set, get),
    ...projectTabActions(set, get),
    ...routingActions(set, get),
    ...clipLauncherActions(set, get),
    ...launcherActions(set, get),
    ...midiActions(set, get),
    ...audioToMidiActions(set, get),
    ...audioConversionActions(set, get),
    ...markerActions(set, get),
    ...screensetActions(set, get),
    ...macroActions(set, get),
    ...projectManagementActions(set, get),
    ...aiHistoryActions(set, get),
    ...renderQueueActions(set, get),
    ...quantizeActions(set, get),
    ...timeSelectionEditingActions(set, get),
  })),
);

// ============================================
// Theme System
// ============================================

export interface ThemePreset {
  name: string;
  label: string;
  colors: Record<string, string>;
}

commandManager.subscribe(() => {
  const error = commandManager.getError(), previousError = useDAWStore.getState().historyError;
  useDAWStore.setState({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo(), historyBusy: commandManager.isBusy(), historyError: error });
  if (error && error !== previousError) useDAWStore.getState().showToast(error, "error");
});

export const THEME_PRESETS: ThemePreset[] = [
  {
    name: "dark",
    label: "Dark (Default)",
    colors: {
      "--color-daw-dark": "#121212",
      "--color-daw-panel": "#1a1a1a",
      "--color-daw-lighter": "#252525",
      "--color-daw-selection": "#333333",
      "--color-daw-text": "#e0e0e0",
      "--color-daw-text-muted": "#888888",
      "--color-daw-text-dim": "#555555",
      "--color-daw-accent": "#0078d4",
      "--color-daw-border": "#2a2a2a",
      "--color-daw-border-light": "#3a3a3a",
    },
  },
  {
    name: "light",
    label: "Light",
    colors: {
      "--color-daw-dark": "#f0f0f0",
      "--color-daw-panel": "#ffffff",
      "--color-daw-lighter": "#e8e8e8",
      "--color-daw-selection": "#d0d0d0",
      "--color-daw-text": "#1a1a1a",
      "--color-daw-text-muted": "#666666",
      "--color-daw-text-dim": "#999999",
      "--color-daw-accent": "#2563eb",
      "--color-daw-border": "#d0d0d0",
      "--color-daw-border-light": "#c0c0c0",
    },
  },
  {
    name: "midnight",
    label: "Midnight",
    colors: {
      "--color-daw-dark": "#0a0a1a",
      "--color-daw-panel": "#10102a",
      "--color-daw-lighter": "#1a1a3a",
      "--color-daw-selection": "#2a2a4a",
      "--color-daw-text": "#d0d0e8",
      "--color-daw-text-muted": "#7070a0",
      "--color-daw-text-dim": "#4a4a7a",
      "--color-daw-accent": "#6366f1",
      "--color-daw-border": "#1a1a3a",
      "--color-daw-border-light": "#2a2a4a",
    },
  },
  {
    name: "high-contrast",
    label: "High Contrast",
    colors: {
      "--color-daw-dark": "#000000",
      "--color-daw-panel": "#0a0a0a",
      "--color-daw-lighter": "#1a1a1a",
      "--color-daw-selection": "#333333",
      "--color-daw-text": "#ffffff",
      "--color-daw-text-muted": "#cccccc",
      "--color-daw-text-dim": "#888888",
      "--color-daw-accent": "#ffcc00",
      "--color-daw-border": "#555555",
      "--color-daw-border-light": "#777777",
    },
  },
  {
    name: "reaper-gray",
    label: "REAPER Gray",
    colors: {
      "--color-daw-dark": "#484848",
      "--color-daw-panel": "#5a5a5a",
      "--color-daw-lighter": "#6a6a6a",
      "--color-daw-selection": "#7a7a7a",
      "--color-daw-text": "#e8e8e8",
      "--color-daw-text-muted": "#b0b0b0",
      "--color-daw-text-dim": "#8a8a8a",
      "--color-daw-accent": "#5b9bd5",
      "--color-daw-border": "#3e3e3e",
      "--color-daw-border-light": "#707070",
    },
  },
];

export function applyTheme(themeName: string, overrides: Record<string, string>) {
  const preset = THEME_PRESETS.find((t) => t.name === themeName) || THEME_PRESETS[0];
  const root = document.documentElement;

  // Apply preset colors
  for (const [prop, value] of Object.entries(preset.colors)) {
    root.style.setProperty(prop, value);
  }

  // Apply user overrides on top
  for (const [prop, value] of Object.entries(overrides)) {
    root.style.setProperty(prop, value);
  }

  // Update body background for light theme
  const bgColor = overrides["--color-daw-dark"] || preset.colors["--color-daw-dark"];
  const textColor = overrides["--color-daw-text"] || preset.colors["--color-daw-text"];
  root.style.setProperty("background-color", bgColor);
  root.style.setProperty("color", textColor);
}


// Device setup belongs to the application, independent of the current project.
const aiStatusRefresher: ReturnType<typeof createAIStatusRefresher<AiToolsStatus>> = createAIStatusRefresher<AiToolsStatus>({
  read: force => force ? nativeBridge.refreshAiToolsStatus() : nativeBridge.getAiToolsStatus(),
  current: () => useDAWStore.getState().aiToolsStatus,
  loading: aiToolsStatusLoading => useDAWStore.setState({ aiToolsStatusLoading }),
  publish: status => useDAWStore.getState().applyAiToolsStatusUpdate({ ...status,
    statusWarning: status.statusWarning, statusWarningCode: status.statusWarningCode }),
  failed: _error => {
    const previous = useDAWStore.getState().aiToolsStatus;
    const status = { ...previous, statusWarningCode: "status_refresh_failed",
      statusWarning: previous.installInProgress
        ? "OpenStudio could not confirm the current installer status. Setup may still be running; recheck before retrying."
        : "Could not refresh local AI status. Recheck status or inspect the install log." };
    useDAWStore.setState({ aiToolsStatus: status });
    return status;
  },
});

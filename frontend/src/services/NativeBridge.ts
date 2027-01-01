import type { LibraryRequest, LibrarySnapshot } from "../utils/userLibrary";
import type { RackAddress } from "./fxRackSession";
import { normalizeAIPreflight } from "../utils/aiReadiness";
import { flashAccepted } from "./aceFlashConsent";
import { parseAceMusicStatus, unmanagedAceMusic, type AceMusicAction, type AceMusicStatus } from "./aceFlashService";
import { STOCK_SOUNDS } from "../data/starterContent";
import { emptyLauncherRuntime, type LauncherDocument, type LauncherNativeState, type LauncherSlotState, type LauncherCapture } from "../utils/clipLauncher";
import type { DrumPreviewAddress, DrumPreviewRequest, DrumPreviewResult } from "./drumPatternPreview";
import type { ClipSourceDescriptor } from "../utils/clipSourceDescriptor";
import type { AudioWarpRequest, AudioWarpResult } from "../utils/audioWarp";
import { emptyMediaPreview, type MediaPreviewState } from "./mediaPreview";
import { withAIExecutionPreference } from "./aiExecutionPreferences";
import { parseFXStageState, type FXStageSlotState } from "./fxStageState";
import { getProjectEpoch } from "../utils/projectLifetime";
import { guardProjectBackend, installProjectReplyRetirementHandler } from "../utils/projectBridgeLifetime";
import { restoredProjectFXInstance } from "../utils/projectFXInstances";
import { decodeCompactWaveformPeaks, decodeLegacyWaveformPeaks, decodePackedWaveformPeaks } from "../utils/packedWaveformPeaks";
import type { WaveformData } from "../utils/waveformData";
export interface TrackFreezeResult {
  success: boolean;
  filePath?: string;
  duration?: number;
  sampleRate?: number;
  startTime?: number;
  captureStage?: "postInsert";
  error?: string;
}
export interface PracticeTimerState { status: "idle" | "running" | "paused" | "finished" | "interrupted"; duration: number; elapsed: number; }
export interface MetronomeSoundInfo {
  selection?: string;
  name?: string;
  error: string;
  removedLeadMs?: number;
  peakMs?: number;
  durationMs?: number;
  monoChannel?: number;
  sourceChannels?: number;
  shortened?: boolean;
}
import { appDialogs } from "./appDialogs";
import {
  DEFAULT_AI_MUSIC_MODEL_ID,
  ACE_MUSIC_FLASH_MODEL_ID,
  type AiMusicModelId,
  normalizeWorkflowParams,
  resolveAiMusicModelId,
} from "../data/aiWorkflows";
import {
  NAM_INSTRUMENT_PROFILE_OPTIONS,
  namPreEqBandLabelsForProfile,
} from "../utils/namInstrumentProfile";
import { NAM_FULL_MODEL_SIZE } from "../utils/namRackPresetTransactions";
import { NAM_FUZZ_VOICE_LABELS } from "../utils/namOctaverFuzz";
import {
  NAM_RETIRED_PRE_EQ_BAND_STATE_KEYS,
  normalizeNAMEffectsDspVersion,
  pruneRetiredNAMRackInputRoutingState,
  sanitizeNAMRackDspState,
} from "../utils/namPortableState";

export interface AppUpdateStatus {
  status: "idle" | "development" | "manual-update" | "checking" | "busy" | "skipped" | "up-to-date" | "update-available"
    | "downloading" | "download-ready" | "installing" | "install-started" | "cancelled" | "incompatible" | "error";
  message: string;
  currentVersion?: string;
  version?: string;
  platform?: "windows" | "macos" | "linux" | "unsupported";
  downloadUrl?: string;
  downloadPath?: string;
  sha256?: string;
  size?: number;
  notes?: string;
  releasePageUrl?: string;
  releaseNotesUrl?: string;
  publishedAt?: string;
  downloadedBytes?: number;
  progress?: number;
  updateSource?: string;
}

// Type definitions for the JUCE backend
export interface WorkRecoveryEntry {
  stemFiles?: Array<{ name: string; filePath: string }>;
  backend?: string;
  id: string;
  kind: "recording" | "ai" | "stem";
  status: string;
  updatedAt?: number;
  createdAt?: number;
  requestId?: string;
  provenance?: Record<string, unknown>;
  path?: string;
  trackId?: string;
  projectId?: string;
  projectPath?: string;
  projectName?: string;
  startTime?: number;
  sampleRate?: number;
  channels?: number;
  duration?: number;
  error?: string;
  droppedSamples?: number;
  ignoredTailBytes?: number;
  repairedPath?: string;
  outputFile?: string;
  modelId?: string;
  workflowId?: string;
  params?: Record<string, unknown>;
  sourceClipId?: string;
  sourceIdentity?: string;
  extensionDuration?: number;
}

export interface ProjectRecoveryCandidate {
  id: string;
  path: string;
  projectName: string;
  sourcePath: string;
  savedAt: number;
}
const FORMANT_LOG_PREFIX = "[pitchEditor.formant]";

export function isAllowedExternalBrowserURL(value: unknown): value is string {
  if (typeof value !== "string") return false;

  const candidate = value.trim();
  if (
    !/^https?:\/\//i.test(candidate) ||
    /[\u0000-\u001f\u007f]/.test(candidate)
  ) {
    return false;
  }

  try {
    const url = new URL(candidate);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function shouldLogPitchEditorFormant() {
  const win = window as Window & { __OpenStudio_DEBUG_FORMANT__?: boolean; location?: { hostname?: string } };
  const host = win.location?.hostname ?? "";
  return win.__OpenStudio_DEBUG_FORMANT__ === true || host === "localhost" || host === "127.0.0.1";
}

// Pitch Corrector data types
export interface PitchCorrectorData {
  detectedPitch: number;    // Hz
  correctedPitch: number;   // Hz
  confidence: number;       // 0-1
  centsDeviation: number;   // -50 to +50
  noteName: string;         // e.g. "A4"
  key: number;              // 0-11
  scale: number;            // Scale enum
  retuneSpeed: number;      // ms
  humanize: number;         // 0-100
  transpose: number;        // semitones
  correctionStrength: number; // 0-1
  formantCorrection: boolean;
  formantShift: number;     // semitones
  mix: number;              // 0-1
  midiOutput: boolean;      // MIDI output enabled
  midiChannel: number;      // 1-16
  noteEnables: boolean[];   // 12 booleans
  signalPath?: number;     // 0: root-relative legacy masks, 1: absolute Custom mask
}

export interface PitchHistoryFrame {
  detected: number;   // MIDI note (fractional)
  corrected: number;  // MIDI note (fractional)
  confidence: number; // 0-1
}

export type BuiltInPluginChain = "instrument" | "input" | "track" | "master" | "monitor";

export interface EQDraftAuditionResult { success: boolean; error?: string; active?: boolean; reason?: number; }

export interface ReverbResponseResult {
  success: boolean; error?: string; progress?: number; stage?: number; cancelled?: boolean; complete?: boolean;
  sampleRate?: number; tempoBpm?: number; seconds?: number; input?: number; impulseDb?: number;
  warmupSeconds?: number; predelayMs?: number; nominalTailSeconds?: number; tailBeyondWindow?: boolean;
  nonzero?: boolean; peak?: number[][]; rms?: number[][]; maximum?: number[]; energy?: number[]; lastRms?: number[];
  claimLevel?: "diagnostic_only";
}

export interface BuiltInPluginAddress {
  instanceId?: string;
  trackId?: string;
  chain: BuiltInPluginChain;
  fxIndex?: number;
}

export type EQMatchResult = {
  success: boolean; error?: string; candidates?: BuiltInPluginAddress[];
  sourceName?: string; startSeconds?: number;
  spectrum?: number[]; frequencies?: number[]; sampleRate?: number; seconds?: number; windows?: number; values?: Record<string, number>;
  accepted?: boolean; reason?: string; beforeError?: number; afterError?: number; removedLevel?: number; validPoints?: number;
  target?: number[]; curve?: number[]; bands?: Array<{ frequency: number; gain: number; q: number; type?: number; slope?: number }>;
};

export type IRAuditionResult = {
  success: boolean; error?: string; preparing?: boolean; playing?: boolean; progress?: number;
  name?: string; seconds?: number; attenuationDb?: number; truncated?: boolean;
};

export interface GainPhaseAlignmentEntry {
  expectedRoute?: string; expectedPDC?: number;
  routePolicy?: "inputs" | "direct-master" | "fixed-master";
  expectedSampleRate?: number;
  address: BuiltInPluginAddress;
  values: Record<string, number>;
  expected?: Record<string, number>;
  channels?: Array<{ lag: number; delay: number; invert: boolean; correlation: number; peakRatio: number; phaseResidual: number; accepted: boolean; reason: string; spectralApplied?: boolean; spectralRippleDB?: number; phaseApplied?: boolean; phaseFrequency?: number; phaseStages?: number; phaseAgreementBefore?: number; phaseAgreementAfter?: number; phaseReason?: string; sections?: Array<{ lag: number; invert: boolean; correlation: number; accepted: boolean; reason: string }> }>;
}
export interface GainPhaseAlignmentResult {
  continuous?: boolean; coveredSamples?: number;
  projectSpan?: boolean;
  weakSignal?: boolean;
  routePolicy?: "inputs" | "direct-master" | "fixed-master";
  discovery?: boolean;
  groups?: GainPhaseAlignmentResult[];
  unmatched?: BuiltInPluginAddress[];
  sparse?: boolean;
  sampledSeconds?: number;
  progress?: number;
  stage?: number;
  cancelled?: boolean;
  complete?: boolean;
  spectralPhase?: boolean;
  fitPhase?: boolean;
  captureSeconds?: number;
  sectionCount?: number;
  channelPolicy?: "independent" | "linked";
  success: boolean;
  error?: string;
  accepted?: boolean;
  candidates?: BuiltInPluginAddress[];
  entries?: GainPhaseAlignmentEntry[];
  before?: GainPhaseAlignmentEntry[];
  after?: GainPhaseAlignmentEntry[];
  sampleRate?: number;
  samples?: number;
  scope?: string;
}

export type NAMModelLoadOptions = {
  /** Explicit new-load quality. Preset/snapshot restore does not use this API. */
  modelSize?: number;
  /** Catalog topology used only when the NAM file itself lacks usable metadata. */
  declaredCaptureType?: string;
};

export interface BuiltInParamDescriptor {
  id: string;
  label: string;
  type: "continuous" | "enum" | "toggle" | "meter" | "curve" | string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  unit?: string;
  automatable?: boolean;
  graphRole?: string;
  enumOptions?: Array<{ value: number; label: string }>;
}

export interface IRDecayEstimate {
  available: boolean; reason: string; rt60Seconds: number; rSquared: number;
  startSeconds: number; endSeconds: number; fitStartSeconds: number; fitEndSeconds: number;
  endpointDb: number; diagnosticOnly: boolean; curve: { seconds: number; db: number }[];
  bandName?: string; lowHz?: number; highHz?: number; bands?: IRDecayEstimate[];
  octaves?: IRDecayEstimate[]; centreHz?: number; minimumReliableRT60?: number; filterMethod?: string;
}

export interface IRPreparationStatus {
  state: "running" | "publishing" | "complete" | "cancelled" | "failed";
  stage: number;
  cancellable: boolean;
}

export interface EQMIDIProgramInfo {
  preparedConfigurations?: boolean; reservedLatency?: number; preparationRequiresStopped?: boolean;
  enabled: boolean; channel: number; capacity: number; fingerprint: string;
  entries: { bank: number; program: number; name: string; compatible: boolean }[];
  lastBank: number; lastProgram: number; lastChannel: number; lastStatus: number; sequence: number; restoreRejected: boolean;
}

export interface BuiltInPluginSchema {
  hostBypassed?: boolean;
  midiPrograms?: EQMIDIProgramInfo;
  drumMapping?: { inputNote: number; voiceNote: number; piece: number; closesHat: boolean; aftertouchChoke: boolean; articulation?: string; openness?: number; ignored?: boolean }[];
  instanceId?: string;
  impulseResponse?: { name: string; duration: number; trimSeconds: number; embedded: boolean; waveform?: number[];
    decayEstimate?: IRDecayEstimate;
    geometry?: { enabled: boolean; commonDelayMs: number; gainLimited: boolean; speedMetresPerSecond: number; paths: { path: string; recordedDistance: number; targetDistance: number; delayMs: number; gain: number }[] };
    channels?: number; processedDuration?: number;
    eqResponse?: { frequency: number; db: number }[]; eqSampleRate?: number;
    shape?: { start: number; end: number; attack: number; size: number; reverse: boolean; normalise: boolean;
      channelOrder: number; outputLayout?: number; octaveAnalysis?: boolean; geometryEnabled?: boolean; geometrySourceLX?: number; geometrySourceLY?: number; geometrySourceRX?: number; geometrySourceRY?: number; geometryMicLX?: number; geometryMicLY?: number; geometryMicRX?: number; geometryMicRY?: number; geometryTargetLX?: number; geometryTargetLY?: number; geometryTargetRX?: number; geometryTargetRY?: number; crossTerms?: number; brightness?: number; sourceBlendLeft?: number; sourceBlendRight?: number; directDb: number; earlyDb: number; tailDb: number; directEnd: number; earlyEnd: number;
      lowDecay?: number; midDecay?: number; highDecay?: number; lowCrossover?: number; highCrossover?: number; eqEnabled?: boolean;
      eq0Frequency?: number; eq0Gain?: number; eq0Q?: number; eq1Frequency?: number; eq1Gain?: number; eq1Q?: number;
      eq2Frequency?: number; eq2Gain?: number; eq2Q?: number; eq3Frequency?: number; eq3Gain?: number; eq3Q?: number } };
  pluginId?: string;
  schemaVersion: number;
  name: string;
  category: string;
  chain: BuiltInPluginChain;
  fxIndex: number;
  parameters: BuiltInParamDescriptor[];
  modelState?: {
    pedalModelPath?: string;
    ampModelPath?: string;
    cabIRPath?: string;
    hasPedalModel?: boolean;
    hasAmpModel?: boolean;
    hasSlimmableNAMModel?: boolean;
    pedalModelSize?: number;
    ampModelSize?: number;
    pedalModelSlimmable?: boolean;
    ampModelSlimmable?: boolean;
    pedalActiveModelSize?: number;
    ampActiveModelSize?: number;
    pedalModelSizeBreakpoints?: number[];
    ampModelSizeBreakpoints?: number[];
    hasCabIR?: boolean;
    cabIRState?: "empty" | "configured" | "missing" | string;
    cabIRActivationMode?: "none" | "prepared" | string;
    cabRequestedEnabled?: boolean;
    pedalMetadataCaptureType?: string;
    ampMetadataCaptureType?: string;
    pedalMetadataName?: string;
    pedalMetadataGearMake?: string;
    pedalMetadataGearModel?: string;
    ampMetadataName?: string;
    ampMetadataGearMake?: string;
    ampMetadataGearModel?: string;
    pedalDeclaredCaptureType?: string;
    ampDeclaredCaptureType?: string;
    pedalCaptureType?: string;
    ampCaptureType?: string;
    ampIncludesCab?: boolean;
    namEffectsDspVersion?: number;
    inputRoutingAutomatic?: boolean;
    automaticInputRoutingMode?: number;
    inputRoutingMode?: number;
    activeInputRoutingMode?: number;
    effectiveInputRoutingMode?: number;
    inputRoutingTransitionPhase?: number;
    routedInputChannelCount?: number;
    inputRoutingStereoHostCapable?: boolean;
    inputRoutingStereoModelCapable?: boolean;
    inputRoutingRequestHonored?: boolean;
    inputRoutingReadbackReason?: string;
    trueStereoDualNAMActive?: boolean;
    pedalStereoCapable?: boolean;
    ampStereoCapable?: boolean;
    pedalDualMonoWarning?: string;
    ampDualMonoWarning?: string;
    pedalCalibration?: NAMCalibrationState;
    ampCalibration?: NAMCalibrationState;
    lastLoadError?: string;
  };
  uiState?: any;
  visualization?: {
    frequencies?: number[];
    responseDb?: number[];
    midiCCEvent?: number[];
    midiNoteEvent?: number[];
    macroLive?: number[];
    macroActive?: boolean[];
    correlation?: number;
    inputPeaksDb?: number[];
    heldInputPeaksDb?: number[];
    inputTruePeaksDb?: number[];
    outputTruePeaksDb?: number[];
    heldInputTruePeaksDb?: number[];
    heldOutputTruePeaksDb?: number[];
    heldOutputPeaksDb?: number[];
    peakResetPending?: boolean;
    outputPeaksDb?: number[];
    spectrumSize?: number;
    spectrumSource?: number;
    spectrumWindowMs?: number;
    latencySamples?: number;
    latencyMs?: number;
    phaseUpdating?: boolean;
    spectrumBinHz?: number;
    spectrumPreDb?: number[];
    spectrumPostDb?: number[];
    spectrumExternalDb?: number[];
    dynamicGainDb?: number[];
    dynamicThresholdDb?: number[];
    dynamicAttackMs?: number[];
    dynamicReleaseMs?: number[];
    spectrumReady?: boolean;
    sampleRate?: number;
    gainReductionDb?: number;
    inputLevelDb?: number;
    inputAverageDb?: number[];
    outputAverageDb?: number[];
    drivenLevelDb?: number;
    drivenReferenceDb?: number;
    outputLevelDb?: number;
    outputTruePeakDb?: number;
    momentaryLUFS?: number;
    shortTermLUFS?: number;
    integratedLUFS?: number;
    loudnessRangeLU?: number;
    integratedReady?: boolean;
    loudnessRangeReady?: boolean;
    loudnessRangeProvisional?: boolean;
    meterRunning?: boolean;
    measurementSeconds?: number;
    maximumMomentaryLUFS?: number;
    maximumShortTermLUFS?: number;
    effectiveRateHz?: number;
    instrumentPerformance?: {
      scope: "received-keys-and-pedals";
      notes: { channel: number; note: number; velocity: number; held: boolean }[];
      sustain: number[];
      sostenuto: number[];
      soft: number[];
    };
    guitarPerformance?: {
      scope: "block-end-voice-allocation";
      available: boolean;
      nextArticulations: { channel: number; articulation: number; source: "legacy" | "panel" | "keyswitch" }[];
      voices: { channel: number; slot: number; note: number; stringIndex: number; articulation: number;
        held: boolean; sustained: boolean; releasing: boolean; plucked: boolean; assigned: boolean }[];
    };
    effectiveDelayMsL?: number;
    effectiveDelayMsR?: number;
    tempoSource?: "host" | "retained-host" | "fallback";
    effectivePredelayMs?: number;
    predelayCapacityMs?: number;
    predelayLimited?: boolean;
    spatialDelayCapped?: boolean;
    spatialDelayCapacityMs?: number;
    tempoBpm?: number;
    outputLeftDb?: number;
    outputRightDb?: number;
    inputLeftLevelDb?: number;
    inputRightLevelDb?: number;
    outputLeftLevelDb?: number;
    outputRightLevelDb?: number;
    gateOpen?: boolean;
    gateStage?: number;
    detectorLevelDb?: number;
    detectedHz?: number;
    correctedHz?: number;
    confidence?: number;
    centsDeviation?: number;
    noteName?: string;
    historyDetectedMidi?: number[];
    historyCorrectedMidi?: number[];
    historyConfidence?: number[];
  };
}

export const NAM_RACK_STEREO_POLY_OCTAVER_LABEL = "Stereo Poly Octaver";

const NAM_RACK_STEREO_POLY_OCTAVER_PRESENTATION = Object.freeze({
  label: NAM_RACK_STEREO_POLY_OCTAVER_LABEL,
  captionPrefix: "Polyphonic stereo",
  hardwareTitle: "OCTAVER FUZZ",
  stereoPolyphonic: true,
});

export function resolveNAMRackOctaverPresentation(_namEffectsDspVersion: unknown) {
  return NAM_RACK_STEREO_POLY_OCTAVER_PRESENTATION;
}

export function resolveNAMRackCabinetSpaceActivity(
  roomEnabled: unknown,
  doublerEnabled: unknown,
): { active: boolean; roomActive: boolean; doublerActive: boolean; label: string } {
  const finiteRoomEnabled = Number(roomEnabled);
  const finiteDoublerEnabled = Number(doublerEnabled);
  const roomActive = Number.isFinite(finiteRoomEnabled) && finiteRoomEnabled >= 0.5;
  const doublerActive = Number.isFinite(finiteDoublerEnabled) && finiteDoublerEnabled >= 0.5;
  return {
    active: roomActive || doublerActive,
    roomActive,
    doublerActive,
    label: roomActive && doublerActive
      ? "Room + Doubler"
      : roomActive
        ? "Room"
        : doublerActive
          ? "Doubler"
          : "",
  };
}

export function projectNAMRackSchemaForUI(schema: BuiltInPluginSchema): BuiltInPluginSchema {
  const version = normalizeNAMEffectsDspVersion(schema.modelState?.namEffectsDspVersion);
  const publicParameters = schema.parameters.filter((parameter) => (
    parameter.id !== "auditionSource"
    && parameter.id !== "inputMode"
    && parameter.id !== "precisionDriveVoice"
    && !NAM_RETIRED_PRE_EQ_BAND_STATE_KEYS.has(parameter.id)
  ));
  if (version === undefined) {
    return publicParameters.length === schema.parameters.length
      ? schema
      : { ...schema, parameters: publicParameters };
  }
  const octaverPresentation = resolveNAMRackOctaverPresentation(version);
  let changed = publicParameters.length !== schema.parameters.length;
  const parameters = publicParameters
    .map((parameter) => {
    if (parameter.id === "instrumentProfile") {
      const enumOptions = NAM_INSTRUMENT_PROFILE_OPTIONS.map(({ value, label }) => ({ value, label }));
      const optionsMatch = parameter.enumOptions?.length === enumOptions.length
        && enumOptions.every((option, index) => (
          parameter.enumOptions?.[index]?.value === option.value
          && parameter.enumOptions?.[index]?.label === option.label
        ));
      if (!optionsMatch) {
        changed = true;
        return { ...parameter, enumOptions };
      }
    }
    if (parameter.id === "octaverEnabled" && parameter.label !== octaverPresentation.label) {
      changed = true;
      return { ...parameter, label: octaverPresentation.label };
    }
    if (parameter.id === "chaosWeight" && parameter.label !== "Weight (Tight to Thick)") {
      changed = true;
      return { ...parameter, label: "Weight (Tight to Thick)" };
    }
    if (parameter.id === "chaosGate" && parameter.label !== "Dist Gate") {
      changed = true;
      return { ...parameter, label: "Dist Gate" };
    }
    return parameter;
  });
  return changed ? { ...schema, parameters } : schema;
}

export interface PluginParameterInfo {
  index: number;
  hostParamId?: string;
  meaningSignature?: string;
  /** Runtime-only CLAP clear() generation. Never persisted as parameter meaning. */
  referenceGeneration?: number;
  stepCount?: number;
  automationId?: string;
  name: string;
  value: number;
  text: string;
  paramId?: string;
  builtIn?: boolean;
  min?: number;
  max?: number;
  discrete?: boolean;
  type?: string;
  unit?: string;
  enumOptions?: Array<{ value: number; label: string }>;
}

export interface MasterFXInfo {
  instanceId?: string;
  index: number;
  name: string;
  type?: string;
  pluginPath?: string;
  bypassed?: boolean;
  precisionOverride?: "auto" | "float32";
}

export interface MIDILearnMappingInfo {
  ccNumber: number;
  trackId: string;
  chainType: "input" | "track";
  pluginIndex: number;
  paramIndex: number;
  builtIn?: boolean;
  paramId?: string;
}

export interface NAMCalibrationState {
  mode?: number;
  referenceDbu?: number;
  metadataInputLevelDbu?: number;
  metadataOutputLevelDbu?: number;
  effectiveInputLevelDbu?: number;
  effectiveOutputLevelDbu?: number;
  appliedInputGainDb?: number;
  appliedOutputGainDb?: number;
  status?: "off" | "complete" | "partial" | "unavailable" | "override" | string;
}

export interface NAMCatalogModel {
  id?: number;
  model_id?: number;
  tone_id?: number;
  toneId?: number;
  name?: string;
  title?: string;
  model_url?: string;
  modelUrl?: string;
  architecture_version?: string | number | null;
  architecture?: string | number | null;
  size?: string | { name?: string };
  [key: string]: unknown;
}

export interface NAMCatalogTone {
  id?: number;
  toneId?: number;
  title?: string;
  name?: string;
  description?: string | null;
  gear?: string | { name?: string };
  format?: string;
  platform?: string;
  license?: string | { name?: string };
  user?: { username?: string; [key: string]: unknown };
  creator?: string;
  downloads_count?: number;
  favorites_count?: number;
  a1_models_count?: number;
  a2_models_count?: number;
  models?: NAMCatalogModel[];
  url?: string;
  source?: string;
  sortBucket?: string;
  architecture?: string | number;
  searchArchitecture?: string | number;
  [key: string]: unknown;
}

export interface NAMInstalledModel {
  modelId?: number;
  toneId?: number;
  name?: string;
  architecture?: string | number | null;
  modelUrl?: string;
  sourceUrl?: string;
  license?: string;
  creator?: string;
  gearType?: string;
  toneTitle?: string;
  checksum?: string;
  fileSha256?: string;
  assetId?: string;
  localPath: string;
  fileSizeBytes?: number;
  installedAt?: string;
  updatedAt?: string;
  manifestUpdatedAt?: string;
  missingSince?: string | null;
  lastSeenAt?: string;
  source?: string;
  sourceProvider?: string;
  favorite?: boolean;
  missing?: boolean;
  reinstalled?: boolean;
  lastSeenMetadata?: NAMCatalogModel;
  updateAvailable?: boolean;
  updateReason?: string;
  latestModelId?: number;
  latestToneId?: number;
  latestModelUrl?: string;
  latestMetadata?: NAMCatalogModel;
  latestMatchExact?: boolean;
  catalogSeenAt?: string;
  preview?: boolean;
  saveMetadata?: Record<string, unknown>;
  rackState?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface NAMPreviewRecord extends NAMInstalledModel {
  preview: true;
}

export interface NAMToneSaveMetadata {
  toneName: string;
  creator?: string;
  songName?: string;
  artistReference?: string;
  genreStyle?: string;
  tags?: string[];
  notes?: string;
  sourceUrl?: string;
  license?: string;
  favorite?: boolean;
  [key: string]: unknown;
}

export type NAMProjectAssetSlot = "pedal" | "amp" | "cab";

export interface NAMProjectAssetTarget {
  trackId: string;
  trackName?: string;
  chain: BuiltInPluginChain;
  fxIndex: number;
  pluginName?: string;
  slot: NAMProjectAssetSlot;
  path: string;
  compareSlot?: "A" | "B";
  compareSnapshot?: boolean;
  modelId?: number;
  toneId?: number;
  modelUrl?: string;
  sourceUrl?: string;
  license?: string;
  creator?: string;
  gearType?: string;
  toneTitle?: string;
  architecture?: string | number | null;
  assetId?: string;
  checksum?: string;
  fileSizeBytes?: number;
  originalFileName?: string;
  relinkCandidatePath?: string;
  lastSeenMetadata?: NAMCatalogModel;
  [key: string]: unknown;
}

export interface MissingMediaEntry {
  path: string;
  clipIds?: string[];
  kind?: "media" | "nam" | "linked-picture" | "linked-audio";
  affectedPictureChanged?: boolean;
  namTargets?: NAMProjectAssetTarget[];
}

export interface NAMCatalogPayload {
  success?: boolean;
  error?: string;
  statusCode?: number;
  schemaVersion?: number;
  generatedAt?: string;
  tones?: NAMCatalogTone[];
  data?: NAMCatalogTone[];
  page?: number;
  page_size?: number;
  pageSize?: number;
  total?: number;
  total_pages?: number;
  totalPages?: number;
  has_more?: boolean;
  hasMore?: boolean;
  next_page?: number | null;
  nextPage?: number | null;
  source?: string;
  errors?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface NAMCatalogRefreshOptions {
  query?: string;
  gears?: string;
  architecture?: string;
  page_size?: number;
  pageSize?: number;
  pages?: number;
  max_model_fetches?: number;
  maxModelFetches?: number;
  min_interval?: number;
  minInterval?: number;
}

export interface NAMCatalogRefreshResult {
  success: boolean;
  error?: string;
  exitCode?: number;
  timedOut?: boolean;
  durationMs?: number;
  output?: string;
  rootPath?: string;
  catalogJsonPath?: string;
  toneRows?: number;
  generatedAt?: string;
  catalog?: NAMCatalogPayload;
  [key: string]: unknown;
}

export interface NAMLibraryPayload {
  schemaVersion?: number;
  installed?: NAMInstalledModel[];
  [key: string]: unknown;
}

export interface NAMLibraryInfo {
  rootPath: string;
  libraryPath: string;
  catalogJsonPath: string;
  manifestPath: string;
}

export interface NAMInstallResult {
  success: boolean;
  error?: string;
  record?: NAMInstalledModel;
}

export interface NAMInstallOptions {
  mode?: "preview" | "library";
  [key: string]: unknown;
}

export interface NAMLibraryActionResult {
  success: boolean;
  error?: string;
  record?: NAMInstalledModel;
  removed?: number;
  deletedFile?: boolean;
  deleteSkipped?: boolean;
  deleteFailed?: boolean;
  cleaned?: number;
  [key: string]: unknown;
}

export interface NAMAssetInspectionResult {
  success: boolean;
  exists: boolean;
  error?: string;
  path?: string;
  fileName?: string;
  extension?: string;
  checksum?: string;
  assetId?: string;
  fileSizeBytes?: number;
}

export interface NAMAssetSearchResult {
  success: boolean;
  error?: string;
  foundPath?: string;
  matchReason?: "checksum" | "filename-and-size" | "filename" | string;
  checkedFiles?: number;
  truncated?: boolean;
  ambiguous?: boolean;
}

export interface TONE3000NAMSearchOptions {
  collection?: "favorited" | "created" | "downloaded";
  requestOwner?: string;
  requestId?: string;
  query?: string;
  page?: number;
  page_size?: number;
  pageSize?: number;
  sort?: "best-match" | "newest" | "oldest" | "trending" | "downloads-all-time" | string;
  gears?: string;
  format?: "nam" | "ir" | string;
  platform?: "nam" | string;
  architecture?: "all" | "a1" | "a2" | "1" | "2" | "custom" | string;
  includeModels?: boolean;
  model_page_size?: number;
  modelPageSize?: number;
  [key: string]: unknown;
}

export interface TONE3000ToneDetailResult {
  success: boolean;
  error?: string;
  statusCode?: number;
  tone?: NAMCatalogTone;
  models?: NAMCatalogModel[];
  errors?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface TONE3000AuthRequestResult {
  success: boolean;
  error?: string;
  authUrl?: string;
  state?: string;
  redirectUri?: string;
  clientId?: string;
  statusCode?: number;
  [key: string]: unknown;
}

export interface TONE3000AuthFlowOptions {
  clientId?: string;
  redirectUri?: string;
  prompt?: string;
  format?: "nam" | "ir";
  gears?: string;
  architecture?: string;
  toneId?: string;
  loginHint?: string;
  timeoutMs?: number;
  [key: string]: unknown;
}

export interface TONE3000AuthFlowResult {
  success: boolean;
  selectionCanceled?: boolean;
  status: "opened_browser" | "connected" | "failed" | "canceled" | string;
  error?: string;
  authUrl?: string;
  toneId?: string;
  clientId?: string;
  defaultRedirectUri?: string;
  configuredClientId?: boolean;
  fallbackRequired?: boolean;
  expiresAtMs?: number;
  hasRefreshToken?: boolean;
  authenticated?: boolean;
  statusCode?: number;
  [key: string]: unknown;
}

export interface TONE3000AuthStatus {
  success: boolean;
  authenticated: boolean;
  expired?: boolean;
  expiresAtMs?: number;
  clientId?: string;
  hasRefreshToken?: boolean;
  configuredClientId?: boolean;
  defaultRedirectUri?: string;
  authFlowActive?: boolean;
  integrationState?: "authenticated" | "expired" | "configured_unauthenticated" | "client_id_required" | string;
  authenticatedQAReady?: boolean;
  authenticatedQANote?: string;
  oauthRedirectUri?: string;
  oauthProvider?: string;
  secureTokenStorage?: string;
  error?: string;
  [key: string]: unknown;
}

export interface TONE3000User {
  id?: number;
  username: string;
  avatar_url?: string | null;
  url?: string;
}

export interface TONE3000AuthResult {
  success: boolean;
  error?: string;
  clientId?: string;
  expiresAtMs?: number;
  hasRefreshToken?: boolean;
  statusCode?: number;
  authenticated?: boolean;
  oauthError?: string;
  [key: string]: unknown;
}

export interface TONE3000AuthenticatedQAResult {
  success: boolean;
  status: "pass" | "fail" | "not_run" | string;
  provider?: string;
  checkedAt?: string;
  authenticatedQAReady?: boolean;
  integrationState?: string;
  statusCode?: number;
  returnedToneCount?: number;
  error?: string;
}

// Pitch Corrector graphical mode types
export interface PitchNoteData {
  id: string;
  startTime: number;
  endTime: number;
  effectiveStartTime?: number; // note body + rendered shoulder span, clip-relative seconds
  effectiveEndTime?: number;   // note body + rendered shoulder span, clip-relative seconds
  detectedPitch: number;      // MIDI note (fractional)
  correctedPitch: number;     // MIDI note (fractional)
  driftCorrectionAmount: number; // 0-1
  vibratoDepth: number;       // multiplier
  vibratoRate: number;        // Hz, 0 = original
  transitionIn: number;       // ms
  transitionOut: number;      // ms
  formantShift: number;       // semitones
  gain: number;               // dB
  voiced: boolean;            // true = pitched vocal, false = unvoiced (sibilant/breath)
  wordGroupId?: string;       // editable word/phrase group; fragments in the same group move together
  entryBoundaryKind?: "unknown" | "hard_word_like" | "soft_legato" | "internal_bend" | "internal_vibrato" | string;
  exitBoundaryKind?: "unknown" | "hard_word_like" | "soft_legato" | "internal_bend" | "internal_vibrato" | string;
  entryBoundaryReason?: string;
  exitBoundaryReason?: string;
  entryBoundaryScore?: number;
  exitBoundaryScore?: number;
  pitchDrift: number[];       // per-frame deviation from note center
}

export interface PitchBoundaryCandidateData {
  id: string;
  sourceNoteId?: string;
  time: number;
  kind: "unknown" | "hard_word_like" | "soft_legato" | "internal_bend" | "internal_vibrato" | string;
  reason?: string;
  score?: number;
  destructiveSplitAllowed?: boolean;
}

export interface PitchContourData {
  clipId: string;
  sampleRate: number;
  hopSize: number;
  frames: {
    times: number[];
    midi: number[];
    confidence: number[];
    rms: number[];
    voiced: boolean[];
  };
  notes: PitchNoteData[];
  boundaryCandidates?: PitchBoundaryCandidateData[];
}

export interface ClipPitchPreviewPayload {
  pitchSegments: {
    startTime: number;
    endTime: number;
    pitchRatio: number;
  }[];
  globalFormantSemitones?: number;
  previewStartSec?: number;
  previewEndSec?: number;
  allowReplacingCorrectedSource?: boolean;
}

export type PitchCorrectionRenderMode = "single" | "preview_segment" | "full_clip_hq" | "note_hq";
export type PitchRegressionJobType = "render" | "analysis" | "scrub" | "export" | "clean_export" | "audition" | "automation_editor_flush" | "automation_audio";

export interface PitchScrubPreviewStatus {
  active: boolean;
  releasePending?: boolean;
  audible?: boolean;
  previewArmed?: boolean;
  firstCallbackServiced?: boolean;
  firstDragAudible?: boolean;
  trackId?: string;
  clipId?: string;
  pitchRatio?: number;
  basePitchHz?: number;
  currentGain?: number;
  targetGain?: number;
  repeatStability?: number;
  lastPeak?: number;
  loopDurationMs?: number;
  lastRenderWallTimeMs?: number;
  mixedCallbackCount?: number;
  mixedSampleCount?: number;
  renderMethod?: string;
}

export interface PitchPreviewRoutingStatus {
  scrubPreviewActive: boolean;
  clipLivePreviewActive: boolean;
  renderedSegmentActive: boolean;
  correctedSourceActive: boolean;
  monitorMode: "none" | "scrub" | "clip_live_preview" | "rendered_segment" | "corrected_source" | string;
}

export interface PitchPlaybackRouteTraceEntry {
  blockIndex?: number;
  projectTimeSec?: number;
  sourceType?: "none" | "original" | "corrected_source" | "rendered_segment" | string;
  audioFile?: string;
  clipTimeSec?: number;
  playbackOffsetSec?: number;
  renderedSegmentActiveAtTime?: boolean;
  correctedSourceActiveAtTime?: boolean;
}

export interface PitchRegressionJob {
  jobType?: PitchRegressionJobType;
  projectFixturePath?: string;
  sourceAudioPath: string;
  referenceAudioPath?: string;
  trackId?: string;
  clipId: string;
  renderMode?: PitchCorrectionRenderMode;
  globalFormantSemitones?: number;
  targetShiftSemitones?: number | null;
  notes?: PitchNoteData[];
  frames?: PitchContourData["frames"];
  windowStartSec?: number;
  windowEndSec?: number;
  noteBodyStartSec?: number;
  noteBodyEndSec?: number;
  entryWindowSec?: number;
  exitWindowSec?: number;
  neighborWindowSec?: number;
  analysisOffsetSec?: number;
  analysisDurationSec?: number;
  expectedNotes?: PitchNoteData[];
  scrubUpdatePitchRatio?: number;
  scrubWaitMs?: number;
  scrubRepeatCount?: number;
  scrubTransportCycle?: boolean;
  scrubSelectionChange?: boolean;
  exportOutputPath?: string;
  auditionStartSec?: number;
  auditionDurationSec?: number;
  auditionPlaybackOutputPath?: string;
  auditionExportOutputPath?: string;
  automationAudioRepeatOnly?: boolean;
  automationAudioPlaybackWarmupSeconds?: number;
  automationAudioExportStartSeconds?: number;
  resultJsonPath: string;
  label?: string;
}

export interface PitchAuditionCaptureResult {
  success: boolean;
  trackId?: string;
  clipId?: string;
  filePath?: string;
  startSec?: number;
  durationSec?: number;
  sampleRate?: number;
  peak?: number;
  rms?: number;
  source?: string;
  offlineRenderMode?: boolean;
  routeTrace?: PitchPlaybackRouteTraceEntry[];
  error?: string;
}

export interface PitchAppFinalParityReport {
  parityPassed?: boolean;
  residualRelativeDb?: number | null;
  entryResidualRelativeDb?: number | null;
  shortRmsEnvelopeCorrelation?: number | null;
  activeStartDeltaMs?: number | null;
  bakedContextPath?: string;
  appPlaybackContextPath?: string;
  [key: string]: unknown;
}

export interface PitchAppFinalCaptureResult {
  success: boolean;
  trackId?: string;
  clipId?: string;
  capture?: PitchAuditionCaptureResult;
  livePlaybackCapture?: PitchAuditionCaptureResult;
  offlineRenderCapture?: PitchAuditionCaptureResult;
  bakedCorrectedCapture?: PitchAuditionCaptureResult;
  bakedCorrectedPath?: string;
  livePlaybackPath?: string;
  offlineRenderPath?: string;
  comparisonReportPath?: string;
  bakedVsLiveParityReport?: PitchAppFinalParityReport;
  bakedVsOfflineParityReport?: PitchAppFinalParityReport;
  liveVsOfflineParityReport?: PitchAppFinalParityReport;
  routeBefore?: PitchPreviewRoutingStatus;
  routeAfter?: PitchPreviewRoutingStatus;
  routeReportPath?: string;
  routeReportWritten?: boolean;
  capturedAt?: string;
  metadata?: unknown;
}

export interface PitchRegressionResult {
  success: boolean;
  automationEditorChecks?: Array<{ name: string; pass: boolean; detail?: unknown }>;
  automationAudioArtifacts?: Record<string, string>;
  jobType?: PitchRegressionJobType;
  outputFile?: string;
  pitchCorrectionOutputFile?: string;
  exportOutputFile?: string;
  auditionPlaybackOutputFile?: string;
  auditionExportOutputFile?: string;
  auditionStartSec?: number;
  auditionDurationSec?: number;
  auditionCapture?: PitchAuditionCaptureResult;
  appFinalCapture?: PitchAppFinalCaptureResult;
  appFinalBakedCapture?: PitchAuditionCaptureResult;
  appFinalParityReport?: PitchAppFinalParityReport;
  appFinalRouteReportPath?: string;
  appFinalBakedContextPath?: string;
  appFinalPlaybackContextPath?: string;
  appFinalParityReportPath?: string;
  clipId?: string;
  requestId?: string;
  renderMode?: PitchCorrectionRenderMode;
  targetShiftSemitones?: number | null;
  actualRequestedShiftSemitones?: number | null;
  requestedShiftErrorCents?: number | null;
  referenceVsOriginalCents?: number | null;
  chromaticSnapBypassed?: boolean;
  postApplyRouteStatus?: PitchPreviewRoutingStatus;
  requestedRendererBranch?: string;
  actualRendererBranch?: string;
  pitchOnlyRecoveryPath?: string;
  pitchOnlyNeutralFormantUsed?: boolean;
  processingMode?: string;
  formantCurveUsed?: boolean;
  explicitFormantRequested?: boolean;
  pitchOnlyFormantSuppressed?: boolean;
  usedFallback?: boolean;
  fallbackReason?: string;
  hardFailReason?: string;
  pitchRenderStrategy?: string;
  pitchRenderProductPath?: string;
  pitchRenderBackendId?: string;
  pitchRenderBackendVersion?: string;
  pitchRenderBackendFailureCode?: string;
  pitchRenderBackendCapabilities?: unknown;
  pitchRenderBackendDiagnostics?: unknown;
  pitchRenderCommitPolicy?: string;
  pitchRenderDryProtectedSamples?: number;
  pitchRenderContextDurationSec?: number;
  pitchRenderCommitDurationSec?: number;
  pitchRenderJobStartDelayMs?: number;
  pitchRenderDirection?: string;
  downshiftFormantGuardUsed?: boolean;
  downshiftFormantGuardAlpha?: number;
  noteHqEffectiveStartSec?: number;
  noteHqEffectiveEndSec?: number;
  noteHqContextStartSec?: number;
  noteHqContextEndSec?: number;
  noteHqAudibleCommitStartSec?: number;
  noteHqAudibleCommitEndSec?: number;
  noteHqPreBodyDryProtectedSamples?: number;
  noteHqEntryInsideBodyFadeMs?: number;
  noteHqExitLeadInMs?: number;
  noteHqEntryBridgeStartSec?: number;
  noteHqEntryBridgeEndSec?: number;
  noteHqEntryBridgeWetLagMs?: number;
  noteHqEntryBridgeEnvelopeGainDb?: number;
  noteHqEntryBridgeUsed?: boolean;
  noteHqEntryTransientDryPreservedMs?: number;
  pitchOnlyEntrySimpleHandoffUsed?: boolean;
  pitchOnlyEntrySafeHandoffUsed?: boolean;
  pitchOnlyEntryDryHoldMs?: number;
  pitchOnlyEntrySafeBridgeMs?: number;
  pitchOnlyEntryWetAlignmentMs?: number;
  pitchOnlyEntryWetGainDb?: number;
  pitchOnlyEntryWetVsDryRmsDb?: number;
  pitchOnlyEntryEqualPowerBlendUsed?: boolean;
  pitchOnlyEntryRmsContinuityUsed?: boolean;
  pitchOnlyEntryRmsContinuityGainDb?: number;
  pitchOnlyEntryRmsContinuityMs?: number;
  pitchOnlyEntryPhaseSafeUsed?: boolean;
  pitchOnlyEntryWetAlignmentAccepted?: boolean;
  pitchOnlyEntryFirstCycleCorrelation?: number;
  pitchOnlyEntryZeroCrossOffsetMs?: number;
  pitchOnlyEntryBridgeGainRampDb?: number;
  pitchOnlyDownshiftCoreEnvelopePassUsed?: boolean;
  pitchOnlyDownshiftCoreRmsTrimDb?: number;
  pitchOnlyDownshiftCoreEnvelopeMaxDb?: number;
  pitchOnlyDownshiftCoreEnvelopeFrames?: number;
  pitchOnlyEntryWetLagMs?: number;
  pitchOnlyEntryBridgeDurationMs?: number;
  pitchOnlyExitDryRestoreUsed?: boolean;
  pitchOnlyExitDryRestoreStartSec?: number;
  pitchOnlyExitDryRestoreEndSec?: number;
  noteHqEntryBoundaryKind?: string;
  noteHqExitBoundaryKind?: string;
  noteHqEntryBoundaryScore?: number;
  noteHqExitBoundaryScore?: number;
  noteHqRendererEntryBoundaryKind?: string;
  noteHqRendererExitBoundaryKind?: string;
  noteHqEditIslandCount?: number;
  noteHqEditedNoteCount?: number;
  noteHqEntryPitchHandoffUsed?: boolean;
  noteHqEntryPitchHandoffStartSec?: number;
  noteHqEntryPitchHandoffEndSec?: number;
  noteHqEntryPitchHandoffPreMs?: number;
  noteHqEntryPitchHandoffBodyMs?: number;
  noteHqEntryPitchSlopeJumpStPerSec?: number;
  noteHqEntryPitchAccelerationLimited?: boolean;
  phraseHqRenderUsed?: boolean;
  phraseHqExpandedToFullClip?: boolean;
  phraseHqStartSec?: number;
  phraseHqEndSec?: number;
  bridgeUsed?: boolean;
  bridgeFallbackUsed?: boolean;
  bridgeStartSec?: number;
  bridgeLengthMs?: number;
  bridgeAlignmentLagSamples?: number;
  bridgeCorrelationScore?: number;
  bridgeGainDeltaDb?: number;
  bodyReplacementUsed?: boolean;
  bodyReplacementFallbackUsed?: boolean;
  entryLockStartSec?: number;
  entryLockLengthMs?: number;
  exitLockStartSec?: number;
  renderedBodyStartSec?: number;
  renderedBodyEndSec?: number;
  islandNativeUsed?: boolean;
  islandNativeFallbackUsed?: boolean;
  islandRenderStartSec?: number;
  islandRenderEndSec?: number;
  transientMaskPeak?: number;
  voicedCoreMaskPeak?: number;
  hpssUsed?: boolean;
  hpssFallbackUsed?: boolean;
  harmonicMaskPeak?: number;
  aperiodicMaskPeak?: number;
  spectralEnvelopeCorrectionUsed?: boolean;
  pitchOnlyCoreTimbreCorrectionUsed?: boolean;
  pitchOnlyCoreEnvelopeMix?: number;
  pitchOnlyCoreRmsTrimDb?: number;
  pitchOnlyCoreEnvelopeLifter?: number;
  pitchOnlyEntryTimbreCorrectionUsed?: boolean;
  pitchOnlyEntryRmsTrimDb?: number;
  pitchOnlyEntryTiltDb?: number;
  pitchOnlyEntryHandoffUsed?: boolean;
  pitchOnlyExitHandoffUsed?: boolean;
  vocalSourceFilterUsed?: boolean;
  vocalSourceFilterVoicedCoverage?: number;
  vocalSourceFilterResidualMix?: number;
  vocalSourceFilterFallbackUsed?: boolean;
  vocalSourceFilterFallbackReason?: string;
  vocalSourceFilterEntryDryMs?: number;
  vocalSourceFilterExitDryMs?: number;
  wsolaUsed?: boolean;
  wsolaFallbackUsed?: boolean;
  wsolaEntryLagSamples?: number;
  wsolaExitLagSamples?: number;
  wsolaCorrelationScore?: number;
  phaseLockUsed?: boolean;
  phaseLockFallbackUsed?: boolean;
  phaseAlignedEntry?: boolean;
  phaseAlignedExit?: boolean;
  phasePeakCount?: number;
  transitionHqUsed?: boolean;
  transitionHqFallbackUsed?: boolean;
  transitionStartSec?: number;
  transitionEndSec?: number;
  transitionTransientPeak?: number;
  transitionVoicedCorePeak?: number;
  transitionResidualPeak?: number;
  transitionEnvelopeCorrectionUsed?: boolean;
  engineV2Used?: boolean;
  engineV2FallbackUsed?: boolean;
  engineV2TransitionCount?: number;
  engineV2TransitionStartSec?: number;
  engineV2TransitionEndSec?: number;
  engineV2HarmonicSupportPeak?: number;
  engineV2ResidualSupportPeak?: number;
  engineV2EnvelopeSupportPeak?: number;
  transientBypassUsed?: boolean;
  residualCarryUsed?: boolean;
  cepstralCutoffUsed?: number;
  fftSizeUsed?: number;
  hopSizeUsed?: number;
  immediateLeftNeighborUsed?: boolean;
  immediateRightNeighborUsed?: boolean;
  leftNeighborSamplesRendered?: number;
  rightNeighborSamplesRendered?: number;
  leftNeighborSmoothMs?: number;
  rightNeighborSmoothMs?: number;
  nonImmediateNeighborTouched?: boolean;
  entryAlignmentOffsetMs?: number;
  exitAlignmentOffsetMs?: number;
  firstVoicedCyclesEntryUsed?: boolean;
  firstVoicedCyclesExitUsed?: boolean;
  v3TransitionPairUsed?: boolean;
  v3ContinuousRenderUsed?: boolean;
  v3EntryAnchorMs?: number;
  v3ExitAnchorMs?: number;
  v3FirstCyclesEntryCount?: number;
  v3FirstCyclesExitCount?: number;
  v3ShellDurationMs?: number;
  v3BodyDurationMs?: number;
  v3ResidualMix?: number;
  v3FormantMode?: string;
  v3NeighborLeftOverlapMs?: number;
  v3NeighborRightOverlapMs?: number;
  elapsedMs?: number;
  outputDurationSec?: number;
  error?: string;
  comparison?: unknown;
  sourceAudioPath?: string;
  referenceAudioPath?: string;
  windowStartSec?: number;
  windowEndSec?: number;
  noteBodyStartSec?: number;
  noteBodyEndSec?: number;
  entryWindowSec?: number;
  exitWindowSec?: number;
  neighborWindowSec?: number;
  previewCoverageStartSec?: number;
  previewCoverageEndSec?: number;
  candidateCoverageStartSec?: number;
  candidateCoverageEndSec?: number;
  label?: string;
  analysisSummary?: unknown;
  analysisResult?: PitchContourData;
  scrubPreviewAudible?: boolean;
  scrubPreviewStartLatencyMs?: number | null;
  scrubPreviewStopLatencyMs?: number | null;
  scrubPreviewMixedCallbackCount?: number;
  scrubPreviewMixedSampleCount?: number;
  scrubPreviewLastPeak?: number | null;
  scrubPreviewFirstDragAudible?: boolean;
  scrubPreviewRepeatStability?: number | null;
  scrubPreviewScenarioCount?: number;
  scrubPreviewScenarioPassCount?: number;
  scrubPreviewRepeatedDragAudible?: boolean;
  scrubPreviewAfterTransportCycleAudible?: boolean;
  scrubPreviewSelectionChangeAudible?: boolean;
  scrubPreviewSelectionChangeRequested?: boolean;
  scrubPreviewInputNoteCount?: number;
  scrubPreviewContourNoteCount?: number;
  scrubPreviewAlternateNoteFound?: boolean;
  scrubPreviewScenarioNames?: string[];
  scrubPreviewScenarioResults?: Array<{
    name: string;
    audible: boolean;
    firstDragAudible?: boolean;
    startLatencyMs?: number | null;
    stopLatencyMs?: number | null;
    repeatStability?: number | null;
    lastPeak?: number | null;
  }>;
  scrubPreviewStatus?: PitchScrubPreviewStatus;
}

export interface PitchCorrectionCompletionData extends PitchRegressionResult {
  clipId: string;
  success: boolean;
  restored?: boolean;
  cancelled?: boolean;
  swapDeferred?: boolean;
}

// Polyphonic pitch detection types (Phase 6)
export interface PolyNoteData {
  id: string;
  startTime: number;
  endTime: number;
  midiPitch: number;          // integer MIDI note (21-108)
  confidence: number;         // 0-1
  velocity: number;           // 0-1
  correctedPitch: number;     // user-edited (initially = midiPitch)
  formantShift: number;       // semitones
  gain: number;               // dB
}

// Unified note type — superset of mono PitchNoteData + poly PolyNoteData
// Used internally by the pitch editor store so canvas/inspector code works with one type.
export interface UnifiedNoteData extends PitchNoteData {
  confidence: number;         // 0-1 (mono: from YIN, poly: from Basic-Pitch)
  velocity: number;           // 0-1 (poly only, mono defaults to 1)
  isPoly: boolean;            // true if from polyphonic analysis
}

/** Convert a PolyNoteData to UnifiedNoteData (fills in mono-style defaults) */
export function polyToUnified(n: PolyNoteData): UnifiedNoteData {
  return {
    id: n.id,
    startTime: n.startTime,
    endTime: n.endTime,
    detectedPitch: n.midiPitch,
    correctedPitch: n.correctedPitch,
    driftCorrectionAmount: 0,
    vibratoDepth: 1,
    vibratoRate: 0,
    transitionIn: 0,
    transitionOut: 0,
    formantShift: n.formantShift,
    gain: n.gain,
    voiced: true,
    pitchDrift: [],
    confidence: n.confidence,
    velocity: n.velocity,
    isPoly: true,
  };
}

/** Convert a PitchNoteData to UnifiedNoteData (fills in poly-style defaults) */
export function monoToUnified(n: PitchNoteData, confidence?: number): UnifiedNoteData {
  return {
    ...n,
    confidence: confidence ?? 0.9,
    velocity: 1,
    isPoly: false,
  };
}

export interface PolyAnalysisResult {
  clipId: string;
  sampleRate: number;
  hopSize: number;
  pitchSalience: number[][];  // downsampled for visualization
  salienceDownsampleFactor: number;
  notes: PolyNoteData[];
  error?: string;
}

export interface StemSeparationResult {
  success: boolean;
  error?: string;
  stems?: Array<{
    name: string;      // "Drums", "Bass", "Other", "Vocals"
    filePath: string;
  }>;
}

export interface StemSepProgress {
  requestId?: string;
  state: "idle" | "loading" | "analyzing" | "writing" | "done" | "error";
  progress: number;
  stemFiles?: Array<{ name: string; filePath: string }>;
  error?: string;
  backend?: "cuda" | "rocm" | "xpu" | "directml" | "coreml" | "mps" | "cpu";
  accelerationMode?: "auto" | "cpu-only";
  threadCap?: number;
  fallbackReason?: string;
  resources?: AIResourceState;
  diagnostics?: {
    phase?: string;
    memoryPlan?: { backend: string; chunk_duration: number; memory_mode?: "whole" | "sections" | "streaming"; reason: string; estimated_host_bytes?: number | null; estimated_gpu_bytes?: number | null };
    performancePolicy?: { requested: string; profile: string; precision: string; reason: string };
    executionDetails?: { deviceReceipt?: { cudaDeviceName?: string; parameterBytesByDevice?: Record<string, number> } };
    telemetry?: { elapsedSeconds: number; peakRssBytes: number | null; stages: Record<string, { seconds: number; calls: number }> };
  };
}

export interface AIResourceState {
  owner: "idle" | "generation" | "separation" | "installation" | "releasing-idle-memory" | "assistant";
  jobToken: number;
  generationWorkerWarm: boolean;
  lastMeasurements?: Record<string, unknown>;
}

export interface ActiveRecordingMIDIPreviewRequest {
  trackId: string;
  generation: number;
  knownEventCount: number;
}

export interface ActiveRecordingMIDIPreviewActiveNote {
  note: number;
  startTimestamp: number;
}

export interface ActiveRecordingMIDIPreviewResponse {
  trackId: string;
  generation: number;
  recordingStartTime: number;
  totalEventCount: number;
  deltaEvents: Array<{
    timestamp: number;
    type: string;
    note?: number;
    velocity?: number;
    channel?: number;
  }>;
  activeNotes: ActiveRecordingMIDIPreviewActiveNote[];
}

export interface TrackMIDINoteActivity {
  note: number;
  channel: number;
  velocity: number;
  active: boolean;
  ageMs: number;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SecondaryWindowLifecycleState =
  | "idle"
  | "creating"
  | "readyHidden"
  | "visible"
  | "closing"
  | "retired";

export interface MixerWindowState {
  isOpen: boolean;
  state?: SecondaryWindowLifecycleState;
  sessionId?: string;
}

export interface SecondaryWindowReadyEvent {
  role: "mixer" | "midiEditor" | "pluginEditor";
  sessionId?: string;
  detail?: string;
  startupState?: string;
}

export interface MixerUISnapshotEnvelope<T = any> {
  originWindowId: string;
  revision: number;
  payload: T;
}

export type AiFeatureId = "stemSeparation" | "audioGeneration";

export interface AiFeatureStatus {
  id: AiFeatureId;
  label: string;
  selected?: boolean;
  requested?: boolean;
  installed?: boolean;
  ready?: boolean;
  compatible?: boolean;
  blocked?: boolean;
  blockReason?: string;
  message?: string;
  requiresGpu?: boolean;
  minSystemRamMb?: number;
  minGpuMemoryMb?: number;
  supportedGpuBackends?: string[];
  detectedGpuBackend?: string;
}

export interface AIGenerationPreflight {
  directInt8?: boolean;
  directOriginal?: boolean;
  status: "ready" | "warning" | "blocked" | "unavailable";
  loading?: boolean;
  offline?: boolean;
  checkedAt?: number;
  deviceName?: string;
  precision?: string;
  placement?: string;
  estimateBasis?: string;
  memory: { label: string; availableBytes: number | null; requiredBytes: number | null; shortfallBytes: number | null }[];
  notes: string[];
}

export interface AiHardwareStatus {
  schemaVersion?: number;
  platform?: string;
  architecture?: string;
  systemRamMb?: number;
  systemRamGb?: number;
  gpuBackend?: "cuda" | "rocm" | "directml" | "mps" | "none" | string;
  gpuName?: string;
  gpuArchitecture?: string;
  gpuMemoryMb?: number;
  gpuMemoryGb?: number;
  gpuMemoryDetected?: boolean;
  audioGenerationGpuSupported?: boolean;
  requirements?: Record<AiFeatureId, {
    minSystemRamMb?: number;
    minGpuMemoryMb?: number;
    supportedGpuBackends?: string[];
  }>;
}

export interface AiMusicModelStatus {
  optimizations?: { compile?: { ready: boolean; runtimePath?: string } };
  variants?: { int8?: { installed: boolean; ready: boolean; runtimeReady?: boolean; modelPath?: string } };
  id: AiMusicModelId;
  label?: string;
  installed: boolean;
  ready: boolean;
  compatible?: boolean;
  blocked?: boolean;
  blockReason?: string;
  message?: string;
  modelPath?: string | null;
  runtimePath?: string | null;
  attribution?: string;
  licenseAccepted?: boolean;
  runtimeReady?: boolean;
  runtimeUpdateAvailable?: boolean;
  runtimeState?: "checking" | "ready" | "missing" | "incompatible" | "incomplete" | "unsupported" | "error";
  runtimeMessage?: string;
  modelReady?: boolean;
  missingFiles?: string[];
}

interface SetupDestination {
  path: string;
  freeBytes?: number;
}

export interface AiToolsStatus {
  storage?: {
    checkedAt: number;
    models: SetupDestination;
    ace: SetupDestination;
    runtime: SetupDestination;
    diffusers: SetupDestination;
  };
  resources?: AIResourceState;
    state:
      | "idle"
      | "installing"
      | "checking"
      | "fetching_runtime_manifest"
      | "downloading_runtime"
      | "verifying_runtime_archive"
      | "extracting_runtime"
      | "verifying_base_runtime"
      | "installing_backend"
      | "creating_venv"
      | "verifying_runtime"
      | "probing_runtime"
      | "downloading_model"
      | "pythonMissing"
      | "runtimeMissing"
      | "modelMissing"
      | "ready"
      | "error"
    | "cancelled";
  progress: number;
  stepIndex?: number;
  stepCount?: number;
  elapsedMs?: number;
  bytesDownloaded?: number;
  bytesCached?: number;
  setupProgressVersion?: number;
  bytesTotal?: number;
  available: boolean;
  installerAvailable: boolean;
  pythonDetected: boolean;
    scriptAvailable: boolean;
    runtimeInstalled: boolean;
    modelInstalled: boolean;
     installInProgress: boolean;
     requiresExternalPython: boolean;
     isLargeDownload?: boolean;
     message?: string;
     error?: string;
     errorCode?: string;
     statusWarning?: string;
     statusWarningCode?: string;
     detailLogPath?: string;
     helpUrl?: string;
     installSource?: "downloadedRuntime" | "externalPython" | "none";
     buildRuntimeMode?: "downloaded-runtime" | "unbundled-dev";
     stepLabel?: string;
     downloadHint?: string;
     supportedBackends?: string[];
     activityLines?: string[];
     selectedBackend?: "cuda" | "rocm" | "directml" | "coreml" | "mps" | "cpu";
    runtimeVersion?: string;
    modelVersion?: string;
    verificationMode?: "in-process" | "subprocess";
    runtimeCandidate?: string;
    backendRequested?: "cuda" | "rocm" | "directml" | "coreml" | "mps" | "cpu";
    installSessionId?: string;
    lastPhase?: string;
    terminalReason?: string;
    fallbackAttempted?: boolean;
  restartRequired?: boolean;
  aceStepVersion?: string | null;
  musicGenerationReady?: boolean;
  musicGenerationLayoutValid?: boolean;
  musicGenerationModelId?: string | null;
  musicGenerationModelRepoId?: string | null;
  musicGenerationSharedRepoId?: string | null;
  musicGenerationCheckpointRoot?: string | null;
  musicGenerationStatusMessage?: string;
  musicGenerationFailureCode?: string;
  musicGenerationPerformanceReady?: boolean;
  musicGenerationPerformanceStatusMessage?: string;
  musicGenerationRuntimeProfiles?: Record<string, unknown>;
  musicGenerationAvailableProfiles?: string[];
  musicGenerationUnavailableProfiles?: Array<Record<string, unknown>>;
  musicGenerationDefaultProfile?: string;
  musicGenerationWarmSessionCapable?: boolean;
  musicModels?: Partial<Record<AiMusicModelId, AiMusicModelStatus>>;
  selectedFeatures?: AiFeatureId[];
  requestedFeatures?: AiFeatureId[];
  requestedModelId?: AiMusicModelId;
  requestedModelVariant?: "original" | "int8";
  installedFeatures?: AiFeatureId[];
  requestedFeature?: AiFeatureId;
  hardware?: AiHardwareStatus;
  features?: Partial<Record<AiFeatureId, AiFeatureStatus>>;
}

export interface AIGenerationProgress {
  state:
    | "idle"
    | "loading"
    | "generating"
    | "writing"
    | "done"
    | "error"
    | "cancelled";
  progress: number;
  phase?: string;
  message?: string;
  backend?: string;
  outputFile?: string;
  previewFile?: string;
  modelId?: AiMusicModelId;
  workflowId?: string;
  sourceClipId?: string;
  error?: string;
  elapsedMs?: number;
  heartbeatTs?: number;
  phaseProgress?: number;
  etaMs?: number;
  runMode?: "cold" | "warm";
  runtimeProfile?: string;
  lmModel?: string;
  statusNote?: string;
  generationDetails?: Record<string, unknown>;
  sourceStructureConditioning?: boolean;
  sourcePatternWarning?: string;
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
}

export interface InstallAiToolsResponse {
  started: boolean;
  error?: string;
  message?: string;
  status?: AiToolsStatus;
}

// Both track and clip generation already display statusNote in Show details.
// Keep machine-local execution metadata out of portable track/project fields.
export function withAIExecutionNote(progress: AIGenerationProgress): AIGenerationProgress {
  const execution = progress.generationDetails?.execution;
  if (!execution || typeof execution !== "object" || Array.isArray(execution)) return progress;
  const record = execution as Record<string, unknown>;
  const reason = [record.localQualification, record.fallbackReason]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (!reason || progress.statusNote?.includes(reason)) return progress;
  return { ...progress, statusNote: [progress.statusNote, reason].filter(Boolean).join(" ") };
}

export interface InstallAiToolsOptions {
  prepareOptimization?: "compile";
  repairRuntime?: boolean;
  /** Repair the shared audio generation environment without replacing a model. */
  runtimeOnly?: boolean;
  modelVariant?: "original" | "int8";
  userConfirmedDownload?: boolean;
  selectedFeatures?: AiFeatureId[];
  requestedFeature?: AiFeatureId;
  modelId?: AiMusicModelId;
  stableAudioModelPath?: string;
  huggingFaceToken?: string;
  stableAudioLicenseAccepted?: boolean;
}

export interface ResetAiToolsResponse {
  success: boolean;
  error?: string;
  message?: string;
  status?: AiToolsStatus;
  deletedPaths?: string[];
}

export interface ARAPluginInfo {
  name: string;
  manufacturer: string;
  pluginId: string;
  category: string;
}

export interface ARAStatus {
  active: boolean;
  activeFxIndex: number;
  lastAttemptFxIndex: number;
  lastAttemptComplete: boolean;
  lastAttemptWasARAPlugin: boolean;
  lastAttemptSucceeded: boolean;
  analysisProgress?: number;
  analysisComplete?: boolean;
  analysisRequested?: boolean;
  analysisStarted?: boolean;
  lastAnalysisProgressValue?: number;
  sourceCount?: number;
  playbackRegionCount?: number;
  audioSourceSamplesAccessEnabled?: boolean;
  editorRendererAttached?: boolean;
  playbackRendererAttached?: boolean;
  error?: string;
}

export interface NativeGlobalShortcutEvent {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  source?: string;
}

// Audio device configuration (matches C++ backend response shape)
export type AudioMonitoringMode = "automatic" | "manual" | "direct";

export interface AudioDeviceDraft {
  audioDeviceType: string;
  inputDevice: string;
  outputDevice: string;
  sampleRate: number;
  bufferSize: number;
}

export interface AudioDeviceApplyResult {
  success: boolean;
  error?: string;
  setup: AudioDeviceSetupResponse;
}

export interface AudioDeviceConfig {
  audioDeviceType: string;
  inputDevice: string;
  outputDevice: string;
  sampleRate: number;
  bufferSize: number;
  audioDeviceRunning?: boolean;
  audioDeviceStatus?: "running" | "stopped" | "error";
  inputLatencySamples?: number | null;
  outputLatencySamples?: number | null;
  inputLatencyMs?: number | null;
  outputLatencyMs?: number | null;
  numInputChannels?: number;
  numOutputChannels?: number;
  numActiveInputChannels?: number;
  numActiveOutputChannels?: number;
  inputChannelNames?: string[];
  outputChannelNames?: string[];
  activeInputChannelIndices?: number[];
  activeOutputChannelIndices?: number[];
  channelActivationPolicy?: string;
  forcesAllDeviceChannels?: boolean;
  [key: string]: unknown;
}

export interface AudioDeviceSetupResponse {
  current: AudioDeviceConfig;
  deviceGeneration?: number;
  bufferSizesSampleRate?: number;
  capabilityStatus?: "reported" | "unverified" | "unavailable";
  capabilityMessage?: string;
  error?: string;
  adjustments?: string[];
  availableTypes?: string[];
  inputs?: string[];
  outputs?: string[];
  sampleRates?: number[];
  bufferSizes?: number[];
  inputChannelNames?: string[];
  outputChannelNames?: string[];
  [key: string]: unknown;
}

export interface AudioDeviceControlPanelResult {
  success: boolean;
  opened: boolean;
  restartRequested: boolean;
  deviceName?: string;
  error?: string;
  sampleRate?: number;
  bufferSize?: number;
  [key: string]: unknown;
}

// Diagnostic and testing result types
export interface MidiDiagnosticsReport {
  inputDevices: string[];
  outputDevices: string[];
  openDevices: string[];
  lateEventCount?: number;
  lateMidiEvents?: number;
  maxEventsPerBlock?: number;
  trackCount?: number;
  midiTrackCount?: number;
  instrumentTrackCount?: number;
  scheduledMIDITrackCount?: number;
  scheduledMIDIClipCount?: number;
  scheduledMIDIEventCount?: number;
  tracksWithMidiOutput?: number;
  tracks?: Array<{
    trackId: string;
    trackType: "audio" | "midi" | "instrument" | string;
    scheduledMIDIClipCount?: number;
    scheduledMIDIEventCount?: number;
    lastBuiltMidiEventCount?: number;
    maxBuiltMidiEventCount?: number;
    midiOverflowCount?: number;
    hasInstrument?: boolean;
    instrumentName?: string;
    fallbackInstrumentActive?: boolean;
    fallbackSamplerActive?: boolean;
    fallbackSamplerSamplePath?: string;
    fallbackSamplerSourceType?: "audio" | "soundfont" | string;
    midiInputDevice?: string;
    midiChannel?: number;
    midiOutputDevice?: string;
    muted?: boolean;
    midiOutputMutedSuppressed?: boolean;
    acceptsMidi?: boolean;
    producesMidi?: boolean;
    inputFXCount?: number;
    trackFXCount?: number;
    realtimeFallbackReuseCount?: number;
    monitoring?: boolean;
    recordArmed?: boolean;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface PluginCapabilities {
  success?: boolean;
  pluginFormat?: string;
  format?: string;
  name?: string;
  vendor?: string;
  category?: string;
  numInputChannels?: number;
  numOutputChannels?: number;
  supportsDouble?: boolean;
  supportsDoublePrecision?: boolean;
  isInstrument?: boolean;
  producesMidi?: boolean;
  isMidiEffect?: boolean;
  hasMidiInput?: boolean;
  hasMidiOutput?: boolean;
  hasEditor?: boolean;
  [key: string]: unknown;
}

export interface BenchmarkResults {
  cpuUsage: number;
  callbackDurationMs: number;
  bufferSize: number;
  sampleRate: number;
  trackCount: number;
  [key: string]: unknown;
}

export interface AudioDebugTrackSnapshot {
  trackId: string;
  clipCount: number;
  pluginBusySkipCount?: number;
  midiOverflowCount?: number;
  lastBuiltMidiEventCount?: number;
  maxBuiltMidiEventCount?: number;
  inputFXCount?: number;
  trackFXCount?: number;
  isInstrument?: boolean;
  recordArmed?: boolean;
  inputMonitoring?: boolean;
}

export interface PluginScanFailure {
  format: string;
  path: string;
  reason: string;
}

export interface PluginScanFormatResult {
  format: string;
  candidateCount: number;
  pluginCount: number;
  failedCount: number;
  skippedCount: number;
  paths: string[];
  skipped: PluginScanFailure[];
}

export interface PluginScanReport {
  success: boolean;
  error?: string;
  completionId?: string;
  forceRescan: boolean;
  pluginCount: number;
  candidateCount: number;
  failedCount: number;
  skippedCount: number;
  paths: string[];
  failures: PluginScanFailure[];
  skipped: PluginScanFailure[];
  formats: PluginScanFormatResult[];
  debugLogPath: string;
}

export interface PluginScanConfiguration {
  settingsError?: string;
  settingsPath?: string;
  customPaths: string[];
  effectivePaths: Array<{
    format: string;
    path: string;
    exists: boolean;
    custom: boolean;
  }>;
  supportedFormats: string[];
  blacklistedPlugins: string[];
  unsupportedFormats?: string[];
  contentLibraryNote?: string;
}

export type NAMTunerState =
  | "Idle"
  | "Acquiring"
  | "Tracking"
  | "Holding"
  | "idle"
  | "acquiring"
  | "tracking"
  | "holding";

/** Optional fields keep diagnostics compatible with older native backends. */
export interface AudioTrackExecutionDiagnostics {
  workers?: number;
  mmcssRegisteredWorkers?: number;
  mmcssPriorityWorkers?: number;
  batches?: number;
  completedBatches?: number;
  completedLateBatches?: number;
  hardDeadlineMisses?: number;
  deadlineMisses?: number;
  rejectedBatches?: number;
  callbackJobs?: number;
  workerJobs?: number;
  cancelledJobs?: number;
  workerWakeups?: number;
  workerSpinBatches?: number;
  workerEventSignals?: number;
  workerSpinMicroseconds?: number;
  recoveryGraceMicroseconds?: number;
  wakeStrategy?: string;
  parallelTrackBlocks?: number;
  rejectedTrackJobs?: number;
  quarantinedBlocks?: number;
  physicalCores?: number;
  addedBufferingSamples?: number;
  /** Lifetime callback counter at the most recent failed or skipped track batch. */
  lastFailureCallbackCounter?: number;
}

export interface AudioDebugSnapshot {
  transportPlaying: boolean;
  transportRecording: boolean;
  /** Optional for compatibility with older native backends. */
  offlineRenderActive?: boolean;
  projectTransitionSuspended?: boolean;
  transportPosition: number;
  sampleRate: number;
  blockSize: number;
  playbackClipCount: number;
  activeOutputChannels: number;
  cpuUsage?: number;
  lastCallbackCounter?: number;
  lastAudioCallbackProcessMs?: number;
  maxAudioCallbackProcessMs?: number;
  audioCallbackSessionMaxProcessMs?: number;
  audioCallbackWindowKind?: string;
  audioCallbackWindowSeconds?: number;
  audioCallbackWindowCoverageSeconds?: number;
  audioCallbackWindowIncludesCurrentPartialBucket?: boolean;
  audioCallbackWindowCallbackCount?: number;
  audioCallbackWindowDeadlineMissCount?: number;
  audioCallbackRecentDeadlineMissCount?: number;
  audioCallbackWindowDeadlineMissRatePercent?: number;
  audioCallbackWindowP95Ms?: number;
  audioCallbackWindowP99Ms?: number;
  audioCallbackWindowP99_9Ms?: number;
  audioCallbackWindowMaxMs?: number;
  audioCallbackWindowBudgetMs?: number;
  audioCallbackWindowP95BudgetPercent?: number;
  audioCallbackWindowP99BudgetPercent?: number;
  audioCallbackWindowP99_9BudgetPercent?: number;
  audioCallbackWindowMaxBudgetPercent?: number;
  audioCallbackWindowHistogramBinWidthMs?: number;
  audioCallbackWindowHistogramTrackedMaxMs?: number;
  audioCallbackWindowHistogramOverflowCount?: number;
  audioCallbackStageTelemetryMode?: string;
  audioCallbackStageSampleIntervalCallbacks?: number;
  audioCallbackStageSamplingDutyPercent?: number;
  audioCallbackStageTimings?: Array<{
    name: string;
    definition: string;
    sampleCount: number;
    p95Ms: number;
    p99Ms: number;
    p99_9Ms: number;
    maxMs: number;
    histogramOverflowCount: number;
  }>;
  audioCallbackTimingAvailable?: boolean;
  audioCallbackTimingStatus?: string;
  audioCallbackDeadlineMissCount?: number;
  lifetimeAudioCallbackDeadlineMissCount?: number;
  oversizedAudioCallbackCount?: number;
  audioCallbackArrivalGapCount?: number;
  lastAudioCallbackArrivalGapCounter?: number;
  lastAudioCallbackArrivalGapMs?: number;
  maxAudioCallbackArrivalGapMs?: number;
  audioDeviceStartCount?: number;
  audioDeviceStopCount?: number;
  audioDeviceErrorCount?: number;
  lastAudioDeviceStartWallTimeMs?: number;
  lastAudioDeviceStopWallTimeMs?: number;
  lastAudioDeviceErrorWallTimeMs?: number;
  lastAudioCallbackDeadlineMissCounter?: number;
  audioCallbackDeadlineMissBurstCount?: number;
  lastAudioCallbackDeadlineMissProcessMs?: number;
  lastAudioCallbackDeadlineMissWhileRecording?: boolean;
  /** Legacy combined manager count = driver overloads plus JUCE host deadlines. */
  audioDeviceXRunCount?: number;
  audioDeviceXRunTelemetrySupported?: boolean;
  /** Driver-reported count; negative means unsupported. */
  audioDriverXRunCount?: number;
  audioDriverXRunTelemetrySupported?: boolean;
  /** Derived host count; -1 when a concurrent change prevents a reliable split. */
  audioHostXRunCount?: number;
  audioXRunSplitSnapshotConsistent?: boolean;
  trackExecution?: AudioTrackExecutionDiagnostics;
  audioCallbackTrackBufferResizeCount?: number;
  audioCallbackPitchScrubBufferResizeCount?: number;
  audioCallbackSidechainBufferResizeCount?: number;
  crashBreadcrumbLogPath?: string;
  lastCrashDumpPath?: string;
  midiLastInputFanoutCount?: number;
  midiMaxInputFanoutCount?: number;
  midiMappedParameterUpdateCount?: number;
  spectrumFftPublishCount?: number;
  spectrumFftLockMissCount?: number;
  masterSpectrumAnalyzerActive?: boolean;
  masterSpectrumAnalyzerMode?: string;
  signalChainDiagnosticPeakSampleIntervalCallbacks?: number;
  signalChainDiagnosticPeaksPreserveLastSample?: boolean;
  windowsAudioCallbackMMCSSRequested?: boolean;
  windowsAudioCallbackMMCSSActive?: boolean;
  windowsAudioCallbackMMCSSPriorityApplied?: boolean;
  windowsAudioCallbackMMCSSTaskIndex?: number;
  windowsAudioCallbackMMCSSError?: number;
  windowsAudioCallbackThreadId?: number;
  postTrackPlaybackPeak: number;
  postMonitoringInputPeak: number;
  postMasterFxPeak: number;
  postMonitoringFxPeak: number;
  finalOutputPeak: number;
  tunerFrequencyHz?: number;
  tunerMidiNote?: number;
  tunerNoteName?: string;
  tunerCents?: number;
  tunerConfidence?: number;
  tunerInputLevelDb?: number;
  tunerSignalPresent?: boolean;
  tunerPitchLocked?: boolean;
  tunerUpdateCounter?: number;
  tunerState?: NAMTunerState;
  tunerInstantaneousFrequencyHz?: number;
  tunerAverageFrequencyHz?: number;
  tunerAverageCents?: number;
  tunerPitchAgeMs?: number;
  tunerPitchVarianceCents?: number;
  tunerPitchUpdateCounter?: number;
  tunerAnalysisFrameCounter?: number;
  tunerDroppedFifoSamples?: number;
  tunerSelectedInputChannel?: number;
  tunerTrackId?: string;
  tunerUsesGlobalInput?: boolean;
  tunerInputStartChannel?: number;
  tunerInputChannelCount?: number;
  lastRecordingClipCountReturned: number;
  playbackTracks: AudioDebugTrackSnapshot[];
  [key: string]: unknown;
}

export interface TrackRoutingInfo {
  phaseInverted: boolean;
  stereoWidth: number;
  masterSendEnabled: boolean;
  outputStartChannel: number;
  outputChannelCount: number;
  playbackOffsetMs: number;
  trackChannelCount: number;
  processingChannelCount?: number;
  midiOutputDevice: string;
  midiOutputMergeKeys?: boolean;
  midiOutputPolicyPending?: boolean;
  midiOutputDiagnostics?: { connected: boolean; policyPending: boolean; droppedMessages: number; recoveryCount: number; oversizedMessages: number };
  inputStartChannel: number;
  inputChannelCount: number;
  inputMonitoring: boolean;
  recordArmed: boolean;
  trackType: "audio" | "midi" | "instrument" | string;
}

export interface GuardrailsReport {
  passed: boolean;
  checks: Array<{ name: string; passed: boolean; message?: string }>;
  [key: string]: unknown;
}

export type ClipLauncherSlotState = LauncherSlotState;
export type ClipLauncherState = LauncherNativeState;

// Waveform visualization data type
export interface ChannelPeak {
  min: number;
  max: number;
}

export interface WaveformPeak {
  channels: ChannelPeak[]; // Per-channel peak data
}

export interface MediaFileInfo {
  filePath: string;
  duration: number;
  sampleRate: number;
  numChannels: number;
  format: string;
}

export interface ExternalMediaFile {
  path: string;
  name: string;
  extension?: string;
  size?: number;
}

export interface ExternalMediaDragEvent {
  dragId: string;
  files: ExternalMediaFile[];
  clientX: number;
  clientY: number;
  nativeClientX?: number;
  nativeClientY?: number;
  screenX?: number;
  screenY?: number;
  deviceScaleFactor?: number;
}

export interface WaveformPreviewReadyEvent {
  requestId: string;
  filePath: string;
  duration?: number;
  sampleRate?: number;
  numChannels?: number;
  peaks: WaveformPeak[];
  complete: boolean;
}

export interface MIDIImportTrack {
  name?: string;
  channel?: number;
  events: any[];
}

export interface MIDIImportResult {
  success: boolean;
  tracks: MIDIImportTrack[];
  error?: string;
  numTracks?: number;
  ticksPerQuarterNote?: number;
  sourceTempoInfo?: MIDIExportOptions;
}

export interface ClipTempoPreviewData {
  wavBase64?: string; sampleRate?: number; numChannels?: number; durationSeconds?: number;
  rangeStartSeconds?: number; filePath?: string; sourceOffsetSeconds?: number; clipDurationSeconds?: number; error?: string;
}

export interface ProjectRateCopyResult {
  success: boolean; filePath?: string; originalSourceFilePath?: string; sampleRate?: number;
  duration?: number; numChannels?: number; sourceIdentity?: string; cacheHit?: boolean; quality?: string;
  cancelled?: boolean; error?: string;
}

export interface FinishWindowRequest {
  start: number;
  end: number;
  finish?: number[];
  tracks?: {id:string; db:number; pan:number; strip:number[]}[];
}

export interface ClipTempoAnalysis {
  abstained?: boolean;
  attacks?:number[];
  rival?: number;
  analysisStartSeconds?: number;
  analysisDurationSeconds?: number;
  analyzedDurationSeconds?: number;
  tempoSpreadBpm?: number;
  segments?: Array<{startSeconds: number; durationSeconds: number; rawBpm?:number; bpm: number; confidence: number}>;
  bpm: number;
  confidence: number;
  beatOffsetSeconds: number;
  candidates: Array<{ bpm: number; confidence: number }>;
  source: "audio" | "midi-metadata" | "midi-estimate";
  warning?: string;
  error?: string;
}

export interface MIDIExportOptions {
  tempo: number;
  tempoMarkers: Array<{ time: number; bpm: number }>;
  timeSignature: { numerator: number; denominator: number };
}

function coerceNativeArray<T = any>(value: any): T[] {
  if (Array.isArray(value)) return value as T[];
  if (!value || typeof value !== "object") return [];

  if (typeof value.length === "number") {
    try {
      return Array.from(value as ArrayLike<T>);
    } catch {
      // Fall through to numeric-key object handling.
    }
  }

  const numericKeys = Object.keys(value)
    .filter((key) => /^\d+$/.test(key))
    .sort((a, b) => Number(a) - Number(b));
  return numericKeys.map((key) => value[key] as T);
}

function ensureMIDIFileExtension(filePath: string): string {
  return /\.(mid|midi)$/i.test(filePath) ? filePath : `${filePath}.mid`;
}

// Parse flat peak array from C++: [numChannels, min_ch0_px0, max_ch0_px0, min_ch1_px0, ...]
// into WaveformPeak[] objects.  V8 creates these JS objects orders of magnitude
// faster than C++ DynamicObjects (~84K heap allocs eliminated per 5-min clip).
function parseFlatPeaks(flat: number[]): WaveformPeak[] {
  if (!flat || flat.length < 1) return [];
  const numCh = flat[0];
  const stride = numCh * 2;
  const count = Math.floor((flat.length - 1) / stride);
  const peaks: WaveformPeak[] = new Array(count);
  for (let p = 0; p < count; p++) {
    const base = 1 + p * stride;
    const channels: ChannelPeak[] = new Array(numCh);
    for (let ch = 0; ch < numCh; ch++) {
      channels[ch] = { min: flat[base + ch * 2] || 0, max: flat[base + ch * 2 + 1] || 0 };
    }
    peaks[p] = { channels };
  }
  return peaks;
}

declare global {
  interface Window {
    __JUCE__?: {
      backend: {
        projectTabSession?: (action: string, json: string) => Promise<string | boolean>;
        durableRenderQueue?: (action: string, request: Record<string,unknown>) => Promise<unknown>;
        cancelDurableRender?: () => Promise<boolean>;
        setProjectDocumentContext?: (context: string, suspended: boolean) => Promise<boolean>;
        // Native functions registered via withNativeFunction
        addTrack?: (explicitId?: string, initialType?: string) => Promise<string>;
        removeTrack?: (trackId: string) => Promise<boolean>;
        reorderTrack?: (
          trackId: string,
          newPosition: number,
        ) => Promise<boolean>;
        getAudioDeviceSetup?: () => Promise<AudioDeviceSetupResponse>;
        queryAudioDeviceSetup?: (draft: AudioDeviceDraft) => Promise<AudioDeviceSetupResponse>;
        applyAudioDeviceSetup?: (draft: AudioDeviceDraft) => Promise<AudioDeviceApplyResult>;
        openAudioDeviceControlPanel?: () => Promise<AudioDeviceControlPanelResult>;
        setAudioDeviceSetup?: (config: any) => Promise<boolean | { success: boolean; error?: string }>;
        getNAMRackOversamplingFactor?: () => Promise<2 | 4 | 8>;
        setNAMRackOversamplingFactor?: (factor: 2 | 4 | 8) => Promise<boolean>;
        getAudioMonitoringMode?: () => Promise<AudioMonitoringMode>;
        setAudioMonitoringMode?: (mode: AudioMonitoringMode) => Promise<boolean>;

        // Track Control (Phase 1)
        setTrackRecordArm?: (
          trackId: string,
          armed: boolean,
        ) => Promise<boolean>;
        setTrackInputMonitoring?: (
          trackId: string,
          enabled: boolean,
          monitorAutoOff?: boolean,
        ) => Promise<boolean>;
        setTrackInputChannels?: (
          trackId: string,
          startChannel: number,
          numChannels: number,
        ) => Promise<boolean>;

        // Volume/Pan/Mute/Solo (Phase 1)
        setTrackVolume?: (
          trackId: string,
          volumeDB: number,
        ) => Promise<boolean>;
        setAutomationTrimValue?: (trackId: string, db: number, param?: string) => Promise<boolean>;
        getAutomationTrimValue?: (trackId: string) => Promise<number>;
        setAssistedStrip?: (trackId: string, coefficients: number[]) => Promise<boolean>;
        setTrackPan?: (trackId: string, pan: number) => Promise<boolean>;
        setTrackMute?: (trackId: string, muted: boolean) => Promise<boolean>;
        setTrackSolo?: (trackId: string, soloed: boolean) => Promise<boolean>;
        setTrackSoloSafe?: (trackId: string, safe: boolean) => Promise<boolean>;

        // Transport (Phase 2)
        setTransportPlaying?: (playing: boolean) => Promise<boolean>;
        setTransportRecording?: (recording: boolean) => Promise<boolean>;
        setTransportStateWithToken?: (action: "position" | "playing" | "recording" | "preparedRecording", value: number | boolean, token: string) => Promise<boolean | { success: boolean; parameterEdits?: unknown[] }>;
        acknowledgeAutomationEditorFlush?: (token: string, success: boolean) => Promise<boolean>;
        setTempo?: (bpm: number) => Promise<boolean>;
        getTempo?: () => Promise<number>;
        getTransportPosition?: () => Promise<number>;
        setTransportPosition?: (seconds: number) => Promise<boolean>;

        // Punch In/Out (Phase 3.1)
        setPunchRange?: (startTime: number, endTime: number, enabled: boolean) => Promise<boolean>;
        configureRecordingCycle?: (enabled: boolean, start: number, end: number) => Promise<string>;

        // Record-Safe (Phase 3.3)
        setTrackRecordSafe?: (trackId: string, safe: boolean) => Promise<boolean>;
        getTrackRecordSafe?: (trackId: string) => Promise<boolean>;

        // Metronome & Time Signature (Phase 3)
        setMetronomeEnabled?: (enabled: boolean) => Promise<boolean>;
        setMetronomeVolume?: (volume: number) => Promise<boolean>;
        isMetronomeEnabled?: () => Promise<boolean>;
        setMetronomePracticeEnabled?: (enabled: boolean) => Promise<boolean>;
        controlPracticeTimer?: (action: string, duration: number) => Promise<boolean>;
        getPracticeTimer?: () => Promise<PracticeTimerState>;
        setTimeSignature?: (
          numerator: number,
          denominator: number,
        ) => Promise<boolean>;
        getTimeSignature?: () => Promise<{
          numerator: number;
          denominator: number;
        }>;
        setMetronomeAccentBeats?: (accentBeats: boolean[]) => Promise<boolean>;
        renderMetronomeToFile?: (startTime: number, endTime: number) => Promise<string>;

        // Recording
        getLastCompletedClips?: () => Promise<
          Array<{
            trackId: string;
            filePath: string;
            startTime: number;
            duration: number;
            sourceOffset?: number;
          }>
        >;
        getLastCompletedMIDIClips?: () => Promise<
          Array<{
            trackId: string;
            startTime: number;
            duration: number;
            filePath?: string;
            events: Array<{
              timestamp: number;
              type: string;
              note?: number;
              releaseVelocity?: number;
              velocity?: number;
              controller?: number;
              value?: number;
              channel?: number;
            }>;
          }>
        >;
        getActiveRecordingMIDIPreviews?: (
          requests: ActiveRecordingMIDIPreviewRequest[],
        ) => Promise<ActiveRecordingMIDIPreviewResponse[]>;
        // Live recording waveform - returns peaks for recording in progress
        getRecordingPeaks?: (
          trackId: string,
          samplesPerPixel: number,
          numPixels: number,
          startSample?: number,
        ) => Promise<WaveformPeak[]>;

        // FX Management (Phase 3)
        scanForPlugins?: (forceRescan?: boolean) => Promise<PluginScanReport>;
        getPluginScanConfiguration?: () => Promise<PluginScanConfiguration>;
        addPluginScanPath?: (path: string) => Promise<boolean>;
        removePluginScanPath?: (path: string) => Promise<boolean>;
        retryBlacklistedPlugin?: (path: string) => Promise<boolean>;
        getAvailablePlugins?: () => Promise<any[]>;
        setIsolatedPluginHosting?: (identifier: string, enabled: boolean) => Promise<boolean>;
        addTrackInputFX?: (
          trackId: string,
          pluginPath: string,
          openEditor?: boolean,
        ) => Promise<boolean>;
        addTrackFX?: (trackId: string, pluginPath: string, openEditor?: boolean) => Promise<boolean>;
        openPluginEditor?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
        ) => Promise<boolean>;
        closePluginEditor?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
        ) => Promise<boolean>;
        closeAllPluginWindows?: () => Promise<boolean>;

        // Metering (Phase 4)
        getMeterLevels?: () => Promise<number[]>;
        getMasterLevel?: () => Promise<number>;
        resetMeterClip?: (trackId: string) => Promise<boolean>;

        // Master (Phase 5)
        addMasterFX?: (pluginPath: string) => Promise<boolean>;
        getMasterFX?: () => Promise<any[]>;
        getFXStageState?: (chain: string) => Promise<unknown>;
        getAutomationValueText?: (trackId: string, param: string, value: number) => Promise<string>;
        setFXStageState?: (chain: string, json: string) => Promise<boolean>;
        removeMasterFX?: (fxIndex: number) => Promise<boolean>;
        reorderMasterFX?: (fromIndex: number, toIndex: number) => Promise<boolean>;
        openMasterFXEditor?: (fxIndex: number) => Promise<boolean>;
        setMasterVolume?: (volume: number) => Promise<boolean>;
        setMasterMute?: (muted: boolean) => Promise<boolean>;
        setStudioFinish?: (parameters:number[])=>Promise<boolean>;
        setMasterPan?: (pan: number) => Promise<boolean>;
        getMasterPan?: () => Promise<number>;
        setMasterMono?: (mono: boolean) => Promise<boolean>;
        getMasterMono?: () => Promise<boolean>;

        // Monitoring FX (Phase 2.6)
        addMonitoringFX?: (pluginPath: string) => Promise<boolean>;
        getMonitoringFX?: () => Promise<any[]>;
        removeMonitoringFX?: (fxIndex: number) => Promise<boolean>;
        openMonitoringFXEditor?: (fxIndex: number) => Promise<boolean>;
        bypassMonitoringFX?: (fxIndex: number, bypassed: boolean) => Promise<boolean>;

        // Waveform Visualization
        getWaveformPeaksPacked?: (
          filePath: string,
          samplesPerPixel: number,
          startSample: number,
          numPixels: number,
          sourceRangeStartSample?: number,
          sourceRangeEndSample?: number,
        ) => Promise<unknown>;
        getWaveformPeaks?: (
          filePath: string,
          samplesPerPixel: number,
          startSample: number,
          numPixels: number,
          sourceRangeStartSample?: number,
          sourceRangeEndSample?: number,
        ) => Promise<WaveformPeak[]>;
        getAudioPeakAmplitude?: (
          filePath: string,
          offsetSeconds: number,
          durationSeconds: number,
        ) => Promise<number>;
        refreshWaveformPeaks?: (filePath: string) => Promise<boolean>;

        // Playback clip management
        addPlaybackClip?: (
          trackId: string,
          filePath: string,
          startTime: number,
          duration: number,
          offset: number,
          volumeDB: number,
          fadeIn: number,
          fadeOut: number,
          clipId: string,
          pitchCorrectionSourceFilePath?: string,
          pitchCorrectionSourceOffset?: number,
          fadeInCurve?: number,
          fadeOutCurve?: number,
          expected?: { filePath:string;startTime:number;duration:number;offset:number },
        ) => Promise<boolean>;
        addPlaybackClipsBatch?: (clipsJSON: string) => Promise<boolean>;
        removePlaybackClip?: (
          trackId: string,
          filePath: string,
        ) => Promise<boolean>;
        removePlaybackClipById?: (
          trackId: string,
          clipId: string,
        ) => Promise<boolean>;
        clearPlaybackClips?: () => Promise<boolean>;

        // Automation (Phase 1.1)
        setAutomationPoints?: (trackId: string, parameterId: string, pointsJSON: string) => Promise<boolean>;
        replaceAutomationPointsInRange?: (
          trackId: string,
          parameterId: string,
          startTime: number,
          endTime: number,
          pointsJSON: string,
        ) => Promise<boolean>;
        setAutomationMode?: (trackId: string, parameterId: string, mode: string) => Promise<boolean>;
        getAutomationMode?: (trackId: string, parameterId: string) => Promise<string>;
        clearAutomation?: (trackId: string, parameterId: string) => Promise<boolean>;
        setAutomationPreview?: (trackId: string, parameterId: string, value: number, expectedMeaning: string, expectedReferenceGeneration?: number) => Promise<boolean | { success: boolean; generation: number }>;
        clearAutomationPreviews?: () => Promise<boolean>;
        punchAutomationPreviews?: (trackId: string, generation: number) => Promise<{time:number} | null>;
        setAutomationWriteHold?: (trackId:string,param:string,value:number,start:number,meaning:string,generation:number) => Promise<boolean>;
        clearAutomationWriteHold?: (trackId:string,param:string) => Promise<boolean>;
        getAutomationCurrentValue?: (trackId: string, parameterId: string) => Promise<number | null>;
        beginTouchAutomation?: (trackId: string, parameterId: string) => Promise<boolean>;
        endTouchAutomation?: (trackId: string, parameterId: string) => Promise<boolean>;

        // Tempo Map (Phase 1.2)
        setTempoMarkers?: (markersJSON: string) => Promise<boolean>;
        clearTempoMarkers?: () => Promise<boolean>;

        // FX Chain Management
        getTrackInputFX?: (trackId: string) => Promise<any[]>;
        eqMatch?: (action: string, request: string) => Promise<EQMatchResult>;
        irAudition?: (action: string, request: string) => Promise<IRAuditionResult>;
        irPreparation?: (action: string, id: string) => Promise<IRPreparationStatus | null>;
        eqDraftAudition?: (action: string, request: string) => Promise<EQDraftAuditionResult>;
        reverbResponse?: (action: string, request: string) => Promise<ReverbResponseResult>;
        gainPhaseAlignment?: (action: string, request: string) => Promise<GainPhaseAlignmentResult>;
        getTrackFX?: (trackId: string) => Promise<any[]>;
        removeTrackInputFX?: (
          trackId: string,
          fxIndex: number,
        ) => Promise<boolean>;
        removeTrackFX?: (trackId: string, fxIndex: number) => Promise<boolean>;
        bypassTrackInputFX?: (
          trackId: string,
          fxIndex: number,
          bypassed: boolean,
        ) => Promise<boolean>;
        bypassTrackFX?: (
          trackId: string,
          fxIndex: number,
          bypassed: boolean,
        ) => Promise<boolean>;
        reorderTrackInputFX?: (
          trackId: string,
          fromIndex: number,
          toIndex: number,
        ) => Promise<boolean>;
        reorderTrackFX?: (
          trackId: string,
          fromIndex: number,
          toIndex: number,
        ) => Promise<boolean>;

        // JSFX (JSFX) Management
        addTrackJSFX?: (
          trackId: string,
          scriptPath: string,
          isInputFX?: boolean,
        ) => Promise<boolean>;
        addMasterJSFX?: (scriptPath: string) => Promise<boolean>;
        getJSFXSliders?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
        ) => Promise<any[]>;
        setJSFXSlider?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
          sliderIndex: number,
          value: number,
        ) => Promise<boolean>;
        reloadJSFX?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
        ) => Promise<boolean>;
        getAvailableJSFX?: () => Promise<any[]>;
        openUserEffectsFolder?: () => Promise<boolean>;

        // Built-in FX Presets
        getBuiltInFXPresets?: (pluginName: string) => Promise<any[]>;
        eqPresetLibrary?: (action: string, request: Record<string, unknown>) => Promise<{ success: boolean; error?: string; path?: string; hasStartup?: boolean; state?: { name: string; fullState: string } }>;
        saveBuiltInFXPreset?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
          presetName: string,
          chainType?: BuiltInPluginChain,
        ) => Promise<boolean>;
        loadBuiltInFXPreset?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
          presetName: string,
          chainType?: BuiltInPluginChain,
        ) => Promise<boolean>;
        getBuiltInFXPresetData?: (
          pluginName: string,
          presetName: string,
          factoryOnly?: boolean,
        ) => Promise<string>;
        saveBuiltInFXPresetData?: (
          pluginName: string,
          presetName: string,
          base64Data: string,
        ) => Promise<boolean>;
        copyBuiltInFXPreset?: (
          pluginName: string,
          sourcePresetName: string,
          targetPresetName: string,
        ) => Promise<boolean>;
        copyNAMRackPresetWithInstrumentProfile?: (sourcePresetName: string, targetPresetName: string, profile: 0 | 1) => Promise<boolean>;
        deleteBuiltInFXPreset?: (
          pluginName: string,
          presetName: string,
        ) => Promise<boolean>;

        // Lua Scripting (OpenStudioScript)
        runScript?: (scriptPath: string) => Promise<{ success: boolean; output: string; error?: string }>;
        runScriptCode?: (code: string) => Promise<{ success: boolean; output: string; error?: string }>;
        getScriptDirectory?: () => Promise<string>;
        listScripts?: () => Promise<Array<{ name: string; filePath: string; description: string; isStock: boolean }>>;

        // MIDI Device Management (Phase 2)
        getMIDIInputDevices?: () => Promise<string[]>;
        getMIDIOutputDevices?: () => Promise<string[]>;
        openMIDIDevice?: (deviceName: string) => Promise<boolean>;
        closeMIDIDevice?: (deviceName: string) => Promise<boolean>;
        getOpenMIDIDevices?: () => Promise<string[]>;

        // Track Type Management (Phase 2)
        setTrackType?: (
          trackId: string,
          type: "audio" | "midi" | "instrument" | "ai",
        ) => Promise<boolean>;
        setTrackMIDIInput?: (
          trackId: string,
          deviceName: string,
          channel: number,
        ) => Promise<boolean>;
        setTrackMIDIClips?: (trackId: string, clipsJSON: string) => Promise<boolean>;
        loadInstrument?: (trackId: string, vstPath: string) => Promise<boolean>;
        openInstrumentEditor?: (trackId: string) => Promise<boolean>;
        removeInstrument?: (trackId: string) => Promise<boolean>;
        setTrackSamplerSample?: (trackId: string, samplePath: string, rootNote: number) => Promise<boolean>;
        clearTrackSamplerSample?: (trackId: string) => Promise<boolean>;
        getInstrumentState?: (trackId: string) => Promise<string>;
        setInstrumentState?: (trackId: string, base64State: string) => Promise<boolean>;

        // Project Save/Load (F2)
        showSaveDialog?: (
          defaultPath?: string,
          title?: string,
          filters?: string,
          confirmOverwrite?: boolean,
        ) => Promise<string>;
        showOpenDialog?: (title?: string, filters?: string) => Promise<string>;
        showImportFilesDialog?: (title: string, filters: string) => Promise<string[]>;
        openFileExternal?: (path: string) => Promise<boolean>;
        findProjectPathConflict?: (path: string, otherPaths: string[]) => Promise<number>;
        saveProjectToFile?: (
          filePath: string,
          jsonContent: string,
          recoveryOnly?: boolean,
          maxVersions?: number,
          documentId?: string,
          options?: { otherPaths?: string[]; createOnly?: boolean },
        ) => Promise<boolean>;
        saveJsonDocumentToFile?: (filePath: string, jsonContent: string) => Promise<boolean>;
        userLibraryRequest?: (input: LibraryRequest | { action: "cancel" }) => Promise<LibrarySnapshot | { success: false; error: string } | boolean>;
        readGrooveDocument?: (filePath: string) => Promise<{ success: boolean; json?: string; error?: string }>;
        projectRecovery?: (action: string, id?: string) => Promise<unknown>;
        workRecovery?: (action: string, id?: string, payload?: unknown) => Promise<unknown>;
        loadProjectFromFile?: (filePath: string) => Promise<string>;
        beginProjectFileRead?: (filePath: string) => Promise<{ token?: string; length?: number; error?: string } | null>;
        readProjectFileChunk?: (token: string, offset: number) => Promise<{ data: string; nextOffset: number } | null>;
        releaseProjectFileRead?: (token: string) => Promise<boolean>;
        getRecentProjects?: () => Promise<string[]>;
        setRecentProjects?: (projects: string[]) => Promise<boolean>;
        consumePendingLaunchProjectPath?: () => Promise<string>;
        getPitchRegressionJob?: () => Promise<PitchRegressionJob | null>;
        completePitchRegressionJob?: (result: PitchRegressionResult) => Promise<boolean>;

        // Plugin State Serialization (F2)
        fxRackOperation?: (address: RackAddress, operation: string, payload: unknown) => Promise<{success:boolean;error?:string;state?:string;values?:number[];parameters?:PluginParameterInfo[];index?:number}>;
        getPluginState?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
        ) => Promise<string>;
        setPluginState?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
          base64State: string,
        ) => Promise<boolean>;
        getMasterPluginState?: (fxIndex: number) => Promise<string>;
        setMasterPluginState?: (
          fxIndex: number,
          base64State: string,
        ) => Promise<boolean>;

        // MIDI
        getAudioDebugSnapshot?: () => Promise<AudioDebugSnapshot>;
        getRealtimeAudioTelemetry?: () => Promise<AudioDebugSnapshot>;
        setNAMTunerActive?: (trackId: string, active: boolean, subscriberId: string) => Promise<boolean>;
        sendBuiltInPreview?: (trackId: string, chain: string, fxIndex: number, session: string, note: number, on: boolean, velocity?: number, hatPedal?: number, colour?: number, depth?: number) => Promise<boolean>;
        setBuiltInPreviewMotion?: (session: string, colour: number, depth: number) => Promise<boolean>;
        setBuiltInPreviewHat?: (session: string, value: number) => Promise<boolean>;
      sendMidiNote?: (
          trackId: string,
          note: number,
          velocity: number,
          isNoteOn: boolean,
        ) => Promise<void>;
        getTrackMIDINoteActivity?: (
          trackId: string,
          maxAgeMs?: number,
        ) => Promise<TrackMIDINoteActivity[]>;
        panicMIDI?: () => Promise<boolean>;
        getMidiDiagnostics?: () => Promise<MidiDiagnosticsReport>;
        getPluginCapabilities?: (pluginPath: string) => Promise<PluginCapabilities>;
        setProcessingPrecision?: (mode: "float32" | "hybrid64") => Promise<boolean>;
        getProcessingPrecision?: () => Promise<"float32" | "hybrid64">;
        getPluginCompatibilityMatrix?: () => Promise<Record<string, PluginCapabilities>>;
        runEngineBenchmarks?: () => Promise<BenchmarkResults>;
        setTrackPluginPrecisionOverride?: (
          trackId: string,
          fxIndex: number,
          isInputFX: boolean,
          mode: "auto" | "float32",
        ) => Promise<boolean>;
        setInstrumentPrecisionOverride?: (
          trackId: string,
          mode: "auto" | "float32",
        ) => Promise<boolean>;
        setMasterFXPrecisionOverride?: (
          fxIndex: number,
          mode: "auto" | "float32",
        ) => Promise<boolean>;
        bypassMasterFX?: (fxIndex: number, bypassed: boolean) => Promise<boolean>;
        setMonitoringFXPrecisionOverride?: (
          fxIndex: number,
          mode: "auto" | "float32",
        ) => Promise<boolean>;
        runReleaseGuardrails?: () => Promise<GuardrailsReport>;
        runAutomatedRegressionSuite?: () => Promise<GuardrailsReport>;
        getAppVersion?: () => Promise<string>;
        checkForUpdates?: (manual?: boolean) => Promise<AppUpdateStatus>;
        getUpdateStatus?: () => Promise<AppUpdateStatus>;
        downloadUpdate?: () => Promise<AppUpdateStatus>;
        cancelUpdateDownload?: () => Promise<boolean>;
        installDownloadedUpdate?: () => Promise<AppUpdateStatus>;
        desktopInbox?: (id: string, command: string) => Promise<unknown>;
        desktopCloud?: (command: string) => Promise<unknown>;
        openExternalURL?: (url: string) => Promise<boolean>;
        revealLocalPath?: (path: string) => Promise<boolean>;

        // Media Import (F10)
        importMediaFile?: (filePath: string) => Promise<MediaFileInfo>;
        probeMediaFile?: (filePath: string) => Promise<MediaFileInfo>;
        analyzeClipTempo?: (trackId: string, clipId: string, rangeStartSeconds?: number, rangeDurationSeconds?: number, source?: ClipSourceDescriptor, requestId?: string) => Promise<ClipTempoAnalysis>;
        cancelClipTempoAnalysis?: (requestId: string) => Promise<boolean>;
        getClipTempoPreviewData?: (trackId: string, clipId: string, rangeStartSeconds: number, durationSeconds: number, source?: ClipSourceDescriptor) => Promise<ClipTempoPreviewData>;
        createProjectRateCopy?: (filePath: string, sampleRate: number, projectPath: string, jobId: string, originalSourceFilePath: string) => Promise<ProjectRateCopyResult>;
        cancelProjectRateCopy?: (jobId: string) => Promise<boolean>;
        replacePlaybackClipSource?: (trackId: string, clipId: string, expectedFilePath: string, replacementFilePath: string, immutableSourceFilePath: string, immutableOffset: number, replacementOffset?: number, expectedOffset?: number) => Promise<boolean>;
        requestWaveformPreview?: (
          filePath: string,
          requestId: string,
          maxPoints: number,
        ) => Promise<boolean>;
        cancelWaveformPreview?: (requestId: string) => Promise<boolean>;

        // File drop support — save base64-encoded file to disk
        saveDroppedFile?: (fileName: string, base64Data: string) => Promise<string>;

        // Render/Export (F3)
        showRenderSaveDialog?: (defaultFileName: string, formatExtension: string, initialDirectory?: string) => Promise<string>;
        renderFinishWindow?: (request: FinishWindowRequest, jobId: string) => Promise<string>;
        renderProject?: (
          source: string, startTime: number, endTime: number,
          filePath: string, format: string, sampleRate: number,
          bitDepth: number, channels: number, normalize: boolean,
          addTail: boolean, tailLength: number, includeMetronome?: boolean,
          includedClipIds?: string[], metadata?: import("../utils/renderMetadata").RenderMetadataTags,
          jobId?: string,
        ) => Promise<boolean>;
        cancelAudioRender?: (jobId: string) => Promise<boolean>;
        capturePitchAuditionPlayback?: (
          trackId: string, clipId: string, startTime: number, duration: number,
          filePath: string, sampleRate?: number, offlineRenderMode?: boolean,
        ) => Promise<PitchAuditionCaptureResult>;
        capturePitchAppFinalContext?: (
          trackId: string, clipId: string, startTime: number, duration: number,
          wavPath: string, routeJsonPath: string, sampleRate?: number, metadata?: unknown,
        ) => Promise<PitchAppFinalCaptureResult>;
        renderProjectWithDither?: (
          source: string, startTime: number, endTime: number,
          filePath: string, format: string, sampleRate: number,
          bitDepth: number, channels: number, normalize: boolean,
          addTail: boolean, tailLength: number, ditherType: string, includeMetronome?: boolean,
          includedClipIds?: string[], metadata?: import("../utils/renderMetadata").RenderMetadataTags,
          jobId?: string,
        ) => Promise<boolean>;

        // Phase 9: Audio Engine Enhancements
        reverseAudioFile?: (filePath: string) => Promise<string>;
        detectTransients?: (filePath: string, sensitivity: number, minGapMs: number) => Promise<number[]>;
        getMetronomeSoundInfo?: (accent: boolean) => Promise<MetronomeSoundInfo>;
        setMetronomeClickSound?: (filePath: string) => Promise<boolean>;
        setMetronomeAccentSound?: (filePath: string) => Promise<boolean>;
        resetMetronomeSounds?: () => Promise<boolean>;
        measureLUFS?: (filePath: string, startTime?: number, endTime?: number) => Promise<{
          integrated: number;
          shortTerm: number;
          momentary: number;
          truePeak: number;
          range: number;
        }>;

        // Phase 11: Send/Bus Routing
        replaceTrackSends?: (sourceTrackId: string, sends: Array<{ destTrackId: string; level: number; pan: number; enabled: boolean; preFader: boolean; phaseInvert: boolean; sourceChannel?: number }>) => Promise<boolean>;
        addTrackSend?: (sourceTrackId: string, destTrackId: string) => Promise<number>;
        removeTrackSend?: (sourceTrackId: string, sendIndex: number) => Promise<boolean>;
        setTrackSendLevel?: (sourceTrackId: string, sendIndex: number, level: number) => Promise<boolean>;
        setTrackSendPan?: (sourceTrackId: string, sendIndex: number, pan: number) => Promise<boolean>;
        setTrackSendEnabled?: (sourceTrackId: string, sendIndex: number, enabled: boolean) => Promise<boolean>;
        setTrackSendPreFader?: (sourceTrackId: string, sendIndex: number, preFader: boolean) => Promise<boolean>;
        setTrackSendPhaseInvert?: (sourceTrackId: string, sendIndex: number, invert: boolean) => Promise<boolean>;
        setTrackSendSourceChannel?: (sourceTrackId: string, sendIndex: number, sourceChannel: number) => Promise<boolean>;
        getTrackSends?: (trackId: string) => Promise<Array<{ destTrackId: string; level: number; trimDB?: number; pan: number; enabled: boolean; preFader: boolean; phaseInvert: boolean; sourceChannel?: number }>>;

        // Track Routing Features
        setTrackPhaseInvert?: (trackId: string, invert: boolean) => Promise<boolean>;
        getTrackPhaseInvert?: (trackId: string) => Promise<boolean>;
        setTrackStereoWidth?: (trackId: string, widthPercent: number) => Promise<boolean>;
        getTrackStereoWidth?: (trackId: string) => Promise<number>;
        setTrackMasterSendEnabled?: (trackId: string, enabled: boolean) => Promise<boolean>;
        getTrackMasterSendEnabled?: (trackId: string) => Promise<boolean>;
        setTrackOutputChannels?: (trackId: string, startChannel: number, numChannels: number) => Promise<boolean>;
        setTrackPlaybackOffset?: (trackId: string, offsetMs: number) => Promise<boolean>;
        getTrackPlaybackOffset?: (trackId: string) => Promise<number>;
        setTrackChannelCount?: (trackId: string, numChannels: number) => Promise<boolean>;
        getTrackChannelCount?: (trackId: string) => Promise<number>;
        setTrackMIDIOutput?: (trackId: string, deviceName: string) => Promise<boolean>;
        setTrackMIDIOutputMergeKeys?: (trackId: string, merge: boolean) => Promise<boolean>;
        getTrackMIDIOutput?: (trackId: string) => Promise<string>;
        getTrackRoutingInfo?: (trackId: string) => Promise<TrackRoutingInfo | null>;

        // Phase 12: Media & File Management
        browseDirectory?: (path: string) => Promise<Array<{
          name: string; path: string; size: number; isDirectory: boolean;
          format: string; duration: number; sampleRate: number; numChannels: number;
        }>>;
        previewAudioFile?: (path: string, owner: string, start?: number, end?: number, levelMatch?: boolean) => Promise<MediaPreviewState>;
        stopPreview?: (owner: string) => Promise<MediaPreviewState>;
        getMediaPreviewState?: (owner: string) => Promise<MediaPreviewState>;
        seekMediaPreview?: (owner: string, seconds: number) => Promise<MediaPreviewState>;
        setMediaPreviewVolume?: (owner: string, decibels: number) => Promise<MediaPreviewState>;
        cleanProjectDirectory?: (projectDir: string, referencedFiles: string[]) => Promise<{
          error?: string;
          orphanedFiles: Array<{ path: string; size: number }>;
          totalSize: number;
        }>;
        deleteFiles?: (filePaths: string[]) => Promise<{ deleted: number; errors: string[] }>;
        exportProjectMIDI?: (filePath: string, midiTracks: any[], options?: MIDIExportOptions) => Promise<boolean>;
        convertAudioFile?: (inputPath: string, outputPath: string, format: string, sampleRate: number, bitDepth: number, channels: number) => Promise<boolean>;
        getHomeDirectory?: () => Promise<string>;

        // Phase 13: Advanced Editing
        timeStretchClip?: (filePath: string, factor: number) => Promise<string | { success: boolean; filePath?: string; duration?: number; sampleRate?: number }>;
        renderDrumPatternPreview?: (id: string, trackId: string, fxIndex: number, instanceId: string, request: DrumPreviewRequest) => Promise<DrumPreviewResult>;
        cancelDrumPatternPreview?: (id: string) => Promise<boolean>;
        discardDrumPatternPreview?: (path: string) => Promise<boolean>;
        processAudioWarp?: (requestId: string, request: AudioWarpRequest) => Promise<AudioWarpResult>;
        cancelAudioWarp?: (requestId: string) => Promise<boolean>;
        discardAudioWarp?: (path: string) => Promise<boolean>;
        pitchShiftClip?: (filePath: string, semitones: number) => Promise<string | { success: boolean; filePath?: string; duration?: number; sampleRate?: number }>;

        // Phase 3.10: Control Surface Support
        connectMIDIControlSurface?: (inputName: string, outputName: string) => Promise<boolean>;
        disconnectMIDIControlSurface?: () => Promise<boolean>;
        startMIDILearn?: (trackId: string, parameter: string) => Promise<boolean>;
        cancelMIDILearn?: () => Promise<boolean>;
        getMIDIMappings?: () => Promise<Array<{ channel: number; cc: number; trackId: string; parameter: string }>>;
        addMIDIMapping?: (channel: number, cc: number, trackId: string, parameter: string) => Promise<boolean>;
        removeMIDIMapping?: (channel: number, cc: number) => Promise<boolean>;
        connectOSC?: (receivePort: number, sendHost: string, sendPort: number) => Promise<boolean>;
        disconnectOSC?: () => Promise<boolean>;
        getControlSurfaceMIDIDevices?: () => Promise<{ inputs: string[]; outputs: string[] }>;

        // Phase 3.9: Timecode / Sync
        connectMIDIClockOutput?: (midiOutputName: string) => Promise<boolean>;
        setMIDIClockOutputEnabled?: (enabled: boolean) => Promise<boolean>;
        connectMIDIClockInput?: (midiInputName: string) => Promise<boolean>;
        setMIDIClockInputEnabled?: (enabled: boolean) => Promise<boolean>;
        connectMTCOutput?: (midiOutputName: string) => Promise<boolean>;
        setMTCEnabled?: (enabled: boolean) => Promise<boolean>;
        setMTCFrameRate?: (rate: number) => Promise<boolean>;
        connectMTCInput?: (midiInputName: string) => Promise<boolean>;
        setSyncSource?: (source: string) => Promise<boolean>;
        getSyncStatus?: () => Promise<{ locked: boolean; source: string; externalBPM: number; mtcPosition: number }>;

        // Phase 3.10.2: MCU (Mackie Control Universal)
        connectMCU?: (inputName: string, outputName: string) => Promise<boolean>;
        disconnectMCU?: () => Promise<boolean>;
        setMCUBankOffset?: (offset: number) => Promise<boolean>;

        // Phase 3.12: Strip Silence
        detectSilentRegions?: (filePath: string, thresholdDb: number, minSilenceMs: number,
                               minSoundMs: number, preAttackMs: number, postReleaseMs: number) =>
          Promise<Array<{ startTime: number; endTime: number; startSample: number; endSample: number }>>;

        // Phase 4.1: Clip Launch
        configureClipLauncher?: (id: string, document: LauncherDocument) => Promise<{ success: boolean; cancelled?: boolean; error?: string }>;
        resetClipLauncher?: () => Promise<boolean>;
        setClipLauncherQuantize?: (mode: number) => Promise<boolean>;
        startLauncherCapture?: (id: string) => Promise<boolean>;
        finishLauncherCapture?: () => Promise<LauncherCapture>;
        getLauncherCapture?: (retainFiles?: boolean) => Promise<LauncherCapture>;
        discardLauncherCapture?: (id: string, keepFiles?: boolean) => Promise<boolean>;
        stopLauncherTrack?: (lane: number) => Promise<boolean>;
        triggerSlot?: (trackIndex: number, slotIndex: number, revision?: string) => Promise<boolean>;
        stopSlot?: (trackIndex: number, slotIndex: number, revision?: string) => Promise<boolean>;
        triggerScene?: (slotIndex: number, revision?: string) => Promise<boolean>;
        stopAllSlots?: () => Promise<boolean>;
        setSlotClip?: (trackIndex: number, slotIndex: number, filePath: string, duration: number) => Promise<boolean>;
        clearSlot?: (trackIndex: number, slotIndex: number) => Promise<boolean>;
        getClipLauncherState?: () => Promise<ClipLauncherState>;

        // Phase 3.14: Session Interchange (AAF/RPP/EDL)
        productionLibrary?: (action: string, options: unknown) => Promise<unknown>;
        sessionInterchange?: (action: string, options: unknown) => Promise<unknown>;
        importSession?: (filePath: string) => Promise<{ success: boolean; tempo?: number; sampleRate?: number; tracks?: any[]; error?: string }>;
        exportSession?: (filePath: string, format: string, sessionData: any) => Promise<boolean>;

        // Phase 3.13: Freeze Track
        freezeTrack?: (trackId: string) => Promise<TrackFreezeResult>;
        unfreezeTrack?: (trackId: string) => Promise<boolean>;
        setTrackFreezePlayback?: (trackId: string, postInsert: boolean) => Promise<boolean>;

        // Phase 4.3: Built-in Effects
        addTrackBuiltInFX?: (trackId: string, effectName: string, isInputFX?: boolean, initialInstrumentPreset?: string) => Promise<boolean>;
        addMasterBuiltInFX?: (effectName: string) => Promise<boolean>;
        getAvailableBuiltInFX?: () => Promise<Array<{ name: string; category: string; isInstrument?: boolean; instrumentMode?: number }>>;
        resolveBuiltInPluginRoute?: (trackId: string, chain: string, index: number, identity: string) => Promise<number>;
      getBuiltInPluginSchema?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, instanceId?: string) => Promise<BuiltInPluginSchema>;
        getNAMRackDiagnostics?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number) => Promise<Record<string, unknown> | null>;
        getBuiltInPluginMeters?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, instanceId?: string, analyzerSize?: number, analyzerSource?: number) => Promise<BuiltInPluginSchema["visualization"] | null>;
        getBuiltInPluginState?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, instanceId?: string) => Promise<any>;
        setBuiltInPluginParam?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, paramId: string, value: number, instanceId?: string) => Promise<boolean>;
        builtInPluginGesture?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, paramId: string, starting: boolean, instanceId?: string) => Promise<boolean>;
        setBuiltInPluginState?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, stateJSON: string, instanceId?: string) => Promise<boolean>;
        getNAMLibraryInfo?: () => Promise<NAMLibraryInfo>;
        inspectNAMAsset?: (filePath: string) => Promise<NAMAssetInspectionResult>;
        findNAMAssetInDirectory?: (directoryPath: string, expectedFileName: string, checksum?: string, fileSizeBytes?: number, slot?: NAMProjectAssetSlot) => Promise<NAMAssetSearchResult>;
        getNAMCatalog?: () => Promise<NAMCatalogPayload>;
        refreshNAMCatalog?: (options?: NAMCatalogRefreshOptions | string) => Promise<NAMCatalogRefreshResult>;
        cancelTONE3000Search?: (owner: string, requestId: string) => Promise<boolean>;
        searchTONE3000NAM?: (options: TONE3000NAMSearchOptions | string) => Promise<NAMCatalogPayload>;
        runTONE3000AuthenticatedQA?: () => Promise<TONE3000AuthenticatedQAResult>;
        getTONE3000ToneDetail?: (toneId: number, architecture?: string) => Promise<TONE3000ToneDetailResult>;
        getTONE3000User?: () => Promise<{ success: boolean; user?: TONE3000User; error?: string }>;
        getNAMLibrary?: () => Promise<NAMLibraryPayload>;
        installNAMModel?: (model: NAMCatalogModel | string, options?: NAMInstallOptions | string) => Promise<NAMInstallResult>;
        commitNAMPreviewTone?: (record: NAMInstalledModel | string, metadata?: NAMToneSaveMetadata | string, rackState?: Record<string, unknown> | string) => Promise<NAMLibraryActionResult>;
        discardNAMPreview?: (record: NAMInstalledModel | string, rackAddress?: BuiltInPluginAddress | string) => Promise<NAMLibraryActionResult>;
        cleanupNAMPreviews?: (maxAgeHours?: number) => Promise<NAMLibraryActionResult>;
        setNAMModelFavorite?: (modelId: number, localPath: string, favorite: boolean) => Promise<NAMLibraryActionResult>;
        removeNAMModel?: (modelId: number, localPath: string, deleteLocalFile?: boolean) => Promise<NAMLibraryActionResult>;
        loadNAMModelIntoRack?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, slot: "pedal" | "amp" | "cab", localPath: string, declaredCaptureType?: string) => Promise<boolean>;
        startTONE3000AuthFlow?: (options?: TONE3000AuthFlowOptions | string) => Promise<TONE3000AuthFlowResult>;
        cancelTONE3000AuthFlow?: () => Promise<TONE3000AuthFlowResult>;
        createTONE3000AuthRequest?: (clientId: string, redirectUri: string, prompt?: string, toneId?: string, loginHint?: string) => Promise<TONE3000AuthRequestResult>;
        exchangeTONE3000OAuthCode?: (code: string, state?: string, clientId?: string, redirectUri?: string) => Promise<TONE3000AuthResult>;
        refreshTONE3000Auth?: (clientId?: string) => Promise<TONE3000AuthResult>;
        getTONE3000AuthStatus?: () => Promise<TONE3000AuthStatus>;
        clearTONE3000Auth?: () => Promise<TONE3000AuthStatus>;

        // Phase 4.4: Sidechain Routing
        setSidechainSource?: (destTrackId: string, pluginIndex: number, sourceTrackId: string) => Promise<boolean>;
        clearSidechainSource?: (destTrackId: string, pluginIndex: number) => Promise<boolean>;
        getSidechainSource?: (destTrackId: string, pluginIndex: number) => Promise<string>;

        // Phase 3.7: Surround / Spatial Audio
        getSurroundLayouts?: () => Promise<Array<{ name: string; channels: number }>>;

        // Phase 15: Platform & Extensibility
        openVideoFile?: (filePath: string) => Promise<{ width: number; height: number; duration: number; fps: number; filePath: string; audioPath?: string; error?: string }>;
        getVideoFrame?: (time: number, width?: number, height?: number) => Promise<string>; // base64 image data
        closeVideoFile?: () => void;
        setLTCOutput?: (enabled: boolean, channel: number, frameRate: number) => Promise<boolean>;

        // Phase 16: Pro Audio & Compatibility
        startLiveCapture?: (format: string) => Promise<string>; // returns filePath
        stopLiveCapture?: () => Promise<{ filePath: string; duration: number }>;
        exportDDP?: (sourceWavPath: string, outputDir: string, tracks: any[], catalogNumber?: string) => Promise<boolean>;

        // Sprint 16: Performance + Audio Quality
        setPanLaw?: (law: string) => Promise<boolean>;
        getPanLaw?: () => Promise<string>;
        setTrackDCOffset?: (trackId: string, enabled: boolean) => Promise<boolean>;
        getTrackDCOffset?: (trackId: string) => Promise<boolean>;

        // Sprint 19: Plugin Management
        getPluginParameters?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<PluginParameterInfo[]>;
        setPluginParameter?: (trackId: string, fxIndex: number, isInputFX: boolean, paramIndex: number, value: number) => Promise<boolean>;
        getPluginPresets?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<string[]>;
        loadPluginPreset?: (trackId: string, fxIndex: number, isInputFX: boolean, presetName: string) => Promise<boolean>;
        savePluginPreset?: (trackId: string, fxIndex: number, isInputFX: boolean, presetName: string) => Promise<boolean>;

        // Sprint 19: MIDI Learn (plugin params)
        startMIDILearnForPlugin?: (trackId: string, pluginIndex: number, paramIndex: number, isInputFX?: boolean) => Promise<boolean>;
        startPluginMIDILearn?: (trackId: string, pluginIndex: number, paramIndex: number, isInputFX?: boolean) => Promise<boolean>;
        startBuiltInMIDILearn?: (trackId: string, chainType: BuiltInPluginChain, fxIndex: number, paramId: string) => Promise<boolean>;
        stopMIDILearn?: () => Promise<boolean>;
        cancelPluginMIDILearn?: () => Promise<boolean>;
        getMIDILearnMappings?: () => Promise<MIDILearnMappingInfo[]>;
        setMIDILearnMappings?: (mappings: MIDILearnMappingInfo[]) => Promise<boolean>;

        // Sprint 19: MIDI Import/Export
        importMIDIFile?: (filePath: string) => Promise<MIDIImportResult | any>;
        exportMIDIFile?: (filePath: string, tracksJSON: string) => Promise<boolean>;
        prepareExternalMIDIFileDrag?: (defaultFileName: string, midiTracks: any[], options?: MIDIExportOptions) => Promise<{ success: boolean; filePath?: string; error?: string }>;
        beginExternalFileDrag?: (filePath: string) => Promise<boolean>;

        // Sprint 19: A/B Plugin Comparison
        storePluginStateA?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<boolean>;
        storePluginStateB?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<boolean>;
        recallPluginStateA?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<boolean>;
        recallPluginStateB?: (trackId: string, fxIndex: number, isInputFX: boolean) => Promise<boolean>;

        // Sprint 20: Metering & Analysis
        getLoudnessData?: () => Promise<{ integrated: number; shortTerm: number; momentary: number; truePeak: number; range: number }>;
        getPhaseCorrelation?: () => Promise<number>;
        getSpectrumData?: () => Promise<number[]>;

        // Channel Strip EQ (Phase 19.18)
        setChannelStripEQEnabled?: (trackId: string, enabled: boolean) => Promise<boolean>;
        getChannelStripEQEnabled?: (trackId: string) => Promise<boolean>;
        setChannelStripEQParam?: (trackId: string, paramIndex: number, value: number) => Promise<boolean>;
        getChannelStripEQParam?: (trackId: string, paramIndex: number) => Promise<number>;

        // Pitch Corrector (auto mode)
        getPitchCorrectorData?: (trackId: string, fxIndex: number) => Promise<PitchCorrectorData>;
        setPitchCorrectorParam?: (trackId: string, fxIndex: number, param: string, value: number) => Promise<boolean>;
        getPitchHistory?: (trackId: string, fxIndex: number, numFrames: number) => Promise<PitchHistoryFrame[]>;

        // Pitch Corrector (graphical mode)
        analyzePitchContour?: (trackId: string, clipId: string) => Promise<PitchContourData>;
        analyzePitchContourDirect?: (filePath: string, offset: number, duration: number, clipId: string) => Promise<PitchContourData>;
        getLastPitchAnalysisResult?: () => Promise<PitchContourData>;
        applyPitchCorrection?: (trackId: string, clipId: string, notes: PitchNoteData[], frames?: PitchContourData['frames'], requestId?: string, globalFormantSemitones?: number, windowStartSec?: number, windowEndSec?: number, renderMode?: PitchCorrectionRenderMode, requestGroupId?: string) => Promise<{ outputFile: string; success: boolean }>;
        previewPitchCorrection?: (trackId: string, clipId: string, notes: PitchNoteData[]) => Promise<{ outputFile: string; success: boolean }>;

        // Polyphonic Pitch Detection (Phase 6)
        analyzePolyphonic?: (trackId: string, clipId: string, options?: { noteThreshold?: number; onsetThreshold?: number; minDurationMs?: number }) => Promise<PolyAnalysisResult>;
        extractMidiFromAudio?: (trackId: string, clipId: string) => Promise<PolyAnalysisResult>;
        isPolyphonicDetectionAvailable?: () => Promise<boolean>;

        // Polyphonic Pitch Editing (Phase 7)
        applyPolyPitchCorrection?: (trackId: string, clipId: string, editedNotes: any[]) => Promise<{ outputFile: string; success: boolean }>;
        soloPolyNote?: (trackId: string, clipId: string, noteId: string) => Promise<{ outputFile: string; success: boolean }>;
        setPitchCorrectionBypass?: (trackId: string, clipId: string, bypass: boolean) => Promise<void>;

        // Real-time pitch preview (Phase 7.5)
        startPitchScrubPreview?: (trackId: string, clipId: string, noteJson: string, framesJson?: string) => Promise<{ success: boolean }>;
        updatePitchScrubPreview?: (clipId: string, pitchRatio: number) => Promise<boolean>;
        stopPitchScrubPreview?: (clipId: string) => Promise<boolean>;
        getPitchScrubPreviewStatus?: (clipId?: string) => Promise<PitchScrubPreviewStatus>;
        getPitchPreviewRoutingStatus?: (clipId?: string) => Promise<PitchPreviewRoutingStatus>;
        setClipPitchPreview?: (clipId: string, payload: ClipPitchPreviewPayload) => Promise<boolean>;
        clearClipPitchPreview?: (clipId: string) => Promise<boolean>;
        clearClipRenderedPreviewSegments?: (clipId: string) => Promise<boolean>;
        clearAllPitchPreviewRoutes?: (clipId?: string) => Promise<boolean>;
        cancelPitchCorrectionRequests?: (clipId: string, authoritativeFilePath?: string) => Promise<boolean>;
        clearPitchPreviewRoutesForCorrectedSources?: () => Promise<number>;

        // Source Separation (Phase 8 + Phase 10)
        separateStems?: (trackId: string, clipId: string) => Promise<StemSeparationResult>;
        isStemSeparationAvailable?: () => Promise<boolean>;
        getAiToolsStatus?: () => Promise<AiToolsStatus>;
        refreshAiToolsStatus?: () => Promise<AiToolsStatus>;
        installAiTools?: (optionsJsonOrConfirmed?: string | boolean) => Promise<InstallAiToolsResponse>;
        resetAiTools?: () => Promise<ResetAiToolsResponse>;
        releaseIdleAIMemory?: () => Promise<{ success: boolean; released?: boolean; error?: string; resources?: AIResourceState }>;
        localAssistant?: (action: string, payload: string) => Promise<unknown>;
        separateStemsAsync?: (trackId: string, clipId: string, optionsJSON: string) => Promise<{ started: boolean; requestId?: string; error?: string; cached?: boolean }>;
        getStemSeparationProgress?: () => Promise<StemSepProgress>;
        cancelStemSeparation?: (requestId?: string) => Promise<boolean>;
        cancelAiToolsInstall?: () => Promise<void>;
        manageAceMusic?: (action: AceMusicAction, accepted: boolean) => Promise<AceMusicStatus>;
        getAIGenerationPreflight?: (modelId: string, workflowId: string, paramsJSON: string) => Promise<AIGenerationPreflight>;
        startAIGeneration?: (
          trackId: string,
          modelIdOrWorkflowId: string,
          workflowIdOrParamsJSON: string,
          paramsJSON?: string,
        ) => Promise<{ started: boolean; error?: string }>;
        getAIGenerationProgress?: () => Promise<AIGenerationProgress>;
        cancelAIGeneration?: (expectedRequestId?: string) => Promise<void>;

        // ARA Plugin Hosting (Phase 9)
        initializeARA?: (trackId: string, fxIndex: number) => Promise<{ success: boolean; error?: string }>;
        addARAClip?: (trackId: string, clipId: string) => Promise<{ success: boolean; error?: string }>;
        removeARAClip?: (trackId: string, clipId: string) => Promise<{ success: boolean }>;
        getARAStatus?: (trackId: string) => Promise<ARAStatus>;
        shutdownARA?: (trackId: string) => Promise<{ success: boolean }>;
        isARAActive?: (trackId: string) => Promise<boolean>;
        hasAnyActiveARA?: () => Promise<boolean>;

        // Clip Gain Envelope
        setClipGainEnvelope?: (trackId: string, clipId: string, envelopeJSON: string) => Promise<boolean>;

        // Timecode Sync (additional)
        setTimecodeFrameRate?: (fps: string) => Promise<boolean>;
        setTimecodeMIDIDevice?: (deviceId: string, isInput: boolean) => Promise<boolean>;

        // Sprint 20: File System Helpers
        browseForFile?: (title: string, filters?: string) => Promise<string>;
        browseForFolder?: (title: string) => Promise<string>;
        fileExists?: (filePath: string) => Promise<boolean>;

        // Sprint 20: Session Archive
        collectProjectMedia?: (json: string, source: string, parent: string, name: string) => Promise<{success:boolean;error?:string;projectPath?:string;copied?:number;missing?:string[];limitations?:string}>;
        findProjectMediaCandidates?: (directory:string,names:string[]) => Promise<{success:boolean;error?:string;matches?:Record<string,string[]>;truncated?:boolean}>;
        getProjectPluginWindows?: () => Promise<Array<{id:string;name:string;kind:"native"|"builtin";target?:unknown}>>;
        manageProjectPluginWindow?: (id:string,operation:"focus"|"close") => Promise<boolean>;
        archiveSession?: (projectDir: string, outputPath: string) => Promise<boolean>;

        // Window Management
        minimizeWindow?: () => Promise<void>;
        maximizeWindow?: () => Promise<boolean>; // returns new isMaximized state
        closeWindow?: () => Promise<void>;
        quitApplication?: (installPreparedUpdate?: boolean) => Promise<void>;
        isWindowMaximized?: () => Promise<boolean>;
        startWindowDrag?: () => Promise<void>;
        openMixerWindow?: (bounds?: Partial<WindowBounds>) => Promise<boolean>;
        closeMixerWindow?: () => Promise<boolean>;
        getMixerWindowState?: () => Promise<MixerWindowState>;
        publishMixerUISnapshot?: (snapshot: any) => Promise<boolean>;
        getMixerUISnapshot?: () => Promise<any>;
        pitchEditorSession?: (operation: string, payload: unknown) => Promise<unknown>;
        openMidiEditorWindow?: (sessionId: string, bounds?: Partial<WindowBounds>) => Promise<boolean>;
        prewarmMidiEditorWindow?: (sessionId: string, bounds?: Partial<WindowBounds>) => Promise<boolean>;
        focusMidiEditorWindow?: (sessionId: string) => Promise<boolean>;
        closeMidiEditorWindow?: (sessionId?: string, reason?: string) => Promise<boolean>;
        getMidiEditorWindowState?: (sessionId?: string) => Promise<MixerWindowState>;
        publishMidiEditorUISnapshot?: (sessionId: string, snapshot: any) => Promise<boolean>;
        getMidiEditorUISnapshot?: (sessionId?: string) => Promise<any>;
        openBuiltInPluginEditorWindow?: (sessionId: string, bounds?: Partial<WindowBounds>) => Promise<boolean>;
        getPluginEditorReadiness?: (target: { sessionId?: string; scope?: string; trackId?: string; fxIndex?: number }) => Promise<string>;
        closeBuiltInPluginEditorWindow?: (sessionId?: string, reason?: string) => Promise<boolean>;
        publishAppCommand?: (payload: any) => Promise<boolean>;
        reportFrontendStartupState?: (state: string, detail?: string) => Promise<boolean>;
        getStartupDiagnostics?: () => Promise<any>;

        // Event system
        addEventListener?: (
          eventId: string,
          callback: (data: any) => void,
        ) => string;
        removeEventListener?: (token: string) => void;
        emitEvent?: (eventId: string, data: any) => void;
      };
    };
  }
}

export interface StretchResult {
  success: boolean;
  filePath?: string;
  duration?: number;
  sampleRate?: number;
}

const newInstrumentPresets = new Map([
  ["OpenStudio Basic Synth", "Factory - Starter Analogue poly"],
  ["OpenStudio Piano", "Factory - Starter Concert grand"],
  ["OpenStudio Clean Guitar", "Factory - Starter Steel acoustic"],
  ["OpenStudio Drums", "Factory - Starter Acoustic kit"],
]);

class NativeBridge {
  // The native reader owns one bounded snapshot per WebView. Keep its lifetime
  // intact across overlapping callers, including startup and recovery jobs.
  private projectReadQueue: Promise<unknown> = Promise.resolve();
  private transportRequestToken = "";
  private transportTokenPrefix = crypto.randomUUID();
  private transportRequestSequence = 0;
  private transportRequestsPending = 0;
  private isNative: boolean;
  hasNativeBackend(): boolean { return this.isNative; }
  private automationPreviewGeneration = 0;
  private automationSnapshotRequests = 0;
  private automationSnapshotGuard?: () => Promise<boolean>;
  setAutomationSnapshotGuard(guard?: () => Promise<boolean>) { this.automationSnapshotGuard = guard; }
  hasAutomationSnapshotRequest() { return this.automationSnapshotRequests > 0; }
  async withRenderAutomationSnapshot<T>(operation: () => Promise<T>): Promise<T> {
    const result = await this.runAutomationSnapshot(operation, undefined);
    if (result === undefined) throw new Error("Automation preview was not resolved; video export was not started.");
    return result;
  }
  private async runAutomationSnapshot<T>(operation: () => Promise<T>, canceled: T): Promise<T> {
    ++this.automationSnapshotRequests;
    try {
      if (!await (this.automationSnapshotGuard ? this.automationSnapshotGuard() : this.clearAutomationPreviews())) return canceled;
      return await operation();
    } finally { --this.automationSnapshotRequests; }
  }
  private eventListeners: Map<string, Set<(data: any) => void>> = new Map();
  private automationEditorFlushers = new Set<() => Promise<boolean>>();
  private lastPluginCatalogCompletionId = "";
  private pluginCatalogChangeDispatchQueued = false;
  private devTone3000Refreshed = false;
  private devTone3000ExpiresAtMs = Date.now() + 3600 * 1000;
  private devBuiltInParamValues: Map<string, Record<string, number>> = new Map();
  private devBuiltInPluginStates: Map<string, Record<string, any>> = new Map();
  private devNAMReadbackFailurePending = new Set<string>();
  private devNAMReadbackFailureConsumed = new Set<string>();
  private mockNAMRackOversamplingFactor: 2 | 4 | 8 = 4;
  private mockMetronomeEnabled = false;

  private getBackend() {
    return typeof window !== "undefined" ? window.__JUCE__?.backend : undefined;
  }

  private announcePluginCatalogChanged(completionId?: string) {
    const normalizedCompletionId = completionId?.trim() ?? "";
    if (
      normalizedCompletionId &&
      normalizedCompletionId === this.lastPluginCatalogCompletionId
    ) {
      return;
    }

    if (normalizedCompletionId) {
      this.lastPluginCatalogCompletionId = normalizedCompletionId;
    }
    if (this.pluginCatalogChangeDispatchQueued) return;

    this.pluginCatalogChangeDispatchQueued = true;
    queueMicrotask(() => {
      this.pluginCatalogChangeDispatchQueued = false;
      window.dispatchEvent(
        new CustomEvent("openstudio:plugin-catalog-changed"),
      );
    });
  }

  private devBuiltInAddressKey(address: BuiltInPluginAddress) {
    return `${address.trackId || ""}|${address.chain}|${address.fxIndex ?? -1}`;
  }

  private isPlainDevStateObject(value: unknown): value is Record<string, any> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  private cloneDevBuiltInState<T>(value: T): T {
    if (Array.isArray(value)) {
      return value.map((entry) => this.cloneDevBuiltInState(entry)) as T;
    }
    if (this.isPlainDevStateObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, this.cloneDevBuiltInState(entry)]),
      ) as T;
    }
    return value;
  }

  private sanitizeDevNAMRackState<T>(value: T): T {
    const sanitized = pruneRetiredNAMRackInputRoutingState(value);
    if (!this.isPlainDevStateObject(sanitized)
        || !this.isPlainDevStateObject(sanitized.dspState)) {
      return sanitized;
    }
    const dspState = sanitizeNAMRackDspState(sanitized.dspState);
    return {
      ...sanitized,
      dspState: {
        ...dspState,
        namEffectsDspVersion: dspState.namEffectsDspVersion ?? 20,
      },
    } as T;
  }

  private mergeDevBuiltInState<T>(base: T, patch: unknown): T {
    if (!this.isPlainDevStateObject(base) || !this.isPlainDevStateObject(patch)) {
      return this.cloneDevBuiltInState(patch) as T;
    }
    const merged: Record<string, any> = this.cloneDevBuiltInState(base);
    for (const [key, value] of Object.entries(patch)) {
      merged[key] = this.isPlainDevStateObject(value) && this.isPlainDevStateObject(merged[key])
        ? this.mergeDevBuiltInState(merged[key], value)
        : this.cloneDevBuiltInState(value);
    }
    return merged as T;
  }

  private normalizeDevNAMCaptureType(value: unknown) {
    const normalized = String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (["amp", "pedal", "pedal_amp", "amp_cab", "amp_pedal_cab", "preamp", "studio"].includes(normalized)) {
      return normalized;
    }
    if (normalized === "full_rig" || normalized === "fullrig" || normalized === "rig") return "full_rig";
    return "unknown";
  }

  private devNAMCaptureIncludesCab(captureType: string) {
    return captureType === "amp_cab"
      || captureType === "amp_pedal_cab"
      || captureType === "full_rig";
  }

  private normalizeDevBuiltInModelState(
    state: Record<string, any>,
    previousModelState: Record<string, any> = {},
  ) {
    const normalized = this.cloneDevBuiltInState(state);
    const pedalPathPublished = Object.prototype.hasOwnProperty.call(state, "pedalModelPath")
      || state.clearPedalModel === true;
    const ampPathPublished = Object.prototype.hasOwnProperty.call(state, "ampModelPath")
      || state.clearAmpModel === true;
    const normalizePath = (value: unknown) => String(value ?? "")
      .trim()
      .replace(/\\/g, "/")
      .toLowerCase();
    const nextAmpPath = state.clearAmpModel === true ? "" : normalizePath(state.ampModelPath);
    const ampPathChanged = ampPathPublished
      && nextAmpPath !== normalizePath(previousModelState.ampModelPath);
    let resourcePathChanged = false;
    const normalizeSlot = (
      pathKey: "pedalModelPath" | "ampModelPath" | "cabIRPath",
      hasKey: "hasPedalModel" | "hasAmpModel" | "hasCabIR",
      clearKey: "clearPedalModel" | "clearAmpModel" | "clearCabIR",
    ) => {
      if (normalized[clearKey] === true) normalized[pathKey] = "";
      if (Object.prototype.hasOwnProperty.call(normalized, pathKey) || normalized[clearKey] === true) {
        resourcePathChanged = true;
        normalized[hasKey] = Boolean(String(normalized[pathKey] ?? "").trim());
      }
      delete normalized[clearKey];
    };
    normalizeSlot("pedalModelPath", "hasPedalModel", "clearPedalModel");
    normalizeSlot("ampModelPath", "hasAmpModel", "clearAmpModel");
    normalizeSlot("cabIRPath", "hasCabIR", "clearCabIR");
    const normalizeModelSizeSlot = (prefix: "pedal" | "amp") => {
      const requestedKey = `${prefix}ModelSize`;
      if (!Object.prototype.hasOwnProperty.call(state, requestedKey)) return;
      const requestedValue = Number(state[requestedKey]);
      if (!Number.isFinite(requestedValue)) {
        delete normalized[requestedKey];
        return;
      }
      const requestedSize = Math.max(0, Math.min(1, requestedValue));
      normalized[requestedKey] = requestedSize;
      const slimmableKey = `${prefix}ModelSlimmable`;
      const activeKey = `${prefix}ActiveModelSize`;
      if (Boolean(normalized[slimmableKey] ?? previousModelState[slimmableKey])) {
        normalized[activeKey] = requestedSize;
      }
    };
    normalizeModelSizeSlot("pedal");
    normalizeModelSizeSlot("amp");
    const normalizeCaptureSlot = (
      prefix: "pedal" | "amp",
      pathPublished: boolean,
      pathPresent: boolean,
    ) => {
      const metadataKey = `${prefix}MetadataCaptureType`;
      const declaredKey = `${prefix}DeclaredCaptureType`;
      const effectiveKey = `${prefix}CaptureType`;
      const metadataSpecified = Object.prototype.hasOwnProperty.call(state, metadataKey);
      const declaredSpecified = Object.prototype.hasOwnProperty.call(state, declaredKey);
      if (!pathPublished && !metadataSpecified && !declaredSpecified) return;

      const metadataType = pathPublished
        ? metadataSpecified
          ? this.normalizeDevNAMCaptureType(state[metadataKey])
          : "unknown"
        : this.normalizeDevNAMCaptureType(
            metadataSpecified ? state[metadataKey] : previousModelState[metadataKey],
          );
      const declaredType = pathPublished
        ? declaredSpecified
          ? this.normalizeDevNAMCaptureType(state[declaredKey])
          : "unknown"
        : this.normalizeDevNAMCaptureType(
            declaredSpecified ? state[declaredKey] : previousModelState[declaredKey],
          );
      const effectiveType = !pathPresent
        ? "unknown"
        : metadataType !== "unknown"
          ? metadataType
          : declaredType;
      normalized[metadataKey] = pathPresent ? metadataType : "unknown";
      normalized[declaredKey] = pathPresent ? declaredType : "unknown";
      normalized[effectiveKey] = effectiveType;
      if (prefix === "amp") {
        normalized.ampIncludesCab = this.devNAMCaptureIncludesCab(effectiveType);
      }
    };
    normalizeCaptureSlot(
      "pedal",
      pedalPathPublished,
      Boolean(String(normalized.pedalModelPath ?? previousModelState.pedalModelPath ?? "").trim()),
    );
    normalizeCaptureSlot(
      "amp",
      ampPathPublished || ampPathChanged,
      Boolean(String(normalized.ampModelPath ?? previousModelState.ampModelPath ?? "").trim()),
    );
    if (Object.prototype.hasOwnProperty.call(normalized, "cabIRPath")) {
      normalized.cabIRState = normalized.hasCabIR ? "configured" : "empty";
      normalized.cabIRActivationMode = normalized.hasCabIR ? "prepared" : "none";
    }
    if (resourcePathChanged) normalized.lastLoadError = "";
    return normalized;
  }

  private persistDevBuiltInState(address: BuiltInPluginAddress, patch: Record<string, any>) {
    const key = this.devBuiltInAddressKey(address);
    const devNAMMock = this.shouldUseDevNAMMock();
    const normalizedPatch = devNAMMock
      ? this.sanitizeDevNAMRackState(this.cloneDevBuiltInState(patch))
      : this.cloneDevBuiltInState(patch);
    const storedCurrent = this.devBuiltInPluginStates.get(key) ?? {};
    const current = devNAMMock
      ? this.sanitizeDevNAMRackState(storedCurrent)
      : storedCurrent;
    if (this.isPlainDevStateObject(normalizedPatch.modelState)) {
      const scenario = this.getDevNAMMockScenario();
      const defaultAmpModelPath =
        scenario === "empty-rack" ? ""
          : scenario === "full-rig" ? "OpenStudio/NAM/library/Studio Full Rig A2.nam"
            : scenario === "missing-amp" || scenario === "missing-amp-failure"
              ? "D:/Archived Sessions/Night Drive/Missing Modern Lead A2.nam"
              : "OpenStudio/NAM/library/Clean Twin-style A2.nam";
      const defaultAmpModelSlimmable = scenario !== "empty-rack"
        && scenario !== "missing-amp"
        && scenario !== "missing-amp-failure";
      const storedModelState = this.isPlainDevStateObject(current.modelState)
        ? current.modelState
        : {};
      normalizedPatch.modelState = this.normalizeDevBuiltInModelState(
        normalizedPatch.modelState,
        {
          ampModelPath: defaultAmpModelPath,
          pedalModelSize: NAM_FULL_MODEL_SIZE,
          ampModelSize: NAM_FULL_MODEL_SIZE,
          pedalModelSlimmable: false,
          ampModelSlimmable: defaultAmpModelSlimmable,
          ...storedModelState,
        },
      );
    }
    const next = this.mergeDevBuiltInState(current, normalizedPatch);
    const modelPatch = this.isPlainDevStateObject(normalizedPatch.modelState)
      ? normalizedPatch.modelState
      : {};
    const valuesPatch = this.isPlainDevStateObject(normalizedPatch.values)
      ? normalizedPatch.values
      : {};
    const nextModelState = this.isPlainDevStateObject(next.modelState)
      ? next.modelState
      : {};
    const nextValues = this.isPlainDevStateObject(next.values)
      ? next.values
      : {};
    const isNAMState = this.shouldUseDevNAMMock()
      || [
        "pedalModelPath",
        "ampModelPath",
        "pedalModelSize",
        "ampModelSize",
        "cabIRPath",
        "cabRequestedEnabled",
        "ampIncludesCab",
        "pedalMetadataCaptureType",
        "ampMetadataCaptureType",
        "pedalDeclaredCaptureType",
        "ampDeclaredCaptureType",
        "pedalCaptureType",
        "ampCaptureType",
      ]
        .some((property) => Object.prototype.hasOwnProperty.call(nextModelState, property));
    const hasExplicitCabRequest = Object.prototype.hasOwnProperty.call(modelPatch, "cabRequestedEnabled");
    const hasExplicitCabValue = Object.prototype.hasOwnProperty.call(valuesPatch, "cabEnabled");
    const hasStoredCabIntent = typeof nextModelState.cabRequestedEnabled === "boolean"
      || Object.prototype.hasOwnProperty.call(nextValues, "cabEnabled");
    if (isNAMState && (hasExplicitCabRequest || hasExplicitCabValue || hasStoredCabIntent)) {
      const requestedCabEnabled = hasExplicitCabRequest
        ? Boolean(modelPatch.cabRequestedEnabled)
        : hasExplicitCabValue
          ? Number(valuesPatch.cabEnabled ?? 0) >= 0.5
          : typeof nextModelState.cabRequestedEnabled === "boolean"
            ? nextModelState.cabRequestedEnabled
            : Number(nextValues.cabEnabled ?? 0) >= 0.5;
      const ampIncludesCab = typeof nextModelState.ampIncludesCab === "boolean"
        ? nextModelState.ampIncludesCab
        : this.getDevNAMMockScenario() === "full-rig";
      next.modelState = {
        ...nextModelState,
        cabRequestedEnabled: requestedCabEnabled,
      };
      next.values = {
        ...nextValues,
        cabEnabled: ampIncludesCab ? 0 : requestedCabEnabled ? 1 : 0,
      };
    }
    const persistedNext = devNAMMock
      ? this.sanitizeDevNAMRackState(next)
      : next;
    this.devBuiltInPluginStates.set(key, persistedNext);

    if (this.isPlainDevStateObject(persistedNext.values)) {
      const numericValues = Object.fromEntries(
        Object.entries(persistedNext.values).filter((entry): entry is [string, number] => (
          entry[0] !== "inputMode"
          && typeof entry[1] === "number"
          && Number.isFinite(entry[1])
        )),
      );
      this.devBuiltInParamValues.set(key, numericValues);
    }
    return persistedNext;
  }

  private applyDevBuiltInParamValues(address: BuiltInPluginAddress, schema: BuiltInPluginSchema) {
    const addressKey = this.devBuiltInAddressKey(address);
    const rawValues = this.devBuiltInParamValues.get(addressKey);
    const rawStoredState = this.devBuiltInPluginStates.get(addressKey);
    const values = this.shouldUseDevNAMMock()
      ? this.sanitizeDevNAMRackState(rawValues)
      : rawValues;
    const storedState = this.shouldUseDevNAMMock()
      ? this.sanitizeDevNAMRackState(rawStoredState)
      : rawStoredState;
    if ((!values || Object.keys(values).length === 0) && !storedState) return schema;
    const mergedState = this.mergeDevBuiltInState({
      modelState: schema.modelState ?? {},
      dspState: {} as Record<string, unknown>,
      uiState: schema.uiState ?? {},
      visualization: schema.visualization ?? {},
    }, storedState ?? {});
    const storedDspState = this.isPlainDevStateObject(mergedState.dspState)
      ? mergedState.dspState
      : {};
    const storedEffectsVersion = normalizeNAMEffectsDspVersion(
      storedDspState.namEffectsDspVersion,
    );
    const mergedModelState = this.isPlainDevStateObject(mergedState.modelState)
      ? mergedState.modelState
      : {};
    return {
      ...schema,
      modelState: storedEffectsVersion === undefined
        ? mergedModelState
        : { ...mergedModelState, namEffectsDspVersion: storedEffectsVersion },
      uiState: mergedState.uiState,
      visualization: mergedState.visualization,
      parameters: schema.parameters.map((param) => {
        const nextValue = values?.[param.id];
        return typeof nextValue === "number" && Number.isFinite(nextValue)
          ? { ...param, value: nextValue }
          : param;
      }),
    };
  }

  private isDevNAMRackSession() {
    if (typeof window === "undefined") return false;
    const searchParams = new URLSearchParams(window.location.search);
    const sessionParam = searchParams.get("sessionId") ?? "";
    return (
      searchParams.get("mockPlugin") === "nam" ||
      decodeURIComponent(sessionParam).toLowerCase().includes("nam rack")
    );
  }

  private shouldUseDevNAMMock() {
    return !this.isNative && this.isDevNAMRackSession();
  }

  private getDevNAMMockScenario() {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("mockNAMScenario") ?? "";
  }

  private getDevNAMMockLoadDelayMs() {
    if (typeof window === "undefined") return 0;
    const value = Number(new URLSearchParams(window.location.search).get("mockNAMLoadDelayMs") ?? 0);
    return Number.isFinite(value) ? Math.max(0, Math.min(5000, value)) : 0;
  }

  private getDevNAMMockStateDelayMs() {
    if (typeof window === "undefined") return 0;
    const value = Number(new URLSearchParams(window.location.search).get("mockNAMStateDelayMs") ?? 0);
    return Number.isFinite(value) ? Math.max(0, Math.min(5000, value)) : 0;
  }

  private getDevNAMMockDownloadDelayMs() {
    if (typeof window === "undefined") return 0;
    const value = Number(new URLSearchParams(window.location.search).get("mockNAMDownloadDelayMs") ?? 0);
    return Number.isFinite(value) ? Math.max(0, Math.min(10000, value)) : 0;
  }

  private getDevNAMMockPrepareDelayMs() {
    if (typeof window === "undefined") return 0;
    const value = Number(new URLSearchParams(window.location.search).get("mockNAMPrepareDelayMs") ?? 0);
    return Number.isFinite(value) ? Math.max(0, Math.min(5000, value)) : 0;
  }

  private shouldFailDevNAMReadbackOnce() {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mockNAMReadbackFailOnce") === "1";
  }

  private getDevNAMCatalogTones(): NAMCatalogTone[] {
    const seedTones: NAMCatalogTone[] = [
      {
        id: 53101,
        title: "Crisp Twin Clean A2",
        description: "Bright clean capture voiced for single-coil guitars, light compression, and a wide cabinet image.",
        gear: "full-rig",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 18420,
        favorites_count: 936,
        a2_models_count: 1,
        sortBucket: "latest newest trending clean",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53101",
        character: ["clean", "bright", "single coil", "studio"],
        instrument: ["guitar"],
        models: [{
          id: 5310102,
          model_id: 5310102,
          tone_id: 53101,
          name: "Crisp Twin Clean A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/crisp-twin-clean-a2.nam",
          size: "16 MB",
          character: ["clean", "bright"],
          inputCalibrationDb: -12,
          normalization: { mode: "A2 calibrated", targetLufs: -18, peakDb: -1 },
        }],
      },
      {
        id: 53102,
        title: "Jazz Chorus Glass",
        description: "Stereo clean platform with polished chorus character and a tight low end for neck and middle pickup sounds.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 12780,
        favorites_count: 642,
        a2_models_count: 1,
        sortBucket: "latest newest trending clean",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53102",
        character: ["clean", "chorus", "bright"],
        instrument: ["guitar"],
        models: [{
          id: 5310202,
          model_id: 5310202,
          tone_id: 53102,
          name: "JC Glass A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/jc-glass-a2.nam",
          size: "14 MB",
        }],
      },
      {
        id: 53103,
        title: "Edge Clean Breakup",
        description: "Touch-sensitive edge-of-breakup amp capture for strummed chords, country lines, and blues rhythm parts.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 9320,
        favorites_count: 481,
        a1_models_count: 1,
        sortBucket: "latest newest downloads-all-time trending",
        architecture: 1,
        url: "https://www.tone3000.com/tones/53103",
        character: ["clean", "crunch", "dynamic"],
        instrument: ["guitar"],
        models: [{
          id: 5310301,
          model_id: 5310301,
          tone_id: 53103,
          name: "Edge Clean A1",
          architecture_version: 1,
          model_url: "https://example.invalid/openstudio/nam/edge-clean-a1.nam",
          size: "11 MB",
        }],
      },
      {
        id: 53104,
        title: "Studio Boost Pedal",
        description: "Transparent pedal capture intended before clean and crunch amp models.",
        gear: "pedal",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 6120,
        favorites_count: 314,
        a2_models_count: 1,
        sortBucket: "latest newest trending pedals",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53104",
        character: ["boost", "clean"],
        instrument: ["guitar"],
        models: [{
          id: 5310402,
          model_id: 5310402,
          tone_id: 53104,
          name: "Studio Boost A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/studio-boost-a2.nam",
          size: "9 MB",
        }],
      },
      {
        id: 53105,
        title: "Glass Drive 808",
        description: "Low-noise drive pedal NAM capture with mid push for pre-amp tightening.",
        gear: "pedal drive",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 5900,
        favorites_count: 288,
        a2_models_count: 1,
        sortBucket: "latest newest trending pedals drive",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53105",
        character: ["drive", "overdrive", "tight"],
        instrument: ["guitar"],
        models: [{
          id: 5310502,
          model_id: 5310502,
          tone_id: 53105,
          name: "Glass Drive 808 A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/glass-drive-808-a2.nam",
          size: "9 MB",
          gear_type: "drive",
        }],
      },
      {
        id: 53106,
        title: "Velvet Fuzz Box",
        description: "Rounded fuzz pedal capture for sustain, octave-like bloom, and pushed leads.",
        gear: "pedal fuzz",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 5480,
        favorites_count: 271,
        a2_models_count: 1,
        sortBucket: "latest newest trending pedals fuzz",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53106",
        character: ["fuzz", "sustain"],
        instrument: ["guitar"],
        models: [{
          id: 5310602,
          model_id: 5310602,
          tone_id: 53106,
          name: "Velvet Fuzz Box A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/velvet-fuzz-box-a2.nam",
          size: "10 MB",
          gear_type: "fuzz",
        }],
      },
      {
        id: 53107,
        title: "Modern Distortion Pedal",
        description: "High-gain distortion pedal NAM capture for aggressive pre-amp rhythm tones.",
        gear: "pedal distortion",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 5120,
        favorites_count: 244,
        a2_models_count: 1,
        sortBucket: "latest newest trending pedals distortion",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53107",
        character: ["distortion", "high gain"],
        instrument: ["guitar"],
        models: [{
          id: 5310702,
          model_id: 5310702,
          tone_id: 53107,
          name: "Modern Distortion Pedal A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/modern-distortion-pedal-a2.nam",
          size: "10 MB",
          gear_type: "distortion",
        }],
      },
      {
        id: 53108,
        title: "Open Overdrive",
        description: "Open, amp-like overdrive NAM capture for stacking into clean and edge amps.",
        gear: "pedal overdrive",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 4880,
        favorites_count: 236,
        a2_models_count: 1,
        sortBucket: "latest newest trending pedals overdrive",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53108",
        character: ["overdrive", "drive", "open"],
        instrument: ["guitar"],
        models: [{
          id: 5310802,
          model_id: 5310802,
          tone_id: 53108,
          name: "Open Overdrive A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/open-overdrive-a2.nam",
          size: "9 MB",
          gear_type: "overdrive",
        }],
      },
      {
        id: 53109,
        title: "Ribbon 2x12 Cabinet IR",
        description: "Cabinet impulse response with ribbon mic warmth for the Cab/IR module.",
        gear: "cabinet-ir",
        platform: "ir",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 4380,
        favorites_count: 214,
        sortBucket: "latest newest trending ir cabinet cab",
        architecture: 0,
        url: "https://www.tone3000.com/tones/53109",
        character: ["cabinet", "ir", "ribbon"],
        instrument: ["guitar"],
        models: [{
          id: 5310901,
          model_id: 5310901,
          tone_id: 53109,
          name: "Ribbon 2x12 Cabinet IR",
          architecture_version: 0,
          model_url: "https://example.invalid/openstudio/ir/ribbon-2x12-cab.wav",
          size: "2 MB",
          gear_type: "cabinet-ir",
        }],
      },
      {
        id: 53110,
        title: "Warehouse Verb Space IR",
        description: "Large room convolution source material; not a cabinet IR target.",
        gear: "space-ir",
        platform: "ir",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 3180,
        favorites_count: 188,
        sortBucket: "latest newest trending ir space reverb room convolution",
        architecture: 0,
        url: "https://www.tone3000.com/tones/53110",
        character: ["space", "reverb ir", "convolution"],
        instrument: ["guitar"],
        models: [{
          id: 5311001,
          model_id: 5311001,
          tone_id: 53110,
          name: "Warehouse Verb Space IR",
          architecture_version: 0,
          model_url: "https://example.invalid/openstudio/ir/warehouse-verb-space.wav",
          size: "3 MB",
          gear_type: "space-ir",
        }],
      },
    ];

    const rackRailTones: NAMCatalogTone[] = [
      {
        id: 67139,
        title: "Headbangers Ball Amp Pack IR/RAW",
        description: "Deterministic multi-capture QA pack with matched RAW amp-only and cab-embedded variants.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "OpenStudio QA",
        user: { username: "openstudio-qa" },
        downloads_count: 4980,
        favorites_count: 301,
        a2_models_count: 4,
        sortBucket: "trending high gain modern metal pack raw ir",
        architecture: 2,
        url: "https://www.tone3000.com/tones/67139",
        character: ["metal", "high gain", "raw", "full rig"],
        instrument: ["guitar"],
        models: [
          {
            id: 6713901,
            model_id: 6713901,
            tone_id: 67139,
            name: "Headbangers Ball 01 RAW",
            architecture_version: 2,
            model_url: "https://example.invalid/openstudio/nam/headbangers-ball-01-raw.nam",
            size: "17 MB",
          },
          {
            id: 6713902,
            model_id: 6713902,
            tone_id: 67139,
            name: "Headbangers Ball 01 IR",
            architecture_version: 2,
            model_url: "https://example.invalid/openstudio/nam/headbangers-ball-01-ir.nam",
            size: "19 MB",
          },
          {
            id: 6713903,
            model_id: 6713903,
            tone_id: 67139,
            name: "Headbangers Ball 02 RAW",
            architecture_version: 2,
            model_url: "https://example.invalid/openstudio/nam/headbangers-ball-02-raw.nam",
            size: "17 MB",
          },
          {
            id: 6713904,
            model_id: 6713904,
            tone_id: 67139,
            name: "Headbangers Ball 02 IR",
            architecture_version: 2,
            model_url: "https://example.invalid/openstudio/nam/headbangers-ball-02-ir.nam",
            size: "19 MB",
          },
        ],
      },
      {
        id: 53204,
        title: "Ambient Glow",
        description: "Wide clean-to-glow full rig with soft highs and a polished studio cabinet image.",
        gear: "full-rig",
        platform: "nam",
        license: "Free",
        creator: "ToneDev",
        user: { username: "ToneDev" },
        downloads_count: 2300,
        favorites_count: 123,
        a2_models_count: 1,
        sortBucket: "latest newest trending ambient clean",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53204",
        character: ["ambient", "clean", "wide"],
        instrument: ["guitar"],
        models: [{
          id: 5320402,
          model_id: 5320402,
          tone_id: 53204,
          name: "Ambient Glow A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/ambient-glow-a2.nam",
          size: "15 MB",
          inputCalibrationDb: -12,
          normalization: { mode: "A2 calibrated", targetLufs: -18, peakDb: -1 },
        }],
      },
      {
        id: 53203,
        title: "Classic Crunch",
        description: "Classic mid-gain amp capture with firm lows and pick-responsive upper mids.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "Scott M.",
        user: { username: "Scott M." },
        downloads_count: 3600,
        favorites_count: 210,
        a2_models_count: 1,
        sortBucket: "latest newest trending crunch rock",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53203",
        character: ["rock", "crunch", "classic"],
        instrument: ["guitar"],
        models: [{
          id: 5320302,
          model_id: 5320302,
          tone_id: 53203,
          name: "Classic Crunch A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/classic-crunch-a2.nam",
          size: "18 MB",
          inputCalibrationDb: -12,
          normalization: { mode: "A2 calibrated", targetLufs: -18, peakDb: -1 },
        }],
      },
      {
        id: 53202,
        title: "High Gain Modern",
        description: "Tight modern high-gain capture for fast rhythm parts and saturated leads.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "Alex R.",
        user: { username: "Alex R." },
        downloads_count: 5100,
        favorites_count: 342,
        a2_models_count: 1,
        sortBucket: "latest newest trending high gain modern metal",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53202",
        character: ["metal", "modern", "high gain"],
        instrument: ["guitar"],
        models: [{
          id: 5320202,
          model_id: 5320202,
          tone_id: 53202,
          name: "High Gain Modern A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/high-gain-modern-a2.nam",
          size: "17 MB",
        }],
      },
      {
        id: 53201,
        title: "Blues Breaker",
        description: "Blues combo-style breakup with rounded highs and a touch-sensitive feel.",
        gear: "amp",
        platform: "nam",
        license: "Free",
        creator: "VintageRig",
        user: { username: "VintageRig" },
        downloads_count: 2000,
        favorites_count: 95,
        a2_models_count: 1,
        sortBucket: "latest newest trending blues vintage",
        architecture: 2,
        url: "https://www.tone3000.com/tones/53201",
        character: ["blues", "vintage", "edge"],
        instrument: ["guitar"],
        models: [{
          id: 5320102,
          model_id: 5320102,
          tone_id: 53201,
          name: "Blues Breaker A2",
          architecture_version: 2,
          model_url: "https://example.invalid/openstudio/nam/blues-breaker-a2.nam",
          size: "13 MB",
        }],
      },
    ];

    const generatedTones: NAMCatalogTone[] = Array.from({ length: 64 }, (_, index) => {
      const ordinal = index + 1;
      const toneId = 52000 - index;
      const modelId = 5200000 - index;
      const isFullRig = ordinal % 3 === 0;
      const arch = ordinal % 5 === 0 ? 1 : 2;
      const title = `${isFullRig ? "Studio Rig" : "Amp Capture"} ${String(ordinal).padStart(2, "0")}`;
      return {
        id: toneId,
        title,
        description: `${isFullRig ? "Full rig" : "Amp"} mock catalog entry for pagination and sort regression coverage.`,
        gear: isFullRig ? "full-rig" : "amp",
        platform: "nam",
        license: "Free",
        creator: ordinal % 2 === 0 ? "OpenStudio QA" : "ToneNet Mock",
        user: { username: ordinal % 2 === 0 ? "openstudio-qa" : "tonenet-mock" },
        downloads_count: Math.max(250, 1800 - ordinal * 17),
        favorites_count: Math.max(12, 90 - ordinal),
        sortBucket: "latest newest trending mock pagination",
        architecture: arch,
        a1_models_count: arch === 1 ? 1 : 0,
        a2_models_count: arch === 2 ? 1 : 0,
        url: `https://www.tone3000.com/tones/${toneId}`,
        character: isFullRig ? ["studio", "full rig"] : ["amp", "utility"],
        instrument: ["guitar"],
        models: [{
          id: modelId,
          model_id: modelId,
          tone_id: toneId,
          name: `${title} A${arch}`,
          architecture_version: arch,
          model_url: `https://example.invalid/openstudio/nam/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-a${arch}.nam`,
          size: `${10 + (ordinal % 9)} MB`,
        }],
      };
    });

    return [...seedTones, ...rackRailTones, ...generatedTones];
  }

  private makeDevNAMInstalledRecord(model: NAMCatalogModel | string): NAMInstalledModel {
    if (typeof model === "string") {
      const name = model.split(/[\\/]/).pop() || "NAM model";
      return {
        name,
        toneTitle: name,
        localPath: model,
        fileSizeBytes: 7_500_000,
        sourceProvider: "tone3000",
        source: "dev-mock",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        manifestUpdatedAt: new Date().toISOString(),
      };
    }

    const modelId = Number(model.model_id ?? model.id ?? 0);
    const toneId = Number(model.tone_id ?? model.toneId ?? 0);
    const modelName = String(model.name ?? model.title ?? "Auditioned NAM model");
    const toneTitle = String(model.toneTitle ?? model.tone_title ?? modelName);
    const architecture = model.architecture_version ?? model.architecture ?? 2;
    const modelUrl = String(model.model_url ?? model.modelUrl ?? "");
    const extensionMatch = modelUrl.match(/\.(wav|aiff|aif|flac|nam)(?:[?#].*)?$/i);
    const localExtension = extensionMatch ? extensionMatch[1].toLowerCase() : "nam";
    return {
      modelId,
      toneId,
      name: modelName,
      toneTitle,
      architecture,
      modelUrl,
      sourceUrl: toneId ? `https://www.tone3000.com/tones/${toneId}` : "",
      license: String(model.license ?? model.license_name ?? "Free"),
      creator: String(model.creator ?? model.creator_name ?? "OpenStudio QA"),
      gearType: String(model.gearType ?? model.gear_type ?? model.gear ?? "amp"),
      localPath: `OpenStudio/NAM/library/dev-preview/${modelName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "nam-model"}.${localExtension}`,
      fileSizeBytes: 8_800_000 + modelId,
      sourceProvider: "tone3000",
      source: "dev-mock",
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      manifestUpdatedAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      lastSeenMetadata: model,
    };
  }

  private getDevNAMInstalledRecords(): NAMInstalledModel[] {
    const models = this.getDevNAMCatalogTones().flatMap((tone) => tone.models ?? []);
    const ready = models[0] ? this.makeDevNAMInstalledRecord(models[0]) : null;
    const update = models[1] ? {
      ...this.makeDevNAMInstalledRecord(models[1]),
      updateAvailable: true,
      updateReason: "Newer A2 capture metadata available",
      updatedAt: new Date(Date.now() - 86400000).toISOString(),
      latestModelId: Number(models[1].model_id ?? models[1].id ?? 0) + 1000,
      latestToneId: Number(models[1].tone_id ?? models[1].toneId ?? 0),
      latestModelUrl: String(models[1].model_url ?? models[1].modelUrl ?? ""),
      latestMetadata: { ...models[1], id: Number(models[1].id ?? 0) + 1000, model_id: Number(models[1].model_id ?? 0) + 1000 },
    } : null;
    const missing = models[2] ? {
      ...this.makeDevNAMInstalledRecord(models[2]),
      missing: true,
      missingSince: new Date(Date.now() - 2 * 86400000).toISOString(),
      localPath: "OpenStudio/NAM/library/missing/edge-clean-a1.nam",
    } : null;

    return [ready, update, missing].filter((record): record is NAMInstalledModel => Boolean(record));
  }


  constructor() {
    installProjectReplyRetirementHandler();
    const juce = typeof window !== "undefined" ? window.__JUCE__ : undefined;
    if (juce?.backend) juce.backend=guardProjectBackend(juce.backend);
    this.isNative = typeof juce !== "undefined";
    if (this.isNative) {
      console.log("NativeBridge: JUCE Object found.");

      // Debugging: Alert the available keys to see what we are working with
      const backend = juce?.backend;
      if (backend) {
        backend.addEventListener?.("automationEditorFlushRequested", (token: unknown) => {
          if (typeof token !== "string") return;
          void this.flushAutomationEditorWrites().then(success =>
            backend.acknowledgeAutomationEditorFlush?.(token, success)).catch(error =>
              console.warn("Automation editor flush acknowledgement failed", error));
        });
        backend.addEventListener?.("pluginCatalogChanged", (data: any) => {
          this.announcePluginCatalogChanged(data?.completionId);
        });

        const keys = Object.keys(backend);
        console.log("NativeBridge: Backend keys:", keys);
        console.log("NativeBridge: Functions available:", {
          addTrack: typeof backend.addTrack,
          removeTrack: typeof backend.removeTrack,
          getAudioDeviceSetup: typeof backend.getAudioDeviceSetup,
          addEventListener: typeof backend.addEventListener,
        });

        // CRITICAL: If no functions are exposed, alert
        if (!backend.addTrack && !backend.getAudioDeviceSetup) {
          void appDialogs.alert("CRITICAL: Native functions NOT exposed!\nOnly keys: " +
              JSON.stringify(keys) +
              "\n\nFalling back to MOCK data!");
        }
      } else {
        void appDialogs.alert("CRITICAL ERROR: window.__JUCE__.backend is missing!");
      }
    } else {
      console.log(
        "NativeBridge: Running in browser mode (no JUCE), using mock data",
      );
    }
  }

  // Subscribe to peak-cache-ready events emitted by C++ after background peak generation.
  registerAutomationEditorFlush(flush: () => Promise<boolean>): () => void {
    this.automationEditorFlushers.add(flush);
    return () => { this.automationEditorFlushers.delete(flush); };
  }

  async flushAutomationEditorWrites(): Promise<boolean> {
    const results = await Promise.allSettled([...this.automationEditorFlushers].map(flush => Promise.resolve().then(flush)));
    return results.every(result => result.status === "fulfilled" && result.value !== false);
  }

  // Returns an unsubscribe function (or no-op in dev mode).
  onPeaksReady(callback: (filePath: string) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener(
        "peaksReady",
        (data: any) => callback(data?.filePath ?? ""),
      );
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  onExternalMediaDragEnter(callback: (data: ExternalMediaDragEvent) => void): () => void {
    return this.subscribeNativeEvent("externalMediaDragEnter", callback);
  }

  onExternalMediaDragMove(callback: (data: ExternalMediaDragEvent) => void): () => void {
    return this.subscribeNativeEvent("externalMediaDragMove", callback);
  }

  onExternalMediaDragLeave(callback: (data: ExternalMediaDragEvent) => void): () => void {
    return this.subscribeNativeEvent("externalMediaDragLeave", callback);
  }

  onExternalMediaDrop(callback: (data: ExternalMediaDragEvent) => void): () => void {
    return this.subscribeNativeEvent("externalMediaDrop", callback);
  }

  onWaveformPreviewReady(callback: (data: WaveformPreviewReadyEvent) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener("waveformPreviewReady", (data: any) => {
        callback({
          requestId: data?.requestId ?? "",
          filePath: data?.filePath ?? "",
          duration: typeof data?.duration === "number" ? data.duration : undefined,
          sampleRate: typeof data?.sampleRate === "number" ? data.sampleRate : undefined,
          numChannels: typeof data?.numChannels === "number" ? data.numChannels : undefined,
          complete: !!data?.complete,
          peaks: parseFlatPeaks((data?.peaks ?? []) as number[]),
        });
      });
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  private subscribeNativeEvent<T>(eventName: string, callback: (data: T) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener(eventName, (data: any) => callback(data as T));
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  onProcessorFaultsChanged(callback: () => void): () => void {
    return this.subscribeNativeEvent("processorFaultsChanged", callback);
  }

  onMIDIDevicesChanged(callback: (ports: { inputs: string[]; outputs: string[] }) => void): () => void {
    return this.subscribeNativeEvent<{ inputs: string[]; outputs: string[] }>("midiDevicesChanged", ports => {
      if (Array.isArray(ports?.inputs) && ports.inputs.every(name => typeof name === "string")
          && Array.isArray(ports.outputs) && ports.outputs.every(name => typeof name === "string")) callback(ports);
    });
  }

  onRecordingWriteFailure(callback: (failures: Array<{ trackId: string; path: string; reason: number }>) => void): () => void {
    return this.subscribeNativeEvent("recordingWriteFailure", data => {
      if (Array.isArray(data)) callback(data);
    });
  }

  // Subscribe to pitch analysis completion events from C++ background thread.
  // Returns an unsubscribe function (or no-op in dev mode).
  onPitchAnalysisComplete(callback: (data: PitchContourData) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener(
        "pitchAnalysisComplete",
        (data: any) => callback(data),
      );
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  // Subscribe to pitch correction completion events (emitted when WORLD vocoder finishes).
  // Returns an unsubscribe function (or no-op in dev mode).
  onPitchCorrectionComplete(callback: (data: PitchCorrectionCompletionData) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener(
        "pitchCorrectionComplete",
        (data: any) => callback(data),
      );
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  // Subscribe to transport position updates from C++ (emitted at 10Hz).
  // Returns an unsubscribe function (or no-op in dev mode).
  onTransportUpdate(callback: (data: { position: number; isPlaying: boolean; metronomePracticeEnabled?: boolean; requestToken?: string }) => void): () => void {
    const backend = this.getBackend();
    if (this.isNative && backend?.addEventListener) {
      const listener = backend.addEventListener("transportUpdate", (data: any) => {
        callback(data);
      });
      return () => backend?.removeEventListener?.(listener);
    }
    return () => {};
  }

  // Set callback for meter update events from C++
  onMeterUpdate(
    callback: (data: {
      trackLevels: Record<string, number>;
      midiInputLevels?: Record<string, number>;
      trackClipping?: Record<string, boolean>;
      masterLevel: number;
      masterClipping?: boolean;
      timestamp: number;
      projectDocumentContext?: string;
    }) => void,
  ) {
    const backend = this.getBackend();
    if (!this.isNative || !backend?.addEventListener) return;

    backend.addEventListener("meterUpdate", (data: any) => {
      if (!this.projectDocumentContext || data?.projectDocumentContext===this.projectDocumentContext) callback(data);
    });
  }

  // CORRECTED: Call native functions directly as methods
  async addTrack(explicitId?: string, initialType?: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.addTrack) {
      if (explicitId || initialType) {
        return await window.__JUCE__.backend.addTrack(explicitId || "", initialType || "");
      } else {
        return await window.__JUCE__.backend.addTrack();
      }
    } else {
      const id =
        explicitId || "Mock_Track_" + Math.random().toString(36).substr(2, 9);
      console.log("Mock: addTrack", id);
      return id;
    }
  }

  async removeTrack(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeTrack) {
      return await window.__JUCE__.backend.removeTrack(trackId);
    } else {
      console.log("Mock: removeTrack", trackId);
      return true;
    }
  }

  async reorderTrack(trackId: string, newPosition: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.reorderTrack) {
      return await window.__JUCE__.backend.reorderTrack(trackId, newPosition);
    } else {
      console.log("Mock: reorderTrack", trackId, newPosition);
      return true;
    }
  }

  private mockAudioSetup: AudioDeviceSetupResponse | null = null;

  async queryAudioDeviceSetup(draft: AudioDeviceDraft): Promise<AudioDeviceSetupResponse> {
    if (this.isNative) {
      if (!window.__JUCE__?.backend.queryAudioDeviceSetup)
        throw new Error("Audio device discovery requires the updated desktop app. Rebuild and restart OpenStudio.");
      return window.__JUCE__.backend.queryAudioDeviceSetup(draft);
    }
    const asio = draft.audioDeviceType === "ASIO";
    const inputs = asio ? ["Mock ASIO", "Mock USB ASIO"] : ["Mock In", "Mic 1"];
    const outputs = asio ? inputs : ["Mock Out", "Speakers"];
    const outputDevice = outputs.includes(draft.outputDevice) ? draft.outputDevice : outputs[0];
    const inputDevice = asio ? outputDevice : inputs.includes(draft.inputDevice) ? draft.inputDevice : inputs[0];
    const sampleRates = outputDevice === "Speakers" ? [48000] : [44100, 48000, 96000];
    const sampleRate = sampleRates.includes(draft.sampleRate) ? draft.sampleRate : sampleRates[0];
    const bufferSizes = outputDevice === "Speakers" ? [480, 960] : sampleRate === 96000 ? [128, 256, 512] : [64, 128, 256, 512, 1024];
    const bufferSize = bufferSizes.includes(draft.bufferSize) ? draft.bufferSize : bufferSizes[0];
    const current = { ...draft, inputDevice, outputDevice, sampleRate, bufferSize };
    const labels = { inputDevice: "Input device", outputDevice: "Output device", sampleRate: "Sample rate", bufferSize: "Buffer size" };
    const adjustments = (Object.keys(labels) as Array<keyof typeof labels>)
      .filter((key) => draft[key] !== current[key])
      .map((key) => `${labels[key]} adjusted to ${current[key]}.`);
    return { current, inputs, outputs, sampleRates, bufferSizes,
      availableTypes: ["Mock", "ASIO", "Windows Audio", "Windows Audio (Exclusive Mode)", "Windows Audio (Low Latency Mode)"],
      capabilityStatus: "reported", adjustments };
  }

  async applyAudioDeviceSetup(draft: AudioDeviceDraft): Promise<AudioDeviceApplyResult> {
    if (this.isNative) {
      if (!window.__JUCE__?.backend.applyAudioDeviceSetup)
        throw new Error("Applying audio settings requires the updated desktop app.");
      return window.__JUCE__.backend.applyAudioDeviceSetup(draft);
    }
    const setup = await this.queryAudioDeviceSetup(draft);
    this.mockAudioSetup = setup;
    return { success: true, setup };
  }

  async getAudioDeviceSetup(): Promise<AudioDeviceSetupResponse> {
    if (this.isNative && window.__JUCE__?.backend.getAudioDeviceSetup) {
      try {
        return await window.__JUCE__.backend.getAudioDeviceSetup();
      } catch (error) {
        console.error(
          "[NativeBridge] Error calling getAudioDeviceSetup:",
          error,
        );
        throw error;
      }
    } else {
      // Mock Data
      return this.mockAudioSetup ?? {
        current: {
          audioDeviceType: "Mock",
          inputDevice: "Mock In",
          outputDevice: "Mock Out",
          sampleRate: 44100,
          bufferSize: 512,
        },
        availableTypes: ["Mock", "ASIO", "Windows Audio", "Windows Audio (Exclusive Mode)", "Windows Audio (Low Latency Mode)"],
        inputs: ["Mock In", "Mic 1"],
        outputs: ["Mock Out", "Speakers"],
        sampleRates: [44100, 48000],
        bufferSizes: [8, 16, 32, 64, 128, 256, 512, 1024],
      };
    }
  }

  async openAudioDeviceControlPanel(): Promise<AudioDeviceControlPanelResult> {
    if (this.isNative && window.__JUCE__?.backend.openAudioDeviceControlPanel) {
      return await window.__JUCE__.backend.openAudioDeviceControlPanel();
    }

    return {
      success: false,
      opened: false,
      restartRequested: false,
      error: "The native audio-driver control panel is available in the desktop app only.",
    };
  }

  async setAudioDeviceSetup(config: any): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setAudioDeviceSetup) {
      const result = await window.__JUCE__.backend.setAudioDeviceSetup(config);
      if (typeof result === "boolean") return result;
      if (!result.success) throw new Error(result.error || "Audio device rejected the requested configuration");
      return true;
    } else {
      console.log("Mock: setAudioDeviceSetup", config);
      return true;
    }
  }

  // Track Control (Phase 1)
  // Track Control (Phase 1)
  async setTrackRecordArm(trackId: string, armed: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackRecordArm) {
      return await window.__JUCE__.backend.setTrackRecordArm(trackId, armed);
    } else {
      console.log(
        `[NativeBridge] Mock setTrackRecordArm: track ${trackId}, armed: ${armed}`,
      );
      return true;
    }
  }

  private mockMonitoringMode: AudioMonitoringMode = "automatic";
  async getAudioMonitoringMode(): Promise<AudioMonitoringMode> {
    if (!this.isNative) return this.mockMonitoringMode;
    const mode = await window.__JUCE__?.backend.getAudioMonitoringMode?.();
    if (mode === "automatic" || mode === "direct" || mode === "manual") return mode;
    throw new Error("Audio input monitoring preferences unavailable");
  }

  async setAudioMonitoringMode(mode: AudioMonitoringMode): Promise<boolean> {
    if (this.isNative) return (await window.__JUCE__?.backend.setAudioMonitoringMode?.(mode)) === true;
    this.mockMonitoringMode = mode;
    return true;
  }

  async setTrackInputMonitoring(
    trackId: string,
    enabled: boolean,
    monitorAutoOff?: boolean,
  ): Promise<boolean> {
    if (this.isNative) {
      const setInputMonitoring = window.__JUCE__?.backend.setTrackInputMonitoring;
      if (!setInputMonitoring) return false;
      if (monitorAutoOff !== undefined)
        return await setInputMonitoring.call(window.__JUCE__?.backend, trackId, enabled, monitorAutoOff);
      return await setInputMonitoring.call(window.__JUCE__?.backend, trackId, enabled);
    }

    console.log(
      `[NativeBridge] Mock setTrackInputMonitoring: track ${trackId}, enabled: ${enabled}`,
    );
    return true;
  }

  async setTrackInputChannels(
    trackId: string,
    startChannel: number,
    numChannels: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackInputChannels) {
      return await window.__JUCE__.backend.setTrackInputChannels(
        trackId,
        startChannel,
        numChannels,
      );
    } else {
      console.log(
        `[NativeBridge] Mock setTrackInputChannels: track ${trackId}, ${startChannel}-${startChannel + numChannels - 1}`,
      );
      return true;
    }
  }

  // Volume/Pan/Mute/Solo (Phase 1)
  // Volume/Pan/Mute/Solo (Phase 1)
  async setTrackVolume(trackId: string, volumeDB: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackVolume) {
      return await window.__JUCE__.backend.setTrackVolume(trackId, volumeDB);
    } else {
      console.log(
        `[NativeBridge] Mock setTrackVolume: track ${trackId}, ${volumeDB} dB`,
      );
      return true;
    }
  }

  async setAssistedStrip(trackId: string, coefficients: number[]): Promise<boolean> {
    if (!this.isNative) return true;
    const apply = window.__JUCE__?.backend.setAssistedStrip;
    if (!apply) return coefficients.length === 0;
    return await apply(trackId, coefficients);
  }

  async setTrackPan(trackId: string, pan: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackPan) {
      return await window.__JUCE__.backend.setTrackPan(trackId, pan);
    } else {
      console.log(`[NativeBridge] Mock setTrackPan: track ${trackId}, ${pan}`);
      return true;
    }
  }

  async setTrackMute(trackId: string, muted: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMute) {
      return await window.__JUCE__.backend.setTrackMute(trackId, muted);
    } else {
      console.log(
        `[NativeBridge] Mock setTrackMute: track ${trackId}, ${muted}`,
      );
      return true;
    }
  }

  async setTrackSoloSafe(trackId: string, safe: boolean): Promise<boolean> {
    if (this.isNative) return await window.__JUCE__?.backend.setTrackSoloSafe?.(trackId, safe) ?? false;
    return true;
  }

  async setTrackSolo(trackId: string, soloed: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSolo) {
      return await window.__JUCE__.backend.setTrackSolo(trackId, soloed);
    } else {
      console.log(
        `[NativeBridge] Mock setTrackSolo: track ${trackId}, ${soloed}`,
      );
      return true;
    }
  }

  // Transport Control (Phase 2)
  async setTransportPlaying(playing: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTransportPlaying) {
      return this.changeTransport("playing", playing, () => window.__JUCE__!.backend.setTransportPlaying!(playing));
    } else {
      console.log(`[NativeBridge] Mock setTransportPlaying: ${playing}`);
      return true;
    }
  }

  async setTransportRecording(recording: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTransportRecording) {
      return this.changeTransport("recording", recording, () => window.__JUCE__!.backend.setTransportRecording!(recording));
    } else {
      console.log(`[NativeBridge] Mock setTransportRecording: ${recording}`);
      return true;
    }
  }

  async startPreparedRecording(): Promise<boolean> {
    if (!this.isNative) return true;
    // Older binaries must fail closed; two independent IPC calls would restore
    // the timeline-before-writer race this operation is designed to remove.
    if (!this.getBackend()?.setTransportStateWithToken) return false;
    return this.changeTransport("preparedRecording", true, async () => false);
  }

  // Punch In/Out (Phase 3.1)
  async configureRecordingCycle(enabled: boolean, start: number, end: number): Promise<"audio" | "transport" | "off"> {
    const configure = this.getBackend()?.configureRecordingCycle;
    if (!configure) return enabled ? "transport" : "off";
    const mode = await configure(enabled, start, end);
    if (mode === "audio" || mode === "transport" || mode === "off") return mode;
    throw new Error(mode || "Unable to configure recording cycle.");
  }

  async setPunchRange(startTime: number, endTime: number, enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setPunchRange) {
      return await window.__JUCE__.backend.setPunchRange(startTime, endTime, enabled);
    }
    console.log(`[NativeBridge] Mock setPunchRange: ${startTime}-${endTime} enabled=${enabled}`);
    return true;
  }

  // Record-Safe (Phase 3.3)
  async setTrackRecordSafe(trackId: string, safe: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackRecordSafe) {
      return await window.__JUCE__.backend.setTrackRecordSafe(trackId, safe);
    }
    console.log(`[NativeBridge] Mock setTrackRecordSafe: ${trackId} safe=${safe}`);
    return true;
  }

  async getTrackRecordSafe(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getTrackRecordSafe) {
      return await window.__JUCE__.backend.getTrackRecordSafe(trackId);
    }
    return false;
  }

  async setTempo(bpm: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTempo) {
      return await window.__JUCE__.backend.setTempo(bpm);
    } else {
      console.log(`[NativeBridge] Mock setTempo: ${bpm} BPM`);
      return true;
    }
  }

  async getTempo(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getTempo) {
      return await window.__JUCE__.backend.getTempo();
    } else {
      return 120;
    }
  }

  async getTransportPosition(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getTransportPosition) {
      return await window.__JUCE__.backend.getTransportPosition();
    } else {
      return 0;
    }
  }

  async setAutomationTrimValue(trackId: string, db: number, param = "trim_volume"): Promise<boolean> {
    if (!Number.isFinite(db)) return false;
    return this.getBackend()?.setAutomationTrimValue?.(trackId, Math.max(-60, Math.min(12, db)), param) ?? !this.isNative;
  }
  async getAutomationTrimValue(trackId: string): Promise<number> {
    return this.getBackend()?.getAutomationTrimValue?.(trackId) ?? 0;
  }

  async setTransportPosition(seconds: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTransportPosition) {
      return this.changeTransport("position", seconds, () => window.__JUCE__!.backend.setTransportPosition!(seconds));
    } else {
      console.log(`[NativeBridge] Mock setTransportPosition: ${seconds}s`);
      return true;
    }
  }

  isTransportUpdateCurrent(data: { requestToken?: string }): boolean {
    if (typeof data.requestToken === "string" && this.transportRequestToken) return data.requestToken === this.transportRequestToken;
    return this.transportRequestsPending === 0;
  }

  private async changeTransport(action: "position" | "playing" | "recording" | "preparedRecording", value: number | boolean, legacy: () => Promise<boolean>): Promise<boolean> {
    const epoch = getProjectEpoch();
    const previous = this.transportRequestToken;
    const token = `${this.transportTokenPrefix}:${++this.transportRequestSequence}`;
    this.transportRequestToken = token;
    ++this.transportRequestsPending;
    try {
      const backend = this.getBackend();
      const result = backend?.setTransportStateWithToken ? await backend.setTransportStateWithToken(action, value, token) : await legacy();
      const success = typeof result === "boolean" ? result : result.success;
      if (success && typeof result !== "boolean" && this.transportRequestToken === token && epoch === getProjectEpoch())
        for (const event of result.parameterEdits ?? [])
          for (const callback of this.eventListeners.get("pluginParameterEdit") ?? []) callback({ ...(event as object), transportFlush: true });
      if (!success && this.transportRequestToken === token) this.transportRequestToken = previous;
      return success;
    } catch (error) {
      if (this.transportRequestToken === token) this.transportRequestToken = previous;
      throw error;
    } finally { --this.transportRequestsPending; }
  }

  // Metronome & Time Signature (Phase 3)
  async setMetronomeEnabled(enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMetronomeEnabled) {
      return await window.__JUCE__.backend.setMetronomeEnabled(enabled);
    }
    if (this.isNative) return false;
    this.mockMetronomeEnabled = enabled;
    return true;
  }

  async setMetronomePracticeEnabled(enabled: boolean): Promise<boolean> {
    if (!this.isNative) this.mockPracticeTimer = { status: "idle", duration: 0, elapsed: 0 };
    if (this.isNative) {
      return await window.__JUCE__?.backend.setMetronomePracticeEnabled?.(enabled) ?? false;
    }
    return true;
  }

  private mockPracticeTimer: PracticeTimerState = { status: "idle", duration: 0, elapsed: 0 };
  private mockPracticeTimerStarted = 0;
  async getPracticeTimer(): Promise<PracticeTimerState> {
    if (this.isNative) return await window.__JUCE__?.backend.getPracticeTimer?.() ?? { status: "idle", duration: 0, elapsed: 0 };
    const state = this.mockPracticeTimer;
    if (state.status !== "running") return { ...state };
    const elapsed = state.elapsed + (performance.now() - this.mockPracticeTimerStarted) / 1000;
    if (state.duration > 0 && elapsed >= state.duration)
      return this.mockPracticeTimer = { ...state, status: "finished", elapsed: state.duration };
    return { ...state, elapsed };
  }
  async controlPracticeTimer(action: "start" | "pause" | "resume" | "reset", duration = 0): Promise<boolean> {
    if (this.isNative) return await window.__JUCE__?.backend.controlPracticeTimer?.(action, duration) ?? false;
    const state = await this.getPracticeTimer();
    this.mockPracticeTimer = action === "reset" ? { ...state, status: "idle", elapsed: 0 }
      : action === "start" ? { status: "running", elapsed: 0, duration }
      : { ...state, status: action === "pause" ? "paused" : "running" };
    this.mockPracticeTimerStarted = performance.now();
    return true;
  }

  async setMetronomeVolume(volume: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMetronomeVolume) {
      return await window.__JUCE__.backend.setMetronomeVolume(volume);
    }
    return !this.isNative;
  }

  async isMetronomeEnabled(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.isMetronomeEnabled) {
      return await window.__JUCE__.backend.isMetronomeEnabled();
    }
    return this.isNative ? false : this.mockMetronomeEnabled;
  }

  async setTimeSignature(
    numerator: number,
    denominator: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTimeSignature) {
      return await window.__JUCE__.backend.setTimeSignature(
        numerator,
        denominator,
      );
    }
    return false;
  }

  async getTimeSignature(): Promise<{
    numerator: number;
    denominator: number;
  }> {
    if (this.isNative && window.__JUCE__?.backend.getTimeSignature) {
      return await window.__JUCE__.backend.getTimeSignature();
    }
    return { numerator: 4, denominator: 4 };
  }

  async setMetronomeAccentBeats(accentBeats: boolean[]): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMetronomeAccentBeats) {
      return await window.__JUCE__.backend.setMetronomeAccentBeats(accentBeats);
    }
    console.log("[NativeBridge] Mock setMetronomeAccentBeats:", accentBeats);
    return true;
  }

  async renderMetronomeToFile(
    startTime: number,
    endTime: number,
  ): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.renderMetronomeToFile) {
      return await window.__JUCE__.backend.renderMetronomeToFile(
        startTime,
        endTime,
      );
    }
    console.log(
      `[NativeBridge] Mock renderMetronomeToFile: ${startTime} - ${endTime}`,
    );
    return "";
  }

  // Recording
  async getLastCompletedClips(): Promise<
    Array<{
      trackId: string;
      filePath: string;
      startTime: number;
      duration: number;
      sourceOffset?: number;
    }>
  > {
    if (this.isNative && window.__JUCE__?.backend.getLastCompletedClips) {
      console.log("[audio.record] NativeBridge.getLastCompletedClips");
      return await window.__JUCE__.backend.getLastCompletedClips();
    }
    return [];
  }

  async getLastCompletedMIDIClips(): Promise<
    Array<{
      trackId: string;
      startTime: number;
      duration: number;
      filePath?: string;
      events: Array<{
        timestamp: number;
        type: string;
        note?: number;
        releaseVelocity?: number;
        velocity?: number;
        controller?: number;
        value?: number;
        channel?: number;
      }>;
    }>
  > {
    if (this.isNative && window.__JUCE__?.backend.getLastCompletedMIDIClips) {
      const clips = await window.__JUCE__.backend.getLastCompletedMIDIClips();
      if (!Array.isArray(clips)) {
        console.warn("[NativeBridge] getLastCompletedMIDIClips returned a non-array payload", clips);
        return [];
      }

      return clips.map((clip) => ({
        ...clip,
        events: Array.isArray(clip?.events) ? clip.events : [],
      }));
    }
    return [];
  }

  async getActiveRecordingMIDIPreviews(
    requests: ActiveRecordingMIDIPreviewRequest[],
  ): Promise<ActiveRecordingMIDIPreviewResponse[]> {
    if (this.isNative && window.__JUCE__?.backend.getActiveRecordingMIDIPreviews) {
      return await window.__JUCE__.backend.getActiveRecordingMIDIPreviews(requests);
    }
    return [];
  }

  async getTrackMIDINoteActivity(trackId: string, maxAgeMs = 1200): Promise<TrackMIDINoteActivity[]> {
    if (this.isNative && window.__JUCE__?.backend.getTrackMIDINoteActivity) {
      return await window.__JUCE__.backend.getTrackMIDINoteActivity(trackId, maxAgeMs);
    }
    return [];
  }

  // Live recording waveform - get peaks for recording in progress
  async getRecordingPeaks(
    trackId: string,
    samplesPerPixel: number,
    numPixels: number,
    startSample = 0,
  ): Promise<WaveformPeak[]> {
    if (this.isNative && window.__JUCE__?.backend.getRecordingPeaks) {
      const flat = await window.__JUCE__.backend.getRecordingPeaks(
        trackId,
        samplesPerPixel,
        numPixels,
        startSample,
      );
      return parseFlatPeaks(flat as unknown as number[]);
    } else {
      // Mock: generate fake live recording waveform data
      const peaks: WaveformPeak[] = [];
      for (let i = 0; i < numPixels; i++) {
        // Simulate recording waveform with some randomness
        const amplitude = 0.3 + Math.random() * 0.4;
        peaks.push({
          channels: [
            { min: -amplitude, max: amplitude },
            { min: -amplitude * 0.9, max: amplitude * 0.9 },
          ],
        });
      }
      return peaks;
    }
  }

  async getAudioDebugSnapshot(): Promise<AudioDebugSnapshot> {
    if (this.isNative && window.__JUCE__?.backend.getAudioDebugSnapshot) {
      const snapshot = await window.__JUCE__.backend.getAudioDebugSnapshot();
      return snapshot;
    }
    const mockParams = typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
    const mockNumber = (name: string, fallback: number) => {
      const rawValue = mockParams?.get(name);
      if (rawValue === null || rawValue === undefined || rawValue.trim() === "") return fallback;
      const value = Number(rawValue);
      return Number.isFinite(value) && value >= 0 ? value : fallback;
    };
    const mockDeadlineMisses = Math.trunc(mockNumber("mockAudioDeadlineMisses", 0));
    const mockDeadlineCluster = Math.trunc(mockNumber(
      "mockAudioDeadlineCluster",
      mockDeadlineMisses > 0 ? 1 : 0,
    ));
    const mockDeadlineAgeCallbacks = Math.trunc(mockNumber("mockAudioDeadlineAgeCallbacks", 0));
    const mockDeadlineProcessMs = mockNumber("mockAudioDeadlineProcessMs", 0);
    const mockAudioDeviceXRuns = Math.trunc(mockNumber("mockAudioDeviceXRuns", 0));
    const mockLastCallbackCounter = 10000;
    const mockRecording = mockParams?.get("mockAudioRecording") === "1";
    const fallbackSnapshot = {
      transportPlaying: mockRecording,
      transportRecording: mockRecording,
      transportPosition: 0,
      sampleRate: 48000,
      blockSize: 128,
      playbackClipCount: 0,
      activeOutputChannels: 0,
      lastCallbackCounter: mockLastCallbackCounter,
      lastAudioCallbackProcessMs: 0.64,
      maxAudioCallbackProcessMs: Math.max(0.82, mockDeadlineProcessMs),
      audioCallbackDeadlineMissCount: mockDeadlineMisses,
      lastAudioCallbackDeadlineMissCounter: mockDeadlineMisses > 0
        ? Math.max(1, mockLastCallbackCounter - mockDeadlineAgeCallbacks)
        : 0,
      audioCallbackDeadlineMissBurstCount: mockDeadlineCluster,
      lastAudioCallbackDeadlineMissProcessMs: mockDeadlineProcessMs,
      lastAudioCallbackDeadlineMissWhileRecording: mockRecording,
      audioDeviceXRunCount: mockAudioDeviceXRuns,
      audioCallbackTrackBufferResizeCount: 0,
      audioCallbackPitchScrubBufferResizeCount: 0,
      audioCallbackSidechainBufferResizeCount: 0,
      spectrumFftPublishCount: 0,
      spectrumFftLockMissCount: 0,
      postTrackPlaybackPeak: 0,
      postMonitoringInputPeak: 0.17,
      postMasterFxPeak: 0,
      postMonitoringFxPeak: 0,
      finalOutputPeak: 0,
      tunerFrequencyHz: 329.2,
      tunerMidiNote: 64,
      tunerNoteName: "E4",
      tunerCents: -2.2,
      tunerConfidence: 0.86,
      tunerInputLevelDb: -21.4,
      tunerSignalPresent: true,
      tunerPitchLocked: true,
      tunerUpdateCounter: 42,
      tunerState: "Tracking" as const,
      tunerInstantaneousFrequencyHz: 329.2,
      tunerAverageFrequencyHz: 329.2,
      tunerAverageCents: -2.2,
      tunerPitchAgeMs: 14,
      tunerPitchVarianceCents: 0.8,
      tunerPitchUpdateCounter: 42,
      tunerAnalysisFrameCounter: 58,
      tunerDroppedFifoSamples: 0,
      tunerSelectedInputChannel: 0,
      tunerInputStartChannel: 0,
      tunerInputChannelCount: 1,
      lastRecordingClipCountReturned: 0,
      playbackTracks: [],
    };
    return fallbackSnapshot;
  }

  async getNAMRackOversamplingFactor(): Promise<2 | 4 | 8> {
    if (this.isNative) {
      const backend = window.__JUCE__?.backend;
      if (!backend?.getNAMRackOversamplingFactor) throw new Error("The native host does not support NAM Rack oversampling controls.");
      const factor = Number(await backend.getNAMRackOversamplingFactor());
      return factor === 2 || factor === 8 ? factor : 4;
    }
    return this.mockNAMRackOversamplingFactor;
  }

  async setNAMRackOversamplingFactor(
    factor: 2 | 4 | 8,
  ): Promise<boolean> {
    if (factor !== 2 && factor !== 4 && factor !== 8) return false;
    if (this.isNative) {
      const backend = window.__JUCE__?.backend;
      if (!backend?.setNAMRackOversamplingFactor) return false;
      return await backend.setNAMRackOversamplingFactor(factor);
    }
    this.mockNAMRackOversamplingFactor = factor;
    return true;
  }

  async getRealtimeAudioTelemetry(): Promise<AudioDebugSnapshot> {
    if (this.isNative && window.__JUCE__?.backend.getRealtimeAudioTelemetry) {
      return await window.__JUCE__.backend.getRealtimeAudioTelemetry();
    }

    // Keep frontend-only development and mixed-version packaged assets useful
    // while the lightweight native endpoint is unavailable.
    return await this.getAudioDebugSnapshot();
  }

  async setNAMTunerActive(
    trackId: string,
    active: boolean,
    subscriberId: string,
  ): Promise<boolean> {
    const normalizedTrackId = trackId.trim();
    const normalizedSubscriberId = subscriberId.trim();
    if (!normalizedSubscriberId) return false;
    if (this.isNative) {
      const backend = window.__JUCE__?.backend;
      if (!backend?.setNAMTunerActive) return false;
      return await backend.setNAMTunerActive(
        normalizedTrackId,
        active,
        normalizedSubscriberId,
      );
    }
    console.log(
      "[NativeBridge] Mock setNAMTunerActive:",
      normalizedTrackId,
      active,
      normalizedSubscriberId,
    );
    return true;
  }

  // FX Management (Phase 3)
  async scanForPlugins(forceRescan = false): Promise<PluginScanReport> {
    let report: PluginScanReport;
    if (this.isNative && window.__JUCE__?.backend.scanForPlugins) {
      const rawReport = await window.__JUCE__.backend.scanForPlugins(forceRescan);
      report = {
        ...rawReport,
        forceRescan: Boolean(rawReport.forceRescan ?? forceRescan),
        skippedCount: Number(
          rawReport.skippedCount ?? rawReport.skipped?.length ?? 0,
        ),
        skipped: Array.isArray(rawReport.skipped) ? rawReport.skipped : [],
        formats: (rawReport.formats ?? []).map((format) => ({
          ...format,
          skippedCount: Number(
            format.skippedCount ?? format.skipped?.length ?? 0,
          ),
          skipped: Array.isArray(format.skipped) ? format.skipped : [],
        })),
      };
    } else {
      console.log("[NativeBridge] Mock scanForPlugins", { forceRescan });
      report = {
        success: true,
        forceRescan,
        pluginCount: 2,
        candidateCount: 2,
        failedCount: 0,
        skippedCount: 0,
        paths: ["/mock/VST3"],
        failures: [],
        skipped: [],
        formats: [
          {
            format: "VST3",
            candidateCount: 2,
            pluginCount: 2,
            failedCount: 0,
            skippedCount: 0,
            paths: ["/mock/VST3"],
            skipped: [],
          },
        ],
        debugLogPath: "",
      };
    }

    this.announcePluginCatalogChanged(report.completionId);
    return report;
  }

  async getPluginScanConfiguration(): Promise<PluginScanConfiguration> {
    if (this.isNative && window.__JUCE__?.backend.getPluginScanConfiguration) {
      const configuration =
        await window.__JUCE__.backend.getPluginScanConfiguration();
      return {
        ...configuration,
        blacklistedPlugins: Array.isArray(configuration.blacklistedPlugins)
          ? configuration.blacklistedPlugins
          : [],
      };
    }
    return {
      customPaths: [],
      effectivePaths: [
        { format: "VST3", path: "/mock/VST3", exists: true, custom: false },
      ],
      supportedFormats: ["VST3", "LV2", "CLAP"],
      blacklistedPlugins: [],
      unsupportedFormats: ["VST2", "AAX", "32-bit plug-ins", "standalone applications"],
      contentLibraryNote:
        "Kontakt and Reaktor libraries are opened inside their host plug-in and are not scanned as separate plug-ins.",
    };
  }

  async addPluginScanPath(path: string): Promise<boolean> {
    const normalized = path.trim();
    if (!normalized) return false;
    if (this.isNative && window.__JUCE__?.backend.addPluginScanPath) {
      return await window.__JUCE__.backend.addPluginScanPath(normalized);
    }
    console.log("[NativeBridge] Mock addPluginScanPath:", normalized);
    return true;
  }

  async removePluginScanPath(path: string): Promise<boolean> {
    const normalized = path.trim();
    if (!normalized) return false;
    if (this.isNative && window.__JUCE__?.backend.removePluginScanPath) {
      return await window.__JUCE__.backend.removePluginScanPath(normalized);
    }
    console.log("[NativeBridge] Mock removePluginScanPath:", normalized);
    return true;
  }

  async retryBlacklistedPlugin(path: string): Promise<boolean> {
    const normalized = path.trim();
    if (!normalized) return false;
    if (this.isNative && window.__JUCE__?.backend.retryBlacklistedPlugin) {
      return await window.__JUCE__.backend.retryBlacklistedPlugin(normalized);
    }
    console.log("[NativeBridge] Mock retryBlacklistedPlugin:", normalized);
    return true;
  }

  async getAvailablePlugins(): Promise<any[]> {
    if (this.isNative && window.__JUCE__?.backend.getAvailablePlugins) {
      return await window.__JUCE__.backend.getAvailablePlugins();
    } else {
      console.log("[NativeBridge] Mock getAvailablePlugins");
      return [
        {
          name: "Mock Compressor",
          manufacturer: "Mock Audio",
          category: "Dynamics",
          fileOrIdentifier: "/mock/comp.vst3",
        },
        {
          name: "Mock Reverb",
          manufacturer: "Mock FX",
          category: "Reverb",
          fileOrIdentifier: "/mock/reverb.vst3",
        },
      ];
    }
  }

  async addTrackInputFX(trackId: string, pluginPath: string, openEditor = true): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addTrackInputFX) {
      return await window.__JUCE__.backend.addTrackInputFX(trackId, pluginPath, openEditor);
    } else {
      console.log(
        `[NativeBridge] Mock addTrackInputFX: track ${trackId}, plugin ${pluginPath}`,
      );
      return true;
    }
  }

  async addTrackFX(trackId: string, pluginPath: string, openEditor = true): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addTrackFX) {
      return await window.__JUCE__.backend.addTrackFX(trackId, pluginPath, openEditor);
    } else {
      console.log(
        `[NativeBridge] Mock addTrackFX: track ${trackId}, plugin ${pluginPath}`,
      );
      return true;
    }
  }

  async openPluginEditor(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openPluginEditor) {
      return await window.__JUCE__.backend.openPluginEditor(
        trackId,
        fxIndex,
        isInputFX,
      );
    } else {
      console.log(
        `[NativeBridge] Mock openPluginEditor: track ${trackId}, fx ${fxIndex}, isInput: ${isInputFX}`,
      );
      return true;
    }
  }

  async closePluginEditor(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closePluginEditor) {
      return await window.__JUCE__.backend.closePluginEditor(
        trackId,
        fxIndex,
        isInputFX,
      );
    } else {
      console.log(
        `[NativeBridge] Mock closePluginEditor: track ${trackId}, fx ${fxIndex}`,
      );
      return true;
    }
  }

  async closeAllPluginWindows(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closeAllPluginWindows) {
      return await window.__JUCE__.backend.closeAllPluginWindows();
    } else {
      console.log('[NativeBridge] Mock closeAllPluginWindows');
      return true;
    }
  }

  // JSFX (JSFX) Management
  async addTrackJSFX(
    trackId: string,
    scriptPath: string,
    isInputFX = false,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addTrackJSFX) {
      return await window.__JUCE__.backend.addTrackJSFX(
        trackId,
        scriptPath,
        isInputFX,
      );
    } else {
      console.log(
        `[NativeBridge] Mock addTrackJSFX: track ${trackId}, script ${scriptPath}`,
      );
      return true;
    }
  }

  async addMasterJSFX(scriptPath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addMasterJSFX) {
      return await window.__JUCE__.backend.addMasterJSFX(scriptPath);
    } else {
      console.log(`[NativeBridge] Mock addMasterJSFX: ${scriptPath}`);
      return true;
    }
  }

  async getJSFXSliders(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
  ): Promise<
    {
      index: number;
      name: string;
      min: number;
      max: number;
      def: number;
      inc: number;
      value: number;
      isEnum: boolean;
      enumNames?: string[];
    }[]
  > {
    if (this.isNative && window.__JUCE__?.backend.getJSFXSliders) {
      return await window.__JUCE__.backend.getJSFXSliders(
        trackId,
        fxIndex,
        isInputFX,
      );
    } else {
      return [];
    }
  }

  async setJSFXSlider(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
    sliderIndex: number,
    value: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setJSFXSlider) {
      return await window.__JUCE__.backend.setJSFXSlider(
        trackId,
        fxIndex,
        isInputFX,
        sliderIndex,
        value,
      );
    } else {
      return true;
    }
  }

  async reloadJSFX(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.reloadJSFX) {
      return await window.__JUCE__.backend.reloadJSFX(
        trackId,
        fxIndex,
        isInputFX,
      );
    } else {
      return true;
    }
  }

  async getAvailableJSFX(): Promise<
    {
      name: string;
      filePath: string;
      author: string;
      isStock: boolean;
      type: string;
      tags: string[];
    }[]
  > {
    if (this.isNative && window.__JUCE__?.backend.getAvailableJSFX) {
      return await window.__JUCE__.backend.getAvailableJSFX();
    } else {
      return [
        {
          name: "Mock Gain",
          filePath: "/mock/gain.jsfx",
          author: "OpenStudio",
          isStock: true,
          type: "jsfx",
          tags: ["utility"],
        },
      ];
    }
  }

  async openUserEffectsFolder(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openUserEffectsFolder) {
      return await window.__JUCE__.backend.openUserEffectsFolder();
    } else {
      console.log("[NativeBridge] Mock openUserEffectsFolder");
      return true;
    }
  }

  // Built-in FX Presets
  async eqPresetLibrary(action: "status" | "folder" | "import" | "export" | "saveStartup" | "clearStartup", request: Record<string, unknown> = {}): Promise<{ success: boolean; error?: string; path?: string; hasStartup?: boolean; state?: { name: string; fullState: string } }> {
    if (this.isNative && window.__JUCE__?.backend.eqPresetLibrary) return window.__JUCE__.backend.eqPresetLibrary(action, request);
    return { success: false, error: "Native preset files are available in the desktop app" };
  }

  async builtInPresetFile(pluginName: string, action: "folder" | "import" | "export", request: Record<string, unknown> = {}) {
    return this.eqPresetLibrary(action, { ...request, pluginName });
  }

  async getBuiltInFXPresets(
    pluginName: string,
  ): Promise<{ name: string; path: string; metadataPath?: string; metadata?: any; instrumentProfile?: "guitar" | "bass" }[]> {
    if (this.isNative && window.__JUCE__?.backend.getBuiltInFXPresets) {
      return await window.__JUCE__.backend.getBuiltInFXPresets(pluginName);
    }
    if (!this.isNative && STOCK_SOUNDS.some(sound => sound.plugin === pluginName)) {
      return STOCK_SOUNDS.filter(sound => sound.plugin === pluginName).map(sound => ({ name: sound.preset, path: "", metadata: { category: sound.category, description: sound.description, license: "CC0-1.0" } }));
    }
    if (pluginName === "OpenStudio NAM Rack" && this.shouldUseDevNAMMock()) {
      return [
        {
          name: "Tele Clean Saved",
          path: "OpenStudio/NAM/presets/Tele Clean Saved.ospreset",
          metadataPath: "OpenStudio/NAM/presets/Tele Clean Saved.ospreset.metadata.json",
          metadata: {
            kind: "openstudio.namRackPresetMetadata",
            metadata: { folder: "Studio", tags: ["tele", "clean"], notes: "Bright edge-clean preset kept for single-coil auditioning.", lastUsed: Date.now() - 3600000, updatedAt: Date.now() - 300000 },
          },
          instrumentProfile: "guitar",
        },
        {
          name: "JC Chorus Wide",
          path: "OpenStudio/NAM/presets/JC Chorus Wide.ospreset",
          metadataPath: "OpenStudio/NAM/presets/JC Chorus Wide.ospreset.metadata.json",
          metadata: {
            kind: "openstudio.namRackPresetMetadata",
            metadata: { favorite: true, folder: "Clean", tags: ["chorus", "wide"], notes: "Wide chorus clean for DI guitar and glassy A2 captures.", lastUsed: Date.now() - 120000, updatedAt: Date.now() - 240000 },
          },
          instrumentProfile: "guitar",
        },
      ];
    }
    return [];
  }

  async saveBuiltInFXPreset(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
    presetName: string,
    chainType: BuiltInPluginChain = isInputFX ? "input" : "track",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.saveBuiltInFXPreset) {
      return await window.__JUCE__.backend.saveBuiltInFXPreset(
        trackId,
        fxIndex,
        isInputFX,
        presetName,
        chainType,
      );
    }
    console.log(
      `[NativeBridge] Mock saveBuiltInFXPreset: ${presetName}`,
    );
    return true;
  }

  async loadBuiltInFXPreset(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
    presetName: string,
    chainType: BuiltInPluginChain = isInputFX ? "input" : "track",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.loadBuiltInFXPreset) {
      return await window.__JUCE__.backend.loadBuiltInFXPreset(
        trackId,
        fxIndex,
        isInputFX,
        presetName,
        chainType,
      );
    }
    console.log(
      `[NativeBridge] Mock loadBuiltInFXPreset: ${presetName}`,
    );
    return true;
  }

  async deleteBuiltInFXPreset(
    pluginName: string,
    presetName: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.deleteBuiltInFXPreset) {
      return await window.__JUCE__.backend.deleteBuiltInFXPreset(
        pluginName,
        presetName,
      );
    }
    console.log(
      `[NativeBridge] Mock deleteBuiltInFXPreset: ${presetName}`,
    );
    return true;
  }

  async getBuiltInFXPresetData(
    pluginName: string,
    presetName: string,
    factoryOnly = false,
  ): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getBuiltInFXPresetData) {
      return await window.__JUCE__.backend.getBuiltInFXPresetData(pluginName, presetName, factoryOnly);
    }
    if (factoryOnly) return !this.isNative && STOCK_SOUNDS.some(sound => sound.plugin === pluginName && sound.preset === presetName) ? btoa(`mock-stock:${pluginName}:${presetName}`) : "";
    console.log(`[NativeBridge] Mock getBuiltInFXPresetData: ${presetName}`);
    return this.shouldUseDevNAMMock() ? btoa(`mock:${pluginName}:${presetName}`) : "";
  }

  async saveBuiltInFXPresetData(
    pluginName: string,
    presetName: string,
    base64Data: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.saveBuiltInFXPresetData) {
      return await window.__JUCE__.backend.saveBuiltInFXPresetData(pluginName, presetName, base64Data);
    }
    console.log(`[NativeBridge] Mock saveBuiltInFXPresetData: ${presetName}`);
    return this.shouldUseDevNAMMock() && Boolean(base64Data);
  }

  async copyBuiltInFXPreset(
    pluginName: string,
    sourcePresetName: string,
    targetPresetName: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.copyBuiltInFXPreset) {
      return await window.__JUCE__.backend.copyBuiltInFXPreset(
        pluginName,
        sourcePresetName,
        targetPresetName,
      );
    }
    console.log(
      `[NativeBridge] Mock copyBuiltInFXPreset: ${sourcePresetName} -> ${targetPresetName}`,
    );
    return true;
  }

  /** Creates a separate library copy; never loads it or changes the active rack. */
  async copyNAMRackPresetWithInstrumentProfile(
    sourcePresetName: string,
    targetPresetName: string,
    profile: 0 | 1,
  ): Promise<boolean> {
    if (!sourcePresetName.trim() || !targetPresetName.trim()
      || sourcePresetName.localeCompare(targetPresetName, undefined, { sensitivity: "base" }) === 0
      || (profile !== 0 && profile !== 1)) return false;
    if (this.isNative) {
      const copy = window.__JUCE__?.backend.copyNAMRackPresetWithInstrumentProfile;
      return copy ? await copy(sourcePresetName, targetPresetName, profile) : false;
    }
    // A browser cannot rewrite the native binary preset format. UI fixtures may
    // provide an explicit in-memory library; never claim an actual disk save.
    return false;
  }

  // Lua Scripting (OpenStudioScript)
  async runScript(
    scriptPath: string,
  ): Promise<{ success: boolean; output: string; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.runScript) {
      return await window.__JUCE__.backend.runScript(scriptPath);
    } else {
      return { success: true, output: "Mock: script executed" };
    }
  }

  async runScriptCode(
    code: string,
  ): Promise<{ success: boolean; output: string; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.runScriptCode) {
      return await window.__JUCE__.backend.runScriptCode(code);
    } else {
      return { success: true, output: "Mock: code executed" };
    }
  }

  async getScriptDirectory(): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getScriptDirectory) {
      return await window.__JUCE__.backend.getScriptDirectory();
    } else {
      return String.raw`C:\Users\Mock\Documents\OpenStudio\Scripts`;
    }
  }

  async openFileExternal(path: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openFileExternal) {
      return await window.__JUCE__.backend.openFileExternal(path);
    }
    return false;
  }

  async listScripts(): Promise<
    Array<{
      name: string;
      filePath: string;
      description: string;
      isStock: boolean;
    }>
  > {
    if (this.isNative && window.__JUCE__?.backend.listScripts) {
      return await window.__JUCE__.backend.listScripts();
    } else {
      return [
        {
          name: "Hello World",
          filePath: "/mock/hello.lua",
          description: "Print a greeting",
          isStock: true,
        },
      ];
    }
  }

  // Metering (Phase 4)
  async getMeterLevels(): Promise<number[]> {
    if (this.isNative && window.__JUCE__?.backend.getMeterLevels) {
      return await window.__JUCE__.backend.getMeterLevels();
    } else {
      // Mock: return random levels for testing
      return [Math.random() * 0.5, Math.random() * 0.5, Math.random() * 0.5];
    }
  }

  async getMasterLevel(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getMasterLevel) {
      return await window.__JUCE__.backend.getMasterLevel();
    } else {
      // Mock: return random level
      return Math.random() * 0.5;
    }
  }

  async resetMeterClip(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.resetMeterClip) {
      return await window.__JUCE__.backend.resetMeterClip(trackId);
    }
    return true;
  }

  // Master & Monitoring (Phase 5)
  async addMasterFX(pluginPath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addMasterFX) {
      return await window.__JUCE__.backend.addMasterFX(pluginPath);
    } else {
      console.log(`[NativeBridge] Mock addMasterFX: ${pluginPath}`);
      return true;
    }
  }

  async getMasterFX(): Promise<MasterFXInfo[]> {
    if (this.isNative && window.__JUCE__?.backend.getMasterFX) {
      return await window.__JUCE__.backend.getMasterFX();
    }
    return [];
  }

  async getFXStageState(chain: "master" | "monitor"): Promise<FXStageSlotState[] | null> {
    return this.isNative && window.__JUCE__?.backend.getFXStageState
      ? parseFXStageState(await window.__JUCE__.backend.getFXStageState(chain)) : null;
  }

  async getAutomationValueText(trackId: string, param: string, value: number): Promise<string> {
    return this.isNative && window.__JUCE__?.backend.getAutomationValueText
      ? window.__JUCE__.backend.getAutomationValueText(trackId, param, value) : "";
  }

  async setFXStageState(chain: "master" | "monitor", state: FXStageSlotState[]): Promise<boolean> {
    return this.isNative && window.__JUCE__?.backend.setFXStageState
      ? window.__JUCE__.backend.setFXStageState(chain, JSON.stringify(state)) : false;
  }

  async removeMasterFX(fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeMasterFX) {
      return await window.__JUCE__.backend.removeMasterFX(fxIndex);
    }
    return false;
  }

  async reorderMasterFX(fromIndex: number, toIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.reorderMasterFX) {
      return await window.__JUCE__.backend.reorderMasterFX(fromIndex, toIndex);
    }
    console.log(
      `[NativeBridge] Mock reorderMasterFX: from ${fromIndex} to ${toIndex}`,
    );
    return true;
  }

  async openMasterFXEditor(fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openMasterFXEditor) {
      return await window.__JUCE__.backend.openMasterFXEditor(fxIndex);
    }
    return false;
  }

  async bypassMasterFX(fxIndex: number, bypassed: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.bypassMasterFX) {
      return await window.__JUCE__.backend.bypassMasterFX(fxIndex, bypassed);
    }
    return false;
  }

  // Monitoring FX (Phase 2.6) — output-only, not included in offline renders
  async addMonitoringFX(pluginPath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addMonitoringFX) {
      return await window.__JUCE__.backend.addMonitoringFX(pluginPath);
    }
    console.log(`[NativeBridge] Mock addMonitoringFX: ${pluginPath}`);
    return true;
  }

  async getMonitoringFX(): Promise<{ index: number; name: string; type?: string; pluginPath?: string; bypassed?: boolean; instanceId?:string }[]> {
    if (this.isNative && window.__JUCE__?.backend.getMonitoringFX) {
      return await window.__JUCE__.backend.getMonitoringFX();
    }
    return [];
  }

  async removeMonitoringFX(fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeMonitoringFX) {
      return await window.__JUCE__.backend.removeMonitoringFX(fxIndex);
    }
    return false;
  }

  async openMonitoringFXEditor(fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openMonitoringFXEditor) {
      return await window.__JUCE__.backend.openMonitoringFXEditor(fxIndex);
    }
    return false;
  }

  async bypassMonitoringFX(fxIndex: number, bypassed: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.bypassMonitoringFX) {
      return await window.__JUCE__.backend.bypassMonitoringFX(fxIndex, bypassed);
    }
    return false;
  }

  async setMasterMute(muted: boolean): Promise<boolean> {
    return this.isNative && window.__JUCE__?.backend.setMasterMute ? await window.__JUCE__.backend.setMasterMute(muted) : true;
  }

  async setMasterVolume(volume: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMasterVolume) {
      return await window.__JUCE__.backend.setMasterVolume(volume);
    } else {
      console.log(`[NativeBridge] Mock setMasterVolume: ${volume}`);
      return true;
    }
  }

  async setStudioFinish(parameters:number[]): Promise<boolean> {
    if (!this.isNative) return true;
    const apply=window.__JUCE__?.backend.setStudioFinish;
    if (!apply) return !parameters.length;
    return await apply(parameters);
  }

  async setMasterPan(pan: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMasterPan) {
      return await window.__JUCE__.backend.setMasterPan(pan);
    } else {
      console.log(`[NativeBridge] Mock setMasterPan: ${pan}`);
      return true;
    }
  }

  async getMasterPan(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getMasterPan) {
      return await window.__JUCE__.backend.getMasterPan();
    } else {
      return 0.0;
    }
  }

  async setMasterMono(mono: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMasterMono) {
      return await window.__JUCE__.backend.setMasterMono(mono);
    }
    return true;
  }

  async getMasterMono(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getMasterMono) {
      return await window.__JUCE__.backend.getMasterMono();
    }
    return false;
  }

  // Waveform Visualization
  async getWaveformPeaks(filePath: string, samplesPerPixel: number, startSample: number, numPixels: number,
    sourceRangeStartSample: number, sourceRangeEndSample: number, compact: true): Promise<WaveformData>;
  async getWaveformPeaks(filePath: string, samplesPerPixel: number, startSample: number, numPixels: number,
    sourceRangeStartSample?: number, sourceRangeEndSample?: number): Promise<WaveformPeak[]>;
  async getWaveformPeaks(
    filePath: string,
    samplesPerPixel: number,
    startSample: number,
    numPixels: number,
    sourceRangeStartSample = 0,
    sourceRangeEndSample = -1,
    compact = false,
  ): Promise<WaveformData> {
    if (this.isNative && window.__JUCE__?.backend.getWaveformPeaksPacked) {
      try {
        const payload = await window.__JUCE__.backend.getWaveformPeaksPacked(
          filePath, samplesPerPixel, startSample, numPixels, sourceRangeStartSample, sourceRangeEndSample,
        );
        return compact ? decodeCompactWaveformPeaks(payload) : decodePackedWaveformPeaks(payload);
      } catch (error) {
        // Older or malformed packed responses may use the exact legacy data.
        // A missing fallback propagates the failure instead of inventing peaks.
        if (!window.__JUCE__?.backend.getWaveformPeaks) throw error;
        console.warn("Packed waveform unavailable; retrying legacy waveform response", error);
      }
    }
    if (this.isNative && window.__JUCE__?.backend.getWaveformPeaks) {
      const flat = await window.__JUCE__.backend.getWaveformPeaks(
        filePath,
        samplesPerPixel,
        startSample,
        numPixels,
        sourceRangeStartSample,
        sourceRangeEndSample,
      );
      return decodeLegacyWaveformPeaks(flat);
    } else {
      // Mock: generate fake waveform data for testing
      const peaks: WaveformPeak[] = [];
      for (let i = 0; i < numPixels; i++) {
        const amplitude = Math.sin(i * 0.1) * 0.5 + Math.random() * 0.3;
        peaks.push({
          channels: [
            { min: -amplitude, max: amplitude }, // Left channel
            { min: -amplitude * 0.8, max: amplitude * 0.8 }, // Right channel (slightly different)
          ],
        });
      }
      return peaks;
    }
  }

  /**
   * Return the exact sample peak across every channel in a trimmed source
   * range. Invalid/unreadable ranges return null; an exact zero is retained so
   * callers can distinguish a silent range from an analysis failure.
   */
  async getAudioPeakAmplitude(
    filePath: string,
    offsetSeconds: number,
    durationSeconds: number,
  ): Promise<number | null> {
    if (typeof filePath !== "string"
      || filePath.trim().length === 0
      || !Number.isFinite(offsetSeconds)
      || offsetSeconds < 0
      || !Number.isFinite(durationSeconds)
      || durationSeconds <= 0) {
      return null;
    }
    if (!this.isNative || !window.__JUCE__?.backend.getAudioPeakAmplitude) {
      return null;
    }
    const peak = Number(await window.__JUCE__.backend.getAudioPeakAmplitude(
      filePath,
      offsetSeconds,
      durationSeconds,
    ));
    return Number.isFinite(peak) && peak >= 0 ? peak : null;
  }

  async refreshWaveformPeaks(filePath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.refreshWaveformPeaks) {
      return await window.__JUCE__.backend.refreshWaveformPeaks(filePath);
    }
    return true;
  }

  async getClipTempoPreviewData(trackId: string, clipId: string, rangeStartSeconds = 0, durationSeconds = 4, source?: ClipSourceDescriptor): Promise<ClipTempoPreviewData> {
    if (this.isNative && window.__JUCE__?.backend.getClipTempoPreviewData)
      return await window.__JUCE__.backend.getClipTempoPreviewData(trackId, clipId, rangeStartSeconds, durationSeconds, source);
    return {error: "Audio preview requires the native application."};
  }

  async createProjectRateCopy(filePath: string, sampleRate: number, projectPath: string | null, jobId: string, originalSourceFilePath = ""): Promise<ProjectRateCopyResult> {
    if (this.isNative && window.__JUCE__?.backend.createProjectRateCopy)
      return await window.__JUCE__.backend.createProjectRateCopy(filePath, sampleRate, projectPath ?? "", jobId, originalSourceFilePath);
    return {success: false, error: "Project-rate copies require the native application."};
  }

  async cancelProjectRateCopy(jobId: string): Promise<boolean> {
    return this.isNative && !!window.__JUCE__?.backend.cancelProjectRateCopy
      ? await window.__JUCE__.backend.cancelProjectRateCopy(jobId) : false;
  }

  async replacePlaybackClipSource(trackId: string, clipId: string, expectedFilePath: string, replacementFilePath: string, immutableSourceFilePath: string, immutableOffset: number, replacementOffset?: number, expectedOffset?: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.replacePlaybackClipSource) {
      if (replacementOffset !== undefined && expectedOffset !== undefined)
        return await window.__JUCE__.backend.replacePlaybackClipSource(trackId, clipId, expectedFilePath, replacementFilePath, immutableSourceFilePath, immutableOffset, replacementOffset, expectedOffset);
      return await window.__JUCE__.backend.replacePlaybackClipSource(trackId, clipId, expectedFilePath, replacementFilePath, immutableSourceFilePath, immutableOffset);
    }
    return !this.isNative;
  }

  async cancelClipTempoAnalysis(requestId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelClipTempoAnalysis)
      return await window.__JUCE__.backend.cancelClipTempoAnalysis(requestId);
    return !this.isNative;
  }

  async analyzeClipTempo(trackId: string, clipId: string, rangeStartSeconds = 0, rangeDurationSeconds = -1, source?: ClipSourceDescriptor, requestId?: string): Promise<ClipTempoAnalysis> {
    if (this.isNative && window.__JUCE__?.backend.analyzeClipTempo) {
      return await window.__JUCE__.backend.analyzeClipTempo(trackId, clipId, rangeStartSeconds, rangeDurationSeconds, source, requestId);
    }
    return { bpm: 0, confidence: 0, beatOffsetSeconds: 0, candidates: [], source: "audio",
      error: "Audio tempo analysis requires the native OpenStudio app." };
  }

  // Playback clip management
  async addPlaybackClip(
    trackId: string,
    filePath: string,
    startTime: number,
    duration: number,
    offset: number = 0,
    volumeDB: number = 0,
    fadeIn: number = 0,
    fadeOut: number = 0,
    clipId: string = "",
    pitchCorrectionSourceFilePath?: string,
    pitchCorrectionSourceOffset?: number,
    fadeInCurve = 0,
    fadeOutCurve = 0,
    expected?: {filePath:string;startTime:number;duration:number;offset:number},
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addPlaybackClip) {
      console.log("[audio.playback] NativeBridge.addPlaybackClip", {
        trackId,
        clipId,
        filePath,
        startTime,
        duration,
        offset,
      });
      return await window.__JUCE__.backend.addPlaybackClip(
        trackId,
        filePath,
        startTime,
        duration,
        offset,
        volumeDB,
        fadeIn,
        fadeOut,
        clipId,
        pitchCorrectionSourceFilePath,
        pitchCorrectionSourceOffset,
        fadeInCurve,
        fadeOutCurve,
        ...(expected?[expected]:[]),
      );
    }
    return !this.isNative;
  }

  async removePlaybackClip(
    trackId: string,
    filePath: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removePlaybackClip) {
      return await window.__JUCE__.backend.removePlaybackClip(
        trackId,
        filePath,
      );
    }
    return false;
  }

  async removePlaybackClipById(
    trackId: string,
    clipId: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removePlaybackClipById) {
      return await window.__JUCE__.backend.removePlaybackClipById(
        trackId,
        clipId,
      );
    }
    // Frontend-only development has no playback engine to mutate; treat the
    // mock no-op as successful so strict native result checking remains usable.
    return !this.isNative;
  }

  async bounceTakeComp(id: string, request: { duration: number; sampleRate: number; clips: Array<{
    filePath: string; startTime: number; duration: number; offset: number; volumeDB: number; muted: boolean;
    gainEnvelope: Array<{ time: number; gain: number }>;
  }> }): Promise<{ success: boolean; cancelled?: boolean; error?: string; filePath?: string; duration?: number; sampleRate?: number }> {
    const backend = window.__JUCE__?.backend as Record<string, (...args: any[]) => Promise<any>> | undefined;
    if (!this.isNative || !backend?.bounceTakeComp) throw new Error("Update the native app to bounce comps.");
    return backend.bounceTakeComp(id, request);
  }
  async cancelTakeCompBounce(id: string): Promise<boolean> {
    const backend = window.__JUCE__?.backend as Record<string, (...args: any[]) => Promise<any>> | undefined;
    return this.isNative && backend?.cancelTakeCompBounce ? backend.cancelTakeCompBounce(id) : true;
  }
  async discardTakeCompBounce(filePath: string): Promise<boolean> {
    const backend = window.__JUCE__?.backend as Record<string, (...args: any[]) => Promise<any>> | undefined;
    return this.isNative && backend?.discardTakeCompBounce ? backend.discardTakeCompBounce(filePath) : true;
  }

  async clearPlaybackClips(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearPlaybackClips) {
      console.log("[audio.playback] NativeBridge.clearPlaybackClips");
      return await window.__JUCE__.backend.clearPlaybackClips();
    }
    return !this.isNative;
  }

  /** False means at least one entry failed. The sync owner reconciles partial
   * publication. Explicit missing-project entries reserve offline render identity only. */
  async addPlaybackClipsBatch(
    clips: Array<{
      trackId: string;
      filePath: string;
      startTime: number;
      duration: number;
      offset: number;
      volumeDB: number;
      fadeIn: number;
      fadeOut: number;
      clipId?: string;
      pitchCorrectionSourceFilePath?: string;
      pitchCorrectionSourceOffset?: number;
      fadeInCurve?: number;
      fadeOutCurve?: number;
      missingProjectMedia?: true;
    }>,
  ): Promise<boolean> {
    if (clips.length === 0) return true;
    // Single bridge call — C++ parses JSON array and adds all clips in one go
    if (this.isNative && window.__JUCE__?.backend.addPlaybackClipsBatch) {
      console.log("[audio.playback] NativeBridge.addPlaybackClipsBatch", {
        count: clips.length,
        clips: clips.map((clip) => ({
          trackId: clip.trackId,
          clipId: clip.clipId,
          filePath: clip.filePath,
          startTime: clip.startTime,
          duration: clip.duration,
          offset: clip.offset,
        })),
      });
      return await window.__JUCE__.backend.addPlaybackClipsBatch(JSON.stringify(clips));
    }
    // Fallback: individual calls (for dev mode or if backend doesn't support batch)
    const results = await Promise.all(
      clips.map((clip) =>
        this.addPlaybackClip(
          clip.trackId,
          clip.filePath,
          clip.startTime,
          clip.duration,
          clip.offset,
          clip.volumeDB,
          clip.fadeIn,
          clip.fadeOut,
          clip.clipId ?? "",
          clip.pitchCorrectionSourceFilePath,
          clip.pitchCorrectionSourceOffset,
          clip.fadeInCurve ?? 0,
          clip.fadeOutCurve ?? 0,
        ),
      ),
    );
    return results.every((result) => result === true);
  }

  // Automation (Phase 1.1)
  async setAutomationPoints(
    trackId: string,
    parameterId: string,
    points: { time: number; value: number }[],
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setAutomationPoints) {
      const json = JSON.stringify(points);
      return await window.__JUCE__.backend.setAutomationPoints(trackId, parameterId, json);
    }
    return false;
  }

  async replaceAutomationPointsInRange(
    trackId: string,
    parameterId: string,
    startTime: number,
    endTime: number,
    points: { time: number; value: number }[],
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.replaceAutomationPointsInRange) {
      const json = JSON.stringify(points);
      return await window.__JUCE__.backend.replaceAutomationPointsInRange(
        trackId,
        parameterId,
        startTime,
        endTime,
        json,
      );
    }
    return false;
  }

  async setAutomationMode(
    trackId: string,
    parameterId: string,
    mode: "off" | "read" | "write" | "touch" | "latch",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setAutomationMode) {
      return await window.__JUCE__.backend.setAutomationMode(trackId, parameterId, mode);
    }
    return false;
  }

  async getAutomationMode(
    trackId: string,
    parameterId: string,
  ): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getAutomationMode) {
      return await window.__JUCE__.backend.getAutomationMode(trackId, parameterId);
    }
    return "off";
  }

  async setAutomationPreview(trackId: string, param: string, value: number, expectedMeaning = "", expectedReferenceGeneration = -1): Promise<boolean> {
    if (this.isNative) {
      if (!window.__JUCE__?.backend.setAutomationPreview) return false;
      const result = await window.__JUCE__.backend.setAutomationPreview(trackId, param, value, expectedMeaning, expectedReferenceGeneration);
      if (typeof result === "boolean") return result;
      if (result.success && Number.isFinite(result.generation)) this.automationPreviewGeneration = Math.max(this.automationPreviewGeneration, result.generation);
      return result.success;
    }
    return true;
  }
  isCurrentAutomationPreviewClear(generation: number): boolean {
    return Number.isFinite(generation) && generation >= this.automationPreviewGeneration;
  }
  async clearAutomationPreviews(): Promise<boolean> {
    if (this.isNative) return window.__JUCE__?.backend.clearAutomationPreviews ? await window.__JUCE__.backend.clearAutomationPreviews() : false;
    return true;
  }
  async punchAutomationPreviews(trackId: string): Promise<number | null | undefined> {
    if(!this.isNative)return undefined;
    const result=await this.getBackend()?.punchAutomationPreviews?.(trackId,this.automationPreviewGeneration);
    return result && Number.isFinite(result.time) ? result.time : null;
  }
  async setAutomationWriteHold(trackId:string,param:string,value:number,start:number,meaning="",generation=-1):Promise<boolean> {
    if(!this.isNative)return true;
    return this.getBackend()?.setAutomationWriteHold?.(trackId,param,value,start,meaning,generation) ?? false;
  }
  async clearAutomationWriteHold(trackId:string,param:string):Promise<boolean> {
    if(!this.isNative)return true;
    return this.getBackend()?.clearAutomationWriteHold?.(trackId,param) ?? false;
  }
  async getAutomationCurrentValue(trackId: string, param: string): Promise<number | null | undefined> {
    if (this.isNative) return window.__JUCE__?.backend.getAutomationCurrentValue ? await window.__JUCE__.backend.getAutomationCurrentValue(trackId, param) : null;
    return undefined;
  }

  async clearAutomation(
    trackId: string,
    parameterId: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearAutomation) {
      return await window.__JUCE__.backend.clearAutomation(trackId, parameterId);
    }
    return false;
  }

  async beginTouchAutomation(
    trackId: string,
    parameterId: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.beginTouchAutomation) {
      return await window.__JUCE__.backend.beginTouchAutomation(trackId, parameterId);
    }
    return false;
  }

  async endTouchAutomation(
    trackId: string,
    parameterId: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.endTouchAutomation) {
      return await window.__JUCE__.backend.endTouchAutomation(trackId, parameterId);
    }
    return false;
  }

  // Tempo Map (Phase 1.2)
  async setTempoMarkers(
    markers: Array<{ time: number; tempo: number }>,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTempoMarkers) {
      return await window.__JUCE__.backend.setTempoMarkers(JSON.stringify(markers));
    }
    return false;
  }

  async clearTempoMarkers(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearTempoMarkers) {
      return await window.__JUCE__.backend.clearTempoMarkers();
    }
    return false;
  }

  // MIDI Device Management (Phase 2)
  async getMIDIInputDevices(): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.getMIDIInputDevices) {
      return await window.__JUCE__.backend.getMIDIInputDevices();
    }
    return [];
  }

  async getMIDIOutputDevices(): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.getMIDIOutputDevices) {
      return await window.__JUCE__.backend.getMIDIOutputDevices();
    }
    // Fallback: try getControlSurfaceMIDIDevices which returns both inputs and outputs
    if (this.isNative && window.__JUCE__?.backend.getControlSurfaceMIDIDevices) {
      const devices = await window.__JUCE__.backend.getControlSurfaceMIDIDevices();
      return devices.outputs || [];
    }
    return [];
  }

  async openMIDIDevice(deviceName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openMIDIDevice) {
      return await window.__JUCE__.backend.openMIDIDevice(deviceName);
    }
    return false;
  }

  async closeMIDIDevice(deviceName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closeMIDIDevice) {
      return await window.__JUCE__.backend.closeMIDIDevice(deviceName);
    }
    return false;
  }

  async getOpenMIDIDevices(): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.getOpenMIDIDevices) {
      return await window.__JUCE__.backend.getOpenMIDIDevices();
    }
    return [];
  }

  // Track Type Management (Phase 2)
  // Track Type Management (Phase 2)
  async setTrackType(
    trackId: string,
    type: "audio" | "midi" | "instrument" | "ai",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackType) {
      return await window.__JUCE__.backend.setTrackType(trackId, type);
    }
    return false;
  }

  async setTrackMIDIInput(
    trackId: string,
    deviceName: string,
    channel: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMIDIInput) {
      return await window.__JUCE__.backend.setTrackMIDIInput(
        trackId,
        deviceName,
        channel,
      );
    }
    return false;
  }

  async setTrackMIDIClips(trackId: string, clips: Array<any>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMIDIClips) {
      return await window.__JUCE__.backend.setTrackMIDIClips(
        trackId,
        JSON.stringify(clips),
      );
    }
    return true;
  }

  async loadInstrument(trackId: string, vstPath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.loadInstrument) {
      return await window.__JUCE__.backend.loadInstrument(trackId, vstPath);
    }
    return false;
  }

  async openInstrumentEditor(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openInstrumentEditor) {
      return await window.__JUCE__.backend.openInstrumentEditor(trackId);
    }
    return false;
  }

  async removeInstrument(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeInstrument) {
      return await window.__JUCE__.backend.removeInstrument(trackId);
    }
    return true;
  }

  async setTrackSamplerSample(trackId: string, samplePath: string, rootNote: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSamplerSample) {
      return await window.__JUCE__.backend.setTrackSamplerSample(trackId, samplePath, rootNote);
    }
    return true;
  }

  async clearTrackSamplerSample(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearTrackSamplerSample) {
      return await window.__JUCE__.backend.clearTrackSamplerSample(trackId);
    }
    return true;
  }

  async getInstrumentState(trackId: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getInstrumentState) {
      return await window.__JUCE__.backend.getInstrumentState(trackId);
    }
    return "";
  }

  async setInstrumentState(trackId: string, base64State: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setInstrumentState) {
      return await window.__JUCE__.backend.setInstrumentState(trackId, base64State);
    }
    return true;
  }

  // Project Save/Load (F2)
  async showSaveDialog(defaultPath?: string, title?: string, filters?: string, confirmOverwrite = false): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.showSaveDialog) {
      return await window.__JUCE__.backend.showSaveDialog(defaultPath, title, filters, confirmOverwrite);
    }
    console.log("[NativeBridge] Mock showSaveDialog");
    return "";
  }

  async showOpenDialog(title?: string, filters?: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.showOpenDialog) {
      return await window.__JUCE__.backend.showOpenDialog(title, filters);
    }
    console.log("[NativeBridge] Mock showOpenDialog");
    return "";
  }

  async showImportFilesDialog(title: string, filters: string): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.showImportFilesDialog)
      return window.__JUCE__.backend.showImportFilesDialog(title, filters);
    const path = await this.showOpenDialog(title, filters);
    return path ? [path] : [];
  }

  async getAppVersion(): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getAppVersion) {
      return await window.__JUCE__.backend.getAppVersion();
    }
    return "0.0.1";
  }

  supportsAppUpdates(): boolean {
    return this.isNative && !!window.__JUCE__?.backend.getUpdateStatus;
  }

  onUpdateStatusChanged(callback: (status: AppUpdateStatus) => void): () => void {
    return this.subscribe("updateStatusChanged", callback);
  }

  async getUpdateStatus(): Promise<AppUpdateStatus> {
    if (this.isNative && window.__JUCE__?.backend.getUpdateStatus)
      return await window.__JUCE__.backend.getUpdateStatus();
    return { status: "idle", message: "Updates are available in the installed desktop app." };
  }

  async checkForUpdates(manual = true): Promise<AppUpdateStatus> {
    if (this.isNative && window.__JUCE__?.backend.checkForUpdates)
      return await window.__JUCE__.backend.checkForUpdates(manual);
    return { status: "error", message: "Updates are unavailable in the web preview." };
  }

  async downloadUpdate(): Promise<AppUpdateStatus> {
    if (this.isNative && window.__JUCE__?.backend.downloadUpdate)
      return await window.__JUCE__.backend.downloadUpdate();
    return { status: "error", message: "Update downloads require the installed desktop app." };
  }

  async cancelUpdateDownload(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.cancelUpdateDownload)
      await window.__JUCE__.backend.cancelUpdateDownload();
  }

  async installDownloadedUpdate(): Promise<AppUpdateStatus> {
    if (this.isNative && window.__JUCE__?.backend.installDownloadedUpdate)
      return await window.__JUCE__.backend.installDownloadedUpdate();
    return { status: "error", message: "Update installation requires the installed desktop app." };
  }

  async openExternalURL(url: string): Promise<boolean> {
    // Native code additionally requires our package identity for this exact URI.
    const storeUpdates = url === "ms-windows-store://downloadsandupdates";
    if (!storeUpdates && !isAllowedExternalBrowserURL(url)) return false;

    const safeURL = url.trim();
    if (this.isNative && window.__JUCE__?.backend.openExternalURL) {
      return await window.__JUCE__.backend.openExternalURL(safeURL);
    }

    if (!storeUpdates && typeof window !== "undefined" && typeof window.open === "function") {
      window.open(safeURL, "_blank", "noopener,noreferrer");
      return true;
    }

    return false;
  }

  async revealLocalPath(path: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.revealLocalPath) {
      return await window.__JUCE__.backend.revealLocalPath(path);
    }
    return false;
  }

  async findProjectPathConflict(path: string, otherPaths: string[]): Promise<number> {
    if (!this.isNative || !path || !otherPaths.some(Boolean)) return -1;
    const lookup = window.__JUCE__?.backend.findProjectPathConflict;
    if (!lookup) throw new Error("Update OpenStudio to verify project tab ownership.");
    const index = await lookup(path, otherPaths);
    if (!Number.isInteger(index) || index < -1 || index >= otherPaths.length)
      throw new Error("Could not verify whether another tab owns this file. Check access to the open project folders.");
    return index;
  }

  async saveProjectToFile(
    filePath: string,
    jsonContent: string,
    recoveryOnly = false,
    maxVersions = 3,
    documentId?: string,
    options?: { otherPaths?: string[]; createOnly?: boolean },
  ): Promise<boolean> {
    if (this.isNative) {
      const backend = window.__JUCE__?.backend;
      if (!backend?.saveProjectToFile) throw new Error("The native project writer is unavailable.");
      if (options && !backend.findProjectPathConflict)
        throw new Error("Update OpenStudio before saving a protected project path.");
      return await backend.saveProjectToFile(
        filePath,
        jsonContent,
        recoveryOnly,
        maxVersions,
        documentId,
        ...(options ? [options] : []),
      );
    }
    console.log(
      `[NativeBridge] Mock saveProjectToFile: ${filePath} (${jsonContent.length} bytes)`,
    );
    return true;
  }

  /** Atomically save preset/metadata JSON without applying the project schema. */
  async saveJsonDocumentToFile(filePath: string, jsonContent: string): Promise<boolean> {
    if (this.isNative) {
      const save = window.__JUCE__?.backend.saveJsonDocumentToFile;
      return save ? await save(filePath, jsonContent) : false;
    }
    try {
      const document: unknown = JSON.parse(jsonContent);
      if (document === null || typeof document !== "object") return false;
    } catch {
      return false;
    }
    console.log(`[NativeBridge] Mock saveJsonDocumentToFile: ${filePath}`);
    return true;
  }

  async readGrooveDocument(filePath: string): Promise<string> {
    if (!this.isNative || !window.__JUCE__?.backend.readGrooveDocument) throw new Error("Update the native app to import groove files.");
    const result = await window.__JUCE__.backend.readGrooveDocument(filePath);
    if (!result?.success || typeof result.json !== "string") throw new Error(result?.error || "The groove file could not be read.");
    return result.json;
  }

  async loadProjectFromFile(filePath: string): Promise<string> {
    const read = this.projectReadQueue.then(() => this.readProjectFromFile(filePath));
    this.projectReadQueue = read.catch(() => undefined);
    return read;
  }

  private async readProjectFromFile(filePath: string): Promise<string> {
    const backend = typeof window === "undefined" ? undefined : window.__JUCE__?.backend;
    if (this.isNative && backend?.beginProjectFileRead && backend.readProjectFileChunk && backend.releaseProjectFileRead) {
      const info = await backend.beginProjectFileRead(filePath);
      if (!info?.token) throw new Error(typeof info?.error === "string" ? info.error : "The native project reader did not provide a file snapshot");
      try {
        if (typeof info.length !== "number" || !Number.isInteger(info.length) || info.length < 1 || info.length > 256 * 1024 * 1024) throw new Error("Invalid project read size");
        const chunks: string[] = [];
        let offset = 0;
        while (offset < info.length) {
          const chunk = await backend.readProjectFileChunk(info.token, offset);
          if (!chunk || typeof chunk.data !== "string" || !chunk.data.length || !Number.isInteger(chunk.nextOffset)
            || chunk.nextOffset <= offset || chunk.nextOffset > info.length || chunk.nextOffset - offset > 8192) throw new Error("Incomplete project read");
          chunks.push(chunk.data);
          // Native offsets count JUCE characters; JS strings may count emoji
          // as two UTF-16 code units. Advance using the native cursor.
          offset = chunk.nextOffset;
        }
        return chunks.join("");
      } finally {
        await backend.releaseProjectFileRead(info.token).catch(() => {});
      }
    }
    if (this.isNative && window.__JUCE__?.backend.loadProjectFromFile) {
      return await window.__JUCE__.backend.loadProjectFromFile(filePath);
    }
    console.log(`[NativeBridge] Mock loadProjectFromFile: ${filePath}`);
    return "";
  }

  async setIsolatedPluginHosting(identifier: string, enabled: boolean): Promise<boolean> {
    if (this.isNative) {
      if (!window.__JUCE__?.backend.setIsolatedPluginHosting) throw new Error("Update the native app to configure isolated hosting");
      return Boolean(await window.__JUCE__.backend.setIsolatedPluginHosting(identifier, enabled));
    }
    return true;
  }

  async discoverProjectRecovery(): Promise<ProjectRecoveryCandidate[]> {
    if (!this.isNative || typeof window === "undefined") return [];
    const value = await window.__JUCE__?.backend.projectRecovery?.("discover");
    return Array.isArray(value) ? value.filter((entry): entry is ProjectRecoveryCandidate =>
      entry && typeof entry.id === "string" && typeof entry.path === "string"
      && typeof entry.projectName === "string" && typeof entry.sourcePath === "string"
      && typeof entry.savedAt === "number") : [];
  }

  async workRecovery(action: string, id = "", payload?: unknown): Promise<unknown> {
    if (this.isNative && typeof window !== "undefined") {
      if (!window.__JUCE__?.backend.workRecovery) throw new Error("Update the native app to use work recovery");
      return window.__JUCE__.backend.workRecovery(action, id, payload);
    }
    // Deterministic frontend-only fallback. Native builds always use durable,
    // session-owned files; mocks never claim to repair real audio.
    if (action === "discover") return [];
    if (action === "historyAI" || action === "historyStem") return { entries: [], truncated: false };
    if (action === "createAI" || action === "createStem") return `mock/${crypto.randomUUID()}`;
    if (action === "repair") throw new Error("Recording repair requires the native audio engine");
    return true;
  }

  async dismissProjectRecovery(id: string, currentDocument = false): Promise<boolean> {
    if (!this.isNative || typeof window === "undefined" || !window.__JUCE__?.backend.projectRecovery) return true;
    return (await window.__JUCE__.backend.projectRecovery(currentDocument ? "retire" : "dismiss", id)) === true;
  }

  async getRecentProjects(): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.getRecentProjects) {
      const projects = await window.__JUCE__.backend.getRecentProjects();
      return Array.isArray(projects) ? projects.filter((path) => typeof path === "string") : [];
    }

    try {
      const stored = localStorage.getItem("recentProjects");
      const projects = stored ? JSON.parse(stored) : [];
      return Array.isArray(projects) ? projects.filter((path) => typeof path === "string") : [];
    } catch {
      return [];
    }
  }

  async setRecentProjects(projects: string[]): Promise<boolean> {
    const sanitized = Array.isArray(projects)
      ? projects.filter((path) => typeof path === "string" && path.trim().length > 0).slice(0, 10)
      : [];

    try {
      localStorage.setItem("recentProjects", JSON.stringify(sanitized));
    } catch {
      // Ignore storage errors; the native preference store is the durable path in the app.
    }

    if (this.isNative && window.__JUCE__?.backend.setRecentProjects) {
      return await window.__JUCE__.backend.setRecentProjects(sanitized);
    }

    return true;
  }

  async consumePendingLaunchProjectPath(): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.consumePendingLaunchProjectPath) {
      return await window.__JUCE__.backend.consumePendingLaunchProjectPath();
    }
    return "";
  }

  async getPitchRegressionJob(): Promise<PitchRegressionJob | null> {
    if (this.isNative && window.__JUCE__?.backend.getPitchRegressionJob) {
      const raw = await window.__JUCE__.backend.getPitchRegressionJob();
      if (!raw) {
        return null;
      }
      if (typeof raw === "string") {
        return JSON.parse(raw) as PitchRegressionJob;
      }
      return raw as PitchRegressionJob;
    }
    return null;
  }

  async completePitchRegressionJob(result: PitchRegressionResult): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.completePitchRegressionJob) {
      return await window.__JUCE__.backend.completePitchRegressionJob(result);
    }
    return false;
  }

  // Render/Export (F3)
  async showRenderSaveDialog(defaultFileName: string, formatExtension: string, initialDirectory?: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.showRenderSaveDialog) {
      return await window.__JUCE__.backend.showRenderSaveDialog(defaultFileName, formatExtension, initialDirectory);
    }
    console.log("[NativeBridge] Mock showRenderSaveDialog");
    return "";
  }

  private async runAudioRender(
    signal: AbortSignal | undefined, operation: (jobId?: string) => Promise<boolean>,
  ): Promise<boolean> {
    if (signal?.aborted) return false;
    if (!signal) return operation();
    const jobId = crypto.randomUUID();
    const cancel = () => {
      void this.getBackend()?.cancelAudioRender?.(jobId).catch(error => console.error("Audio render cancellation failed", error));
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await operation(jobId);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  async renderFinishWindow(request: FinishWindowRequest, signal: AbortSignal): Promise<string> {
    const render = this.getBackend()?.renderFinishWindow;
    if (!this.isNative || !render) throw Error("This preview requires the current desktop audio engine.");
    // Reserve the engine while rendering, but do not run the export preflight.
    // It would cancel a user's tentative automation edits. Native admission
    // rejects an active preview under the same lock used to create one.
    ++this.automationSnapshotRequests;
    try {
      let wav = "";
      const ok = await this.runAudioRender(signal, async jobId => {
        if (!jobId) return false;
        wav = await render(request, jobId);
        return typeof wav === "string" && wav.length > 0;
      });
      signal.throwIfAborted();
      if (!ok) throw Error("Cannot compare this passage. Stop playback, finish automation edits and check media and effects.");
      return wav;
    } finally { --this.automationSnapshotRequests; }
  }

  async renderProject(options: {
    source: string;
    startTime: number;
    endTime: number;
    filePath: string;
    format: string;
    sampleRate: number;
    bitDepth: number;
    channels: number;
    normalize: boolean;
    addTail: boolean;
    tailLength: number;
    includeMetronome?: boolean;
    includedClipIds?: string[];
    metadata?: import("../utils/renderMetadata").RenderMetadataTags;
    signal?: AbortSignal;
  }): Promise<boolean> {
    return this.runAutomationSnapshot(async () => {
    if (options.signal?.aborted) return false;
    const backend = this.getBackend();
    const render = backend?.renderProject;
    if (this.isNative && render) {
      const success = await this.runAudioRender(options.signal, jobId => render.call(backend,
        options.source,
        options.startTime,
        options.endTime,
        options.filePath,
        options.format,
        options.sampleRate,
        options.bitDepth,
        options.channels,
        options.normalize,
        options.addTail,
        options.tailLength,
        options.includeMetronome ?? false,
        options.includedClipIds ?? [],
        options.metadata ?? {},
        ...(jobId ? [jobId] : []),
      ));
      if (success) {
        const dot = options.filePath.lastIndexOf(".");
        const reportPath = `${dot > 0 ? options.filePath.slice(0, dot) : options.filePath}_render_route_report.json`;
        console.log(`[NativeBridge] Render route report: ${reportPath}`);
      }
      return success;
    }
    console.log(
      `[NativeBridge] Mock renderProject: ${options.filePath} (${options.format}, ${options.startTime}-${options.endTime}s)`,
    );
    // Simulate render progress
    return new Promise<boolean>(resolve => {
      const cancel = () => { clearTimeout(timer); resolve(false); };
      const timer = setTimeout(() => {
        options.signal?.removeEventListener("abort", cancel);
        resolve(true);
      }, 2000);
      options.signal?.addEventListener("abort", cancel, { once: true });
    });
    }, false);
  }

  async capturePitchAuditionPlayback(options: {
    trackId: string;
    clipId: string;
    startTime: number;
    duration: number;
    filePath: string;
    sampleRate?: number;
    offlineRenderMode?: boolean;
  }): Promise<PitchAuditionCaptureResult | null> {
    if (this.isNative && window.__JUCE__?.backend.capturePitchAuditionPlayback) {
      return await window.__JUCE__.backend.capturePitchAuditionPlayback(
        options.trackId,
        options.clipId,
        options.startTime,
        options.duration,
        options.filePath,
        options.sampleRate ?? 44100,
        options.offlineRenderMode ?? true,
      );
    }
    return { success: false, error: "Pitch audition capture is only available in the native app." };
  }

  async capturePitchAppFinalContext(options: {
    trackId: string;
    clipId: string;
    startTime: number;
    duration: number;
    wavPath: string;
    routeJsonPath: string;
    sampleRate?: number;
    metadata?: unknown;
  }): Promise<PitchAppFinalCaptureResult | null> {
    if (this.isNative && window.__JUCE__?.backend.capturePitchAppFinalContext) {
      return await window.__JUCE__.backend.capturePitchAppFinalContext(
        options.trackId,
        options.clipId,
        options.startTime,
        options.duration,
        options.wavPath,
        options.routeJsonPath,
        options.sampleRate ?? 44100,
        options.metadata ?? {},
      );
    }
    return { success: false };
  }

  async renderProjectWithDither(options: {
    source: string;
    startTime: number;
    endTime: number;
    filePath: string;
    format: string;
    sampleRate: number;
    bitDepth: number;
    channels: number;
    normalize: boolean;
    addTail: boolean;
    tailLength: number;
    ditherType: string;
    includeMetronome?: boolean;
    includedClipIds?: string[];
    metadata?: import("../utils/renderMetadata").RenderMetadataTags;
    signal?: AbortSignal;
  }): Promise<boolean> {
    return this.runAutomationSnapshot(async () => {
    if (options.signal?.aborted) return false;
    const backend = this.getBackend();
    const render = backend?.renderProjectWithDither;
    if (this.isNative && render) {
      const success = await this.runAudioRender(options.signal, jobId => render.call(backend,
        options.source,
        options.startTime,
        options.endTime,
        options.filePath,
        options.format,
        options.sampleRate,
        options.bitDepth,
        options.channels,
        options.normalize,
        options.addTail,
        options.tailLength,
        options.ditherType,
        options.includeMetronome ?? false,
        options.includedClipIds ?? [],
        options.metadata ?? {},
        ...(jobId ? [jobId] : []),
      ));
      if (success) {
        const dot = options.filePath.lastIndexOf(".");
        const reportPath = `${dot > 0 ? options.filePath.slice(0, dot) : options.filePath}_render_route_report.json`;
        console.log(`[NativeBridge] Render route report: ${reportPath}`);
      }
      return success;
    }
    // Fallback to non-dither render
    return this.renderProject(options);
    }, false);
  }

  // MIDI
  async setBuiltInPreviewHat(session: string, value: number): Promise<boolean> {
    if (!session || !Number.isInteger(value) || value < 0 || value > 127) return false;
    if (!this.isNative) return true;
    return await window.__JUCE__?.backend?.setBuiltInPreviewHat?.(session, value) ?? false;
  }

  async setBuiltInPreviewMotion(session: string, colour: number, depth: number): Promise<boolean> {
    if (!session || ![colour, depth].every(value => Number.isInteger(value) && value >= 0 && value <= 127)) return false;
    if (!this.isNative) return true;
    return await window.__JUCE__?.backend?.setBuiltInPreviewMotion?.(session, colour, depth) ?? false;
  }

  async sendBuiltInPreview(address: BuiltInPluginAddress, session: string, note: number, on: boolean, velocity?: number, hatPedal?: number, motion?: readonly [number, number]): Promise<boolean> {
    if (motion && (!on || velocity === undefined || hatPedal !== undefined || motion.length !== 2 ||
        !motion.every(value => Number.isInteger(value) && value >= 0 && value <= 127))) return false;
    if (on && velocity !== undefined && (!Number.isInteger(velocity) || velocity < 1 || velocity > 127)) return false;
    if (hatPedal !== undefined && (!on || velocity === undefined || !Number.isInteger(hatPedal) || hatPedal < 0 || hatPedal > 127)) return false;
    if (note >= 0) address = await this.resolveBuiltInAddress(address);
    if (this.isNative) {
      const args = [address.trackId ?? "", address.chain, address.fxIndex ?? -1, session, note, on] as const;
      const backend = window.__JUCE__?.backend;
      if (motion) return await backend?.sendBuiltInPreview?.(...args, velocity, 0, motion[0], motion[1]) ?? false;
      if (hatPedal !== undefined) return await backend?.sendBuiltInPreview?.(...args, velocity, hatPedal) ?? false;
      return await (on && velocity !== undefined
        ? backend?.sendBuiltInPreview?.(...args, velocity)
        : backend?.sendBuiltInPreview?.(...args)) ?? false;
    }
    return true;
  }

  async sendMidiNote(
    trackId: string,
    note: number,
    velocity: number,
    isNoteOn: boolean
  ): Promise<void> {
    const dispatchPreviewEvent = () => {
      window.dispatchEvent(new CustomEvent("openstudio-midi-note-preview", {
        detail: { trackId, note, velocity, isNoteOn },
      }));
    };
    if (this.isNative && window.__JUCE__?.backend.sendMidiNote) {
      await window.__JUCE__.backend.sendMidiNote(
        trackId,
        note,
        velocity,
        isNoteOn
      );
      dispatchPreviewEvent();
      return;
    }
    console.log(
      `[NativeBridge] Mock sendMidiNote: track=${trackId}, note=${note}, velocity=${velocity}, on=${isNoteOn}`,
    );
    dispatchPreviewEvent();
  }

  async panicMIDI(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.panicMIDI) {
      return await window.__JUCE__.backend.panicMIDI();
    }
    console.log("[NativeBridge] Mock panicMIDI");
    return true;
  }

  async getMidiDiagnostics(): Promise<MidiDiagnosticsReport> {
    if (this.isNative && window.__JUCE__?.backend.getMidiDiagnostics) {
      return await window.__JUCE__.backend.getMidiDiagnostics();
    }
    return {
      inputDevices: [],
      outputDevices: [],
      openDevices: [],
      lateEventCount: 0,
      lateMidiEvents: 0,
      maxEventsPerBlock: 0,
      trackCount: 0,
      midiTrackCount: 0,
      instrumentTrackCount: 0,
      scheduledMIDITrackCount: 0,
      scheduledMIDIClipCount: 0,
      scheduledMIDIEventCount: 0,
      tracksWithMidiOutput: 0,
      tracks: [],
    };
  }

  async getPluginCapabilities(pluginPath: string): Promise<PluginCapabilities> {
    if (this.isNative && window.__JUCE__?.backend.getPluginCapabilities) {
      return await window.__JUCE__.backend.getPluginCapabilities(pluginPath);
    }
    return {
      format: "unknown", name: "Mock", vendor: "Mock", category: "",
      numInputChannels: 2, numOutputChannels: 2, supportsDouble: false,
      hasMidiInput: false, hasMidiOutput: false, hasEditor: false,
    };
  }

  async setProcessingPrecision(mode: "float32" | "hybrid64"): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setProcessingPrecision) {
      return await window.__JUCE__.backend.setProcessingPrecision(mode);
    }
    return true;
  }

  async getProcessingPrecision(): Promise<"float32" | "hybrid64"> {
    if (this.isNative && window.__JUCE__?.backend.getProcessingPrecision) {
      return await window.__JUCE__.backend.getProcessingPrecision();
    }
    return "float32";
  }

  async getPluginCompatibilityMatrix(): Promise<Record<string, PluginCapabilities>> {
    if (this.isNative && window.__JUCE__?.backend.getPluginCompatibilityMatrix) {
      return await window.__JUCE__.backend.getPluginCompatibilityMatrix();
    }
    return {};
  }

  async runEngineBenchmarks(): Promise<BenchmarkResults> {
    if (this.isNative && window.__JUCE__?.backend.runEngineBenchmarks) {
      return await window.__JUCE__.backend.runEngineBenchmarks();
    }
    return { cpuUsage: 0, callbackDurationMs: 0, bufferSize: 512, sampleRate: 44100, trackCount: 0 };
  }

  async setTrackPluginPrecisionOverride(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
    mode: "auto" | "float32",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackPluginPrecisionOverride) {
      return await window.__JUCE__.backend.setTrackPluginPrecisionOverride(
        trackId,
        fxIndex,
        isInputFX,
        mode,
      );
    }
    return true;
  }

  async setInstrumentPrecisionOverride(
    trackId: string,
    mode: "auto" | "float32",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setInstrumentPrecisionOverride) {
      return await window.__JUCE__.backend.setInstrumentPrecisionOverride(trackId, mode);
    }
    return true;
  }

  async setMasterFXPrecisionOverride(
    fxIndex: number,
    mode: "auto" | "float32",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMasterFXPrecisionOverride) {
      return await window.__JUCE__.backend.setMasterFXPrecisionOverride(fxIndex, mode);
    }
    return true;
  }

  async setMonitoringFXPrecisionOverride(
    fxIndex: number,
    mode: "auto" | "float32",
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMonitoringFXPrecisionOverride) {
      return await window.__JUCE__.backend.setMonitoringFXPrecisionOverride(fxIndex, mode);
    }
    return true;
  }

  async runReleaseGuardrails(): Promise<GuardrailsReport> {
    if (this.isNative && window.__JUCE__?.backend.runReleaseGuardrails) {
      return await window.__JUCE__.backend.runReleaseGuardrails();
    }
    return { passed: false, checks: [] };
  }

  async runAutomatedRegressionSuite(): Promise<GuardrailsReport> {
    if (this.isNative && window.__JUCE__?.backend.runAutomatedRegressionSuite) {
      return await window.__JUCE__.backend.runAutomatedRegressionSuite();
    }
    return { passed: false, checks: [] };
  }

  // Media Import (F10)
  usesNativeExternalMediaDrop(): boolean {
    return this.isNative && !!window.__JUCE__?.backend?.probeMediaFile;
  }

  async probeMediaFile(filePath: string): Promise<MediaFileInfo | null> {
    if (this.isNative && window.__JUCE__?.backend.probeMediaFile) {
      const info = await window.__JUCE__.backend.probeMediaFile(filePath);
      return info && info.filePath ? info : null;
    }
    return {
      filePath,
      duration: 30.5,
      sampleRate: 44100,
      numChannels: 2,
      format: filePath.endsWith(".wav") ? "WAV" :
              filePath.endsWith(".mp3") ? "MP3" :
              filePath.endsWith(".mp4") ? "MP4" : "Unknown",
    };
  }

  async requestWaveformPreview(filePath: string, requestId: string, maxPoints = 512): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.requestWaveformPreview) {
      return await window.__JUCE__.backend.requestWaveformPreview(filePath, requestId, maxPoints);
    }
    return false;
  }

  async cancelWaveformPreview(requestId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelWaveformPreview) {
      return await window.__JUCE__.backend.cancelWaveformPreview(requestId);
    }
    return false;
  }

  async importMediaFile(filePath: string): Promise<MediaFileInfo> {
    if (this.isNative && window.__JUCE__?.backend.importMediaFile) {
      return await window.__JUCE__.backend.importMediaFile(filePath);
    }
    console.log(`[NativeBridge] Mock importMediaFile: ${filePath}`);
    // Mock: return fake audio file metadata
    return {
      filePath: filePath,
      duration: 30.5,
      sampleRate: 44100,
      numChannels: 2,
      format: filePath.endsWith('.wav') ? 'WAV' :
              filePath.endsWith('.mp3') ? 'MP3' :
              filePath.endsWith('.mp4') ? 'MP4' : 'Unknown',
    };
  }

  // Save a dropped file (base64 encoded) to disk via the backend
  async saveDroppedFile(fileName: string, base64Data: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.saveDroppedFile) {
      return await window.__JUCE__.backend.saveDroppedFile(fileName, base64Data);
    }
    console.log(`[NativeBridge] Mock saveDroppedFile: ${fileName}`);
    return "";
  }

  // Plugin State Management (F2)
  async fxRackOperation(address: RackAddress, operation: string, payload: unknown = null): Promise<{success:boolean;error?:string;state?:string;values?:number[];parameters?:PluginParameterInfo[];index?:number}> {
    if(address.instanceId)address={...address,instanceId:restoredProjectFXInstance(address.instanceId)};
    const call = this.isNative && window.__JUCE__?.backend.fxRackOperation;
    return call ? call(address, operation, payload) : {success:false,error:"FX Rack editing requires the current OpenStudio desktop app."};
  }

  async getPluginState(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
  ): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getPluginState) {
      return await window.__JUCE__.backend.getPluginState(
        trackId,
        fxIndex,
        isInputFX,
      );
    }
    // Mock state
    return "";
  }

  async setPluginState(
    trackId: string,
    fxIndex: number,
    isInputFX: boolean,
    base64State: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setPluginState) {
      return await window.__JUCE__.backend.setPluginState(
        trackId,
        fxIndex,
        isInputFX,
        base64State,
      );
    }
    return true;
  }

  async getMasterPluginState(fxIndex: number): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getMasterPluginState) {
      return await window.__JUCE__.backend.getMasterPluginState(fxIndex);
    }
    return "";
  }

  async setMasterPluginState(
    fxIndex: number,
    base64State: string,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMasterPluginState) {
      return await window.__JUCE__.backend.setMasterPluginState(
        fxIndex,
        base64State,
      );
    }
    return true;
  }

  // FX Chain Management
  // FX Chain Management
  async getTrackInputFX(trackId: string): Promise<any[]> {
    if (this.isNative && window.__JUCE__?.backend.getTrackInputFX) {
      return await window.__JUCE__.backend.getTrackInputFX(trackId);
    }
    return [];
  }

  async getTrackFX(trackId: string): Promise<any[]> {
    if (this.isNative && window.__JUCE__?.backend.getTrackFX) {
      return await window.__JUCE__.backend.getTrackFX(trackId);
    }
    return [];
  }

  async removeTrackInputFX(trackId: string, fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeTrackInputFX) {
      return await window.__JUCE__.backend.removeTrackInputFX(trackId, fxIndex);
    }
    return false;
  }

  async removeTrackFX(trackId: string, fxIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeTrackFX) {
      return await window.__JUCE__.backend.removeTrackFX(trackId, fxIndex);
    }
    return false;
  }

  async bypassTrackInputFX(
    trackId: string,
    fxIndex: number,
    bypassed: boolean,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.bypassTrackInputFX) {
      return await window.__JUCE__.backend.bypassTrackInputFX(
        trackId,
        fxIndex,
        bypassed,
      );
    }
    return false;
  }

  async bypassTrackFX(
    trackId: string,
    fxIndex: number,
    bypassed: boolean,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.bypassTrackFX) {
      return await window.__JUCE__.backend.bypassTrackFX(
        trackId,
        fxIndex,
        bypassed,
      );
    }
    return false;
  }

  async reorderTrackInputFX(
    trackId: string,
    fromIndex: number,
    toIndex: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.reorderTrackInputFX) {
      return await window.__JUCE__.backend.reorderTrackInputFX(
        trackId,
        fromIndex,
        toIndex,
      );
    }
    console.log(
      `[NativeBridge] Mock reorderTrackInputFX: track ${trackId}, from ${fromIndex} to ${toIndex}`,
    );
    return true;
  }

  async reorderTrackFX(
    trackId: string,
    fromIndex: number,
    toIndex: number,
  ): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.reorderTrackFX) {
      return await window.__JUCE__.backend.reorderTrackFX(
        trackId,
        fromIndex,
        toIndex,
      );
    }
    console.log(
      `[NativeBridge] Mock reorderTrackFX: track ${trackId}, from ${fromIndex} to ${toIndex}`,
    );
    return true;
  }

  // Phase 9: Audio Engine Enhancements
  async reverseAudioFile(filePath: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.reverseAudioFile) {
      return await window.__JUCE__.backend.reverseAudioFile(filePath);
    }
    console.log(`[NativeBridge] Mock reverseAudioFile: ${filePath}`);
    return filePath; // Mock: return same path
  }

  async detectTransients(filePath: string, sensitivity: number, minGapMs: number): Promise<number[]> {
    if (this.isNative && window.__JUCE__?.backend.detectTransients) {
      return await window.__JUCE__.backend.detectTransients(filePath, sensitivity, minGapMs);
    }
    console.log(`[NativeBridge] Mock detectTransients: ${filePath}, sensitivity=${sensitivity}, minGap=${minGapMs}`);
    // Mock: return some fake transient times
    return [0.5, 1.0, 1.5, 2.0, 2.5, 3.0];
  }

  async getMetronomeSoundInfo(accent: boolean): Promise<MetronomeSoundInfo> {
    if (this.isNative && window.__JUCE__?.backend.getMetronomeSoundInfo)
      return await window.__JUCE__.backend.getMetronomeSoundInfo(accent);
    return { error: "" };
  }

  async setMetronomeClickSound(filePath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMetronomeClickSound) {
      return await window.__JUCE__.backend.setMetronomeClickSound(filePath);
    }
    console.log(`[NativeBridge] Mock setMetronomeClickSound: ${filePath}`);
    return true;
  }

  async setMetronomeAccentSound(filePath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMetronomeAccentSound) {
      return await window.__JUCE__.backend.setMetronomeAccentSound(filePath);
    }
    console.log(`[NativeBridge] Mock setMetronomeAccentSound: ${filePath}`);
    return true;
  }

  async resetMetronomeSounds(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.resetMetronomeSounds) {
      return await window.__JUCE__.backend.resetMetronomeSounds();
    }
    console.log("[NativeBridge] Mock resetMetronomeSounds");
    return true;
  }

  async measureLUFS(filePath: string, startTime?: number, endTime?: number): Promise<{
    integrated: number;
    shortTerm: number;
    momentary: number;
    truePeak: number;
    range: number;
  }> {
    if (this.isNative && window.__JUCE__?.backend.measureLUFS) {
      return await window.__JUCE__.backend.measureLUFS(filePath, startTime, endTime);
    }
    console.log(`[NativeBridge] Mock measureLUFS: ${filePath}`);
    return { integrated: -14.0, shortTerm: -12.0, momentary: -10.0, truePeak: -0.3, range: 8.0 };
  }

  // Phase 11: Send/Bus Routing
  async replaceTrackSends(sourceTrackId: string, sends: Array<{ destTrackId: string; level: number; pan: number; enabled: boolean; preFader: boolean; phaseInvert: boolean; sourceChannel?: number }>): Promise<boolean> {
    if (this.isNative) {
      // Never emulate this with scalar setters: the intermediate routing would
      // be audible. A frontend/backend version mismatch must fail closed.
      return window.__JUCE__?.backend.replaceTrackSends?.(sourceTrackId, sends) ?? false;
    }
    return true;
  }

  async addTrackSend(sourceTrackId: string, destTrackId: string): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.addTrackSend) {
      return await window.__JUCE__.backend.addTrackSend(sourceTrackId, destTrackId);
    }
    console.log(`[NativeBridge] Mock addTrackSend: ${sourceTrackId} -> ${destTrackId}`);
    return 0;
  }

  async removeTrackSend(sourceTrackId: string, sendIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeTrackSend) {
      return await window.__JUCE__.backend.removeTrackSend(sourceTrackId, sendIndex);
    }
    console.log(`[NativeBridge] Mock removeTrackSend: ${sourceTrackId} [${sendIndex}]`);
    return true;
  }

  async setTrackSendLevel(sourceTrackId: string, sendIndex: number, level: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSendLevel) {
      return await window.__JUCE__.backend.setTrackSendLevel(sourceTrackId, sendIndex, level);
    }
    return true;
  }

  async setTrackSendPan(sourceTrackId: string, sendIndex: number, pan: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSendPan) {
      return await window.__JUCE__.backend.setTrackSendPan(sourceTrackId, sendIndex, pan);
    }
    return true;
  }

  async setTrackSendEnabled(sourceTrackId: string, sendIndex: number, enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSendEnabled) {
      return await window.__JUCE__.backend.setTrackSendEnabled(sourceTrackId, sendIndex, enabled);
    }
    return true;
  }

  async setTrackSendPreFader(sourceTrackId: string, sendIndex: number, preFader: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSendPreFader) {
      return await window.__JUCE__.backend.setTrackSendPreFader(sourceTrackId, sendIndex, preFader);
    }
    return true;
  }

  async getTrackSends(trackId: string): Promise<Array<{ destTrackId: string; level: number; trimDB?: number; pan: number; enabled: boolean; preFader: boolean; phaseInvert: boolean; sourceChannel?: number }>> {
    if (this.isNative && window.__JUCE__?.backend.getTrackSends) {
      return await window.__JUCE__.backend.getTrackSends(trackId);
    }
    return [];
  }

  async setTrackSendPhaseInvert(sourceTrackId: string, sendIndex: number, invert: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackSendPhaseInvert) {
      return await window.__JUCE__.backend.setTrackSendPhaseInvert(sourceTrackId, sendIndex, invert);
    }
    return true;
  }

  async setTrackSendSourceChannel(sourceTrackId: string, sendIndex: number, sourceChannel: number): Promise<boolean> {
    if (!Number.isInteger(sourceChannel) || sourceChannel < 0 || sourceChannel > 62 || sourceChannel % 2 !== 0) return false;
    if (this.isNative) {
      return window.__JUCE__?.backend.setTrackSendSourceChannel
        ? await window.__JUCE__.backend.setTrackSendSourceChannel(sourceTrackId, sendIndex, sourceChannel)
        : sourceChannel === 0;
    }
    return true;
  }

  // ===== Track Routing Features =====

  async setTrackPhaseInvert(trackId: string, invert: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackPhaseInvert) {
      return await window.__JUCE__.backend.setTrackPhaseInvert(trackId, invert);
    }
    return true;
  }

  async getTrackPhaseInvert(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getTrackPhaseInvert) {
      return await window.__JUCE__.backend.getTrackPhaseInvert(trackId);
    }
    return false;
  }

  async setTrackStereoWidth(trackId: string, widthPercent: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackStereoWidth) {
      return await window.__JUCE__.backend.setTrackStereoWidth(trackId, widthPercent);
    }
    return true;
  }

  async getTrackStereoWidth(trackId: string): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getTrackStereoWidth) {
      return await window.__JUCE__.backend.getTrackStereoWidth(trackId);
    }
    return 100;
  }

  async setTrackMasterSendEnabled(trackId: string, enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMasterSendEnabled) {
      return await window.__JUCE__.backend.setTrackMasterSendEnabled(trackId, enabled);
    }
    return true;
  }

  async getTrackMasterSendEnabled(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getTrackMasterSendEnabled) {
      return await window.__JUCE__.backend.getTrackMasterSendEnabled(trackId);
    }
    return true;
  }

  async setTrackOutputChannels(trackId: string, startChannel: number, numChannels: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackOutputChannels) {
      return await window.__JUCE__.backend.setTrackOutputChannels(trackId, startChannel, numChannels);
    }
    return true;
  }

  async setTrackPlaybackOffset(trackId: string, offsetMs: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackPlaybackOffset) {
      return await window.__JUCE__.backend.setTrackPlaybackOffset(trackId, offsetMs);
    }
    return true;
  }

  async getTrackPlaybackOffset(trackId: string): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getTrackPlaybackOffset) {
      return await window.__JUCE__.backend.getTrackPlaybackOffset(trackId);
    }
    return 0;
  }

  async setTrackChannelCount(trackId: string, numChannels: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackChannelCount) {
      return await window.__JUCE__.backend.setTrackChannelCount(trackId, numChannels);
    }
    return true;
  }

  async getTrackChannelCount(trackId: string): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getTrackChannelCount) {
      return await window.__JUCE__.backend.getTrackChannelCount(trackId);
    }
    return 2;
  }

  async setTrackMIDIOutputMergeKeys(trackId: string, merge: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMIDIOutputMergeKeys) return await window.__JUCE__.backend.setTrackMIDIOutputMergeKeys(trackId, merge);
    return !this.isNative;
  }

  async setTrackMIDIOutput(trackId: string, deviceName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackMIDIOutput) {
      return await window.__JUCE__.backend.setTrackMIDIOutput(trackId, deviceName);
    }
    return true;
  }

  async getTrackMIDIOutput(trackId: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getTrackMIDIOutput) {
      return await window.__JUCE__.backend.getTrackMIDIOutput(trackId);
    }
    return "";
  }

  async getTrackRoutingInfo(trackId: string): Promise<TrackRoutingInfo | null> {
    if (this.isNative && window.__JUCE__?.backend.getTrackRoutingInfo) {
      const routing = await window.__JUCE__.backend.getTrackRoutingInfo(trackId);
      return routing && typeof routing === "object" ? routing : null;
    }
    return {
      phaseInverted: false, stereoWidth: 100, masterSendEnabled: true,
      outputStartChannel: 0, outputChannelCount: 2, playbackOffsetMs: 0,
      trackChannelCount: 2, midiOutputDevice: "",
      inputStartChannel: 0, inputChannelCount: 1, inputMonitoring: true,
      recordArmed: false, trackType: "audio",
    };
  }

  // ===== Phase 12: Media & File Management =====

  async userLibraryRequest(input: LibraryRequest): Promise<LibrarySnapshot> {
    const backend = window.__JUCE__?.backend;
    if (!this.isNative || !backend?.userLibraryRequest) throw new Error("Open the desktop app to use your local library.");
    const result = await backend.userLibraryRequest(input);
    if (!result || typeof result !== "object" || !result.success) throw new Error(result && typeof result === "object" && "error" in result ? result.error : "The library request failed.");
    return result;
  }
  async cancelUserLibraryScan(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.userLibraryRequest) await window.__JUCE__.backend.userLibraryRequest({ action: "cancel" });
  }

  async browseDirectory(path: string): Promise<Array<{
    name: string; path: string; size: number; isDirectory: boolean;
    format: string; duration: number; sampleRate: number; numChannels: number;
  }>> {
    if (this.isNative && window.__JUCE__?.backend.browseDirectory) {
      return await window.__JUCE__.backend.browseDirectory(path);
    }
    // Mock: return some fake directory entries
    return [
      { name: "Documents", path: path + "/Documents", size: 0, isDirectory: true, format: "", duration: 0, sampleRate: 0, numChannels: 0 },
      { name: "demo_beat.wav", path: path + "/demo_beat.wav", size: 2456000, isDirectory: false, format: "wav", duration: 4.2, sampleRate: 44100, numChannels: 2 },
      { name: "vocal_take.wav", path: path + "/vocal_take.wav", size: 8320000, isDirectory: false, format: "wav", duration: 12.5, sampleRate: 48000, numChannels: 1 },
    ];
  }

  async previewAudioFile(path: string, owner: string, range?: { start: number; end: number; match?:boolean }): Promise<MediaPreviewState> {
    if (this.isNative && window.__JUCE__?.backend.previewAudioFile) {
      return await window.__JUCE__.backend.previewAudioFile(path, owner, range?.start ?? 0, range?.end ?? -1,!!range?.match);
    }
    return { ...emptyMediaPreview, path, state: "error", error: "Audio preview requires the OpenStudio desktop app with an active audio output." };
  }

  async stopPreview(owner: string): Promise<MediaPreviewState> {
    if (this.isNative && window.__JUCE__?.backend.stopPreview) {
      return await window.__JUCE__.backend.stopPreview(owner);
    }
    return { ...emptyMediaPreview, state: "stopped" };
  }

  async getMediaPreviewState(owner: string): Promise<MediaPreviewState> {
    if (this.isNative && window.__JUCE__?.backend.getMediaPreviewState)
      return window.__JUCE__.backend.getMediaPreviewState(owner);
    return { ...emptyMediaPreview };
  }

  async seekMediaPreview(owner: string, seconds: number): Promise<MediaPreviewState> {
    if (this.isNative && window.__JUCE__?.backend.seekMediaPreview)
      return window.__JUCE__.backend.seekMediaPreview(owner, seconds);
    return this.getMediaPreviewState(owner);
  }

  async setMediaPreviewVolume(owner: string, decibels: number): Promise<MediaPreviewState> {
    if (this.isNative && window.__JUCE__?.backend.setMediaPreviewVolume)
      return window.__JUCE__.backend.setMediaPreviewVolume(owner, decibels);
    return this.getMediaPreviewState(owner);
  }

  async cleanProjectDirectory(projectDir: string, referencedFiles: string[]): Promise<{
    orphanedFiles: Array<{ path: string; size: number }>;
    totalSize: number;
  }> {
    if (this.isNative && window.__JUCE__?.backend.cleanProjectDirectory) {
      const result=await window.__JUCE__.backend.cleanProjectDirectory(projectDir, referencedFiles);
      if(!result || result.error)throw new Error(result?.error||"Directory scan failed");
      return result;
    }
    throw new Error("Open the desktop app to scan the project directory.");
  }

  async deleteFiles(filePaths: string[]): Promise<{ deleted: number; errors: string[] }> {
    if (this.isNative && window.__JUCE__?.backend.deleteFiles) {
      return await window.__JUCE__.backend.deleteFiles(filePaths);
    }
    console.log("[NativeBridge] Mock deleteFiles:", filePaths);
    return { deleted: filePaths.length, errors: [] };
  }

  async exportProjectMIDI(filePath: string, midiTracks: any[], options?: MIDIExportOptions): Promise<boolean> {
    const outputPath = ensureMIDIFileExtension(filePath);
    if (this.isNative && window.__JUCE__?.backend.exportProjectMIDI) {
      return await window.__JUCE__.backend.exportProjectMIDI(outputPath, midiTracks, options);
    }
    console.log("[NativeBridge] Mock exportProjectMIDI:", outputPath);
    return true;
  }

  async convertAudioFile(inputPath: string, outputPath: string, format: string, sampleRate: number, bitDepth: number, channels: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.convertAudioFile) {
      return await window.__JUCE__.backend.convertAudioFile(inputPath, outputPath, format, sampleRate, bitDepth, channels);
    }
    console.log("[NativeBridge] Mock convertAudioFile:", inputPath, "->", outputPath);
    return true;
  }

  async getHomeDirectory(): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getHomeDirectory) {
      return await window.__JUCE__.backend.getHomeDirectory();
    }
    return "C:/Users";
  }

  // ===== Phase 13: Advanced Editing =====

  async renderDrumPatternPreview(id: string, address: DrumPreviewAddress, request: DrumPreviewRequest): Promise<DrumPreviewResult> {
    if (this.isNative && window.__JUCE__?.backend.renderDrumPatternPreview) {
      const result = await window.__JUCE__.backend.renderDrumPatternPreview(id, address.trackId, address.fxIndex, address.instanceId, request);
      return result && typeof result.success === "boolean" ? result : { success: false, error: "Invalid pattern audition response." };
    }
    return { success: false, error: "Drum audition requires the current OpenStudio desktop app." };
  }
  async cancelDrumPatternPreview(id: string): Promise<boolean> {
    return this.isNative && window.__JUCE__?.backend.cancelDrumPatternPreview ? window.__JUCE__.backend.cancelDrumPatternPreview(id) : true;
  }
  async discardDrumPatternPreview(path: string): Promise<boolean> {
    return this.isNative && window.__JUCE__?.backend.discardDrumPatternPreview ? window.__JUCE__.backend.discardDrumPatternPreview(path) : false;
  }

  async processAudioWarp(requestId: string, request: AudioWarpRequest): Promise<AudioWarpResult> {
    if (this.isNative && window.__JUCE__?.backend.processAudioWarp) {
      const result = await window.__JUCE__.backend.processAudioWarp(requestId, request);
      return result && typeof result.success === "boolean" ? result : { success: false, error: "The audio warp response was invalid." };
    }
    return { success: false, error: "Audio warp processing requires the current OpenStudio desktop app." };
  }

  async cancelAudioWarp(requestId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelAudioWarp) return window.__JUCE__.backend.cancelAudioWarp(requestId);
    return true;
  }

  async discardAudioWarp(path: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.discardAudioWarp) return window.__JUCE__.backend.discardAudioWarp(path);
    return false;
  }

  async timeStretchClip(filePath: string, factor: number): Promise<StretchResult> {
    // Uniform whole-file stretch remains available alongside marker warping.
    if (this.isNative && window.__JUCE__?.backend.timeStretchClip) {
      const raw = await window.__JUCE__.backend.timeStretchClip(filePath, factor);
      if (typeof raw === "string") {
        // Legacy string response — empty = failure
        return raw ? { success: true, filePath: raw } : { success: false };
      }
      return raw as StretchResult;
    }
    console.log("[NativeBridge] Mock timeStretchClip:", filePath, factor);
    return { success: true, filePath, duration: 0, sampleRate: 44100 };
  }

  async pitchShiftClip(filePath: string, semitones: number): Promise<StretchResult> {
    if (this.isNative && window.__JUCE__?.backend.pitchShiftClip) {
      const raw = await window.__JUCE__.backend.pitchShiftClip(filePath, semitones);
      if (typeof raw === "string") {
        return raw ? { success: true, filePath: raw } : { success: false };
      }
      return raw as StretchResult;
    }
    console.log("[NativeBridge] Mock pitchShiftClip:", filePath, semitones);
    return { success: true, filePath, duration: 0, sampleRate: 44100 };
  }

  // ===== Phase 3.10: Control Surface Support =====

  async connectMIDIControlSurface(inputName: string, outputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMIDIControlSurface)
      return await window.__JUCE__.backend.connectMIDIControlSurface(inputName, outputName);
    console.log("[NativeBridge] Mock connectMIDIControlSurface:", inputName, outputName);
    return true;
  }

  async disconnectMIDIControlSurface(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.disconnectMIDIControlSurface)
      return await window.__JUCE__.backend.disconnectMIDIControlSurface();
    return true;
  }

  async startMIDILearn(trackId: string, parameter: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.startMIDILearn)
      return await window.__JUCE__.backend.startMIDILearn(trackId, parameter);
    return true;
  }

  async cancelMIDILearn(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelMIDILearn)
      return await window.__JUCE__.backend.cancelMIDILearn();
    return true;
  }

  async getMIDIMappings(): Promise<Array<{ channel: number; cc: number; trackId: string; parameter: string }>> {
    if (this.isNative && window.__JUCE__?.backend.getMIDIMappings)
      return await window.__JUCE__.backend.getMIDIMappings();
    return [];
  }

  async addMIDIMapping(channel: number, cc: number, trackId: string, parameter: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addMIDIMapping)
      return await window.__JUCE__.backend.addMIDIMapping(channel, cc, trackId, parameter);
    return true;
  }

  async removeMIDIMapping(channel: number, cc: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.removeMIDIMapping)
      return await window.__JUCE__.backend.removeMIDIMapping(channel, cc);
    return true;
  }

  async connectOSC(receivePort: number, sendHost: string, sendPort: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectOSC)
      return await window.__JUCE__.backend.connectOSC(receivePort, sendHost, sendPort);
    console.log("[NativeBridge] Mock connectOSC:", receivePort, sendHost, sendPort);
    return true;
  }

  async disconnectOSC(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.disconnectOSC)
      return await window.__JUCE__.backend.disconnectOSC();
    return true;
  }

  async getControlSurfaceMIDIDevices(): Promise<{ inputs: string[]; outputs: string[] }> {
    if (this.isNative && window.__JUCE__?.backend.getControlSurfaceMIDIDevices)
      return await window.__JUCE__.backend.getControlSurfaceMIDIDevices();
    return { inputs: ["Mock MIDI Controller"], outputs: ["Mock MIDI Output"] };
  }

  // Phase 3.12: Strip Silence
  async detectSilentRegions(
    filePath: string, thresholdDb: number, minSilenceMs: number,
    minSoundMs: number, preAttackMs: number, postReleaseMs: number
  ): Promise<Array<{ startTime: number; endTime: number; startSample: number; endSample: number }>> {
    if (this.isNative && window.__JUCE__?.backend.detectSilentRegions)
      return await window.__JUCE__.backend.detectSilentRegions(filePath, thresholdDb, minSilenceMs, minSoundMs, preAttackMs, postReleaseMs);
    return [];
  }

  // Phase 3.9: Timecode / Sync
  async connectMIDIClockOutput(midiOutputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMIDIClockOutput)
      return await window.__JUCE__.backend.connectMIDIClockOutput(midiOutputName);
    return false;
  }

  async setMIDIClockOutputEnabled(enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMIDIClockOutputEnabled)
      return await window.__JUCE__.backend.setMIDIClockOutputEnabled(enabled);
    return false;
  }

  async connectMIDIClockInput(midiInputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMIDIClockInput)
      return await window.__JUCE__.backend.connectMIDIClockInput(midiInputName);
    return false;
  }

  async setMIDIClockInputEnabled(enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMIDIClockInputEnabled)
      return await window.__JUCE__.backend.setMIDIClockInputEnabled(enabled);
    return false;
  }

  async connectMTCOutput(midiOutputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMTCOutput)
      return await window.__JUCE__.backend.connectMTCOutput(midiOutputName);
    return false;
  }

  async setMTCEnabled(enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMTCEnabled)
      return await window.__JUCE__.backend.setMTCEnabled(enabled);
    return false;
  }

  async setMTCFrameRate(rate: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMTCFrameRate)
      return await window.__JUCE__.backend.setMTCFrameRate(rate);
    return false;
  }

  async connectMTCInput(midiInputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMTCInput)
      return await window.__JUCE__.backend.connectMTCInput(midiInputName);
    return false;
  }

  async setSyncSource(source: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setSyncSource)
      return await window.__JUCE__.backend.setSyncSource(source);
    return false;
  }

  async getSyncStatus(): Promise<{ locked: boolean; source: string; externalBPM: number; mtcPosition: number }> {
    if (this.isNative && window.__JUCE__?.backend.getSyncStatus)
      return await window.__JUCE__.backend.getSyncStatus();
    return { locked: true, source: "internal", externalBPM: 120, mtcPosition: 0 };
  }

  // Phase 3.10.2: MCU (Mackie Control Universal)
  async connectMCU(inputName: string, outputName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.connectMCU)
      return await window.__JUCE__.backend.connectMCU(inputName, outputName);
    return false;
  }

  async disconnectMCU(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.disconnectMCU)
      return await window.__JUCE__.backend.disconnectMCU();
    return false;
  }

  async setMCUBankOffset(offset: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMCUBankOffset)
      return await window.__JUCE__.backend.setMCUBankOffset(offset);
    return false;
  }

  // Phase 3.14: Session Interchange
  async importSession(filePath: string): Promise<{ success: boolean; tempo?: number; sampleRate?: number; tracks?: any[]; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.importSession)
      return await window.__JUCE__.backend.importSession(filePath);
    console.log("[NativeBridge] Mock importSession:", filePath);
    return { success: false, error: "Not available in mock mode" };
  }

  async productionLibrary(action: string, options: unknown): Promise<unknown> {
    if (this.isNative && window.__JUCE__?.backend.productionLibrary) return window.__JUCE__.backend.productionLibrary(action, options);
    throw new Error("Production tools, including local speech, require the current native app.");
  }

  async sessionInterchange(action: string, options: unknown): Promise<unknown> {
    if (this.isNative && window.__JUCE__?.backend.sessionInterchange) return window.__JUCE__.backend.sessionInterchange(action, options);
    if (action === "status") return { state: "idle" };
    throw new Error("Session interchange requires the current native app.");
  }

  async exportSession(filePath: string, format: string, sessionData: any): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.exportSession)
      return await window.__JUCE__.backend.exportSession(filePath, format, sessionData);
    console.log("[NativeBridge] Mock exportSession:", filePath, format);
    return true;
  }

  // Phase 3.13: Freeze Track
  async freezeTrack(trackId: string): Promise<TrackFreezeResult> {
    if (this.isNative && window.__JUCE__?.backend.freezeTrack)
      return await window.__JUCE__.backend.freezeTrack(trackId);
    return { success: false, error: "Not available in mock mode" };
  }

  async unfreezeTrack(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.unfreezeTrack)
      return await window.__JUCE__.backend.unfreezeTrack(trackId);
    return false;
  }

  async setTrackFreezePlayback(trackId: string, postInsert: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackFreezePlayback)
      return await window.__JUCE__.backend.setTrackFreezePlayback(trackId, postInsert);
    return !this.isNative || !postInsert;
  }

  // Phase 4.3: Built-in Effects
  // Use only for new user insertions and their Redo. Restore, duplication and
  // explicit preset loading own the initial state and call addTrackBuiltInFX.
  addNewTrackBuiltInFX(trackId: string, effectName: string, isInputFX: boolean): Promise<boolean> {
    const preset = isInputFX ? undefined : newInstrumentPresets.get(effectName);
    return preset ? this.addTrackBuiltInFX(trackId, effectName, false, preset)
      : this.addTrackBuiltInFX(trackId, effectName, isInputFX);
  }

  async addTrackBuiltInFX(trackId: string, effectName: string, isInputFX?: boolean, initialInstrumentPreset?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addTrackBuiltInFX) {
      return initialInstrumentPreset
        ? window.__JUCE__.backend.addTrackBuiltInFX(trackId, effectName, isInputFX, initialInstrumentPreset)
        : window.__JUCE__.backend.addTrackBuiltInFX(trackId, effectName, isInputFX);
    }
    console.log("[NativeBridge] Mock addTrackBuiltInFX:", trackId, effectName, isInputFX);
    return true;
  }

  async addMasterBuiltInFX(effectName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.addMasterBuiltInFX)
      return await window.__JUCE__.backend.addMasterBuiltInFX(effectName);
    console.log("[NativeBridge] Mock addMasterBuiltInFX:", effectName);
    return true;
  }

  async getAvailableBuiltInFX(): Promise<Array<{ name: string; category: string; isInstrument?: boolean; instrumentMode?: number }>> {
    if (this.isNative && window.__JUCE__?.backend.getAvailableBuiltInFX)
      return await window.__JUCE__.backend.getAvailableBuiltInFX();
    return [
      { name: "OpenStudio Basic Synth", category: "Built-in Instrument", isInstrument: true, instrumentMode: 0 },
      { name: "OpenStudio Piano", category: "Built-in Instrument", isInstrument: true, instrumentMode: 1 },
      { name: "OpenStudio Drums", category: "Built-in Instrument", isInstrument: true, instrumentMode: 2 },
      { name: "OpenStudio Clean Guitar", category: "Built-in Instrument", isInstrument: true, instrumentMode: 3 },
      { name: "OpenStudio EQ", category: "Built-in" },
      { name: "OpenStudio Preamp", category: "Built-in" },
      { name: "OpenStudio Graphic EQ", category: "Built-in" },
      { name: "OpenStudio Gain Phase", category: "Built-in" },
      { name: "OpenStudio FX Rack", category: "Built-in" },
      { name: "OpenStudio Compressor", category: "Built-in" },
      { name: "OpenStudio Gate", category: "Built-in" },
      { name: "OpenStudio Limiter", category: "Built-in" },
      { name: "OpenStudio NAM Rack", category: "Built-in" },
      { name: "OpenStudio Delay", category: "Built-in" },
      { name: "OpenStudio Reverb", category: "Built-in" },
      { name: "OpenStudio Chorus", category: "Built-in" },
      { name: "OpenStudio Saturator", category: "Built-in" },
      { name: "OpenStudio Pitch Correct", category: "Built-in" },
    ];
  }

  async irAudition(action: "play" | "stop" | "status", session: string, options: { address?: BuiltInPluginAddress; sound?: number; input?: number } = {}): Promise<IRAuditionResult> {
    if (this.isNative && window.__JUCE__?.backend.irAudition)
      return await window.__JUCE__.backend.irAudition(action, JSON.stringify({ ...options, session }));
    return { success: false, error: "IR audition requires the native audio engine" };
  }

  async eqMatch(action: "list" | "capture" | "file" | "fit" | "sketch", request: Record<string, unknown> = {}): Promise<EQMatchResult> {
    if (this.isNative && window.__JUCE__?.backend.eqMatch)
      return await window.__JUCE__.backend.eqMatch(action, JSON.stringify(request));
    return { success: false, error: "Spectrum learning requires the native audio engine" };
  }

  async eqDraftAudition(action: "start" | "update" | "status" | "stop", session: string,
    options: { address?: BuiltInPluginAddress; bands?: EQMatchResult["bands"]; expectedState?: string; immediate?: boolean } = {}): Promise<EQDraftAuditionResult> {
    if (this.isNative && window.__JUCE__?.backend.eqDraftAudition)
      return await window.__JUCE__.backend.eqDraftAudition(action, JSON.stringify({ ...options, session }));
    return { success: false, error: "Proposal audition requires the native audio engine" };
  }

  async reverbResponse(action: "render" | "status" | "cancel" | "release", jobId: string,
    options: { address?: BuiltInPluginAddress; seconds?: number; input?: number } = {}): Promise<ReverbResponseResult> {
    if (this.isNative && window.__JUCE__?.backend.reverbResponse)
      return await window.__JUCE__.backend.reverbResponse(action, JSON.stringify({ ...options, jobId }));
    return { success: false, error: "Response rendering requires the native audio engine" };
  }

  async gainPhaseAlignmentJob(action: "status" | "cancel" | "release", jobId: string): Promise<GainPhaseAlignmentResult> {
    if (this.isNative && window.__JUCE__?.backend.gainPhaseAlignment)
      return await window.__JUCE__.backend.gainPhaseAlignment(action, JSON.stringify({ jobId }));
    return { success: false, error: "Alignment requires the native audio engine" };
  }

  async gainPhaseAlignment(action: "list" | "capture" | "apply", entries: Array<Partial<GainPhaseAlignmentEntry>> = [], channelPolicy: "independent" | "linked" = "independent", fitPhase = false, captureSeconds = .5, spectralPhase = false, jobId = "", discoverGroups = false, options: { projectSpan?: boolean; projectEndSeconds?: number; weakSignal?: boolean; routePolicy?: "inputs" | "direct-master" | "fixed-master" } = {}): Promise<GainPhaseAlignmentResult> {
    if (this.isNative && window.__JUCE__?.backend.gainPhaseAlignment)
      return await window.__JUCE__.backend.gainPhaseAlignment(action, JSON.stringify({ entries, channelPolicy, fitPhase, captureSeconds, spectralPhase, jobId, discoverGroups, ...options }));
    return { success: false, error: "Live alignment requires the native audio engine" };
  }

  async resolveBuiltInAddress(address: BuiltInPluginAddress, retainedHistory = false): Promise<BuiltInPluginAddress> {
    if(retainedHistory&&address.instanceId)address={...address,instanceId:restoredProjectFXInstance(address.instanceId)};
    if (!this.isNative || !address.instanceId || !window.__JUCE__?.backend.resolveBuiltInPluginRoute) return address;
    const index = await window.__JUCE__.backend.resolveBuiltInPluginRoute(address.trackId ?? "", address.chain, address.fxIndex ?? -1, address.instanceId);
    if (index < 0) throw new Error("This plugin instance was removed. Reopen its editor from the FX chain.");
    return { ...address, fxIndex: index };
  }

  async getBuiltInPluginSchema(address: BuiltInPluginAddress): Promise<BuiltInPluginSchema> {
    address = await this.resolveBuiltInAddress(address);
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    if (this.isNative && window.__JUCE__?.backend.getBuiltInPluginSchema) {
      const schema = await window.__JUCE__.backend.getBuiltInPluginSchema(trackId, address.chain, fxIndex, address.instanceId);
      return projectNAMRackSchemaForUI(schema);
    }
    if (this.shouldUseDevNAMMock()) {
      const enumOptionsById: Record<string, Array<{ value: number; label: string }>> = {
        instrumentProfile: NAM_INSTRUMENT_PROFILE_OPTIONS.map(({ value, label }) => ({ value, label })),
        pedalCalibrationMode: [{ value: 0, label: "Off" }, { value: 1, label: "Model" }, { value: 2, label: "Override" }],
        ampCalibrationMode: [{ value: 0, label: "Off" }, { value: 1, label: "Model" }, { value: 2, label: "Override" }],
        chorusCharacter: [{ value: 0, label: "Clean" }, { value: 1, label: "Ensemble" }],
        modulatorMode: [{ value: 0, label: "Chorus" }, { value: 1, label: "Flanger" }],
        modulatorPedalMode: [{ value: 0, label: "Pedal" }, { value: 1, label: "Auto" }],
        delayMode: [
          { value: 0, label: "Digital" },
          { value: 1, label: "Tape" },
          { value: 2, label: "Analog" },
          { value: 3, label: "Multi" },
          { value: 4, label: "Dual" },
        ],
        reverbVoice: [{ value: 0, label: "Studio" }, { value: 1, label: "Plate" }, { value: 2, label: "Hall" }, { value: 3, label: "Room" }],
        chaosMode: [{ value: 0, label: "Heavy" }, { value: 1, label: "Extreme" }, { value: 2, label: "Crunch" }],
        compressorSidechainHPF: [{ value: 0, label: "Off" }, { value: 1, label: "80 Hz" }, { value: 2, label: "240 Hz" }],
        fuzzVoice: NAM_FUZZ_VOICE_LABELS.map((label, value) => ({ value, label })),
      };
      const param = (
        id: string,
        label: string,
        value: number,
        min: number,
        max: number,
        unit = "",
        graphRole = "controls",
        type: BuiltInParamDescriptor["type"] = "continuous",
        automatable = type !== "meter",
      ): BuiltInParamDescriptor => ({
        id,
        label,
        type,
        value,
        min,
        max,
        defaultValue: value,
        unit,
        automatable,
        graphRole,
        enumOptions: type === "enum" ? enumOptionsById[id] : undefined,
      });
      const schema: BuiltInPluginSchema = {
        schemaVersion: 1,
        name: "OpenStudio NAM Rack",
        category: "Built-in",
        chain: address.chain,
        fxIndex,
        parameters: [
          param("inputTrimDb", "Input", 0, -24, 24, "dB", "global"),
          param("instrumentProfile", "Instrument", 0, 0, 1, "", "global", "enum", false),
          param("calibrationReferenceDbu", "Interface Reference", 12, -20, 30, "dBu", "calibration", "continuous", false),
          param("pedalCalibrationMode", "Pedal Calibration", 1, 0, 2, "", "calibration", "enum"),
          param("pedalOverrideInputLevelDbu", "Pedal Override In", 12, -20, 30, "dBu", "calibration"),
          param("pedalOverrideOutputLevelDbu", "Pedal Override Out", 12, -20, 30, "dBu", "calibration"),
          param("ampCalibrationMode", "Amp Calibration", 1, 0, 2, "", "calibration", "enum"),
          param("ampOverrideInputLevelDbu", "Amp Override In", 12, -20, 30, "dBu", "calibration"),
          param("ampOverrideOutputLevelDbu", "Amp Override Out", 12, -20, 30, "dBu", "calibration"),
          param("gateThresholdDb", "Gate", -78, -100, 0, "dB", "gate"),
          param("gateReleaseMs", "Gate Rel", 80, 20, 500, "ms", "gate"),
          param("compressorEnabled", "Compressor", 0, 0, 1, "", "dynamics", "toggle"),
          param("compressorAttackMs", "Attack", 21.9, 0.1, 50, "ms", "dynamics"),
          param("compressorReleaseMs", "Release", 149.1, 50, 1000, "ms", "dynamics"),
          param("compressorToneDb", "Tone", 0, -6, 6, "dB", "dynamics"),
          param("compressorIntensity", "Intensity", 0, 0, 1, "", "dynamics", "toggle"),
          param("compressorSidechainHPF", "HPF", 1, 0, 2, "", "dynamics", "enum"),
          param("compressorMix", "Mix", 0.65, 0, 1, "", "dynamics"),
          param("compressorVolumeDb", "Level", 0, -18, 18, "dB", "dynamics"),
          param("compressorComp", "Comp", 0.35, 0, 1, "", "dynamics"),
          param("octaverEnabled", "Stereo Poly Octaver", 0, 0, 1, "", "pitch", "toggle"),
          param("octaverDownMix", "Oct -1", 0.32, 0, 1, "", "pitch"),
          param("octaverUpMix", "Oct +1", 0.18, 0, 1, "", "pitch"),
          param("octaverDirectMix", "Direct", 1, 0, 1.25, "", "pitch"),
          param("fuzzEnabled", "Fuzz", 0, 0, 1, "", "pitch", "toggle"),
          param("fuzzDrive", "Fuzz Drive", 0.5, 0, 1, "", "pitch"),
          param("fuzzTone", "Fuzz Tone", 0.5, 0, 1, "", "pitch"),
          param("fuzzLevelDb", "Fuzz Level", 0, -18, 12, "dB", "pitch"),
          param("fuzzVoice", "Fuzz Voice", 0, 0, 2, "", "pitch", "enum"),
          param("fuzzCleanMix", "Fuzz Clean Blend", 0, 0, 1, "", "pitch"),
          param("preEqEnabled", "PRE EQ", 0, 0, 1, "", "preEq", "toggle"),
          param("preEq120Db", "120 Hz", 0, -12, 12, "dB", "preEq"),
          param("preEq250Db", "250 Hz", 0, -12, 12, "dB", "preEq"),
          param("preEq500Db", "500 Hz", 0, -12, 12, "dB", "preEq"),
          param("preEq1kDb", "1 kHz", 0, -12, 12, "dB", "preEq"),
          param("preEq2k5Db", "2.5 kHz", 0, -12, 12, "dB", "preEq"),
          param("preEq5kDb", "5 kHz", 0, -12, 12, "dB", "preEq"),
          param("preEq8kDb", "8 kHz", 0, -12, 12, "dB", "preEq"),
          param("preEq12kDb", "12 kHz", 0, -12, 12, "dB", "preEq"),
          param("preEqHPFHz", "PRE HPF", 0, 0, 180, "Hz", "preEq"),
          param("preEqLPFHz", "PRE LPF", 24000, 3000, 24000, "Hz", "preEq"),
          param("precisionDriveEnabled", "Precision Drive", 0, 0, 1, "", "drive", "toggle"),
          param("precisionDriveVolumeDb", "PD Volume", 9, -12, 12, "dB", "drive"),
          param("precisionDriveBright", "PD Bright", 0.55, 0, 1, "", "drive"),
          param("precisionDriveAttack", "PD Attack", 0.5, 0, 1, "", "drive"),
          param("precisionDriveGate", "PD Gate", 0, 0, 1, "", "drive"),
          param("precisionDriveDrive", "PD Drive", 0.35, 0, 1, "", "drive"),
          param("chaosEnabled", "Distortion", 0, 0, 1, "", "distortion", "toggle"),
          param("chaosMode", "Dist Mode", 0, 0, 2, "", "distortion", "enum"),
          param("chaosDrive", "Dist Drive", 0.62, 0, 1, "", "distortion"),
          param("chaosWeight", "Weight (Tight to Thick)", 0.5, 0, 1, "", "distortion"),
          param("chaosTone", "Dist Tone", 0.55, 0, 1, "", "distortion"),
          param("chaosGate", "Dist Gate", 0.22, 0, 1, "", "distortion"),
          param("chaosMix", "Dist Mix", 1, 0, 1, "", "distortion"),
          param("chaosLevelDb", "Dist Level", 0, -12, 12, "dB", "distortion"),
          param("pedalMix", "Pedal Mix", 1, 0, 1, "", "model"),
          param("ampEnabled", "Amp Power", 1, 0, 1, "", "model", "toggle"),
          param("ampGainDb", "Gain", 0, -24, 24, "dB", "model"),
          param("ampBoost", "Tight Boost", 0, 0, 1, "", "model", "toggle"),
          param("ampVoice", "Bright Voice", 0, 0, 1, "", "model", "toggle"),
          param("ampMix", "Capture Mix", 1, 0, 1, "", "model"),
          param("ampOutputDb", "Post Level", 0, -24, 12, "dB", "model"),
          param("bassDb", "Bass", 0.6, -12, 12, "dB", "tone"),
          param("midDb", "Mid", -0.2, -12, 12, "dB", "tone"),
          param("trebleDb", "Treble", 1.8, -12, 12, "dB", "tone"),
          param("presenceDb", "Presence", 1.2, -12, 12, "dB", "tone"),
          param("eqHPFHz", "HPF", 0, 0, 500, "Hz", "graphicEq"),
          param("eq65Db", "65 Hz", 0, -12, 12, "dB", "graphicEq"),
          param("eq125Db", "125 Hz", 0, -12, 12, "dB", "graphicEq"),
          param("eq250Db", "250 Hz", 0, -12, 12, "dB", "graphicEq"),
          param("eq500Db", "500 Hz", 0, -12, 12, "dB", "graphicEq"),
          param("eq1kDb", "1 kHz", 0, -12, 12, "dB", "graphicEq"),
          param("eq2kDb", "2 kHz", 0, -12, 12, "dB", "graphicEq"),
          param("eq4kDb", "4 kHz", 0, -12, 12, "dB", "graphicEq"),
          param("eq8kDb", "8 kHz", 0, -12, 12, "dB", "graphicEq"),
          param("eq16kDb", "16 kHz", 0, -12, 12, "dB", "graphicEq"),
          param("eqLPFHz", "LPF", 24000, 3000, 24000, "Hz", "graphicEq"),
          param("eqLevelDb", "Level", 0, -12, 12, "dB", "graphicEq"),
          param("eqEnabled", "EQ Power", 0, 0, 1, "", "graphicEq", "toggle"),
          param("cabEnabled", "Cab/IR", 1, 0, 1, "", "cab", "toggle"),
          param("cabLevelDb", "Cab Level", 0, -24, 12, "dB", "cab"),
          param("cabEngineVersion", "Cab Engine Version", 3, 1, 3, "", "cabInternal", "continuous", false),
          param("cabHPFEnabled", "Retired Cab HPF Power", 0, 0, 1, "", "cabInternal", "toggle", false),
          param("cabLPFEnabled", "Retired Cab LPF Power", 0, 0, 1, "", "cabInternal", "toggle", false),
          param("cabHPFHz", "Retired Cab HPF", 30, 20, 500, "Hz", "cabInternal", "continuous", false),
          param("cabLPFHz", "Retired Cab LPF", 16000, 1000, 20000, "Hz", "cabInternal", "continuous", false),
          param("cabIRStereo", "Stereo IR", 0, 0, 1, "", "cab", "toggle"),
          param("cabDirectMix", "Direct Mix", 0, 0, 1, "", "cab"),
          param("cabPhaseInvert", "Phase", 0, 0, 1, "", "cab", "toggle"),
          param("cabRoomEnabled", "Room", 0, 0, 1, "", "cabinetSpace", "toggle"),
          param("cabRoomAmount", "Room Amount", 0.22, 0, 1, "", "cabinetSpace"),
          param("cabRoomWidth", "Room Width", 0.65, 0, 1, "", "cabinetSpace"),
          param("cabDoublerEnabled", "Doubler", 0, 0, 1, "", "cabinetSpace", "toggle"),
          param("cabDoublerMix", "Doubler Mix", 0.12, 0, 1, "", "cabinetSpace"),
          param("cabDoublerDelayMs", "Doubler Delay", 4.5, 3, 20, "ms", "cabinetSpace"),
          param("cabDoublerSpread", "Doubler Spread", 0.65, 0, 1, "", "cabinetSpace"),
          param("cabPan", "Cab Pan", 0, -1, 1, "", "cab"),
          param("chorusMix", "Chorus Mix", 0.3, 0, 1, "", "modulation"),
          param("chorusRateHz", "Chorus Rate", 0.75, 0.01, 8, "Hz", "modulation"),
          param("chorusDepth", "Chorus Depth", 0.32, 0, 1, "", "modulation"),
          param("chorusCharacter", "Character", 1, 0, 1, "", "modulation", "enum"),
          param("modulatorMode", "Mod Mode", 0, 0, 1, "", "modulation", "enum"),
          param("modulatorFeedback", "Mod Feedback", 0.1, 0, 1, "", "modulation"),
          param("modulatorAutoRandom", "Auto Random", 0, 0, 1, "", "modulation"),
          param("modulatorAutoSpeed", "Auto Speed", 0.35, 0, 1, "", "modulation"),
          param("modulatorEnabled", "Mod Engage", 0, 0, 1, "", "modulation", "toggle"),
          param("modulatorPedalMode", "Pedal Mode", 1, 0, 1, "", "modulation", "enum"),
          param("modulatorPedalPosition", "Pedal Sweep", 0.5, 0, 1, "", "modulation"),
          param("delayMix", "Delay Mix", 0.22, 0, 1, "", "time"),
          param("delayTimeMs", "Delay Time", 360, 1, 2000, "ms", "time"),
          param("delayFeedback", "Delay Fdbk", 0.22, 0, 0.85, "", "time"),
          param("delayMod", "Delay Mod", 0.18, 0, 1, "", "time"),
          param("delayDucker", "Ducker", 0.12, 0, 1, "", "time"),
          param("delayMode", "Delay Mode", 1, 0, 4, "", "time", "enum"),
          param("delayPingPong", "Ping Pong", 1, 0, 1, "", "time", "toggle"),
          param("delayTempoSync", "Delay Sync", 0, 0, 1, "", "time", "toggle"),
          param("delayEnabled", "Delay Engage", 0, 0, 1, "", "time", "toggle"),
          param("reverbEnabled", "Reverb Engage", 0, 0, 1, "", "space", "toggle"),
          param("reverbVoice", "Reverb Voice", 0, 0, 3, "", "space", "enum"),
          param("reverbMix", "Reverb Mix", 0.28, 0, 1, "", "space"),
          param("reverbDecaySec", "Decay", 2.2, 0.2, 12, "s", "space"),
          param("reverbPreDelayMs", "Pre Delay", 18, 0, 500, "ms", "space"),
          param("reverbLowCutHz", "Low Cut", 120, 20, 500, "Hz", "space"),
          param("reverbTone", "Verb Tone", 0.62, 0, 1, "", "space"),
          param("reverbShimmer", "Shimmer", 0, 0, 1, "", "space"),
          param("reverbPad", "Pad", 0, 0, 1, "", "space", "toggle"),
          param("outputTrimDb", "Output", -0.5, -24, 24, "dB", "output"),
        ],
        modelState: {
          pedalModelPath: "",
          ampModelPath: "OpenStudio/NAM/library/Clean Twin-style A2.nam",
          cabIRPath: "OpenStudio/NAM/library/Studio 2x12 Open IR.wav",
          hasPedalModel: false,
          hasAmpModel: true,
          hasSlimmableNAMModel: true,
          pedalModelSize: NAM_FULL_MODEL_SIZE,
          ampModelSize: NAM_FULL_MODEL_SIZE,
          pedalModelSlimmable: false,
          ampModelSlimmable: true,
          pedalActiveModelSize: NAM_FULL_MODEL_SIZE,
          ampActiveModelSize: NAM_FULL_MODEL_SIZE,
          pedalModelSizeBreakpoints: [],
          ampModelSizeBreakpoints: [0.5],
          hasCabIR: true,
          cabIRState: "configured",
          cabIRActivationMode: "prepared",
          cabRequestedEnabled: true,
          pedalMetadataCaptureType: "unknown",
          pedalDeclaredCaptureType: "unknown",
          ampMetadataCaptureType: "amp",
          ampDeclaredCaptureType: "unknown",
          ampCaptureType: "amp",
          ampIncludesCab: false,
          namEffectsDspVersion: 20,
          inputRoutingAutomatic: true,
          automaticInputRoutingMode: 0,
          inputRoutingMode: 0,
          activeInputRoutingMode: 0,
          effectiveInputRoutingMode: 0,
          inputRoutingTransitionPhase: 0,
          routedInputChannelCount: 1,
          inputRoutingStereoHostCapable: false,
          inputRoutingStereoModelCapable: true,
          inputRoutingRequestHonored: true,
          inputRoutingReadbackReason: "source_is_mono",
          pedalStereoCapable: true,
          ampStereoCapable: true,
          pedalDualMonoWarning: "",
          ampDualMonoWarning: "",
          pedalCalibration: { mode: 1, referenceDbu: 12, appliedInputGainDb: 0, appliedOutputGainDb: 0, status: "unavailable" },
          ampCalibration: { mode: 1, referenceDbu: 12, metadataInputLevelDbu: 18.3, metadataOutputLevelDbu: 12.3, effectiveInputLevelDbu: 18.3, effectiveOutputLevelDbu: 12.3, appliedInputGainDb: -6.3, appliedOutputGainDb: 0.3, status: "complete" },
        },
        visualization: {
          gainReductionDb: 0,
          inputLevelDb: -4.2,
          outputLevelDb: -3.1,
          inputLeftLevelDb: -4.2,
          inputRightLevelDb: -10.8,
          outputLeftLevelDb: -3.1,
          outputRightLevelDb: -8.4,
        },
        uiState: {
          namRackSlots: {
            schemaVersion: 1,
            order: ["gate", "pedal", "amp", "cab", "eq", "mod", "delay", "reverb"],
            favorites: ["amp", "cab"],
            moduleCopies: {
              amp: {
                moduleId: "amp",
                label: "Amp Capture copy",
                values: {
                  inputTrimDb: 0,
                  bassDb: 0.6,
                  midDb: -0.2,
                  trebleDb: 1.8,
                  presenceDb: 1.2,
                  outputTrimDb: -0.5,
                },
                modelState: {
                  ampModelPath: "OpenStudio/NAM/library/Clean Twin-style A2.nam",
                  ampModelSize: 0,
                },
                capturedAt: 1780718400000,
              },
            },
          },
        },
      };
      const scenario = this.getDevNAMMockScenario();
      if (scenario === "empty-rack") {
        schema.modelState = {
          ...(schema.modelState ?? {}),
          pedalModelPath: "",
          ampModelPath: "",
          cabIRPath: "",
          hasPedalModel: false,
          hasAmpModel: false,
          hasSlimmableNAMModel: false,
          pedalModelSlimmable: false,
          ampModelSlimmable: false,
          pedalModelSizeBreakpoints: [],
          ampModelSizeBreakpoints: [],
          hasCabIR: false,
          cabIRState: "empty",
          cabIRActivationMode: "none",
          cabRequestedEnabled: false,
          pedalMetadataCaptureType: "unknown",
          pedalDeclaredCaptureType: "unknown",
          ampMetadataCaptureType: "unknown",
          ampDeclaredCaptureType: "unknown",
          ampCaptureType: "unknown",
          ampIncludesCab: false,
        };
        schema.parameters = schema.parameters.map((entry) => (
          entry.id === "cabEnabled" || entry.id === "pedalMix"
            ? { ...entry, value: 0 }
            : entry
        ));
      } else if (scenario === "amp-only") {
        schema.modelState = {
          ...(schema.modelState ?? {}),
          cabIRPath: "",
          hasCabIR: false,
          cabIRState: "empty",
          cabIRActivationMode: "none",
          cabRequestedEnabled: false,
          ampMetadataCaptureType: "amp",
          ampDeclaredCaptureType: "unknown",
          ampCaptureType: "amp",
          ampIncludesCab: false,
        };
        schema.parameters = schema.parameters.map((entry) => (
          entry.id === "cabEnabled" ? { ...entry, value: 0 } : entry
        ));
      } else if (scenario === "full-rig") {
        schema.modelState = {
          ...(schema.modelState ?? {}),
          ampModelPath: "OpenStudio/NAM/library/Studio Full Rig A2.nam",
          hasAmpModel: true,
          ampMetadataCaptureType: "full_rig",
          ampDeclaredCaptureType: "full_rig",
          ampCaptureType: "full-rig",
          ampIncludesCab: true,
          cabRequestedEnabled: true,
        };
        schema.parameters = schema.parameters.map((entry) => (
          entry.id === "cabEnabled" ? { ...entry, value: 0 } : entry
        ));
      } else if (scenario === "missing-amp" || scenario === "missing-amp-failure") {
        schema.modelState = {
          ...(schema.modelState ?? {}),
          ampModelPath: "D:/Archived Sessions/Night Drive/Missing Modern Lead A2.nam",
          hasAmpModel: false,
          hasSlimmableNAMModel: false,
          ampModelSlimmable: false,
          ampModelSizeBreakpoints: [],
          ampMetadataCaptureType: "unknown",
          ampDeclaredCaptureType: "unknown",
          ampCaptureType: "unknown",
          ampIncludesCab: false,
          lastLoadError: "NAM model file was not found: D:/Archived Sessions/Night Drive/Missing Modern Lead A2.nam",
        };
      }
      const schemaWithValues = this.applyDevBuiltInParamValues(address, schema);
      const activeProfile = schemaWithValues.parameters.find(
        ({ id }) => id === "instrumentProfile",
      )?.value;
      const preEqLabels = namPreEqBandLabelsForProfile(activeProfile);
      schemaWithValues.parameters = schemaWithValues.parameters.map((entry) => (
        entry.id in preEqLabels
          ? {
              ...entry,
              label: preEqLabels[entry.id as keyof typeof preEqLabels],
            }
          : entry
      ));
      return projectNAMRackSchemaForUI(schemaWithValues);
    }
    return {
      schemaVersion: 1,
      name: address.chain === "instrument" ? "OpenStudio Basic Synth" : "OpenStudio Built-in",
      category: address.chain === "instrument" ? "Instrument" : "Built-in",
      chain: address.chain,
      fxIndex,
      parameters: [],
    };
  }

  async getBuiltInPluginMeters(address: BuiltInPluginAddress, analyzerSize = 0, analyzerSource = 0): Promise<BuiltInPluginSchema["visualization"] | null> {
    address = await this.resolveBuiltInAddress(address);
    if (this.isNative && window.__JUCE__?.backend.getBuiltInPluginMeters) {
      const result = await window.__JUCE__.backend.getBuiltInPluginMeters(address.trackId || "", address.chain, address.fxIndex ?? -1, address.instanceId, analyzerSize, analyzerSource);
      return result && typeof result === "object" ? result : null;
    }
    return null;
  }

  async getNAMRackDiagnostics(
    address: BuiltInPluginAddress,
  ): Promise<Record<string, unknown> | null> {
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    if (this.isNative && window.__JUCE__?.backend.getNAMRackDiagnostics) {
      const diagnostics = await window.__JUCE__.backend.getNAMRackDiagnostics(
        trackId,
        address.chain,
        fxIndex,
      );
      return diagnostics && typeof diagnostics === "object" ? diagnostics : null;
    }

    const schema = await this.getBuiltInPluginSchema(address);
    const visualization = schema.visualization as
      | (NonNullable<BuiltInPluginSchema["visualization"]> & {
          diagnostics?: Record<string, unknown>;
        })
      | undefined;
    const diagnostics = visualization?.diagnostics;
    const hasBaseDiagnostics = Boolean(diagnostics && typeof diagnostics === "object");
    const baseDiagnostics = hasBaseDiagnostics
      ? diagnostics as Record<string, unknown>
      : {};
    if (this.shouldUseDevNAMMock()) {
      const state = await this.getBuiltInPluginState(address);
      const values = this.isPlainDevStateObject(state?.values) ? state.values : {};
      const hpfLastActiveHz = Number(values.eqHPFLastActiveHz);
      const lpfLastActiveHz = Number(values.eqLPFLastActiveHz);
      const preHpfLastActiveHz = Number(values.preEqHPFLastActiveHz);
      const preLpfLastActiveHz = Number(values.preEqLPFLastActiveHz);
      return {
        ...baseDiagnostics,
        ...(Number.isFinite(hpfLastActiveHz)
          ? { eqHPFLastActiveHz: hpfLastActiveHz }
          : {}),
        ...(Number.isFinite(lpfLastActiveHz)
          ? { eqLPFLastActiveHz: lpfLastActiveHz }
          : {}),
        ...(Number.isFinite(preHpfLastActiveHz)
          ? { preEqHPFLastActiveHz: preHpfLastActiveHz }
          : {}),
        ...(Number.isFinite(preLpfLastActiveHz)
          ? { preEqLPFLastActiveHz: preLpfLastActiveHz }
          : {}),
      };
    }
    return hasBaseDiagnostics ? baseDiagnostics : null;
  }

  async getBuiltInPluginState(address: BuiltInPluginAddress): Promise<any> {
    address = await this.resolveBuiltInAddress(address);
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    if (this.isNative && window.__JUCE__?.backend.getBuiltInPluginState) {
      return await window.__JUCE__.backend.getBuiltInPluginState(trackId, address.chain, fxIndex, address.instanceId);
    }
    if (this.shouldUseDevNAMMock()) {
      const addressKey = this.devBuiltInAddressKey(address);
      if (this.devNAMReadbackFailurePending.delete(addressKey)) {
        this.devNAMReadbackFailureConsumed.add(addressKey);
        throw new Error("Mock NAM post-publication readback failure");
      }
      const schema = await this.getBuiltInPluginSchema(address);
      const baseState = {
        schemaVersion: schema.schemaVersion,
        values: {
          // Private native recall memory: intentionally absent from the public
          // schema while still present in complete NAM Rack state readback.
          eqHPFLastActiveHz: 80,
          eqLPFLastActiveHz: 12000,
          preEqHPFLastActiveHz: 80,
          preEqLPFLastActiveHz: 12000,
          ...Object.fromEntries(schema.parameters.map((param) => [param.id, param.value])),
        },
        modelState: schema.modelState ?? {},
        dspState: {
          namEffectsDspVersion: normalizeNAMEffectsDspVersion(
            schema.modelState?.namEffectsDspVersion,
          ) ?? 17,
          reverbEngineVersion: 5,
        },
        uiState: schema.uiState ?? {},
        visualization: schema.visualization ?? {},
      };
      const storedState = this.sanitizeDevNAMRackState(
        this.devBuiltInPluginStates.get(this.devBuiltInAddressKey(address)) ?? {},
      );
      return this.sanitizeDevNAMRackState(
        this.mergeDevBuiltInState(baseState, storedState),
      );
    }
    const storedState = this.devBuiltInPluginStates.get(this.devBuiltInAddressKey(address));
    if (storedState) {
      return this.mergeDevBuiltInState({ schemaVersion: 1, values: {} }, storedState);
    }
    return { schemaVersion: 1, values: {} };
  }

  async builtInPluginGesture(address: BuiltInPluginAddress, paramId: string, starting: boolean): Promise<boolean> {
    address = await this.resolveBuiltInAddress(address);
    if (this.isNative && window.__JUCE__?.backend.builtInPluginGesture)
      return await window.__JUCE__.backend.builtInPluginGesture(address.trackId || "", address.chain, address.fxIndex ?? -1, paramId, starting, address.instanceId);
    return true;
  }

  async setBuiltInPluginParam(address: BuiltInPluginAddress, paramId: string, value: number): Promise<boolean> {
    address = await this.resolveBuiltInAddress(address);
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    if (this.isNative && window.__JUCE__?.backend.setBuiltInPluginParam) {
      return await window.__JUCE__.backend.setBuiltInPluginParam(trackId, address.chain, fxIndex, paramId, value, address.instanceId);
    }
    if (this.shouldUseDevNAMMock() && paramId === "inputMode") {
      console.warn("[NativeBridge] Mock rejected retired NAM Rack inputMode write");
      return false;
    }
    console.log("[NativeBridge] Mock setBuiltInPluginParam:", address, paramId, value);
    const key = this.devBuiltInAddressKey(address);
    const hiddenCutoffPatch: Record<string, number> = {};
    if (paramId === "eqHPFHz" && Number.isFinite(value) && value >= 20 && value <= 500) {
      hiddenCutoffPatch.eqHPFLastActiveHz = value;
    } else if (paramId === "eqLPFHz" && Number.isFinite(value) && value >= 3000 && value <= 20000) {
      hiddenCutoffPatch.eqLPFLastActiveHz = value;
    } else if (paramId === "preEqHPFHz" && Number.isFinite(value) && value >= 35 && value <= 180) {
      hiddenCutoffPatch.preEqHPFLastActiveHz = value;
    } else if (paramId === "preEqLPFHz" && Number.isFinite(value) && value >= 3000 && value <= 20000) {
      hiddenCutoffPatch.preEqLPFLastActiveHz = value;
    }
    const valuePatch = { [paramId]: value, ...hiddenCutoffPatch };
    const values = {
      ...(this.devBuiltInParamValues.get(key) ?? {}),
      ...valuePatch,
    };
    this.devBuiltInParamValues.set(key, values);
    this.persistDevBuiltInState(address, { values: valuePatch });
    return true;
  }

  /**
   * Internal capture-browser preview switch. It intentionally bypasses the
   * public NAM parameter schema and must never be serialized into a preset,
   * Compare snapshot, portable tone, or project automation lane.
   */
  async setNAMRackInternalAuditionSource(
    address: BuiltInPluginAddress,
    enabled: boolean,
  ): Promise<boolean> {
    return await this.setBuiltInPluginParam(address, "auditionSource", enabled ? 1 : 0);
  }

  async irPreparation(action: "begin" | "status" | "cancel" | "release", id: string): Promise<IRPreparationStatus | null> {
    if (this.isNative && window.__JUCE__?.backend.irPreparation) {
      return await window.__JUCE__.backend.irPreparation(action, id);
    }
    return null;
  }

  async setBuiltInPluginState(address: BuiltInPluginAddress, state: any): Promise<boolean> {
    address = await this.resolveBuiltInAddress(address);
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    const stateJSON = typeof state === "string" ? state : JSON.stringify(state);
    if (this.isNative && window.__JUCE__?.backend.setBuiltInPluginState) {
      return await window.__JUCE__.backend.setBuiltInPluginState(trackId, address.chain, fxIndex, stateJSON, address.instanceId);
    }
    console.log("[NativeBridge] Mock setBuiltInPluginState:", address, state);
    let parsedState: unknown = state;
    if (typeof state === "string") {
      try {
        parsedState = JSON.parse(state);
      } catch (error) {
        console.warn("[NativeBridge] Mock setBuiltInPluginState received invalid JSON:", error);
        return false;
      }
    }
    if (!this.isPlainDevStateObject(parsedState)) return false;
    if (
      this.shouldUseDevNAMMock()
      && this.getDevNAMMockScenario() === "missing-amp-failure"
      && this.isPlainDevStateObject(parsedState.modelState)
      && Object.prototype.hasOwnProperty.call(parsedState.modelState, "ampModelPath")
    ) {
      return false;
    }
    if (this.shouldUseDevNAMMock()) {
      const delayMs = this.isPlainDevStateObject(parsedState.modelState)
        ? this.getDevNAMMockLoadDelayMs()
        : this.getDevNAMMockStateDelayMs();
      if (delayMs > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
    }
    this.persistDevBuiltInState(address, parsedState);
    if (
      this.shouldUseDevNAMMock()
      && this.shouldFailDevNAMReadbackOnce()
      && this.isPlainDevStateObject(parsedState.modelState)
    ) {
      const addressKey = this.devBuiltInAddressKey(address);
      if (!this.devNAMReadbackFailureConsumed.has(addressKey)) {
        this.devNAMReadbackFailurePending.add(addressKey);
      }
    }
    return true;
  }

  async getNAMLibraryInfo(): Promise<NAMLibraryInfo> {
    if (this.isNative && window.__JUCE__?.backend.getNAMLibraryInfo) {
      return await window.__JUCE__.backend.getNAMLibraryInfo();
    }
    if (this.shouldUseDevNAMMock()) {
      return {
        rootPath: "OpenStudio/NAM",
        libraryPath: "OpenStudio/NAM/library",
        catalogJsonPath: "OpenStudio/NAM/catalog.json",
        manifestPath: "OpenStudio/NAM/library/manifest.json",
      };
    }
    return {
      rootPath: "",
      libraryPath: "",
      catalogJsonPath: "",
      manifestPath: "",
    };
  }

  async inspectNAMAsset(filePath: string): Promise<NAMAssetInspectionResult> {
    if (this.isNative && window.__JUCE__?.backend.inspectNAMAsset) {
      return await window.__JUCE__.backend.inspectNAMAsset(filePath);
    }
    console.log("[NativeBridge] Mock inspectNAMAsset:", filePath);
    return {
      success: false,
      exists: false,
      path: filePath,
      error: "Asset fingerprinting is available in the native app only.",
    };
  }

  async findNAMAssetInDirectory(
    directoryPath: string,
    expectedFileName: string,
    checksum = "",
    fileSizeBytes = 0,
    slot: NAMProjectAssetSlot = "amp",
  ): Promise<NAMAssetSearchResult> {
    if (this.isNative && window.__JUCE__?.backend.findNAMAssetInDirectory) {
      return await window.__JUCE__.backend.findNAMAssetInDirectory(
        directoryPath,
        expectedFileName,
        checksum,
        fileSizeBytes,
        slot,
      );
    }
    console.log("[NativeBridge] Mock findNAMAssetInDirectory:", directoryPath, expectedFileName, checksum, fileSizeBytes, slot);
    return { success: false, error: "Verified asset search is available in the native app only." };
  }

  async getNAMCatalog(): Promise<NAMCatalogPayload> {
    if (this.isNative && window.__JUCE__?.backend.getNAMCatalog) {
      return await window.__JUCE__.backend.getNAMCatalog();
    }
    if (this.shouldUseDevNAMMock()) {
      const tones = this.getDevNAMCatalogTones();
      return {
        success: true,
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        tones,
      };
    }
    return { schemaVersion: 1, tones: [] };
  }

  async refreshNAMCatalog(options: NAMCatalogRefreshOptions = {}): Promise<NAMCatalogRefreshResult> {
    if (this.isNative && window.__JUCE__?.backend.refreshNAMCatalog) {
      return await window.__JUCE__.backend.refreshNAMCatalog(options);
    }
    console.log("[NativeBridge] Mock refreshNAMCatalog:", options);
    return {
      success: false,
      error: "NAM catalog refresh is only available in the native app.",
      catalog: { schemaVersion: 1, tones: [] },
    };
  }

  async cancelTONE3000Search(owner: string, requestId: string): Promise<void> {
    if (this.isNative) await window.__JUCE__?.backend.cancelTONE3000Search?.(owner, requestId);
  }

  async searchTONE3000NAM(options: TONE3000NAMSearchOptions | string): Promise<NAMCatalogPayload> {
    if (this.isNative && window.__JUCE__?.backend.searchTONE3000NAM) {
      return await window.__JUCE__.backend.searchTONE3000NAM(options as any);
    }
    if (this.shouldUseDevNAMMock()) {
      if (this.getDevNAMMockScenario() === "rate-limit") {
        return {
          success: false,
          error: "TONE3000 rate limit reached. Wait before searching again.",
          statusCode: 429,
          tones: [],
        };
      }
      const searchOptions: TONE3000NAMSearchOptions = typeof options === "string" ? { query: options } : options;
      const query = String(searchOptions.query ?? "");
      const needle = query.trim().toLowerCase();
      const gearFilter = String(searchOptions.gears ?? "").toLowerCase();
      const formatFilter = String(searchOptions.format ?? searchOptions.platform ?? "").toLowerCase();
      const architectureFilter = String(searchOptions.architecture ?? "all").toLowerCase();
      const includeModels = searchOptions.includeModels !== false;
      const sort = String(searchOptions.sort ?? "trending");
      const pageSize = Math.max(1, Math.min(100, Number(searchOptions.page_size ?? searchOptions.pageSize ?? 25) || 25));
      const page = Math.max(1, Number(searchOptions.page ?? 1) || 1);
      const matchesGear = (tone: NAMCatalogTone) => {
        if (!gearFilter) return true;
        const gear = String(tone.gear ?? "").toLowerCase();
        if (gearFilter === "amp_full-rig" || gearFilter === "amp_amp-cab") {
          return gear === "amp" || gear === "full-rig" || gear === "amp-cab";
        }
        return gearFilter.split("_").some((entry) => {
          const requested = entry.trim();
          if (!requested) return false;
          if (requested === "amp-cab") return gear === "amp-cab" || gear === "full-rig";
          return gear.includes(requested);
        });
      };
      const matchesFormat = (tone: NAMCatalogTone) => {
        if (!formatFilter) return true;
        return String(tone.format ?? tone.platform ?? "").toLowerCase() === formatFilter;
      };
      const matchesArchitecture = (tone: NAMCatalogTone) => {
        if (!architectureFilter || architectureFilter === "all") return true;
        const modelArchs = (tone.models ?? []).map((model) => String(model.architecture_version ?? model.architecture ?? tone.architecture ?? "").toLowerCase());
        const wanted = architectureFilter === "a1" ? ["a1", "1"] : architectureFilter === "a2" ? ["a2", "2"] : [architectureFilter];
        return modelArchs.some((arch) => wanted.includes(arch));
      };
      const tones = this.getDevNAMCatalogTones().filter((tone) => {
        if (!matchesGear(tone) || !matchesFormat(tone) || !matchesArchitecture(tone)) return false;
        if (!needle) return true;
        return [
          tone.title,
          tone.name,
          tone.description,
          tone.creator,
          tone.gear,
          ...(tone.models ?? []).map((model) => model.name ?? model.title ?? ""),
        ].join(" ").toLowerCase().includes(needle);
      });
      const sorted = [...tones].sort((left, right) => {
        if (sort === "newest") return Number(right.id || 0) - Number(left.id || 0);
        if (sort === "downloads-all-time") return Number(right.downloads_count || 0) - Number(left.downloads_count || 0);
        if (sort === "favorites-count") return Number(right.favorites_count || 0) - Number(left.favorites_count || 0);
        if (sort === "best-match" || sort === "name-az") {
          return String(left.title || left.name || "").localeCompare(String(right.title || right.name || ""));
        }
        const leftScore = Number(left.favorites_count || 0) * 4 + Number(left.downloads_count || 0);
        const rightScore = Number(right.favorites_count || 0) * 4 + Number(right.downloads_count || 0);
        return rightScore - leftScore;
      });
      const total = sorted.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const boundedPage = Math.min(page, totalPages);
      const pagedTones = sorted.slice((boundedPage - 1) * pageSize, boundedPage * pageSize).map((tone) => {
        const { models, ...summary } = tone;
        const requestedArchitecture =
          architectureFilter === "a2" ? "2"
            : architectureFilter === "a1" ? "1"
              : "";
        const rawArchitecture = String(
          tone.architecture
            ?? models?.[0]?.architecture_version
            ?? models?.[0]?.architecture
            ?? "",
        ).trim().toLowerCase();
        const searchArchitecture =
          requestedArchitecture
          || (rawArchitecture === "a2" ? "2"
            : rawArchitecture === "a1" ? "1"
              : rawArchitecture);
        return {
          ...(includeModels ? tone : summary),
          searchArchitecture,
          sortBucket: `${tone.sortBucket ?? ""} ${sort}`.trim(),
        };
      });
      return {
        success: true,
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        tones: pagedTones,
        page: boundedPage,
        page_size: pageSize,
        pageSize,
        total,
        total_pages: totalPages,
        totalPages,
        has_more: boundedPage < totalPages,
        hasMore: boundedPage < totalPages,
        next_page: boundedPage < totalPages ? boundedPage + 1 : null,
        nextPage: boundedPage < totalPages ? boundedPage + 1 : null,
        source: "dev-mock",
      };
    }
    console.log("[NativeBridge] Mock searchTONE3000NAM:", options);
    return { success: false, error: "Live TONE3000 search is only available in the native app.", tones: [] };
  }

  async runTONE3000AuthenticatedQA(): Promise<TONE3000AuthenticatedQAResult> {
    if (this.isNative && window.__JUCE__?.backend.runTONE3000AuthenticatedQA) {
      return await window.__JUCE__.backend.runTONE3000AuthenticatedQA();
    }
    return {
      success: false,
      status: "not_run",
      error: "Authenticated TONE3000 QA is available in the native app only.",
    };
  }

  async getTONE3000ToneDetail(toneId: number, architecture = "all"): Promise<TONE3000ToneDetailResult> {
    if (this.isNative && window.__JUCE__?.backend.getTONE3000ToneDetail) {
      return await window.__JUCE__.backend.getTONE3000ToneDetail(toneId, architecture);
    }
    if (this.shouldUseDevNAMMock()) {
      const wantedArchitecture = String(architecture || "all").toLowerCase();
      const tone = this.getDevNAMCatalogTones().find((entry) => Number(entry.id ?? entry.toneId ?? 0) === Number(toneId));
      if (!tone) {
        return { success: false, statusCode: 404, error: `Mock TONE3000 tone ${toneId} was not found.` };
      }

      const matchesArchitecture = (model: NAMCatalogModel) => {
        if (!wantedArchitecture || wantedArchitecture === "all") return true;
        const modelArchitecture = String(model.architecture_version ?? model.architecture ?? tone.architecture ?? "").toLowerCase();
        if (wantedArchitecture === "a1") return modelArchitecture === "a1" || modelArchitecture === "1";
        if (wantedArchitecture === "a2") return modelArchitecture === "a2" || modelArchitecture === "2";
        return modelArchitecture === wantedArchitecture;
      };
      const models = (tone.models ?? []).filter(matchesArchitecture);
      return {
        success: true,
        tone: {
          ...tone,
          source: "tone3000-live",
          models,
        },
        models,
      };
    }
    console.log("[NativeBridge] Mock getTONE3000ToneDetail:", toneId, architecture);
    return { success: false, error: "Live TONE3000 detail is only available in the native app." };
  }

  async getTONE3000User(): Promise<{ success: boolean; user?: TONE3000User; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.getTONE3000User) {
      return await window.__JUCE__.backend.getTONE3000User();
    }
    if (this.shouldUseDevNAMMock()) return { success: true, user: { id: 1, username: "openstudio_player", avatar_url: null } };
    return { success: false, error: "TONE3000 account information is unavailable." };
  }

  async getNAMLibrary(): Promise<NAMLibraryPayload> {
    if (this.isNative && window.__JUCE__?.backend.getNAMLibrary) {
      return await window.__JUCE__.backend.getNAMLibrary();
    }
    if (this.shouldUseDevNAMMock()) {
      return {
        schemaVersion: 1,
        installed: this.getDevNAMInstalledRecords().map((record, index) => ({
          ...record,
          favorite: index === 0,
        })),
      };
    }
    return { schemaVersion: 1, installed: [] };
  }

  async installNAMModel(model: NAMCatalogModel | string, options: NAMInstallOptions = {}): Promise<NAMInstallResult> {
    if (this.isNative && window.__JUCE__?.backend.installNAMModel) {
      return await window.__JUCE__.backend.installNAMModel(model as any, options);
    }
    if (this.shouldUseDevNAMMock()) {
      const downloadDelayMs = this.getDevNAMMockDownloadDelayMs();
      if (downloadDelayMs > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, downloadDelayMs));
      const record = this.makeDevNAMInstalledRecord(model);
      if (options.mode === "preview") {
        record.preview = true;
        const fileName = String(record.localPath ?? "").split(/[\\/]/).pop() || "nam-preview.nam";
        record.localPath = `OpenStudio/NAM/previews/tone-${Number(record.toneId ?? 0)}/${fileName}`;
      }
      return { success: true, record };
    }
    console.log("[NativeBridge] Mock installNAMModel:", model, options);
    return { success: false, error: "NAM install is only available in the native app." };
  }

  async commitNAMPreviewTone(
    record: NAMInstalledModel | string,
    metadata: NAMToneSaveMetadata = { toneName: "Saved NAM Tone" },
    rackState: Record<string, unknown> = {},
  ): Promise<NAMLibraryActionResult> {
    if (this.isNative && window.__JUCE__?.backend.commitNAMPreviewTone) {
      return await window.__JUCE__.backend.commitNAMPreviewTone(record as any, metadata as any, rackState as any);
    }
    if (this.shouldUseDevNAMMock()) {
      const parsedRecord = typeof record === "string" ? JSON.parse(record) as NAMInstalledModel : record;
      const prepareDelayMs = this.getDevNAMMockPrepareDelayMs();
      if (prepareDelayMs > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, prepareDelayMs));
      const normalizedPath = String(parsedRecord.localPath ?? "").replace(/\\/g, "/");
      const previewMarker = "/previews/";
      const previewIndex = normalizedPath.toLowerCase().indexOf(previewMarker);
      const fileName = normalizedPath.split("/").pop() || "nam-capture.nam";
      const durablePath = previewIndex >= 0
        ? `${normalizedPath.slice(0, previewIndex)}/library/tone-${Number(parsedRecord.toneId ?? 0)}/${fileName}`
        : normalizedPath;
      return {
        success: true,
        record: {
          ...parsedRecord,
          localPath: durablePath,
          preview: false,
          saveMetadata: metadata,
          rackState,
          favorite: Boolean(metadata.favorite || parsedRecord.favorite),
        },
      };
    }
    console.log("[NativeBridge] Mock commitNAMPreviewTone:", record, metadata, rackState);
    return { success: false, error: "NAM preview commit is only available in the native app." };
  }

  async discardNAMPreview(
    record: NAMInstalledModel | string,
    rackAddress?: BuiltInPluginAddress | string,
  ): Promise<NAMLibraryActionResult> {
    if (this.isNative && window.__JUCE__?.backend.discardNAMPreview) {
      if (rackAddress) {
        return await window.__JUCE__.backend.discardNAMPreview(record as any, rackAddress as any);
      }
      return await window.__JUCE__.backend.discardNAMPreview(record as any);
    }
    if (this.shouldUseDevNAMMock()) {
      return { success: true, deletedFile: true };
    }
    console.log("[NativeBridge] Mock discardNAMPreview:", record);
    return { success: false, error: "NAM preview cleanup is only available in the native app." };
  }

  async cleanupNAMPreviews(maxAgeHours = 24): Promise<NAMLibraryActionResult> {
    if (this.isNative && window.__JUCE__?.backend.cleanupNAMPreviews) {
      return await window.__JUCE__.backend.cleanupNAMPreviews(maxAgeHours);
    }
    if (this.shouldUseDevNAMMock()) {
      return { success: true, cleaned: 0 };
    }
    console.log("[NativeBridge] Mock cleanupNAMPreviews:", maxAgeHours);
    return { success: false, error: "NAM preview cleanup is only available in the native app." };
  }

  async setNAMModelFavorite(modelId: number, localPath: string, favorite: boolean): Promise<NAMLibraryActionResult> {
    if (this.isNative && window.__JUCE__?.backend.setNAMModelFavorite) {
      return await window.__JUCE__.backend.setNAMModelFavorite(modelId, localPath, favorite);
    }
    console.log("[NativeBridge] Mock setNAMModelFavorite:", modelId, localPath, favorite);
    return { success: false, error: "NAM library favorites are only available in the native app." };
  }

  async removeNAMModel(modelId: number, localPath: string, deleteLocalFile = false): Promise<NAMLibraryActionResult> {
    if (this.isNative && window.__JUCE__?.backend.removeNAMModel) {
      return await window.__JUCE__.backend.removeNAMModel(modelId, localPath, deleteLocalFile);
    }
    console.log("[NativeBridge] Mock removeNAMModel:", modelId, localPath, deleteLocalFile);
    return { success: false, error: "NAM library removal is only available in the native app." };
  }

  async loadNAMModelIntoRack(
    address: BuiltInPluginAddress,
    slot: "pedal" | "amp" | "cab",
    localPath: string,
    options: NAMModelLoadOptions = {},
  ): Promise<boolean> {
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    const requestedModelSize = slot === "cab"
      ? undefined
      : Number.isFinite(options.modelSize)
        ? Math.max(0, Math.min(1, Number(options.modelSize)))
        : NAM_FULL_MODEL_SIZE;
    if (this.isNative && window.__JUCE__?.backend.loadNAMModelIntoRack) {
      // Native direct-load policy owns the atomic path + Full-quality commit.
      // `modelSize` remains explicit here for the browser mock and call-site
      // contract without adding a second state mutation after native success.
      return await window.__JUCE__.backend.loadNAMModelIntoRack(
        trackId,
        address.chain,
        fxIndex,
        slot,
        localPath,
        options.declaredCaptureType ?? "unknown",
      );
    }
    console.log("[NativeBridge] Mock loadNAMModelIntoRack:", address, slot, localPath);
    if (this.shouldUseDevNAMMock()) {
      const delayMs = this.getDevNAMMockLoadDelayMs();
      if (delayMs > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
      const currentState = await this.getBuiltInPluginState(address);
      const requestedCabEnabled = typeof currentState?.modelState?.cabRequestedEnabled === "boolean"
        ? currentState.modelState.cabRequestedEnabled
        : Number(currentState?.values?.cabEnabled ?? 0) >= 0.5;
      const modelState = slot === "pedal"
        ? {
            pedalModelPath: localPath,
            hasPedalModel: Boolean(localPath),
            pedalMetadataCaptureType: "pedal",
            pedalDeclaredCaptureType: "unknown",
            pedalCaptureType: "pedal",
            pedalModelSize: requestedModelSize,
            cabRequestedEnabled: requestedCabEnabled,
          }
        : slot === "amp"
          ? {
              ampModelPath: localPath,
              hasAmpModel: Boolean(localPath),
              ampMetadataCaptureType: "amp",
              ampDeclaredCaptureType: options.declaredCaptureType ?? "unknown",
              ampCaptureType: options.declaredCaptureType ?? "amp",
              ampIncludesCab: ["amp_cab", "amp_pedal_cab", "full_rig"].includes(options.declaredCaptureType ?? ""),
              ampModelSize: requestedModelSize,
              cabRequestedEnabled: requestedCabEnabled,
            }
          : {
              cabIRPath: localPath,
              hasCabIR: Boolean(localPath),
              cabIRState: localPath ? "configured" : "empty",
              cabIRActivationMode: localPath ? "prepared" : "none",
              cabRequestedEnabled: Boolean(localPath),
            };
      this.persistDevBuiltInState(address, { modelState });
    }
    return true;
  }

  async startTONE3000AuthFlow(options: TONE3000AuthFlowOptions | string = {}): Promise<TONE3000AuthFlowResult> {
    if (this.isNative && window.__JUCE__?.backend.startTONE3000AuthFlow) {
      return await window.__JUCE__.backend.startTONE3000AuthFlow(options as any);
    }
    console.log("[NativeBridge] Mock startTONE3000AuthFlow:", options);
    return { success: false, status: "failed", error: "TONE3000 auth is only available in the native app.", fallbackRequired: true };
  }

  async cancelTONE3000AuthFlow(): Promise<TONE3000AuthFlowResult> {
    if (this.isNative && window.__JUCE__?.backend.cancelTONE3000AuthFlow) {
      return await window.__JUCE__.backend.cancelTONE3000AuthFlow();
    }
    console.log("[NativeBridge] Mock cancelTONE3000AuthFlow");
    return { success: true, status: "canceled" };
  }

  async createTONE3000AuthRequest(
    clientId: string,
    redirectUri: string,
    prompt = "",
    toneId = "",
    loginHint = "",
  ): Promise<TONE3000AuthRequestResult> {
    if (this.isNative && window.__JUCE__?.backend.createTONE3000AuthRequest) {
      return await window.__JUCE__.backend.createTONE3000AuthRequest(clientId, redirectUri, prompt, toneId, loginHint);
    }
    console.log("[NativeBridge] Mock createTONE3000AuthRequest:", clientId, redirectUri);
    return { success: false, error: "TONE3000 auth is only available in the native app." };
  }

  async exchangeTONE3000OAuthCode(
    code: string,
    state = "",
    clientId = "",
    redirectUri = "",
  ): Promise<TONE3000AuthResult> {
    if (this.isNative && window.__JUCE__?.backend.exchangeTONE3000OAuthCode) {
      return await window.__JUCE__.backend.exchangeTONE3000OAuthCode(code, state, clientId, redirectUri);
    }
    console.log("[NativeBridge] Mock exchangeTONE3000OAuthCode");
    return { success: false, error: "TONE3000 auth is only available in the native app." };
  }

  async refreshTONE3000Auth(clientId = ""): Promise<TONE3000AuthResult> {
    if (this.isNative && window.__JUCE__?.backend.refreshTONE3000Auth) {
      return await window.__JUCE__.backend.refreshTONE3000Auth(clientId);
    }
    if (this.shouldUseDevNAMMock()) {
      this.devTone3000Refreshed = true;
      this.devTone3000ExpiresAtMs = Date.now() + 3600 * 1000;
      return {
        success: true,
        authenticated: true,
        expired: false,
        expiresAtMs: this.devTone3000ExpiresAtMs,
        hasRefreshToken: true,
        clientId: clientId || "t3k_pub_openstudio_visual_qa",
      };
    }
    console.log("[NativeBridge] Mock refreshTONE3000Auth");
    return { success: false, error: "TONE3000 auth is only available in the native app." };
  }

  async getTONE3000AuthStatus(): Promise<TONE3000AuthStatus> {
    if (this.isNative && window.__JUCE__?.backend.getTONE3000AuthStatus) {
      return await window.__JUCE__.backend.getTONE3000AuthStatus();
    }
    if (this.shouldUseDevNAMMock()) {
      const scenario = this.getDevNAMMockScenario();
      if (scenario === "disconnected") {
        return {
          success: true,
          authenticated: false,
          configuredClientId: true,
          defaultRedirectUri: "http://127.0.0.1:18762/tone3000/callback",
        };
      }
      if (scenario === "expired" && !this.devTone3000Refreshed) {
        return {
          success: true,
          authenticated: true,
          expired: true,
          expiresAtMs: Date.now() - 1000,
          hasRefreshToken: true,
          clientId: "t3k_pub_openstudio_visual_qa",
          configuredClientId: true,
          defaultRedirectUri: "http://127.0.0.1:18762/tone3000/callback",
        };
      }
      return {
        success: true,
        authenticated: true,
        expired: false,
        expiresAtMs: this.devTone3000ExpiresAtMs,
        hasRefreshToken: true,
        clientId: "t3k_pub_openstudio_visual_qa",
        configuredClientId: true,
        defaultRedirectUri: "http://127.0.0.1:18762/tone3000/callback",
      };
    }
    return { success: true, authenticated: false };
  }

  async clearTONE3000Auth(): Promise<TONE3000AuthStatus> {
    if (this.isNative && window.__JUCE__?.backend.clearTONE3000Auth) {
      return await window.__JUCE__.backend.clearTONE3000Auth();
    }
    this.devTone3000Refreshed = false;
    return { success: true, authenticated: false };
  }

  // Phase 4.4: Sidechain Routing
  async setSidechainSource(destTrackId: string, pluginIndex: number, sourceTrackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setSidechainSource)
      return await window.__JUCE__.backend.setSidechainSource(destTrackId, pluginIndex, sourceTrackId);
    console.log("[NativeBridge] Mock setSidechainSource:", destTrackId, pluginIndex, sourceTrackId);
    return true;
  }

  async clearSidechainSource(destTrackId: string, pluginIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearSidechainSource)
      return await window.__JUCE__.backend.clearSidechainSource(destTrackId, pluginIndex);
    console.log("[NativeBridge] Mock clearSidechainSource:", destTrackId, pluginIndex);
    return true;
  }

  async getSidechainSource(destTrackId: string, pluginIndex: number): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getSidechainSource)
      return await window.__JUCE__.backend.getSidechainSource(destTrackId, pluginIndex);
    return "";
  }

  // Phase 3.7: Surround / Spatial Audio
  async getSurroundLayouts(): Promise<Array<{ name: string; channels: number }>> {
    if (this.isNative && window.__JUCE__?.backend.getSurroundLayouts)
      return await window.__JUCE__.backend.getSurroundLayouts();
    return [
      { name: "Stereo", channels: 2 },
      { name: "Quad", channels: 4 },
      { name: "5.1 Surround", channels: 6 },
      { name: "7.1 Surround", channels: 8 },
      { name: "7.1.4 Atmos", channels: 12 },
    ];
  }

  // Phase 15: Platform & Extensibility
  async openVideoFile(filePath: string): Promise<{ width: number; height: number; duration: number; fps: number; filePath: string; audioPath?: string; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.openVideoFile) {
      return await window.__JUCE__.backend.openVideoFile(filePath);
    }
    console.log("[NativeBridge] Mock openVideoFile:", filePath);
    return { width: 1920, height: 1080, duration: 120, fps: 30, filePath };
  }

  async getVideoFrame(time: number, width?: number, height?: number): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getVideoFrame) {
      return await window.__JUCE__.backend.getVideoFrame(time, width, height);
    }
    // Mock: return empty 1x1 transparent pixel
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  }

  closeVideoFile(): void {
    if (this.isNative && window.__JUCE__?.backend.closeVideoFile) {
      window.__JUCE__.backend.closeVideoFile();
    }
    console.log("[NativeBridge] Mock closeVideoFile");
  }

  async executeScript(code: string): Promise<{ result: string; error: string }> {
    // Production scripting executes through the native Lua engine.
    if (this.isNative && window.__JUCE__?.backend.runScriptCode) {
      const res = await window.__JUCE__.backend.runScriptCode(code);
      return { result: res.output || (res.success ? "OK" : ""), error: res.error || "" };
    }
    if (this.isNative) return { result: "", error: "The native Lua engine is unavailable. Restart OpenStudio and try again." };
    console.log("[NativeBridge] Mock executeScript:", code.substring(0, 100));
    return { result: "Script executed (mock)", error: "" };
  }

  async loadScriptFile(filePath: string): Promise<{ result: string; error: string }> {
    // Production files execute through the native Lua engine.
    if (this.isNative && window.__JUCE__?.backend.runScript) {
      const res = await window.__JUCE__.backend.runScript(filePath);
      return { result: res.output || (res.success ? "OK" : ""), error: res.error || "" };
    }
    if (this.isNative) return { result: "", error: "The native Lua engine is unavailable. Restart OpenStudio and try again." };
    console.log("[NativeBridge] Mock loadScriptFile:", filePath);
    return { result: "Script loaded (mock)", error: "" };
  }

  async setLTCOutput(enabled: boolean, channel: number, frameRate: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setLTCOutput) {
      return await window.__JUCE__.backend.setLTCOutput(enabled, channel, frameRate);
    }
    console.log("[NativeBridge] Mock setLTCOutput:", enabled, channel, frameRate);
    throw new Error("LTC output is unavailable in this build.");
  }

  // Phase 16: Pro Audio & Compatibility
  async startLiveCapture(format: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.startLiveCapture) {
      return await window.__JUCE__.backend.startLiveCapture(format);
    }
    console.log("[NativeBridge] Mock startLiveCapture:", format);
    throw new Error("Live output capture is unavailable. Use Render to export the mix.");
  }

  async stopLiveCapture(): Promise<{ filePath: string; duration: number }> {
    if (this.isNative && window.__JUCE__?.backend.stopLiveCapture) {
      return await window.__JUCE__.backend.stopLiveCapture();
    }
    console.log("[NativeBridge] Mock stopLiveCapture");
    throw new Error("Live output capture is unavailable.");
  }

  async exportDDP(sourceWavPath: string, outputDir: string, tracks: any[], catalogNumber?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.exportDDP) {
      return await window.__JUCE__.backend.exportDDP(sourceWavPath, outputDir, tracks, catalogNumber);
    }
    console.log("[NativeBridge] Mock exportDDP:", sourceWavPath, outputDir, tracks.length, "tracks");
    return true;
  }

  // ==================== Phase 4.1: Clip Launcher ====================
  async configureClipLauncher(id: string, document: LauncherDocument) {
    if (this.isNative && window.__JUCE__?.backend.configureClipLauncher) return window.__JUCE__.backend.configureClipLauncher(id, document);
    return { success: false, error: "Audio launching requires the current OpenStudio desktop app." };
  }
  async resetClipLauncher(): Promise<boolean> { return this.isNative && window.__JUCE__?.backend.resetClipLauncher ? window.__JUCE__.backend.resetClipLauncher() : true; }
  async setClipLauncherQuantize(mode: number): Promise<boolean> { return this.isNative && window.__JUCE__?.backend.setClipLauncherQuantize ? window.__JUCE__.backend.setClipLauncherQuantize(mode) : false; }
  async stopLauncherTrack(lane: number): Promise<boolean> { return this.isNative && window.__JUCE__?.backend.stopLauncherTrack ? window.__JUCE__.backend.stopLauncherTrack(lane) : false; }
  async startLauncherCapture(id: string): Promise<boolean> { return this.isNative && window.__JUCE__?.backend.startLauncherCapture ? window.__JUCE__.backend.startLauncherCapture(id) : false; }
  async finishLauncherCapture(): Promise<LauncherCapture> {
    if (this.isNative && window.__JUCE__?.backend.finishLauncherCapture) return window.__JUCE__.backend.finishLauncherCapture();
    return { id: "", ready: false, overflow: false, rows: [] };
  }
  async getLauncherCapture(retainFiles=false): Promise<LauncherCapture> {
    if (this.isNative && window.__JUCE__?.backend.getLauncherCapture) return window.__JUCE__.backend.getLauncherCapture(retainFiles);
    return { id: "", ready: false, overflow: false, rows: [] };
  }
  async discardLauncherCapture(id: string, keepFiles=false): Promise<boolean> { return this.isNative && window.__JUCE__?.backend.discardLauncherCapture ? window.__JUCE__.backend.discardLauncherCapture(id, keepFiles) : true; }

  async triggerSlot(trackIndex: number, slotIndex: number, revision?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.triggerSlot)
      return await window.__JUCE__.backend.triggerSlot(trackIndex, slotIndex, revision);
    console.log("[NativeBridge] Mock triggerSlot:", trackIndex, slotIndex);
    return true;
  }

  async stopSlot(trackIndex: number, slotIndex: number, revision?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.stopSlot)
      return await window.__JUCE__.backend.stopSlot(trackIndex, slotIndex, revision);
    console.log("[NativeBridge] Mock stopSlot:", trackIndex, slotIndex);
    return true;
  }

  async triggerScene(slotIndex: number, revision?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.triggerScene)
      return await window.__JUCE__.backend.triggerScene(slotIndex, revision);
    console.log("[NativeBridge] Mock triggerScene:", slotIndex);
    return true;
  }

  async stopAllSlots(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.stopAllSlots)
      return await window.__JUCE__.backend.stopAllSlots();
    console.log("[NativeBridge] Mock stopAllSlots");
    return true;
  }

  async setSlotClip(trackIndex: number, slotIndex: number, filePath: string, duration: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setSlotClip)
      return await window.__JUCE__.backend.setSlotClip(trackIndex, slotIndex, filePath, duration);
    console.log("[NativeBridge] Mock setSlotClip:", trackIndex, slotIndex, filePath, duration);
    return true;
  }

  async clearSlot(trackIndex: number, slotIndex: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearSlot)
      return await window.__JUCE__.backend.clearSlot(trackIndex, slotIndex);
    console.log("[NativeBridge] Mock clearSlot:", trackIndex, slotIndex);
    return true;
  }

  async getClipLauncherState(): Promise<ClipLauncherState> {
    if (this.isNative && window.__JUCE__?.backend.getClipLauncherState)
      return await window.__JUCE__.backend.getClipLauncherState();
    return emptyLauncherRuntime();
  }

  // ==================== Window Management ====================
  async minimizeWindow(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.minimizeWindow) {
      await window.__JUCE__.backend.minimizeWindow();
    }
  }

  async maximizeWindow(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.maximizeWindow) {
      return await window.__JUCE__.backend.maximizeWindow();
    }
    return false;
  }

  async closeWindow(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.closeWindow) {
      await window.__JUCE__.backend.closeWindow();
    }
  }

  async quitApplication(installPreparedUpdate = false): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.quitApplication) {
      await window.__JUCE__.backend.quitApplication(installPreparedUpdate);
      return;
    }

    await this.closeWindow();
  }

  async isWindowMaximized(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.isWindowMaximized) {
      return await window.__JUCE__.backend.isWindowMaximized();
    }
    return false;
  }

  async startWindowDrag(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.startWindowDrag) {
      await window.__JUCE__.backend.startWindowDrag();
    }
  }

  async openMixerWindow(bounds?: Partial<WindowBounds>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openMixerWindow) {
      return await window.__JUCE__.backend.openMixerWindow(bounds);
    }
    return false;
  }

  async closeMixerWindow(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closeMixerWindow) {
      return await window.__JUCE__.backend.closeMixerWindow();
    }
    return false;
  }

  async getMixerWindowState(): Promise<MixerWindowState> {
    if (this.isNative && window.__JUCE__?.backend.getMixerWindowState) {
      return await window.__JUCE__.backend.getMixerWindowState();
    }
    return { isOpen: false };
  }

  async publishMixerUISnapshot(snapshot: any): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.publishMixerUISnapshot) {
      return await window.__JUCE__.backend.publishMixerUISnapshot(snapshot);
    }
    return false;
  }

  async getMixerUISnapshot<T = any>(): Promise<T | null> {
    if (this.isNative && window.__JUCE__?.backend.getMixerUISnapshot) {
      return await window.__JUCE__.backend.getMixerUISnapshot();
    }
    return null;
  }

  async pitchEditorSession<T = unknown>(operation: string, payload: unknown = {}): Promise<T | false> {
    if (this.isNative && window.__JUCE__?.backend.pitchEditorSession) {
      return await window.__JUCE__.backend.pitchEditorSession(operation, payload) as T;
    }
    return false;
  }

  async openMidiEditorWindow(sessionId: string, bounds?: Partial<WindowBounds>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openMidiEditorWindow) {
      return await window.__JUCE__.backend.openMidiEditorWindow(sessionId, bounds);
    }
    return false;
  }

  async prewarmMidiEditorWindow(sessionId: string, bounds?: Partial<WindowBounds>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.prewarmMidiEditorWindow) {
      return await window.__JUCE__.backend.prewarmMidiEditorWindow(sessionId, bounds);
    }
    return false;
  }

  async focusMidiEditorWindow(sessionId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.focusMidiEditorWindow) {
      return await window.__JUCE__.backend.focusMidiEditorWindow(sessionId);
    }
    return false;
  }

  async closeMidiEditorWindow(sessionId?: string, reason = "close"): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closeMidiEditorWindow) {
      return await window.__JUCE__.backend.closeMidiEditorWindow(sessionId, reason);
    }
    return false;
  }

  async getMidiEditorWindowState(sessionId?: string): Promise<MixerWindowState> {
    if (this.isNative && window.__JUCE__?.backend.getMidiEditorWindowState) {
      return await window.__JUCE__.backend.getMidiEditorWindowState(sessionId);
    }
    return { isOpen: false };
  }

  async publishMidiEditorUISnapshot(sessionId: string, snapshot: any): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.publishMidiEditorUISnapshot) {
      return await window.__JUCE__.backend.publishMidiEditorUISnapshot(sessionId, snapshot);
    }
    return false;
  }

  async getMidiEditorUISnapshot<T = any>(sessionId?: string): Promise<T | null> {
    if (this.isNative && window.__JUCE__?.backend.getMidiEditorUISnapshot) {
      return await window.__JUCE__.backend.getMidiEditorUISnapshot(sessionId);
    }
    return null;
  }

  async getPluginEditorReadiness(target: { sessionId?: string; scope?: string; trackId?: string; fxIndex?: number }): Promise<string> {
    if (this.isNative) {
      const query = window.__JUCE__?.backend.getPluginEditorReadiness;
      if (!query) throw new Error("Restart OpenStudio with the latest build to check editor readiness.");
      return await query(target);
    }
    return "ready";
  }

  async openBuiltInPluginEditorWindow(sessionId: string, bounds?: Partial<WindowBounds>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.openBuiltInPluginEditorWindow) {
      return await window.__JUCE__.backend.openBuiltInPluginEditorWindow(sessionId, bounds);
    }
    return false;
  }

  async closeBuiltInPluginEditorWindow(sessionId?: string, reason = "close"): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.closeBuiltInPluginEditorWindow) {
      return await window.__JUCE__.backend.closeBuiltInPluginEditorWindow(sessionId, reason);
    }
    return false;
  }

  async publishAppCommand(payload: any): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.publishAppCommand) {
      return await window.__JUCE__.backend.publishAppCommand(payload);
    }
    return false;
  }

  // Event subscription
  subscribe(eventId: string, callback: (data: any) => void): () => void {
    if (!this.eventListeners.has(eventId)) this.eventListeners.set(eventId, new Set());
    this.eventListeners.get(eventId)!.add(callback);
    if (this.isNative && window.__JUCE__?.backend.addEventListener) {
      const token = window.__JUCE__.backend.addEventListener(eventId, callback);
      return () => {
        this.eventListeners.get(eventId)?.delete(callback);
        if (window.__JUCE__?.backend.removeEventListener) {
          window.__JUCE__.backend.removeEventListener(token);
        }
      };
    } else {
      // Mock subscription
      if (!this.eventListeners.has(eventId)) {
        this.eventListeners.set(eventId, new Set());
      }
      this.eventListeners.get(eventId)!.add(callback);
      return () => {
        this.eventListeners.get(eventId)?.delete(callback);
      };
    }
  }

  onNativeGlobalShortcut(callback: (event: NativeGlobalShortcutEvent) => void): () => void {
    return this.subscribe("nativeGlobalShortcut", callback);
  }

  onAppCloseRequested(callback: () => void): () => void {
    return this.subscribe("appCloseRequested", () => callback());
  }

  onAiToolsStatusUpdate(callback: (status: AiToolsStatus) => void): () => void {
    return this.subscribe("aiToolsStatusUpdate", callback);
  }

  // Sprint 16: Performance + Audio Quality

  async setPanLaw(law: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setPanLaw)
      return await window.__JUCE__.backend.setPanLaw(law);
    console.log("[NativeBridge] Mock setPanLaw:", law);
    return true;
  }

  async getPanLaw(): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.getPanLaw)
      return await window.__JUCE__.backend.getPanLaw();
    return "constant_power";
  }

  async setTrackDCOffset(trackId: string, enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setTrackDCOffset)
      return await window.__JUCE__.backend.setTrackDCOffset(trackId, enabled);
    console.log("[NativeBridge] Mock setTrackDCOffset:", trackId, enabled);
    return true;
  }

  async getTrackDCOffset(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getTrackDCOffset)
      return await window.__JUCE__.backend.getTrackDCOffset(trackId);
    return false;
  }

  // ==================== Sprint 19: Plugin Management ====================

  async getPluginParameters(trackId: string, fxIndex: number, isInputFX: boolean): Promise<PluginParameterInfo[]> {
    if (this.isNative && window.__JUCE__?.backend.getPluginParameters)
      return await window.__JUCE__.backend.getPluginParameters(trackId, fxIndex, isInputFX);
    console.log("[NativeBridge] Mock getPluginParameters:", trackId, fxIndex, isInputFX);
    return [
      { index: 0, name: "Gain", value: 0.5, text: "0.0 dB" },
      { index: 1, name: "Mix", value: 1.0, text: "100%" },
    ];
  }

  async setPluginParameter(trackId: string, fxIndex: number, isInputFX: boolean, paramIndex: number, value: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setPluginParameter)
      return await window.__JUCE__.backend.setPluginParameter(trackId, fxIndex, isInputFX, paramIndex, value);
    console.log("[NativeBridge] Mock setPluginParameter:", trackId, fxIndex, isInputFX, paramIndex, value);
    return true;
  }

  async getPluginPresets(trackId: string, fxIndex: number, isInputFX: boolean): Promise<string[]> {
    if (this.isNative && window.__JUCE__?.backend.getPluginPresets)
      return await window.__JUCE__.backend.getPluginPresets(trackId, fxIndex, isInputFX);
    return ["Default", "Preset 1", "Preset 2"];
  }

  async loadPluginPreset(trackId: string, fxIndex: number, isInputFX: boolean, presetName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.loadPluginPreset)
      return await window.__JUCE__.backend.loadPluginPreset(trackId, fxIndex, isInputFX, presetName);
    console.log("[NativeBridge] Mock loadPluginPreset:", trackId, fxIndex, isInputFX, presetName);
    return true;
  }

  async savePluginPreset(trackId: string, fxIndex: number, isInputFX: boolean, presetName: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.savePluginPreset)
      return await window.__JUCE__.backend.savePluginPreset(trackId, fxIndex, isInputFX, presetName);
    console.log("[NativeBridge] Mock savePluginPreset:", trackId, fxIndex, isInputFX, presetName);
    return true;
  }

  async startPluginMIDILearn(trackId: string, pluginIndex: number, paramIndex: number, isInputFX = false): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.startMIDILearnForPlugin)
      return await window.__JUCE__.backend.startMIDILearnForPlugin(trackId, pluginIndex, paramIndex, isInputFX);
    if (this.isNative && window.__JUCE__?.backend.startPluginMIDILearn)
      return await window.__JUCE__.backend.startPluginMIDILearn(trackId, pluginIndex, paramIndex, isInputFX);
    console.log("[NativeBridge] Mock startPluginMIDILearn:", trackId, pluginIndex, paramIndex, isInputFX);
    return true;
  }

  async startBuiltInMIDILearn(address: BuiltInPluginAddress, paramId: string): Promise<boolean> {
    const trackId = address.trackId || "";
    const fxIndex = address.fxIndex ?? -1;
    if (this.isNative && window.__JUCE__?.backend.startBuiltInMIDILearn) {
      return await window.__JUCE__.backend.startBuiltInMIDILearn(trackId, address.chain, fxIndex, paramId);
    }
    console.log("[NativeBridge] Mock startBuiltInMIDILearn:", address, paramId);
    return true;
  }

  async cancelPluginMIDILearn(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.stopMIDILearn)
      return await window.__JUCE__.backend.stopMIDILearn();
    if (this.isNative && window.__JUCE__?.backend.cancelPluginMIDILearn)
      return await window.__JUCE__.backend.cancelPluginMIDILearn();
    return true;
  }

  async getMIDILearnMappings(): Promise<MIDILearnMappingInfo[]> {
    if (this.isNative && window.__JUCE__?.backend.getMIDILearnMappings) {
      return coerceNativeArray(await window.__JUCE__.backend.getMIDILearnMappings()) as MIDILearnMappingInfo[];
    }
    return [];
  }

  async setMIDILearnMappings(mappings: MIDILearnMappingInfo[]): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setMIDILearnMappings) {
      if (!await window.__JUCE__.backend.setMIDILearnMappings(mappings)) return false;
      // Native validates routes and may reject individual controls. A successful
      // publication must not silently discard assignments from a saved project.
      const actual = await this.getMIDILearnMappings();
      return actual.length === mappings.length && mappings.every(expected => actual.some(item =>
        item.ccNumber === expected.ccNumber && item.trackId === expected.trackId && item.chainType === expected.chainType
        && item.pluginIndex === expected.pluginIndex && (expected.builtIn && expected.paramId
          ? item.builtIn && item.paramId === expected.paramId : item.paramIndex === expected.paramIndex)));
    }
    console.log("[NativeBridge] Mock setMIDILearnMappings:", mappings);
    return true;
  }

  // ==================== Sprint 19: MIDI Import/Export ====================

  async importMIDIFile(filePath: string): Promise<MIDIImportResult> {
    if (this.isNative && window.__JUCE__?.backend.importMIDIFile) {
      const raw = await window.__JUCE__.backend.importMIDIFile(filePath);
      if (!raw) {
        return { success: false, tracks: [], error: "Failed to read MIDI file" };
      }

      const rawTracks = coerceNativeArray(raw.tracks);
      const tracks = rawTracks.map((track: any, index: number) => ({
        name: typeof track?.name === "string" && track.name.trim()
          ? track.name
          : `MIDI Track ${index + 1}`,
        channel: typeof track?.channel === "number" ? track.channel : undefined,
        events: coerceNativeArray(track?.events),
      }));

      const result = {
        success: raw.success !== false && tracks.some((track) => track.events.length > 0),
        tracks,
        error: typeof raw.error === "string" ? raw.error : undefined,
        numTracks: typeof raw.numTracks === "number" ? raw.numTracks : tracks.length,
        ticksPerQuarterNote: typeof raw.ticksPerQuarterNote === "number" ? raw.ticksPerQuarterNote : undefined,
        sourceTempoInfo: raw.sourceTempoInfo && Number.isFinite(raw.sourceTempoInfo.tempo) && raw.sourceTempoInfo.tempo > 0
          ? { tempo: raw.sourceTempoInfo.tempo,
              tempoMarkers: coerceNativeArray<{ time: number; bpm: number }>(raw.sourceTempoInfo.tempoMarkers)
                .filter(marker => Number.isFinite(marker.time) && marker.time >= 0 && Number.isFinite(marker.bpm) && marker.bpm > 0),
              timeSignature: { numerator: Number(raw.sourceTempoInfo.timeSignature?.numerator) || 4,
                denominator: Number(raw.sourceTempoInfo.timeSignature?.denominator) || 4 } } : undefined,
      };
      return result;
    }
    console.log("[NativeBridge] Mock importMIDIFile:", filePath);
    return { success: true, tracks: [] };
  }

  async exportMIDIFile(filePath: string, tracksJSON: string): Promise<boolean> {
    const outputPath = ensureMIDIFileExtension(filePath);
    if (this.isNative && window.__JUCE__?.backend.exportMIDIFile)
      return await window.__JUCE__.backend.exportMIDIFile(outputPath, tracksJSON);
    console.log("[NativeBridge] Mock exportMIDIFile:", outputPath);
    return true;
  }

  async prepareExternalMIDIFileDrag(defaultFileName: string, midiTracks: any[], options?: MIDIExportOptions): Promise<{ success: boolean; filePath?: string; error?: string }> {
    const outputName = ensureMIDIFileExtension(defaultFileName || "MIDI Clip.mid");
    if (this.isNative && window.__JUCE__?.backend.prepareExternalMIDIFileDrag) {
      return await window.__JUCE__.backend.prepareExternalMIDIFileDrag(outputName, midiTracks, options);
    }
    return { success: false, error: "External MIDI drag is available in the native app only." };
  }

  async beginExternalFileDrag(filePath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.beginExternalFileDrag) {
      return await window.__JUCE__.backend.beginExternalFileDrag(filePath);
    }
    return false;
  }

  // ==================== Sprint 19: A/B Plugin Comparison ====================

  async storePluginStateA(trackId: string, fxIndex: number, isInputFX: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.storePluginStateA)
      return await window.__JUCE__.backend.storePluginStateA(trackId, fxIndex, isInputFX);
    return true;
  }

  async storePluginStateB(trackId: string, fxIndex: number, isInputFX: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.storePluginStateB)
      return await window.__JUCE__.backend.storePluginStateB(trackId, fxIndex, isInputFX);
    return true;
  }

  async recallPluginStateA(trackId: string, fxIndex: number, isInputFX: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.recallPluginStateA)
      return await window.__JUCE__.backend.recallPluginStateA(trackId, fxIndex, isInputFX);
    return true;
  }

  async recallPluginStateB(trackId: string, fxIndex: number, isInputFX: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.recallPluginStateB)
      return await window.__JUCE__.backend.recallPluginStateB(trackId, fxIndex, isInputFX);
    return true;
  }

  // ==================== Sprint 20: Metering & Analysis ====================

  async getLoudnessData(): Promise<{ integrated: number; shortTerm: number; momentary: number; truePeak: number; range: number }> {
    if (this.isNative && window.__JUCE__?.backend.getLoudnessData)
      return await window.__JUCE__.backend.getLoudnessData();
    return { integrated: -23, shortTerm: -20, momentary: -18, truePeak: -1, range: 8 };
  }

  async getPhaseCorrelation(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getPhaseCorrelation)
      return await window.__JUCE__.backend.getPhaseCorrelation();
    return 0.85;
  }

  async getSpectrumData(): Promise<number[]> {
    if (this.isNative && window.__JUCE__?.backend.getSpectrumData)
      return await window.__JUCE__.backend.getSpectrumData();
    // Mock: return empty spectrum
    return [];
  }

  // ==================== Clip Gain Envelope ====================

  async setClipGainEnvelope(trackId: string, clipId: string, envelope: Array<{ time: number; gain: number }>): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setClipGainEnvelope)
      return await window.__JUCE__.backend.setClipGainEnvelope(trackId, clipId, JSON.stringify(envelope));
    console.log("[NativeBridge] Mock setClipGainEnvelope:", trackId, clipId, envelope.length, "points");
    return true;
  }

  // ==================== Timecode Sync (additional) ====================

  async setTimecodeFrameRate(fps: string): Promise<boolean> {
    // Map fps string to numeric SMPTE enum: 0=24, 1=25, 2=29.97df, 3=30
    const fpsMap: Record<string, number> = { "24": 0, "25": 1, "29.97df": 2, "30": 3 };
    const rate = fpsMap[fps] ?? 3;
    return this.setMTCFrameRate(rate);
  }

  async setTimecodeMIDIDevice(deviceId: string, isInput: boolean): Promise<boolean> {
    // Route to existing low-level connect functions
    if (isInput) {
      return this.connectMTCInput(deviceId);
    } else {
      return this.connectMTCOutput(deviceId);
    }
  }

  // ==================== Channel Strip EQ (Phase 19.18) ====================

  async setChannelStripEQEnabled(trackId: string, enabled: boolean): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setChannelStripEQEnabled)
      return await window.__JUCE__.backend.setChannelStripEQEnabled(trackId, enabled);
    return true;
  }

  async getChannelStripEQEnabled(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.getChannelStripEQEnabled)
      return await window.__JUCE__.backend.getChannelStripEQEnabled(trackId);
    return false;
  }

  async setChannelStripEQParam(trackId: string, paramIndex: number, value: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setChannelStripEQParam)
      return await window.__JUCE__.backend.setChannelStripEQParam(trackId, paramIndex, value);
    return true;
  }

  async getChannelStripEQParam(trackId: string, paramIndex: number): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.getChannelStripEQParam)
      return await window.__JUCE__.backend.getChannelStripEQParam(trackId, paramIndex);
    return 0;
  }

  // ==================== Pitch Corrector ====================

  async getPitchCorrectorData(trackId: string, fxIndex: number): Promise<PitchCorrectorData | null> {
    if (this.isNative && window.__JUCE__?.backend.getPitchCorrectorData)
      return await window.__JUCE__.backend.getPitchCorrectorData(trackId, fxIndex);
    return null;
  }

  async setPitchCorrectorParam(trackId: string, fxIndex: number, param: string, value: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setPitchCorrectorParam)
      return await window.__JUCE__.backend.setPitchCorrectorParam(trackId, fxIndex, param, value);
    return true;
  }

  async getPitchHistory(trackId: string, fxIndex: number, numFrames: number): Promise<PitchHistoryFrame[]> {
    if (this.isNative && window.__JUCE__?.backend.getPitchHistory)
      return await window.__JUCE__.backend.getPitchHistory(trackId, fxIndex, numFrames);
    return [];
  }

  // ==================== Pitch Corrector (Graphical Mode) ====================

  async analyzePitchContour(trackId: string, clipId: string): Promise<PitchContourData | null> {
    if (this.isNative && window.__JUCE__?.backend.analyzePitchContour)
      return await window.__JUCE__.backend.analyzePitchContour(trackId, clipId);
    return null;
  }

  async analyzePitchContourDirect(filePath: string, offset: number, duration: number, clipId: string): Promise<PitchContourData | null> {
    if (this.isNative && window.__JUCE__?.backend.analyzePitchContourDirect)
      return await window.__JUCE__.backend.analyzePitchContourDirect(filePath, offset, duration, clipId);
    return null;
  }

  async getLastPitchAnalysisResult(): Promise<PitchContourData | null> {
    if (this.isNative && window.__JUCE__?.backend.getLastPitchAnalysisResult)
      return await window.__JUCE__.backend.getLastPitchAnalysisResult();
    return null;
  }

  async applyPitchCorrection(
    trackId: string,
    clipId: string,
    notes: PitchNoteData[],
    frames?: PitchContourData['frames'],
    requestId?: string,
    globalFormantSemitones?: number,
    windowStartSec?: number,
    windowEndSec?: number,
    renderMode: PitchCorrectionRenderMode = "single",
    requestGroupId?: string,
  ): Promise<{ outputFile: string; success: boolean } | null> {
    if (shouldLogPitchEditorFormant()) {
      let pitchEdits = 0;
      let noteFormantEdits = 0;
      let gainEdits = 0;
      let driftEdits = 0;
      let vibratoEdits = 0;
      for (const note of notes) {
        if (Math.abs(note.correctedPitch - note.detectedPitch) > 0.01) pitchEdits++;
        if (Math.abs(note.formantShift) > 0.01) noteFormantEdits++;
        if (Math.abs(note.gain) > 0.01) gainEdits++;
        if (note.driftCorrectionAmount > 0.01) driftEdits++;
        if (Math.abs(note.vibratoDepth - 1.0) > 0.01) vibratoEdits++;
      }
      console.log(FORMANT_LOG_PREFIX, "bridge applyPitchCorrection payload", {
        trackId,
        clipId,
        requestId,
        noteCount: notes.length,
        pitchEdits,
        noteFormantEdits,
        gainEdits,
        driftEdits,
        vibratoEdits,
        frameCount: frames?.times?.length ?? 0,
        globalFormantSemitones: globalFormantSemitones ?? 0,
        windowStartSec: windowStartSec ?? null,
        windowEndSec: windowEndSec ?? null,
        renderMode,
        requestGroupId: requestGroupId ?? null,
      });
    }
    if (this.isNative && window.__JUCE__?.backend.applyPitchCorrection)
      return await window.__JUCE__.backend.applyPitchCorrection(trackId, clipId, notes, frames, requestId, globalFormantSemitones, windowStartSec, windowEndSec, renderMode, requestGroupId);
    return null;
  }

  async previewPitchCorrection(trackId: string, clipId: string, notes: PitchNoteData[]): Promise<{ outputFile: string; success: boolean } | null> {
    if (this.isNative && window.__JUCE__?.backend.previewPitchCorrection)
      return await window.__JUCE__.backend.previewPitchCorrection(trackId, clipId, notes);
    return null;
  }

  async clearClipRenderedPreviewSegments(clipId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearClipRenderedPreviewSegments)
      return await window.__JUCE__.backend.clearClipRenderedPreviewSegments(clipId);
    return false;
  }

  async clearAllPitchPreviewRoutes(clipId?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearAllPitchPreviewRoutes)
      return await window.__JUCE__.backend.clearAllPitchPreviewRoutes(clipId ?? "");
    return false;
  }

  async cancelPitchCorrectionRequests(clipId: string, authoritativeFilePath?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelPitchCorrectionRequests)
      return await window.__JUCE__.backend.cancelPitchCorrectionRequests(clipId, authoritativeFilePath ?? "");
    return true;
  }

  async clearPitchPreviewRoutesForCorrectedSources(): Promise<number> {
    if (this.isNative && window.__JUCE__?.backend.clearPitchPreviewRoutesForCorrectedSources)
      return await window.__JUCE__.backend.clearPitchPreviewRoutesForCorrectedSources();
    return 0;
  }

  // ==================== Polyphonic Pitch Detection (Phase 6) ====================

  async analyzePolyphonic(trackId: string, clipId: string, options?: { noteThreshold?: number; onsetThreshold?: number; minDurationMs?: number }): Promise<PolyAnalysisResult | null> {
    if (this.isNative && window.__JUCE__?.backend.analyzePolyphonic)
      return await window.__JUCE__.backend.analyzePolyphonic(trackId, clipId, options);
    // Mock: return empty result
    return { clipId, sampleRate: 22050, hopSize: 256, pitchSalience: [], salienceDownsampleFactor: 1, notes: [] };
  }

  async extractMidiFromAudio(trackId: string, clipId: string): Promise<PolyAnalysisResult | null> {
    if (this.isNative && window.__JUCE__?.backend.extractMidiFromAudio)
      return await window.__JUCE__.backend.extractMidiFromAudio(trackId, clipId);
    return null;
  }

  async isPolyphonicDetectionAvailable(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.isPolyphonicDetectionAvailable)
      return await window.__JUCE__.backend.isPolyphonicDetectionAvailable();
    return false;
  }

  // ==================== Polyphonic Pitch Editing (Phase 7) ====================

  async applyPolyPitchCorrection(trackId: string, clipId: string, editedNotes: any[]): Promise<{ outputFile: string; success: boolean } | null> {
    if (this.isNative && window.__JUCE__?.backend.applyPolyPitchCorrection)
      return await window.__JUCE__.backend.applyPolyPitchCorrection(trackId, clipId, editedNotes);
    return null;
  }

  async soloPolyNote(trackId: string, clipId: string, noteId: string): Promise<{ outputFile: string; success: boolean } | null> {
    if (this.isNative && window.__JUCE__?.backend.soloPolyNote)
      return await window.__JUCE__.backend.soloPolyNote(trackId, clipId, noteId);
    return null;
  }

  async setPitchCorrectionBypass(trackId: string, clipId: string, bypass: boolean): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.setPitchCorrectionBypass)
      await window.__JUCE__.backend.setPitchCorrectionBypass(trackId, clipId, bypass);
  }

  async startPitchScrubPreview(trackId: string, clipId: string, note: PitchNoteData, frames?: PitchContourData["frames"]): Promise<{ success: boolean } | null> {
    if (this.isNative && window.__JUCE__?.backend.startPitchScrubPreview)
      return await window.__JUCE__.backend.startPitchScrubPreview(
        trackId,
        clipId,
        JSON.stringify(note),
        frames ? JSON.stringify(frames) : undefined,
      );
    return null;
  }

  async updatePitchScrubPreview(clipId: string, pitchRatio: number): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.updatePitchScrubPreview)
      return await window.__JUCE__.backend.updatePitchScrubPreview(clipId, pitchRatio);
    return false;
  }

  async stopPitchScrubPreview(clipId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.stopPitchScrubPreview)
      return await window.__JUCE__.backend.stopPitchScrubPreview(clipId);
    return false;
  }

  async getPitchScrubPreviewStatus(clipId?: string): Promise<PitchScrubPreviewStatus | null> {
    if (this.isNative && window.__JUCE__?.backend.getPitchScrubPreviewStatus)
      return await window.__JUCE__.backend.getPitchScrubPreviewStatus(clipId);
    return null;
  }

  async getPitchPreviewRoutingStatus(clipId?: string): Promise<PitchPreviewRoutingStatus | null> {
    if (this.isNative && window.__JUCE__?.backend.getPitchPreviewRoutingStatus)
      return await window.__JUCE__.backend.getPitchPreviewRoutingStatus(clipId);
    return null;
  }

  /** Set real-time pitch/formant preview state for a clip */
  async setClipPitchPreview(clipId: string, payload: ClipPitchPreviewPayload): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.setClipPitchPreview)
      return await window.__JUCE__.backend.setClipPitchPreview(clipId, payload);
    return false;
  }

  /** Clear real-time pitch preview for a clip */
  async clearClipPitchPreview(clipId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.clearClipPitchPreview)
      return await window.__JUCE__.backend.clearClipPitchPreview(clipId);
    return false;
  }

  // ==================== Phase 8: Source Separation ====================

  async separateStems(trackId: string, clipId: string): Promise<StemSeparationResult> {
    if (this.isNative && window.__JUCE__?.backend.separateStems)
      return await window.__JUCE__.backend.separateStems(trackId, clipId);
    console.log("[NativeBridge] Mock separateStems:", trackId, clipId);
    return { success: false, error: "Not available in dev mode" };
  }

  async isStemSeparationAvailable(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.isStemSeparationAvailable)
      return await window.__JUCE__.backend.isStemSeparationAvailable();
    return false;
  }

  async getAiToolsStatus(): Promise<AiToolsStatus> {
    if (this.isNative && window.__JUCE__?.backend.getAiToolsStatus) {
      return await window.__JUCE__.backend.getAiToolsStatus();
    }

      return {
        state: "runtimeMissing",
        progress: 0,
        available: false,
        installerAvailable: false,
        pythonDetected: false,
        scriptAvailable: false,
        runtimeInstalled: false,
        modelInstalled: false,
        installInProgress: false,
        requiresExternalPython: false,
        message: "AI tools are unavailable in the web preview.",
        installSource: "none",
        buildRuntimeMode: "downloaded-runtime",
        supportedBackends: ["cpu"],
        selectedBackend: "cpu",
        lastPhase: "runtimeMissing",
        restartRequired: false,
        aceStepVersion: null,
        musicGenerationReady: false,
        musicGenerationLayoutValid: false,
        musicGenerationPerformanceReady: true,
        musicGenerationModelId: "ace-step-v15-xl-turbo",
        musicGenerationModelRepoId: "ACE-Step/acestep-v15-xl-turbo-diffusers",
        musicGenerationSharedRepoId: "ACE-Step/acestep-v15-xl-turbo-diffusers",
        musicGenerationCheckpointRoot: null,
        musicGenerationPerformanceStatusMessage: "",
        musicModels: {
          [DEFAULT_AI_MUSIC_MODEL_ID]: {
            id: DEFAULT_AI_MUSIC_MODEL_ID,
            label: "ACE-Step 1.5 XL Turbo",
            installed: false,
            ready: false,
            compatible: false,
            blocked: true,
            blockReason: "native hardware probe is unavailable in the web preview",
            message: "ACE-Step setup is available in the desktop app.",
          },
          "stable-audio-3-medium": {
            id: "stable-audio-3-medium",
            label: "Stable Audio 3 Medium",
            installed: false,
            ready: false,
            compatible: false,
            blocked: true,
            blockReason: "Stable Audio setup is available in the desktop app.",
            message: "Manual Stable Audio 3 import is available in the desktop app.",
            attribution: "Powered by Stability AI",
            licenseAccepted: false,
            runtimeReady: false,
            modelReady: false,
            missingFiles: ["model.safetensors", "model_config.json"],
          },
        },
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
            blocked: true,
            blockReason: "native hardware probe is unavailable in the web preview",
            message: "Stem Separation setup is available in the desktop app.",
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
            message: "This machine does not meet Audio Generation requirements: supported GPU with at least 8 GB memory was not detected.",
            requiresGpu: true,
            minSystemRamMb: 16384,
            minGpuMemoryMb: 8192,
            supportedGpuBackends: ["cuda", "rocm"],
          },
        },
      };
  }

  async refreshAiToolsStatus(): Promise<AiToolsStatus> {
    if (this.isNative && window.__JUCE__?.backend.refreshAiToolsStatus) {
      return await window.__JUCE__.backend.refreshAiToolsStatus();
    }

    return this.getAiToolsStatus();
  }

  async installAiTools(options: InstallAiToolsOptions = {}): Promise<InstallAiToolsResponse> {
    if (this.isNative && window.__JUCE__?.backend.installAiTools) {
      return await window.__JUCE__.backend.installAiTools(JSON.stringify(options));
    }

    return {
      started: false,
      error: "AI tools installation is unavailable in the web preview.",
      status: await this.getAiToolsStatus(),
    };
  }

  async resetAiTools(): Promise<ResetAiToolsResponse> {
    if (this.isNative && window.__JUCE__?.backend.resetAiTools) {
      return await window.__JUCE__.backend.resetAiTools();
    }

    return {
      success: false,
      error: "AI tools reset is unavailable in the web preview.",
      status: await this.getAiToolsStatus(),
    };
  }

  async releaseIdleAIMemory(): Promise<{ success: boolean; released?: boolean; error?: string; resources?: AIResourceState }> {
    if (this.isNative && window.__JUCE__?.backend.releaseIdleAIMemory) {
      return await window.__JUCE__.backend.releaseIdleAIMemory();
    }
    return { success: false, error: "AI memory management is unavailable in the web preview." };
  }

  async localAssistant(action: "models" | "start" | "poll" | "cancel", payload = ""): Promise<unknown> {
    if (this.isNative && window.__JUCE__?.backend.localAssistant) return window.__JUCE__.backend.localAssistant(action, payload);
    throw new Error("The optional local assistant requires the current desktop app and a running local Ollama service.");
  }

  // ==================== Phase 10: Stem Separation Workflow ====================

  async separateStemsAsync(trackId: string, clipId: string, options: { stems: string[]; requestId?: string; recoveryJobId?: string; filePath?: string; accelerationMode?: "auto" | "cpu-only"; chunkDuration?: 0 | 30; memoryMode?: "automatic" | "streaming-preview"; performanceMode?: "standard" | "qualified-fast" }): Promise<{ started: boolean; requestId?: string; error?: string; cached?: boolean }> {
    if (this.isNative && window.__JUCE__?.backend.separateStemsAsync)
      return await window.__JUCE__.backend.separateStemsAsync(trackId, clipId, JSON.stringify(options));
    console.log("[NativeBridge] Mock separateStemsAsync:", trackId, clipId, options);
    return { started: true, requestId: options.requestId };
  }

  async getStemSeparationProgress(): Promise<StemSepProgress> {
    if (this.isNative && window.__JUCE__?.backend.getStemSeparationProgress)
      return await window.__JUCE__.backend.getStemSeparationProgress();
    return { state: "idle", progress: 0 };
  }

  async cancelStemSeparation(requestId?: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.cancelStemSeparation)
      return await window.__JUCE__.backend.cancelStemSeparation(requestId);
    return true;
  }

  async cancelAiToolsInstall(): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.cancelAiToolsInstall)
      return await window.__JUCE__.backend.cancelAiToolsInstall();
  }

  async manageAceMusic(action: AceMusicAction, accepted = false): Promise<AceMusicStatus> {
    if (!this.isNative || !window.__JUCE__?.backend.manageAceMusic) return unmanagedAceMusic();
    // Consent is local to this profile. A saved project cannot authorize setup.
    const authorized = (action === "install" || action === "start") && accepted && flashAccepted();
    if ((action === "install" || action === "start") && !authorized)
      throw new Error("Review the ACE Music V1 Flash license and use policy first.");
    return parseAceMusicStatus(await window.__JUCE__.backend.manageAceMusic(action, authorized));
  }

  async getAIGenerationPreflight(modelId: string, workflowId: string, params: Record<string, unknown>): Promise<AIGenerationPreflight> {
    if (this.isNative && window.__JUCE__?.backend.getAIGenerationPreflight) {
      const report = await window.__JUCE__.backend.getAIGenerationPreflight(modelId, workflowId, JSON.stringify(withAIExecutionPreference(modelId, params)));
      return normalizeAIPreflight(report);
    }
    return { status: "unavailable", memory: [], notes: ["Hardware checks are available in the desktop app with an installed model runtime."] };
  }

  async preloadAudioModel(modelId: string, variant: "original" | "int8"): Promise<boolean> {
    if (!this.isNative || !window.__JUCE__?.backend.startAIGeneration) return false;
    const params = withAIExecutionPreference(modelId, { modelVariant: variant });
    const result = await window.__JUCE__.backend.startAIGeneration("", modelId, `preload-${variant}`, JSON.stringify(params));
    return result.started;
  }

  async startAIGeneration(
    trackId: string,
    modelIdOrWorkflowId: string,
    workflowIdOrParams: string | Record<string, unknown>,
    paramsMaybe?: Record<string, unknown>,
  ): Promise<{ started: boolean; error?: string; requestId?: string }> {
    const isNewSignature = typeof workflowIdOrParams === "string";
    const modelId = isNewSignature
      ? resolveAiMusicModelId(modelIdOrWorkflowId)
      : DEFAULT_AI_MUSIC_MODEL_ID;
    const workflowId = isNewSignature
      ? workflowIdOrParams
      : modelIdOrWorkflowId;
    const flash = modelId === ACE_MUSIC_FLASH_MODEL_ID;
    if (flash && !flashAccepted()) {
      return { started: false, error: "Review the ACE Music V1 Flash license and use policy in AI Tools Setup." };
    }
    const params = isNewSignature
      ? paramsMaybe ?? {}
      : workflowIdOrParams;
    const sourcePayload =
      params && typeof params === "object" && "source" in params
        ? (params as Record<string, unknown>).source
        : undefined;
    const normalizedParams = {
      ...normalizeWorkflowParams(workflowId, params, modelId),
      ...(flash ? { _flashLicenseAccepted: true } : {}),
      ...(sourcePayload && typeof sourcePayload === "object" ? { source: sourcePayload } : {}),
      ...(typeof (params as Record<string, unknown>)._openStudioRecoveryId === "string"
        ? { _openStudioRecoveryId: (params as Record<string, unknown>)._openStudioRecoveryId } : {}),
    };
    if (this.isNative && window.__JUCE__?.backend.startAIGeneration) {
      return await window.__JUCE__.backend.startAIGeneration(
        trackId,
        modelId,
        workflowId,
        JSON.stringify(withAIExecutionPreference(modelId, normalizedParams)),
      );
    }
    console.log("[NativeBridge] Mock startAIGeneration:", trackId, modelId, workflowId, normalizedParams);
    return { started: false, error: "AI generation is only available in the native app." };
  }

  async getAIGenerationProgress(): Promise<AIGenerationProgress> {
    if (this.isNative && window.__JUCE__?.backend.getAIGenerationProgress) {
      return withAIExecutionNote(await window.__JUCE__.backend.getAIGenerationProgress());
    }
    return { state: "idle", progress: 0 };
  }

  async cancelAIGeneration(expectedRequestId?: string): Promise<void> {
    if (this.isNative && window.__JUCE__?.backend.cancelAIGeneration) {
      return await window.__JUCE__.backend.cancelAIGeneration(expectedRequestId);
    }
  }

  // ==================== Phase 9: ARA Plugin Hosting ====================

  async initializeARA(trackId: string, fxIndex: number): Promise<{ success: boolean; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.initializeARA)
      return await window.__JUCE__.backend.initializeARA(trackId, fxIndex);
    return { success: false, error: "Not available in dev mode" };
  }

  async addARAClip(trackId: string, clipId: string): Promise<{ success: boolean; error?: string }> {
    if (this.isNative && window.__JUCE__?.backend.addARAClip)
      return await window.__JUCE__.backend.addARAClip(trackId, clipId);
    return { success: false, error: "Not available in dev mode" };
  }

  async removeARAClip(trackId: string, clipId: string): Promise<{ success: boolean }> {
    if (this.isNative && window.__JUCE__?.backend.removeARAClip)
      return await window.__JUCE__.backend.removeARAClip(trackId, clipId);
    return { success: false };
  }

  async getARAStatus(trackId: string): Promise<ARAStatus> {
    if (this.isNative && window.__JUCE__?.backend.getARAStatus)
      return await window.__JUCE__.backend.getARAStatus(trackId);
    return {
      active: false,
      activeFxIndex: -1,
      lastAttemptFxIndex: -1,
      lastAttemptComplete: false,
      lastAttemptWasARAPlugin: false,
      lastAttemptSucceeded: false,
      analysisProgress: 0,
      analysisComplete: false,
      analysisRequested: false,
      analysisStarted: false,
      lastAnalysisProgressValue: 0,
      sourceCount: 0,
      playbackRegionCount: 0,
      audioSourceSamplesAccessEnabled: false,
      editorRendererAttached: false,
      playbackRendererAttached: false,
      error: "",
    };
  }

  async shutdownARA(trackId: string): Promise<{ success: boolean }> {
    if (this.isNative && window.__JUCE__?.backend.shutdownARA)
      return await window.__JUCE__.backend.shutdownARA(trackId);
    return { success: false };
  }

  async isARAActive(trackId: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.isARAActive)
      return await window.__JUCE__.backend.isARAActive(trackId);
    return false;
  }

  async hasAnyActiveARA(): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.hasAnyActiveARA)
      return await window.__JUCE__.backend.hasAnyActiveARA();
    return false;
  }

  // ==================== Sprint 20: File System Helpers ====================

  async browseForFile(title: string, filters?: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.browseForFile)
      return await window.__JUCE__.backend.browseForFile(title, filters);
    if (this.shouldUseDevNAMMock() && ["missing-amp", "missing-amp-failure"].includes(this.getDevNAMMockScenario())) {
      if (filters?.includes("*.nam")) return "OpenStudio/NAM/library/Relinked Modern Lead A2.nam";
      if (filters?.includes("*.wav")) return "OpenStudio/NAM/library/Relinked Studio 2x12.wav";
    }
    console.log("[NativeBridge] Mock browseForFile:", title, filters);
    return "";
  }

  async browseForFolder(title: string): Promise<string> {
    if (this.isNative && window.__JUCE__?.backend.browseForFolder)
      return await window.__JUCE__.backend.browseForFolder(title);
    console.log("[NativeBridge] Mock browseForFolder:", title);
    return "";
  }

  async fileExists(filePath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.fileExists)
      return await window.__JUCE__.backend.fileExists(filePath);
    if(this.isNative)throw new Error("Restart OpenStudio with the latest build to validate project media.");
    return true;
  }

  // ==================== Sprint 20: Session Archive ====================

  async archiveSession(projectDir: string, outputPath: string): Promise<boolean> {
    if (this.isNative && window.__JUCE__?.backend.archiveSession)
      return await window.__JUCE__.backend.archiveSession(projectDir, outputPath);
    throw new Error("Open the desktop app to archive project media.");
  }
  async collectProjectMedia(json:string,source:string,parent:string,name:string) {
    const backend=typeof window!=="undefined"?window.__JUCE__?.backend:undefined;
    if(!this.isNative||!backend?.collectProjectMedia) throw new Error("Update the native app to collect project media.");
    return backend.collectProjectMedia(json,source,parent,name);
  }
  async findProjectMediaCandidates(directory:string,names:string[]) {
    const backend=typeof window!=="undefined"?window.__JUCE__?.backend:undefined;
    if(!this.isNative||!backend?.findProjectMediaCandidates) throw new Error("Update the native app to search project media.");
    return backend.findProjectMediaCandidates(directory,names);
  }
  async getProjectPluginWindows() {
    return this.isNative&&window.__JUCE__?.backend.getProjectPluginWindows?window.__JUCE__.backend.getProjectPluginWindows():[];
  }
  private projectDocumentContext = "";
  private tabSessionJSON = "";
  async durableRenderQueue(action:string,request:Record<string,unknown>={}):Promise<Record<string,unknown>> {
    const backend=this.getBackend();
    if(!this.isNative||!backend?.durableRenderQueue)throw new Error("Durable render queues require the current desktop app.");
    const raw=await backend.durableRenderQueue(action,request);
    if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new Error("Invalid native queue response.");
    const result=raw as Record<string,unknown>;
    if(result.success!==true)throw new Error(typeof result.error==="string"?result.error:"Render queue operation failed.");
    return result;
  }
  async cancelDurableRender():Promise<void> {
    if(!this.isNative||!await this.getBackend()?.cancelDurableRender?.())throw new Error("The native queue could not accept cancellation.");
  }
  async setProjectDocumentContext(context: string, suspended: boolean): Promise<boolean> {
    const backend=this.getBackend();
    const ok=this.isNative ? await backend?.setProjectDocumentContext?.(context,suspended) === true : true;
    if(ok)this.projectDocumentContext=context;
    return ok;
  }
  async saveProjectTabSession(json:string):Promise<boolean> {
    if(this.isNative)return await this.getBackend()?.projectTabSession?.("write",json) === true;
    this.tabSessionJSON=json; return true;
  }
  async readProjectTabSession():Promise<string> {
    if(!this.isNative)return this.tabSessionJSON;
    const result=await this.getBackend()?.projectTabSession?.("read","");
    if(typeof result!=="string")throw new Error("The saved tab session could not be read. Update the desktop app if needed.");
    return result;
  }
  async manageProjectPluginWindow(id:string,operation:"focus"|"close") {
    return this.isNative&&window.__JUCE__?.backend.manageProjectPluginWindow?window.__JUCE__.backend.manageProjectPluginWindow(id,operation):false;
  }
}

export const nativeBridge = new NativeBridge();

import { type Track, type TrackType, useDAWStore } from "../store/useDAWStore";
import { DEFAULT_AI_MUSIC_MODEL_ID, getDefaultWorkflowParams } from "../data/aiWorkflows";

export type InsertableTrackType = Extract<TrackType, "audio" | "midi" | "instrument" | "ai">;

export const DEFAULT_TRACK_PREFIX: Record<InsertableTrackType, string> = {
  audio: "Audio",
  midi: "MIDI",
  instrument: "Instrument",
  ai: "AI",
};

export const MAX_TRACKS_PER_INSERT = 128;

function trackNames(type: InsertableTrackType, prefix?: string) {
  const first = useDAWStore.getState().tracks.filter((track) => track.type === type).length + 1;
  const base = prefix?.trim() || DEFAULT_TRACK_PREFIX[type];
  return (offset: number) => `${base} ${first + offset}`;
}

function trackData(type: InsertableTrackType, name: string): Partial<Track> & { id: string; name: string } {
  const isMidiType = type === "midi" || type === "instrument";
  const isAiType = type === "ai";

  return {
    id: crypto.randomUUID(),
    name,
    type,
    inputType: isMidiType ? "midi" : "stereo",
    inputChannelCount: isMidiType ? 1 : 2,
    armed: type === "instrument",
    monitorEnabled: type === "instrument",
    aiMusicModelId: isAiType ? DEFAULT_AI_MUSIC_MODEL_ID : undefined,
    aiWorkflow: isAiType ? "text-to-music" : undefined,
    aiWorkflowParams: isAiType
      ? getDefaultWorkflowParams("text-to-music", DEFAULT_AI_MUSIC_MODEL_ID)
      : undefined,
    aiGenerationState: isAiType ? "idle" : undefined,
    aiGenerationProgress: isAiType ? 0 : undefined,
    aiGenerationError: isAiType ? "" : undefined,
    aiGenerationPhase: isAiType ? "" : undefined,
    aiGenerationMessage: isAiType ? "" : undefined,
    aiGenerationBackend: isAiType ? "" : undefined,
    aiGenerationElapsedMs: isAiType ? 0 : undefined,
    aiGenerationHeartbeatTs: isAiType ? 0 : undefined,
    aiGenerationRuntimeProfile: isAiType ? "" : undefined,
    aiGenerationLmModel: isAiType ? "" : undefined,
    aiGenerationStatusNote: isAiType ? "" : undefined,
    aiGenerationFailureKind: isAiType ? "" : undefined,
    aiGenerationSessionMode: isAiType ? "" : undefined,
    aiGenerationWorkerExitCode: isAiType ? 0 : undefined,
    aiGenerationLastStdoutLine: isAiType ? "" : undefined,
    aiGenerationLastStderrLine: isAiType ? "" : undefined,
    aiGenerationAttemptMode: isAiType ? "" : undefined,
    aiGenerationAttemptIndex: isAiType ? 0 : undefined,
    aiGenerationProtocolVersion: isAiType ? 0 : undefined,
    aiGenerationScriptVersion: isAiType ? "" : undefined,
    aiGenerationRequestId: isAiType ? "" : undefined,
    aiGenerationPriorFailure: isAiType ? "" : undefined,
    aiGenerationLastProgressAgeMs: isAiType ? 0 : undefined,
    icon: isAiType ? "ai" : undefined,
  };
}

export async function createTrackOfType(
  type: InsertableTrackType,
  options?: {
    prefix?: string;
    insertAfterTrackId?: string;
    openInstrumentBrowser?: boolean;
  },
) {
  const state = useDAWStore.getState();
  const data = trackData(type, trackNames(type, options?.prefix)(0));
  const trackId = data.id;
  state.addTrack(data);

  // addTrack is the central structural-lock authority. Do not select a
  // phantom ID or open an instrument browser when Global Lock rejected it.
  if (!useDAWStore.getState().tracks.some((track) => track.id === trackId)) {
    return null;
  }

  useDAWStore.getState().selectTrack(trackId);
  if (type === "instrument" && options?.openInstrumentBrowser) {
    useDAWStore.getState().openPluginBrowser(trackId);
  }

  return trackId;
}

export async function createMultipleTracks(
  count: number,
  type: InsertableTrackType,
  prefix?: string,
) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_TRACKS_PER_INSERT) return [];
  const state = useDAWStore.getState();
  if (state.globalLocked) return [];
  const nameAt = trackNames(type, prefix);
  const ids = await state.addTracksBatch(
    Array.from({ length: count }, (_, index) => trackData(type, nameAt(index))),
  );
  if (ids.length) useDAWStore.getState().selectTrack(ids[ids.length - 1]);
  return ids;
}

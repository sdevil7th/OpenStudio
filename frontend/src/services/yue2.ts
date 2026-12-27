import { commandManager } from "../store/commands";
import { useDAWStore } from "../store/useDAWStore";
import { isClipEditLocked } from "../utils/clipEditLock";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { recordingInProgress } from "../utils/recordingStop";
import { runHubModel } from "./hubModels";
import { cancelProductionTask, useProductionJob } from "./productionJobs";

export interface SongRequest {
  device: "auto" | "cpu";
  style: string;
  lyrics: string;
  plan: "full" | "melody" | "off";
  abc: string;
  seed: number;
}

export interface YuE2Song {
  filePath: string;
  duration: number;
  seed: number;
  truncated: boolean;
  device?: string;
  decoderDevice?: string;
  epoch: number;
  activation: number;
}

export function songProblem(request: SongRequest) {
  if (!request.style.trim()) return "Describe the musical style first.";
  if (request.style.length > 1000 || request.lyrics.length > 8000 || request.abc.length > 8000)
    return "Use up to 1,000 characters for style and 8,000 each for lyrics and ABC notation.";
  if (request.abc.trim() && request.plan === "off") return "Choose a score or melody plan to use ABC notation.";
  if (!Number.isSafeInteger(request.seed) || request.seed < -1 || request.seed > 2147483647)
    return "Use a seed from 0 to 2147483647, or −1 for a random seed.";
  return "";
}

export function assertCurrentSong(song: Pick<YuE2Song, "epoch" | "activation">) {
  const state = useDAWStore.getState();
  if (song.epoch !== getProjectEpoch() || song.activation !== getProjectActivation()
    || state.projectTabBusy || state.isProjectLoading || state.projectRestoreError)
    throw new Error("The project changed. Generate a new song for this project.");
}

export async function generateYuE2Song(request: SongRequest, signal: AbortSignal, onStarted: (id: string) => void): Promise<YuE2Song> {
  const project = { epoch: getProjectEpoch(), activation: getProjectActivation() };
  assertCurrentSong(project);
  const problem = songProblem(request);
  if (problem) throw new Error(problem);
  if (signal.aborted) throw new Error("Song generation cancelled.");
  if (useProductionJob.getState().busy || recordingInProgress(useDAWStore.getState()))
    throw new Error("Finish the current task or recording before generating a song.");
  const result = runHubModel("yue2", { ...request, style: request.style.trim() });
  const { requestId } = useProductionJob.getState();
  const cancel = () => {
    const job = useProductionJob.getState();
    if (job.busy && job.requestId === requestId) void cancelProductionTask();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    onStarted(requestId);
    const { files, metadata } = await result;
    if (signal.aborted) throw new Error("Song generation cancelled.");
    assertCurrentSong(project);
    const filePath = files?.song, duration = metadata?.duration, seed = metadata?.seed;
    if (!filePath || !/\.wav$/i.test(filePath) || typeof duration !== "number" || !Number.isFinite(duration)
      || duration <= 0 || typeof seed !== "number" || !Number.isSafeInteger(seed) || seed < 0)
      throw new Error("YuE2 did not return a complete WAV and recording details.");
    return { ...project, filePath, duration, seed, truncated: metadata?.truncated === true,
      device: metadata?.device, decoderDevice: metadata?.decoderDevice };
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function insertYuE2Song(song: YuE2Song, startTime: number) {
  const check = () => {
    assertCurrentSong(song);
    const state = useDAWStore.getState();
    if (recordingInProgress(state) || isClipEditLocked(state) || !Number.isFinite(startTime) || startTime < 0)
      throw new Error("Stop recording and unlock the timeline before adding the song.");
  };
  check();
  const trackId = crypto.randomUUID();
  // An unsuccessful probe or playback publication must remove its provisional track.
  const added = await commandManager.runBatchAsync({
    type: "INSERT_YUE2_SONG", description: "Add YuE2 song",
    isCurrent: () => song.epoch === getProjectEpoch(),
  }, async () => {
    check();
    await commandManager.withBatchStep(() => useDAWStore.getState().importExternalMediaAtTimeline({
      trackId, name: "YuE2 song", filePath: song.filePath, startTime, duration: song.duration, sampleRate: 48000,
    }));
    check();
    const clip = useDAWStore.getState().tracks.find(t => t.id === trackId)?.clips[0];
    if (clip?.importStatus !== "ready" || !Number.isFinite(clip.duration)
      || Math.abs(clip.duration - song.duration) > 1 / 48000 + 1 / (clip.sampleRate || 48000))
      throw new Error("The generated recording is incomplete or its duration changed.");
  });
  if (!added) throw new Error(commandManager.getError() || "The timeline is busy. Try adding the song again.");
}

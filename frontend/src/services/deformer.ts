import { commandManager } from "../store/commands";
import { useDAWStore } from "../store/useDAWStore";
import { isClipEditLocked } from "../utils/clipEditLock";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { recordingInProgress } from "../utils/recordingStop";
import { stemSourceIdentity } from "../utils/stemWorkflow";
import { runHubModel } from "./hubModels";
import { cancelProductionTask, useProductionJob } from "./productionJobs";

export const deformerLabels = {
  drums: "Drums", bass: "Bass", vocals: "Vocals", piano: "Piano",
  ac_guitar: "Acoustic guitar", e_guitar: "Electric guitar", wind: "Winds",
  pitched_perc: "Pitched percussion", keys: "Keys", sitar: "Sitar",
  sfx: "Sound effects", strings: "Strings",
} as const;
export type DeformerStem = keyof typeof deformerLabels;
export type DeformerDevice = "auto" | "cpu";
export const deformerStems = Object.keys(deformerLabels) as DeformerStem[];

function source(trackId: string, clipId: string) {
  const state = useDAWStore.getState();
  const track = state.tracks.find(t => t.id === trackId);
  const clip = track?.clips.find(c => c.id === clipId);
  if (!clip || !clip.filePath || !state.showStemSeparation || state.stemSepTrackId !== trackId
    || state.stemSepClipId !== clipId || state.projectTabBusy || state.isProjectLoading || state.projectRestoreError)
    throw new Error("Select the source clip in the current project and try again.");
  if (track?.frozen || isClipEditLocked(state, clip) || recordingInProgress(state))
    throw new Error("Stop recording and unlock the source before separating stems.");
  if (clip.reversed || (clip.playbackRate ?? 1) !== 1 || (clip.pitchSemitones ?? 0) !== 0 || clip.warp || clip.launcherStretch)
    throw new Error("Render or glue the edited clip before separating stems.");
  if ((clip.importStatus && clip.importStatus !== "ready") || !Number.isFinite(clip.duration) || clip.duration <= 0
    || !Number.isFinite(clip.startTime) || clip.startTime < 0 || !Number.isFinite(clip.offset) || clip.offset < 0)
    throw new Error("Choose a loaded audio clip with a valid time range.");
  return clip;
}

/** DeFormer returns cropped WAVs. Only the input uses the original file offset. */
export async function separateDeformer(trackId: string, clipId: string, selected: DeformerStem[],
  device: DeformerDevice, signal: AbortSignal, onStarted: (requestId: string) => void) {
  const stems = deformerStems.filter(name => selected.includes(name));
  if (!stems.length || stems.length !== selected.length) throw new Error("Choose one or more different instruments.");
  if (commandManager.isBusy() || useProductionJob.getState().busy) throw new Error("Wait for the current task to finish.");
  const activation = getProjectActivation(), epoch = getProjectEpoch();
  const projectId = useDAWStore.getState().projectPersistentId;
  const clip = source(trackId, clipId), identity = stemSourceIdentity(clip);
  const assertCurrent = () => {
    if (signal.aborted) throw new Error("Separation cancelled.");
    if (activation !== getProjectActivation() || projectId !== useDAWStore.getState().projectPersistentId
      || stemSourceIdentity(source(trackId, clipId)) !== identity)
      throw new Error("The source clip or project changed. Start a new separation.");
  };
  assertCurrent();
  const pending = runHubModel("deformer", { filePath: clip.filePath, offset: clip.offset, duration: clip.duration, stems, device });
  const { requestId } = useProductionJob.getState();
  const cancel = () => {
    const job = useProductionJob.getState();
    if (job.busy && job.requestId === requestId) void cancelProductionTask();
  };
  signal.addEventListener("abort", cancel, { once: true });
  onStarted(requestId);
  try {
    const { files } = await pending;
    assertCurrent();
    const paths = stems.map(name => {
      const path = files?.[name];
      if (typeof path !== "string" || !/\.wav$/i.test(path) || path === clip.filePath)
        throw new Error("DeFormer did not return a separate WAV for every selected instrument.");
      return path;
    });
    if (new Set(paths).size !== stems.length) throw new Error("DeFormer returned duplicate audio files.");
    const firstIndex = useDAWStore.getState().tracks.findIndex(t => t.id === trackId) + 1;
    const inserted = await commandManager.runBatchAsync({
      type: "INSERT_DEFORMER_STEMS", description: "Separate stems with DeFormer",
      // Undo and Redo remain available when the original project tab is reactivated.
      isCurrent: () => getProjectEpoch() === epoch,
    }, async () => {
      for (const [index, stem] of stems.entries()) {
        assertCurrent();
        const newTrackId = crypto.randomUUID();
        await commandManager.withBatchStep(() => useDAWStore.getState().importExternalMediaAtTimeline({
          trackId: newTrackId, name: deformerLabels[stem], filePath: paths[index], startTime: clip.startTime,
          duration: clip.duration, sampleRate: clip.sampleRate, insertIndex: firstIndex + index,
        }));
        assertCurrent();
        const added = useDAWStore.getState().tracks.find(t => t.id === newTrackId)?.clips[0];
        if (added?.importStatus !== "ready" || !Number.isFinite(added.duration)
          || Math.abs(added.duration - clip.duration) > 1 / (added.sampleRate || 44100) + 1 / (clip.sampleRate || 44100))
          throw new Error("A stem did not match the selected clip length. No stems were added.");
      }
    });
    if (!inserted) throw new Error(commandManager.getError() || "The project changed while adding the stems.");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

import { useDAWStore } from "../store/useDAWStore";
import { ACE_MUSIC_FLASH_MODEL_ID, getAIWorkflow, mergeWorkflowParams, resolveAiMusicModelId } from "../data/aiWorkflows";
import { flashSongProblem } from "../utils/aceFlashSong";
import { cancelGenerationJob, startGenerationJob } from "./aiGenerationJobs";
import { applyGenerationArrangement, arrangementGenerationProblem, captureGenerationArrangement } from "../utils/arrangementGeneration";
import { insertArrangementGeneration } from "./arrangementGeneration";

export const cancelAITrackJob = (trackId: string) => cancelGenerationJob(`track:${trackId}`);

export async function startAITrackJob(trackId: string): Promise<void> {
  const state = useDAWStore.getState();
  const track = state.tracks.find(entry => entry.id === trackId);
  if (!track) return;
  const modelId = resolveAiMusicModelId(track.aiMusicModelId);
  const workflow = getAIWorkflow(track.aiWorkflow, modelId, "ai-track");
  const params = mergeWorkflowParams(workflow.id, track.aiWorkflowParams, modelId);
  const context = captureGenerationArrangement(state, params);
  const request = applyGenerationArrangement(params, modelId, context);
  if (modelId === ACE_MUSIC_FLASH_MODEL_ID) {
    const problem = flashSongProblem(workflow.id, request);
    if (problem) throw new Error(problem);
  }
  const startTime = context.start;
  await startGenerationJob({
    owner: `track:${trackId}`, trackId, modelId, workflowId: workflow.id,
    params: request,
    recovery: { startTime },
    valid: () => useDAWStore.getState().tracks.some(entry => entry.id === trackId)
      && !arrangementGenerationProblem(useDAWStore.getState(), context),
    update: progress => useDAWStore.getState().setAITrackGenerationState(trackId,
      progress.state === "error" ? "error" : progress.state === "idle" ? "idle"
        : progress.state === "loading" ? "loading" : "generating", progress),
    complete: (file, valid, recoveryJobId) => insertArrangementGeneration({ trackId, file, context, stillValid: valid, recoveryJobId }),
  });
}

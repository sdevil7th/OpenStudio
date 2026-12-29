import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { nativeBridge } from "./NativeBridge";
import { commitGeneratedClip } from "../store/actions/aiHistory";
import { getProjectEpoch } from "../utils/projectLifetime";
import { arrangementGenerationProblem, generatedArrangementPlacement, type GenerationArrangement } from "../utils/arrangementGeneration";

/** Shared by live jobs and journal restart/import. Never edit the source audio. */
export async function insertArrangementGeneration(options: {
  trackId: string; file: string; context: GenerationArrangement; recoveryJobId?: string; stillValid?: () => boolean;
}) {
  const epoch = getProjectEpoch(), initial = useDAWStore.getState();
  const valid = () => epoch === getProjectEpoch() && (!options.stillValid || options.stillValid())
    && !arrangementGenerationProblem(useDAWStore.getState(), options.context);
  if (!valid()) throw new Error("The generation arrangement changed before insertion.");
  const info = await nativeBridge.importMediaFile(options.file);
  if (!info?.filePath || !Number.isFinite(info.duration) || info.duration <= 0) throw new Error("Failed to prepare generated audio: missing or unreadable file.");
  if (!valid()) throw new Error("The generation arrangement changed during media preparation.");
  const state = useDAWStore.getState(), sourceTrack = state.tracks.find(track => track.id === options.trackId);
  if (!sourceTrack || sourceTrack.frozen || !["ai", "audio"].includes(sourceTrack.type)) throw new Error("Choose an editable audio or AI destination track.");
  const placement = generatedArrangementPlacement(options.context, info.duration);
  const overlap = sourceTrack.clips.some(clip => clip.startTime < placement.startTime + placement.duration && clip.startTime + clip.duration > placement.startTime)
    || (sourceTrack.midiClips ?? []).some(clip => clip.startTime < placement.startTime + placement.duration && clip.startTime + clip.duration > placement.startTime);
  const alternative = options.context.mode !== "track" && options.context.mode !== "continue-clip" || overlap;
  const track = alternative ? createDefaultTrack(crypto.randomUUID(), `AI alternative - ${options.context.target}`.slice(0, 160), sourceTrack.color, "audio", state.tracks) : sourceTrack;
  const clip: AudioClip = { id: crypto.randomUUID(), filePath: info.filePath, name: `AI ${options.context.target}`.slice(0, 160), ...placement,
    sampleRate: info.sampleRate, sourceLength: info.duration, recoveryJobId: options.recoveryJobId,
    color: track.color, volumeDB: 0, fadeIn: 0, fadeOut: 0 };
  await commitGeneratedClip(useDAWStore.setState, useDAWStore.getState, { clip, trackId: track.id,
    newTrack: alternative ? track : undefined, insertAfterTrackId: sourceTrack.id, stillValid: valid,
    description: `Insert AI ${options.context.mode === "inpaint-selection" ? "replacement alternative" : "arrangement audio"}` });
  if (info.duration - placement.offset < options.context.end - options.context.start - .01)
    initial.showToast("The model finished before the target end. Only available audio was inserted; the full candidate is in AI history.", "info");
}

import { useDAWStore } from "../store/useDAWStore";
import type { DialogueTake } from "../utils/dialogue";
import { parseDialogueMicSource } from "../utils/dialogueMicSource";
import type { VocalSource } from "../utils/productionDocument";
import { getProjectActivation } from "../utils/projectLifetime";
import { overlappingCharacterCues, timingSpeakerName } from "./overlappingDialogue";
import { runProductionTask } from "./productionJobs";
import { editProductionDocument } from "./productionWorkflows";

export interface DialogueMicRequest {
  cueId: string;
  otherCueId: string;
  stereoTakeId: string;
  anchor: number;
  firstChannel: 0 | 1;
  confirmed: boolean;
}


export async function createDialogueMicTakes(input: DialogueMicRequest, stillOpen: () => boolean = () => true): Promise<[string, string]> {
  const state = useDAWStore.getState();
  const doc = state.productionDocument, projectId = state.projectPersistentId, activation = getProjectActivation();
  const a = doc.cues.find(c => c.id === input.cueId), b = doc.cues.find(c => c.id === input.otherCueId);
  if (!a || !b || !overlappingCharacterCues(a, [b]).length) throw new Error("Choose two overlapping cues assigned to different speakers.");
  if (!input.confirmed || (input.firstChannel !== 0 && input.firstChannel !== 1)) throw new Error("Assign one microphone channel to each speaker.");
  const stereo = a.dialogue?.takes.find(t => t.id === input.stereoTakeId);
  const original = doc.voices.find(v => v.id === stereo?.voiceId);
  if (!stereo || !original || original.channelSource || !/\.(wav|flac)$/i.test(original.filePath)) throw new Error("Choose a retained stereo WAV or FLAC for the current cue.");
  if (!Number.isFinite(input.anchor) || input.anchor < 0 || input.anchor >= 86400) throw new Error("Enter the timeline start of the retained stereo take.");
  const current = () => {
    const live = useDAWStore.getState();
    if (!stillOpen() || live.productionDocument !== doc || live.projectPersistentId !== projectId || activation !== getProjectActivation()
        || live.cueDrafts.has(a.id) || live.cueDrafts.has(b.id))
      throw new Error("The project, speaker selection or cue changed. Reopen the microphone pair.");
  };
  current();
  const cues = [a, b];
  const windows = cues.map((cue, i) => {
    const at = cue.start - input.anchor, duration = cue.end - cue.start;
    if (at < -1e-7 || at + duration > stereo.duration + 1e-7 || duration < .5 || duration > 20)
      throw new Error("Both full 0.5–20 second cue windows must fit in this retained take. Check its timeline start.");
    return {channel: i === 0 ? input.firstChannel : 1 - input.firstChannel, offset: stereo.offset + Math.max(0, at), duration};
  });
  const expected = original.speech?.sha256 ?? original.design?.origin.sampleSha256
    ?? doc.voices.find(v => v.channelSource?.originalVoiceId === original.id)?.channelSource?.sourceSha256;
  const reply = await runProductionTask("dialogueSplitMicrophones", {projectId, filePath: original.filePath, windows,
    takeOffset: stereo.offset, takeDuration: stereo.duration, ...(expected ? {expectedSha256: expected} : {})});
  current();
  const stems = reply.stems;
  if (reply.success !== true || !Array.isArray(stems) || stems.length !== 2 || (expected && reply.sourceSha256 !== expected))
    throw new Error("Both complete microphone files are required.");
  const voices = [...doc.voices];
  const chosen = windows.map((window, i) => {
    const stem = stems.find((v: unknown) => v && typeof v === "object" && "channel" in v && v.channel === window.channel);
    if (!stem || typeof stem.filePath !== "string" || !stem.filePath.toLowerCase().endsWith(".wav") || stem.filePath === original.filePath)
      throw new Error("Missing isolated microphone output.");
    const origin = parseDialogueMicSource({originalVoiceId: original.id, sourceSha256: reply.sourceSha256, sampleRate: reply.sampleRate,
      channel: stem.channel, sourceStartFrame: stem.sourceStartFrame, sourceFrameCount: stem.sourceFrameCount, monoSha256: stem.monoSha256});
    const frame = (t: number) => Math.ceil(t * origin.sampleRate - 1e-7);
    if (origin.sourceStartFrame !== frame(window.offset) || origin.sourceFrameCount !== frame(window.offset + window.duration) - frame(window.offset))
      throw new Error("The mono take belongs to a different source interval.");
    const label = `${timingSpeakerName(doc, cues[i]).slice(0, 174)} · ${origin.channel === 0 ? "Left" : "Right"} microphone`;
    let voice = voices.find(v => v.filePath === stem.filePath && v.channelSource?.monoSha256 === origin.monoSha256
      && v.channelSource.originalVoiceId === original.id && v.channelSource.channel === window.channel
      && v.channelSource.sourceSha256 === origin.sourceSha256 && v.channelSource.sourceStartFrame === origin.sourceStartFrame);
    if (!voice) {
      voice = {id: crypto.randomUUID(), name: label, filePath: stem.filePath, evidence: original.evidence,
        rights: original.rights, channelSource: origin} satisfies VocalSource;
      voices.push(voice);
    }
    const duration = Math.min(window.duration, origin.sourceFrameCount / origin.sampleRate);
    const take: DialogueTake = cues[i].dialogue!.takes.find(t => t.voiceId === voice.id && t.offset === 0 && t.duration === duration)
      ?? {id: crypto.randomUUID(), voiceId: voice.id, label, offset: 0, duration};
    return {take, voice};
  });
  if (chosen[0].voice.filePath === chosen[1].voice.filePath || chosen[0].voice.channelSource?.monoSha256 === chosen[1].voice.channelSource?.monoSha256)
    throw new Error("The microphone outputs must be distinct.");
  const replacements = new Map(cues.map((cue, i) => {
    const dialogue = cue.dialogue!, take = chosen[i].take;
    if (dialogue.takes.includes(take)) return [cue.id, cue];
    return [cue.id, {...cue, dialogue: {...dialogue, status: dialogue.accepted ? dialogue.status : "recorded" as const, takes: [...dialogue.takes, take]}}];
  }));
  editProductionDocument({...doc, voices, cues: doc.cues.map(c => replacements.get(c.id) ?? c)}, "Create two isolated microphone takes");
  return [chosen[0].take.id, chosen[1].take.id];
}

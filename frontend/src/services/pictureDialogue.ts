import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import type { AlignmentLanguage } from "../utils/speechWordTiming";
import { importScriptRows } from "../utils/dialogueCsv";
import { productionLibrary, runProductionTask } from "./productionJobs";
import { editProductionDocument } from "./productionWorkflows";

export interface PictureDraftLine {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker: string;
  channel: "mix" | "left" | "right";
}
export interface PictureDraft {
  epoch: number;
  clipId: string;
  clipName: string;
  identity: string;
  start: number;
  end: number;
  language: AlignmentLanguage;
  channelMode: "mix" | "microphones";
  selectedLineId: string;
  sourceBytes: number;
  sourceModified: number;
  lines: PictureDraftLine[];
}
export const hasPictureDialogue = (c: AudioClip) =>
  !!(c.linkedVideo?.pictureEnabled && c.linkedVideo.hasAudio && !c.linkedVideo.audioRemoved);
function identity(clip: AudioClip) {
  const v = clip.linkedVideo!;
  return JSON.stringify([
    clip.id,
    clip.filePath,
    clip.offset,
    clip.startTime,
    clip.duration,
    v.filePath,
    v.sourceBytes,
    v.sourceModified,
    v.audioStream,
    v.audioStartTimestamp,
    v.sourceSha256,
    v.preparedAudioSha256,
  ]);
}
export function pictureDraftMatchesClip(draft: PictureDraft, clip?: AudioClip) {
  return !!clip && hasPictureDialogue(clip) && identity(clip) === draft.identity;
}

// Identity checks keep a late event from an unmounted editor from changing a new or restored draft.
export function updatePictureDraft(expected: PictureDraft, change: Pick<PictureDraft, "lines" | "selectedLineId"> | null) {
  useDAWStore.setState(state =>
    !state.isProjectLoading && getProjectEpoch() === expected.epoch && state.pictureDialogueDraft === expected
      ? { pictureDialogueDraft: change ? { ...expected, ...change } : null }
      : state
  );
}
function liveClip(id: string) {
  const s = useDAWStore.getState();
  const clip = s.tracks
    .filter((t) => t.linkedVideoOwner)
    .flatMap((t) => t.clips)
    .find((c) => c.id === id && hasPictureDialogue(c));
  if (!clip || s.isProjectLoading || s.projectRestoreError)
    throw Error("Choose a linked picture with its prepared audio.");
  return clip;
}
export async function draftPictureDialogue(
  clipId: string,
  start: number,
  end: number,
  language: AlignmentLanguage,
  mode: "mix" | "microphones",
): Promise<PictureDraft> {
  if (useDAWStore.getState().pictureDialogueDraft)
    throw Error("Import or discard the current picture draft before starting another.");
  const clip = liveClip(clipId),
    signature = identity(clip),
    activation = getProjectActivation(),
    duration = end - start;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < clip.startTime ||
    end > clip.startTime + clip.duration + 1e-8 ||
    duration < 0.25 ||
    duration > 300
  )
    throw Error("Choose 0.25 to 300 seconds inside the timeline picture.");
  const result = await runProductionTask("pictureDialogueDraft", {
    filePath: clip.filePath,
    offset: clip.offset + start - clip.startTime,
    duration,
    language,
    channelMode: mode,
  });
  if (activation !== getProjectActivation() || signature !== identity(liveClip(clipId)) || useDAWStore.getState().pictureDialogueDraft)
    throw Error("The picture changed while drafting.");
  if (
    result.language !== language ||
    !Array.isArray(result.rows) ||
    result.rows.length > 256 ||
    typeof result.sourceBytes !== "number" ||
    !Number.isSafeInteger(result.sourceBytes) ||
    result.sourceBytes <= 0 ||
    typeof result.sourceModified !== "number" ||
    !Number.isSafeInteger(result.sourceModified)
  )
    throw Error("Invalid picture transcription response.");
  const lines: PictureDraftLine[] = result.rows.map((row) => {
    if (
      !row ||
      typeof row.text !== "string" ||
      !row.text.trim() ||
      row.text.length > 1000 ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end) ||
      row.start < 0 ||
      row.end <= row.start ||
      row.end > duration ||
      !(mode === "mix" ? row.channel === "mix" : row.channel === "left" || row.channel === "right")
    )
      throw Error("Invalid draft segment.");
    return {
      id: crypto.randomUUID(),
      start: start + row.start,
      end: start + row.end,
      text: row.text,
      channel: row.channel,
      speaker: row.channel === "left" ? "Left microphone" : row.channel === "right" ? "Right microphone" : "",
    };
  });
  const draft: PictureDraft = {
    clipId,
    clipName: clip.name,
    identity: signature,
    epoch: getProjectEpoch(),
    start,
    end,
    language,
    channelMode: mode,
    selectedLineId: lines[0]?.id ?? "",
    sourceBytes: result.sourceBytes,
    sourceModified: result.sourceModified,
    lines,
  };
  useDAWStore.setState({ pictureDialogueDraft: draft });
  return draft;
}
export function splitDraftLine(line: PictureDraftLine, time: number): PictureDraftLine[] {
  const words = line.text.trim().split(/\s+/);
  if (words.length < 2 || !(time > line.start && time < line.end))
    throw Error("Place the playhead inside a line containing two or more words.");
  const cut = Math.max(
    1,
    Math.min(words.length - 1, Math.round((words.length * (time - line.start)) / (line.end - line.start))),
  );
  return [
    { ...line, end: time, text: words.slice(0, cut).join(" ") },
    { ...line, id: crypto.randomUUID(), start: time, text: words.slice(cut).join(" ") },
  ];
}
export function mergeDraftLines(first: PictureDraftLine, second: PictureDraftLine): PictureDraftLine {
  if (first.speaker.trim() !== second.speaker.trim() || first.channel !== second.channel)
    throw Error("Choose adjacent lines from the same speaker and input channel.");
  const text = (first.text.trim() + " " + second.text.trim()).trim();
  if (text.length > 1000) throw Error("The merged line exceeds 1,000 characters.");
  return { ...first, start: Math.min(first.start, second.start), end: Math.max(first.end, second.end), text };
}
export async function applyPictureDraft(draft: PictureDraft) {
  const document = useDAWStore.getState().productionDocument;
  const activation = getProjectActivation();
  const current = () =>
    activation === getProjectActivation() && draft.epoch === getProjectEpoch() &&
    useDAWStore.getState().pictureDialogueDraft === draft && identity(liveClip(draft.clipId)) === draft.identity;
  if (!current()) throw Error("The reviewed picture changed. Draft the current range again.");
  if (
    !draft.lines.length ||
    draft.lines.length > 256 ||
    draft.lines.some(
      (row) =>
        !row.text.trim() ||
        row.text.length > 1000 ||
        row.speaker.trim().length > 100 ||
        !Number.isFinite(row.start) ||
        !Number.isFinite(row.end) ||
        row.start < draft.start ||
        row.end > draft.end + 1e-8 ||
        row.end <= row.start,
    )
  )
    throw Error("Review every line's text, speaker and timing inside the selected range.");
  const clip = liveClip(draft.clipId),
    picture = clip.linkedVideo!;
  const [stat, original] = await Promise.all(
    [clip.filePath, picture.filePath].map((filePath) => productionLibrary("linkedPictureStat", { filePath })),
  );
  if (
    !current() ||
    document !== useDAWStore.getState().productionDocument ||
    stat.exists !== true ||
    stat.sourceBytes !== draft.sourceBytes ||
    stat.sourceModified !== draft.sourceModified ||
    original.exists !== true ||
    original.sourceBytes !== picture.sourceBytes ||
    original.sourceModified !== picture.sourceModified
  )
    throw Error("The project or prepared audio changed. Check the current picture before importing.");
  const next = importScriptRows(
    document,
    draft.lines.map((row) => ({
      speaker: row.speaker.trim(),
      source: row.text.trim(),
      start: row.start,
      end: row.end,
      language: draft.language,
      target: "",
      targetLanguage: "",
    })),
  );
  editProductionDocument(next, "Import reviewed dialogue from picture");
  updatePictureDraft(draft, null);
  return next.cues[document.cues.length].id;
}

import type { AudioClip, Track } from "../store/useDAWStore";
import { acceptanceMatches, type DialogueCharacter, type DialogueTake } from "./dialogue";
import { placementEdited } from "./dialoguePlacement";
import { bindingFor, languageOf, revisionMatches } from "./dialogueVariants";
import type { LyricCue, ProductionDocument, VocalSource } from "./productionDocument";
import { languageMatches, speechScriptMatches } from "./speechControls";
import { engineLanguageTag } from "./cloneLanguages";
import { forSpeechLine, prepareSpeech, type SpeechPreparation } from "./speechPreparation";

export const dialogueWorkflowFilters = [
  "Missing voice", "Needs translation review", "Needs generation", "Ready to review", "Too long", "Timeline out of date",
] as const;
type WorkflowFlag = typeof dialogueWorkflowFilters[number];
type PlacedClip = { clip: AudioClip; track: Track };

export function compatibleCueCast(cue: LyricCue | null, character?: DialogueCharacter) {
  const cast = bindingFor(cue, character);
  const language = cue?.dialogue?.language === "und" ? character?.language : cue?.dialogue?.language;
  return cast && languageMatches(language, cast.language) ? cast : undefined;
}

export function canReviewSource(cue: LyricCue, source?: VocalSource, preparation?: SpeechPreparation) {
  if (!source) return false;
  // An explicitly attached recording may come from a different cue. Only verify
  // captured generation inputs when this cue actually owns the source.
  const speech = source.speech;
  if (speech?.cue.id === cue.id && !speech.narration) {
    if (!speechScriptMatches(speech.cue, cue)) return false;
    // Evaluate the saved take with its own language, even when the current
    // picker is set to a different voice or the local job history is gone.
    const language = speech.provider === "windows-local" ? speech.language : engineLanguageTag(speech.provider, speech.language);
    if (!language) return false;
    const text = cue.text.trim();
    try {
      const script = preparation?.dictionary.length
        ? prepareSpeech(text, language, speech.provider, forSpeechLine(preparation, cue.id, cue.dialogue?.characterId))
        : undefined;
      return (speech.script?.spokenText ?? speech.text) === (script?.spokenText ?? text);
    } catch {
      return false;
    }
  }
  const design = source.design;
  if (design?.cueId === cue.id) {
    return design.text === cue.text.trim() && languageMatches(cue.dialogue?.language, design.language);
  }
  return true;
}

export function takeDisplayName(take: DialogueTake, takes: DialogueTake[]) {
  if (takes.some(other => other.id !== take.id && other.label === take.label)) {
    return `${take.label} (take ${takes.indexOf(take) + 1})`;
  }
  return take.label;
}

export function dialogueCueSheet(document: ProductionDocument, tracks: Track[]) {
  const cues = document.cues.filter(cue => cue.kind === "speech");
  const cuesById = new Map(cues.map(cue => [cue.id, cue]));
  const characters = new Map(document.characters?.map(character => [character.id, character]));
  const voices = new Map(document.voices.map(voice => [voice.id, voice]));
  const placements = new Map<string, PlacedClip[]>();
  for (const track of tracks) {
    for (const clip of track.clips) {
      const owner = clip.dialoguePlacement;
      if (!owner || owner.clipId !== clip.id) continue;
      const previous = placements.get(owner.cueId);
      if (previous) previous.push({ track, clip });
      else placements.set(owner.cueId, [{ track, clip }]);
    }
  }

  const rows = cues.map(cue => {
    const dialogue = cue.dialogue;
    const character = dialogue && characters.get(dialogue.characterId);
    const takes = dialogue?.takes ?? [];
    const approved = dialogue?.status === "approved" && acceptanceMatches(cue, dialogue)
      ? takes.find(take => take.id === dialogue.accepted?.takeId) : undefined;
    const placed = placements.get(cue.id) ?? [];
    const flags: WorkflowFlag[] = [];
    if (!compatibleCueCast(cue, character)) flags.push("Missing voice");
    if (cue.translation && !revisionMatches(cuesById.get(cue.translation.source.id), cue.translation))
      flags.push("Needs translation review");
    if (!approved) {
      const canReview = takes.some(take => canReviewSource(cue, voices.get(take.voiceId), document.speechPreparation));
      flags.push(canReview ? "Ready to review" : "Needs generation");
    }
    const slot = cue.end - cue.start + 1e-7;
    if (approved ? approved.duration > slot : takes.some(take => take.duration > slot)) flags.push("Too long");
    if (placed.length > 1 || placed.some(({ clip }) =>
      !approved || clip.dialoguePlacement?.takeId !== approved.id || clip.dialoguePlacement.voiceId !== approved.voiceId ||
      clip.startTime !== cue.start || clip.offset !== approved.offset || clip.duration !== approved.duration ||
      placementEdited(clip, voices)
    )) flags.push("Timeline out of date");
    return { cue, character, approved, placed, flags };
  });
  return { cues, rows, byId: new Map(rows.map(row => [row.cue.id, row])), voices };
}

export function matchesCueFilter(
  row: ReturnType<typeof dialogueCueSheet>["rows"][number], filter: string, query: string,
) {
  const { cue, character, flags } = row;
  if (filter !== "all" && (cue.dialogue?.status ?? "draft") !== filter && !flags.some(flag => flag === filter)) return false;
  const term = query.trim().toLowerCase();
  return !term || [cue.text, cue.dialogue?.language, character?.name].some(value => value?.toLowerCase().includes(term));
}

// Review follows the sorted cue list. A manually opened alternate temporarily
// occupies its sibling's lane without changing the selected delivery version.
export function dialogueSceneReview(
  sheet: ReturnType<typeof dialogueCueSheet>,
  ordered: LyricCue[],
  cue: LyricCue,
  hasDraft: (id: string) => boolean,
) {
  const locale = languageOf(cue);
  const language = ordered.filter(line => languageOf(line) === locale);
  const scene = language.filter(line => !line.translation || line.translation.selected);
  const alternate = cue.translation && !cue.translation.selected ? cue.translation.source.id : undefined;
  const lane = alternate
    ? language.filter(line => line === cue || !line.translation ||
        (line.translation.selected && line.translation.source.id !== alternate))
    : scene;
  const index = lane.indexOf(cue);
  let next: LyricCue | undefined;
  for (let step = 1; step < lane.length; step++) {
    const line = lane[(index + step) % lane.length];
    if (!sheet.byId.get(line.id)?.approved) {
      next = line;
      break;
    }
  }
  let approved = 0;
  let blocker = alternate ? "Select this translation in Dialogue before inserting the scene." : "";
  for (const line of scene) {
    const row = sheet.byId.get(line.id);
    if (row?.approved) approved++;
    if (blocker) continue;
    if (row?.placed.length) blocker = "A line is already on the timeline. Replace or detach it first.";
    else if (hasDraft(line.id)) blocker = "Save all edits in this language before inserting the scene.";
    else if (row?.flags.includes("Needs translation review")) blocker = "Review the changed source in Dialogue first.";
    else if (!row?.approved || row.flags.includes("Too long")) blocker = "Approve a fitting take for every line in this language.";
  }
  return { lane, next, count: scene.length, approved, blocker };
}

export function dialoguePlacementReview(
  sheet: ReturnType<typeof dialogueCueSheet>,
  cue: LyricCue,
  take?: DialogueTake,
) {
  const placements = sheet.byId.get(cue.id)?.placed;
  if (!placements?.length) return;
  const { clip, track } = placements[0];
  const edited = placementEdited(clip, sheet.voices);
  // Match the managed-placement decision in insertVocalCue, including a
  // re-timed cue that still uses the same recording.
  const replace = edited || clip.dialoguePlacement?.takeId !== take?.id || clip.startTime !== cue.start ||
    clip.duration !== take?.duration || clip.offset !== take?.offset;
  let blocker = "";
  if (placements.length > 1) blocker = "Multiple clips claim this line. Detach the extra placements in Dialogue.";
  else if (edited) blocker = "The timeline clip has been edited. Detach it in Dialogue or keep both takes.";
  else if (track.frozen || track.linkedVideoOwner) blocker = "Unlock the placement track first.";
  return { clip, track, replace, blocker };
}

export function describeTakePlacement(sheet: ReturnType<typeof dialogueCueSheet>, cueId: string) {
  const row = sheet.byId.get(cueId);
  if (!row || (!row.approved && !row.placed.length)) return "";
  const takes = row.cue.dialogue?.takes ?? [];
  const timeline = row.placed.map(({ clip, track }) => {
    const owner = clip.dialoguePlacement!;
    const take = takes.find(item => item.id === owner.takeId);
    const voice = sheet.voices.get(owner.voiceId);
    const name = take ? takeDisplayName(take, takes) : `${voice?.name ?? owner.takeId} (removed take)`;
    const source = voice?.filePath === clip.filePath ? name : `${clip.name} (source changed since placing ${name})`;
    return `${source} on ${track.name}${track.muted || clip.muted ? " (muted)" : ""}`;
  });
  const approved = row.approved ? takeDisplayName(row.approved, takes) : "none";
  return `On timeline: ${timeline.join("; ") || "no managed placement"}. Approved: ${approved}.`;
}

import { useDAWStore } from "../store/useDAWStore";
import { engineLanguageTag } from "../utils/cloneLanguages";
import type { LyricCue, ProductionDocument } from "../utils/productionDocument";
import { alignmentLanguage, alignmentWords, parseManualWordTiming, parseReviewedStarts, parseTakeWindowIdentity,
  type AlignmentLanguage, type DialogueWordAlignment, type TakeWindowIdentity, type WordSuggestions } from "../utils/speechWordTiming";
import { currentWordTake, estimateDialogueWords, wordTake } from "./dialogue";
import { productionLibrary } from "./productionJobs";
import { editProductionDocument } from "./productionWorkflows";
import { referenceTranscriptionStatus } from "./referenceTranscript";
import { nativeBridge } from "./NativeBridge";

export interface SpeakerTakeSelection { cueId: string; takeId: string }
type Target = ReturnType<typeof wordTake>;
export interface SpeakerTimingReview {
  target: Target;
  character: string;
  sha256: string;
  words: {word: string; at?: number}[];
  starts: (number | undefined)[];
  alignment?: DialogueWordAlignment;
  manualSource?: TakeWindowIdentity;
  suggestions?: WordSuggestions;
  newSuggestions?: boolean;
}
export type OverlapReview = [SpeakerTimingReview, SpeakerTimingReview];

export class OverlapModelNeeded extends Error {
  constructor(readonly language: AlignmentLanguage) {
    super("Download the word alignment model for the selected recordings.");
  }
}

export function overlappingCharacterCues(cue: LyricCue, candidates: LyricCue[]) {
  const speaker = cue.dialogue?.characterId;
  if (!speaker || cue.kind !== "speech") return [];
  return candidates.filter(other => other.kind === "speech" && other.dialogue?.characterId
    && other.dialogue.characterId !== speaker && cue.start < other.end && other.start < cue.end);
}

export function timingSpeakerName(doc: ProductionDocument, cue: LyricCue) {
  const characters = doc.characters ?? [];
  const speaker = characters.find(c => c.id === cue.dialogue?.characterId);
  if (!speaker) return "";
  const peers = characters.filter(c => c.name.trim().toLowerCase() === speaker.name.trim().toLowerCase());
  return peers.length > 1 ? `${speaker.name} (${peers.indexOf(speaker) + 1})` : speaker.name;
}

function validateTarget(target: Target, needsSharedTimeline: boolean) {
  const {cue, take, voice, dialogue} = target;
  const language = alignmentLanguage(dialogue.language);
  if (!language || !/\.(wav|flac)$/i.test(voice.filePath) || take.duration < .5 || take.duration > 20)
    throw new Error("Each speaker needs an English, Spanish or German cue and an isolated 0.5–20 second WAV or FLAC take.");
  if (needsSharedTimeline && take.duration > cue.end - cue.start + 1e-7)
    throw new Error("Fit each take inside its saved cue before reviewing their shared timeline.");
  const scriptWords = alignmentWords(cue.text.trim(), language);
  const generated = voice.speech;
  const generatedLanguage = generated && generated.provider !== "windows-local" ? engineLanguageTag(generated.provider,generated.language) : generated?.language;
  if (generated && (generated.cue.text.trim() !== cue.text.trim()
      || alignmentLanguage(generatedLanguage) !== language
      || (generated.cue.assignment?.characterId && generated.cue.assignment.characterId !== dialogue.characterId)))
    throw new Error("The generated take belongs to a different script, language or speaker. Choose the matching take.");
  if (target.measured) {
    const heard = target.measured.flatMap(w => alignmentWords(w.word, language));
    const normalize = (s: string) => s.toLowerCase().replace(/’/g, "'");
    if (heard.length !== target.measured.length || heard.length !== scriptWords.length
        || heard.some((word, i) => normalize(word) !== normalize(scriptWords[i])))
      throw new Error("The spoken words differ from the saved cue. Choose a take that matches this script.");
  }
}

function reusableAlignment({cue, dialogue, take}: Target) {
  const saved = take.alignment;
  return saved?.text === cue.text.trim() && saved.language === alignmentLanguage(dialogue.language) ? saved : undefined;
}

async function verifyFile(target: Target, sha256: string) {
  await productionLibrary("speechAlignmentVerify", {filePath: target.voice.filePath, sourceSha256: sha256});
  currentWordTake(target);
}

function savedManual(target: Target) {
  const map = target.take.manualWordTiming;
  return map && map.text === target.cue.text.trim() && map.characterId === target.dialogue.characterId
    && map.language === alignmentLanguage(target.dialogue.language) ? map : undefined;
}

async function prepareSpeaker(target: Target, allowManual: boolean, standalone = false): Promise<SpeakerTimingReview> {
  const {take, voice, measured} = target;
  const character = timingSpeakerName(target.doc, target.cue) || (standalone ? take.label : "");
  if (!character) throw new Error("Assign each cue to a saved character.");

  const previous = reusableAlignment(target);
  let alignment: DialogueWordAlignment | undefined;
  let sha256: string;
  let words: {word: string; at: number}[];
  if (measured && voice.speech) {
    words = measured;
    sha256 = voice.speech.sha256;
    await verifyFile(target, sha256);
  } else if (previous) {
    alignment = previous;
    words = previous.words;
    sha256 = previous.sourceSha256;
    await verifyFile(target, sha256);
  } else if (savedManual(target) || allowManual) {
    const saved = savedManual(target);
    const raw = await productionLibrary("speechAlignmentInspect", {filePath: voice.filePath, offset: take.offset, duration: take.duration});
    currentWordTake(target);
    const identity = parseTakeWindowIdentity(raw, take, take.manualWordTiming?.sourceSha256
      ?? voice.speech?.sha256 ?? voice.design?.origin.sampleSha256 ?? voice.channelSource?.monoSha256);
    const tokens = alignmentWords(target.cue.text.trim(), alignmentLanguage(target.dialogue.language));
    return {target, character, sha256: identity.sourceSha256, manualSource: identity,
      suggestions: saved?.suggestions, words: tokens.map(word => ({word})), starts: tokens.map((_, i) => saved?.starts[i])};
  } else {
    const proposal = await estimateDialogueWords(target, true);
    if ("partial" in proposal) {
      const words = alignmentWords(proposal.text, proposal.language).map(word => ({word}));
      const starts: (number | undefined)[] = words.map(() => undefined);
      for (const hint of proposal.suggestions.words) starts[hint.index] = hint.at;
      return {target, character, words, starts, sha256: proposal.sourceSha256, manualSource: proposal,
        newSuggestions: true, suggestions: proposal.suggestions};
    }
    alignment = proposal;
    words = alignment.words;
    sha256 = alignment.sourceSha256;
  }
  const starts = (measured || previous) && take.reviewedWordStarts
    ? [...take.reviewedWordStarts] : words.map(word => word.at);
  return {target, character, sha256, words, starts, alignment};
}

export async function prepareSingleWordReview(cueId: string, takeId: string, stillOpen: () => boolean) {
  const target = wordTake(cueId, takeId);
  currentWordTake(target);
  validateTarget(target, false);
  const review = await prepareSpeaker(target, false, true);
  currentWordTake(target);
  if (!stillOpen()) throw new Error("The selected take changed. Review its current words again.");
  return review;
}

/** Reference assignments are explicit. No speaker identity is inferred from a mixed soundtrack. */
export async function prepareOverlapReview(first: SpeakerTakeSelection, second: SpeakerTakeSelection,
  isolated: boolean, stillOpen: () => boolean = () => true, mode: "estimate" | "manual" = "estimate"): Promise<OverlapReview> {
  if (!isolated) throw new Error("Confirm that each recording contains only its assigned speaker.");
  const a = wordTake(first.cueId, first.takeId), b = wordTake(second.cueId, second.takeId);
  if (!overlappingCharacterCues(a.cue, [b.cue]).length)
    throw new Error("Choose intersecting saved cues assigned to two different characters.");
  for (const target of [a, b]) validateTarget(target, true);
  if (Math.max(a.cue.start, b.cue.start) >= Math.min(a.cue.start + a.take.duration, b.cue.start + b.take.duration))
    throw new Error("The two selected recordings do not overlap on the project timeline.");
  if (a.voice.id === b.voice.id || a.voice.filePath === b.voice.filePath)
    throw new Error("Choose a separate isolated source recording for each speaker.");
  const check = () => {
    if (!stillOpen()) throw new Error("The speaker selection changed. Review the current pair again.");
    currentWordTake(a);
    currentWordTake(b);
  };
  check();
  const languages = new Set<AlignmentLanguage>();
  for (const target of [a, b]) {
    const language = alignmentLanguage(target.dialogue.language);
    if (mode === "estimate" && language && !target.measured && !reusableAlignment(target) && !savedManual(target)) languages.add(language);
  }
  for (const language of languages) {
    const status = await referenceTranscriptionStatus(language);
    check();
    if (!status.available) throw new Error("Local word alignment is unavailable on this platform.");
    if (!status.runtimeReady) throw new Error("Set up the local speech runtime in Speech & Voices → Voice reference.");
    if (!status.ready) throw new OverlapModelNeeded(language);
  }
  const left = await prepareSpeaker(a, mode === "manual");
  check();
  const right = await prepareSpeaker(b, mode === "manual");
  check();
  if (left.sha256 === right.sha256)
    throw new Error("Both takes contain the same recording. Choose a separate isolated source for each speaker.");
  return [left, right];
}

export function applyOverlapReview(review: OverlapReview, starts: [number[], number[]],
  stillOpen: () => boolean = () => true) {
  return applyWordReview(review, starts, stillOpen, "Apply overlapping speaker word timings");
}

export function applySingleWordReview(review: SpeakerTimingReview, starts: number[], stillOpen: () => boolean) {
  return applyWordReview([review], [starts], stillOpen, "Apply reviewed dialogue word timings");
}

async function applyWordReview(review: [SpeakerTimingReview] | OverlapReview, starts: number[][], stillOpen: () => boolean, description: string) {
  const current = () => {
    if (!stillOpen()) throw new Error("The speaker selection changed. Review the current pair again.");
    for (const {target} of review) currentWordTake(target);
  };
  current();
  const replacements = review.map(({target, words, alignment, manualSource, suggestions}, i) => {
    const checked = parseReviewedStarts(starts[i], words, target.take.duration);
    const { reviewedWordStarts: _old, manualWordTiming: _previousManual, ...take } = target.take;
    if (manualSource) {
      const manual = parseManualWordTiming({...manualSource, version: 1, characterId: target.dialogue.characterId,
        text: target.cue.text.trim(), language: alignmentLanguage(target.dialogue.language), starts: checked, suggestions}, take);
      const {alignment: _obsoleteEstimate, ...untimed} = take;
      return {...untimed, manualWordTiming: manual};
    }
    return {...take, ...(alignment ? {alignment} : {}),
      ...(checked.some((at, index) => at !== words[index].at) ? {reviewedWordStarts: checked} : {})};
  });
  for (const {target, sha256} of review) {
    await verifyFile(target, sha256);
    current();
  }
  const doc = review[0].target.doc;
  const cues = doc.cues.map(cue => {
    const i = review.findIndex(speaker => speaker.target.cue.id === cue.id);
    if (i < 0 || !cue.dialogue) return cue;
    const take = replacements[i];
    return {...cue, dialogue: {...cue.dialogue, takes: cue.dialogue.takes.map(t => t.id === take.id ? take : t)}};
  });
  editProductionDocument({...doc, cues}, description);
  return useDAWStore.getState().productionDocument;
}

export async function seekOverlapWord(speaker: SpeakerTimingReview, at: number, stillOpen: () => boolean = () => true) {
  currentWordTake(speaker.target);
  if (!Number.isFinite(at) || at < 0 || at >= speaker.target.take.duration)
    throw new Error("Choose a word start within this recording.");
  await verifyFile(speaker.target, speaker.sha256);
  if (!stillOpen()) throw new Error("The speaker selection changed. Review the current pair again.");
  await useDAWStore.getState().seekTo(speaker.target.cue.start + at);
}

export async function overlapPlayheadTime(speaker: SpeakerTimingReview, stillOpen: () => boolean) {
  currentWordTake(speaker.target);
  const transport = useDAWStore.getState().transport;
  const at = transport.isPlaying && nativeBridge.hasNativeBackend()
    ? await nativeBridge.getTransportPosition() : transport.currentTime;
  currentWordTake(speaker.target);
  if (!stillOpen()) throw new Error("The speaker selection changed. Review the current pair again.");
  const start = speaker.target.cue.start;
  if (!Number.isFinite(at) || at < start || at >= start + speaker.target.take.duration)
    throw new Error("Place the playhead inside this speaker’s take.");
  return at;
}

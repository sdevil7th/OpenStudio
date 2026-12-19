export interface SpeechWordOnset {
  word: string;
  at: number;
}

export const englishAlignmentRevision = "87c7102498dcde7456f24cfd30239ca606ed9063";
export const multilingualAlignmentRevision = "169d4a4341b33bc18d8881c4b69c2e104e1cc0af";
export type AlignmentLanguage = "en" | "es" | "de";
export function alignmentLanguage(tag?: string): AlignmentLanguage | undefined {
  const base = tag?.toLowerCase().split("-")[0];
  return base === "en" || base === "es" || base === "de" ? base : undefined;
}
interface AlignmentModel {
  algorithm: "whisper-tiny-en-cross-attention-dtw-v1" | "whisper-tiny-multilingual-cross-attention-dtw-v1";
  modelRevision: typeof englishAlignmentRevision | typeof multilingualAlignmentRevision;
}

function alignmentModel(language: AlignmentLanguage): AlignmentModel {
  return language === "en"
    ? {algorithm: "whisper-tiny-en-cross-attention-dtw-v1", modelRevision: englishAlignmentRevision}
    : {algorithm: "whisper-tiny-multilingual-cross-attention-dtw-v1", modelRevision: multilingualAlignmentRevision};
}

export interface DialogueWordAlignment extends AlignmentModel, TakeWindowIdentity {
  transcriptVerification?: "independent-beam-4";
  language: AlignmentLanguage;
  offset: number;
  duration: number;
  text: string;
  words: (SpeechWordOnset & {confidence: number})[];
}

export interface WordSuggestions extends AlignmentModel {
  words: {index: number; at: number; confidence: number}[];
}

export interface PartialWordAlignment extends TakeWindowIdentity {
  partial: true;
  text: string;
  language: AlignmentLanguage;
  suggestions: WordSuggestions;
}

export interface TakeWindowIdentity {
  sourceSha256: string;
  sourceSampleRate: number;
  sourceStartFrame: number;
  sourceFrameCount: number;
}

export interface ManualWordTiming extends TakeWindowIdentity {
  version: 1;
  text: string;
  characterId: string;
  language: AlignmentLanguage;
  starts: number[];
  suggestions?: WordSuggestions;
}

export function parseTakeWindowIdentity(value: unknown, take: {offset: number; duration: number},
  expectedHash?: string): TakeWindowIdentity {
  if (!value || typeof value !== "object") throw new Error("Missing word timing source.");
  const v = value as Record<string, unknown>;
  const rate = v.sourceSampleRate, first = v.sourceStartFrame, frames = v.sourceFrameCount;
  if (typeof v.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/.test(v.sourceSha256)
      || (expectedHash !== undefined && v.sourceSha256 !== expectedHash)
      || typeof rate !== "number" || !Number.isInteger(rate) || rate < 8000 || rate > 96000
      || !Number.isFinite(take.offset) || take.offset < 0 || !Number.isFinite(take.duration)
      || take.duration < .5 || take.duration > 20 || typeof first !== "number" || typeof frames !== "number"
      || first !== Math.round(take.offset * rate) || frames !== Math.round((take.offset + take.duration) * rate) - first)
    throw new Error("The timing markers belong to another recording or source window.");
  return {sourceSha256: v.sourceSha256, sourceSampleRate: rate, sourceStartFrame: first, sourceFrameCount: frames};
}

export function parseManualWordTiming(value: unknown, take: {offset: number; duration: number}, expectedHash?: string): ManualWordTiming {
  const identity = parseTakeWindowIdentity(value, take, expectedHash);
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || typeof v.text !== "string" || typeof v.characterId !== "string" || (v.characterId.length > 0 && !v.characterId.trim())
      || v.characterId.length > 128 || (v.language !== "en" && v.language !== "de" && v.language !== "es"))
    throw new Error("Invalid manually marked dialogue.");
  const tokens = alignmentWords(v.text, v.language);
  const starts = parseReviewedStarts(v.starts, tokens, take.duration);
  const suggestions = v.suggestions === undefined ? undefined
    : parseSuggestions(v.suggestions, v.language, tokens.length, take.duration);
  return {version: 1, ...identity, text: v.text, characterId: v.characterId, language: v.language, starts,
    ...(suggestions ? {suggestions} : {})};
}

export function alignmentWords(text: string, language: AlignmentLanguage = "en"): string[] {
  text = text.normalize("NFC");
  const letters = {en:"A-Za-z", es:"A-Za-zÁÉÍÓÚÜÑáéíóúüñ", de:"A-Za-zÄÖÜẞäöüß"}[language];
  const wordPattern = new RegExp("["+letters+"]+(?:['’]["+letters+"]+)*", "g");
  const words = text.match(wordPattern) ?? [];
  if (text.length > 400 || words.length < 1 || words.length > 64
    || !/^[\s.,¡!¿?;:'"()–—…“”„‘’«»\-]*$/u.test(text.replace(wordPattern, ""))) {
    throw new Error("Use 1–64 words in the saved language, up to 400 characters. Spell out numbers before alignment.");
  }
  return words;
}

export function parseWordAlignment(value: unknown, take: {offset: number; duration: number},
  expectedHash?: string): DialogueWordAlignment {
  if (!value || typeof value !== "object") throw new Error("Invalid alignment for this take.");
  const v = value as Record<string, unknown>;
  const english = v.language === "en";
  const { algorithm: expectedAlgorithm, modelRevision: expectedRevision } = alignmentModel(english ? "en" : "de");
  if ((!english && v.language !== "es" && v.language !== "de")
    || v.partial !== undefined || (v.transcriptVerification !== undefined && (english || v.transcriptVerification !== "independent-beam-4"))
    || v.algorithm !== expectedAlgorithm || v.modelRevision !== expectedRevision
    || typeof v.text !== "string" || typeof v.sourceSha256 !== "string"
    || !/^[a-f0-9]{64}$/.test(v.sourceSha256) || (expectedHash && expectedHash !== v.sourceSha256)
    || typeof v.sourceSampleRate !== "number" || !Number.isInteger(v.sourceSampleRate)
    || v.sourceSampleRate < 8000 || v.sourceSampleRate > 96000
    || v.sourceStartFrame !== Math.round(take.offset*v.sourceSampleRate)
    || v.sourceFrameCount !== Math.round((take.offset+take.duration)*v.sourceSampleRate)-Math.round(take.offset*v.sourceSampleRate)
    || typeof v.sourceStartFrame !== "number" || typeof v.sourceFrameCount !== "number" || v.offset !== take.offset
    || v.duration !== take.duration || take.offset < 0 || !Number.isFinite(take.offset)
    || take.duration < .5 || take.duration > 20 || !Array.isArray(v.words)) {
    throw new Error("The alignment does not match this recording, model or take window.");
  }
  const language = english ? "en" : v.language as "es" | "de";
  const rawWords = v.words, expected = alignmentWords(v.text,language), words = parseWordOnsets(rawWords, take.duration);
  if (expected.length !== words.length) throw new Error("Only a complete alignment can be saved.");
  const scored = words.map((w, i) => {
    const confidence: unknown = rawWords[i]?.confidence;
    if (w.word.toLowerCase().replace(/’/g, "'") !== expected[i].toLowerCase().replace(/’/g, "'")
      || typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new Error("The aligned words or scores do not match the supplied script.");
    }
    return {...w, confidence};
  });
  return {algorithm:expectedAlgorithm, modelRevision:expectedRevision, language, sourceSha256:v.sourceSha256,
    ...(v.transcriptVerification === "independent-beam-4" ? {transcriptVerification: v.transcriptVerification} : {}),
    sourceSampleRate:v.sourceSampleRate, sourceStartFrame:v.sourceStartFrame, sourceFrameCount:v.sourceFrameCount,
    offset:take.offset, duration:take.duration, text:v.text, words:scored};
}

function parseSuggestions(value: unknown, language: AlignmentLanguage, count: number, duration: number): WordSuggestions {
  const model = alignmentModel(language);
  if (!value || typeof value !== "object" || !("modelRevision" in value) || value.modelRevision !== model.modelRevision
      || !("algorithm" in value) || value.algorithm !== model.algorithm
      || !("words" in value) || !Array.isArray(value.words) || value.words.length > count) {
    throw new Error("The suggested word timings do not match this model or script.");
  }
  let previous = -1, previousIndex = -1;
  const words = value.words.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("index" in entry) || typeof entry.index !== "number"
        || !Number.isInteger(entry.index) || entry.index <= previousIndex || entry.index >= count
        || !("at" in entry) || !validStart(entry.at, previous, duration)
        || !("confidence" in entry) || typeof entry.confidence !== "number"
        || !Number.isFinite(entry.confidence) || entry.confidence < 0 || entry.confidence > 1) {
      throw new Error("Suggested words must be ordered and inside the take.");
    }
    previous = entry.at;
    previousIndex = entry.index;
    return {index: entry.index, at: entry.at, confidence: entry.confidence};
  });
  return {...model, words};
}

export function parsePartialWordAlignment(v: Record<string, unknown>, take: {offset: number; duration: number},
  expectedHash?: string): PartialWordAlignment {
  const identity = parseTakeWindowIdentity(v, take, expectedHash);
  if (v.partial !== true || typeof v.text !== "string" || (v.language !== "en" && v.language !== "es" && v.language !== "de")
      || v.offset !== take.offset || v.duration !== take.duration || !Array.isArray(v.words))
    throw new Error("The suggested words belong to a different script or take.");
  const tokens = alignmentWords(v.text, v.language);
  if (v.words.length !== tokens.length) throw new Error("Suggested words must cover the saved script in order.");
  const words = v.words.flatMap((entry: unknown, index: number) => {
    if (!entry || typeof entry !== "object" || !("word" in entry) || entry.word !== tokens[index])
      throw new Error("Suggested words must match the saved script.");
    if (!("at" in entry) && !("confidence" in entry)) return [];
    if (!("at" in entry) || !("confidence" in entry)) throw new Error("A suggested word is missing its timing or score.");
    return [{index, at: entry.at, confidence: entry.confidence}];
  });
  const suggestions = parseSuggestions({algorithm: v.algorithm, modelRevision: v.modelRevision, words}, v.language, tokens.length, take.duration);
  return {...identity, partial: true, text: v.text, language: v.language, suggestions};
}

function validStart(at: unknown, previous: number, duration: number): at is number {
  return typeof at === "number" && Number.isFinite(at)
    && at >= 0 && at > previous && at < duration;
}

/** The Windows engine supplies word starts in the exact generated WAV. */
export function parseWordOnsets(value: unknown, duration: number): SpeechWordOnset[] {
  if (!Array.isArray(value) || !value.length || value.length > 512) {
    throw new Error("Invalid generated word count.");
  }
  let previous = -1;
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("word" in entry) || !("at" in entry)
      || typeof entry.word !== "string" || !entry.word.trim() || entry.word.length > 1000
      || /[\u0000-\u001f]/.test(entry.word) || !validStart(entry.at, previous, duration)) {
      throw new Error("Invalid generated word timing.");
    }
    previous = entry.at;
    return { word: entry.word, at: entry.at };
  });
}

export function parseReviewedStarts(value: unknown, onsets: readonly unknown[] | undefined, duration: number): number[] {
  if (!onsets || !Array.isArray(value) || value.length !== onsets.length) {
    throw new Error("Word timings must match this recording.");
  }
  let previous = -1;
  return value.map((at: unknown) => {
    if (!validStart(at, previous, duration)) throw new Error("Choose a time within the take and between its neighbouring words.");
    previous = at;
    return at;
  });
}

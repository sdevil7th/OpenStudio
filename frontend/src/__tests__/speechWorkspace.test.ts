import { describe, it, expect } from "vitest";
import { clipExcerpt, splitScript, takes } from "../components/speech/narration";
import { resolveChoice } from "../components/speech/voiceChoices";
import type { AudioClip } from "../store/useDAWStore";
import { parseProductionDocument, emptyProductionDocument } from "../utils/productionDocument";
import { indicPhrases, forSpeechLine, parseSpeechPreparation, prepareSpeech } from "../utils/speechPreparation";
import { parseSpeechResult, type CloneReference } from "../utils/speechSynthesis";
import { sentenceRanges } from "../components/speech/SentenceRepair";
import { openSpeech } from "../services/openSpeech";
import { useDAWStore } from "../store/useDAWStore";

describe("speech workspace", () => {
  it("keeps Bengali, Hindi, decimals and mixed names intact when splitting", () => {
    expect(splitScript("আজ ₹3.50 দিলাম। আগামিকাল OpenStudio।\n\nनमस्ते दुनिया!", 500, true)).toEqual([
      "আজ ₹3.50 দিলাম।",
      "আগামিকাল OpenStudio।",
      "नमस्ते दुनिया!",
    ]);
    const words = "हिन्दी नमस्कार বাংলা OpenStudio 12.34 ".repeat(32).trim();
    const phrases = splitScript(words, 160);
    expect(phrases.join(" ")).toBe(words);
    expect(phrases.every((p) => p.length <= 160)).toBe(true);
  });
  it("mirrors UTF-8 phrase budgets without splitting Indic words", () => {
    expect(indicPhrases("আজ 3.14 টাকা। फिर OpenStudio! Yes.", 56)).toEqual([
      "আজ 3.14 টাকা।",
      "फिर OpenStudio!",
      "Yes.",
    ]);
    expect(indicPhrases("आज আজ", 7)).toEqual(["आज", "আজ"]);
    expect(() => indicPhrases("আজ", 5)).toThrow();
  });
  it("maps timeline bounds to a bounded source excerpt and rejects unsupported sources", () => {
    const clip = {
      startTime: 12,
      duration: 22,
      offset: 9,
      filePath: "intro.wav",
      sampleRate: 48000,
    } as AudioClip;
    expect(clipExcerpt(clip, { start: 15, end: 24 })).toMatchObject({
      start: 12,
      duration: 9,
      sampleRate: 48000,
    });
    expect(clipExcerpt(clip, null)).toMatchObject({ start: 9, duration: 15, sourceEnd: 31 });
    for (const edit of [{ reversed: true }, { playbackRate: 2 }, { compSessionId: "a" }, { filePath: "x.mp3" }, { sampleRate: 96000 }])
      expect(() => clipExcerpt({ ...clip, ...edit }, null)).toThrow();
    expect(() => clipExcerpt(clip, { start: 33, end: 38 })).toThrow();
  });
  it("accepts exactly three seconds and keeps a marked sentence within the original recording", () => {
    const clip = { startTime: 0, duration: 18.65, offset: 0, filePath: "take.wav", sampleRate: 44100 } as AudioClip;
    expect(clipExcerpt(clip, { start: 1.1, end: 4.1 }).duration).toBe(3);
    expect(() => clipExcerpt(clip, { start: 1.1, end: 4.1 - 1 / 44100 })).toThrow();
    expect(clipExcerpt(clip, { start: 8.08, end: 12.54 })).toMatchObject({
      start: 8.08, duration: 4.46, sourceEnd: 12.54,
    });
    expect(clipExcerpt(clip, { start: 15.5, end: 32 })).toMatchObject({
      start: 15.5, duration: 3.15, sourceEnd: 18.65,
    });
  });
  it("round trips take selection, preserves legacy jobs and rejects duplicate alternatives", () => {
    const row = { id: "p", text: "Hi", locked: true, requestId: "old" };
    expect(takes(row)).toEqual(["old"]);
    const doc = { ...emptyProductionDocument(), narration: [{ ...row, takeIds: ["old", "new"] }] };
    expect(parseProductionDocument(doc).narration).toEqual(doc.narration);
    for (const takeIds of [["new"], ["old", "old"], Array.from({ length: 33 }, (_, i) => String(i))]) {
      expect(() => parseProductionDocument({ ...doc, narration: [{ ...row, takeIds }] })).toThrow();
    }
  });
  it("prefers a ready language route, honours overrides and never silently recasts a missing voice", () => {
    const ref = { id: "r" } as CloneReference;
    const ready = { ready: true, available: true, reason: "" };
    const status = { "indicf5-local": ready, "banglabox-local": ready };
    expect(resolveChoice({ tag: "bn" }, [], [ref], status).provider).toBe("banglabox-local");
    expect(resolveChoice({ tag: "hi" }, [], [ref], status).required).toBe(true);
    expect(resolveChoice({ tag: "en" }, [], [ref], status).limit).toBe(160);
    expect(
      resolveChoice({ tag: "hi", provider: "indicf5-local", id: "gone" }, [], [ref], status).ref,
    ).toBeUndefined();
    expect(
      resolveChoice(
        { tag: "en", provider: "windows-local", id: "gone" },
        [{ id: "other", isDefault: true, language: "en-US", name: "speaker" }],
        [],
        {},
      ).ready,
    ).toBe(false);
  });
  it("combines project, speaker and occurrence rules without changing the caption", () => {
    const dictionary = parseSpeechPreparation({
      version: 1,
      dictionary: [
        { language: "en", from: "read", to: "reed" },
        { language: "en", from: "read", to: "red", characterId: "bob" },
        { language: "en", from: "read", to: "READ", lineId: "b", occurrence: 2 },
      ],
    });
    const words = (id: string, actor: string) =>
      prepareSpeech("read read Read", "en", "windows-local", forSpeechLine(dictionary, id, actor))?.spokenText;
    expect(words("a", "amy")).toBe("reed reed Read");
    expect(words("a", "bob")).toBe("red red Read");
    expect(words("b", "bob")).toBe("red READ Read");
    expect(() =>
      parseSpeechPreparation({ version: 1, dictionary: [{ ...dictionary.dictionary[0], occurrence: 0 }] }),
    ).toThrow();
  });
});

describe("Narration repairs and entry context", () => {
  it("disambiguates repeated sentences without normalizing the spaces around them", () => {
    const lines = sentenceRanges("এক।  এক।  Last ₹3.50.");
    expect(lines[1]).toEqual({ prefix: "এক।  ", sentence: "এক।", suffix: "  Last ₹3.50." });
  });
  it("round trips a review marker and rejects orphan markers or invalid times", () => {
    const row = {
      id: "test",
      text: "Read.",
      locked: false,
      requestId: "current",
      takeIds: ["first", "current"],
    };
    const doc = (at: number, requestId = "first") => ({
      ...emptyProductionDocument(),
      narration: [{ ...row, review: { requestId, at } }],
    });
    expect(parseProductionDocument(JSON.parse(JSON.stringify(doc(1.7)))).narration).toEqual(doc(1.7).narration);
    for (const invalid of [doc(0, "deleted"), doc(NaN), doc(-0.01), doc(61)])
      expect(() => parseProductionDocument(invalid)).toThrow(/review point/);
  });
  it("requires verifiable repair identity and bounds and never treats a splice as a single seeded render", () => {
    const repair = {
      sourceRequestId: crypto.randomUUID(),
      replacementId: crypto.randomUUID(),
      sourceSha256: "1".repeat(64),
      replacementSha256: "2".repeat(64),
      firstSample: 200,
      lastSample: 24000,
      insertedSamples: 24000,
    };
    const job = {
      version: 1,
      provider: "windows-local",
      voiceId: "voice",
      voiceName: "Local",
      language: "en-US",
      rate: 1,
      narration: { paragraphId: crypto.randomUUID() },
      requestId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      createdAt: 1,
      sampleRate: 24000,
      duration: 2,
      text: "Good.",
      sha256: "a".repeat(64),
      state: "done",
      filePath: "voice.wav",
      repair,
    };
    expect(parseSpeechResult(job).repair).toEqual(repair);
    for (const invalid of [
      { firstSample: -1 },
      { firstSample: 24000 },
      { insertedSamples: 49000 },
      { sourceSha256: "bad" },
      { replacementId: job.requestId },
      { replacementId: repair.sourceRequestId },
    ]) {
      expect(() => parseSpeechResult({ ...job, repair: { ...repair, ...invalid } })).toThrow();
    }
    expect(() => parseSpeechResult({ ...job, seed: 42 })).toThrow();
  });
  it("captures the clip selection once and honors the video playhead when requested", () => {
    const original = useDAWStore.getState();
    const line = {
      kind: "speech" as const,
      text: "Hi",
      voiceId: "",
      dialogue: {
        notes: "",
        status: "draft" as const,
        characterId: "",
        language: "en",
        takes: [],
        accepted: null,
      },
    };
    try {
      useDAWStore.setState({
        timeSelection: { start: 2, end: 6 },
        transport: { ...original.transport, currentTime: 14 },
        productionCueId: "one",
        productionDocument: {
          ...emptyProductionDocument(),
          cues: [
            { ...line, id: "one", start: 1, end: 3 },
            { ...line, id: "two", start: 12, end: 15 },
          ],
        },
      });
      openSpeech({ mode: "narrate", reference: { trackId: "t", clipId: "c" } });
      useDAWStore.setState({ timeSelection: null });
      expect(useDAWStore.getState().speechClip?.range).toEqual({ start: 2, end: 6 });
      openSpeech({ mode: "dub" });
      expect(useDAWStore.getState().productionCueId).toBe("one");
      openSpeech({ mode: "dub", preferPlayhead: true });
      expect(useDAWStore.getState().productionCueId).toBe("two");
      expect(useDAWStore.getState().speechClip).toBeNull();
      expect(useDAWStore.getState().tracks).toBe(original.tracks);
    } finally {
      useDAWStore.setState(original, true);
    }
  });
});

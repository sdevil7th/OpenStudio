import { describe, expect, it } from "vitest";
import { createDefaultTrack, type AudioClip } from "../store/useDAWStore";
import { emptyDialogue, type DialogueTake } from "../utils/dialogue";
import {
  canReviewSource, describeTakePlacement, dialogueCueSheet, dialoguePlacementReview, dialogueSceneReview, matchesCueFilter,
} from "../utils/dialogueCueSheet";
import { sourceRevision } from "../utils/dialogueVariants";
import { emptyProductionDocument, type LyricCue, type VocalSource } from "../utils/productionDocument";

const first: DialogueTake = { id: "a", label: "Station guide", voiceId: "narrator", offset: 0, duration: 2 };
const second: DialogueTake = { ...first, id: "b", duration: 3 };
const source: VocalSource = { id: first.voiceId, name: "Studio mic", filePath: "mic.wav", rights: "self", evidence: "Recording" };
const cue: LyricCue = { id: "line", kind: "speech", text: "Next train.", start: 10, end: 12, voiceId: "",
  dialogue: { ...emptyDialogue(), characterId: "actor", language: "en" } };
const selection = { takeId: second.id, text: cue.text, start: 10, end: 12, characterId: "actor", language: "en" };
const approved: LyricCue = { ...cue, voiceId: source.id,
  dialogue: { ...cue.dialogue!, status: "approved", takes: [first, second], accepted: selection } };
const clip: AudioClip = { id: "clip", name: "Take clip", filePath: source.filePath, startTime: 10, duration: 2,
  offset: 0, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: "red",
  dialoguePlacement: { clipId: "clip", cueId: cue.id, takeId: first.id, voiceId: source.id, start: 10, duration: 2, offset: 0 } };

function sheet(cues: LyricCue[], clips: AudioClip[] = [], voices = [source]) {
  const track = createDefaultTrack("track", "Dialogue");
  track.clips = clips;
  return dialogueCueSheet({ ...emptyProductionDocument(), cues, voices, characters: [
    { id: "actor", name: "Mira", language: "en", voiceBinding: {
      version: 1, provider: "windows-local", voiceId: "stock-123", voiceName: "Local", language: "en-US", pitch: 1, rate: 1,
    } },
  ] }, [track]);
}

describe("dialogue cue sheet", () => {
  it("keeps the lane and next approval inside the current language and selected translation set", () => {
    const hindi: LyricCue = { ...cue, id: "hi", text: "अगली ट्रेन।",
      dialogue: { ...cue.dialogue!, language: "hi" }, translation: { source: sourceRevision(cue), selected: true } };
    const alt: LyricCue = { ...hindi, id: "alt", text: "अगली गाड़ी।",
      translation: { source: sourceRevision(cue), selected: false } };
    const next: LyricCue = { ...cue, id: "next", start: 13, end: 15 };
    const nextHindi: LyricCue = { ...hindi, id: "next-hi", start: 13, end: 15,
      translation: { source: sourceRevision(next), selected: true } };
    const ordered = [cue, hindi, alt, next, nextHindi];
    const data = sheet(ordered);
    const review = (line: LyricCue) => dialogueSceneReview(data, ordered, line, () => false);
    expect(review(cue)).toMatchObject({ lane: [cue, next], next, count: 2, approved: 0 });
    expect(review(hindi)).toMatchObject({ lane: [hindi, nextHindi], next: nextHindi, count: 2 });
    expect(review(nextHindi).next).toBe(hindi);
    expect(review(alt)).toMatchObject({ lane: [alt, nextHindi], next: nextHindi, count: 2 });
    expect(review(alt).blocker).toMatch(/Select this translation/);
    expect(alt.translation?.selected).toBe(false);
  });

  it("explains blocked scene insertion and differentiates selection, replacement and edited placements", () => {
    const line = { ...approved, dialogue: { ...approved.dialogue!, accepted: { ...selection, takeId: first.id } } };
    const clean = sheet([line]);
    const placed = sheet([line], [clip]);
    const edited = sheet([line], [{ ...clip, offset: .2 }]);
    expect(dialogueSceneReview(clean, [line], line, () => false)).toMatchObject({ blocker: "", approved: 1 });
    expect(dialogueSceneReview(clean, [line], line, () => true).blocker).toMatch(/Save all edits/);
    expect(dialogueSceneReview(placed, [line], line, () => false).blocker).toMatch(/already on the timeline/);
    expect(dialoguePlacementReview(placed, line, first)).toMatchObject({ replace: false, blocker: "" });
    expect(dialoguePlacementReview(placed, line, second)).toMatchObject({ replace: true, blocker: "" });
    expect(dialoguePlacementReview(placed, { ...line, start: 11 }, first)?.replace).toBe(true);
    expect(dialoguePlacementReview(edited, line, first)?.blocker).toMatch(/edited/);
  });
  it("combines saved status, independent flags and case-insensitive search across character, language and script", () => {
    const translated: LyricCue = { ...cue, id: "translated", text: "Próximo tren",
      dialogue: { ...cue.dialogue!, language: "es" }, translation: { source: sourceRevision(cue), selected: true } };
    const rows = sheet([{ ...cue, text: "Platform eight." }, translated, { ...cue, id: "song", kind: "lyric" }]).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0].flags).toEqual(["Needs generation"]);
    expect(rows[1].flags).toEqual(["Missing voice", "Needs translation review", "Needs generation"]);
    expect(matchesCueFilter(rows[1], "draft", " PRÓXIMO ")).toBe(true);
    expect(matchesCueFilter(rows[1], "Needs translation review", "MIRA")).toBe(true);
    expect(matchesCueFilter(rows[1], "all", "ES")).toBe(true);
    expect(matchesCueFilter(rows[1], "Needs translation review", "platform")).toBe(false);
  });

  it("distinguishes two takes with the same label, and updates following replacement and Undo", () => {
    const placedA = sheet([approved], [clip]);
    expect(placedA.rows[0].flags).toEqual(["Too long", "Timeline out of date"]);
    expect(describeTakePlacement(placedA, cue.id)).toBe("On timeline: Station guide (take 1) on Dialogue. Approved: Station guide (take 2).");
    const placedB = { ...clip, duration: second.duration,
      dialoguePlacement: { ...clip.dialoguePlacement!, takeId: second.id, duration: second.duration } };
    expect(sheet([approved], [placedB]).rows[0].flags).toEqual(["Too long"]);
    const shorterApproval = { ...approved, dialogue: { ...approved.dialogue!, accepted: { ...selection, takeId: first.id } } };
    expect(sheet([shorterApproval], [clip]).rows[0].flags).toEqual([]);
    expect(describeTakePlacement(sheet([approved], [clip]), cue.id)).toEqual(describeTakePlacement(placedA, cue.id));
    expect(describeTakePlacement(sheet([approved]), cue.id)).toContain("no managed placement");
  });

  it("flags an edited script whose only recording was generated from earlier text", () => {
    const generated: VocalSource = { ...source, speech: {
      version: 1, requestId: "request", provider: "windows-local", voiceId: "stock", voiceName: "Local", language: "en-US",
      text: cue.text, rate: 1, createdAt: 1, duration: 2, sampleRate: 48000, sha256: "a".repeat(64),
      cue: { kind: "speech", id: cue.id, text: cue.text, start: cue.start, end: cue.end, voiceId: "",
        assignment: { characterId: "actor", language: "en" } },
    } };
    const edited: LyricCue = { ...cue, text: "Last train.", dialogue: { ...cue.dialogue!, takes: [first] } };
    expect(sheet([edited], [], [generated]).rows[0].flags).toEqual(["Needs generation"]);
    expect(sheet([{ ...edited, text: cue.text }], [], [generated]).rows[0].flags).toEqual(["Ready to review"]);
    expect(sheet([{ ...edited, text: cue.text, end: 15 }], [], [generated]).rows[0].flags).toEqual(["Ready to review"]);
    expect(canReviewSource(cue, generated, {
      version: 1, dictionary: [{ language: "en", from: "Next", to: "Last" }],
    })).toBe(false);
    expect(canReviewSource({ ...cue, id: "another" }, generated)).toBe(true);
    expect(canReviewSource({ ...cue, dialogue: { ...cue.dialogue!, language: "hi" } }, generated)).toBe(false);
    const recast = { ...edited, text: cue.text, dialogue: { ...edited.dialogue!, characterId: "" } };
    expect(sheet([recast], [], [generated]).rows[0].flags).toEqual(["Missing voice", "Needs generation"]);
    const manual = { ...source, id: "manual" };
    const withManual = { ...edited, dialogue: { ...edited.dialogue!, takes: [first, { ...second, duration: 2, voiceId: manual.id }] } };
    expect(sheet([withManual], [], [manual, generated]).rows[0].flags).toEqual(["Ready to review"]);
  });

  it("keeps a revoked or removed reading on the timeline until a valid replacement actually occurs", () => {
    const changed = { ...approved, text: "Last train.", dialogue: { ...approved.dialogue!, status: "needs-review" as const } };
    const row = sheet([changed], [clip]);
    expect(row.rows[0].flags).toEqual(["Ready to review", "Too long", "Timeline out of date"]);
    expect(describeTakePlacement(row, cue.id)).toBe("On timeline: Station guide (take 1) on Dialogue. Approved: none.");
    const removed = sheet([{ ...approved, dialogue: { ...approved.dialogue!, takes: [second] } }], [clip]);
    expect(describeTakePlacement(removed, cue.id)).toContain("Studio mic (removed take) on Dialogue");
  });

  it("ignores independent copies and identifies manually changed geometry, sources and duplicate owners", () => {
    const approvedA = { ...approved, dialogue: { ...approved.dialogue!, takes: [first], accepted: { ...selection, takeId: first.id } } };
    const copy = { ...clip, id: "independent-copy" };
    expect(sheet([approvedA], [copy]).rows[0].placed).toHaveLength(0);
    expect(sheet([approvedA], [clip, copy]).rows[0].flags).toEqual([]);
    expect(sheet([approvedA], [{ ...clip, offset: .5 }]).rows[0].flags).toContain("Timeline out of date");
    const edited = sheet([approvedA], [{ ...clip, filePath: "new.wav", muted: true }]);
    expect(describeTakePlacement(edited, cue.id)).toContain("source changed since placing Station guide");
    expect(describeTakePlacement(edited, cue.id)).toContain("(muted)");
    const duplicate = { ...copy, dialoguePlacement: { ...clip.dialoguePlacement!, clipId: copy.id } };
    expect(sheet([approvedA], [clip, duplicate]).rows[0].flags).toEqual(["Timeline out of date"]);
  });
});

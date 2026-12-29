import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyReviewedQwenCue, qwenDraftRequest, QwenDraftPanel } from "../components/QwenDraftPanel";
import { commitCueDraft, editCueDraft } from "../services/cueDrafts";
import { commandManager } from "../store/commands";
import { createFreshProjectDocumentState, useDAWStore } from "../store/useDAWStore";
import { emptyDialogue } from "../utils/dialogue";
import { emptyProductionDocument } from "../utils/productionDocument";
import { getProjectActivation, retireProjectActivation } from "../utils/projectLifetime";

const state = useDAWStore.getState;
const initial = state();
const source = {
  id: "source", kind: "speech" as const, voiceId: "", start: 1, end: 4,
  text: "Listen to the drums.", dialogue: { ...emptyDialogue(), language: "en" },
};
const preview = () => ({ activation: getProjectActivation(), source, reviewed: true, text: "Listen to just the drums." });

beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({
    ...initial, ...createFreshProjectDocumentState(), productionCueId: source.id,
    productionDocument: { ...emptyProductionDocument(), cues: [source] },
  });
});
afterEach(() => {
  commandManager.clear();
  useDAWStore.setState(initial);
});

it("keeps a rewritten line in the normal editable field until Save cue, then supports Undo", async () => {
  const proposed = preview();
  applyReviewedQwenCue(proposed, "rewrite", "");
  expect(state().productionDocument.cues).toEqual([source]);
  expect(state().cueDrafts.get(source.id)?.value).toEqual({ ...source, text: proposed.text });
  commitCueDraft(source.id);
  expect(state().productionDocument.cues[0].text).toBe(proposed.text);
  commandManager.undo();
  await commandManager.whenIdle();
  expect(state().productionDocument.cues).toEqual([source]);
});

it("tells Qwen4 the target language by name only for translations", () => {
  for (const [tag, target] of [["hi", "Hindi"], ["en-x", "en-x"]]) {
    expect(qwenDraftRequest("translate", source.text, tag)).toEqual({ task: "translate", text: source.text, target });
  }
  // Both English names are used by different ICU versions.
  expect(qwenDraftRequest("translate", source.text, "bn").target).toMatch(/^(Bengali|Bangla)$/);
  expect(qwenDraftRequest("rewrite", source.text, "hi")).toEqual({ task: "rewrite", text: source.text });
});

it("creates an undoable alternative and never credits a different translation model", async () => {
  applyReviewedQwenCue({ ...preview(), text: "ড্রামস শুনুন।" }, "translate", "bn");
  const [original, translated] = state().productionDocument.cues;
  expect(original).toEqual(source);
  expect(translated).toMatchObject({ start: 1, end: 4, text: "ড্রামস শুনুন।", dialogue: { language: "bn" },
    translation: { selected: true, source: { id: source.id } } });
  expect(translated.translation?.model).toBeUndefined();
  expect(state().productionCueId).toBe(translated.id);
  expect(commandManager.getUndoStack()).toHaveLength(1);
  commandManager.undo();
  await commandManager.whenIdle();
  expect(state().productionDocument.cues).toEqual([source]);
  expect(state().productionCueId).toBe(source.id);
  await commandManager.redo();
  expect(state().productionCueId).toBe(translated.id);
  expect(state().productionDocument.cues).toEqual([source, translated]);
});

it("rejects unreviewed, invalid and stale drafts, including reopening the same project", () => {
  const original = preview();
  expect(() => applyReviewedQwenCue({ ...original, reviewed: false }, "rewrite", "")).toThrow();
  for (const language of ["", "und", "en", "en-US", "invalid code"])
    expect(() => applyReviewedQwenCue(original, "translate", language)).toThrow();
  retireProjectActivation();
  expect(() => applyReviewedQwenCue(original, "translate", "bn")).toThrow();
  expect(() => applyReviewedQwenCue({ ...preview(), source: { ...source, end: 5 } }, "rewrite", "")).toThrow();
  editCueDraft({ ...source, text: "My pending edit" });
  expect(() => applyReviewedQwenCue(preview(), "rewrite", "")).toThrow();
  expect(state().cueDrafts.get(source.id)?.value.text).toBe("My pending edit");
  expect(state().productionDocument.cues).toEqual([source]);
});

it("opens with separate cue and songwriting actions and never writes on mount", () => {
  const change = vi.fn();
  const cue = renderToStaticMarkup(<QwenDraftPanel cue={source} blocked={false} run={change}/>);
  const song = renderToStaticMarkup(<QwenDraftPanel onLyrics={change} onStyle={change}/>);
  expect(cue).toContain("Rewrite or translate");
  expect(song).toContain("Draft lyrics or a style");
  expect(change).not.toHaveBeenCalled();
});

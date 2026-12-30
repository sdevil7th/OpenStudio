import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultTrack,
  createFreshProjectDocumentState,
  useDAWStore,
  type AudioClip,
} from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import {
  applyPictureDraft,
  draftPictureDialogue,
  mergeDraftLines,
  splitDraftLine,
  updatePictureDraft,
} from "../services/pictureDialogue";
import * as jobs from "../services/productionJobs";
import { retireProjectActivation } from "../utils/projectLifetime";

const initial = useDAWStore.getState();
const clip = {
  id: "picture",
  name: "Scene",
  startTime: 20,
  offset: 7,
  duration: 40,
  filePath: "C:/prepared.wav",
  linkedVideo: {
    filePath: "C:/picture.mkv",
    sourceBytes: 900,
    sourceModified: 1010,
    hasAudio: true,
    pictureEnabled: true,
    audioStream: 1,
  },
} as AudioClip;
const raw = {
  success: true,
  sourceBytes: 700,
  sourceModified: 1020,
  language: "en",
  rows: [
    { start: 0.5, end: 2.5, text: "Meet Mira at the station.", channel: "left" },
    { start: 1, end: 3, text: "Which platform?", channel: "right" },
  ],
};
const draft = () => draftPictureDialogue("picture", 21, 25, "en", "microphones");
beforeEach(() => {
  commandManager.clear();
  const track = createDefaultTrack("picture-track", "Scene");
  track.linkedVideoOwner = true;
  track.clips = [clip];
  useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [track] });
  vi.spyOn(jobs, "runProductionTask").mockResolvedValue(raw);
  vi.spyOn(jobs, "productionLibrary").mockImplementation(async (_, options) =>
    options.filePath === clip.filePath
      ? { success: true, exists: true, sourceBytes: 700, sourceModified: 1020 }
      : { success: true, exists: true, sourceBytes: 900, sourceModified: 1010 },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  commandManager.clear();
  useDAWStore.setState(initial);
});
describe("picture dialogue spotting", () => {
  it("maps the trimmed audio source interval once and commits overlapping reviewed lines in one undo", async () => {
    const result = await draft();
    expect(jobs.runProductionTask).toHaveBeenCalledWith("pictureDialogueDraft", {
      filePath: clip.filePath,
      offset: 8,
      duration: 4,
      language: "en",
      channelMode: "microphones",
    });
    expect(result.lines.map((r) => [r.start, r.end, r.speaker])).toEqual([
      [21.5, 23.5, "Left microphone"],
      [22, 24, "Right microphone"],
    ]);
    expect(useDAWStore.getState().productionDocument.cues).toHaveLength(0);
    updatePictureDraft(result, {
      lines: result.lines.map((line, index) => ({ ...line, speaker: index === 0 ? "Mira" : "" })),
      selectedLineId: result.lines[1].id,
    });
    expect(commandManager.canUndo()).toBe(false);
    const cueId = await applyPictureDraft(useDAWStore.getState().pictureDialogueDraft!),
      doc = useDAWStore.getState().productionDocument;
    expect(useDAWStore.getState().pictureDialogueDraft).toBeNull();
    expect(doc.cues[0].id).toBe(cueId);
    expect(doc.characters?.map((c) => c.name)).toEqual(["Mira"]);
    expect(doc.cues[1].dialogue?.characterId).toBe("");
    commandManager.undo();
    await commandManager.whenIdle();
    expect(useDAWStore.getState().productionDocument.cues).toHaveLength(0);
    commandManager.redo();
    await commandManager.whenIdle();
    expect(useDAWStore.getState().productionDocument.cues).toEqual(doc.cues);
  });
  it("rejects moved geometry and updated picture or prepared media", async () => {
    const result = await draft(),
      [track] = useDAWStore.getState().tracks;
    useDAWStore.setState({ tracks: [{ ...track, clips: [{ ...clip, startTime: 19 }] }] });
    await expect(applyPictureDraft(result)).rejects.toThrow(/changed/);
    useDAWStore.setState({ tracks: [track] });
    for (const path of [clip.filePath, clip.linkedVideo!.filePath]) {
      vi.mocked(jobs.productionLibrary).mockImplementation(async (_, opts) => ({
        success: true,
        exists: true,
        sourceBytes: opts.filePath === clip.filePath ? 700 : 900,
        sourceModified: opts.filePath === path ? 99 : opts.filePath === clip.filePath ? 1020 : 1010,
      }));
      await expect(applyPictureDraft(result)).rejects.toThrow(/changed/);
    }
    expect(useDAWStore.getState().productionDocument.cues).toHaveLength(0);
  });
  it("rejects invalid source ranges, untrusted segment times and retired results", async () => {
    await expect(draftPictureDialogue("picture", 0, 1, "en", "mix")).rejects.toThrow(/inside/);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    vi.mocked(jobs.runProductionTask).mockResolvedValueOnce({ ...raw, rows: [{ ...raw.rows[0], end: 8 }] });
    await expect(draft()).rejects.toThrow(/Invalid draft segment/);
    vi.mocked(jobs.runProductionTask).mockImplementationOnce(async () => {
      retireProjectActivation();
      return raw;
    });
    await expect(draft()).rejects.toThrow(/changed/);
  });
  it("preserves the text across a split and merge and keeps speaker turns distinct", async () => {
    const [first, second] = (await draft()).lines,
      pair = splitDraftLine(first, 22.1);
    expect(pair[0].end).toBe(22.1);
    expect(pair[1].id).not.toBe(first.id);
    expect(mergeDraftLines(pair[0], pair[1])).toEqual(first);
    expect(() => splitDraftLine(first, first.end)).toThrow();
    expect(() => mergeDraftLines(first, second)).toThrow();
  });
  it("publishes after the editor closes, retains corrections and selection, and discards explicitly", async () => {
    vi.mocked(jobs.runProductionTask).mockImplementationOnce(async () => {
      useDAWStore.setState({ productionPanel: null });
      return raw;
    });
    const result = await draft();
    expect(useDAWStore.getState().pictureDialogueDraft).toBe(result);
    const lines = result.lines.map((row, index) => index === 1
      ? { ...row, speaker: "Ravi", text: "Platform three.", start: 22.125, end: 24.1 } : row);
    updatePictureDraft(result, { lines, selectedLineId: lines[1].id });
    useDAWStore.setState({ productionPanel: "lyrics" });
    useDAWStore.setState({ productionPanel: "dialogue" });
    const restored = useDAWStore.getState().pictureDialogueDraft!;
    expect(restored).toMatchObject({ lines, selectedLineId: lines[1].id, channelMode: "microphones", start: 21, end: 25 });
    await expect(draft()).rejects.toThrow(/Import or discard/);
    updatePictureDraft(result, null);
    expect(useDAWStore.getState().pictureDialogueDraft).toBe(restored);
    updatePictureDraft(restored, null);
    expect(useDAWStore.getState().pictureDialogueDraft).toBeNull();
    expect(useDAWStore.getState().isModified).toBe(false);
  });
  it("keeps newer corrections if an import is still checking media", async () => {
    const result = await draft();
    const importing = applyPictureDraft(result);
    const lines = result.lines.map(row => ({ ...row, text: row.text + " Again." }));
    updatePictureDraft(result, { lines, selectedLineId: lines[0].id });
    await expect(importing).rejects.toThrow(/changed/);
    expect(useDAWStore.getState().productionDocument.cues).toHaveLength(0);
    expect(useDAWStore.getState().pictureDialogueDraft?.lines).toEqual(lines);
  });
});

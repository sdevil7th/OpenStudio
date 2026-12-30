import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyOverlapReview, applySingleWordReview, overlappingCharacterCues, overlapPlayheadTime, prepareOverlapReview, prepareSingleWordReview, seekOverlapWord } from "../services/overlappingDialogue";
import { nativeBridge } from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import { commandManager } from "../store/commands";
import { useDAWStore } from "../store/useDAWStore";
import { emptyDialogue } from "../utils/dialogue";
import { emptyProductionDocument, parseProductionDocument, type LyricCue, type ProductionDocument } from "../utils/productionDocument";
import { advanceProjectEpoch, retireProjectActivation } from "../utils/projectLifetime";
import { englishAlignmentRevision, parsePartialWordAlignment, parseWordAlignment } from "../utils/speechWordTiming";
import { alignDialogueWords, locateEstimatedWord, setEstimatedWordStart } from "../services/dialogue";
import type { SpeechProvenance } from "../utils/speechSynthesis";

const initial = useDAWStore.getState();
const doc = () => useDAWStore.getState().productionDocument;
const left = {cueId: "cue-A", takeId: "take-A"};
const right = {cueId: "cue-B", takeId: "take-B"};
const hash = (speaker: string) => (speaker === "A" ? "a" : "b").repeat(64);
const propose = () => prepareOverlapReview(left, right, true);
function scene(): ProductionDocument {
  const characters = ["A", "B"].map(id => ({id, name: "Speaker " + id, language: "en"}));
  const voices = characters.map(({id}) => ({id: "voice-" + id, name: id, rights: "self" as const,
    filePath: "C:/recordings/" + id + ".wav", evidence: "Own stem"}));
  const cues: LyricCue[] = characters.map(({id}, i) => ({
    id: "cue-" + id, kind: "speech", text: id === "A" ? "Open door" : "Stay here", voiceId: "",
    start: 2 + i, end: 5 + i, dialogue: {...emptyDialogue(), characterId: id, language: "en",
      takes: [{id: "take-" + id, label: id, voiceId: "voice-" + id, offset: i * .5, duration: 2}]},
  }));
  return {...emptyProductionDocument(), characters, voices, cues};
}
function model(options: Record<string, unknown>) {
  const first = options.text === "Open door";
  return {algorithm: "whisper-tiny-en-cross-attention-dtw-v1", modelRevision: englishAlignmentRevision,
    text: options.text, language: "en", sourceSha256: hash(first ? "A" : "B"), sourceSampleRate: 16000,
    sourceStartFrame: Number(options.offset) * 16000, sourceFrameCount: 32000, duration: 2, offset: options.offset,
    words: String(options.text).split(" ").map((word, i) => ({word, at: .25 + i * .7, confidence: .45 + i * .4}))};
}
function stock(): SpeechProvenance {
  return {version: 1, provider: "windows-local", requestId: "a".repeat(32), voiceId: "installed", voiceName: "Stock",
    language: "en-US", rate: 1, text: "Open door", cue: {id: "cue-A", kind: "speech", text: "Open door", start: 2, end: 5,
      voiceId: "", assignment: {characterId: "A", language: "en"}}, createdAt: 1, duration: 2, sampleRate: 16000,
    sha256: hash("A"), wordOnsets: [{word: "Open", at: .21}, {word: "door.", at: .7}]};
}
beforeEach(() => {
  advanceProjectEpoch(); commandManager.clear();
  useDAWStore.setState({...initial, productionDocument: scene(), globalLocked: false, isProjectLoading: false,
    projectRestoreError: "", cueDrafts: new Map(), seekTo: vi.fn(async () => {})});
  vi.spyOn(jobs, "runProductionTask").mockImplementation(async (_mode, opts) => model(opts));
  vi.spyOn(jobs, "productionLibrary").mockImplementation(async action => action === "speechCloneAsrStatus"
    ? {success: true, available: true, runtimeReady: true, ready: true} : {success: true});
});
afterEach(async () => {
  await commandManager.whenIdle(); commandManager.clear();
  vi.restoreAllMocks(); useDAWStore.setState(initial);
});
describe("overlapping dialogue word review", () => {
  it("reviews a single take without a character assignment, refuses a retired view and undoes only that take", async () => {
    const document = scene(); document.cues[0].dialogue!.characterId = "";
    useDAWStore.setState({productionDocument: document});
    vi.mocked(jobs.runProductionTask).mockImplementation(async (_, options) => ({...model(options), partial: true,
      words: [{word: "Open", at: .25, confidence: .61}, {word: "door"}]}));
    const review = await prepareSingleWordReview(left.cueId, left.takeId, () => true);
    expect(review.starts).toEqual([.25, undefined]);
    expect(review.character).toBe("A");
    expect(doc()).toBe(document);
    await expect(applySingleWordReview(review, [.25,.9], () => false)).rejects.toThrow(/changed/);
    await applySingleWordReview(review, [.25,.9], () => true);
    const saved = doc(), take = saved.cues[0].dialogue!.takes[0];
    expect(take.manualWordTiming).toMatchObject({characterId: "", starts: [.25,.9],
      suggestions: {words: [{index: 0, at: .25, confidence: .61}]}});
    expect(saved.cues[1]).toEqual(document.cues[1]);
    expect(parseProductionDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    commandManager.undo(); await commandManager.whenIdle(); expect(doc()).toEqual(document);
  });
  it("pairs a complete line with partial suggestions, keeping blanks, source identity and model provenance through review", async () => {
    const original = doc();
    const partial = {...model({text: "Stay here", offset: .5}), partial: true,
      words: [{word: "Stay"}, {word: "here", at: .9, confidence: .7}]};
    vi.mocked(jobs.runProductionTask).mockImplementation(async (_, options) => options.text === "Stay here" ? partial : model(options));
    const review = await propose();
    expect(review[0].starts).toEqual([.25,.95]);
    expect(review[1].starts).toEqual([undefined,.9]);
    expect(review[1].suggestions?.words).toEqual([{index: 1, at: .9, confidence: .7}]);
    expect(jobs.runProductionTask).toHaveBeenCalledTimes(2);
    expect(jobs.runProductionTask).toHaveBeenCalledWith("dialogueAlignWords", expect.objectContaining({allowPartial: true}));
    expect(doc()).toBe(original);
    await expect(applyOverlapReview(review, [[.25,.95], [NaN,.9]])).rejects.toThrow();
    expect(doc()).toBe(original);
    await applyOverlapReview(review, [[.25,.95], [.31,.92]]);
    const saved = doc();
    expect(saved.cues[0].dialogue!.takes[0].alignment?.sourceSha256).toBe(hash("A"));
    const take = saved.cues[1].dialogue!.takes[0];
    expect(take.alignment).toBeUndefined();
    expect(take.manualWordTiming).toMatchObject({characterId: "B", starts: [.31,.92], sourceSha256: hash("B"),
      suggestions: {algorithm: partial.algorithm, modelRevision: englishAlignmentRevision, words: [{index: 1, at: .9, confidence: .7}]}});
    expect(parseProductionDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    commandManager.undo(); await commandManager.whenIdle(); expect(doc()).toEqual(original);
    commandManager.redo(); await commandManager.whenIdle();
    vi.mocked(jobs.productionLibrary).mockImplementation(async (action) => action === "speechAlignmentInspect"
      ? {success: true, ...partial} : {success: true});
    const reopened = await propose();
    expect(reopened[1].starts).toEqual([.31,.92]);
    expect(reopened[1].suggestions).toEqual(take.manualWordTiming!.suggestions);
    expect(jobs.runProductionTask).toHaveBeenCalledTimes(2);
  });
  it("keeps an entirely refused lane blank, preserves a matched partner and rejects partials on the strict single-take path", async () => {
    vi.mocked(jobs.runProductionTask).mockImplementation(async (_, options) => options.text === "Open door"
      ? {...model(options), partial: true, words: [{word: "Open"}, {word: "door"}]} : model(options));
    const review = await propose();
    expect(review[0].starts).toEqual([undefined, undefined]);
    expect(review[1].alignment?.words.map(w => w.word)).toEqual(["Stay","here"]);
    await expect(alignDialogueWords(left.cueId, left.takeId)).rejects.toThrow();
    expect(vi.mocked(jobs.runProductionTask).mock.lastCall![1]).not.toHaveProperty("allowPartial");
    expect(commandManager.canUndo()).toBe(false);
  });
  it("rejects partial proposals with other words, windows, scores, hashes, model revisions or out-of-order anchors", () => {
    const reply = {...model({text: "Open door", offset: 0}), partial: true};
    const take = {offset: 0, duration: 2};
    for (const fields of [{words: [{word: "No"}, {word: "door"}]}, {words: [{word: "Open", at: .1}, {word: "door"}]},
      {words: [{word: "Open", confidence: .7}, {word: "door"}]}, {sourceStartFrame: 1}, {modelRevision: "different"},
      {words: [{word: "Open", at: .5, confidence: .8}, {word: "door", at: .4, confidence: .3}]},
      {words: [{word: "Open", at: .5, confidence: 2}, {word: "door"}]}])
      expect(() => parsePartialWordAlignment({...reply, ...fields}, take)).toThrow();
    expect(() => parsePartialWordAlignment(reply, take, hash("B"))).toThrow();
    expect(() => parseWordAlignment(reply, take)).toThrow();
    const complete = model({text: "Open door", offset: 0});
    expect(() => parseWordAlignment({...complete, transcriptVerification: "independent-beam-4"}, take)).toThrow();
  });
  it("spots a rehearsal mark from the native play clock and refuses out-of-take or retired positions", async () => {
    const [speaker] = await propose();
    const transport = useDAWStore.getState().transport;
    vi.spyOn(nativeBridge, "hasNativeBackend").mockReturnValue(true);
    const clock = vi.spyOn(nativeBridge, "getTransportPosition").mockResolvedValue(3.1);
    useDAWStore.setState({transport: {...transport, isPlaying: false, currentTime: 2.2}});
    expect(await overlapPlayheadTime(speaker, () => true)).toBe(2.2);
    expect(clock).not.toHaveBeenCalled();
    useDAWStore.setState({transport: {...transport, isPlaying: true, currentTime: 2.2}});
    expect(await overlapPlayheadTime(speaker, () => true)).toBe(3.1);
    await expect(overlapPlayheadTime(speaker, () => false)).rejects.toThrow(/selection changed/);
    clock.mockResolvedValue(4);
    await expect(overlapPlayheadTime(speaker, () => true)).rejects.toThrow(/inside/);
    clock.mockImplementationOnce(async () => { retireProjectActivation(); return 3.1; });
    await expect(overlapPlayheadTime(speaker, () => true)).rejects.toThrow(/project or take changed/);
  });
  it("marks every word explicitly without a model, saves both speakers atomically, and reuses the marked recordings", async () => {
    vi.mocked(jobs.productionLibrary).mockImplementation(async (action, input) => action === "speechAlignmentInspect"
      ? {success: true, sourceSha256: hash(input.offset ? "B" : "A"), sourceSampleRate: 16000,
         sourceStartFrame: Number(input.offset) * 16000, sourceFrameCount: 32000}
      : {success: true});
    const original = doc();
    const review = await prepareOverlapReview(left, right, true, () => true, "manual");
    expect(review.map(s => s.starts)).toEqual([[undefined, undefined], [undefined, undefined]]);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    await expect(applyOverlapReview(review, [[.14], [.11,.8]])).rejects.toThrow();
    await expect(applyOverlapReview(review, [[.2,.1], [.11,.8]])).rejects.toThrow();
    expect(doc()).toBe(original);
    await applyOverlapReview(review, [[.14,.9], [.11,.8]]);
    const saved = doc();
    expect(parseProductionDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    const first = saved.cues[0].dialogue!.takes[0];
    expect(first.manualWordTiming).toMatchObject({version: 1, characterId: "A", starts: [.14,.9], sourceSha256: hash("A")});
    expect(first.alignment).toBeUndefined();
    expect(first.reviewedWordStarts).toBeUndefined();
    commandManager.undo(); await commandManager.whenIdle(); expect(doc()).toEqual(original);
    commandManager.redo(); await commandManager.whenIdle(); expect(doc()).toEqual(saved);
    const again = await propose();
    expect(again.map(s => s.starts)).toEqual([[.14,.9], [.11,.8]]);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    await setEstimatedWordStart("cue-A","take-A",hash("A"),1,.95);
    await locateEstimatedWord("cue-A","take-A",1);
    expect(useDAWStore.getState().seekTo).toHaveBeenCalledWith(2.95);
    vi.mocked(jobs.productionLibrary).mockRejectedValueOnce(new Error("Recording changed"));
    await expect(locateEstimatedWord("cue-A","take-A",0)).rejects.toThrow(/changed/);
    const changed = structuredClone(doc());
    changed.cues[0].dialogue!.characterId = "B";
    useDAWStore.setState({productionDocument: changed});
    await expect(locateEstimatedWord("cue-A","take-A",0)).rejects.toThrow(/speaker/);
  });
  it("uses each isolated window and project origin, protects drafts and applies both speakers in one undoable edit", async () => {
    const original = doc();
    const review = await propose();
    expect(doc()).toBe(original);
    expect(jobs.runProductionTask).toHaveBeenNthCalledWith(2, "dialogueAlignWords", expect.objectContaining({
      filePath: "C:/recordings/B.wav", offset: .5, text: "Stay here"}));
    expect(review.map(r => r.character)).toEqual(["Speaker A", "Speaker B"]);
    await seekOverlapWord(review[1], .95);
    expect(useDAWStore.getState().seekTo).toHaveBeenCalledWith(3.95);
    await applyOverlapReview(review, [[.3, .95], [.25, 1.1]]);
    expect(jobs.productionLibrary).toHaveBeenCalledWith("speechAlignmentVerify", {filePath: "C:/recordings/B.wav", sourceSha256: hash("B")});
    const saved = doc();
    expect(saved.cues.map(c => c.dialogue!.takes[0].reviewedWordStarts)).toEqual([[.3, .95], [.25, 1.1]]);
    expect(saved.cues[1].dialogue!.takes[0].alignment?.sourceSha256).toBe(hash("B"));
    expect(parseProductionDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    commandManager.undo(); await commandManager.whenIdle();
    expect(doc()).toEqual(original);
    commandManager.redo(); await commandManager.whenIdle();
    expect(doc()).toEqual(saved);
    const again = await propose();
    expect(again[0].starts).toEqual([.3, .95]);
    expect(jobs.runProductionTask).toHaveBeenCalledTimes(2);
  });
  it("excludes touching intervals, unassigned speakers and other cues by the same character", () => {
    const [a, b] = doc().cues;
    expect(overlappingCharacterCues(a, [a, b, {...b, start: a.end}, {...b, end: a.start},
      {...b, dialogue: {...b.dialogue!, characterId: ""}}, {...b, dialogue: a.dialogue}])).toEqual([b]);
  });
  it("refuses a shared mix, copied sources and recordings that end before the overlap", async () => {
    await expect(prepareOverlapReview(left, right, false)).rejects.toThrow(/Confirm/);
    const original = scene();
    original.voices[1].filePath = original.voices[0].filePath;
    useDAWStore.setState({productionDocument: original});
    await expect(propose()).rejects.toThrow(/separate/);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    const shorter = scene();
    shorter.cues[0].dialogue!.takes[0].duration = 1;
    useDAWStore.setState({productionDocument: shorter});
    await expect(propose()).rejects.toThrow(/do not overlap/);
    useDAWStore.setState({productionDocument: scene()});
    vi.mocked(jobs.runProductionTask).mockImplementation(async (_, options) => ({...model(options), sourceSha256: hash("A")}));
    await expect(propose()).rejects.toThrow(/same recording/);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("never commits a first estimate when the second speaker's transcript is rejected", async () => {
    vi.mocked(jobs.runProductionTask).mockImplementationOnce(async (_, opts) => model(opts)).mockRejectedValueOnce(new Error("Script mismatch"));
    await expect(propose()).rejects.toThrow(/Script mismatch/);
    expect(doc().cues[0].dialogue!.takes[0].alignment).toBeUndefined();
  });
  it("rejects file changes, invalid neighbouring starts and late writes after replacement", async () => {
    const review = await propose(), original = doc();
    await expect(applyOverlapReview(review, [[.25, .95], [.75, .50]])).rejects.toThrow(/neighbouring/);
    vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success: true}).mockRejectedValueOnce(new Error("Changed recording"));
    await expect(applyOverlapReview(review, [[.25, .95], [.25, .95]])).rejects.toThrow(/Changed recording/);
    retireProjectActivation();
    await expect(applyOverlapReview(review, [[.25, .95], [.25, .95]])).rejects.toThrow(/project or take changed/);
    expect(doc()).toBe(original);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("discontinues work when the review is closed between speakers", async () => {
    let active = true;
    vi.mocked(jobs.runProductionTask).mockImplementation(async (_, opts) => { active = false; return model(opts); });
    await expect(prepareOverlapReview(left, right, true, () => active)).rejects.toThrow(/selection changed/);
    expect(jobs.runProductionTask).toHaveBeenCalledTimes(1);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("keeps original stock starts independent of acoustic estimates and refuses changed spoken words or character assignments", async () => {
    const document = scene(), source = stock();
    document.voices[0] = {...document.voices[0], rights: "synthetic", speech: source};
    useDAWStore.setState({productionDocument: document});
    const review = await propose();
    expect(review[0].starts).toEqual([.21, .7]);
    expect(review[0].alignment).toBeUndefined();
    expect(jobs.runProductionTask).toHaveBeenCalledTimes(1);
    await applyOverlapReview(review, [[.24, .7], [.25, .95]]);
    expect(doc().voices[0].speech!.wordOnsets).toEqual(source.wordOnsets);
    const changed = structuredClone(doc());
    changed.voices[0].speech!.wordOnsets![0].word = "Never";
    useDAWStore.setState({productionDocument: changed});
    await expect(propose()).rejects.toThrow(/spoken words/);
    changed.voices[0].speech!.cue.assignment!.characterId = "B";
    await expect(propose()).rejects.toThrow(/different script, language or speaker/);
  });
  it("accepts the language names in original local clone provenance", async () => {
    const document = scene(), source = stock();
    const clone = {id: "c".repeat(32), label: "Clone", sha256: "c".repeat(64), rights: "self" as const, scope: "Own demo",
      evidence: "Own recording", createdAt: 4, start: 0, duration: 5, sampleRate: 24000};
    document.voices[0] = {...document.voices[0], rights: "synthetic", speech: {...source, provider: "qwen3-local",
      language: "English", sampleRate: 24000, voiceId: clone.id, voiceName: clone.label, clone,
      modelRevision: "5d83992436eae1d760afd27aff78a71d676296fc", generationPolicy: "qwen-default-seed42-max250-v1",
      endOfSpeech: true, wordOnsets: undefined}};
    useDAWStore.setState({productionDocument: parseProductionDocument(document)});
    const result = await propose();
    expect(result[0].alignment?.sourceSha256).toBe(hash("A"));
  });
  it("offers setup before starting either model and refuses late or stale source seeks", async () => {
    for (const runtimeReady of [false, true]) {
      vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({available: true, runtimeReady, ready: false});
      await expect(propose()).rejects.toMatchObject({language: "en"});
    }
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    const review = await propose();
    vi.mocked(jobs.productionLibrary).mockRejectedValueOnce(new Error("The retained audio changed"));
    await expect(seekOverlapWord(review[0], .21)).rejects.toThrow(/changed/);
    await expect(seekOverlapWord(review[0], .21, () => false)).rejects.toThrow(/selection changed/);
    expect(useDAWStore.getState().seekTo).not.toHaveBeenCalled();
  });
});

import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { emptyProductionDocument, parseProductionDocument, parseTimedLyrics, exportSubtitles, parseReviewFile, mergeReviewNotes, compareDocuments, describeVersionChanges, deliveryRecommendation } from "../utils/productionDocument";
import { parseScoreDocument, selectedScore, exportMusicXML, scoreClock, scoreMIDI, type ScoreDocument } from "../utils/scoreExchange";
import { useDAWStore, createDefaultTrack } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { editProductionDocument, applyReviewFile, makeReviewFile, stageLyricsForAI, insertScoreTracks, insertVocalCue, createNamedVersion, listNamedVersions } from "../services/productionWorkflows";
import { runProductionTask, recheckProductionTask, cancelProductionTask, useProductionJob } from "../services/productionJobs";
import { advanceProjectEpoch, getProjectEpoch } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { projectMediaInventory, relinkMediaDocument } from "../utils/projectMedia";
import { resetSyncCache } from "../store/actions/clipBackendSync";
import { getRegisteredAction } from "../store/actionRegistry";
import { getAIModelsForWorkflow } from "../data/aiWorkflows";
import { writeFileSync, mkdirSync } from "node:fs";
const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const document = () => ({ ...emptyProductionDocument(), voices: [{ id: "voice", name: "Own recording", filePath: "C:/voice.wav", rights: "self" as const, evidence: "Recorded by me" }], cues: [{ id: "cue", start: 1, end: 3, text: "Words", voiceId: "voice", kind: "lyric" as const }] });
const score = (): ScoreDocument => ({ title: "Test & <score>", parts: [{ name: "Piano & solo", notes: [{ pitch: 60, startBeat: 0, lengthBeats: 6, velocity: 90, channel: 1 }, { pitch: 64, startBeat: 1, lengthBeats: .5, velocity: 80, channel: 1 }] }], tempos: [{ beat: 0, tempo: 120 }, { beat: 4, tempo: 60 }], numerator: 4, denominator: 4, issues: [] });
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
let progress: { state: string; requestId?: string; result?: Record<string, unknown>; error?: string }, nativeTracks: Map<string, Set<string>>;
beforeEach(async () => {
  vi.useFakeTimers(); vi.stubGlobal("window", { location: { hostname: "test.local" }, dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }); vi.stubGlobal("localStorage", { getItem: vi.fn(), setItem: vi.fn() });
  commandManager.clear(); await resetSyncCache(); progress = { state: "idle" }; nativeTracks = new Map([["existing", new Set()]]);
  useDAWStore.setState({ ...initial, tracks: [createDefaultTrack("existing", "Existing")], productionDocument: emptyProductionDocument(), projectPersistentId: "12345678-1234-1234-1234-123456789abc", productionPanel: null,
    projectRestoreError: "", isProjectLoading: false, globalLocked: false, lockSettings: { ...initial.lockSettings, items: false }, transport: { ...initial.transport, isPlaying: false, isRecording: false }, syncClipsWithBackend: vi.fn(async () => undefined), showToast: vi.fn() });
  useProductionJob.setState({ busy: false, phase: "", error: "", mode: "", requestId: "", result: undefined });
  vi.spyOn(nativeBridge, "sessionInterchange").mockImplementation(async (action, raw) => { const o = raw as Record<string, unknown>; if (action === "start") { progress = { state: "running", requestId: String(o.requestId) }; return { started: true, requestId: o.requestId }; } if (action === "cancel") { progress = { ...progress, state: "cancelled" }; return true; } return progress; });
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => { nativeTracks.set(id!, new Set()); return id!; }); vi.spyOn(nativeBridge, "removeTrack").mockImplementation(async id => nativeTracks.delete(id));
  vi.spyOn(nativeBridge, "addPlaybackClip").mockImplementation(async (id, _p, _s, _d, _o, _g, _i, _f, clipId) => { nativeTracks.get(id)?.add(clipId!); return nativeTracks.has(id); });
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockImplementation(async (id, clip) => nativeTracks.get(id)?.delete(clip) ?? false);
  vi.spyOn(nativeBridge, "importMediaFile").mockImplementation(async filePath => ({ filePath, duration: 10, sampleRate: 48000, numChannels: 1, format: "wav" }));
  vi.spyOn(nativeBridge, "setTrackMIDIClips").mockResolvedValue(true); vi.spyOn(nativeBridge, "setTempo").mockResolvedValue(true); vi.spyOn(nativeBridge, "setTempoMarkers").mockResolvedValue(true); vi.spyOn(nativeBridge, "setTimeSignature").mockResolvedValue(true);
});
afterEach(async () => {
  progress = { state: "idle" }; vi.mocked(nativeBridge.sessionInterchange).mockResolvedValue(progress); await recheckProductionTask(); await flush();
  commandManager.clear(); await resetSyncCache(); useDAWStore.setState(initial); vi.clearAllTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
const finish = async (result: Record<string, unknown>) => { progress = { ...progress, state: "done", result }; await vi.advanceTimersByTimeAsync(300); };
const undo = async () => { commandManager.undo(); return commandManager.whenIdle(); }, redo = async () => { commandManager.redo(); return commandManager.whenIdle(); };
describe("timed lyrics, provenance and production document compatibility", () => {
  it("migrates absent data and round trips complete optional project data without a schema bump", () => { expect(parseProductionDocument()).toEqual(emptyProductionDocument()); const p = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: [], productionDocument: document() })); expect(p.productionDocument).toEqual(document()); expect(parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: [] })).productionDocument).toEqual(emptyProductionDocument()); });
  it("tracks vocal and video media through inventory and relinking", () => { const doc = { ...document(), video: { filePath: "C:/film.mp4", offset: -2, durationSeconds: 12, width: 1920, height: 1080, fps: 25 } }; const s = { ...state(), productionDocument: doc }; expect(projectMediaInventory(s).map(i => i.path)).toEqual(["C:/film.mp4", "C:/voice.wav"]); const moved = relinkMediaDocument(s, [{ originalPath: "C:/voice.wav", newPath: "D:/voice.wav" }, { originalPath: "C:/film.mp4", newPath: "D:/film.mp4" }]); expect(moved.productionDocument?.voices[0].filePath).toBe("D:/voice.wav"); expect(moved.productionDocument?.video?.filePath).toBe("D:/film.mp4"); });
  it.each([{ rights: "unknown" }, { evidence: "" }, { filePath: "" }])("rejects incomplete vocal-source provenance %j", change => { const d = document(); Object.assign(d.voices[0], change); expect(() => parseProductionDocument(d)).toThrow(); });
  it.each([{ start: NaN }, { end: 1 }, { end: 86401 }, { voiceId: "foreign" }, { text: "" }])("rejects invalid cue data %j", change => { const d = document(); Object.assign(d.cues[0], change); expect(() => parseProductionDocument(d)).toThrow(); });
  it("rejects duplicate identities and missing video bounds", () => { const d = document(); d.cues.push(d.cues[0]); expect(() => parseProductionDocument(d)).toThrow(); expect(() => parseProductionDocument({ ...document(), video: { filePath: "C:/film" } })).toThrow(); });
  it("preserves SRT milliseconds, multiline text and overlapping cues", () => { const input = "1\n00:00:01,125 --> 00:00:03,500\nOne\nTwo\n\n2\n00:00:02,000 --> 00:00:04,000\nOverlap"; const cues = parseTimedLyrics(input, "srt"); expect(cues.map(c => [c.start, c.end, c.text])).toEqual([[1.125, 3.5, "One\nTwo"], [2, 4, "Overlap"]]); expect(parseTimedLyrics(exportSubtitles(cues), "srt").map(c => ({ ...c, id: "" }))).toEqual(cues.map(c => ({ ...c, id: "" }))); });
  it("reads repeated LRC tags and explicitly infers last-line duration", () => { const cues = parseTimedLyrics("[ti:Song]\n[00:01.25][00:05.50]Chorus\n[00:10.000]End", "lrc"); expect(cues.map(c => [c.start, c.end])).toEqual([[1.25, 5.5], [5.5, 10], [10, 14]]); });
  it.each(["[offset:100]\n[00:01]Words", "[00:90]Bad", "Untimed words", "[00:01]A\n[00:01]B"])("rejects ambiguous LRC %s", value => { expect(() => parseTimedLyrics(value, "lrc")).toThrow(); });
  it("rejects malformed SRT instead of dropping blocks", () => { expect(() => parseTimedLyrics("1\n00:00:04,000 --> 00:00:02,000\nBad", "srt")).toThrow(); expect(() => parseTimedLyrics("No timing", "srt")).toThrow(); });
  it("makes cue/voice changes a single undoable document edit", async () => { editProductionDocument(document(), "Timed cues"); expect(state().productionDocument).toEqual(document()); expect(commandManager.getUndoStack()).toHaveLength(1); expect(await undo()).toBe(true); expect(state().productionDocument.cues).toEqual([]); expect(await redo()).toBe(true); expect(state().productionDocument).toEqual(document()); });
  it("guards production edits while locked or after project replacement", async () => { useDAWStore.setState({ globalLocked: true }); expect(() => editProductionDocument(document(), "edit")).toThrow(); useDAWStore.setState({ globalLocked: false }); editProductionDocument(document(), "edit"); advanceProjectEpoch(); const count = commandManager.getUndoStack().length; commandManager.undo(); expect(commandManager.getUndoStack()).toHaveLength(count); expect(state().productionDocument).toEqual(document()); });
  it("stages text only on a lyrics-capable AI model/workflow with one Undo", async () => { const model = getAIModelsForWorkflow("lyrics-style")[0]; const track = { ...createDefaultTrack("ai", "AI", undefined, "ai"), aiWorkflow: "lyrics-style", aiMusicModelId: model.id }; useDAWStore.setState({ tracks: [track], selectedTrackId: track.id }); stageLyricsForAI(document().cues); expect(state().tracks[0].aiWorkflowParams?.lyrics).toBe("Words"); expect(commandManager.getUndoStack()[commandManager.getUndoStack().length - 1]?.type).toBe("LYRICS_TO_AI"); await undo(); expect(state().tracks[0].aiWorkflowParams?.lyrics).not.toBe("Words"); });
  it("rejects unsupported AI lyric handoff without changing track data", () => { expect(() => stageLyricsForAI(document().cues)).toThrow(); expect(commandManager.canUndo()).toBe(false); });
  it("inserts authorised audio at the saved cue and preserves unrelated tracks with Undo/Redo", async () => { useDAWStore.setState({ productionDocument: document() }); await insertVocalCue("cue", "existing"); const c = state().tracks[0].clips[0]; expect(c).toMatchObject({ startTime: 1, duration: 2, offset: 0, filePath: "C:/voice.wav" }); expect(await undo()).toBe(true); expect(state().tracks[0].clips).toEqual([]); expect(await redo()).toBe(true); expect(state().tracks[0].clips[0].id).toBe(c.id); });
  it("does not publish vocal data after a project changes during native acceptance", async () => {
    useDAWStore.setState({ productionDocument: document() });
    vi.mocked(nativeBridge.addPlaybackClip).mockImplementationOnce(async () => { advanceProjectEpoch(); return true; });
    await expect(insertVocalCue("cue", "existing")).rejects.toThrow(/project changed/);
    expect(state().tracks[0].clips).toEqual([]); expect(commandManager.canUndo()).toBe(false);
  });
  it("rolls back rejected vocal publication", async () => { useDAWStore.setState({ productionDocument: document() }); vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false); await expect(insertVocalCue("cue", "")).rejects.toThrow(); expect(state().tracks).toHaveLength(1); expect(nativeTracks.size).toBe(1); expect(commandManager.canUndo()).toBe(false); });
});
describe("portable reviews and immutable version requests", () => {
  const note = () => ({ id: "comment", author: "Reviewer", text: "Change phrase", time: 2.5, status: "open" as const, baseVersionId: "base" });
  it("retains conflicting comments only under the explicitly chosen policy", () => { const newer = { ...note(), status: "resolved" as const }; expect(mergeReviewNotes([note()], [newer], "local")).toEqual({ notes: [note()], conflicts: ["comment"] }); expect(mergeReviewNotes([note()], [newer], "incoming").notes).toEqual([newer]); });
  it("rejects foreign projects and malformed review payloads", () => { expect(() => applyReviewFile({ ...makeReviewFile(""), projectId: "foreign" }, "local")).toThrow(); expect(() => parseReviewFile({ format: "other" })).toThrow(); });
  it("merges comments once with Undo and preserves their base version", async () => { const file = { ...makeReviewFile("base"), notes: [note()] }; applyReviewFile(file, "local"); expect(state().productionDocument.reviews).toEqual([note()]); expect(await undo()).toBe(true); expect(state().productionDocument.reviews).toEqual([]); });
  it("describes concrete added/removed tracks and changed clip counts", () => { expect(describeVersionChanges({ tracks: [{ id: "a", name: "Piano", clips: [{ id: "c", startTime: 2 }] }, { id: "new", name: "New" }] }, { tracks: [{ id: "a", name: "Piano", clips: [{ id: "c", startTime: 1 }] }, { id: "gone", name: "Old" }] })).toEqual(expect.arrayContaining(["Piano audio: 0 added, 0 removed, 1 changed", "New: added since version", "Old: removed since version"])); });
  it("compares complete serialized fields while ignoring save bookkeeping", () => { expect(compareDocuments({ savedAt: 1, tracks: [{ fx: "a" }], tempo: 120 }, { savedAt: 2, tracks: [{ fx: "b" }], tempo: 120 })).toEqual(["tracks"]); });
  it("validates version ownership before showing a library", async () => { vi.spyOn(nativeBridge, "productionLibrary").mockResolvedValue({ success: true, entries: [{ id: "bad" }] }); await expect(listNamedVersions()).rejects.toThrow(/version/); });
  it("captures before launch and binds a distinct version identity", async () => { useDAWStore.setState({ captureProjectSnapshot: vi.fn(async () => JSON.stringify({ tracks: [], projectPersistentId: state().projectPersistentId })) }); const creating = createNamedVersion("Named", "Notes"); await flush(); const call = vi.mocked(nativeBridge.sessionInterchange).mock.calls.find(c => c[0] === "start")![1] as Record<string, unknown>; expect(call.mode).toBe("versionCreate"); expect(call.versionId).not.toBe(call.requestId); await finish({ success: true, entry: { id: call.versionId, projectId: state().projectPersistentId, name: "Named", note: "Notes", createdAt: 1, projectPath: "C:/version/session.osproj" } }); expect((await creating).name).toBe("Named"); });
});
describe("bounded score exchange and score-to-MIDI transactions", () => {
  it.each([{ numerator: 3.5 }, { denominator: "4" }])("rejects malformed score meter without coercion %j", change => {
    expect(() => parseScoreDocument({ ...score(), ...change })).toThrow(/bounds/);
  });
  it("rolls back score acceptance if the project is locked while native work is pending", async () => {
    vi.mocked(nativeBridge.setTrackMIDIClips).mockImplementationOnce(async () => { useDAWStore.setState({ globalLocked: true }); return true; });
    await expect(insertScoreTracks(scoreMIDI(score()), getProjectEpoch(), 0)).rejects.toThrow(/changed/);
    expect(nativeTracks.size).toBe(1); expect(state().tracks).toHaveLength(1); expect(commandManager.canUndo()).toBe(false);
  });
  it("integrates the source tempo map before creating MIDI", () => { const s = score(), c = scoreClock(s); expect(c.toSeconds(4)).toBe(2); expect(c.toSeconds(6)).toBe(4); expect(scoreMIDI(s)[0].clip.events.find(e => e.type === "noteOff" && e.note === 60)?.timestamp).toBe(4); });
  it("exports escaped XML, tempo offsets, multiple voices and cross-measure ties", () => { const xml = exportMusicXML(score()); expect(xml).toContain("Test &amp; &lt;score&gt;"); expect(xml).toContain('<tie type="start"/>'); expect(xml).toContain('<tie type="stop"/>'); expect(xml).toContain("<backup>"); expect(xml).toContain('<sound tempo="60"/>'); mkdirSync("../output", { recursive: true }); writeFileSync("../output/items27-30-score-roundtrip.musicxml", xml); });
  it("rejects unsupported score sizes and invalid source notes", () => { expect(() => parseScoreDocument({ ...score(), parts: Array(33).fill(score().parts[0]) })).toThrow(); const s = score(); s.parts[0].notes[0].pitch = 60.5; expect(() => parseScoreDocument(s)).toThrow(); const long = score(); long.parts[0].notes[0].startBeat = 2000; expect(() => exportMusicXML(long)).toThrow(/256 measures/); });
  it("bakes visible MIDI clip offsets and project tempo into the score plan", () => { const t = createDefaultTrack("midi", "Piano", undefined, "midi"); t.midiClips = scoreMIDI(score())[0] ? [scoreMIDI(score())[0].clip] : []; useDAWStore.setState({ tracks: [t], tempoMarkers: [{ id: "tempo", time: 2, tempo: 60 }] }); const result = selectedScore(state(), [t.id]); expect(result.parts[0].notes[0]).toMatchObject({ pitch: 60, startBeat: 0, lengthBeats: 6 }); });
  it("publishes score parts with a stable-ID Undo/Redo", async () => { await insertScoreTracks(scoreMIDI(score()), getProjectEpoch(), 3); const t = state().tracks[1]; expect(t.midiClips[0].startTime).toBe(3); expect(nativeBridge.setTrackMIDIClips).toHaveBeenCalled(); expect(await undo()).toBe(true); expect(state().tracks).toHaveLength(1); expect(await redo()).toBe(true); expect(state().tracks[1].id).toBe(t.id); });
  it("adopts tempo/meter only explicitly and restores the old map on Undo", async () => { const s = score(), map = scoreClock(s); useDAWStore.setState({ transport: { ...state().transport, tempo: 137 } }); await insertScoreTracks(scoreMIDI(s), getProjectEpoch(), 0, map); expect(state().transport.tempo).toBe(120); expect(state().tempoMarkers[0].time).toBe(2); expect(await undo()).toBe(true); expect(state().transport.tempo).toBe(137); expect(state().tempoMarkers).toEqual([]); });
  it("rejects combining map replacement with a timeline offset", async () => { await expect(insertScoreTracks(scoreMIDI(score()), getProjectEpoch(), 3, scoreClock(score()))).rejects.toThrow(/offset zero/); expect(nativeBridge.addTrack).not.toHaveBeenCalled(); });
  it("rolls back earlier native score tracks after a later MIDI failure", async () => { const parts = [...scoreMIDI(score()), ...scoreMIDI(score())]; vi.mocked(nativeBridge.setTrackMIDIClips).mockResolvedValueOnce(true).mockResolvedValueOnce(false); await expect(insertScoreTracks(parts, getProjectEpoch(), 0)).rejects.toThrow(); expect(state().tracks).toHaveLength(1); expect(nativeTracks.size).toBe(1); expect(commandManager.canUndo()).toBe(false); });
});
describe("production task ownership and delivery planning", () => {
  it("queries its request identity even when another dialog uses the worker", async () => {
    const task = runProductionTask("textRead", {}); await flush();
    expect(nativeBridge.sessionInterchange).toHaveBeenCalledWith("status", { requestId: progress.requestId });
    await finish({ success: true, text: "owned" }); expect((await task).text).toBe("owned");
  });
  it("does not recheck a start whose native acceptance is still pending", async () => {
    let accept!: (value: unknown) => void;
    vi.mocked(nativeBridge.sessionInterchange).mockImplementationOnce(() => new Promise(resolve => { accept = resolve; }));
    const task = runProductionTask("textRead", {}); await recheckProductionTask();
    expect(nativeBridge.sessionInterchange).toHaveBeenCalledTimes(1);
    const id = useProductionJob.getState().requestId; progress = { requestId: id, state: "done", result: { success: true, text: "saved" } };
    accept({ started: true, requestId: id }); expect((await task).text).toBe("saved");
  });
  it.each([["lyrics","narrate"],["dialogue","dub"],["versions","versions"],["score","score"],["delivery","delivery"]])("opens %s through the action registry", (command,tab) => {
    getRegisteredAction("view.production." + command)!.execute(); expect(state().productionPanel).toBe(tab);
  });
  it("retains task ownership after a lost start reply", async () => { const normal = vi.mocked(nativeBridge.sessionInterchange).getMockImplementation()!; vi.mocked(nativeBridge.sessionInterchange).mockImplementation(async (a, o) => { const r = await normal(a, o); if (a === "start") throw new Error("lost"); return r; }); const task = runProductionTask("textRead", { filePath: "C:/text.srt" }); await flush(); expect(useProductionJob.getState().busy).toBe(true); await recheckProductionTask(); await finish({ success: true, text: "retained" }); expect((await task).text).toBe("retained"); });
  it("retains a failed poll until explicit recheck", async () => { const task = runProductionTask("videoProbe", { filePath: "C:/film" }); await flush(); vi.mocked(nativeBridge.sessionInterchange).mockRejectedValueOnce(new Error("lost status")); await vi.advanceTimersByTimeAsync(300); expect(useProductionJob.getState().busy).toBe(true); progress = { ...progress, state: "done", result: { success: true, width: 160 } }; await recheckProductionTask(); expect((await task).width).toBe(160); });
  it("never consumes a foreign task's result", async () => { const task = runProductionTask("textRead", {}); await flush(); const id = progress.requestId; progress = { state: "done", requestId: "foreign", result: { success: true } }; await vi.advanceTimersByTimeAsync(300); expect(useProductionJob.getState().busy).toBe(true); progress.requestId = id; await recheckProductionTask(); expect(await task).toEqual({ success: true }); });
  it("cancels only its owned task and releases after terminal acknowledgement", async () => { const task = runProductionTask("videoProbe", {}); const rejected = expect(task).rejects.toThrow(/cancelled/); await flush(); const id = progress.requestId; await cancelProductionTask(); await rejected; expect(nativeBridge.sessionInterchange).toHaveBeenCalledWith("cancel", { requestId: id }); expect(useProductionJob.getState().busy).toBe(false); });
  it("does not claim that a peak-limited gain can meet an incompatible target", () => { expect(deliveryRecommendation({ integrated: -20, truePeak: -.5 }, -14, -1)).toMatchObject({ desiredGain: 6, safeGain: -.5, needsDynamics: true }); expect(deliveryRecommendation({ integrated: -20, truePeak: -8 }, -23, -1)).toMatchObject({ safeGain: -3, predictedIntegrated: -23, needsDynamics: false }); });
  it("does not produce delivery gain from silence/undefined/nonfinite results", () => { expect(deliveryRecommendation({ integrated: null, truePeak: null }, -23, -1)).toBeNull(); expect(deliveryRecommendation({ integrated: Infinity, truePeak: 0 }, -23, -1)).toBeNull(); });
});

describe("named version restore uses the existing guarded project transaction", () => {
  beforeEach(() => {
    vi.useRealTimers();
    advanceProjectEpoch();
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(nativeBridge)))
      if (/^(set|add|remove|bypass|restore|reset|close|stop|panic)/.test(key) && typeof (nativeBridge as any)[key] === "function" && !vi.isMockFunction((nativeBridge as any)[key])) vi.spyOn(nativeBridge as any, key).mockResolvedValue(true);
    vi.mocked(nativeBridge.addTrack).mockImplementation(async id => { nativeTracks.set(id!, new Set()); return id!; });
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getTrackFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]); vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true); vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
    useDAWStore.setState({ captureProjectSnapshot: initial.captureProjectSnapshot, restoreProjectVersion: initial.restoreProjectVersion, projectPath: "C:/current.osproj", projectNotes: "Current notes", productionDocument: emptyProductionDocument(), isModified: false });
  });
  const olderVersion = async () => JSON.stringify({ ...JSON.parse(await state().captureProjectSnapshot()), projectNotes: "Older notes" });
  it("does not label an immutable version clean after saving newer native plug-in controls", async () => {
    const slot = { automationKey: "vst", name: "Vendor", type: "plugin" as const, pluginPath: "vendor.vst3",
      pluginFormat: "VST3", state: "old-controls", bypassed: false, forceFloat: false };
    const older = { ...JSON.parse(await olderVersion()), masterFXStageState: [slot] };
    expect(await state().restoreProjectVersion(JSON.stringify(older))).toBe(true);
    vi.mocked(nativeBridge.getFXStageState).mockImplementation(async chain =>
      chain === "master" ? [{ ...slot, state: "changed-controls" }] : []);
    state().setModified(true);
    expect(await state().saveProject()).toBe(true);
    const disk = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.lastCall![1]);
    expect(disk.masterFXStageState[0].state).toBe("changed-controls");
    expect(await undo()).toBe(true);
    expect(state().isModified).toBe(true);
    expect(await redo()).toBe(true);
    const master = vi.mocked(nativeBridge.setFXStageState).mock.calls.filter(([chain]) => chain === "master");
    expect(master[master.length - 1][1][0].state).toBe("old-controls");
    expect(state().isModified).toBe(true);
    // Saving the replayed state should establish a new clean baseline.
    vi.mocked(nativeBridge.getFXStageState).mockImplementation(async chain => chain === "master" ? [slot] : []);
    expect(await state().saveProject()).toBe(true);
    expect(await undo()).toBe(true);
    expect(await redo()).toBe(true);
    expect(state().isModified).toBe(false);
  });
  it("prompts on quit after undoing a saved restore and returns to clean on Redo", async () => {
    useDAWStore.setState({ projectTabsEnabled: false });
    vi.spyOn(nativeBridge, "quitApplication").mockResolvedValue(undefined);
    expect(await state().restoreProjectVersion(await olderVersion())).toBe(true);
    expect(await state().saveProject()).toBe(true);
    const saved = vi.mocked(nativeBridge.saveProjectToFile).mock.lastCall!;
    expect(JSON.parse(saved[1]).projectNotes).toBe("Older notes");
    expect(await undo()).toBe(true);
    expect(state()).toMatchObject({ projectNotes: "Current notes", isModified: true });
    await state().requestQuit();
    expect(state().showUnsavedChangesDialog).toBe(true);
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    state().dismissUnsavedChangesDialog();
    expect(await redo()).toBe(true);
    expect(state()).toMatchObject({ projectNotes: "Older notes", isModified: false });
  });
  it("retains Save As destinations through Undo, Save and Redo", async () => {
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:/newcopy.osproj");
    expect(await state().restoreProjectVersion(await olderVersion())).toBe(true);
    expect(await state().saveProject(true)).toBe(true);
    expect(await undo()).toBe(true);
    expect(state()).toMatchObject({ projectPath: "C:/newcopy.osproj", isModified: true });
    expect(await state().saveProject()).toBe(true);
    expect(vi.mocked(nativeBridge.saveProjectToFile).mock.lastCall![0]).toBe("C:/newcopy.osproj");
    expect(await redo()).toBe(true);
    expect(state()).toMatchObject({ projectPath: "C:/newcopy.osproj", isModified: true });
    expect(await undo()).toBe(true);
    expect(state()).toMatchObject({ projectPath: "C:/newcopy.osproj", isModified: false });
  });
  it("does not transfer the savepoint for failed saves or recovery-only writes", async () => {
    expect(await state().restoreProjectVersion(await olderVersion())).toBe(true);
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValueOnce(false);
    expect(await state().saveProject()).toBe(false);
    expect(await state().saveProject(false, true)).toBe(true);
    expect(await undo()).toBe(true);
    expect(state()).toMatchObject({ projectNotes: "Current notes", isModified: false });
    expect(await redo()).toBe(true);
    expect(state().isModified).toBe(true);
  });
  it("rejects version restoration and history replay until a pending Save As has settled", async () => {
    const version = await olderVersion();
    expect(await state().restoreProjectVersion(version)).toBe(true);
    let choose!: (path: string) => void;
    const destination = new Promise<string>(resolve => { choose = resolve; });
    vi.spyOn(nativeBridge, "showSaveDialog").mockReturnValue(destination);
    const save = state().saveProject(true);
    const blockedRestore = await state().restoreProjectVersion(version);
    const blockedUndo = await undo();
    choose("C:/pending.osproj");
    expect(await save).toBe(true);
    expect(blockedRestore).toBe(false);
    expect(blockedUndo).toBe(false);
    expect(state()).toMatchObject({ projectNotes: "Older notes", projectPath: "C:/pending.osproj", isModified: false });
    expect(await undo()).toBe(true);
    expect(state()).toMatchObject({ projectNotes: "Current notes", projectPath: "C:/pending.osproj", isModified: true });
  });
  it("does not roll back over an edit made while preparing Undo", async () => {
    expect(await state().restoreProjectVersion(await olderVersion())).toBe(true);
    const priorEpoch = getProjectEpoch();
    const pending = undo();
    useDAWStore.setState({ projectNotes: "Last-minute edit", isModified: true });
    expect(await pending).toBe(false);
    expect(getProjectEpoch()).toBe(priorEpoch);
    expect(state().projectNotes).toBe("Last-minute edit");
    expect(commandManager.canUndo()).toBe(true);
  });
  it("restores the complete production document with recovery, same project identity/path and Undo/Redo", async () => {
    const projectId = state().projectPersistentId, data = JSON.parse(await state().captureProjectSnapshot()); data.productionDocument = document(); data.projectNotes = "Older notes";
    expect(await state().restoreProjectVersion(JSON.stringify(data))).toBe(true);
    expect(state()).toMatchObject({ productionDocument: document(), projectPersistentId: projectId, projectPath: "C:/current.osproj", projectNotes: "Older notes", isModified: true });
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/current.osproj", expect.any(String), true, expect.any(Number), expect.any(String));
    expect(await undo()).toBe(true); expect(state().productionDocument).toEqual(emptyProductionDocument()); expect(state().projectNotes).toBe("Current notes");
    expect(await redo()).toBe(true); expect(state().productionDocument).toEqual(document());
  });
  it("includes production content in the ordinary saved-project comparison", async () => {
    const data = await state().captureProjectSnapshot();
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(data);
    useDAWStore.setState({ productionDocument: document() }); await state().compareWithSavedProject();
    expect(state().projectCompareData?.settingsDiff.some(d => d.field === "Production notes / content")).toBe(true);
  });
  it("rejects missing collected media before retiring the current session", async () => {
    const tracks = state().tracks, data = JSON.parse(await state().captureProjectSnapshot()); data.productionDocument = document();
    vi.mocked(nativeBridge.fileExists).mockResolvedValue(false);
    expect(await state().restoreProjectVersion(JSON.stringify(data))).toBe(false); expect(state().tracks).toBe(tracks); expect(state().productionDocument).toEqual(emptyProductionDocument()); expect(commandManager.canUndo()).toBe(false);
  });
});

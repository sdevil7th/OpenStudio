import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useDAWStore, createDefaultTrack, type AudioClip } from "../store/useDAWStore";
import { nativeBridge, type StemSepProgress } from "../services/NativeBridge";
import { DEFAULT_STEM_OPTIONS, parseStemHistory, parseStemNames, parseStemOptions, stemSourceIdentity, type StemRecord } from "../utils/stemWorkflow";
import { startStemJob, useStemJob, cancelStemJob, recheckStemJob, inspectStemFiles, recoverStemEntry, recoverStemHistory, stemSourceProblem, removeStemRecord } from "../services/stemJobs";
import { insertStemSet } from "../services/stemInsertion";
import { commandManager } from "../store/commands";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { projectMediaInventory, relinkMediaDocument, restoreCollectedMediaDocument } from "../utils/projectMedia";
import { resetSyncCache } from "../store/actions/clipBackendSync";
import { normalizeWorkRecovery } from "../utils/workRecoveryValidation";
import { getRegisteredAction } from "../store/actionRegistry";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const source: AudioClip = { id: "source", name: "Song", filePath: "C:/song.wav", startTime: 6, offset: 2,
  duration: 3.5, volumeDB: -3, fadeIn: .03, fadeOut: .08, fadeInShape: 1, fadeOutShape: 2, color: "#fff", sampleRate: 44100,
  gainEnvelope: [{ time: 0, gain: .8 }, { time: 3, gain: 1 }] };
const ready = (id = "session/first"): StemRecord => ({ version: 1, id, requestId: id.replace("/", "-"), projectId: "project", createdAt: 10, updatedAt: 20,
  source: { trackId: "source-track", clipId: source.id, name: source.name, filePath: source.filePath, startTime: source.startTime, offset: source.offset,
    duration: source.duration, identity: stemSourceIdentity(source) }, requested: ["Vocals", "Drums"], options: { ...DEFAULT_STEM_OPTIONS }, status: "ready",
  files: [{ name: "Vocals", filePath: "C:/" + id.replace("/", "-") + "-vocals.wav", duration: 10, sampleRate: 48000 },
    { name: "Drums", filePath: "C:/" + id.replace("/", "-") + "-drums.wav", duration: 10, sampleRate: 48000 }], placements: [] });
const flush = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
const undo = async () => { commandManager.undo(); return commandManager.whenIdle(); };
const redo = async () => { commandManager.redo(); return commandManager.whenIdle(); };
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { resolve, promise }; };
let nativeTracks: Map<string, Set<string>>, progress: StemSepProgress, journal = 0;
beforeEach(async () => {
  vi.useFakeTimers(); vi.stubGlobal("window", { location: { hostname: "test.local" }, dispatchEvent: vi.fn(() => true), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  commandManager.clear(); await resetSyncCache();
  nativeTracks = new Map([["source-track", new Set([source.id, "unrelated"])] ]);
  const track = createDefaultTrack("source-track", "Song track"); track.clips = [structuredClone(source), { ...source, id: "unrelated", startTime: 30 }];
  useDAWStore.setState({ ...initial, projectPersistentId: "project", projectPath: "C:/session.osproj", tracks: [track], stemSeparations: [],
    trackGroups: [], selectedTrackIds: [track.id], selectedTrackId: track.id, globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
    isProjectLoading: false, projectRestoreError: "", transport: { ...initial.transport, isRecording: false, isPlaying: false },
    syncClipsWithBackend: vi.fn(async () => undefined), showToast: vi.fn() });
  useStemJob.setState({ phase: "idle", id: undefined, progress: undefined, error: "" }); journal = 0; progress = { state: "idle", progress: 0 };
  vi.spyOn(nativeBridge, "workRecovery").mockImplementation(async (action, _id, _payload) => action === "createStem" ? "session/job-" + ++journal
    : action === "historyStem" ? { entries: [], truncated: false } : true);
  vi.spyOn(nativeBridge, "separateStemsAsync").mockImplementation(async (_track, _clip, options) => {
    progress = { requestId: options.requestId, state: "loading", progress: .1 }; return { started: true, requestId: options.requestId };
  });
  vi.spyOn(nativeBridge, "getStemSeparationProgress").mockImplementation(async () => progress);
  vi.spyOn(nativeBridge, "cancelStemSeparation").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "importMediaFile").mockImplementation(async path => ({ filePath: path, duration: 10, sampleRate: 48000, numChannels: 2, format: "wav" }));
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => { nativeTracks.set(id!, new Set()); return id!; });
  vi.spyOn(nativeBridge, "removeTrack").mockImplementation(async id => nativeTracks.delete(id));
  vi.spyOn(nativeBridge, "addPlaybackClip").mockImplementation(async (trackId, _file, _start, _duration, _offset, _gain, _in, _out, clipId) => {
    const clips = nativeTracks.get(trackId); if (!clips || clips.has(clipId!)) return false; clips.add(clipId!); return true;
  });
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockImplementation(async (trackId, clipId) => nativeTracks.get(trackId)?.delete(clipId) ?? false);
  vi.spyOn(nativeBridge, "setClipGainEnvelope").mockResolvedValue(true);
});
afterEach(async () => {
  vi.mocked(nativeBridge.cancelStemSeparation).mockResolvedValue(true);
  vi.mocked(nativeBridge.workRecovery).mockImplementation(async () => true);
  await cancelStemJob(); await flush(); commandManager.clear(); await resetSyncCache();
  useDAWStore.setState(initial); vi.clearAllTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
const record = (id = "session/first") => { const r = ready(id); useDAWStore.setState(s => ({ stemSeparations: [...s.stemSeparations, r] })); return r; };
const start = () => startStemJob("source-track", "source", ["Vocals", "Drums"], DEFAULT_STEM_OPTIONS);
async function complete() { progress = { requestId: progress.requestId, state: "done", progress: 1, stemFiles: ready().files, backend: "cpu" }; await vi.advanceTimersByTimeAsync(350); }

describe("stem record validation, source identity and portable assets", () => {
  it("opens history from the registry without requiring a selected source clip", () => {
    record(); const before = state().tracks;
    getRegisteredAction("view.stemHistory")!.execute();
    expect(state().showStemSeparation).toBe(true); expect(state().stemSepClipId).toBeNull(); expect(state().tracks).toBe(before);
  });
  it("loads old projects and round trips optional stem requests without a format bump", () => {
    expect(parseStemHistory(undefined)).toEqual([]);
    const r = record(); const data = parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: state().tracks, stemSeparations: [r] }));
    expect(data.stemSeparations).toEqual([r]);
    expect(() => parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: state().tracks }))).not.toThrow();
  });
  it("recalls active statuses as interrupted without automatically restarting", () => {
    for (const status of ["queued", "running", "uncertain"] as const) expect(parseStemHistory([{ ...ready(), status }], true)[0].status).toBe("interrupted");
    expect(nativeBridge.separateStemsAsync).not.toHaveBeenCalled();
  });
  it("rejects duplicate requests/stems, incomplete results and invalid processing options", () => {
    expect(() => parseStemHistory([ready(), ready()])).toThrow();
    expect(() => parseStemNames(["Vocals", "Vocals"])).toThrow(); expect(() => parseStemNames(["Unknown"])).toThrow();
    expect(() => parseStemHistory([{ ...ready(), files: [] }])).toThrow();
    expect(() => parseStemHistory([{ ...ready(), source: { ...ready().source, offset: NaN } }])).toThrow();
    expect(() => parseStemOptions({ ...DEFAULT_STEM_OPTIONS, chunkDuration: 1 })).toThrow();
  });
  it("protects source intervals and identifies source transforms", () => {
    const r = ready(); expect(stemSourceProblem(r)).toBeUndefined();
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => c.id === "source" ? { ...c, offset: 3 } : c) })) }));
    expect(stemSourceProblem(r)).toMatch(/changed/);
  });
  it.each([{ reversed: true }, { playbackRate: 2 }, { pitchSemitones: 3 }])("requires a rendered source for transformed clips %j", async changes => {
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c, ...changes })) })) }));
    await expect(start()).rejects.toThrow(/Render or glue/); expect(nativeBridge.separateStemsAsync).not.toHaveBeenCalled();
  });
  it("collects source and uninserted results and rebases identities on moved collections", () => {
    const r = record(); const document = state();
    expect(projectMediaInventory(document).map(f => f.path)).toEqual(expect.arrayContaining([source.filePath, ...r.files.map(f => f.filePath)]));
    const mappings = [source.filePath, ...r.files.map(f => f.filePath)].map((originalPath, n) => ({ originalPath, newPath: "D:/Media/" + n + ".wav" }));
    const moved = relinkMediaDocument(document, mappings);
    expect(moved.stemSeparations![0].source.identity).toBe(stemSourceIdentity(moved.tracks[0].clips[0]));
    const collected = restoreCollectedMediaDocument({ ...moved, stemSeparations: [r] }, mappings);
    expect(collected.stemSeparations![0].source.identity).toBe(stemSourceIdentity(collected.tracks[0].clips[0]));
    expect(collected.stemSeparations![0].files[0].filePath).toBe(mappings[1].newPath);
  });
  it("does not repair a stale identity during media relinking", () => {
    const r = record(); r.source.identity = "stale";
    const moved = relinkMediaDocument(state(), [{ originalPath: source.filePath, newPath: "D:/moved.wav" }]);
    expect(moved.stemSeparations![0].source.identity).toBe("stale");
  });
  it("validates all requested outputs and rejects shortened or duplicate files", async () => {
    const r = ready(); await expect(inspectStemFiles(r, r.files.slice(0, 1))).rejects.toThrow();
    await expect(inspectStemFiles(r, [r.files[0], { ...r.files[1], filePath: r.files[0].filePath }])).rejects.toThrow();
    vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({ filePath: "C:/short.wav", duration: 5, sampleRate: 48000 } as any);
    await expect(inspectStemFiles(r, r.files)).rejects.toThrow(/complete source interval/);
  });
});

describe("owned separation jobs and durable recovery", () => {
  it("journals before launch, binds a request identity and retains results without auto-inserting", async () => {
    expect(await start()).toBe(true); expect(nativeBridge.workRecovery).toHaveBeenNthCalledWith(1, "createStem", "", expect.objectContaining({ projectId: "project" }));
    expect(nativeBridge.separateStemsAsync).toHaveBeenCalledWith("source-track", "source", expect.objectContaining({ filePath: source.filePath, recoveryJobId: "session/job-1", requestId: expect.any(String) }));
    await complete(); expect(state().stemSeparations[0]).toMatchObject({ status: "ready", files: ready().files });
    expect(state().tracks).toHaveLength(1); expect(nativeBridge.addTrack).not.toHaveBeenCalled(); expect(commandManager.canUndo()).toBe(false);
  });
  it("does not launch without durable journal acceptance", async () => {
    vi.mocked(nativeBridge.workRecovery).mockResolvedValue(false); expect(await start()).toBe(false);
    expect(nativeBridge.separateStemsAsync).not.toHaveBeenCalled(); expect(useStemJob.getState().error).toMatch(/durable/);
  });
  it("preserves uncertain ownership after a lost start reply", async () => {
    vi.mocked(nativeBridge.separateStemsAsync).mockRejectedValue(new Error("reply lost")); await start();
    expect(useStemJob.getState().phase).toBe("uncertain"); await expect(start()).rejects.toThrow(/waiting for recheck/);
    await cancelStemJob(); expect(nativeBridge.cancelStemSeparation).toHaveBeenCalledWith(state().stemSeparations[0].requestId);
    expect(useStemJob.getState().phase).toBe("idle");
  });
  it("retains ownership after repeated progress failures and can reconnect to the same request", async () => {
    await start(); vi.mocked(nativeBridge.getStemSeparationProgress).mockRejectedValue(new Error("bridge lost"));
    await vi.advanceTimersByTimeAsync(1000); expect(useStemJob.getState().phase).toBe("uncertain");
    vi.mocked(nativeBridge.getStemSeparationProgress).mockImplementation(async () => progress);
    await recheckStemJob(state().stemSeparations[0].id); expect(useStemJob.getState().phase).toBe("running");
  });
  it("never consumes another request's output", async () => {
    await start(); progress = { ...progress, requestId: "other", state: "done", stemFiles: ready().files };
    await vi.advanceTimersByTimeAsync(350); expect(useStemJob.getState().phase).toBe("uncertain");
    expect(state().stemSeparations[0].files).toEqual([]); expect(nativeBridge.importMediaFile).not.toHaveBeenCalled();
  });
  it("waits for confirmed cancellation before releasing ownership", async () => {
    await start(); vi.mocked(nativeBridge.cancelStemSeparation).mockResolvedValue(false); await cancelStemJob();
    expect(useStemJob.getState().phase).toBe("uncertain"); expect(state().stemSeparations[0].status).toBe("uncertain");
    vi.mocked(nativeBridge.cancelStemSeparation).mockResolvedValue(true); await cancelStemJob(); expect(useStemJob.getState().phase).toBe("idle");
  });
  it("waits for a pending start before cancelling its exact accepted request", async () => {
    const pending = deferred<{ started: boolean; requestId?: string }>();
    vi.mocked(nativeBridge.separateStemsAsync).mockImplementationOnce(async () => pending.promise);
    const job = start(); await flush(); const stopping = cancelStemJob(); await flush(); expect(nativeBridge.cancelStemSeparation).not.toHaveBeenCalled();
    const requestId = state().stemSeparations[0].requestId; pending.resolve({ started: true, requestId }); await job; await stopping;
    expect(nativeBridge.cancelStemSeparation).toHaveBeenCalledWith(requestId); expect(state().stemSeparations[0].status).toBe("cancelled");
  });
  it("cancels owned work when the source changes", async () => {
    await start(); useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c, offset: 5 })) })) }));
    await flush(); expect(nativeBridge.cancelStemSeparation).toHaveBeenCalled(); expect(state().stemSeparations[0].status).toBe("cancelled");
  });
  it("does not attach late results to a replacement project", async () => {
    await start(); advanceProjectEpoch(); useDAWStore.setState({ projectPersistentId: "replacement", stemSeparations: [] }); await flush();
    progress = { requestId: progress.requestId, state: "done", progress: 1, stemFiles: ready().files }; await vi.advanceTimersByTimeAsync(500);
    expect(state().stemSeparations).toEqual([]); expect(state().tracks).toHaveLength(1);
  });
  it("keeps a failed output probe retryable through the native terminal result", async () => {
    await start(); vi.mocked(nativeBridge.importMediaFile).mockRejectedValueOnce(new Error("locked file")); await complete();
    expect(state().stemSeparations[0].status).toBe("interrupted");
    await recheckStemJob(state().stemSeparations[0].id); expect(state().stemSeparations[0].status).toBe("ready");
  });
  it("recovers completed multi-file work into history without inserting or restarting it", async () => {
    const r = ready(); const entry = { kind: "stem" as const, id: r.id, projectId: r.projectId, status: "completed", params: { record: { ...r, status: "running", files: [] } }, stemFiles: r.files };
    const normalized = normalizeWorkRecovery([entry]); expect(normalized).toHaveLength(1);
    await recoverStemEntry(normalized[0]); expect(state().stemSeparations[0].status).toBe("ready");
    expect(state().tracks).toHaveLength(1); expect(nativeBridge.separateStemsAsync).not.toHaveBeenCalled();
  });
  it("rejects wrong-project recovery and interrupted epoch changes", async () => {
    const r = ready(); await expect(recoverStemEntry({ kind: "stem", id: r.id, projectId: "other", status: "completed", params: { record: r } })).rejects.toThrow(/original project/);
    const pending = deferred<any>(); vi.mocked(nativeBridge.importMediaFile).mockImplementation(async () => pending.promise);
    const operation = recoverStemEntry({ kind: "stem", id: r.id, projectId: "project", status: "completed", params: { record: r }, stemFiles: r.files });
    advanceProjectEpoch(); pending.resolve({ duration: 10, sampleRate: 48000 }); await expect(operation).rejects.toThrow(/project changed/);
  });
  it("reads scoped native stem history and keeps inserted placement identities", async () => {
    const r = record(); r.placements = [{ name: "Vocals", trackId: "kept", clipId: "kept" }];
    vi.mocked(nativeBridge.workRecovery).mockResolvedValue({ entries: [{ kind: "stem", id: "session/second", projectId: "project", status: "completed", params: { record: ready("session/second") }, stemFiles: ready("session/second").files }] });
    expect(await recoverStemHistory()).toBe(1); expect(state().stemSeparations[0].placements).toEqual(r.placements);
    expect(nativeBridge.workRecovery).toHaveBeenCalledWith("historyStem", "project");
  });
});

describe("atomic aligned stem insertion and replacement", () => {
  it("inserts the complete selected set with original source offset, duration, gain/fades and source-only muting", async () => {
    const r = record(); await insertStemSet(r.id, ["Vocals", "Drums"]);
    expect(state().tracks).toHaveLength(3); expect(state().tracks[0].muted).toBe(false);
    expect(state().tracks[0].clips[0]).toMatchObject({ muted: true, filePath: source.filePath }); expect(state().tracks[0].clips[1].muted).toBeUndefined();
    const stem = state().tracks[1].clips[0]; expect(stem).toMatchObject({ startTime: 6, offset: 2, duration: 3.5, volumeDB: -3, fadeIn: .03, fadeOut: .08, fadeInShape: 1, sampleRate: 48000 });
    expect(stem.groupId).toBe(state().tracks[0].clips[0].groupId); expect(state().trackGroups[0].memberTrackIds).toHaveLength(3);
    expect(nativeTracks.get("source-track")).toEqual(new Set(["unrelated"])); expect(commandManager.getUndoStack()).toHaveLength(1);
    const ids = state().tracks.map(t => t.id); expect(await undo()).toBe(true); expect(state().tracks).toHaveLength(1); expect(state().tracks[0].clips[0]).toEqual(source);
    expect(nativeTracks.get("source-track")).toEqual(new Set(["source", "unrelated"]));
    expect(await redo()).toBe(true); expect(state().tracks.map(t => t.id)).toEqual(ids);
  });
  it("inserts a selected subset and preserves an already-muted source", async () => {
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, clips: t.clips.map(c => c.id === source.id ? { ...c, muted: true } : c) })) }));
    nativeTracks.get("source-track")!.delete(source.id);
    const r = record(); await insertStemSet(r.id, ["Vocals"]); expect(state().tracks).toHaveLength(2);
    await undo(); expect(state().tracks[0].clips[0].muted).toBe(true);
  });
  it("adds remaining stems later while extending and undoing the same source/stem group", async () => {
    const r = record(); await insertStemSet(r.id, ["Vocals"]); const group = structuredClone(state().trackGroups[0]);
    await insertStemSet(r.id, ["Drums"]); expect(state().tracks).toHaveLength(3);
    expect(state().trackGroups).toHaveLength(1); expect(state().trackGroups[0].id).toBe(group.id); expect(state().trackGroups[0].memberTrackIds).toHaveLength(3);
    expect(state().stemSeparations[0].placements).toHaveLength(2); await undo();
    expect(state().trackGroups[0]).toEqual(group); expect(state().stemSeparations[0].placements).toHaveLength(1);
  });
  it("refuses duplicate insertion of the same result", async () => {
    const r = record(); await insertStemSet(r.id, ["Vocals"]); await expect(insertStemSet(r.id, ["Vocals"])).rejects.toThrow(/already has an insertion/);
  });
  it("rolls back earlier native tracks/clips when a later stem is rejected", async () => {
    const r = record(), baseline = JSON.stringify(state().tracks); const real = vi.mocked(nativeBridge.addPlaybackClip).getMockImplementation()!;
    vi.mocked(nativeBridge.addPlaybackClip).mockImplementationOnce((...args) => real(...args)).mockResolvedValueOnce(false);
    await expect(insertStemSet(r.id, ["Vocals", "Drums"])).rejects.toThrow();
    expect(JSON.stringify(state().tracks)).toBe(baseline); expect([...nativeTracks.keys()]).toEqual(["source-track"]);
    expect(nativeTracks.get("source-track")).toEqual(new Set(["source", "unrelated"])); expect(commandManager.canUndo()).toBe(false);
  });
  it("blocks publication when the source is locked", async () => {
    const r = record(); useDAWStore.setState({ globalLocked: true }); await expect(insertStemSet(r.id, ["Vocals"])).rejects.toThrow(/unlock/);
    expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });
  it("restores previous clips if a replacement fails and preserves the existing engine track", async () => {
    const prior = record(); await insertStemSet(prior.id, ["Vocals", "Drums"]); const next = record("session/second");
    const baseline = JSON.stringify(state().tracks), calls = vi.mocked(nativeBridge.addTrack).mock.calls.length;
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false);
    await expect(insertStemSet(next.id, ["Vocals"], prior.id)).rejects.toThrow();
    expect(JSON.stringify(state().tracks)).toBe(baseline); expect(nativeBridge.addTrack).toHaveBeenCalledTimes(calls);
  });
  it("replaces selected stems with stable mixer/FX/clip identities and undoable old media", async () => {
    const prior = record(); await insertStemSet(prior.id, ["Vocals", "Drums"]); const next = record("session/second");
    const before = state().tracks, vocal = before[1], oldClip = vocal.clips[0], drums = before[2];
    useDAWStore.setState(s => ({ tracks: s.tracks.map(t => t.id === vocal.id ? { ...t, volume: .7, pan: -.2, notes: "Retain mixer and FX" } : t) }));
    await insertStemSet(next.id, ["Vocals"], prior.id);
    expect(state().tracks[1]).toMatchObject({ id: vocal.id, volume: .7, pan: -.2, notes: "Retain mixer and FX" });
    expect(state().tracks[1].clips[0]).toMatchObject({ id: oldClip.id, filePath: next.files[0].filePath, startTime: oldClip.startTime, offset: oldClip.offset });
    expect(state().tracks[2]).toEqual(drums); await undo(); expect(state().tracks[1].clips[0]).toEqual(oldClip);
    await redo(); expect(state().tracks[1].clips[0].filePath).toBe(next.files[0].filePath);
  });
  it("rejects edited destination stem geometry and self-replacement", async () => {
    const prior = record(); await insertStemSet(prior.id, ["Vocals"]); const next = record("session/second");
    useDAWStore.setState(s => ({ tracks: s.tracks.map((t, n) => n === 1 ? { ...t, clips: t.clips.map(c => ({ ...c, offset: 1 })) } : t) }));
    await expect(insertStemSet(next.id, ["Vocals"], prior.id)).rejects.toThrow(/edited/);
    await expect(insertStemSet(next.id, ["Vocals"], next.id)).rejects.toThrow(/different/);
  });
  it("does not advance Undo after native resource removal is rejected", async () => {
    const r = record(); await insertStemSet(r.id, ["Vocals"]); const baseline = JSON.stringify(state().tracks);
    vi.mocked(nativeBridge.removeTrack).mockResolvedValueOnce(false); expect(await undo()).toBe(false);
    expect(JSON.stringify(state().tracks)).toBe(baseline); expect(commandManager.canUndo()).toBe(true);
  });
  it("removes request metadata without deleting tracks/files and restores it through Undo", async () => {
    const r = record(); await insertStemSet(r.id, ["Vocals"]); const before = state().tracks;
    removeStemRecord(r.id); expect(state().stemSeparations).toEqual([]); expect(state().tracks).toBe(before);
    await undo(); expect(state().stemSeparations[0].placements).toHaveLength(1);
  });
});

describe("stem project persistence", () => {
  it("saves ready results and restores pending requests as interrupted, with old-project defaults", async () => {
    vi.useRealTimers();
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(nativeBridge))) {
      if (/^(set|add|remove|bypass|restore|reset|close|stop|panic)/.test(key) && typeof (nativeBridge as any)[key] === "function") {
        const mock = vi.isMockFunction((nativeBridge as any)[key]) ? (nativeBridge as any)[key] : vi.spyOn(nativeBridge as any, key);
        mock.mockImplementation(async (...args: unknown[]) => key === "addTrack" ? args[0] : true);
      }
    }
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]); vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
    const records = [ready(), { ...ready("session/pending"), status: "running" as const, files: [] }];
    const projectId = "11111111-1111-4111-8111-111111111111";
    records.forEach(r => { r.projectId = projectId; });
    useDAWStore.setState({ stemSeparations: records, projectPersistentId: projectId });
    expect(await state().saveProject(false, true)).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]; expect(JSON.parse(json).stemSeparations).toEqual(records);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    const loaded = await state().loadProject("C:/restored.osproj");
    expect(loaded, JSON.stringify({ error: state().projectRestoreError, notices: vi.mocked(state().showToast).mock.calls })).toBe(true);
    expect(state().stemSeparations).toEqual([records[0], { ...records[1], status: "interrupted" }]);
    const old = JSON.parse(json); delete old.stemSeparations;
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify(old));
    expect(await state().loadProject("C:/old.osproj")).toBe(true); expect(state().stemSeparations).toEqual([]);
  });
});

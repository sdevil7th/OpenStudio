import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { aiHistoryMatches, historyFromJournal, parseAIHistory, recordedAISeed, restoreAIHistory, type AIHistoryRecord } from "../utils/aiHistory";
import { historyRecoveryEntry, insertAIHistory, regenerateAIHistory } from "../services/aiHistory";
import { startAITrackJob, cancelAITrackJob } from "../services/aiTrackJobs";
import { commandManager } from "../store/commands";
import { sourceClipIdentity } from "../utils/sourceClipIdentity";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { projectMediaInventory, relinkMediaDocument, restoreCollectedMediaDocument } from "../utils/projectMedia";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const candidate = (changes: Partial<AIHistoryRecord> = {}): AIHistoryRecord => ({
  id: "session/job", projectId: "project", trackId: "ai", startTime: 2, createdAt: 10, updatedAt: 20,
  label: "First idea", notes: "A restrained arrangement", favorite: false, status: "completed",
  modelId: "ace-step-v15-xl-turbo", workflowId: "text-to-music", params: { prompt: "Guitar and drums", seed: 42 },
  artifact: { filePath: "C:/generated.wav", originalPath: "C:/generated.wav" }, ...changes,
});
const sourceClip = (): AudioClip => ({ id: "source", filePath: "C:/source.wav", name: "Source", startTime: 5,
  duration: 4, offset: 1, sampleRate: 48000, color: "#fff", volumeDB: 0, fadeIn: 0, fadeOut: 0 });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 35; i++) await Promise.resolve(); };
const undo = async () => { commandManager.undo(); return commandManager.whenIdle(); };
const redo = async () => { commandManager.redo(); return commandManager.whenIdle(); };

beforeEach(() => {
  commandManager.clear();
  const track = createDefaultTrack("ai", "AI", "#fff", "ai"); track.clips = [sourceClip()];
  useDAWStore.setState({ ...initial, tracks: [track], aiGenerationHistory: [candidate()], projectPersistentId: "project",
    projectPath: "C:/session.osproj", projectRestoreError: "", isProjectLoading: false, isModified: false, globalLocked: false,
    transport: { ...initial.transport, currentTime: 12, isPlaying: false, isRecording: false }, showToast: vi.fn() });
  vi.spyOn(nativeBridge, "importMediaFile").mockResolvedValue({ filePath: "C:/prepared.wav", duration: 3, sampleRate: 44100, numChannels: 2, format: "wav" });
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id || "fixture");
  vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "workRecovery").mockImplementation(async action => action === "createAI" ? `session/${crypto.randomUUID()}` : action === "historyAI" ? { entries: [], truncated: false } : true);
});
afterEach(async () => {
  await cancelAITrackJob("ai"); await commandManager.whenIdle(); vi.useRealTimers(); vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial);
});

describe("AI history storage and provenance", () => {
  it("loads old projects without history and marks pending saved requests interrupted", () => {
    expect(restoreAIHistory(undefined)).toEqual([]);
    const pending = candidate({ status: "running", artifact: undefined });
    expect(restoreAIHistory([pending])[0]).toEqual({ ...pending, status: "interrupted" });
    expect(pending.status).toBe("running");
    expect(parseValidatedProject(JSON.stringify({ version: "1.2.0", tracks: [], aiGenerationHistory: [candidate()] })).aiGenerationHistory).toEqual([candidate()]);
  });
  it("retains unknown model requests for audition while rejecting duplicate or malformed state", () => {
    for (const value of [null, false, true, "", " ", undefined, [], {}, Infinity, -1]) expect(recordedAISeed(value)).toBeUndefined();
    expect(recordedAISeed("42")).toBe(42); expect(recordedAISeed(0)).toBe(0);
    expect(parseAIHistory([candidate({ modelId: "future-model" })])[0].modelId).toBe("future-model");
    expect(() => parseAIHistory([candidate(), candidate()])).toThrow();
    expect(() => parseAIHistory([candidate({ artifact: { filePath: "", originalPath: "" } })])).toThrow();
    expect(() => parseAIHistory([candidate({ params: { prompt: "x".repeat(256 * 1024) } })])).toThrow();
    const unsafe = JSON.parse(JSON.stringify(candidate())); unsafe.params = JSON.parse('{"__proto__":{"polluted":true}}');
    expect(() => parseAIHistory([unsafe])).toThrow(/Unsafe/);
    expect(() => parseAIHistory([candidate({ updatedAt: Infinity })])).toThrow();
  });
  it("converts durable journals without inventing output, seed or runtime evidence", () => {
    const record = candidate(), journal = historyRecoveryEntry(record);
    const restored = historyFromJournal({ ...journal, createdAt: 10, provenance: { scriptVersion: "v1", backend: "cuda" } });
    expect(restored).toMatchObject({ id: record.id, params: record.params, provenance: { scriptVersion: "v1" }, artifact: record.artifact });
    expect(historyFromJournal({ ...journal, outputFile: undefined, status: "queued" })?.status).toBe("interrupted");
    expect(historyFromJournal({ ...journal, params: undefined })).toBeNull();
    expect(aiHistoryMatches(record, "guitar 42")).toBe(true); expect(aiHistoryMatches(record, "orchestral")).toBe(false);
  });
  it("undoes candidate metadata without overwriting a later job completion", async () => {
    state().editAIHistory("session/job", { favorite: true, label: "Preferred" });
    state().updateAIHistory("session/job", { provenance: { backend: "cpu" }, error: "Import deferred" });
    await undo();
    expect(state().aiGenerationHistory[0]).toMatchObject({ label: "First idea", favorite: false, provenance: { backend: "cpu" }, error: "Import deferred" });
    await redo(); expect(state().aiGenerationHistory[0].label).toBe("Preferred");
  });
  it("removes and restores history without removing audio or active jobs", async () => {
    expect(state().removeAIHistory("session/job")).toBe(true); expect(state().aiGenerationHistory).toEqual([]);
    await undo(); expect(state().aiGenerationHistory).toEqual([candidate()]); expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    state().updateAIHistory("session/job", { status: "running" }); expect(state().removeAIHistory("session/job")).toBe(false);
  });
  it("recovers missing journal records while retaining names, favorites and relocated artifacts", async () => {
    state().editAIHistory("session/job", { label: "Keep my label", favorite: true });
    vi.mocked(nativeBridge.workRecovery).mockResolvedValue({ entries: [historyRecoveryEntry(candidate({ label: "Native label" })), historyRecoveryEntry(candidate({ id: "session/second" })), { id: "bad", kind: "ai" }], truncated: false });
    expect(await state().recoverAIHistory()).toBe(1);
    expect(state().aiGenerationHistory).toHaveLength(2); expect(state().aiGenerationHistory[0]).toMatchObject({ label: "Keep my label", favorite: true });
    expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("unsupported"), "info");
  });
  it("rejects journal replies arriving in another document", async () => {
    const pending = deferred<unknown>(); vi.mocked(nativeBridge.workRecovery).mockReturnValue(pending.promise);
    const recovering = state().recoverAIHistory(); advanceProjectEpoch(); pending.resolve({ entries: [], truncated: false });
    await expect(recovering).rejects.toThrow(/project changed/); expect(state().aiGenerationHistory).toEqual([candidate()]);
  });
});

describe("reusable audio candidates and takes", () => {
  it("awaits native acceptance and reuses the same clip/track IDs through Undo/Redo", async () => {
    const pending = deferred<boolean>(); vi.mocked(nativeBridge.addPlaybackClip).mockReturnValueOnce(pending.promise);
    const inserting = insertAIHistory("session/job"); await flush();
    expect(state().tracks).toHaveLength(1); expect(commandManager.isBusy()).toBe(true);
    pending.resolve(true); await inserting;
    expect(state().tracks).toHaveLength(2); const added = state().tracks[1], clip = added.clips[0];
    expect(clip).toMatchObject({ recoveryJobId: "session/job", startTime: 12, duration: 3, filePath: "C:/prepared.wav" });
    state().selectTrack(added.id); useDAWStore.setState({ selectedClipId: clip.id, selectedClipIds: [clip.id] });
    await undo(); expect(state().tracks).toHaveLength(1); expect(state().aiGenerationHistory).toHaveLength(1);
    expect(state().selectedTrackId).not.toBe(added.id); expect(state().selectedClipId).toBeNull();
    await redo(); expect(state().tracks[1].id).toBe(added.id); expect(state().tracks[1].clips[0].id).toBe(clip.id);
  });
  it("rolls back rejected native clips without publishing a phantom track", async () => {
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false);
    await expect(insertAIHistory("session/job")).rejects.toThrow(/rejected/);
    expect(state().tracks).toHaveLength(1); expect(commandManager.canUndo()).toBe(false);
    expect(nativeBridge.removeTrack).toHaveBeenCalled(); expect(state().aiGenerationHistory[0].artifact).toBeDefined();
  });
  it("keeps an Undo entry and visible clip when the native removal fails", async () => {
    await insertAIHistory("session/job", { trackId: "ai" }); vi.mocked(nativeBridge.removePlaybackClipById).mockResolvedValue(false);
    expect(await undo()).toBe(false); expect(state().tracks[0].clips).toHaveLength(2); expect(commandManager.canUndo()).toBe(true);
  });
  it("reports a rollback fault rather than claiming a clean project", async () => {
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false); vi.mocked(nativeBridge.removeTrack).mockResolvedValue(false);
    await expect(insertAIHistory("session/job")).rejects.toThrow(); expect(state().projectRestoreError).toContain("roll back");
  });
  it("retains candidate metadata if the file is missing", async () => {
    vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({ filePath: "", duration: 0, sampleRate: 48000, numChannels: 2, format: "wav" });
    await expect(insertAIHistory("session/job")).rejects.toThrow(/missing or unreadable/);
    expect(state().aiGenerationHistory).toEqual([candidate()]); expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });
  it("rejects stale preparation or newly locked targets", async () => {
    const pending = deferred<Awaited<ReturnType<typeof nativeBridge.importMediaFile>>>(); vi.mocked(nativeBridge.importMediaFile).mockReturnValue(pending.promise);
    const insertion = insertAIHistory("session/job", { trackId: "ai" }); useDAWStore.setState({ globalLocked: true });
    pending.resolve({ filePath: "prepared.wav", duration: 2, sampleRate: 48000, numChannels: 2, format: "wav" });
    await expect(insertion).rejects.toThrow(/changed/); expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
  });
  it("attaches a bounded alternate take and keeps original audio and its native route", async () => {
    const original = state().tracks[0].clips[0];
    await insertAIHistory("session/job", { takeClipId: original.id });
    expect(state().tracks[0].clips[0]).toMatchObject({ filePath: original.filePath, duration: 4, takes: [{ duration: 3, offset: 0, startTime: 5, recoveryJobId: "session/job" }] });
    expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
    await undo(); expect(state().tracks[0].clips[0]).toEqual(original);
    await redo(); expect(state().tracks[0].clips[0].takes).toHaveLength(1);
  });
  it("rejects locked, frozen or active-comp take destinations", async () => {
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [{ ...sourceClip(), locked: true }] }] });
    await expect(insertAIHistory("session/job", { takeClipId: "source" })).rejects.toThrow(/Choose/);
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [{ ...sourceClip(), compSessionId: "active-comp" }] }] });
    await expect(insertAIHistory("session/job", { takeClipId: "source" })).rejects.toThrow(/Choose/);
  });
});

describe("generation lifecycle and reusable requests", () => {
  beforeEach(() => {
    vi.useFakeTimers(); useDAWStore.setState({ aiGenerationHistory: [] });
    vi.spyOn(nativeBridge, "startAIGeneration").mockResolvedValue({ started: true, requestId: "request" });
    vi.spyOn(nativeBridge, "getAIGenerationProgress").mockResolvedValue({ state: "generating", progress: .2, requestId: "request" });
    vi.spyOn(nativeBridge, "cancelAIGeneration").mockResolvedValue(undefined);
  });
  it("captures resolved seeds before generation and records complete runtime provenance", async () => {
    const params = { prompt: "Original", seed: -1 }; useDAWStore.setState({ tracks: [{ ...state().tracks[0], aiWorkflowParams: params }] });
    await startAITrackJob("ai"); params.prompt = "Changed later";
    const entry = state().aiGenerationHistory[0];
    expect(entry.params.prompt).toBe("Original"); expect(Number.isSafeInteger(entry.params.seed)).toBe(true); expect(entry.status).toBe("running");
    vi.mocked(nativeBridge.getAIGenerationProgress).mockResolvedValue({ state: "done", progress: 1, requestId: "request", outputFile: "C:/done.wav", backend: "cuda", scriptVersion: "fixture-v1", generationDetails: { steps: 8 } });
    await vi.advanceTimersByTimeAsync(250);
    expect(state().aiGenerationHistory[0]).toMatchObject({ status: "completed", artifact: { filePath: "C:/done.wav" }, provenance: { backend: "cuda", scriptVersion: "fixture-v1", generationDetails: { steps: 8 } } });
    await undo(); expect(state().aiGenerationHistory[0].artifact).toBeDefined();
  });
  it("retains completed output when automatic import fails", async () => {
    vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({ filePath: "", duration: 0, sampleRate: 48000, numChannels: 2, format: "wav" });
    await startAITrackJob("ai"); vi.mocked(nativeBridge.getAIGenerationProgress).mockResolvedValue({ state: "done", progress: 1, requestId: "request", outputFile: "C:/done.wav" });
    await vi.advanceTimersByTimeAsync(250);
    expect(state().aiGenerationHistory[0]).toMatchObject({ status: "completed", artifact: { filePath: "C:/done.wav" }, error: expect.stringContaining("prepare") });
    expect(commandManager.canUndo()).toBe(false);
  });
  it("retains cancelled attempts with their saved request", async () => {
    await startAITrackJob("ai"); await cancelAITrackJob("ai");
    expect(state().aiGenerationHistory[0]).toMatchObject({ status: "cancelled", params: expect.objectContaining({ seed: expect.any(Number) }) });
  });
  it("creates a separate same-seed attempt without mutating its parent candidate", async () => {
    useDAWStore.setState({ aiGenerationHistory: [candidate()] });
    expect(await regenerateAIHistory(candidate(), false)).toBe(true);
    expect(state().aiGenerationHistory).toHaveLength(2); expect(state().aiGenerationHistory[1].params.seed).toBe(42);
    expect(state().aiGenerationHistory[0]).toEqual(candidate());
  });
  it("uses a different seed for a new alternative and rejects unknown same-seed replay", async () => {
    useDAWStore.setState({ aiGenerationHistory: [candidate()] });
    expect(await regenerateAIHistory(candidate(), true)).toBe(true);
    expect(state().aiGenerationHistory[1].params.seed).not.toBe(42);
    await cancelAITrackJob("ai"); expect(() => regenerateAIHistory(candidate({ params: {} }), false)).toThrow(/no recorded seed/);
  });
  it("refuses rerunning a stale source before launching any worker", async () => {
    const record = candidate({ sourceClipId: "source", sourceIdentity: "stale" });
    await expect(regenerateAIHistory(record, true)).rejects.toThrow(/source clip changed/i); expect(nativeBridge.startAIGeneration).not.toHaveBeenCalled();
  });
});

describe("candidate media retention and relocation", () => {
  it("indexes candidate-only files and request sources while excluding unrelated parameter strings", () => {
    const record = candidate({ params: { source: { filePath: "C:/request.wav" }, other: { filePath: "opaque" } } });
    const inventory = projectMediaInventory({ ...state(), aiGenerationHistory: [record] });
    expect(inventory.map(item => item.path).sort()).toEqual(["C:/generated.wav", "C:/request.wav", "C:/source.wav"]);
  });
  it("rebases valid source identities and paths for collection while preserving original output provenance", () => {
    const source = state().tracks[0].clips[0], record = candidate({ sourceClipId: source.id, sourceIdentity: sourceClipIdentity(source), params: { seed: 42, source: { filePath: source.filePath } } });
    const document = { ...state(), aiGenerationHistory: [record] };
    const mappings = [{ originalPath: "C:/source.wav", newPath: "D:/collected/source.wav", sampleRate: 44100 }, { originalPath: "C:/generated.wav", newPath: "D:/collected/candidate.wav" }];
    const changed = relinkMediaDocument(document, mappings);
    expect(changed.aiGenerationHistory?.[0].sourceIdentity).toBe(sourceClipIdentity(changed.tracks[0].clips[0]));
    expect(changed.aiGenerationHistory?.[0].artifact).toMatchObject({ filePath: "D:/collected/candidate.wav", originalPath: "C:/generated.wav" });
    expect(changed.aiGenerationHistory?.[0].params.source).toEqual({ filePath: "D:/collected/source.wav" });
    const pathsOnly = mappings.map(({ originalPath, newPath }) => ({ originalPath, newPath }));
    const mapped = relinkMediaDocument(document, pathsOnly);
    expect(restoreCollectedMediaDocument({ ...mapped, aiGenerationHistory: [{ ...mapped.aiGenerationHistory![0], sourceIdentity: record.sourceIdentity }] }, pathsOnly).aiGenerationHistory?.[0].sourceIdentity).toBe(sourceClipIdentity(mapped.tracks[0].clips[0]));
  });
  it("does not turn a stale generation source into a valid one merely by relinking", () => {
    const record = candidate({ sourceClipId: "source", sourceIdentity: "stale" });
    const updated = relinkMediaDocument({ ...state(), aiGenerationHistory: [record] }, [{ originalPath: "C:/source.wav", newPath: "D:/new.wav" }]);
    expect(updated.aiGenerationHistory?.[0].sourceIdentity).toBe("stale");
  });
});

describe("project history round trips", () => {
  beforeEach(() => {
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(nativeBridge))) {
      if (/^(set|add|remove|bypass|restore|reset|close|stop|panic)/.test(key) && typeof (nativeBridge as any)[key] === "function") {
        const mocked = vi.isMockFunction((nativeBridge as any)[key]) ? (nativeBridge as any)[key] : vi.spyOn(nativeBridge as any, key);
        mocked.mockImplementation(async (...args: unknown[]) => key === "addTrack" ? args[0] : true);
      }
    }
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]); vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]); vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
  });
  it("saves artifacts, edited details, requests and reported provenance and restores pending jobs as interrupted", async () => {
    const records = [candidate({ favorite: true, notes: "Keep this", provenance: { backend: "cuda", scriptVersion: "v1" } }), candidate({ id: "session/pending", status: "running", artifact: undefined })];
    useDAWStore.setState({ aiGenerationHistory: records });
    expect(await state().saveProject(false, true)).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).aiGenerationHistory).toEqual(records);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await state().loadProject("C:/restored.osproj")).toBe(true);
    expect(state().aiGenerationHistory).toEqual([records[0], { ...records[1], status: "interrupted" }]);
  });
  it("clears old history when opening a legacy project without the optional field", async () => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ version: "1.2.0", tracks: [], projectName: "Legacy" }));
    expect(await state().loadProject("C:/legacy.osproj")).toBe(true); expect(state().aiGenerationHistory).toEqual([]);
  });
});

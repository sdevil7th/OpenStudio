import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { assistantSnapshotProblem, captureAssistantContext, parseAssistantPlan } from "../utils/localAssistant";
import { applyAssistantPlan, cancelAssistant, parseAssistantReceipts, recheckAssistant, requestAssistant, restoreAssistantReceipt, setAssistantEnabled, useLocalAssistant } from "../services/localAssistant";
const initial = useDAWStore.getState(), assistantInitial = useLocalAssistant.getState(), state = useDAWStore.getState;
const plan = { summary: "Organize", actions: [{ kind: "rename_track", target: "T1", name: "Lead vocal" }, { kind: "rename_clip", target: "C1", name: "Verse take" }, { kind: "color_track", target: "T1", color: "#4488aa" }, { kind: "add_marker", time: 4, name: "Start" }, { kind: "add_region", start: 4, end: 8, name: "Verse" }] };
const flush = async () => { for (let i = 0; i < 20; ++i) await Promise.resolve(); };
beforeEach(() => {
  commandManager.clear();
  const track = createDefaultTrack("track", "Audio", "#123456", "audio");
  track.clips = [{ id: "clip", filePath: "C:/private/voice.wav", name: "Take", startTime: 4, duration: 8, offset: 0, color: track.color, volumeDB: 0, fadeIn: 0, fadeOut: 0 }];
  useDAWStore.setState({ ...initial, tracks: [track], selectedTrackId: "track", selectedTrackIds: ["track"], projectPersistentId: "assistant-project", projectName: "Private project", transport: { ...initial.transport, currentTime: 0 }, markers: [], regions: [] });
  useLocalAssistant.setState({ ...assistantInitial, enabled: true, model: "fixture:latest", receipts: [], phase: "idle", plan: undefined, snapshot: undefined });
});
afterEach(async () => { await cancelAssistant(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); commandManager.clear(); useDAWStore.setState(initial); useLocalAssistant.setState(assistantInitial); });

describe("bounded context and executable contract", () => {
  it("contains aliases and metadata without media paths, notes or project names", () => {
    const snapshot = captureAssistantContext(state()), text = JSON.stringify(snapshot.context);
    expect(text).toContain('"ref":"T1"'); expect(text).toContain('"ref":"C1"');
    for (const secret of ["private", "filePath", "voice.wav", "Private project", "pluginState"]) expect(text).not.toContain(secret);
    expect(snapshot.targets.C1.id).toBe("clip");
  });
  it("rejects empty scope, oversized scope and too many clips", () => {
    useDAWStore.setState({ selectedTrackId: null, selectedTrackIds: [] }); expect(() => captureAssistantContext(state())).toThrow(/Select/);
    expect(() => captureAssistantContext(state(), Array.from({ length: 9 }, (_, i) => String(i)))).toThrow(/eight/);
    useDAWStore.setState(s => ({ tracks: [{ ...s.tracks[0], clips: Array.from({ length: 17 }, (_, i) => ({ ...s.tracks[0].clips[0], id: String(i) })) }] }));
    expect(() => captureAssistantContext(state(), ["track"])).toThrow(/16 clips/);
  });
  it.each([
    { kind: "shell", command: "anything" }, { kind: "rename_track", target: "missing", name: "X" },
    { kind: "rename_clip", target: "T1", name: "X" }, { kind: "add_marker", time: -1, name: "X" },
    { kind: "add_region", start: 8, end: 4, name: "X" }, { kind: "add_marker", time: 1e9, name: "X" },
    { kind: "rename_track", target: "__proto__", name: "X" }, { kind: "rename_track", target: "T1", name: "X", code: "run" },
    { kind: "rename_track", target: "T1", name: "Audio" }, { kind: "color_track", target: "T1", color: "url(test)" },
    { kind: "rename_clip", target: "C1", name: "\u0000bad" },
  ])("rejects unsupported, invalid or out-of-scope action %j", action => {
    expect(() => parseAssistantPlan({ summary: "Untrusted", actions: [action] }, captureAssistantContext(state()))).toThrow();
  });
  it("rejects excessive or conflicting actions and unknown envelope fields", () => {
    const snapshot = captureAssistantContext(state());
    expect(() => parseAssistantPlan({ summary: "", actions: Array(9).fill(plan.actions[0]) }, snapshot)).toThrow();
    expect(() => parseAssistantPlan({ summary: "", actions: [plan.actions[0], plan.actions[0]] }, snapshot)).toThrow();
    expect(() => parseAssistantPlan(String.fromCharCode(96).repeat(3) + "json\n{}\n", snapshot)).toThrow();
    expect(() => parseAssistantPlan({ ...plan, execute: true }, snapshot)).toThrow();
  });
  it("keeps captured targets after selection changes and rejects changed metadata or project", () => {
    const snapshot = captureAssistantContext(state());
    useDAWStore.setState({ selectedTrackIds: [], selectedTrackId: null, meterLevels: {} });
    expect(assistantSnapshotProblem(state(), snapshot)).toBeNull();
    state().renameTracks(["track"], "Changed"); expect(assistantSnapshotProblem(state(), snapshot)).toMatch(/changed/);
    useDAWStore.setState({ projectPersistentId: "other" }); expect(assistantSnapshotProblem(state(), snapshot)).toMatch(/original project/);
  });
  it("allows a no-action answer for unsupported tasks", () => {
    expect(parseAssistantPlan({ summary: "Unsupported mixing request", actions: [] }, captureAssistantContext(state())).actions).toEqual([]);
  });
  it("retains its fingerprint after JSON parsing changes object field order", () => {
    useDAWStore.setState({ markers: [{ id: "m", time: 1, name: "Start", color: "#123456" }] });
    const snapshot = captureAssistantContext(state());
    useDAWStore.setState({ markers: [{ color: "#123456", name: "Start", time: 1, id: "m" }] });
    expect(assistantSnapshotProblem(state(), snapshot)).toBeNull();
  });
});
describe("ordinary undo-aware reviewed edits", () => {
  it("makes one undo command and preserves IDs on redo", async () => {
    const snapshot = captureAssistantContext(state()), proposal = parseAssistantPlan(plan, snapshot);
    expect(state().tracks[0].name).toBe("Audio"); await applyAssistantPlan(snapshot, proposal);
    expect(state().tracks[0]).toMatchObject({ name: "Lead vocal", color: "#4488aa" }); expect(state().tracks[0].clips[0].name).toBe("Verse take");
    const markerId = state().markers[0].id; expect(commandManager.serialize().undoStack).toHaveLength(1);
    commandManager.undo(); await commandManager.whenIdle(); expect(state().tracks[0].name).toBe("Audio"); expect(state().markers).toHaveLength(0); expect(state().regions).toHaveLength(0);
    commandManager.redo(); await commandManager.whenIdle(); expect(state().markers[0].id).toBe(markerId);
  });
  it.each(["global", "clips", "markers", "frozen", "stale", "recording", "playing"])("rejects %s before any mutation", async reason => {
    const snapshot = captureAssistantContext(state()), proposal = parseAssistantPlan(plan, snapshot);
    if (reason === "global") useDAWStore.setState({ globalLocked: true });
    if (reason === "clips") useDAWStore.setState({ lockSettings: { ...state().lockSettings, items: true } });
    if (reason === "markers") useDAWStore.setState({ lockSettings: { ...state().lockSettings, markers: true } });
    if (reason === "frozen") useDAWStore.setState(s => ({ tracks: [{ ...s.tracks[0], frozen: true }] }));
    if (reason === "stale") useDAWStore.setState({ markers: [{ id: "m", time: 1, name: "Changed", color: "#ffffff" }] });
    if (reason === "recording" || reason === "playing") useDAWStore.setState({ transport: { ...state().transport, isRecording: reason === "recording", isPlaying: reason === "playing" } });
    await expect(applyAssistantPlan(snapshot, proposal)).rejects.toThrow(); expect(state().tracks[0].name).toBe("Audio"); expect(commandManager.canUndo()).toBe(false);
  });
  it("rolls back completed commands if a later step fails", async () => {
    const snapshot = captureAssistantContext(state()); vi.spyOn(state(), "addMarker").mockImplementation(() => { throw new Error("Fixture failure"); });
    await expect(applyAssistantPlan(snapshot, parseAssistantPlan(plan, snapshot))).rejects.toThrow(/Fixture/);
    expect(state().tracks[0].name).toBe("Audio"); expect(state().tracks[0].clips[0].name).toBe("Take"); expect(commandManager.canUndo()).toBe(false);
  });
  it("revalidates receipts against the current project instead of trusting saved targets", () => {
    const snapshot = captureAssistantContext(state()), record = { id: "id", projectId: "other", trackIds: ["track"], fingerprint: snapshot.fingerprint, plan: parseAssistantPlan(plan, snapshot), status: "preview" as const, prompt: "Test", model: "fixture", createdAt: 1 };
    expect(() => restoreAssistantReceipt(record)).toThrow(); restoreAssistantReceipt({ ...record, projectId: snapshot.projectId });
    expect(useLocalAssistant.getState().plan?.actions).toHaveLength(5);
  });
  it("loads bounded interrupted receipts without executing", () => {
    const snapshot = captureAssistantContext(state());
    const records = parseAssistantReceipts([{ id: "old", projectId: snapshot.projectId, trackIds: ["track"], fingerprint: snapshot.fingerprint, prompt: "Test", model: "fixture", createdAt: 1, status: "planning" }]);
    expect(records[0].status).toBe("interrupted"); expect(parseAssistantReceipts({})).toEqual([]); expect(state().tracks[0].name).toBe("Audio");
  });
  it("limits receipt count and rejects malformed, duplicate or cloud records", () => {
    const snapshot = captureAssistantContext(state()), record = { id: "old", projectId: snapshot.projectId, trackIds: ["track"], fingerprint: snapshot.fingerprint, prompt: "Test", model: "fixture", createdAt: 1, status: "preview" };
    expect(parseAssistantReceipts(Array.from({ length: 12 }, (_, i) => ({ ...record, id: String(i) })))).toHaveLength(10);
    expect(parseAssistantReceipts([record, record])).toHaveLength(1);
    expect(parseAssistantReceipts([{ ...record, model: "remote-cloud" }, { ...record, trackIds: [false] }])).toEqual([]);
  });
});
describe("application-owned local planning", () => {
  let requestId = "";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(nativeBridge, "localAssistant").mockImplementation(async (action, payload) => {
      if (action === "start") { requestId = JSON.parse(payload!).requestId; return { started: true }; }
      if (action === "cancel") return true;
      return { requestId, state: "planning", running: true };
    });
  });
  afterEach(() => { vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "cancelled", running: false }); });
  it("retains a validated preview without applying model output", async () => {
    await requestAssistant("Organize", captureAssistantContext(state()));
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "done", content: JSON.stringify(plan), running: false });
    await vi.advanceTimersByTimeAsync(500); expect(useLocalAssistant.getState().plan?.actions).toHaveLength(5); expect(state().tracks[0].name).toBe("Audio");
    expect(useLocalAssistant.getState().receipts[0].status).toBe("preview");
  });
  it("retains a proposal and visible recovery warning when local storage is unavailable", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Disk unavailable"); } });
    await requestAssistant("Organize", captureAssistantContext(state()));
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "done", content: JSON.stringify(plan), running: false });
    await vi.advanceTimersByTimeAsync(500);
    expect(useLocalAssistant.getState().plan?.actions).toHaveLength(5);
    expect(useLocalAssistant.getState().recoveryWarning).toMatch(/could not be saved/);
  });
  it("rejects executable model output and retains failure", async () => {
    await requestAssistant("Run", captureAssistantContext(state()));
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "done", content: '{"summary":"run","actions":[{"kind":"shell","command":"bad"}]}' });
    await vi.advanceTimersByTimeAsync(500); expect(useLocalAssistant.getState().phase).toBe("idle"); expect(useLocalAssistant.getState().receipts[0].status).toBe("error");
  });
  it("cancels by owned ID on project replacement and rejects a late proposal", async () => {
    await requestAssistant("Organize", captureAssistantContext(state()));
    advanceProjectEpoch(); useDAWStore.setState({ projectPersistentId: "replacement" }); await flush();
    expect(nativeBridge.localAssistant).toHaveBeenCalledWith("cancel", requestId);
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "done", content: JSON.stringify(plan) });
    await vi.advanceTimersByTimeAsync(500); expect(useLocalAssistant.getState().plan).toBeUndefined(); expect(state().tracks[0].name).toBe("Audio");
  });
  it("does not launch an immediately cancelled request", async () => {
    const starting = requestAssistant("Organize", captureAssistantContext(state())); await cancelAssistant(); await starting;
    expect(vi.mocked(nativeBridge.localAssistant).mock.calls.some(call => call[0] === "start")).toBe(false);
  });
  it("holds uncertain ownership until a native no-job attestation", async () => {
    await requestAssistant("Organize", captureAssistantContext(state()));
    vi.mocked(nativeBridge.localAssistant).mockRejectedValue(new Error("Disconnected"));
    await vi.advanceTimersByTimeAsync(1600); expect(useLocalAssistant.getState().phase).toBe("unknown");
    await expect(requestAssistant("Again", captureAssistantContext(state()))).rejects.toThrow();
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ state: "idle", running: false });
    await recheckAssistant(); expect(useLocalAssistant.getState().phase).toBe("idle");
  });
  it("disabling cancels without changing project data", async () => {
    await requestAssistant("Organize", captureAssistantContext(state()));
    vi.mocked(nativeBridge.localAssistant).mockResolvedValue({ requestId, state: "cancelled", running: false });
    setAssistantEnabled(false); await flush();
    expect(nativeBridge.localAssistant).toHaveBeenCalledWith("cancel", requestId); expect(state().tracks[0].name).toBe("Audio");
  });
});

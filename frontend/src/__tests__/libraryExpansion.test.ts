import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { libraryTags } from "../utils/userLibrary";
import { musicalWarpClock } from "../utils/audioWarp";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { advanceProjectEpoch } from "../utils/projectLifetime";

describe("local library tags", () => {
  it("trims, drops empty fields and deduplicates without erasing display case", () => {
    expect(libraryTags(" Drums, ,quiet,DRUMS, বাংলা ")).toEqual(["Drums", "quiet", "বাংলা"]);
  });
  it.each(["x".repeat(33), Array(9).fill("a").join(","), "a\nb", "a\0b"])("rejects bounded invalid tag input", text => {
    expect(() => libraryTags(text)).toThrow();
  });
});

describe("current-project starter insertion", () => {
  const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
  const native = new Map<string, { plugin?: string; state?: string }>();
  const undo = async () => { commandManager.undo(); await commandManager.whenIdle(); return !commandManager.getError(); };
  const redo = async () => { commandManager.redo(); await commandManager.whenIdle(); return !commandManager.getError(); };
  beforeEach(() => {
    commandManager.clear(); native.clear();
    vi.spyOn(nativeBridge, "getBuiltInFXPresetData").mockImplementation(async (plugin, preset, factory) => factory ? `complete:${plugin}:${preset}` : "shadow");
    vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => { native.set(id!, {}); return id!; });
    vi.spyOn(nativeBridge, "removeTrack").mockImplementation(async id => { native.delete(id); return true; });
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockImplementation(async (id, plugin) => { native.get(id)!.plugin = plugin; return true; });
    vi.spyOn(nativeBridge, "setPluginState").mockImplementation(async (id, _index, _input, value) => { native.get(id)!.state = value; return true; });
    for (const method of ["setTrackRecordArm", "setTrackInputMonitoring", "setTrackVolume", "setTrackPan", "setTrackMIDIClips"] as const) vi.spyOn(nativeBridge, method).mockResolvedValue(true);
    vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(true);
    const original = { ...createDefaultTrack("existing", "Original"), trackFXPaths: ["untouched-vendor"], trackFXStates: ["untouched-state"] };
    useDAWStore.setState({ ...initial, tracks: [original], globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
      isProjectLoading: false, projectRestoreError: "", historyBusy: false, isModified: false,
      selectedTrackId: original.id, selectedTrackIds: [original.id], selectedClipId: null, selectedClipIds: [],
      transport: { ...initial.transport, currentTime: 10, tempo: 120, isPlaying: false, isRecording: false },
      tempoMarkers: [{ id: "slower", time: 11, tempo: 60 }], projectName: "Keep me", projectNotes: "Keep notes", projectPath: "C:/existing.osproj", showToast: vi.fn() });
  });
  afterEach(async () => { await commandManager.whenIdle(); vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });
  it("inserts a sound without a phrase, preserves project/FX and never opens live input", async () => {
    const original = state().tracks[0];
    expect(await state().insertStarterContent("sound-soft-pad", false)).toBe(true);
    expect(state().tracks[0]).toBe(original);
    expect(state()).toMatchObject({ projectName: "Keep me", projectNotes: "Keep notes", projectPath: "C:/existing.osproj" });
    const inserted = state().tracks[1];
    expect(inserted.midiClips).toEqual([]); expect(inserted.armed || inserted.monitorEnabled).toBe(false);
    expect(native.get(inserted.id)?.state).toContain("Factory - Starter Soft pad");
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalled();
    expect(state().transport).toMatchObject({ tempo: 120, currentTime: 10, isPlaying: false, isRecording: false });
  });
  it("maps phrase beats through the tempo change from the nonzero playhead", async () => {
    const clock = musicalWarpClock(120, state().tempoMarkers), beat = clock.toBeats(10);
    expect(await state().insertStarterContent("sound-round-bass")).toBe(true);
    const clip = state().tracks[1].midiClips[0];
    expect(clip.startTime).toBe(10); expect(clip.duration).toBeCloseTo(clock.toSeconds(beat + 16) - 10);
    expect(clip.events.find(event => event.type === "noteOn" && event.timestamp > 0)!.timestamp).toBeCloseTo(clock.toSeconds(beat + 1.5) - 10);
    expect(clip.events.every(event => event.timestamp >= 0 && event.timestamp <= clip.duration)).toBe(true);
    expect(clip.loopEnabled).toBe(false);
  });
  it("has one native-confirmed Undo/Redo, reusing captured full state and identities", async () => {
    expect(await state().insertStarterContent("pocket-electronics")).toBe(true);
    const tracks = JSON.parse(JSON.stringify(state().tracks.slice(1)));
    const calls = vi.mocked(nativeBridge.getBuiltInFXPresetData).mock.calls.length;
    await undo(); expect(state().tracks).toHaveLength(1); expect(native.size).toBe(0);
    expect(commandManager.canUndo()).toBe(false);
    await redo(); expect(state().tracks.slice(1)).toEqual(tracks); expect(native.size).toBe(4);
    expect(nativeBridge.getBuiltInFXPresetData).toHaveBeenCalledTimes(calls);
    for (const call of vi.mocked(nativeBridge.getBuiltInFXPresetData).mock.calls) expect(call[2]).toBe(true);
  });
  it("separate insertions own independent tracks, clips and note pairs", async () => {
    await state().insertStarterContent("sound-round-bass"); await state().insertStarterContent("sound-round-bass");
    const a = state().tracks[1], b = state().tracks[2];
    expect(a.id).not.toBe(b.id); expect(a.midiClips[0].id).not.toBe(b.midiClips[0].id);
    expect(a.midiClips[0].events[0].notePairId).not.toBe(b.midiClips[0].events[0].notePairId);
  });
  it.each(["addTrackBuiltInFX", "setPluginState", "setTrackMIDIClips", "setTrackVolume"] as const)("compensates native %s rejection without publishing tracks/history", async method => {
    vi.mocked(nativeBridge[method]).mockResolvedValueOnce(false);
    expect(await state().insertStarterContent("sound-round-bass")).toBe(false);
    expect(state().tracks).toHaveLength(1); expect(native.size).toBe(0); expect(commandManager.canUndo()).toBe(false); expect(state().isModified).toBe(false);
  });
  it("does not prepare a track when the complete factory preset is missing", async () => {
    vi.mocked(nativeBridge.getBuiltInFXPresetData).mockResolvedValueOnce("");
    expect(await state().insertStarterContent("sound-round-bass")).toBe(false); expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });
  it("failed Undo compensates already removed tracks and retains the history step", async () => {
    await state().insertStarterContent("pocket-electronics");
    const remove = vi.mocked(nativeBridge.removeTrack), normal = remove.getMockImplementation()!;
    remove.mockImplementationOnce(normal).mockResolvedValueOnce(false);
    expect(await undo()).toBe(false); expect(state().tracks).toHaveLength(5); expect(native.size).toBe(4); expect(commandManager.canUndo()).toBe(true);
    expect(await undo()).toBe(true); expect(state().tracks).toHaveLength(1); expect(native.size).toBe(0);
  });
  it("failed Redo leaves the project unchanged and allows retry", async () => {
    await state().insertStarterContent("sound-round-bass"); await undo();
    vi.mocked(nativeBridge.setPluginState).mockResolvedValueOnce(false);
    expect(await redo()).toBe(false); expect(state().tracks).toHaveLength(1); expect(native.size).toBe(0); expect(commandManager.canRedo()).toBe(true);
    expect(await redo()).toBe(true);
  });
  it("retires a project replaced during factory lookup", async () => {
    vi.mocked(nativeBridge.getBuiltInFXPresetData).mockImplementationOnce(async () => { advanceProjectEpoch(); return "complete"; });
    expect(await state().insertStarterContent("sound-round-bass")).toBe(false); expect(nativeBridge.addTrack).not.toHaveBeenCalled(); expect(commandManager.canUndo()).toBe(false);
  });
  it("retires native resources if the project changes during instrument load", async () => {
    vi.mocked(nativeBridge.addTrackBuiltInFX).mockImplementationOnce(async () => { advanceProjectEpoch(); useDAWStore.setState({ tracks: [createDefaultTrack("new-project", "New")] }); return true; });
    expect(await state().insertStarterContent("sound-round-bass")).toBe(false);
    expect(state().tracks.map(track => track.id)).toEqual(["new-project"]); expect(native.size).toBe(0); expect(commandManager.canUndo()).toBe(false);
  });
  it.each(["playing", "recording", "locked", "loading", "recovery"])("blocks insertion during %s", async mode => {
    if (mode === "playing" || mode === "recording") useDAWStore.setState({ transport: { ...state().transport, isPlaying: mode === "playing", isRecording: mode === "recording" } });
    else useDAWStore.setState(mode === "locked" ? { globalLocked: true } : mode === "loading" ? { isProjectLoading: true } : { projectRestoreError: "Resolve first" });
    expect(await state().insertStarterContent("sound-round-bass")).toBe(false); expect(nativeBridge.getBuiltInFXPresetData).not.toHaveBeenCalled();
  });
});

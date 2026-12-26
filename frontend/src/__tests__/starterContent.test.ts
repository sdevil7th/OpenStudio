import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildStarterTracks, findStarterContent, STARTER_CONTENT, STOCK_SOUNDS, starterMatches, starterNotes } from "../data/starterContent";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { advanceProjectEpoch } from "../utils/projectLifetime";

describe("original stock content", () => {
  it("has unique, resolvable identities and no external media dependency", () => {
    expect(new Set(STARTER_CONTENT.map(e => e.id)).size).toBe(15);
    expect(new Set(STOCK_SOUNDS.map(e => `${e.plugin}:${e.preset}`)).size).toBe(12);
    for (const entry of STARTER_CONTENT) {
      expect(entry.sounds.every(id => STOCK_SOUNDS.some(s => s.id === id))).toBe(true);
      expect(starterNotes(entry)).toContain("CC0-1.0");
      expect(starterNotes(entry)).toContain(entry.lessons[0]);
    }
  });
  it("searches instrument names, categories, descriptions and musical key", () => {
    expect(starterMatches(findStarterContent("sound-soft-pad")!, "synth pad")).toBe(true);
    expect(starterMatches(findStarterContent("keys-and-strings")!, "guitar composition")).toBe(true);
    expect(starterMatches(STARTER_CONTENT[0], "orchestral")).toBe(false);
  });
  it.each(STARTER_CONTENT.map(entry => [entry.id, entry] as const))("materializes %s with paired bounded MIDI, stable snapshots and fresh ownership", (_id, entry) => {
    const states = new Map(entry.sounds.map(id => [id, `complete:${id}`]));
    const tracks = buildStarterTracks(entry, states, (id, name, color) => createDefaultTrack(id, name, color, "instrument"));
    const again = buildStarterTracks(entry, states, (id, name, color) => createDefaultTrack(id, name, color, "instrument"));
    expect(tracks.length).toBe(entry.sounds.length);
    for (const [index, track] of tracks.entries()) {
      expect(track.id).not.toBe(again[index].id);
      expect(track.armed || track.monitorEnabled).toBe(false);
      expect(track.clips).toEqual([]);
      expect(track.trackFXStates).toEqual([states.get(entry.sounds[index])]);
      expect(track.trackFXPaths).toEqual([STOCK_SOUNDS.find(s => s.id === entry.sounds[index])!.plugin]);
      const clip = track.midiClips[0];
      expect(clip.id).not.toBe(again[index].midiClips[0].id);
      expect(clip.events.length).toBeGreaterThan(0);
      const on = clip.events.filter(event => event.type === "noteOn");
      const off = clip.events.filter(event => event.type === "noteOff");
      expect(on.length).toBe(off.length);
      for (const event of on) {
        const release = off.find(end => end.notePairId === event.notePairId)!;
        expect(release.note).toBe(event.note);
        expect(release.channel).toBe(event.channel);
        expect(release.timestamp).toBeGreaterThan(event.timestamp);
        expect(release.timestamp).toBeLessThanOrEqual(clip.duration);
        expect(event.note).toBeGreaterThanOrEqual(0);
        expect(event.note).toBeLessThanOrEqual(127);
      }
      expect(clip.events.every((event, i) => !i || event.timestamp >= clip.events[i - 1].timestamp)).toBe(true);
      expect(JSON.parse(JSON.stringify(track)).midiClips).toEqual(track.midiClips);
    }
  });
  it("fails closed when a complete factory snapshot is missing", () => {
    expect(() => buildStarterTracks(STARTER_CONTENT[0], new Map(), (id, name, color) => createDefaultTrack(id, name, color))).toThrow("unavailable");
  });
});

describe("starter project transactions", () => {
  const initial = useDAWStore.getState();
  const state = () => useDAWStore.getState();
  const nativeFX = new Map<string, { name: string; state: string }[]>();
  beforeEach(() => {
    commandManager.clear(); nativeFX.clear();
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(nativeBridge))) {
      if (/^(set|add|remove|bypass|restore|reset|close|stop|panic)/.test(key) && typeof (nativeBridge as any)[key] === "function") vi.spyOn(nativeBridge as any, key).mockResolvedValue(true);
    }
    vi.mocked(nativeBridge.addTrackBuiltInFX).mockImplementation(async (id, name) => {
      nativeFX.set(id, [...(nativeFX.get(id) ?? []), { name, state: "" }]); return true;
    });
    vi.mocked(nativeBridge.removeTrack).mockImplementation(async id => { nativeFX.delete(id); return true; });
    vi.mocked(nativeBridge.setPluginState).mockImplementation(async (id, index, _input, value) => { const fx = nativeFX.get(id)?.[index]; if (fx) fx.state = value; return !!fx; });
    vi.spyOn(nativeBridge, "getPluginState").mockImplementation(async (id, index) => nativeFX.get(id)?.[index]?.state ?? "");
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "loadInstrument").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getTrackFX").mockImplementation(async id => (nativeFX.get(id) ?? []).map((fx, index) => ({ index, name: fx.name, pluginPath: fx.name, type: "builtin", bypassed: false })));
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getBuiltInFXPresetData").mockImplementation(async (plugin, preset, factory) => factory ? btoa(`${plugin}:${preset}`) : "user-shadow");
    vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: vi.fn() });
    useDAWStore.setState({ ...initial, tracks: [createDefaultTrack("original", "Original")],
      projectName: "Original project", projectNotes: "Original notes", projectPath: "C:/original.osproj",
      isModified: true, isProjectLoading: false, projectRestoreError: "", historyBusy: false,
      transport: { ...initial.transport, isPlaying: false, isRecording: false, tempo: 137 }, showToast: vi.fn() });
  });
  afterEach(async () => {
    await commandManager.whenIdle(); vi.restoreAllMocks(); vi.unstubAllGlobals(); commandManager.clear(); useDAWStore.setState(initial);
  });
  it("protects unsaved edits with the ordinary Save/Discard/Cancel flow", async () => {
    expect(await state().requestLoadStarterContent("pocket-electronics")).toBe(true);
    expect(state().showUnsavedChangesDialog).toBe(true);
    expect(state().pendingProjectAction).toEqual({ type: "loadStarterContent", id: "pocket-electronics" });
    await state().resolveUnsavedChanges("cancel");
    expect(state().tracks[0].id).toBe("original");
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    await state().requestLoadStarterContent("rhythm-workshop");
    await state().resolveUnsavedChanges("discard");
    expect(state().projectName).toBe("Rhythm workshop");
  });
  it("preserves recovery first, recalls complete sounds, and restores documents through Undo/Redo", async () => {
    useDAWStore.setState({ scrollX: 1200, scrollY: 500, pixelsPerSecond: 150 });
    expect(await state().loadStarterContent("pocket-electronics")).toBe(true);
    expect(vi.mocked(nativeBridge.saveProjectToFile).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(nativeBridge.removeTrack).mock.invocationCallOrder[0]);
    expect(state().tracks).toHaveLength(4);
    expect(state().transport).toMatchObject({ tempo: 120, isPlaying: false, isRecording: false });
    expect(state().projectPath).toBeNull(); expect(state().isModified).toBe(true);
    expect([state().scrollX, state().scrollY, state().pixelsPerSecond]).toEqual([0, 0, 50]);
    expect(state().projectNotes).toContain("Saturator");
    expect(nativeBridge.loadInstrument).not.toHaveBeenCalled(); // Stock instruments are native track FX.
    expect(nativeBridge.setPluginState).toHaveBeenCalledTimes(4);
    expect(vi.mocked(nativeBridge.getBuiltInFXPresetData).mock.calls.every(call => call[2] === true)).toBe(true);
    const ids = state().tracks.map(track => track.id), notes = state().tracks.map(track => track.midiClips);
    state().undo(); expect(await commandManager.whenIdle()).toBe(true);
    expect(state().tracks.map(track => track.id)).toEqual(["original"]);
    expect(state().projectPath).toBe("C:/original.osproj"); expect(state().projectNotes).toBe("Original notes");
    expect(state().transport.tempo).toBe(137); expect(state().isProjectLoading).toBe(false);
    expect([state().scrollX, state().scrollY, state().pixelsPerSecond]).toEqual([1200, 500, 150]);
    vi.mocked(nativeBridge.getBuiltInFXPresetData).mockClear();
    state().redo(); expect(await commandManager.whenIdle()).toBe(true);
    expect(state().tracks.map(track => track.id)).toEqual(ids);
    expect(state().tracks.map(track => track.midiClips)).toEqual(notes);
    expect(nativeBridge.getBuiltInFXPresetData).not.toHaveBeenCalled();
    expect([state().scrollX, state().scrollY, state().pixelsPerSecond]).toEqual([0, 0, 50]);
    expect(state().isProjectLoading).toBe(false);
  });
  it("saves complete instrument snapshots and MIDI into a reopenable project", async () => {
    await state().loadStarterContent("keys-and-strings");
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    expect(await state().saveProject(false, true)).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    const saved = JSON.parse(json);
    expect(saved.tracks).toHaveLength(3);
    expect(saved.tracks.every((track: any) => track.trackFXStates[0] && track.midiClips[0].events.length > 0)).toBe(true);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await state().loadProject("C:/starter.osproj")).toBe(true);
    expect(state().tracks.map(track => track.midiClips)).toEqual(saved.tracks.map((track: any) => track.midiClips));
    expect(state().projectNotes).toBe(saved.projectNotes);
  });
  it("does not touch native resources when recovery cannot be written", async () => {
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValue(false);
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled(); expect(state().tracks[0].id).toBe("original");
    expect(commandManager.canUndo()).toBe(false);
  });
  it("keeps the original project when a complete factory voice is unavailable", async () => {
    vi.mocked(nativeBridge.getBuiltInFXPresetData).mockResolvedValue("");
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled(); expect(state().isProjectLoading).toBe(false);
  });
  it("rolls back native creation failure without creating an Undo entry", async () => {
    vi.mocked(nativeBridge.addTrack).mockResolvedValueOnce("");
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    expect(state().tracks.map(track => track.id)).toEqual(["original"]);
    expect(state().projectRestoreError).toBe(""); expect(commandManager.canUndo()).toBe(false);
  });
  it("retains an actionable recovery error if rollback also fails", async () => {
    vi.mocked(nativeBridge.addTrack).mockResolvedValue("");
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    expect(state().projectRestoreError).toContain("Rollback also failed");
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalled(); expect(state().isProjectLoading).toBe(false);
  });
  it("rejects a stale factory read before removing any native tracks", async () => {
    vi.mocked(nativeBridge.getBuiltInFXPresetData).mockImplementation(async () => { advanceProjectEpoch(); return "full-state"; });
    expect(await state().loadStarterContent("sound-round-bass")).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
  });
  it("rejects concurrent replacement before awaiting preview cancellation", async () => {
    let release!: (ok: boolean) => void;
    useDAWStore.setState({ cancelAutomationPreview: () => new Promise(resolve => { release = resolve; }) });
    const first = state().loadStarterContent("sound-round-bass");
    expect(state().isProjectLoading).toBe(true);
    expect(await state().loadStarterContent("sound-soft-pad")).toBe(false);
    release(false); expect(await first).toBe(false); expect(state().isProjectLoading).toBe(false);
  });
  it("rejects playback, recording and unknown content without replacing the session", async () => {
    useDAWStore.setState({ transport: { ...state().transport, isPlaying: true } });
    expect(await state().requestLoadStarterContent("rhythm-workshop")).toBe(false);
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    useDAWStore.setState({ transport: { ...state().transport, isPlaying: false, isRecording: true } });
    expect(await state().loadStarterContent("rhythm-workshop")).toBe(false);
    expect(await state().loadStarterContent("unknown")).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
  });
});

import { createRack,createRackNode,encodeRack,decodeRack } from "../utils/fxRack";
import { createLauncherDocument, emptyLauncherRuntime, launcherAudioSnapshot, resizeLauncher } from "../utils/clipLauncher";
import { createChordTrack, createHarmonyClip, diatonicProgression, harmonyClipIsCurrent } from "../utils/compositionHarmony";
import { createGuitarArticulationMap } from "../utils/midiArticulations";
import { bakeNoteExpression, midiSourceNoteKey } from "../utils/midiNoteExpression";
import { parseMIDINotePairs } from "../utils/midiNotes";
import { createDrumMIDIClip, createStepSequencer, drumClipIsCurrent, patternFromSequencer } from "../utils/drumPatterns";
import type { FXStageSlotState } from "../services/fxStageState";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { sendAutomationParamId } from "../store/automationParams";
import { interpolateClipGain } from "../utils/clipCrossfades";
import { captureTimingGroove, musicalWarpClock } from "../utils/audioWarp";

const initial = useDAWStore.getState();
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>(done => { resolve = done; });
  return { promise, resolve };
}

describe("project save concurrency and recovery", () => {
  beforeEach(() => {
    commandManager.clear();
    useDAWStore.setState({ ...initial, projectPath: "C:/session.osproj", projectName: "Before",
      tracks: [createDefaultTrack("track", "Track", "#fff", "audio")], isModified: true });
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "removeMasterFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setAutomationPoints").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setAutomationMode").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "setRecentProjects").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    commandManager.clear();
    useDAWStore.setState(initial);
  });

  it.each([
    { type: "audio", insertAfterTrackId: undefined },
    { type: "midi", insertAfterTrackId: "track" },
  ] as const)("prompts on Quit for $type track insertion, Undo and Redo across saves", async ({ type, insertAfterTrackId }) => {
    const state = useDAWStore.getState;
    useDAWStore.setState({ isModified: false, projectTabsEnabled: false });
    vi.spyOn(nativeBridge, "quitApplication").mockResolvedValue(undefined);
    vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("new-track");
    vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
    const expectPrompt = async () => {
      await state().requestQuit();
      expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
      expect(state().showUnsavedChangesDialog).toBe(true);
      await state().resolveUnsavedChanges("cancel");
    };

    const track = { id: "new-track", name: "New track", type, insertAfterTrackId };
    state().addTrack(track);
    await expectPrompt();
    expect(await state().saveProject()).toBe(true);
    expect(state().isModified).toBe(false);
    expect(JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]).tracks)
      .toMatchObject([{ id: "track" }, { id: "new-track" }]);

    expect(commandManager.undo()).toBe(true);
    expect(state().tracks.map(t => t.id)).toEqual(["track"]);
    await expectPrompt();
    expect(await state().saveProject()).toBe(true);
    expect(state().isModified).toBe(false);
    expect(commandManager.redo()).toBe(true);
    expect(state().tracks.map(t => t.id)).toEqual(["track", "new-track"]);
    await expectPrompt();
  });

  it("saves metadata opt-in and text, restores them, and keeps legacy text disabled", async () => {
    const metadata = { enabled: true, title: "Song বাংলা 🎸", artist: "Artist", album: "Album",
      genre: "Rock", year: "2026", description: "Line one\nLine two", isrc: "GB-AAA-26-12345" };
    useDAWStore.setState({ isModified: false });
    useDAWStore.getState().setRenderMetadata(metadata);
    expect(useDAWStore.getState().isModified).toBe(true);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.renderMetadata).toEqual(metadata);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/metadata.osproj")).toBe(true);
    expect(useDAWStore.getState().renderMetadata).toEqual(metadata);
    delete saved.renderMetadata.enabled;
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/legacy.osproj")).toBe(true);
    expect(useDAWStore.getState().renderMetadata).toEqual({ ...metadata, enabled: false });
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue('{"tracks":[]}');
    expect(await useDAWStore.getState().loadProject("C:/empty.osproj")).toBe(true);
    expect(useDAWStore.getState().renderMetadata).toMatchObject({ enabled: false, title: "", isrc: "" });
  });

  it("omits project-scoped articulation references from layout templates without changing the project", async () => {
    const map = createGuitarArticulationMap(), track = { ...createDefaultTrack("mapped", "Mapped", "#fff", "instrument"), articulationMapId: map.id };
    vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: vi.fn() });
    try {
      useDAWStore.setState({ tracks: [track], articulationMaps: [map], projectTemplates: [] });
      expect(await useDAWStore.getState().saveAsTemplate("MIDI layout")).toBe(true);
      expect(useDAWStore.getState().projectTemplates[0].tracks[0].articulationMapId).toBeUndefined();
      expect(useDAWStore.getState().tracks[0].articulationMapId).toBe(map.id); expect(useDAWStore.getState().articulationMaps).toEqual([map]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("recalls only explicitly versioned post-insert freeze files in the new playback mode", async () => {
    const modern = createDefaultTrack("modern", "Modern freeze", "#fff", "audio");
    const legacy = createDefaultTrack("legacy", "Legacy freeze", "#fff", "audio");
    const freezeFilePath = "C:/renders/post-insert.wav";
    const legacyFilePath = "C:/renders/legacy.wav";
    const makeFrozenClip = (id: string, filePath: string) => ({
      id, filePath, name: id, startTime: 2, duration: 1, offset: 0,
      color: "#fff", volumeDB: 0, fadeIn: 0, fadeOut: 0, sampleRate: 48_000,
    });
    useDAWStore.setState({ tracks: [
      { ...modern, frozen: true, freezeFilePath, freezeCaptureStage: "postInsert", clips: [makeFrozenClip("modern_freeze", freezeFilePath)] },
      { ...legacy, frozen: true, freezeFilePath: legacyFilePath, clips: [makeFrozenClip("legacy_freeze", legacyFilePath)] },
    ] });
    const setFreezePlayback = vi.spyOn(nativeBridge, "setTrackFreezePlayback").mockResolvedValue(true);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0].freezeCaptureStage).toBe("postInsert");
    expect(saved.tracks[1].freezeCaptureStage).toBeUndefined();
    saved.tracks.push({ ...createDefaultTrack("live", "Live", "#fff", "audio"), freezeCaptureStage: "postInsert" });
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/freeze.osproj")).toBe(true);

    const tracks = useDAWStore.getState().tracks;
    expect(tracks.map(track => track.freezeCaptureStage)).toEqual(["postInsert", undefined, undefined]);
    expect(tracks.map(track => track.clips[0]?.filePath)).toEqual([freezeFilePath, legacyFilePath, undefined]);
    expect(setFreezePlayback.mock.calls).toEqual([["modern", true]]);
  });

  it("round-trips rack topology, splits, assignments and macro values through ordinary FX state", async () => {
    const rack=createRack(),layer=createRackNode("device","OpenStudio Piano");layer.keyLow=48;layer.velocityHigh=90;rack.root.children=[layer];rack.macros[0].value=.75;rack.mappings=[{macro:0,nodeId:layer.id,control:"tone",min:0,max:1,curve:1}];const encoded=encodeRack(rack);
    const track={...createDefaultTrack("track","Rack","#fff","instrument"),trackFxCount:1};useDAWStore.setState({tracks:[track]});
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([{index:0,name:"OpenStudio FX Rack",pluginPath:"OpenStudio FX Rack",type:"builtin",instanceId:"rack"}]);vi.spyOn(nativeBridge,"getPluginState").mockResolvedValue(encoded);vi.spyOn(nativeBridge,"setPluginState").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"addTrackBuiltInFX").mockResolvedValue(true);
    const externalLoader = vi.spyOn(nativeBridge,"addTrackFX");
    expect(await useDAWStore.getState().saveProject()).toBe(true);const saved=JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);expect(saved.version).toBe("1.2.0");expect(saved.tracks[0].trackFXPaths).toEqual(["OpenStudio FX Rack"]);expect(decodeRack(saved.tracks[0].trackFXStates[0])).toEqual(rack);
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));expect(await useDAWStore.getState().loadProject("C:/rack.osproj")).toBe(true);expect(nativeBridge.setPluginState).toHaveBeenCalledWith("track",0,false,encoded);expect(useDAWStore.getState().tracks[0].trackFxCount).toBe(1);
    expect(nativeBridge.addTrackBuiltInFX).toHaveBeenCalledWith("track", "OpenStudio FX Rack", false);
    expect(externalLoader).not.toHaveBeenCalled();
  });

  it("round-trips launcher sources and routes without restoring playback or uncommitted capture", async () => {
    const launcher = resizeLauncher(createLauncherDocument(), 1, 2); launcher.trackIds = ["track"]; launcher.sceneNames[0] = "Verse";
    launcher.slots[0][0] = {id:"slot",mode:"toggle",follow:"next",followBeats:8,clip:launcherAudioSnapshot({id:"source",name:"Loop",filePath:"C:/retained.wav",startTime:2,duration:1,offset:.25,sampleRate:44100,color:"#fff",volumeDB:-3,fadeIn:.1,fadeOut:.2})};
    useDAWStore.setState({clipLauncher:launcher,launcherRuntime:{...emptyLauncherRuntime(),ready:true,capturing:true,captureId:"unsaved",slots:[{trackIndex:0,slotIndex:0,clipId:"slot",state:"playing",position:.5,error:""}]}});
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.version).toBe("1.2.0"); expect(saved.clipLauncher).toEqual(launcher); expect(saved.launcherRuntime).toBeUndefined();
    vi.spyOn(nativeBridge,"resetClipLauncher").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/launcher.osproj")).toBe(true);
    expect(useDAWStore.getState().clipLauncher).toEqual(launcher); expect(useDAWStore.getState().launcherRuntime).toEqual(emptyLauncherRuntime());
    expect(nativeBridge.resetClipLauncher).toHaveBeenCalled();
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue('{"tracks":[],"clipLauncher":{"numTracks":1,"numSlots":1,"quantize":"1bar","slots":[[{"filePath":"C:/legacy.wav","name":"Legacy","duration":1,"isPlaying":true}]]}}');
    expect(await useDAWStore.getState().loadProject("C:/legacy.osproj")).toBe(true);
    expect(useDAWStore.getState().clipLauncher.trackIds).toEqual([null]); expect(JSON.stringify(useDAWStore.getState().clipLauncher)).not.toContain("isPlaying");
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue('{"tracks":[]}'); expect(await useDAWStore.getState().loadProject("C:/empty.osproj")).toBe(true);
    expect(useDAWStore.getState().clipLauncher).toEqual(createLauncherDocument());
  });

  it("round-trips harmony, articulation assignments and baked expression without changing the schema", async () => {
    const harmony = createChordTrack(); harmony.regions = diatonicProgression(harmony, 0);
    const map = createGuitarArticulationMap(), track = createDefaultTrack("composition", "Composer", "#fff", "instrument");
    const harmonyClip = createHarmonyClip(harmony, "#fff", 120, []);
    const pair = parseMIDINotePairs(harmonyClip.events, harmonyClip.id)[0];
    const expressed = bakeNoteExpression(harmonyClip, midiSourceNoteKey(pair), { channel: 2, bendRange: 12, sendBendRange: true,
      pitch: [{position:0,value:0},{position:1,value:3}], pressure: [{position:0,value:.1},{position:1,value:.8}], slide: [{position:0,value:.5},{position:1,value:1}] });
    expressed.id = "expressed-copy"; track.midiClips = [harmonyClip, expressed]; track.articulationMapId = map.id;
    useDAWStore.setState({ tracks: [track], chordTrack: harmony, articulationMaps: [map], showChordTrack: false });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]); expect(saved.version).toBe("1.2.0");
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/composition.osproj")).toBe(true);
    const loaded = useDAWStore.getState(); expect(loaded.chordTrack).toEqual(harmony); expect(loaded.articulationMaps).toEqual([map]); expect(loaded.showChordTrack).toBe(false);
    expect(loaded.tracks[0].articulationMapId).toBe(map.id); expect(harmonyClipIsCurrent(loaded.tracks[0].midiClips[0])).toBe(true);
    expect(loaded.tracks[0].midiClips[1].events).toEqual(expressed.events); expect(harmonyClipIsCurrent(loaded.tracks[0].midiClips[1])).toBe(false);
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue('{"tracks":[]}'); expect(await useDAWStore.getState().loadProject("C:/older.osproj")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({ chordTrack: createChordTrack(), articulationMaps: [], compositionEditor: null });
  });

  it("round-trips working drum patterns, project library and clip snapshots, and resets old projects", async () => {
    const pattern = createStepSequencer(); pattern.steps[0][0] = true; pattern.steps[1][3] = true; pattern.swing = 31; pattern.probabilities[1][3] = 40;
    const track = createDefaultTrack("drums", "Drums", "#fff", "instrument");
    track.midiClips = [createDrumMIDIClip(pattern, "#fff", 2, 120, [], 2)];
    useDAWStore.setState({ tracks: [track], stepSequencer: pattern, drumPatterns: [patternFromSequencer(pattern)] });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.version).toBe("1.2.0"); expect(saved.stepSequencer).toEqual(pattern);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/patterns.osproj")).toBe(true);
    expect(useDAWStore.getState().stepSequencer).toEqual(pattern); expect(useDAWStore.getState().drumPatterns).toEqual([patternFromSequencer(pattern)]);
    const restored = useDAWStore.getState().tracks[0].midiClips![0];
    expect(restored.drumPattern).toEqual(track.midiClips[0].drumPattern); expect(drumClipIsCurrent(restored)).toBe(true);
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue('{"tracks":[]}');
    expect(await useDAWStore.getState().loadProject("C:/old.osproj")).toBe(true);
    expect(useDAWStore.getState().drumPatterns).toEqual([]); expect(useDAWStore.getState().stepSequencer.steps.flat().some(Boolean)).toBe(false);
  });

  it("round-trips optional crossfade layers/import policy and loads older projects with preserve-source defaults", async () => {
    const track = createDefaultTrack("track", "Track", "#fff", "audio");
    const base = { name: "Source", filePath: "C:/source.wav", offset: 0, sampleRate: 48000, color: "#fff", volumeDB: 0, fadeIn: 0, fadeOut: 0 };
    track.clips = [{ ...base, id: "bed", startTime: 0, duration: 10,
      gainEnvelope: [{ time: 0, gain: 0.5 }, { time: 10, gain: 1.5 }] },
    { ...base, id: "insert", startTime: 2, duration: 2 }];
    useDAWStore.setState({ tracks: [track], selectedClipIds: ["bed", "insert"], syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    vi.spyOn(nativeBridge, "setClipGainEnvelope").mockResolvedValue(true);
    expect(useDAWStore.getState().crossfadeSelectedClips()).toBe(true);
    useDAWStore.getState().setProjectAudioImportPolicy("project-rate-copy");
    const expectedLayers = useDAWStore.getState().tracks[0].clips[0].crossfadeLayers;
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).version).toBe("1.2.0");
    expect(JSON.parse(json).projectAudioImportPolicy).toBe("project-rate-copy");
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await useDAWStore.getState().loadProject("C:/roundtrip.osproj")).toBe(true);
    expect(useDAWStore.getState().projectAudioImportPolicy).toBe("project-rate-copy");
    expect(useDAWStore.getState().tracks[0].clips[0].crossfadeLayers).toEqual(expectedLayers);
    const envelope = vi.mocked(nativeBridge.setClipGainEnvelope).mock.calls.find(call => call[1] === "bed")![2];
    expect(interpolateClipGain(envelope, 3)).toBe(0);
    const legacy = JSON.parse(json);
    delete legacy.projectAudioImportPolicy;
    for (const clip of legacy.tracks[0].clips) delete clip.crossfadeLayers;
    load.mockResolvedValue(JSON.stringify(legacy));
    expect(await useDAWStore.getState().loadProject("C:/older.osproj")).toBe(true);
    expect(useDAWStore.getState().projectAudioImportPolicy).toBe("preserve");
    expect(useDAWStore.getState().tracks[0].clips[0].crossfadeLayers).toBeUndefined();
  });

  it("round trips warp sources/maps and project timing grooves without changing the schema", async () => {
    const track = createDefaultTrack("track", "Warp", "#38bdf8", "audio");
    const source = { id: "source", name: "Source", filePath: "C:/source.wav", startTime: 3, duration: 4, offset: 10, sampleRate: 48000, color: "#38bdf8", volumeDB: 0, fadeIn: 0, fadeOut: 0 };
    track.clips = [source];
    const markers = [{ id: "a", source: 0, target: 0 }, { id: "b", source: 2, target: 1.9 }, { id: "c", source: 4, target: 4 }];
    vi.spyOn(nativeBridge, "processAudioWarp").mockResolvedValue({ success: true, filePath: "C:/warped.wav", duration: 4, sampleRate: 48000 });
    useDAWStore.setState({ tracks: [track], selectedClipId: source.id, selectedClipIds: [source.id], timingGrooves: [], syncClipsWithBackend: vi.fn(async () => undefined) });
    const state = useDAWStore.getState(); state.openAudioWarpEditor(); await state.applyAudioWarp(markers);
    state.saveTimingGroove({ ...captureTimingGroove("Captured", markers, 3, musicalWarpClock(120, []), .25, 16),
      velocities: Array.from({ length: 16 }, (_, i) => i === 1 ? 111 : null) });
    const warp = useDAWStore.getState().tracks[0].clips[0].warp, grooves = useDAWStore.getState().timingGrooves;
    expect(await state.saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).version).toBe("1.2.0");
    expect(JSON.parse(json).timingGrooves).toEqual(grooves);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await useDAWStore.getState().loadProject("C:/warp-roundtrip.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].clips[0].warp).toEqual(warp);
    expect(useDAWStore.getState().timingGrooves).toEqual(grooves);
    useDAWStore.getState().openAudioWarpEditor(source.id); useDAWStore.getState().restoreAudioWarp();
    expect(useDAWStore.getState().tracks[0].clips[0].filePath).toBe(source.filePath);
    expect(await useDAWStore.getState().newProject()).toBe(true);
    expect(useDAWStore.getState().timingGrooves).toEqual([]);
    expect(useDAWStore.getState().audioWarpTarget).toBeNull();
  });

  it("round trips a swipe comp with its original takes and shared playback envelopes", async () => {
    const track = createDefaultTrack("track", "Vocal", "#38bdf8", "audio");
    const clip = { id: "recording", name: "Recording", filePath: "C:/pass-last.wav", startTime: 5, duration: 4, offset: 2, color: "#38bdf8", volumeDB: 0, fadeIn: 0, fadeOut: 0 };
    track.clips = [{ ...clip, takes: [{ ...clip, id: "first", name: "First pass", filePath: "C:/pass-first.wav", offset: 10 }] }];
    useDAWStore.setState({ tracks: [track], selectedClipId: clip.id, selectedClipIds: [clip.id], syncClipsWithBackend: vi.fn(async () => undefined) });
    useDAWStore.getState().openTakeCompEditor();
    useDAWStore.getState().swipeTakeComp(1, 1, 3);
    useDAWStore.getState().saveTakeCompPlaylist("Vocal version A");
    useDAWStore.getState().toggleTakeCompLanes(track.id, useDAWStore.getState().selectedClipId!);
    const expected = JSON.parse(JSON.stringify(useDAWStore.getState().tracks[0].takeComps));
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).version).toBe("1.2.0");
    expect(JSON.parse(json).tracks[0].takeComps).toEqual(expected);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await useDAWStore.getState().loadProject("C:/comp.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].takeComps).toEqual(expected);
    expect(useDAWStore.getState().tracks[0].takeLaneClipId).toBe(clip.id);
    const comp = useDAWStore.getState().tracks[0].takeComps![0];
    useDAWStore.getState().openTakeCompEditor(comp.clipIds[0]);
    useDAWStore.getState().restoreTakeCompOriginal();
    expect(useDAWStore.getState().tracks[0].clips[0]).toEqual(track.clips[0]);
  });

  it.each(["master", "monitor"] as const)("round trips a Safe-only %s control and blocks changed parameter meaning", async chain => {
    const param = `plugin_${chain}_instance_fingerprint:0`;
    const stage = [fxSlot({ automationKey: "instance", pluginPath: "vendor.vst3", type: "plugin", state: "opaque" })];
    const parameter = { index: 0, name: "Gain", hostParamId: "sdk-gain", meaningSignature: "gain-v1", value: .5, text: "", automationId: param, referenceGeneration: 4 };
    let present = true;
    useDAWStore.setState({ masterAutomationSafeParams: [param], masterAutomationLanes: [] });
    vi.mocked(nativeBridge.getMasterFX).mockImplementation(async () => chain === "master" && present ? [{ index: 0, name: "Vendor", pluginPath: "vendor.vst3" }] : []);
    vi.mocked(nativeBridge.removeMasterFX).mockImplementation(async () => { present = false; return true; });
    vi.spyOn(nativeBridge, "getMonitoringFX").mockResolvedValue(chain === "monitor" ? [{ index: 0, name: "Vendor", pluginPath: "vendor.vst3" }] : []);
    vi.spyOn(nativeBridge, "getFXStageState").mockImplementation(async target => target === chain ? stage : []);
    const parameters = vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([parameter]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).masterAutomationSafeParameters).toEqual([expect.objectContaining({ param, metadata: expect.objectContaining({ hostParamId: "sdk-gain" }) })]);
    expect(JSON.parse(json).masterAutomationSafeParameters[0].metadata).not.toHaveProperty("referenceGeneration");
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    vi.spyOn(nativeBridge, "setFXStageState").mockImplementation(async target => { if (target === chain) present = true; return true; });
    parameters.mockResolvedValue([{ ...parameter, index: 7, automationId: param.replace(/:0$/, ":7"), referenceGeneration: 0 }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().masterAutomationSafeParams).toEqual([param.replace(/:0$/, ":7")]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const remapped = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[1][1]);
    expect(remapped.masterAutomationSafeParameters[0].param).toBe(param.replace(/:0$/, ":7"));
    parameters.mockResolvedValue([{ ...parameter, meaningSignature: "different-control", referenceGeneration: 0 }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(false);
    expect(useDAWStore.getState().projectRestoreError).toContain("Automation Safe");
    const saves = vi.mocked(nativeBridge.saveProjectToFile).mock.calls.length;
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledTimes(saves);
  });

  it("round trips a Safe-only dedicated instrument by SDK ID and rejects incompatible protection", async () => {
    const param = "plugin_instrument_0_0";
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => ({ ...track, type: "instrument", instrumentPlugin: "vendor.vst3", automationSafeParams: [param] })) }));
    vi.spyOn(nativeBridge, "getInstrumentState").mockResolvedValue("opaque-instrument");
    const parameter = { index: 0, name: "Gain", hostParamId: "sdk-gain", meaningSignature: "gain-v1", value: .5, text: "", automationId: param };
    const parameters = vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([parameter]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(parameters).toHaveBeenCalledWith("track", -1, false);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    vi.spyOn(nativeBridge, "loadInstrument").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setInstrumentState").mockResolvedValue(true);
    parameters.mockResolvedValue([{ ...parameter, index: 8, automationId: "plugin_instrument_0_8" }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].automationSafeParams).toEqual(["plugin_instrument_0_8"]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[1][1]).tracks[0].automationSafeParameters[0].param).toBe("plugin_instrument_0_8");
    parameters.mockResolvedValue([{ ...parameter, hostParamId: "different-control" }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(false);
    expect(useDAWStore.getState().projectRestoreError).toContain("Automation Safe");
    expect(await useDAWStore.getState().saveProject()).toBe(false);
  });

  it("does not write a project when a master Safe snapshot is unavailable", async () => {
    useDAWStore.setState({ masterAutomationSafeParams: ["plugin_master_instance_fingerprint:0"] });
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it.each([false, true])("retains the previous file when master FX cannot be read (backup=%s)", async recoveryOnly => {
    vi.mocked(nativeBridge.getMasterFX).mockRejectedValueOnce(new Error("Master chain unavailable"));
    expect(await useDAWStore.getState().saveProject(false, recoveryOnly)).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(useDAWStore.getState().isModified).toBe(true);
  });

  it("restores the fallback instrument mode before validating a Safe-only control", async () => {
    const param = "builtin_instrument_0_instrumentVolume";
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => ({ ...track, type: "instrument", builtInInstrument: "drums", automationSafeParams: [param] })) }));
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 0, name: "Level", builtIn: true, paramId: "instrumentVolume", value: .5, text: "", automationId: param }]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    const mode = vi.spyOn(nativeBridge, "setBuiltInPluginParam").mockResolvedValue(true);
    vi.mocked(nativeBridge.getPluginParameters).mockImplementation(async () => {
      expect(mode).toHaveBeenCalledWith({ trackId: "track", chain: "instrument", fxIndex: -1 }, "instrumentMode", 2);
      return [{ index: 0, name: "Level", builtIn: true, paramId: "instrumentVolume", value: .5, text: "", automationId: param }];
    });
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].automationSafeParams).toEqual([param]);
  });

  it.each([false, true])("recovers a stage Safe-only target by SDK ID, with incompatible=%s", async incompatible => {
    const param = "plugin_master_missing_fingerprint:0", remapped = "plugin_master_missing_fingerprint:7";
    const missing = [fxSlot({ automationKey: "missing", pluginPath: "vendor.vst3", state: "opaque" })];
    let native: typeof missing = [];
    const contract = { param, metadata: { name: "Gain", hostParamId: "sdk-gain", meaningSignature: "gain-v1" } };
    useDAWStore.setState({ masterAutomationLanes: [], masterAutomationSafeParams: [param], masterAutomationSafeParameters: [contract], unavailableFXStages: { master: missing } });
    vi.spyOn(nativeBridge, "getFXStageState").mockImplementation(async () => structuredClone(native));
    vi.spyOn(nativeBridge, "setFXStageState").mockImplementation(async (_chain, slots) => { native = structuredClone(slots); return true; });
    vi.mocked(nativeBridge.getMasterFX).mockImplementation(async () => native.map((slot, index) => ({ ...slot, index, name: "Vendor" })));
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 7, name: "Gain", hostParamId: "sdk-gain", meaningSignature: incompatible ? "different" : "gain-v1", value: .5, text: "", automationId: remapped }]);
    expect(await useDAWStore.getState().retryUnavailableFXStage("master")).toBe(!incompatible);
    if (incompatible) {
      expect(native).toEqual([]);
      expect(useDAWStore.getState().masterAutomationSafeParams).toEqual([param]);
      expect(useDAWStore.getState().unavailableFXStages?.master).toEqual(missing);
      expect(commandManager.canUndo()).toBe(false);
    } else {
      expect(useDAWStore.getState().masterAutomationSafeParams).toEqual([remapped]);
      expect(useDAWStore.getState().masterAutomationSafeParameters?.[0].param).toBe(remapped);
      useDAWStore.getState().undo();
      await vi.waitFor(() => expect(useDAWStore.getState().unavailableFXStages?.master).toEqual(missing));
      expect(useDAWStore.getState().masterAutomationSafeParams).toEqual([param]);
      expect(useDAWStore.getState().masterAutomationSafeParameters).toEqual([contract]);
      useDAWStore.getState().redo();
      await vi.waitFor(() => expect(useDAWStore.getState().unavailableFXStages?.master).toBeUndefined());
      expect(useDAWStore.getState().masterAutomationSafeParams).toEqual([remapped]);
    }
  });

  it.each(["input", "track"] as const)("round trips a Safe-only %s control by SDK ID rather than parameter index", async chain => {
    const param = `plugin_${chain}_0_0`;
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => ({ ...track, automationSafeParams: [param] })) }));
    vi.mocked(nativeBridge[chain === "input" ? "getTrackInputFX" : "getTrackFX"]).mockResolvedValue([{ index: 0, name: "Vendor", pluginPath: "vendor.vst3", instanceId: "original" }] as any);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("state");
    const parameters = vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 0, name: "Gain", hostParamId: "gain", meaningSignature: "gain-contract", referenceGeneration: 7, value: .5, text: "" }]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    const saved = JSON.parse(json).tracks[0].automationSafeParameters;
    expect(saved).toEqual([expect.objectContaining({ param, metadata: expect.objectContaining({ hostParamId: "gain" }) })]);
    expect(saved[0].metadata).not.toHaveProperty("referenceGeneration");
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    vi.spyOn(nativeBridge, chain === "input" ? "addTrackInputFX" : "addTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    parameters.mockResolvedValue([{ index: 7, name: "Gain (renamed)", hostParamId: "gain", meaningSignature: "gain-contract", value: .5, text: "" }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].automationSafeParams).toEqual([`plugin_${chain}_0_7`]);
  });
  it("keeps a changed Safe-only parameter unavailable on load and retains its contract for retry", async () => {
    const track = useDAWStore.getState().tracks[0], param = "plugin_track_0_0";
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [{ ...track, trackFXPaths: ["vendor.vst3"],
      automationSafeParams: [param], automationSafeParameters: [{ param, metadata: { name: "Gain", hostParamId: "gain", meaningSignature: "before" } }] }] }));
    vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "removeTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 0, name: "Gain", hostParamId: "gain", meaningSignature: "after", value: .5, text: "" }]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0]).toMatchObject({ automationSafeParams: [], unavailableFX: [expect.objectContaining({ safeParams: [param], safeParameters: [expect.objectContaining({ param })] })] });
  });
  it("does not overwrite the project when a Safe parameter snapshot fails", async () => {
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => ({ ...track, automationSafeParams: ["plugin_track_0_0"] })) }));
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([{ index: 0, name: "Vendor", pluginPath: "vendor.vst3" }] as any);
    vi.spyOn(nativeBridge, "getPluginParameters").mockRejectedValue(new Error("Parameter snapshot unavailable"));
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("saves and reopens optional metronome choices, including prepared custom copies", async () => {
    const choices = { metronomeClickPath: "builtin:woodblock", metronomeAccentPath: "C:/cache/custom.wav" };
    useDAWStore.setState(choices);
    await useDAWStore.getState().saveProject();
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json)).toMatchObject(choices);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    vi.spyOn(nativeBridge, "resetMetronomeSounds").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setMetronomeClickSound").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setMetronomeAccentSound").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getMetronomeSoundInfo").mockImplementation(async accent => ({ selection:accent ? choices.metronomeAccentPath : choices.metronomeClickPath, error:"" }));
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject(choices);
  });
  it("persists cleared curves as inactive archives and excludes runtime CLAP generations", async () => {
    const points = [{ id: "p", time: 2, value: .7 }];
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => ({ ...track, automationLanes: [{ id: "archived", param: "unavailable_references:plugin_track_0_0:archived",
      points, readEnabled: false, mode: "off", armed: false, visible: true, metadata: { name: "Gain", referenceGeneration: 7 },
      unavailableParameter: { param: "plugin_track_0_0", pluginPath: "", parameterOnly: true, manualRecoveryRequired: true } }] })) }));
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1], saved = JSON.parse(json);
    expect(saved.tracks[0].automationLanes[0]).toMatchObject({ points, unavailableParameter: { manualRecoveryRequired: true } });
    expect(saved.tracks[0].automationLanes[0].metadata).not.toHaveProperty("referenceGeneration");
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].automationLanes[0]).toMatchObject({ points, unavailableParameter: { manualRecoveryRequired: true }, mode: "off" });
  });
  it("accepts a sound only after native preparation and marks the project edited", async () => {
    vi.spyOn(nativeBridge, "setMetronomeClickSound").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getMetronomeSoundInfo").mockResolvedValue({selection:"C:/cache/prepared.wav",error:""});
    useDAWStore.setState({isModified:false});
    expect(await useDAWStore.getState().setMetronomeClickSound("C:/Downloads/raw.wav")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({metronomeClickPath:"C:/cache/prepared.wav",isModified:true});
  });
  it("round trips manual Trim and disarms Trim Write without saving a transient offset", async () => {
    useDAWStore.setState(state => ({ masterTrimVolumeDB: -3, masterAutomationTrimWriteEnabled: true,
      automationTrimCoalesce:"after-pass",automationAutoJoinEnabled:true,
      automationJoinSession:{projectEpoch:0,time:8,entries:[]},
      automationTrimLiveValues: { master: 8, track: 7 }, isMasterMuted: true,
      tracks: state.tracks.map(track => ({ ...track, trimVolumeDB: -6, automationTrimWriteEnabled: true })) }));
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1], saved = JSON.parse(json);
    expect(saved).toMatchObject({ masterTrimVolumeDB: -3, masterAutomationTrimWriteEnabled: false,
      automationTrimCoalesce:"after-pass",automationAutoJoinEnabled:true,
      tracks: [expect.objectContaining({trimVolumeDB:-6,automationTrimWriteEnabled:false})] });
    expect(saved).not.toHaveProperty("automationTrimLiveValues");
    expect(saved).not.toHaveProperty("automationJoinSession");
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    const trim = vi.spyOn(nativeBridge, "setAutomationTrimValue"), mute = vi.spyOn(nativeBridge, "setMasterMute");
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({ masterTrimVolumeDB: -3, masterAutomationTrimWriteEnabled: false,
      automationTrimCoalesce:"after-pass",automationAutoJoinEnabled:true,automationJoinSession:null,
      automationTrimLiveValues: {}, tracks: [expect.objectContaining({trimVolumeDB:-6,automationTrimWriteEnabled:false})] });
    expect(trim).toHaveBeenCalledWith("master", -3); expect(trim).toHaveBeenCalledWith("track", -6);
    expect(mute).toHaveBeenLastCalledWith(true);
  });
  it("opens old projects with neutral Trim and rejects malformed offsets", async () => {
    const track = useDAWStore.getState().tracks[0];
    const { trimVolumeDB: _old, ...legacy } = track;
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [legacy] }));
    expect(await useDAWStore.getState().loadProject("C:/legacy.osproj")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({masterTrimVolumeDB:0,automationTrimCoalesce:"manual",automationAutoJoinEnabled:false,tracks:[expect.objectContaining({trimVolumeDB:0})]});
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({ masterTrimVolumeDB: "bad", tracks: [{...legacy,trimVolumeDB:100}] }));
    expect(await useDAWStore.getState().loadProject("C:/malformed.osproj")).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({masterTrimVolumeDB:0,tracks:[expect.objectContaining({trimVolumeDB:12})]});
  });
  it("restores output-pair sends after both tracks exist and preserves master routing", async () => {
    const source = createDefaultTrack("source", "Drums", "#fff", "instrument");
    source.masterSendEnabled = false;
    source.sends = [{ destTrackId: "destination", level: .7, pan: -.2, enabled: true, preFader: true, phaseInvert: true, sourceChannel: 4, trimDB:-3 }];
    useDAWStore.setState({ tracks: [source, createDefaultTrack("destination", "Snare", "#fff", "bus")] });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    const created = new Set<string>();
    vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => { created.add(id!); return id!; });
    const replace = vi.spyOn(nativeBridge, "replaceTrackSends").mockImplementation(async (from, sends) => created.has(from) && sends.every(send => created.has(send.destTrackId)));
    const add = vi.spyOn(nativeBridge, "addTrackSend");
    const master = vi.spyOn(nativeBridge, "setTrackMasterSendEnabled").mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(replace).toHaveBeenCalledWith("source", source.sends);
    expect(add).not.toHaveBeenCalled();
    expect(master).toHaveBeenCalledWith("source", false);
    expect(useDAWStore.getState().tracks[0].sends).toEqual(source.sends);
  });

  it("round-trips send envelopes and binds them after native sends exist", async () => {
    const source = createDefaultTrack("source", "Source", "#fff", "audio");
    source.automationReadEnabled = true;
    source.automationEnabled = true;
    source.sends = [{ destTrackId: "destination", level: 0, pan: 0, enabled: false, preFader: true, phaseInvert: false }];
    source.automationLanes = [{ id: "send-lane", param: sendAutomationParamId("destination", "mute"),
      label: "Send: Return / Mute", points: [{ id: "point", time: 1, value: 0 }], visible: true, armed: false, readEnabled: true, mode: "read" }];
    useDAWStore.setState({ tracks: [source, createDefaultTrack("destination", "Return", "#fff", "bus")] });
    await useDAWStore.getState().saveProject();
    const saved = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(saved);
    const sendsCreated = new Set<string>();
    vi.spyOn(nativeBridge, "replaceTrackSends").mockImplementation(async id => { sendsCreated.add(id); return true; });
    const points = vi.spyOn(nativeBridge, "setAutomationPoints").mockImplementation(async (id, param) => {
      if (param.startsWith("send_")) expect(sendsCreated.has(id)).toBe(true);
      return true;
    });
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].automationLanes).toEqual(source.automationLanes);
    expect(points).toHaveBeenCalledWith("source", source.automationLanes[0].param, [{ time: 1, value: 0 }]);
  });

  it("round-trips optional master/monitor snapshots before binding their persistent envelopes", async () => {
    const param = "builtin_monitor_instance_fingerprint:gainDb";
    const stage = [fxSlot({ automationKey: "instance", name: "Gain", state: "state", bypassed: false })];
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue(stage);
    useDAWStore.setState({ masterAutomationReadEnabled: true, masterAutomationEnabled: true,
      masterAutomationLanes: [{ id: "stage", param, label: "Monitor Gain", points: [{ id: "p", time: 1, value: .4 }],
        visible: true, readEnabled: true, mode: "read", armed: false }] });
    await useDAWStore.getState().saveProject();
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json)).toMatchObject({ masterFXStageState: stage, monitorFXStageState: stage });
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    const restored = new Set<string>();
    vi.spyOn(nativeBridge, "setFXStageState").mockImplementation(async chain => { restored.add(chain); return true; });
    const points = vi.spyOn(nativeBridge, "setAutomationPoints").mockImplementation(async (_id, target, values) => {
      if (target === param && values.length) expect(restored.has("monitor")).toBe(true);
      return true;
    });
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(points).toHaveBeenCalledWith("master", param, [{ time: 1, value: .4 }]);
    expect(useDAWStore.getState().masterAutomationLanes[0].label).toBe("Monitor Gain");
  });

  it("leaves no sends when the complete restored configuration is rejected", async () => {
    const source = createDefaultTrack("source", "Drums", "#fff", "instrument");
    source.sends = [{ destTrackId: "destination", level: .7, pan: 0, enabled: true, preFader: false, phaseInvert: false, sourceChannel: 4 }];
    useDAWStore.setState({ tracks: [source, createDefaultTrack("destination", "Snare", "#fff", "bus")] });
    await useDAWStore.getState().saveProject();
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    vi.spyOn(nativeBridge, "addTrackSend").mockResolvedValue(0);
    vi.spyOn(nativeBridge, "replaceTrackSends").mockResolvedValue(false);
    const enabled = vi.spyOn(nativeBridge, "setTrackSendEnabled").mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(enabled).not.toHaveBeenCalledWith("source", 0, true);
    expect(useDAWStore.getState().tracks[0].sends).toEqual([]);
    expect(nativeBridge.addTrackSend).not.toHaveBeenCalled();
  });
  it("retains failed stage settings through Save/reopen and restores them when available", async () => {
    const stage = [fxSlot({ automationKey: "missing", pluginPath: "missing.vst3", state: "saved-state", bypassed: false })];
    const saved = { tracks: [], masterFXStageState: stage, monitorFXStageState: stage };
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    const restore = vi.spyOn(nativeBridge, "setFXStageState").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().unavailableFXStages).toEqual({ master: stage, monitor: stage });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const roundTrip = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(roundTrip).unavailableFXStages).toEqual({ master: stage, monitor: stage });
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(roundTrip);
    restore.mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).toHaveBeenLastCalledWith("monitor", stage);
    expect(useDAWStore.getState().unavailableFXStages).toEqual({});
  });
  it("retains complete legacy master chains and raw state when restoration fails", async () => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({tracks: [], masterFXPaths:["missing.vst3", "OpenStudio Gain Phase"], masterFXStates:["exact-vendor-state", "exact-builtin-state"]}));
    vi.spyOn(nativeBridge, "setFXStageState").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue([]);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    const pending = useDAWStore.getState().unavailableFXStages?.master;
    expect(pending).toMatchObject([{pluginPath:"missing.vst3",state:"exact-vendor-state",type:"plugin"}, {pluginPath:"OpenStudio Gain Phase",state:"exact-builtin-state",type:"builtin"}]);
    expect(new Set(pending?.map(slot => slot.automationKey)).size).toBe(2);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]).unavailableFXStages.master).toEqual(pending);
  });
  it.each(["input", "track"] as const)("retains rejected NAM %s state instead of losing it", async chain => {
    const track = useDAWStore.getState().tracks[0], state = "exact-rejected-NAM-state";
    const savedTrack = { ...track, [`${chain}FXPaths`]: ["OpenStudio NAM Rack"], [`${chain}FXStates`]: [state] };
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [savedTrack] }));
    vi.spyOn(nativeBridge, chain === "input" ? "addTrackInputFX" : "addTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, chain === "input" ? "removeTrackInputFX" : "removeTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(false);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].unavailableFX).toContainEqual(expect.objectContaining({chain,pluginPath:"OpenStudio NAM Rack",state}));
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]).tracks[0].unavailableFX).toContainEqual(expect.objectContaining({chain,state}));
  });
  it("recovers a stage without dropping new live slots, and undoes the saved recovery data", async () => {
    const missing = [fxSlot({ automationKey: "missing", pluginPath: "missing.vst3", state: "saved" })];
    const live = [fxSlot({ automationKey: "new", pluginPath: "new.vst3", state: "new" })];
    let native = live;
    useDAWStore.setState({ unavailableFXStages: { master: missing }, masterAutomationLanes: [{ id: "missing-lane", param: "plugin_master_missing_hash:0",
      points: [{ id: "p", time: 1, value: .4 }], visible: true, readEnabled: true, mode: "read", armed: false }] });
    vi.spyOn(nativeBridge, "getFXStageState").mockImplementation(async () => structuredClone(native));
    vi.spyOn(nativeBridge, "setFXStageState").mockImplementation(async (_chain, slots) => { native = slots; return true; });
    expect(await useDAWStore.getState().retryUnavailableFXStage("master")).toBe(true);
    expect(native).toEqual([...missing, ...live]);
    expect(useDAWStore.getState().unavailableFXStages?.master).toBeUndefined();
    useDAWStore.getState().undo();
    await vi.waitFor(() => expect(useDAWStore.getState().unavailableFXStages?.master).toEqual(missing));
    expect(native).toEqual(live);
    useDAWStore.getState().redo();
    await vi.waitFor(() => expect(useDAWStore.getState().unavailableFXStages?.master).toBeUndefined());
    expect(native).toEqual([...missing, ...live]);
  });

  it("saves sidechain slots and restores later-created source tracks after failed FX loads", async () => {
    useDAWStore.setState({ tracks: [createDefaultTrack("track", "Destination", "#fff", "audio"), createDefaultTrack("key", "Key", "#fff", "audio")] });
    vi.mocked(nativeBridge.getTrackFX).mockImplementation(async id => id === "track" ? [
      { index: 0, name: "Missing", pluginPath: "missing.vst3" },
      { index: 1, name: "Compressor", pluginPath: "OpenStudio Compressor" },
    ] as any : []);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("state");
    vi.spyOn(nativeBridge, "getSidechainSource").mockImplementation(async (_id, index) => index === 1 ? "key" : "");
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0].trackFXSidechains).toEqual(["", "key"]);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockImplementation(async () => JSON.stringify(saved));
    const created = new Set<string>();
    vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => { created.add(id!); return id!; });
    vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    const restore = vi.spyOn(nativeBridge, "setSidechainSource").mockImplementation(async (_id, _index, source) => created.has(source));
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).toHaveBeenCalledExactlyOnceWith("track", 0, "key");
    restore.mockClear(); delete saved.tracks[0].trackFXSidechains;
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).not.toHaveBeenCalled();
  });

  it("saves MIDI overlap policy and restores it before connecting hardware, with a legacy Raw default", async () => {
    useDAWStore.setState({ tracks: [{ ...useDAWStore.getState().tracks[0], midiOutputMergeKeys: true, midiOutputDevice: "mock-device" }] });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0].midiOutputMergeKeys).toBe(true);
    const calls: string[] = [];
    const restore = vi.spyOn(nativeBridge, "setTrackMIDIOutputMergeKeys").mockImplementation(async () => { calls.push("policy"); return true; });
    vi.spyOn(nativeBridge, "setTrackMIDIOutput").mockImplementation(async () => { calls.push("device"); return true; });
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockImplementation(async () => JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).toHaveBeenLastCalledWith("track", true);
    expect(useDAWStore.getState().tracks[0].midiOutputMergeKeys).toBe(true);
    expect(calls.indexOf("policy")).toBeLessThan(calls.indexOf("device"));
    delete saved.tracks[0].midiOutputMergeKeys;
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).toHaveBeenLastCalledWith("track", false);
    expect(!!useDAWStore.getState().tracks[0].midiOutputMergeKeys).toBe(false);
  });
  it("round-trips routing, folders, notes and takes and restores native sends after destinations", async () => {
    const clip = { id: "take", name: "Alternate", filePath: "", startTime: 0, duration: 1, offset: 0 };
    const fields = { stereoWidth: 150, masterSendEnabled: false, outputStartChannel: 2,
      outputChannelCount: 2, playbackOffsetMs: -12, phaseInverted: true, trackChannelCount: 4,
      notes: "Keep this note", waveformZoom: 2, parentFolderId: "bus", activeTakeIndex: 1,
      takes: [[clip]], recordSafe: true, spectralView: true,
      sends: [{ destTrackId: "bus", level: 0, pan: -0.25, enabled: false, preFader: true, phaseInvert: true }] };
    useDAWStore.setState({ tracks: [
      { ...createDefaultTrack("track", "Track"), ...fields } as any,
      { ...createDefaultTrack("bus", "Bus", undefined, "bus"), isFolder: true, folderCollapsed: true },
    ] });
    const addTrack = vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("ok");
    const replaceSends = vi.spyOn(nativeBridge, "replaceTrackSends").mockResolvedValue(true);
    const width = vi.spyOn(nativeBridge, "setTrackStereoWidth");
    const master = vi.spyOn(nativeBridge, "setTrackMasterSendEnabled");
    const offset = vi.spyOn(nativeBridge, "setTrackPlaybackOffset");
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0]).toMatchObject(fields);
    expect(saved.tracks[1]).toMatchObject({ isFolder: true, folderCollapsed: true });
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0]).toMatchObject(fields);
    expect(replaceSends.mock.invocationCallOrder[0]).toBeGreaterThan(addTrack.mock.invocationCallOrder[1]);
    expect(replaceSends).toHaveBeenCalledWith("track", expect.arrayContaining([expect.objectContaining(fields.sends[0])]));
    expect(width).toHaveBeenCalledWith("track", 150);
    expect(master).toHaveBeenCalledWith("track", false);
    expect(offset).toHaveBeenCalledWith("track", -12);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const resaved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[1][1]);
    expect(resaved.tracks[0]).toMatchObject(fields);
  });
  it("restores the channel layout before loading FX and keeps rejected sends dirty", async () => {
    const track = createDefaultTrack("source", "Source", "#fff", "audio");
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [
      { ...track, trackChannelCount: 4, trackFXPaths: ["OpenStudio EQ"], sends: [{ destTrackId: "bus" }] },
      createDefaultTrack("bus", "Return", "#fff", "bus"),
    ] }));
    const channels = vi.spyOn(nativeBridge, "setTrackChannelCount").mockResolvedValue(true);
    const fx = vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "replaceTrackSends").mockImplementation(async id => id !== "source");
    const toast = vi.spyOn(useDAWStore.getState(), "showToast");
    expect(await useDAWStore.getState().loadProject("C:/routing.osproj")).toBe(true);
    expect(channels).toHaveBeenCalledWith("source", 4);
    expect(channels.mock.invocationCallOrder[0]).toBeLessThan(fx.mock.invocationCallOrder[0]);
    expect(useDAWStore.getState().tracks[0].sends).toEqual([]);
    expect(useDAWStore.getState().isModified).toBe(true);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("routing"), "error");
  });
  it("restores legacy routing defaults without disabling the master", async () => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [{ id: "old", name: "Old" }] }));
    expect(await useDAWStore.getState().loadProject("C:/old.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0]).toMatchObject({ stereoWidth: 100, masterSendEnabled: true,
      playbackOffsetMs: 0, phaseInverted: false, outputStartChannel: 0, outputChannelCount: 2,
      activeTakeIndex: 0, trackChannelCount: 2 });
  });
  it("reports native routing rejection and keeps the document dirty", async () => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [createDefaultTrack("t", "Track")] }));
    vi.spyOn(nativeBridge, "setTrackStereoWidth").mockResolvedValue(false);
    const toast = vi.spyOn(useDAWStore.getState(), "showToast");
    await useDAWStore.getState().loadProject("C:/routing.osproj");
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("routing"), "error");
    expect(useDAWStore.getState().isModified).toBe(true);
  });
  it("clears dirty only for the document actually saved", async () => {
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(useDAWStore.getState().isModified).toBe(false);
  });
  it("round-trips Solo Safe and defaults older projects to disabled", async () => {
    useDAWStore.setState({ tracks: [{ ...useDAWStore.getState().tracks[0], soloSafe: true }] });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0].soloSafe).toBe(true);
    const restore = vi.spyOn(nativeBridge, "setTrackSoloSafe").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockImplementation(async () => JSON.stringify(saved));
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(useDAWStore.getState().tracks[0].soloSafe).toBe(true);
    expect(restore).toHaveBeenLastCalledWith("track", true);
    delete saved.tracks[0].soloSafe;
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(!!useDAWStore.getState().tracks[0].soloSafe).toBe(false);
    expect(restore).toHaveBeenLastCalledWith("track", false);
  });
  it("saves fresh input and track plugin state at the matching slot", async () => {
    vi.mocked(nativeBridge.getTrackInputFX).mockResolvedValue([
      { index: 0, name: "Input", pluginPath: "vendor-input.vst3" },
    ] as any);
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([
      { index: 0, name: "Delay", pluginPath: "OpenStudio Delay" },
      { index: 1, name: "Vendor", pluginPath: "vendor.vst3" },
    ] as any);
    const states = vi.spyOn(nativeBridge, "getPluginState").mockImplementation(async (_track, slot, input) =>
      input ? "input-knob-0.8" : [`delay-mix-0.37`, "vendor-gain-0.6"][slot]);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.tracks[0].inputFXStates).toEqual(["input-knob-0.8"]);
    expect(saved.tracks[0].trackFXPaths).toEqual(["OpenStudio Delay", "vendor.vst3"]);
    expect(saved.tracks[0].trackFXStates).toEqual(["delay-mix-0.37", "vendor-gain-0.6"]);
    expect(states).toHaveBeenCalledTimes(3);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify(saved));
    vi.spyOn(nativeBridge, "addTrackInputFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(true);
    const restore = vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(restore).toHaveBeenCalledWith("track", 0, true, "input-knob-0.8");
    expect(restore).toHaveBeenCalledWith("track", 0, false, "delay-mix-0.37");
    expect(restore).toHaveBeenCalledWith("track", 1, false, "vendor-gain-0.6");
  });
  it("refuses to shift saved state onto the next plugin when identity is missing", async () => {
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([
      { index: 0, name: "Unknown" }, { index: 1, name: "Delay", pluginPath: "OpenStudio Delay" },
    ] as any);
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(useDAWStore.getState().isModified).toBe(true);
  });
  it("keeps failed FX envelopes inert and rebinds later restored FX indices", async () => {
    const track = useDAWStore.getState().tracks[0];
    const lane = (index: number) => ({id: `lane${index}`, param: `plugin_track_${index}_0`, label: `FX ${index}`, points: [{id:"p",time:0,value:.4}],
      visible:true, readEnabled:true, mode:"read", armed:false});
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks:[{...track,
      trackFXPaths:["missing.vst3","present.vst3"], automationLanes:[lane(0),lane(1)],
      automationSafeParams:["plugin_track_0_0","plugin_track_1_0"]}] }));
    vi.spyOn(nativeBridge, "addTrackFX").mockImplementation(async (_id, path) => path === "present.vst3");
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    const loaded = useDAWStore.getState().tracks[0];
    expect(loaded.automationLanes[0]).toMatchObject({unavailableParameter:{param:"plugin_track_0_0",pluginPath:"missing.vst3"}});
    expect(loaded.automationLanes[0].param).toMatch(/^unavailable:/);
    expect(loaded.automationLanes[1].param).toBe("plugin_track_0_0");
    expect(loaded.automationSafeParams).toEqual(["plugin_track_0_0"]);
  });
  it("keeps two instances and their automation distinct when Safe Mode reuses an offline FX index", async () => {
    const state = useDAWStore.getState, path = "C:/session.osproj", pluginPath = "vendor.vst3";
    const lane = (id: string, index: number, value: number) => ({
      id, param: `plugin_track_${index}_0` as const, points: [{ id: id + "-point", time: 0, value }],
      visible: true, readEnabled: true, mode: "read" as const, armed: false,
    });
    // The preceding processor was removed while this second slot was offline.
    const key = "track:1:vendor.vst3", original = lane("original", 1, .2);
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({
      tracks: [{ ...state().tracks[0],
        unavailableFX: [{ key, chain: "track", pluginPath, originalIndex: 1, state: "original-patch" }],
        automationLanes: [{ ...original, param: `unavailable:${original.param}:${pluginPath}`,
          unavailableParameter: { param: original.param, pluginPath, fxKey: key } }],
      }],
    }));
    const add = vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(false);
    const restore = vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 0, name: "Gain", min: 0, max: 1, value: .5, text: "" }]);
    const save = async () => {
      expect(await state().saveProject()).toBe(true);
      load.mockResolvedValue(vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0][1]);
    };
    expect(await state().loadProject(path)).toBe(true);
    expect(state().tracks[0].unavailableFX).toMatchObject([{ originalIndex: 0, state: "original-patch" }]);

    // A fresh instance now occupies the live chain. The old patch is still offline.
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([{ index: 0, name: "Vendor", pluginPath, type: "plugin" }]);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("fresh-patch");
    state().updateTrack("track", { trackFxCount: 1, automationLanes: [...state().tracks[0].automationLanes, lane("fresh", 0, .8)] });
    await save();
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([]);
    expect(await state().loadProject(path, { bypassFX: true })).toBe(true);
    const { unavailableFX: slots, automationLanes } = state().tracks[0];
    expect(slots).toMatchObject([{ state: "original-patch" }, { state: "fresh-patch" }]);
    expect(slots![0].key).not.toBe(slots![1].key);
    expect(automationLanes).toMatchObject([
      { id: "original", unavailableParameter: { fxKey: slots![0].key } },
      { id: "fresh", unavailableParameter: { fxKey: slots![1].key } },
    ]);

    await save();
    add.mockResolvedValue(true);
    expect(await state().loadProject(path)).toBe(true);
    expect(restore).toHaveBeenCalledWith("track", 0, false, "original-patch");
    expect(restore).toHaveBeenCalledWith("track", 1, false, "fresh-patch");
    expect(state().tracks[0].automationLanes).toMatchObject([
      { id: "original", param: "plugin_track_0_0", points: [{ value: .2 }] },
      { id: "fresh", param: "plugin_track_1_0", points: [{ value: .8 }] },
    ]);
  });
  it("refuses to overwrite a project or recovery copy with duplicate offline FX keys", async () => {
    const state = useDAWStore.getState;
    const slot = { key: "track:1:vendor.vst3", chain: "track" as const, pluginPath: "vendor.vst3", pluginType: "plugin" };
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], unavailableFX: [
      { ...slot, originalIndex: 0, state: "original-patch" },
      { ...slot, originalIndex: 1, state: "fresh-patch" },
    ] }] });
    expect(await state().saveProject()).toBe(false);
    expect(await state().saveProject(false, true)).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(state().isModified).toBe(true);
  });
  it("saves JSFX host types and restores scripts through their script loader", async () => {
    vi.mocked(nativeBridge.getTrackFX).mockResolvedValue([{index:0,name:"Script",type:"jsfx",pluginPath:"C:/script.jsfx"}] as any);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("script-state");
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1];
    expect(JSON.parse(json).tracks[0].trackFXTypes).toEqual(["jsfx"]);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(json);
    const load = vi.spyOn(nativeBridge, "addTrackJSFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(load).toHaveBeenCalledWith("track", "C:/script.jsfx", false);
  });
  it("loads the added utility effects through the built-in loader in both chains", async () => {
    const track = useDAWStore.getState().tracks[0], paths=["OpenStudio Preamp","OpenStudio Graphic EQ","OpenStudio Gain Phase"];
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(JSON.stringify({tracks:[{...track,inputFXPaths:paths,trackFXPaths:paths}]}));
    const add=vi.spyOn(nativeBridge,"addTrackBuiltInFX").mockResolvedValue(true);
    const vendor=vi.spyOn(nativeBridge,"addTrackFX").mockResolvedValue(false);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    for(const path of paths)for(const input of [false,true])expect(add).toHaveBeenCalledWith("track",path,input);
    expect(vendor).not.toHaveBeenCalled();
    expect(useDAWStore.getState().tracks[0]).toMatchObject({trackFXPaths:paths});
  });
  it("does not save an instrument with silently discarded state after a bridge failure", async () => {
    useDAWStore.setState({ tracks: [{ ...useDAWStore.getState().tracks[0], instrumentPlugin: "Kontakt" }] });
    vi.spyOn(nativeBridge, "getInstrumentState").mockRejectedValue(new Error("state unavailable"));
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it.each(["missing", "safe mode", "rejected state"] as const)("preserves an unavailable instrument through Save As and reopen (%s)", async reason => {
    const state = useDAWStore.getState;
    const instrumentPlugin = "AudioUnit:instrument/aumu,Demo,Test";
    const source = { ...createDefaultTrack("track", "Keys", "#fff", "instrument"), instrumentPlugin,
      instrumentState: "original-patch", instrumentPrecisionOverride: "float32" };
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [source] }));
    const add = vi.spyOn(nativeBridge, "loadInstrument").mockResolvedValue(reason === "rejected state");
    const set = vi.spyOn(nativeBridge, "setInstrumentState").mockResolvedValue(false);
    const remove = vi.spyOn(nativeBridge, "removeInstrument").mockResolvedValue(true);
    const capture = vi.spyOn(nativeBridge, "getInstrumentState").mockResolvedValue("factory default");
    const precision = vi.spyOn(nativeBridge, "setInstrumentPrecisionOverride").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:/copy.osproj");
    expect(await state().loadProject("C:/old.osproj", { bypassFX: reason === "safe mode" })).toBe(true);
    expect(add).toHaveBeenCalledTimes(reason === "safe mode" ? 0 : 1);
    expect(remove).toHaveBeenCalledTimes(reason === "rejected state" ? 1 : 0);
    expect(state().tracks[0].instrumentPlugin).toBeUndefined();
    expect(state().tracks[0].type).toBe("midi");
    expect(await state().saveProject(true)).toBe(true);
    expect(capture).not.toHaveBeenCalled();
    const [path, json] = vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0];
    expect(path).toBe("C:/copy.osproj");
    const saved = JSON.parse(json).tracks[0];
    expect(saved).toMatchObject({ type: "instrument", instrumentPlugin, instrumentState: source.instrumentState, instrumentPrecisionOverride: "float32" });
    expect(saved).not.toHaveProperty("unavailableInstrument");
    add.mockResolvedValue(true); set.mockClear().mockResolvedValue(true); load.mockResolvedValue(json);
    expect(await state().loadProject("C:/copy.osproj")).toBe(true);
    expect(state().tracks[0].instrumentPlugin).toBe(instrumentPlugin);
    expect(set).toHaveBeenCalledExactlyOnceWith("track", source.instrumentState);
    expect(precision).toHaveBeenCalledWith("track", "float32");
  });
  it("protects missing instrument controls and honors deliberate replacement, Undo and Redo", async () => {
    const state = useDAWStore.getState;
    const param = "plugin_instrument_0_5", contract = { param, metadata: { name: "Cutoff", hostParamId: "filter" } };
    const source = { ...createDefaultTrack("track", "Keys", "#fff", "instrument"),
      instrumentPlugin: "absent.vst3", instrumentState: "old patch", automationSafeParams: [param], automationSafeParameters: [contract] };
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [source] }));
    vi.spyOn(nativeBridge, "loadInstrument").mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getInstrumentState").mockResolvedValue("new patch");
    vi.spyOn(nativeBridge, "removeInstrument").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([]);
    expect(await state().loadProject("C:/old.osproj")).toBe(true);
    expect(state().tracks[0].automationSafeParams).toEqual([]);
    const save = async () => {
      expect(await state().saveProject()).toBe(true);
      return JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0][1]).tracks[0];
    };
    const before = { instrumentPlugin: source.instrumentPlugin, instrumentState: "old patch", automationSafeParams: [param], automationSafeParameters: [contract] };
    const after = { instrumentPlugin: "new.vst3", instrumentState: "new patch", automationSafeParams: [] };
    expect(await save()).toMatchObject(before);
    expect(await state().loadInstrumentWithUndo("track", "new.vst3")).toBe(true);
    expect(await save()).toMatchObject(after);
    await commandManager.undo(); await commandManager.whenIdle();
    expect(await save()).toMatchObject(before);
    await commandManager.redo(); await commandManager.whenIdle();
    expect(await save()).toMatchObject(after);
  });
  it.each(["input", "track"] as const)("keeps bypass and precision attached to the right %s FX across missing-slot restoration", async chain => {
    const input = chain === "input", state = useDAWStore.getState;
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [{ ...state().tracks[0],
      [chain + "FXPaths"]: ["missing.vst3", "live.vst3"], [chain + "FXBypassed"]: [true, false], [chain + "FXForceFloat"]: [false, true] }] }));
    const add = vi.spyOn(nativeBridge, input ? "addTrackInputFX" : "addTrackFX").mockImplementation(async (_id, path) => path === "live.vst3");
    const bypass = vi.spyOn(nativeBridge, input ? "bypassTrackInputFX" : "bypassTrackFX").mockResolvedValue(true);
    const precision = vi.spyOn(nativeBridge, "setTrackPluginPrecisionOverride").mockResolvedValue(true);
    expect(await state().loadProject("C:/session.osproj")).toBe(true);
    expect(bypass).not.toHaveBeenCalled();
    expect(precision).toHaveBeenCalledExactlyOnceWith("track", 0, input, "float32");
    vi.mocked(input ? nativeBridge.getTrackInputFX : nativeBridge.getTrackFX).mockResolvedValue([
      { index: 0, name: "Live", pluginPath: "live.vst3", type: "plugin", precisionOverride: "float32" }]);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("");
    expect(await state().saveProject()).toBe(true);
    load.mockResolvedValue(vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0][1]);
    precision.mockClear(); add.mockResolvedValue(true);
    expect(await state().loadProject("C:/session.osproj")).toBe(true);
    expect(bypass).toHaveBeenCalledExactlyOnceWith("track", 0, true);
    expect(precision).toHaveBeenCalledExactlyOnceWith("track", 1, input, "float32");
  });
  it("reports rejected third-party state instead of claiming a clean load", async () => {
    const track = useDAWStore.getState().tracks[0];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({
      tracks: [{ ...track, trackFXPaths: ["vendor.vst3"], trackFXStates: ["saved-knobs"] }],
    }));
    vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "removeTrackFX").mockResolvedValue(true);
    const toast = vi.spyOn(useDAWStore.getState(), "showToast");
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("vendor.vst3 state could not be restored"), "error");
    expect(useDAWStore.getState().tracks[0].unavailableFX?.[0]).toMatchObject({ pluginPath: "vendor.vst3", state: "saved-knobs" });
  });
  it("preserves offline NAM identities without offering relink to a different processor", async () => {
    const state = useDAWStore.getState;
    const rack = "OpenStudio NAM Rack";
    const assets = ["input", "track", "master"].map(chain => ({
      trackId: chain === "master" ? "" : "track", chain, fxIndex: 0, slot: "amp", path: "D:/" + chain + ".nam",
      license: "original", checksum: "02".repeat(32), pluginName: rack,
    }));
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({
      tracks: [{ ...state().tracks[0], inputFXPaths: [rack], trackFXPaths: [rack], inputFXStates: ["input"], trackFXStates: ["track"] }],
      masterFXPaths: [rack], masterFXStates: ["master"], namAssets: assets,
    }));
    vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "getBuiltInPluginState").mockResolvedValue(null as never);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setFXStageState").mockResolvedValue(true);
    expect(await state().loadProject("C:/old.osproj", { bypassFX: true })).toBe(true);
    expect(state().missingMediaFiles).toEqual([]);
    expect(await state().saveProject()).toBe(true);
    const saved = vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0][1];
    expect(JSON.parse(saved).namAssets).toEqual(assets.map(asset => expect.objectContaining({ ...asset, retainedFXKey: expect.any(String) })));
    load.mockResolvedValue(saved);
    expect(await state().loadProject("C:/new.osproj")).toBe(true);
    for (const asset of assets) expect(state().missingMediaFiles.find(file => file.path === asset.path)?.namTargets)
      .toEqual([expect.objectContaining(asset)]);
  });
  it.each(["input", "track"] as const)("keeps %s MIDI Learn targets attached across missing-FX compression and repeated save/reopen", async chain => {
    const track = useDAWStore.getState().tracks[0], input = chain === "input";
    const missing = { ccNumber: 1, trackId: "track", chainType: chain, pluginIndex: 0, paramIndex: 0 };
    const live = { ccNumber: 2, trackId: "track", chainType: chain, pluginIndex: 1, paramIndex: 0, builtIn: true, paramId: "gain" };
    const load = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [{ ...track,
      [input ? "inputFXPaths" : "trackFXPaths"]: ["missing.vst3", "OpenStudio Gain Phase"] }], midiLearnMappings: [missing, live] }));
    vi.spyOn(nativeBridge, input ? "addTrackInputFX" : "addTrackFX").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getPluginParameters").mockResolvedValue([{ index: 0, name: "Gain", builtIn: true, paramId: "gain", min: -60, max: 24, value: .5, text: "" }]);
    const publish = vi.spyOn(nativeBridge, "setMIDILearnMappings").mockResolvedValue(true);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(publish.mock.calls.slice(-1)[0]?.[0]).toEqual([expect.objectContaining({ ...live, pluginIndex: 0 })]);
    expect(useDAWStore.getState().tracks[0].unavailableFX?.[0]).toMatchObject({ midiLearnMappings: [missing] });
    vi.mocked(nativeBridge.getMIDILearnMappings).mockResolvedValue([{ ...live, pluginIndex: 0 }]);
    vi.mocked(input ? nativeBridge.getTrackInputFX : nativeBridge.getTrackFX).mockResolvedValue([{ index: 0, name: "Gain Phase", pluginPath: "OpenStudio Gain Phase", type: "builtin" }]);
    vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue("");
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const json = vi.mocked(nativeBridge.saveProjectToFile).mock.calls.slice(-1)[0][1];
    expect(JSON.parse(json).midiLearnMappings[0]).toMatchObject({ pluginIndex: 0, metadata: { name: "Gain", paramId: "gain" } });
    load.mockResolvedValue(json);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(true);
    expect(publish.mock.calls.slice(-1)[0]?.[0]).toEqual([expect.objectContaining({ ...live, pluginIndex: 0 })]);
    expect(useDAWStore.getState().tracks[0].unavailableFX?.[0].midiLearnMappings).toEqual([missing]);
  });
  it("fails closed when rejected plugin recovery cannot be rolled back", async () => {
    const track = useDAWStore.getState().tracks[0];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: [{ ...track, trackFXPaths: ["vendor.vst3"], trackFXStates: ["saved-knobs"] }] }));
    vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(false);
    vi.spyOn(nativeBridge, "removeTrackFX").mockResolvedValue(false);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(false);
    expect(useDAWStore.getState().projectRestoreError).toContain("Could not roll back");
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("retains the last project file when the MIDI Learn snapshot fails", async () => {
    vi.mocked(nativeBridge.getMIDILearnMappings).mockRejectedValue(new Error("CC snapshot unavailable"));
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(useDAWStore.getState().isModified).toBe(true);
  });
  it.each([false, new Error("CC restore unavailable")])("blocks saving an incomplete MIDI Learn restoration (%s)", async failure => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({ tracks: useDAWStore.getState().tracks }));
    const publish = vi.spyOn(nativeBridge, "setMIDILearnMappings");
    if (failure instanceof Error) publish.mockRejectedValue(failure);
    else publish.mockResolvedValue(failure);
    expect(await useDAWStore.getState().loadProject("C:/session.osproj")).toBe(false);
    expect(useDAWStore.getState().projectRestoreError).toContain("MIDI Learn restoration failed");
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("persists a named mixer snapshot in the project payload", async () => {
    useDAWStore.getState().saveMixerSnapshot("Field mix");
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved.mixerSnapshots).toEqual(useDAWStore.getState().mixerSnapshots);
    expect(saved.mixerSnapshots[0].name).toBe("Field mix");
  });
  it("never persists click-only playback or its pending/error state", async () => {
    useDAWStore.setState({ metronomePracticeEnabled: true, metronomePracticePending: true,
      metronomePracticeError: "runtime only" });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    const saved = JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]);
    expect(saved).not.toHaveProperty("metronomePracticeEnabled");
    expect(saved).not.toHaveProperty("metronomePracticePending");
    expect(saved).not.toHaveProperty("metronomePracticeError");
  });
  it("stops click-only playback before native project teardown", async () => {
    const stopPractice = vi.spyOn(nativeBridge, "setMetronomePracticeEnabled").mockResolvedValue(true);
    const closeEditors = vi.spyOn(nativeBridge, "closeAllPluginWindows").mockResolvedValue(true);
    useDAWStore.setState({ tracks: [], metronomePracticeEnabled: true });
    expect(await useDAWStore.getState().newProject()).toBe(true);
    expect(stopPractice).toHaveBeenCalledWith(false);
    expect(stopPractice.mock.invocationCallOrder[0]).toBeLessThan(closeEditors.mock.invocationCallOrder[0]);
    expect(useDAWStore.getState().metronomePracticeEnabled).toBe(false);
  });
  it("does not hide a failed practice stop by resetting the project UI", async () => {
    vi.spyOn(nativeBridge, "setMetronomePracticeEnabled").mockResolvedValue(false);
    const closeEditors = vi.spyOn(nativeBridge, "closeAllPluginWindows");
    useDAWStore.setState({ metronomePracticeEnabled: true });
    const tracks = useDAWStore.getState().tracks;
    expect(await useDAWStore.getState().newProject()).toBe(false);
    expect(closeEditors).not.toHaveBeenCalled();
    expect(useDAWStore.getState().tracks).toBe(tracks);
    expect(useDAWStore.getState().metronomePracticeEnabled).toBe(true);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
  });
  it.each(["new", "open"])("blocks writes to a partially removed document during %s and after a rejected removal", async operation => {
    const state = useDAWStore.getState;
    const original = [...state().tracks, createDefaultTrack("other", "Other", "#fff", "audio")];
    useDAWStore.setState({ tracks: original, isModified: false });
    const read = vi.spyOn(nativeBridge, "loadProjectFromFile")
      .mockResolvedValue(JSON.stringify({ projectName: "Restored", tracks: original }));
    const dismiss = vi.spyOn(nativeBridge, "dismissProjectRecovery").mockResolvedValue(true);
    const paused = deferred(), resume = deferred();
    const remove = vi.spyOn(nativeBridge, "removeTrack").mockResolvedValueOnce(true)
      .mockImplementationOnce(() => { paused.resolve(true); return resume.promise; })
      .mockResolvedValue(true);
    const replacing = operation === "open" ? state().loadProject("C:/next.osproj") : state().newProject();
    await paused.promise;
    const during = await state().saveProject();
    const backup = await state().saveProject(false, true);
    resume.resolve(false);
    expect(await replacing).toBe(false);
    expect(remove.mock.calls.map(([id]) => id)).toEqual(["other", "track"]);
    expect(during).toBe(false);
    expect(backup).toBe(false);
    expect(state()).toMatchObject({ isProjectLoading: false, projectPath: "C:/session.osproj" });
    expect(state().projectRestoreError).toMatch(/reopen/i);
    expect(await state().saveProject()).toBe(false);
    expect(await state().saveProject(false, true)).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();

    expect(await state().loadProject("C:/session.osproj")).toBe(true);
    expect(read).toHaveBeenLastCalledWith("C:/session.osproj");
    expect(state().projectRestoreError).toBe("");
    expect(await state().saveProject()).toBe(true);
    expect(JSON.parse(vi.mocked(nativeBridge.saveProjectToFile).mock.calls[0][1]).tracks).toHaveLength(2);
  });
  it("blocks a partial reset when the native removal throws and releases the loading indicator", async () => {
    const state = useDAWStore.getState;
    vi.spyOn(nativeBridge, "removeTrack").mockRejectedValueOnce(new Error("Bridge disconnected"));
    expect(await state().newProject()).toBe(false);
    expect(state().projectRestoreError).toMatch(/Bridge disconnected/);
    expect(state().isProjectLoading).toBe(false);
    expect(await state().saveProject()).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("retains edits received while stopping playback before graph removal", async () => {
    const state = useDAWStore.getState;
    const remove = vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setMetronomePracticeEnabled").mockImplementationOnce(async () => {
      state().setProjectAuthor("Late edit");
      return true;
    });
    expect(await state().newProject()).toBe(false);
    expect(remove).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ projectAuthor: "Late edit", projectRestoreError: "", isModified: true });
    expect(await state().saveProject()).toBe(true);
  });
  it("does not lose edits made while the file write is pending", async () => {
    const pending = deferred();
    vi.mocked(nativeBridge.saveProjectToFile).mockReturnValue(pending.promise);
    const saved = useDAWStore.getState().saveProject();
    await flush();
    useDAWStore.setState({ projectName: "Newer edit", isModified: true });
    pending.resolve(true);
    expect(await saved).toBe(true);
    expect(useDAWStore.getState().isModified).toBe(true);
    expect(useDAWStore.getState().projectName).toBe("Newer edit");
  });
  it("tracks native/plugin dirty notifications even when the dirty flag was already true", async () => {
    const pending = deferred();
    vi.mocked(nativeBridge.saveProjectToFile).mockReturnValue(pending.promise);
    const saved = useDAWStore.getState().saveProject();
    await flush();
    useDAWStore.getState().setModified(true);
    pending.resolve(true);
    await saved;
    expect(useDAWStore.getState().isModified).toBe(true);
  });
  it("a backup does not overwrite explicit save state or clear dirty", async () => {
    await useDAWStore.getState().saveProject(false, true);
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/session.osproj", expect.any(String), true, 3, expect.stringMatching(/^[a-f0-9]{32}$/));
    expect(useDAWStore.getState().isModified).toBe(true);
    expect(useDAWStore.getState().projectPath).toBe("C:/session.osproj");
  });
  it("creates new versions exclusively and keeps the original target when a version name is occupied", async () => {
    const state = useDAWStore.getState;
    const toast = vi.spyOn(state(), "showToast");
    const lookup = vi.spyOn(nativeBridge, "findProjectPathConflict");
    const write = vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValueOnce(false);
    expect(await state().saveNewVersion()).toBe(false);
    expect(write).toHaveBeenCalledWith("C:/session_v2.osproj", expect.any(String), false, 3,
      expect.any(String), { createOnly: true });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Save As"), "error");
    expect(state()).toMatchObject({ projectPath: "C:/session.osproj", isModified: true });
    expect(await state().saveProject()).toBe(true);
    expect(write).toHaveBeenLastCalledWith("C:/session.osproj", expect.any(String), false, 3, expect.any(String));
    expect(lookup).not.toHaveBeenCalled();
  });
  it("uses the normal save dialog when Save New Version has no source file", async () => {
    useDAWStore.setState({ projectPath: null });
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:/chosen.osproj");
    expect(await useDAWStore.getState().saveNewVersion()).toBe(true);
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/chosen.osproj", expect.any(String),
      false, 3, expect.any(String));
  });
  it("increments long numeric version suffixes without rounding back to the source", async () => {
    useDAWStore.setState({ projectPath: "C:/session_v9007199254740992.osproj" });
    expect(await useDAWStore.getState().saveNewVersion()).toBe(true);
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/session_v9007199254740993.osproj",
      expect.any(String), false, 3, expect.any(String), { createOnly: true });
  });
  it("never opens a save dialog for an untitled timer backup", async () => {
    const dialog = vi.spyOn(nativeBridge, "showSaveDialog");
    useDAWStore.setState({ projectPath: "" });
    expect(await useDAWStore.getState().saveProject(false, true)).toBe(true);
    expect(dialog).not.toHaveBeenCalled();
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("", expect.any(String), true, 3, expect.stringMatching(/^[a-f0-9]{32}$/));
  });
  it("serializes overlapping saves and snapshots the latest state for the queued save", async () => {
    const pending = deferred();
    vi.mocked(nativeBridge.saveProjectToFile).mockReturnValueOnce(pending.promise);
    const first = useDAWStore.getState().saveProject();
    await flush();
    useDAWStore.setState({ projectName: "After" });
    const second = useDAWStore.getState().saveProject();
    await flush();
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledTimes(1);
    pending.resolve(true);
    await first; await second;
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(nativeBridge.saveProjectToFile).mock.calls;
    expect(JSON.parse(calls[0][1]).projectName).toBe("Before");
    expect(JSON.parse(calls[1][1]).projectName).toBe("After");
  });
  it("a late save cannot change the identity/dirty state of a newly opened project", async () => {
    const pending = deferred();
    vi.mocked(nativeBridge.saveProjectToFile).mockReturnValue(pending.promise);
    const saved = useDAWStore.getState().saveProject();
    await flush();
    advanceProjectEpoch();
    useDAWStore.setState({ projectPath: "C:/new.osproj", projectName: "New", isModified: true });
    pending.resolve(true);
    expect(await saved).toBe(false);
    expect(useDAWStore.getState().projectPath).toBe("C:/new.osproj");
    expect(useDAWStore.getState().isModified).toBe(true);
  });
  it("keeps new edits while an ordinary Open reads the replacement", async () => {
    useDAWStore.setState({ isModified: false });
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockImplementationOnce(async () => {
      useDAWStore.setState({ projectName: "Newer edit", isModified: true });
      return JSON.stringify({ projectName: "Incoming", tracks: [] });
    });
    const remove = vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
    expect(await useDAWStore.getState().requestOpenProject("C:/incoming.osproj")).toBe(false);
    expect(remove).not.toHaveBeenCalled();
    expect(useDAWStore.getState()).toMatchObject({
      projectName: "Newer edit", projectPath: "C:/session.osproj", isModified: true, isProjectLoading: false,
    });
    expect(await useDAWStore.getState().saveProject()).toBe(true);
  });
  it("keeps the current project saveable after a malformed replacement fails validation", async () => {
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValueOnce("{invalid}");
    expect(await useDAWStore.getState().loadProject("C:/broken.osproj")).toBe(false);
    expect(await useDAWStore.getState().saveProject()).toBe(true);
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/session.osproj", expect.any(String), false,
      expect.any(Number), expect.any(String));
  });
  it("cancels a project reset before touching the launcher when preview cleanup receives another edit", async () => {
    const state = useDAWStore.getState;
    vi.spyOn(state(), "cancelAutomationPreview").mockImplementationOnce(async () => {
      state().setModified(true);
      return true;
    });
    const reset = vi.spyOn(nativeBridge, "resetClipLauncher").mockResolvedValue(true);
    const remove = vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
    expect(await state().newProject()).toBe(false);
    expect(reset).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(state().projectPath).toBe("C:/session.osproj");
    expect(await state().saveProject()).toBe(true);
  });
  it("reports write failure without clearing dirty", async () => {
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValue(false);
    expect(await useDAWStore.getState().saveProject()).toBe(false);
    expect(useDAWStore.getState().isModified).toBe(true);
  });
});

function fxSlot(values: Partial<FXStageSlotState> & Pick<FXStageSlotState, "automationKey">): FXStageSlotState {
  return { name: "Vendor", type: "plugin", pluginPath: "vendor.vst3", pluginFormat: "VST3", state: "opaque", bypassed: false, forceFloat: false, ...values };
}

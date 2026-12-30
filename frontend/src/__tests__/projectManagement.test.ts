import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultTrack,
  getTrackYPositions,
  useDAWStore,
  type AudioClip,
  type Track,
} from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import {
  projectMediaInventory,
  relinkMediaDocument,
  restoreCollectedMediaDocument,
  trackMatchesSearch,
} from "../utils/projectMedia";
import {
  compFingerprint,
  compIsCurrent,
  createTakeComp,
  materializeTakeComp,
} from "../utils/takeComp";
import { createWarpedClip, warpIsCurrent } from "../utils/audioWarp";
import { createLauncherDocument, resizeLauncher } from "../utils/clipLauncher";
import { preparePhoneMix } from "../services/phoneExport";
import { advanceProjectEpoch } from "../utils/projectLifetime";

const initial = useDAWStore.getState();
const clip = (id = "a", path = "C:/original.wav"): AudioClip => ({
  id,
  name: id,
  filePath: path,
  startTime: 0,
  duration: 2,
  offset: 1,
  sampleRate: 48000,
  volumeDB: 0,
  fadeIn: 0,
  fadeOut: 0,
  color: "#fff",
});
const state = () => useDAWStore.getState();
const undo = async () => {
  commandManager.undo();
  return commandManager.whenIdle();
};
const redo = async () => {
  commandManager.redo();
  return commandManager.whenIdle();
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({
    ...initial,
    tracks: [{ ...createDefaultTrack("a", "Vocal"), clips: [clip()] }],
    globalLocked: false,
    isProjectLoading: false,
    projectRestoreError: "",
    isModified: false,
    clipLauncher: createLauncherDocument(),
    transport: { ...initial.transport, isPlaying: false, isRecording: false },
    syncClipsWithBackend: vi.fn(async () => {}),
    closePitchEditor: vi.fn(),
    closeAudioWarpEditor: vi.fn(),
    showToast: vi.fn(),
  });
  vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "probeMediaFile").mockResolvedValue({
    filePath: "D:/new.wav",
    duration: 60,
    sampleRate: 44100,
    numChannels: 2,
    format: "wav",
  });
  vi.spyOn(nativeBridge, "clearTrackSamplerSample").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackSamplerSample").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setMetronomeClickSound").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setMetronomeAccentSound").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setClipLauncherQuantize").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "configureClipLauncher").mockResolvedValue({
    success: true,
  });
});
afterEach(async () => {
  await commandManager.whenIdle();
  vi.restoreAllMocks();
  commandManager.clear();
  useDAWStore.setState(initial);
});

describe("shared project media inventory", () => {
  it("includes retained sources, hidden takes, freeze, sampler, metronome and launcher without opaque plugin strings", () => {
    const track = {
      ...state().tracks[0],
      clips: [
        {
          ...clip(),
          takes: [clip("alternate", "C:/take.wav")],
          originalFilePath: "C:/source.wav",
          pitchCorrectionSourceFilePath: "C:/pitch.wav",
        },
      ],
      takes: [[clip("lane", "C:/lane.wav")]],
      frozenOriginalClips: [clip("frozen", "C:/frozen.wav")],
      freezeFilePath: "C:/freeze.wav",
      samplerSamplePath: "C:/sample.sf2",
    };
    const launcher = resizeLauncher(createLauncherDocument(), 1, 1);
    launcher.slots[0][0] = {
      id: "slot",
      clip: clip("launch", "C:/launch.wav"),
      mode: "loop",
      follow: "none",
      followBeats: 4,
    };
    const inventory = projectMediaInventory({
      ...state(),
      tracks: [track],
      clipLauncher: launcher,
      metronomeClickPath: "C:/click.wav",
      metronomeAccentPath: "builtin:click",
    });
    expect(inventory.map((item) => item.name).sort()).toEqual(
      [
        "original.wav",
        "take.wav",
        "source.wav",
        "pitch.wav",
        "lane.wav",
        "frozen.wav",
        "freeze.wav",
        "sample.sf2",
        "launch.wav",
        "click.wav",
      ].sort(),
    );
    expect(
      inventory.find((item) => item.name === "take.wav")?.uses[0],
    ).toMatchObject({ trackId: "a", clipId: "alternate", requiredEnd: 3 });
  });
  it("deduplicates Windows aliases and preserves POSIX case identity", () => {
    const doc = {
      ...state(),
      tracks: [
        {
          ...state().tracks[0],
          clips: [
            clip("a", "C:/Folder/One.wav"),
            clip("b", "c:\\folder\\one.wav"),
            clip("c", "/media/One.wav"),
            clip("d", "/media/one.wav"),
          ],
        },
      ],
    };
    const items = projectMediaInventory(doc);
    expect(items).toHaveLength(3);
    expect(
      items.find((item) => item.key === "c:/folder/one.wav")?.uses,
    ).toHaveLength(2);
  });
  it("swaps source paths in parallel and preserves source-window timing", () => {
    const doc = {
      ...state(),
      tracks: [
        {
          ...state().tracks[0],
          clips: [clip("a", "C:/a.wav"), clip("b", "C:/b.wav")],
        },
      ],
    };
    const result = relinkMediaDocument(doc, [
      { originalPath: "C:/a.wav", newPath: "C:/b.wav", sampleRate: 32000 },
      { originalPath: "C:/b.wav", newPath: "C:/a.wav", sampleRate: 44100 },
    ]);
    expect(
      result.tracks[0].clips.map((item) => [
        item.filePath,
        item.sampleRate,
        item.offset,
        item.duration,
      ]),
    ).toEqual([
      ["C:/b.wav", 32000, 1, 2],
      ["C:/a.wav", 44100, 1, 2],
    ]);
    expect(doc.tracks[0].clips[0].filePath).toBe("C:/a.wav");
  });
  it("searches track notes, MIDI/audio names and type by all query words", () => {
    const track = {
      ...state().tracks[0],
      notes: "Lead harmony",
      clips: [{ ...clip(), name: "Chorus take" }],
    };
    expect(trackMatchesSearch(track, "harmony chorus")).toBe(true);
    expect(trackMatchesSearch(track, "harmony guitar")).toBe(false);
  });
  it.each([false, true])(
    "rebases moved comp and warp fingerprints without promoting a stale edit (%s)",
    (stale) => {
      const source = clip();
      const comp = createTakeComp(source),
        pieces = materializeTakeComp(comp);
      comp.clipIds = pieces.map((item) => item.id);
      comp.fingerprint = compFingerprint(pieces);
      const warp = createWarpedClip(
        clip("warp", "C:/dry.wav"),
        clip("warp", "C:/dry.wav"),
        [
          { id: "start", source: 0, target: 0 },
          { id: "end", source: 2, target: 2 },
        ],
        {
          success: true,
          filePath: "C:/warped.wav",
          sampleRate: 48000,
          duration: 2,
        },
      );
      if (stale) {
        pieces[0].volumeDB = -7;
        warp.volumeDB = -7;
        warp.duration = 1.75;
      }
      const doc = {
        ...state(),
        tracks: [
          { ...state().tracks[0], clips: [...pieces, warp], takeComps: [comp] },
        ],
      };
      const mappings = projectMediaInventory(doc).map((item, index) => ({
        originalPath: item.path,
        newPath: `D:/Moved/media/${index}.wav`,
      }));
      // Native collection rewrites path fields; fingerprints intentionally retain
      // their exact original strings until the frontend verifies/rebases them.
      const portable = JSON.parse(JSON.stringify(doc), (key, value) =>
        [
          "filePath",
          "originalFilePath",
          "pitchCorrectionSourceFilePath",
          "renderedFile",
        ].includes(key)
          ? (mappings.find((item) => item.originalPath === value)?.newPath ??
            value)
          : value,
      );
      const restored = restoreCollectedMediaDocument(portable, mappings),
        track = restored.tracks[0];
      expect(compIsCurrent(track, track.takeComps![0])).toBe(!stale);
      expect(
        warpIsCurrent(track.clips.find((item) => item.id === "warp")!),
      ).toBe(!stale);
    },
  );
  it("restores exact alias spellings when distinct references share a Windows file", () => {
    const original = clip("alias", "C:/Folder/source.wav"),
      comp = createTakeComp(original),
      pieces = materializeTakeComp(comp);
    comp.clipIds = pieces.map((item) => item.id);
    comp.fingerprint = compFingerprint(pieces);
    const doc = {
      ...state(),
      tracks: [
        {
          ...state().tracks[0],
          clips: pieces,
          takeComps: [comp],
          frozenOriginalClips: [clip("other", "c:\\folder\\source.wav")],
        },
      ],
    };
    const mappings = [
      { originalPath: original.filePath, newPath: "D:/media/one.wav" },
      { originalPath: "c:\\folder\\source.wav", newPath: "D:/media/two.wav" },
    ];
    const portable = relinkMediaDocument(doc, mappings, true);
    portable.tracks[0].takeComps![0].fingerprint = comp.fingerprint;
    expect(
      compIsCurrent(
        restoreCollectedMediaDocument(portable, mappings).tracks[0],
        restoreCollectedMediaDocument(portable, mappings).tracks[0]
          .takeComps![0],
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [{}],
    [
      { originalPath: "a", newPath: "x" },
      { originalPath: "b", newPath: "x" },
    ],
  ])("rejects malformed portable identities", (value) =>
    expect(() => restoreCollectedMediaDocument(state(), value)).toThrow(),
  );
});

describe("project media relink transactions", () => {
  it("waits for native sync and records one reversible multi-file edit", async () => {
    const tracks = [
      {
        ...state().tracks[0],
        clips: [clip("a", "C:/a.wav"), clip("b", "C:/b.wav")],
      },
    ];
    useDAWStore.setState({ tracks });
    let finish!: () => void;
    vi.mocked(state().syncClipsWithBackend).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = state().relinkProjectMedia([
      { originalPath: "C:/a.wav", newPath: "D:/a.wav" },
      { originalPath: "C:/b.wav", newPath: "D:/b.wav" },
    ]);
    await flush();
    expect(commandManager.isBusy()).toBe(true);
    expect(commandManager.canUndo()).toBe(false);
    finish();
    expect(await pending).toBe(true);
    expect(state().tracks[0].clips.map((item) => item.sampleRate)).toEqual([
      44100, 44100,
    ]);
    await undo();
    expect(state().tracks).toEqual(tracks);
    expect(commandManager.canUndo()).toBe(false);
    await redo();
    expect(state().tracks[0].clips[0].filePath).toBe("D:/a.wav");
  });
  it.each([10, 31])("rejects replacement audio shorter than an immutable pitch-source window (%s seconds)", async duration=>{
    useDAWStore.setState({tracks:[{...state().tracks[0],clips:[{...clip(),pitchCorrectionSourceFilePath:"C:/pitch-source.wav",pitchCorrectionSourceOffset:30}]}]});
    vi.mocked(nativeBridge.probeMediaFile).mockResolvedValue({filePath:"D:/new.wav",duration,sampleRate:48000,numChannels:2,format:"wav"});
    const before=state().tracks;
    expect(await state().resolveMissingMedia("C:/pitch-source.wav","D:/new.wav")).toBe(false);
    expect(state().tracks).toBe(before);expect(commandManager.canUndo()).toBe(false);
  });
  it("keeps unrelated pitch and warp editors open during relinking",async()=>{
    useDAWStore.setState({pitchEditorClipId:"unrelated",audioWarpTarget:"other"});
    expect(await state().resolveMissingMedia("C:/original.wav","D:/new.wav")).toBe(true);
    expect(state().closePitchEditor).not.toHaveBeenCalled();expect(state().closeAudioWarpEditor).not.toHaveBeenCalled();
  });
  it("rolls back a rejected backend publication and retains no successful history entry", async () => {
    const before = state().tracks;
    vi.mocked(state().syncClipsWithBackend).mockRejectedValueOnce(
      new Error("native rejected"),
    );
    expect(
      await state().relinkProjectMedia([
        { originalPath: "C:/original.wav", newPath: "D:/new.wav" },
      ]),
    ).toBe(false);
    expect(state().tracks).toBe(before);
    expect(commandManager.canUndo()).toBe(false);
    expect(state().isModified).toBe(false);
    expect(state().projectRestoreError).toBe("");
  });
  it("blocks saving when both publication and rollback fail", async () => {
    vi.mocked(state().syncClipsWithBackend).mockRejectedValue(
      new Error("native disconnected"),
    );
    expect(
      await state().relinkProjectMedia([
        { originalPath: "C:/original.wav", newPath: "D:/new.wav" },
      ]),
    ).toBe(false);
    expect(state().projectRestoreError).toMatch(/rollback failed/);
  });
  it("retains failed Undo at its history position and restores the last accepted paths", async () => {
    expect(
      await state().relinkProjectMedia([
        { originalPath: "C:/original.wav", newPath: "D:/new.wav" },
      ]),
    ).toBe(true);
    vi.mocked(state().syncClipsWithBackend).mockRejectedValueOnce(
      new Error("reject undo"),
    );
    expect(await undo()).toBe(false);
    expect(state().tracks[0].clips[0].filePath).toBe("D:/new.wav");
    expect(commandManager.canUndo()).toBe(true);
    expect(commandManager.canRedo()).toBe(false);
  });
  it("updates retained sampler/click/launcher sources and restores missing originals as recoverable references", async () => {
    const launcher = resizeLauncher(createLauncherDocument(), 1, 1);
    launcher.trackIds = ["a"];
    launcher.slots[0][0] = {
      id: "slot",
      clip: clip(),
      mode: "loop",
      follow: "none",
      followBeats: 4,
    };
    useDAWStore.setState({
      tracks: [{ ...state().tracks[0], samplerSamplePath: "C:/original.wav" }],
      metronomeClickPath: "C:/original.wav",
      clipLauncher: launcher,
    });
    expect(
      await state().resolveMissingMedia("C:/original.wav", "D:/new.wav"),
    ).toBe(true);
    expect(nativeBridge.setTrackSamplerSample).toHaveBeenCalledWith(
      "a",
      "D:/new.wav",
      60,
    );
    expect(nativeBridge.configureClipLauncher).toHaveBeenCalled();
    vi.mocked(nativeBridge.fileExists).mockResolvedValue(false);
    expect(await undo()).toBe(true);
    expect(state().clipLauncher.slots[0][0]?.clip.filePath).toBe(
      "C:/original.wav",
    );
    expect(nativeBridge.clearTrackSamplerSample).toHaveBeenLastCalledWith("a");
    expect(nativeBridge.setMetronomeClickSound).toHaveBeenLastCalledWith("");
  });
  it.each(["locked", "playing", "recording", "loading"])(
    "rejects edits while %s",
    async (condition) => {
      useDAWStore.setState({
        globalLocked: condition === "locked",
        isProjectLoading: condition === "loading",
        transport: {
          ...state().transport,
          isPlaying: condition === "playing",
          isRecording: condition === "recording",
        },
      });
      expect(
        await state().resolveMissingMedia("C:/original.wav", "D:/new.wav"),
      ).toBe(false);
      expect(nativeBridge.probeMediaFile).not.toHaveBeenCalled();
    },
  );
  it.each(["missing", "unreadable", "short", "unknown", "duplicate"])(
    "rejects %s replacements before document mutation",
    async (condition) => {
      const before = state().tracks;
      if (condition === "missing")
        vi.mocked(nativeBridge.fileExists).mockResolvedValue(false);
      if (condition === "unreadable")
        vi.mocked(nativeBridge.probeMediaFile).mockResolvedValue(null);
      if (condition === "short")
        vi.mocked(nativeBridge.probeMediaFile).mockResolvedValue({
          filePath: "D:/new.wav",
          duration: 1,
          sampleRate: 48000,
          numChannels: 2,
          format: "wav",
        });
      const mapping = {
        originalPath:
          condition === "unknown" ? "C:/unknown.wav" : "C:/original.wav",
        newPath: "D:/new.wav",
      };
      expect(
        await state().relinkProjectMedia(
          condition === "duplicate" ? [mapping, mapping] : [mapping],
        ),
      ).toBe(false);
      expect(state().tracks).toBe(before);
      expect(commandManager.canUndo()).toBe(false);
    },
  );
  it.each(["document", "tracks"])(
    "rejects stale file probing after %s changes",
    async (condition) => {
      let finish!: (value: boolean) => void;
      vi.mocked(nativeBridge.fileExists).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = state().resolveMissingMedia(
        "C:/original.wav",
        "D:/new.wav",
      );
      if (condition === "document") advanceProjectEpoch();
      const tracks = [createDefaultTrack("new", "New")];
      useDAWStore.setState({ tracks });
      finish(true);
      expect(await pending).toBe(false);
      expect(state().tracks).toBe(tracks);
      expect(state().syncClipsWithBackend).not.toHaveBeenCalled();
    },
  );
  it("accepts SoundFonts for sampler-only references without treating them as audio clips", async () => {
    useDAWStore.setState({
      tracks: [
        {
          ...createDefaultTrack("a", "Sampler"),
          samplerSamplePath: "C:/sample.sf2",
        },
      ],
    });
    expect(
      await state().resolveMissingMedia("C:/sample.sf2", "D:/sample.sf2"),
    ).toBe(true);
    expect(nativeBridge.probeMediaFile).not.toHaveBeenCalled();
  });
});

describe("track and group management", () => {
  it("reveals nested folders at the actual row height and undoes only folder expansion", async () => {
    const folder: Track = {
      ...createDefaultTrack("folder", "Folder"),
      isFolder: true,
      folderCollapsed: true,
      showAutomation: true,
      automationLanes: [
        {
          id: "lane",
          param: "volume",
          mode: "read",
          armed: false,
          readEnabled: true,
          visible: true,
          height: 123,
          points: [],
        },
      ],
    };
    const child = {
      ...createDefaultTrack("child", "Child"),
      parentFolderId: "folder",
    };
    useDAWStore.setState({ tracks: [folder, child], trackHeight: 80 });
    expect(state().revealProjectTrack("child")).toBe(true);
    expect(state().selectedTrackId).toBe("child");
    expect(state().scrollY).toBe(
      getTrackYPositions(state().getVisibleTracks(), 80).trackYs[1],
    );
    await undo();
    expect(state().tracks[0].folderCollapsed).toBe(true);
    expect(state().selectedTrackId).toBe("child");
  });
  it("moves membership between groups atomically and restores both with Undo", async () => {
    useDAWStore.setState({
      tracks: ["a", "b", "c", "d"].map((id) => createDefaultTrack(id, id)),
      trackGroups: [
        {
          id: "one",
          name: "One",
          leadTrackId: "a",
          memberTrackIds: ["a", "b"],
          linkedParams: ["volume"],
        },
        {
          id: "two",
          name: "Two",
          leadTrackId: "c",
          memberTrackIds: ["c", "d"],
          linkedParams: ["mute"],
        },
      ],
    });
    const before = state().trackGroups;
    state().updateTrackGroup("one", {
      name: " Revised ",
      leadTrackId: "missing",
      memberTrackIds: ["a", "c", "c", "missing"],
      linkedParams: ["volume", "volume", "unknown"],
    });
    expect(state().trackGroups).toEqual([
      {
        id: "one",
        name: "Revised",
        leadTrackId: "a",
        memberTrackIds: ["a", "c"],
        linkedParams: ["volume"],
      },
    ]);
    await undo();
    expect(state().trackGroups).toEqual(before);
    await redo();
    expect(state().trackGroups).toHaveLength(1);
  });
  it("refuses groups with fewer than two valid members", () => {
    useDAWStore.setState({
      trackGroups: [
        {
          id: "one",
          name: "One",
          leadTrackId: "a",
          memberTrackIds: ["a", "b"],
          linkedParams: [],
        },
      ],
    });
    const before = state().trackGroups;
    state().updateTrackGroup("one", { memberTrackIds: ["a", "missing"] });
    expect(state().trackGroups).toBe(before);
    expect(commandManager.canUndo()).toBe(false);
  });
});

describe("collection snapshots and archive publication", () => {
  beforeEach(() => {
    vi.spyOn(nativeBridge, "getTrackInputFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMonitoringFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMIDILearnMappings").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({
      installed: [],
    } as Awaited<ReturnType<typeof nativeBridge.getNAMLibrary>>);
    vi.spyOn(nativeBridge, "collectProjectMedia").mockResolvedValue({
      success: true,
      projectPath: "D:/Collected/session.osproj",
      copied: 1,
      limitations: "Plugin assets require transfer",
    });
    vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue(
      "D:/Session.zip",
    );
    vi.spyOn(nativeBridge, "archiveSession").mockResolvedValue(true);
    useDAWStore.setState({
      projectPath: "C:/Session.osproj",
      projectName: "Session",
    });
  });
  it("prepares a local phone print and refuses a stale snapshot or existing destination", async () => {
    vi.spyOn(nativeBridge, "hasNativeBackend").mockReturnValue(true);
    vi.spyOn(state(), "syncClipsWithBackend").mockResolvedValue();
    const projectPersistentId = crypto.randomUUID();
    useDAWStore.setState({ projectPersistentId });
    const path = "D:/Collected/session.osproj";
    const filePath = `D:/Collected/StudioMix-${projectPersistentId}-7.wav`;
    const descriptor = JSON.stringify({ projectPersistentId, savedAt: 7 });
    const read = vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(descriptor);
    const render = vi.spyOn(nativeBridge, "renderProject").mockResolvedValue(true);
    const prepare = () => preparePhoneMix("D:/", () => true, new AbortController().signal);
    const before = state().tracks;
    await expect(prepare()).rejects.toThrow(/overwritten/);
    expect(render).not.toHaveBeenCalled();
    vi.mocked(nativeBridge.fileExists).mockImplementation(async name => name !== filePath || render.mock.calls.length > 0);
    expect(await prepare()).toBe(path);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({
      source: "master", startTime: 0, endTime: 2, filePath, sampleRate: 48000,
      channels: 2, bitDepth: 32, normalize: false, includeMetronome: false, tailLength: 3000,
    }));
    expect(state().tracks).toBe(before);
    expect(state().projectPath).toBe("C:/Session.osproj");
    read.mockImplementationOnce(async () => {
      useDAWStore.setState({ masterVolume: .3 });
      return descriptor;
    });
    await expect(prepare()).rejects.toThrow(/project changed/);
    expect(render).toHaveBeenCalledTimes(1);
  });

  describe("project savepoints across command replay", () => {
    beforeEach(() => {
      vi.stubGlobal("localStorage", {setItem:vi.fn(),getItem:vi.fn()});
      vi.spyOn(nativeBridge, "quitApplication").mockResolvedValue(undefined);
      vi.spyOn(nativeBridge, "dismissProjectRecovery").mockResolvedValue(true);
      vi.spyOn(nativeBridge, "extractMidiFromAudio").mockResolvedValue({
        clipId:"a",sampleRate:22050,hopSize:256,pitchSalience:[],salienceDownsampleFactor:1,
        notes:[{id:"note",startTime:0.1,endTime:1,midiPitch:60,velocity:0.75,
          confidence:1,correctedPitch:60,formantShift:0,gain:0}],
      });
      vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("generated-track");
      vi.spyOn(nativeBridge, "setTrackType").mockResolvedValue(true);
      vi.spyOn(nativeBridge, "setTrackMIDIClips").mockResolvedValue(true);
      vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
      useDAWStore.setState({selectedTrackId:"a",selectedTrackIds:["a"],selectedClipId:"a",selectedClipIds:["a"],customActions:[]});
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    const edit = async (kind: string) => {
      if (kind === "relink") {
        expect(await state().relinkProjectMedia([{originalPath:"C:/original.wav",newPath:"D:/new.wav"}])).toBe(true);
      } else if (kind === "MIDI") {
        expect(await state().convertAudioClipToMIDI("a","a")).toBeTruthy();
      } else {
        expect(state().addCustomAction("Duplicate and mute",["edit.duplicateClips","edit.muteClips"])).toBe(true);
        expect(await state().executeCustomAction(state().customActions[0].id)).toBe(true);
      }
      expect(state().isModified).toBe(true);
    };
    it.each(["relink","MIDI","macro"])("prompts on Quit after %s → Save → Undo, then recognises the saved Redo", async kind => {
      await edit(kind);
      expect(await state().saveProject()).toBe(true);
      expect(state().isModified).toBe(false);
      expect(await undo()).toBe(true);
      expect(state().isModified).toBe(true);
      await state().requestQuit();
      expect(state().showUnsavedChangesDialog).toBe(true);
      expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
      await state().resolveUnsavedChanges("cancel");
      expect(await redo()).toBe(true);
      expect(state().isModified).toBe(false);
    });
    it.each(["relink","MIDI","macro"])("clears only the original %s edit, preserving later unsaved notes", async kind => {
      await edit(kind);
      expect(await undo()).toBe(true);
      expect(state().isModified).toBe(false);
      expect(await redo()).toBe(true);
      state().setProjectNotes("Keep my new notes.");
      expect(await undo()).toBe(true);
      expect(state().projectNotes).toBe("Keep my new notes.");
      expect(state().isModified).toBe(true);
    });
    it("keeps a gain edit committed while the engine removes a generated MIDI track", async () => {
      await edit("MIDI");
      let finish!: (ok: boolean) => void;
      vi.mocked(nativeBridge.removeTrack).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const pending = undo();
      expect(state().historyBusy).toBe(true);
      state().setClipVolume("a", -6);
      finish(true);
      expect(await pending).toBe(true);
      expect(state().tracks).toHaveLength(1);
      expect(state().tracks[0].clips[0].volumeDB).toBe(-6);
      expect(state().isModified).toBe(true);
      expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["SET_CLIP_VOLUME"]);
      expect(commandManager.canRedo()).toBe(false);
      expect(await undo()).toBe(true);
      expect(state().tracks[0].clips[0].volumeDB).toBe(0);
      expect(state().tracks).toHaveLength(1);
    });
    it("does not mistake a recovery write for a Save or lose native edits", async () => {
      await edit("relink");
      expect(await state().saveProject(false, true)).toBe(true);
      expect(await undo()).toBe(true);
      expect(state().isModified).toBe(false);
      expect(await redo()).toBe(true);
      state().setModified(true);
      expect(await undo()).toBe(true);
      expect(state().isModified).toBe(true);
    });
  });

  it("collects a strict current snapshot without changing the active project, dirty flag or history", async () => {
    useDAWStore.setState({ isModified: true });
    const before = state().tracks;
    expect((await state().collectProjectMedia("D:/")).success).toBe(true);
    const [json, source, parent, name] = vi.mocked(
      nativeBridge.collectProjectMedia,
    ).mock.calls[0];
    expect(JSON.parse(json).tracks[0].clips[0].filePath).toBe(
      "C:/original.wav",
    );
    expect([source, parent, name]).toEqual([
      "C:/Session.osproj",
      "D:/",
      "Session",
    ]);
    expect(state().projectPath).toBe("C:/Session.osproj");
    expect(state().tracks).toBe(before);
    expect(state().isModified).toBe(true);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("does not collect a snapshot that changed while plugin state was captured", async () => {
    let finish!: (slots: []) => void;
    vi.mocked(nativeBridge.getTrackInputFX).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = state().collectProjectMedia("D:/");
    await flush();
    useDAWStore.setState({
      tracks: [{ ...state().tracks[0], name: "Edited" }],
    });
    finish([]);
    expect((await pending).success).toBe(false);
    expect(nativeBridge.collectProjectMedia).not.toHaveBeenCalled();
  });
  it("reports native collection failure without replacing the active project", async () => {
    vi.mocked(nativeBridge.collectProjectMedia).mockResolvedValue({
      success: false,
      error: "Media missing",
      missing: ["C:/missing.wav"],
    });
    expect(await state().collectProjectMedia("D:/")).toMatchObject({
      success: false,
      missing: ["C:/missing.wav"],
    });
    expect(state().projectPath).toBe("C:/Session.osproj");
  });
  it("archives the saved latest project to a chosen filename", async () => {
    useDAWStore.setState({ isModified: true });
    await state().archiveSession();
    expect(nativeBridge.saveProjectToFile).toHaveBeenCalled();
    expect(nativeBridge.archiveSession).toHaveBeenCalledWith(
      "C:/Session.osproj",
      "D:/Session.zip",
    );
  });
  it("retains the session when archive destination selection is cancelled", async () => {
    vi.mocked(nativeBridge.showSaveDialog).mockResolvedValue("");
    await state().archiveSession();
    expect(nativeBridge.archiveSession).not.toHaveBeenCalled();
    expect(state().tracks[0].clips[0].filePath).toBe("C:/original.wav");
  });
  it("returns all retained media references for guarded cleanup", async () => {
    useDAWStore.setState({
      tracks: [
        {
          ...state().tracks[0],
          samplerSamplePath: "C:/sample.wav",
          frozenOriginalClips: [clip("hidden", "C:/hidden.wav")],
        },
      ],
    });
    expect(await state().getProjectMediaReferences()).toEqual(
      expect.arrayContaining([
        "C:/sample.wav",
        "C:/hidden.wav",
        "C:/original.wav",
      ]),
    );
  });
});

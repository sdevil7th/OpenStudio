import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, getEffectiveTrackHeight, getTrackAtY, getTrackYPositions, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { compIsCurrent, createTakeComp, duplicateTrackCompData, materializeTakeComp, relinkTrackAudio, TAKE_LANE_HEIGHT, TAKE_LANE_TOOLBAR_HEIGHT } from "../utils/takeComp";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "../utils/clipCrossfades";

const initial = useDAWStore.getState();
const audio = (id: string, offset: number): AudioClip => ({ id, name: id, filePath: `C:/${id}.wav`, offset, startTime: 7,
  duration: 4, sampleRate: 48000, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: "#38bdf8" });
const state = () => useDAWStore.getState();
const comp = () => state().tracks[0].takeComps![0];
function prepare() { state().openTakeCompEditor(); state().swipeTakeComp(1, 1, 3); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, tracks: [{ ...createDefaultTrack("vocal", "Vocal"), clips: [
    { ...audio("main", 10), takes: [audio("alt", 20)] }, { ...audio("other", 0), startTime: 99 }] }],
    selectedClipId: "main", selectedClipIds: ["main"], takeCompTarget: null, takeCompBounceJob: null, takeCompError: "",
    projectSampleRate: 48000, globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
    transport: { ...initial.transport, isPlaying: false, isRecording: false }, syncClipsWithBackend: vi.fn(async () => undefined) });
  vi.spyOn(nativeBridge, "bounceTakeComp").mockResolvedValue({ success: true, filePath: "C:/bounced.wav", sampleRate: 48000, duration: 4 });
  vi.spyOn(nativeBridge, "cancelTakeCompBounce").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "discardTakeCompBounce").mockResolvedValue(true);
});
afterEach(async () => { await commandManager.whenIdle(); vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("named comp playlists and lane ownership", () => {
  it("recalls independent region/crossfade snapshots with one Undo, sharing the source bank", () => {
    prepare(); state().saveTakeCompPlaylist("Verse clean"); const first = comp().playlists![0];
    state().swipeTakeComp(0, 0, 4, 12); state().saveTakeCompPlaylist("All main");
    const second = comp().playlists![1];
    expect(second.regions).not.toEqual(first.regions); expect(comp().sources).toHaveLength(2);
    state().selectTakeCompPlaylist(first.id);
    expect(comp().regions).toEqual(first.regions); expect(comp().crossfadeMs).toBe(5);
    expect(compIsCurrent(state().tracks[0], comp())).toBe(true);
    state().undo(); expect(comp().regions).toEqual(second.regions); expect(comp().crossfadeMs).toBe(12);
    state().redo(); expect(comp().activePlaylistId).toBe(first.id);
  });
  it("updates, renames and deletes without losing working regions, and enforces the 16-name limit", () => {
    prepare(); state().saveTakeCompPlaylist("Original"); const id = comp().activePlaylistId!;
    state().swipeTakeComp(0, 0, 4); state().saveTakeCompPlaylist("Original", id);
    expect(comp().playlists![0].regions).toEqual(comp().regions);
    state().renameTakeCompPlaylist(id, "Renamed"); expect(comp().playlists![0].name).toBe("Renamed");
    state().saveTakeCompPlaylist("renamed"); expect(comp().playlists).toHaveLength(1);
    for (let i = 1; i < 17; ++i) state().saveTakeCompPlaylist(`Comp ${i}`);
    expect(comp().playlists).toHaveLength(16);
    const working = comp().regions; state().deleteTakeCompPlaylist(id); expect(comp().regions).toEqual(working);
    state().undo(); expect(comp().playlists!.some(item => item.id === id)).toBe(true);
  });
  it("relinks shared sources for every playlist and duplicates banks with independent owners", () => {
    prepare(); state().saveTakeCompPlaylist("Alt"); state().swipeTakeComp(0, 0, 4); state().saveTakeCompPlaylist("Main");
    const track = state().tracks[0]; state().toggleTakeCompLanes(track.id, comp().clipIds[0]);
    const shown = state().tracks[0], relinked = relinkTrackAudio(shown, "C:/alt.wav", "D:/moved.wav");
    expect(relinked.takeComps![0].sources[1].filePath).toBe("D:/moved.wav");
    expect(relinked.takeComps![0].playlists).toEqual(comp().playlists);
    expect(compIsCurrent(relinked, relinked.takeComps![0])).toBe(true);
    const copied = duplicateTrackCompData(shown, { ...shown, id: "copy", clips: shown.clips.map(clip => ({ ...clip, id: `copy:${clip.id}` })) });
    expect(copied.takeLaneClipId).toBe(copied.takeComps![0].original.id);
    expect(copied.takeComps![0].playlists).toEqual(comp().playlists);
    expect(copied.takeComps![0].playlists).not.toBe(comp().playlists);
  });
  it("preserves trimmed source windows and protects later external trims", async () => {
    const trimmed = { ...audio("trim", 10.5), duration: 2, takes: [{ ...audio("alt", 20.5), duration: 2 }] };
    const created = createTakeComp(trimmed); created.regions = [{ id: "range", source: 1, start: .5, end: 1.5 }];
    expect(materializeTakeComp(created)[0]).toMatchObject({ offset: 21, duration: 1, startTime: 7.5 });
    prepare(); state().saveTakeCompPlaylist("Keep"); const id = comp().activePlaylistId!;
    useDAWStore.setState({ tracks: state().tracks.map(track => ({ ...track, clips: track.clips.map((clip, i) => i === 0 ? { ...clip, duration: clip.duration / 2 } : clip) })) });
    const before = JSON.stringify(state().tracks); state().selectTakeCompPlaylist(id);
    expect(await state().bounceTakeComp()).toBe(false); expect(nativeBridge.bounceTakeComp).not.toHaveBeenCalled();
    expect(JSON.stringify(state().tracks)).toBe(before);
  });
  it("keeps moved pieces protected when duplicating a stale comp, including after project recall", async () => {
    prepare(); state().saveTakeCompPlaylist("Before move");
    const original = state().tracks[0];
    const moved = { ...original, clips: original.clips.map(clip => ({ ...clip, startTime: clip.startTime + 10 })) };
    const copied = duplicateTrackCompData(moved, { ...moved, id: "copy", clips: moved.clips.map(c => ({ ...c, id: `copy:${c.id}` })) });
    const saved = parseValidatedProject(JSON.stringify({ tracks: [copied] })).tracks[0] as unknown as typeof moved;
    expect(compIsCurrent(saved, saved.takeComps![0])).toBe(false);
    useDAWStore.setState({ tracks: [saved], showToast: vi.fn() });
    state().openTakeCompEditor(saved.clips[0].id);
    state().swipeTakeComp(0, 0, 4);
    state().selectTakeCompPlaylist(saved.takeComps![0].activePlaylistId!);
    expect(await state().bounceTakeComp()).toBe(false);
    expect(nativeBridge.bounceTakeComp).not.toHaveBeenCalled();
    expect(state().tracks[0].clips).toEqual(copied.clips);
  });
  it("grows rows without moving clip hit areas and keeps automation beneath the take lanes", () => {
    prepare(); state().toggleTakeCompLanes("vocal", comp().clipIds[0]);
    const track = { ...state().tracks[0], showAutomation: true, automationLanes: [{ id: "volume", visible: true, height: 50 } as any] };
    const lanes = TAKE_LANE_TOOLBAR_HEIGHT + 2 * TAKE_LANE_HEIGHT;
    const geometry = getTrackYPositions([track, createDefaultTrack("next", "Next")], 100);
    expect(getEffectiveTrackHeight(track, 100)).toBeGreaterThanOrEqual(100 + lanes + 40);
    expect(getTrackAtY(110, [track], [0], 100)).toMatchObject({ isInClipArea: false, laneIndex: -1 });
    expect(getTrackAtY(100 + lanes + 1, [track], [0], 100)).toMatchObject({ laneIndex: 0 });
    expect(geometry.trackYs[1]).toBe(getEffectiveTrackHeight(track, 100));
    state().undo(); expect(state().tracks[0].takeLaneClipId).toBeUndefined();
  });
  it("rejects malformed saved playlist regions, duplicate IDs/names, missing active IDs and old unsupported transforms", () => {
    prepare(); state().saveTakeCompPlaylist("A");
    const json = JSON.stringify({ tracks: state().tracks });
    expect(parseValidatedProject(json).tracks[0].takeComps).toBeDefined();
    for (const mutate of [
      (c: any) => { c.playlists[0].regions[0].source = 99; },
      (c: any) => { c.playlists.push({ ...c.playlists[0] }); },
      (c: any) => { c.activePlaylistId = "absent"; },
      (c: any) => { c.playlists[0].crossfadeMs = 51; },
    ]) { const data = JSON.parse(json); mutate(data.tracks[0].takeComps[0]); expect(() => parseValidatedProject(JSON.stringify(data))).toThrow(); }
    expect(() => createTakeComp({ ...audio("reversed", 0), reversed: true })).toThrow(/Render/);
  });
});

describe("dry comp bounce transactions", () => {
  it("prints both shaped edge fades once when bouncing a playlist saved before the first swipe", async () => {
    const clip = { ...state().tracks[0].clips[0], fadeIn: 1, fadeOut: 1, fadeInShape: 1, fadeOutShape: 2,
      gainEnvelope: [{ time: 0, gain: .5 }, { time: 4, gain: .5 }] };
    useDAWStore.setState({ tracks: [{ ...state().tracks[0], clips: [clip] }] });
    state().openTakeCompEditor(); state().saveTakeCompPlaylist("Original");
    expect(state().tracks[0].clips[0]).toEqual(clip);
    expect(await state().bounceTakeComp()).toBe(true);
    const { clips } = vi.mocked(nativeBridge.bounceTakeComp).mock.calls[0][1];
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ startTime: 0, offset: 10, duration: 4 });
    for (const [time, gain] of [[0, 0], [.25, .25], [2, .5], [3.75, .078125], [4, 0]])
      expect(interpolateClipGain(clips[0].gainEnvelope, time)).toBeCloseTo(gain, 4);
    expect(state().tracks[0].clips[0]).toMatchObject({ fadeIn: 0, fadeOut: 0, offset: 0 });
    state().undo(); await commandManager.whenIdle();
    expect(state().tracks[0].clips[0]).toEqual(clip);
  });
  it("captures ordinary clip envelopes, replaces only comp pieces and preserves playlists with native-confirmed Undo/Redo", async () => {
    prepare(); state().saveTakeCompPlaylist("Version A"); const before = JSON.stringify(state().tracks);
    const pieces = state().tracks[0].clips.filter(clip => comp().clipIds.includes(clip.id));
    expect(await state().bounceTakeComp()).toBe(true);
    const request = vi.mocked(nativeBridge.bounceTakeComp).mock.calls[0][1];
    expect(request.clips.map(clip => clip.gainEnvelope)).toEqual(pieces.map(getClipPlaybackGainEnvelope));
    expect(request.clips[0].startTime).toBe(0); expect(request.clips[1].offset).toBeCloseTo(20.9975);
    expect(state().tracks[0].clips).toHaveLength(2); expect(comp().bounced).toBe(true); expect(comp().playlists).toHaveLength(1);
    expect(compIsCurrent(state().tracks[0], comp())).toBe(true);
    state().undo(); await commandManager.whenIdle(); expect(JSON.stringify(state().tracks)).toBe(before);
    state().redo(); await commandManager.whenIdle(); expect(comp().bounced).toBe(true);
    const id = comp().playlists![0].id; state().selectTakeCompPlaylist(id);
    expect(comp().bounced).toBe(false); expect(state().tracks[0].clips).toHaveLength(4);
    expect(nativeBridge.discardTakeCompBounce).not.toHaveBeenCalled();
  });
  it("restores originals after bounce and can undo the restore", async () => {
    prepare(); await state().bounceTakeComp(); state().restoreTakeCompOriginal();
    expect(state().tracks[0].clips[0].id).toBe("main"); expect(state().tracks[0].takeComps).toEqual([]);
    state().undo(); expect(comp().bounced).toBe(true);
  });
  it.each(["cancel", "edit", "project", "lock"])("rejects and discards a stale %s bounce without replacing the current comp", async mode => {
    prepare(); const pending = deferred<Awaited<ReturnType<typeof nativeBridge.bounceTakeComp>>>();
    vi.mocked(nativeBridge.bounceTakeComp).mockReturnValueOnce(pending.promise);
    const promise = state().bounceTakeComp();
    if (mode === "cancel") state().cancelTakeCompBounce();
    if (mode === "edit") state().swipeTakeComp(0, 0, 4);
    if (mode === "project") advanceProjectEpoch();
    if (mode === "lock") useDAWStore.setState({ globalLocked: true });
    const before = JSON.stringify(state().tracks);
    pending.resolve({ success: true, filePath: "C:/stale.wav", duration: 4, sampleRate: 48000 });
    expect(await promise).toBe(false); expect(JSON.stringify(state().tracks)).toBe(before);
    expect(nativeBridge.discardTakeCompBounce).toHaveBeenCalledWith("C:/stale.wav");
    expect(state().takeCompBounceJob).toBeNull();
  });
  it("compensates rejected native publication and keeps a failed Redo at its previous history position", async () => {
    prepare(); const before = JSON.stringify(state().tracks);
    vi.mocked(state().syncClipsWithBackend).mockRejectedValueOnce(new Error("native rejected"));
    expect(await state().bounceTakeComp()).toBe(false); expect(JSON.stringify(state().tracks)).toBe(before);
    expect(nativeBridge.discardTakeCompBounce).toHaveBeenCalledWith("C:/bounced.wav");
    expect(await state().bounceTakeComp()).toBe(true);
    state().undo(); await commandManager.whenIdle();
    vi.mocked(state().syncClipsWithBackend).mockRejectedValueOnce(new Error("missing bounced file"));
    state().redo(); await commandManager.whenIdle();
    expect(JSON.stringify(state().tracks)).toBe(before); expect(commandManager.canRedo()).toBe(true);
  });
  it("rejects invalid results, transport/rate limits and overlong comps", async () => {
    prepare(); const before = JSON.stringify(state().tracks);
    vi.mocked(nativeBridge.bounceTakeComp).mockResolvedValueOnce({ success: true, filePath: "C:/bad.wav", duration: 99, sampleRate: 48000 });
    expect(await state().bounceTakeComp()).toBe(false); expect(JSON.stringify(state().tracks)).toBe(before);
    expect(nativeBridge.discardTakeCompBounce).toHaveBeenCalledWith("C:/bad.wav");
    useDAWStore.setState({ projectSampleRate: 192000 }); expect(await state().bounceTakeComp()).toBe(false);
    useDAWStore.setState({ projectSampleRate: 48000, transport: { ...state().transport, isPlaying: true } });
    expect(await state().bounceTakeComp()).toBe(false);
    useDAWStore.setState({ transport: { ...state().transport, isPlaying: false }, tracks: state().tracks.map(track => ({ ...track,
      takeComps: track.takeComps?.map(item => ({ ...item, duration: 1801 })) })) });
    expect(await state().bounceTakeComp()).toBe(false); expect(state().takeCompError).toMatch(/30 minutes/);
  });
  it("keeps an output that gained another live owner while a publication failed", async () => {
    prepare();
    vi.mocked(state().syncClipsWithBackend).mockImplementationOnce(async () => {
      useDAWStore.setState({ tracks: [...state().tracks, { ...createDefaultTrack("copy", "Copy"), clips: [
        { ...audio("shared-output", 0), filePath: "c:\\BOUNCED.wav" }] }] });
      throw new Error("publication rejected");
    });
    expect(await state().bounceTakeComp()).toBe(false);
    expect(state().tracks[0].clips).toHaveLength(4);
    expect(state().tracks[1].clips[0].filePath).toBe("c:\\BOUNCED.wav");
    expect(nativeBridge.discardTakeCompBounce).not.toHaveBeenCalled();
  });
});

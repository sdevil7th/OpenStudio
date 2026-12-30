import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore, type AudioClip, type Track } from "../store/useDAWStore";
import { serializeMIDIClipsForBackend } from "../utils/midiClipSerialization";
import { retireProjectActivation } from "../utils/projectLifetime";

const state = useDAWStore.getState;
const initial = state();
const audio = (id: string, startTime = 3, duration = 3): AudioClip => ({
  id, name: id, filePath: id + ".wav", startTime, duration, offset: 4,
  fadeIn: 0.2, fadeOut: 0.3, color: "#fff", volumeDB: 0,
});
const track = (id: string, ...clips: AudioClip[]): Track => ({
  ...createDefaultTrack(id, id, "#fff", "audio"), armed: true, clips,
});
const kit = (): Track => ({
  ...createDefaultTrack("kit", "TD-17", "#fff", "instrument"), armed: true, inputType: "midi",
});
const completed = (trackId: string) => ({ trackId, startTime: 3, duration: 3, filePath: trackId + "-take.wav" });
function recording(tracks: Track[]) {
  useDAWStore.setState({
    tracks, recordSession: { id: "take", startTime: 3, trackIds: tracks.filter(t => t.armed).map(t => t.id) },
    transport: { ...initial.transport, tempo: 120, isPlaying: true, isRecording: true, currentTime: 6 },
  });
}

beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, showToast: vi.fn(), syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
    syncMIDITrackToBackend: vi.fn().mockResolvedValue(undefined) });
  vi.spyOn(nativeBridge, "setTransportPosition").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTransportPlaying").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTransportRecording").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "getLastCompletedClips").mockResolvedValue([]);
  vi.spyOn(nativeBridge, "getLastCompletedMIDIClips").mockResolvedValue([]);
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "refreshWaveformPeaks").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "getAudioDebugSnapshot").mockResolvedValue({} as any);
});
afterEach(() => {
  commandManager.clear();
  vi.restoreAllMocks();
  useDAWStore.setState(initial);
});

describe("recording and destructive edits", () => {
  it("leaves the current path unchanged when saving a new version fails", async () => {
    useDAWStore.setState({ projectPath: "C:/test/song_v4.osproj", isModified: true });
    const write = vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await state().saveNewVersion()).toBe(false);
    expect(write.mock.calls[0][0]).toBe("C:/test/song_v5.osproj");
    expect(state().projectPath).toBe("C:/test/song_v4.osproj");
    expect(state().isModified).toBe(true);
    expect(await state().saveProject()).toBe(true);
    expect(write.mock.calls[1][0]).toBe("C:/test/song_v4.osproj");
  });

  it("clears an arm override on record protection and restores it before rearming on Undo", async () => {
    useDAWStore.setState({ tracks: [{ ...track("g"), monitorAutoOff: true }] });
    vi.spyOn(nativeBridge, "setTrackRecordSafe").mockResolvedValue(true);
    const monitor = vi.spyOn(nativeBridge, "setTrackInputMonitoring").mockResolvedValue(true);
    const arm = vi.spyOn(nativeBridge, "setTrackRecordArm").mockResolvedValue(true);
    await state().setTrackRecordSafe("g", true);
    expect(state().tracks[0]).toMatchObject({ armed: false, recordSafe: true, monitorAutoOff: false });
    state().undo();
    await commandManager.whenIdle();
    expect(state().tracks[0]).toMatchObject({ armed: true, recordSafe: false, monitorAutoOff: true });
    expect(monitor.mock.invocationCallOrder[0]).toBeLessThan(arm.mock.invocationCallOrder[0]);
  });

  it("does not show MIDI monitoring enabled when every available port rejected opening", async () => {
    useDAWStore.setState({ tracks: [{ ...kit(), type: "midi", monitorEnabled: false, armed: false }] });
    vi.spyOn(nativeBridge, "hasNativeBackend").mockReturnValue(true);
    vi.spyOn(nativeBridge, "getMIDIInputDevices").mockResolvedValue(["Busy"]);
    vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(false);
    const monitor = vi.spyOn(nativeBridge, "setTrackInputMonitoring").mockResolvedValue(true);
    await expect(state().toggleTrackMonitor("kit")).rejects.toThrow(/monitoring/);
    expect(monitor).not.toHaveBeenCalled();
    expect(state().tracks[0].monitorEnabled).toBe(false);
  });

  it("discards a late instrument import after switching away and back to the same document", async () => {
    useDAWStore.setState({ tracks: [kit()] });
    vi.spyOn(nativeBridge, "importMIDIFile").mockImplementation(async () => {
      retireProjectActivation();
      return { success: true, tracks: [{ events: [{ type: "cc", channel: 10, controller: 4, value: 96, timestamp: 0 }] }] };
    });
    await state().importExternalMIDIAtTimeline({ filePath: "kit.mid", targetTrackId: "kit", startTime: 2 });
    expect(state().tracks[0].midiClips).toHaveLength(0);
    expect(commandManager.canUndo()).toBe(false);
  });

  it("keeps the final pressure release, equal events and velocity 1 on file import and re-export", async () => {
    useDAWStore.setState({ tracks: [kit()] });
    vi.spyOn(nativeBridge, "setTrackMIDIClips").mockResolvedValue(true);
    const pressure = { type: "polyPressure", channel: 10, timestamp: 1, note: 49, value: 0 };
    await state().importExternalMIDIAtTimeline({ filePath: "kit.mid", targetTrackId: "kit", startTime: 2,
      parsedTracks: [{ events: [
        { type: "noteOn", channel: 10, timestamp: 0, note: 49, velocity: 1 },
        { type: "noteOff", channel: 10, timestamp: 0.5, note: 49, releaseVelocity: 25 },
        pressure, pressure,
      ] }] });
    const events = serializeMIDIClipsForBackend(state().tracks[0].midiClips)[0].events;
    expect(events).toMatchObject([{ velocity: 1 }, { releaseVelocity: 25 }, pressure, pressure]);
  });

  it("keeps per-key pressure attached to its own channel and note under input quantization", async () => {
    recording([kit()]);
    useDAWStore.setState({ midiInputQuantizeEnabled: true, midiInputQuantizeGridBeats: 0.5, midiInputQuantizeStrength: 1 });
    const note = (channel: number, timestamp: number, on: boolean) =>
      ({ type: on ? "noteOn" : "noteOff", note: 49, velocity: on ? 100 : 0, channel, timestamp });
    const pressure = { type: "polyPressure", channel: 10, note: 49, value: 78, timestamp: 0.18 };
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockResolvedValue([{ trackId: "kit", startTime: 3, duration: 2,
      events: [note(10, 0.1, true), note(1, 0.16, true), pressure, { ...pressure, note: 46 },
        note(1, 0.27, false), note(10, 0.38, false)] }]);
    await state().stop();
    const events = state().tracks[0].midiClips[0].events;
    expect(events.find(e => e.type === "polyPressure" && e.note === 49)?.timestamp).toBeCloseTo(0.08);
    expect(events.find(e => e.note === 46)?.timestamp).toBeCloseTo(0.18);
    expect(events.find(e => e.type === "noteOff" && e.channel === 10)?.timestamp).toBeCloseTo(0.28);
  });

  it("uses an undoable import for Media Explorer and rejects MIDI destinations", async () => {
    useDAWStore.setState({ tracks: [track("audio"), kit()] });
    vi.spyOn(nativeBridge, "probeMediaFile").mockResolvedValue({
      filePath: "mono.wav", duration: 3, sampleRate: 48000, numChannels: 1, format: "WAV",
    });
    await expect(state().importMedia("mono.wav", "kit", 2)).rejects.toThrow(/audio track/i);
    await state().importMedia("mono.wav", "audio", 2);
    const id = state().tracks[0].clips[0].id;
    expect(state().selectedClipId).toBe(id);
    state().undo();
    expect(state().tracks[0].clips).toHaveLength(0);
    expect(state().selectedClipId).toBeNull();
    state().redo();
    expect(state().tracks[0].clips[0].id).toBe(id);
  });

  it.each([["all_tracks", 17], ["per_track", 20], ["off", 20]] as const)(
    "removes a simultaneous four-track take once in %s", async (rippleMode, expected) => {
      const ids = ["guitar", "bass", "drums", "vocal"];
      const guide = { ...kit(), armed: false, midiClips: [
        { id: "cue", name: "cue", startTime: 20, duration: 1, events: [], color: "#fff" },
      ] };
      recording([...ids.map(id => track(id, audio("later-" + id, 20))), guide]);
      useDAWStore.setState({ rippleMode });
      vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue(ids.map(completed));
      await state().stop();
      expect(state().selectedClipIds).toHaveLength(4);
      expect(state().deleteSelectedClips()).toBe(true);
      const cue = () => state().tracks[4].midiClips[0].startTime;
      expect(cue()).toBe(expected);
      expect(state().tracks[0].clips[0].startTime).toBe(rippleMode === "off" ? 20 : 17);
      if (rippleMode === "all_tracks") expect(state().syncMIDITrackToBackend).toHaveBeenCalled();
      state().undo();
      expect(cue()).toBe(20);
      expect(state().selectedClipIds).toHaveLength(4);
      state().redo();
      expect(cue()).toBe(expected);
    });

  it.each(["cut", "delete"])("merges unordered partial overlaps and protects locked and frozen items on %s", action => {
    const locked = { ...audio("locked", 22), locked: true };
    useDAWStore.setState({ rippleMode: "all_tracks", selectedClipIds: ["b", "c", "a", "locked", "ice"],
      tracks: [track("a", audio("a", 1, 4), audio("b", 3, 4), audio("c", 9, 1), audio("later", 20), locked),
        { ...track("frozen", audio("ice", 15)), frozen: true }] });
    if (action === "cut") state().cutSelectedClips();
    else state().deleteSelectedClips();
    expect(state().tracks.flatMap(t => t.clips.map(c => c.startTime))).toEqual([13, 22, 15]);
    state().undo();
    expect(state().tracks[0].clips).toHaveLength(5);
    state().redo();
    expect(state().tracks[0].clips[0].startTime).toBe(13);
  });

  it("synchronizes audio after deleting a single MIDI item with ripple", () => {
    const guide = kit();
    guide.midiClips = [{ id: "cue", name: "cue", startTime: 3, duration: 3, events: [], color: "#fff" }];
    useDAWStore.setState({ rippleMode: "all_tracks", tracks: [guide, track("audio", audio("later", 20))] });
    state().deleteClip("cue");
    expect(state().tracks[1].clips[0].startTime).toBe(17);
    state().undo();
    state().redo();
    expect(state().syncClipsWithBackend).toHaveBeenCalledTimes(3);
    expect(state().syncMIDITrackToBackend).toHaveBeenCalledTimes(3);
  });

  it("replaces only the final pass range, preserving source offsets, protected clips and Undo", async () => {
    const locked = { ...audio("locked", 0, 30), locked: true };
    const full = { ...audio("full", 0, 30), takes: [audio("alternate", 0, 30)] };
    recording([track("guitar", full, locked, audio("inside", 4, 1))]);
    useDAWStore.setState({ recordMode: "replace" });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { ...completed("guitar"), duration: 10 }, { ...completed("guitar"), sourceOffset: 10 },
    ]);
    await state().stop();
    const clips = () => state().tracks[0].clips;
    expect(clips().map(c => [c.startTime, c.duration, c.offset])).toEqual([
      [0, 3, 4], [6, 24, 10], [0, 30, 4], [3, 3, 10],
    ]);
    expect(clips()[1].takes?.[0].offset).toBe(10);
    expect(clips()[2]).toEqual(locked);
    expect(state().selectedClipIds).toEqual([clips()[3].id]);
    const after = clips();
    state().undo();
    expect(clips()).toEqual([full, locked, audio("inside", 4, 1)]);
    state().redo();
    expect(clips()).toEqual(after);
    expect(state().syncClipsWithBackend).toHaveBeenCalledTimes(3);
    expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
    state().deleteSelectedClips();
    expect(clips().map(c => c.duration)).toEqual([3, 24, 30]);
  });

  it("round-trips zero and nonzero pressure, channel pressure, program and release through a recorded clip", async () => {
    recording([kit()]);
    const events = [
      { type: "programChange", value: 3, timestamp: 0 },
      { type: "noteOn", note: 49, velocity: 91, timestamp: 0.1 },
      { type: "polyPressure", note: 49, value: 127, timestamp: 0.2 },
      { type: "channelPressure", value: 31, timestamp: 0.25 },
      { type: "noteOff", note: 49, releaseVelocity: 29, timestamp: 0.3 },
      { type: "polyPressure", note: 49, value: 0, timestamp: 0.4 },
    ].map(e => ({ ...e, channel: 10 }));
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockResolvedValue([{ trackId: "kit", startTime: 3, duration: 0.4, events }]);
    await state().stop();
    state().undo();
    state().redo();
    const recalled = JSON.parse(JSON.stringify(state().tracks[0].midiClips));
    expect(serializeMIDIClipsForBackend(recalled)[0].events).toMatchObject(events);
  });
});

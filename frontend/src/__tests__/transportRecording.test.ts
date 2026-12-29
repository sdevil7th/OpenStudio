import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, type Track, useDAWStore } from "../store/useDAWStore";
import transportBarSource from "../components/TransportBar.tsx?raw";
import { dispatchGlobalShortcut } from "../utils/globalShortcutDispatcher";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { createDetachedMainActionRequest, executeDetachedMainActionRequest } from "../utils/detachedMainActionRouting";
import { getRegisteredAction } from "../store/actionRegistry";
import { beginRenderBatch } from "../utils/renderBatch";
import { createTakeComp, takeSourceWindow } from "../utils/takeComp";
import { parseValidatedProject } from "../utils/projectValidation";
import { applyRemoteMixerUISnapshot, extractMixerUISnapshot, cancelPendingMixerRemoteEdit } from "../utils/mixerWindowSync";
import {
  activateShortcutContext,
  getActiveShortcutContext,
  registerShortcutSurface,
  resetShortcutContextForTests,
} from "../utils/shortcutContext";

const initialState = useDAWStore.getState();

function flushPromises() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function armedInstrumentTrack(overrides: Partial<Track> = {}): Track {
  return {
    ...createDefaultTrack("track-midi", "Instrument", "#38bdf8", "instrument"),
    armed: true,
    inputType: "midi" as const,
    midiInputDevice: "Keyboard",
    midiChannel: 0,
    ...overrides,
  };
}

function armedAudioTrack(name: string, start: number, width = 1): Track {
  return {
    ...createDefaultTrack(name, name, "#fff", "audio"),
    armed: true,
    inputStartChannel: start,
    inputChannelCount: width,
  };
}

const recordedAudio = { trackId: "Guitar", filePath: "C:/take.wav", startTime: 3, duration: 3 };

function startSlowStop(context: "timeline" | "mixer" | "track_control_panel" | "modal" = "timeline", extra: Track[] = []) {
  const guitar = armedAudioTrack("Guitar", 0);
  guitar.clips = [{ id: "earlier", name: "Earlier take", filePath: "C:/old.wav", startTime: 0, duration: 2,
    offset: 0, color: "#123", volumeDB: 0, fadeIn: 0, fadeOut: 0 }];
  const deleteSelectedTracks = vi.fn().mockResolvedValue(undefined);
  const deleteRazorEditContent = vi.fn();
  const deleteWithinTimeSelection = vi.fn();
  const showToast = vi.fn();
  const prior = {
    selectedClipIds: ["earlier"], selectedClipId: "earlier", selectedTrackId: guitar.id, selectedTrackIds: [guitar.id],
    timeSelection: { start: 0, end: 1 }, razorEdits: [{ trackId: guitar.id, start: 0, end: 1 }],
  };
  useDAWStore.setState({
    tracks: [guitar, ...extra], ...prior, showToast, deleteSelectedTracks, deleteRazorEditContent, deleteWithinTimeSelection,
    syncClipsWithBackend: vi.fn().mockResolvedValue(undefined), rippleMode: "off",
    recordSession: { id: "slow", startTime: 3, trackIds: [guitar.id, ...extra.map(track => track.id)] },
    transport: { ...initialState.transport, isPlaying: true, isRecording: true, currentTime: 6 },
  });
  let finish!: (clips: typeof recordedAudio[]) => void;
  const pending = new Promise<typeof recordedAudio[]>(resolve => { finish = resolve; });
  vi.mocked(nativeBridge.getLastCompletedClips).mockReturnValueOnce(pending);
  activateShortcutContext({ kind: context });
  const stop = useDAWStore.getState().stop();
  const pressDelete = (targetIsEditable = false) => dispatchGlobalShortcut({
    key: "Delete", code: "Delete", source: "browser", targetIsEditable,
  }, "windows");
  function expectNoFallback() {
    expect(deleteSelectedTracks).not.toHaveBeenCalled();
    expect(deleteRazorEditContent).not.toHaveBeenCalled();
    expect(deleteWithinTimeSelection).not.toHaveBeenCalled();
    expect(useDAWStore.getState().tracks[0].clips.map(clip => clip.id)).toContain("earlier");
  }
  return { stop, finish, pressDelete, expectNoFallback, prior, showToast };
}

const runningDevice = {
  audioDeviceType: "ASIO", inputDevice: "Interface", outputDevice: "Interface",
  sampleRate: 48000, bufferSize: 32, audioDeviceRunning: true, audioDeviceStatus: "running" as const,
  numInputChannels: 8, numActiveInputChannels: 4, activeInputChannelIndices: [0, 1, 2, 5],
};

describe("transport recording", () => {
  beforeEach(() => {
    commandManager.clear();
    useDAWStore.setState(initialState);
    vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("track-midi");
    vi.spyOn(nativeBridge, "setTrackType").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackRecordArm").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackInputMonitoring").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackInputChannels").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackMIDIInput").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTransportPosition").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTransportPlaying").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTransportRecording").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "startPreparedRecording").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPunchRange").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getLastCompletedClips").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getLastCompletedMIDIClips").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "refreshWaveformPeaks").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getAudioDebugSnapshot").mockResolvedValue({} as any);
    vi.spyOn(nativeBridge, "getMIDIInputDevices").mockResolvedValue(["Keyboard"]);
    vi.spyOn(nativeBridge, "getOpenMIDIDevices").mockResolvedValue(["Keyboard"]);
    vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(true);
  });

  afterEach(() => {
    commandManager.clear();
    resetShortcutContextForTests();
    vi.restoreAllMocks();
    useDAWStore.setState(initialState);
  });

  it("uses the last loop pass for both the visible item and playback, retaining earlier takes", async () => {
    const track = { ...createDefaultTrack("audio", "Audio", "#fff", "audio"), armed: true };
    useDAWStore.setState({ tracks: [track], transport: { ...initialState.transport, isPlaying: true, isRecording: true } });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { trackId: "audio", filePath: "C:/first.wav", startTime: 2, duration: 4 },
      { trackId: "audio", filePath: "C:/first.wav", startTime: 2, duration: 3, sourceOffset: 4 },
    ]);
    await useDAWStore.getState().stop();
    const clip = useDAWStore.getState().tracks[0].clips[0];
    expect(clip.filePath).toBe("C:/first.wav");
    expect(clip.offset).toBe(4);
    expect(clip.takes?.[0].offset).toBe(0);
    expect(clip.takes?.map(take => take.filePath)).toEqual(["C:/first.wav"]);
    expect(useDAWStore.getState().selectedClipIds).toEqual([clip.id]);
    expect(vi.mocked(nativeBridge.addPlaybackClip).mock.calls.some(call => call[1] === clip.filePath && call[4] === 4 && call[8] === clip.id)).toBe(true);
  });

  it("keeps the first partial pass on its own beats through stop, comp, playlist recall and undo", async () => {
    const state = useDAWStore.getState;
    const track = { ...createDefaultTrack("audio", "Audio", "#fff", "audio"), armed: true };
    useDAWStore.setState({ tracks: [track], syncClipsWithBackend: vi.fn(async () => undefined),
      transport: { ...initialState.transport, isPlaying: true, isRecording: true, loopEnabled: true, loopStart: 4, loopEnd: 8 } });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { trackId: "audio", filePath: "C:/cycle.wav", startTime: 6, duration: 2, sourceOffset: 0 },
      { trackId: "audio", filePath: "C:/cycle.wav", startTime: 4, duration: 4, sourceOffset: 2 },
    ]);
    await state().stop();
    const stack = state().tracks[0].clips[0];
    expect(stack.takes![0]).toMatchObject({ startTime: 6, offset: 0, duration: 2, takeStartOffset: 2 });
    const moved = createTakeComp({ ...stack, startTime: 14 });
    expect(moved.sources[1].startTime).toBe(16);
    expect(takeSourceWindow(14, moved.sources[1], 0, 2)).toBeUndefined();
    expect(takeSourceWindow(14, moved.sources[1], 2.5, 5)).toEqual({ start: 2.5, end: 4, fileStart: .5, fileEnd: 2 });
    state().openTakeCompEditor(stack.id);
    state().swipeTakeComp(1, 0, 2);
    expect(state().tracks[0].clips).toEqual([stack]);
    state().swipeTakeComp(1, 0, 4, 0);
    const windows = () => state().tracks[0].clips.map(c => [c.startTime, c.duration, c.offset]);
    expect(windows()).toEqual([[4, 2, 2], [6, 2, 0]]);
    state().undo(); expect(state().tracks[0].clips).toEqual([stack]);
    state().redo(); expect(windows()).toEqual([[4, 2, 2], [6, 2, 0]]);
    state().saveTakeCompPlaylist("Partial");
    const roundTrip = parseValidatedProject(JSON.stringify({ tracks: state().tracks })).tracks as unknown as Track[];
    useDAWStore.setState({ tracks: roundTrip });
    state().swipeTakeComp(0, 0, 4);
    expect(windows()).toEqual([[4, 4, 2]]);
    state().selectTakeCompPlaylist(roundTrip[0].takeComps![0].playlists![0].id);
    expect(windows()).toEqual([[4, 2, 2], [6, 2, 0]]);
    const invalid = structuredClone(roundTrip);
    invalid[0].takeComps![0].playlists![0].regions = [{ id: "too-early", source: 1, start: 0, end: 2 }];
    expect(() => parseValidatedProject(JSON.stringify({ tracks: invalid }))).toThrow(/region range/);
  });

  it("lets the bottom transport record button toggle recording", () => {
    expect(transportBarSource).toContain("await toggleRecord();");
    expect(transportBarSource).not.toContain("if (isRecording) return;");
    expect(transportBarSource).not.toContain("await record();");
  });

  it("does not resume a pending play request after stop", async () => {
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });
    const syncClipsWithBackend = vi.fn(() => syncGate);
    vi.spyOn(nativeBridge, "hasAnyActiveARA").mockResolvedValue(false);
    useDAWStore.setState({
      syncClipsWithBackend,
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: false,
        isPaused: false,
        isRecording: false,
      },
    });

    const playRequest = useDAWStore.getState().play();
    await vi.waitFor(() => expect(syncClipsWithBackend).toHaveBeenCalledTimes(1));
    await useDAWStore.getState().stop();
    releaseSync();
    await playRequest;

    expect(useDAWStore.getState().transport.isPlaying).toBe(false);
    expect(vi.mocked(nativeBridge.setTransportPlaying).mock.calls)
      .not.toContainEqual([true]);
  });

  it("does not resume a pending play request after pause", async () => {
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });
    const syncClipsWithBackend = vi.fn(() => syncGate);
    vi.spyOn(nativeBridge, "hasAnyActiveARA").mockResolvedValue(false);
    useDAWStore.setState({
      syncClipsWithBackend,
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: false,
        isPaused: false,
        isRecording: false,
      },
    });

    const playRequest = useDAWStore.getState().play();
    await vi.waitFor(() => expect(syncClipsWithBackend).toHaveBeenCalledTimes(1));
    useDAWStore.getState().pause();
    releaseSync();
    await playRequest;

    expect(useDAWStore.getState().transport).toMatchObject({
      isPlaying: false,
      isPaused: true,
    });
    expect(vi.mocked(nativeBridge.setTransportPlaying).mock.calls)
      .not.toContainEqual([true]);
  });

  it.each([false, true])("maps the full take before restoring arm or monitoring (already playing: %s)", async isPlaying => {
    useDAWStore.setState({
      tracks: [{ ...armedAudioTrack("Bass", 1), monitorEnabled: true }, armedAudioTrack("Drums", 2, 2), armedInstrumentTrack()],
      transport: { ...initialState.transport, isPlaying, isRecording: false },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
    });
    await useDAWStore.getState().record();
    expect(nativeBridge.setTrackInputChannels).toHaveBeenCalledWith("Drums", 2, 2);
    expect(nativeBridge.setTrackInputMonitoring).toHaveBeenCalledWith("Bass", true);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("Drums", true);
    const lastRoute = Math.max(...vi.mocked(nativeBridge.setTrackInputChannels).mock.invocationCallOrder,
      ...vi.mocked(nativeBridge.setTrackMIDIInput).mock.invocationCallOrder);
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.invocationCallOrder[0]).toBeGreaterThan(lastRoute);
    expect(vi.mocked(nativeBridge.setTrackRecordArm).mock.invocationCallOrder[0]).toBeGreaterThan(lastRoute);
    expect(useDAWStore.getState().transport.isRecording).toBe(true);
  });

  it("does not start a partially routed take when a later input pair is rejected", async () => {
    vi.mocked(nativeBridge.setTrackInputChannels).mockImplementation(async id => id !== "Drums");
    useDAWStore.setState({
      tracks: [{ ...armedAudioTrack("Bass", 1), monitorEnabled: true }, armedAudioTrack("Drums", 2, 2)],
      transport: { ...initialState.transport, isPlaying: false, isRecording: false },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
      showToast: vi.fn(),
    });
    await useDAWStore.getState().record();
    expect(nativeBridge.setTrackInputMonitoring).not.toHaveBeenCalled();
    expect(nativeBridge.setTrackRecordArm).not.toHaveBeenCalled();
    expect(nativeBridge.startPreparedRecording).not.toHaveBeenCalled();
    expect(useDAWStore.getState().transport.isRecording).toBe(false);
    expect(useDAWStore.getState().isPreparingToRecord).toBe(false);
    expect(useDAWStore.getState().showToast).toHaveBeenCalledWith("Could not set recording inputs on Drums.", "error");
  });

  it.each([false, true])("restores playback after rejected recording (already playing: %s)", async (isPlaying) => {
    const showToast = vi.fn();
    vi.mocked(nativeBridge.setTransportRecording).mockResolvedValue(false);
    vi.mocked(nativeBridge.startPreparedRecording).mockResolvedValue(false);
    useDAWStore.setState({
      tracks: [armedInstrumentTrack()],
      transport: { ...initialState.transport, isPlaying, isRecording: false },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
      showToast,
    });
    await useDAWStore.getState().record();
    expect(useDAWStore.getState().transport).toMatchObject({ isPlaying, isRecording: false });
    expect(useDAWStore.getState().recordSession).toBeNull();
    expect(useDAWStore.getState().recordingClips).toEqual([]);
    expect(showToast).toHaveBeenCalledWith("Failed to start recording", "error");
    if (isPlaying) expect(nativeBridge.setTransportPlaying).not.toHaveBeenCalled();
    else expect(nativeBridge.setTransportPlaying).toHaveBeenLastCalledWith(false);
  });

  it.each([false, true])("identifies only missing members of armed audio routes after rejection (already playing: %s)", async (isPlaying) => {
    const showToast = vi.fn();
    vi.mocked(nativeBridge.startPreparedRecording).mockResolvedValue(false);
    vi.mocked(nativeBridge.setTransportRecording).mockResolvedValue(false);
    vi.spyOn(nativeBridge, "getAudioDeviceSetup").mockResolvedValue({ current: runningDevice });
    useDAWStore.setState({
      tracks: [armedAudioTrack("Guitar", 0), armedAudioTrack("Drums", 2, 2), armedAudioTrack("Vocal", 4),
        armedAudioTrack("Bass", 5), { ...armedAudioTrack("Unused", 6), armed: false },
        armedInstrumentTrack({ inputStartChannel: 7 })],
      transport: { ...initialState.transport, isPlaying, isRecording: false },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
      showToast,
    });
    await useDAWStore.getState().record();
    expect(showToast).toHaveBeenCalledWith(
      "Recording failed. Inactive inputs on Drums (4), Vocal (5). Choose active inputs or disarm those tracks.", "error");
    expect(useDAWStore.getState().transport).toMatchObject({ isPlaying, isRecording: false });
  });

  it.each([
    { activeInputChannelIndices: [0, 1, 2, 4] },
    { activeInputChannelIndices: undefined },
    { numActiveInputChannels: 3 },
    { activeInputChannelIndices: [0, 1, 2, 2] },
    { audioDeviceRunning: false },
    { microphonePermissionGranted: false },
  ])("keeps generic failure for active routes or unreliable device data %j", async (overrides) => {
    const showToast = vi.fn();
    vi.mocked(nativeBridge.startPreparedRecording).mockResolvedValue(false);
    vi.spyOn(nativeBridge, "getAudioDeviceSetup").mockResolvedValue({ current: { ...runningDevice, ...overrides } });
    useDAWStore.setState({ tracks: [armedAudioTrack("Vocal", 4)], showToast,
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    await useDAWStore.getState().record();
    expect(showToast).toHaveBeenCalledWith("Failed to start recording", "error");
  });

  it("ignores a late input diagnosis after Stop", async () => {
    let release!: () => void;
    const setup = vi.spyOn(nativeBridge, "getAudioDeviceSetup").mockReturnValue(new Promise(resolve => {
      release = () => resolve({ current: runningDevice });
    }));
    const showToast = vi.fn();
    vi.mocked(nativeBridge.startPreparedRecording).mockResolvedValue(false);
    useDAWStore.setState({ tracks: [armedAudioTrack("Vocal", 4)], showToast,
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const pending = useDAWStore.getState().record();
    await vi.waitFor(() => expect(setup).toHaveBeenCalled());
    await useDAWStore.getState().stop();
    showToast.mockClear();
    release();
    await pending;
    expect(showToast).not.toHaveBeenCalled();
  });

  it("ignores a late permission rejection after Stop", async () => {
    let rejectStart!: (accepted: boolean) => void;
    const start = new Promise<boolean>((resolve) => { rejectStart = resolve; });
    const showToast = vi.fn();
    vi.mocked(nativeBridge.startPreparedRecording).mockReturnValue(start);
    useDAWStore.setState({ tracks: [armedInstrumentTrack()], showToast,
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const pending = useDAWStore.getState().record();
    await vi.waitFor(() => expect(nativeBridge.startPreparedRecording).toHaveBeenCalled());
    await useDAWStore.getState().stop();
    rejectStart(false);
    await pending;
    expect(useDAWStore.getState().transport).toMatchObject({ isPlaying: false, isRecording: false });
    expect(showToast).not.toHaveBeenCalledWith("Failed to start recording", "error");
  });

  it("keeps the playhead and live clips stopped until native writer preparation commits", async () => {
    let finishPreparation!: (accepted: boolean) => void;
    vi.mocked(nativeBridge.startPreparedRecording).mockReturnValue(new Promise(resolve => { finishPreparation = resolve; }));
    useDAWStore.setState({ tracks: [armedInstrumentTrack()],
      transport: { ...initialState.transport, currentTime: 4, isPlaying: false, isRecording: false },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const pending = useDAWStore.getState().record();
    await vi.waitFor(() => expect(nativeBridge.startPreparedRecording).toHaveBeenCalledOnce());
    expect(useDAWStore.getState()).toMatchObject({ isPreparingToRecord: true, recordSession: null, recordingClips: [],
      transport: { currentTime: 4, isPlaying: false, isRecording: false } });
    expect(nativeBridge.setTransportPosition).toHaveBeenCalledWith(4);
    expect(nativeBridge.setTransportPlaying).not.toHaveBeenCalledWith(true);
    expect(nativeBridge.setTransportRecording).not.toHaveBeenCalledWith(true);
    finishPreparation(true);
    await pending;
    expect(useDAWStore.getState()).toMatchObject({ isPreparingToRecord: false,
      transport: { currentTime: 4, isPlaying: true, isRecording: true },
      recordingClips: [{ trackId: "track-midi", startTime: 4 }] });
  });

  it("does not publish a late successful prepared start after Stop", async () => {
    let finishPreparation!: (accepted: boolean) => void;
    vi.mocked(nativeBridge.startPreparedRecording).mockReturnValue(new Promise(resolve => { finishPreparation = resolve; }));
    useDAWStore.setState({ tracks: [armedInstrumentTrack()], selectedClipId: "prior", selectedClipIds: ["prior"],
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const pending = useDAWStore.getState().record();
    await vi.waitFor(() => expect(nativeBridge.startPreparedRecording).toHaveBeenCalledOnce());
    await useDAWStore.getState().stop();
    finishPreparation(true);
    await pending;
    expect(useDAWStore.getState()).toMatchObject({ isPreparingToRecord: false, recordSession: null, recordingClips: [],
      transport: { isPlaying: false, isRecording: false } });
    expect(nativeBridge.setTransportPlaying).toHaveBeenCalledWith(false);
    expect(nativeBridge.setTransportRecording).toHaveBeenCalledWith(false);
    expect(useDAWStore.getState().selectedClipIds).toEqual(["prior"]);
    expect(commandManager.canUndo()).toBe(false);
  });

  it("does not publish a prepared start into a replacement project", async () => {
    let finishPreparation!: (accepted: boolean) => void;
    vi.mocked(nativeBridge.startPreparedRecording).mockReturnValue(new Promise(resolve => { finishPreparation = resolve; }));
    useDAWStore.setState({ tracks: [armedInstrumentTrack()], syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const pending = useDAWStore.getState().record();
    await vi.waitFor(() => expect(nativeBridge.startPreparedRecording).toHaveBeenCalledOnce());
    advanceProjectEpoch();
    useDAWStore.setState({ tracks: [], isPreparingToRecord: false });
    finishPreparation(true);
    await pending;
    expect(useDAWStore.getState()).toMatchObject({ tracks: [], isPreparingToRecord: false, recordSession: null,
      transport: { isPlaying: false, isRecording: false } });
  });

  it("allows a replacement project to record while the old preparation resolves", async () => {
    let finishOldPreparation!: (accepted: boolean) => void;
    vi.mocked(nativeBridge.startPreparedRecording).mockReturnValueOnce(new Promise(resolve => { finishOldPreparation = resolve; }));
    useDAWStore.setState({ tracks: [armedInstrumentTrack()], syncClipsWithBackend: vi.fn().mockResolvedValue(undefined) });
    const oldStart = useDAWStore.getState().record();
    await vi.waitFor(() => expect(nativeBridge.startPreparedRecording).toHaveBeenCalledTimes(1));
    advanceProjectEpoch();
    useDAWStore.setState({ tracks: [armedInstrumentTrack({ id: "replacement-track" })], isPreparingToRecord: false });
    await useDAWStore.getState().toggleRecord();
    expect(nativeBridge.startPreparedRecording).toHaveBeenCalledTimes(2);
    finishOldPreparation(true);
    await oldStart;
    expect(useDAWStore.getState()).toMatchObject({ isPreparingToRecord: false,
      transport: { isPlaying: true, isRecording: true }, recordingClips: [{ trackId: "replacement-track", startTime: 0 }] });
  });

  it("punches in at the playhead captured when record is pressed", async () => {
    const calls: string[] = [];
    vi.mocked(nativeBridge.setTransportRecording).mockImplementation(async (recording) => {
      calls.push(`record:${recording}`);
      return true;
    });
    vi.mocked(nativeBridge.getMIDIInputDevices).mockImplementation(async () => {
      calls.push("get-midi-devices");
      return ["Keyboard"];
    });

    const syncClipsWithBackend = vi.fn().mockResolvedValue(undefined);
    useDAWStore.setState({
      tracks: [armedInstrumentTrack()],
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: true,
        isPaused: false,
        isRecording: false,
        currentTime: 12.345,
      },
      recordingClips: [],
      recordingMIDIPreviews: {},
      syncClipsWithBackend,
    });

    await useDAWStore.getState().record();
    await flushPromises();

    expect(syncClipsWithBackend).not.toHaveBeenCalled();
    expect(nativeBridge.setTransportPlaying).not.toHaveBeenCalled();
    expect(nativeBridge.setTransportRecording).toHaveBeenCalledWith(true);
    expect(useDAWStore.getState().recordingClips).toEqual([
      { trackId: "track-midi", startTime: 12.345 },
    ]);
    expect(calls.indexOf("record:true")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("get-midi-devices")).toBeGreaterThan(calls.indexOf("record:true"));
  });

  it("toggles record to stop when a recording session is active", async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    useDAWStore.setState({
      stop,
      recordSession: { id: "record-session", startTime: 3, trackIds: ["track-midi"] },
      transport: {
        ...useDAWStore.getState().transport,
        isRecording: true,
      },
    });

    await useDAWStore.getState().toggleRecord();

    expect(stop).toHaveBeenCalled();
  });

  it("uses the full stop path when Play/Pause is invoked during recording", async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    useDAWStore.setState({
      stop,
      pause,
      recordSession: { id: "record-session", startTime: 3, trackIds: ["track-midi"] },
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: true,
        isPaused: false,
        isRecording: true,
      },
    });

    await useDAWStore.getState().togglePlayPause();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it("Space stops and finalizes audio and MIDI takes from the active Timeline", async () => {
    const audioTrack = {
      ...createDefaultTrack("track-audio", "Audio", "#f97316", "audio"),
      armed: true,
    };
    const midiTrack = armedInstrumentTrack();

    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      {
        trackId: audioTrack.id,
        filePath: "C:/recordings/take.wav",
        startTime: 2,
        duration: 3,
      },
    ]);
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockResolvedValue([
      {
        trackId: midiTrack.id,
        startTime: 2,
        duration: 3,
        events: [
          { timestamp: 0, type: "noteOn", note: 60, velocity: 96, channel: 1 },
          { timestamp: 1, type: "noteOff", note: 60, velocity: 0, channel: 1 },
        ],
      },
    ]);

    useDAWStore.setState({
      tracks: [audioTrack, midiTrack],
      selectedClipIds: ["old-clip"],
      selectedClipId: "old-clip",
      selectedTrackId: audioTrack.id,
      selectedTrackIds: [audioTrack.id],
      lastSelectedTrackId: audioTrack.id,
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: true,
        isPaused: false,
        isRecording: true,
        currentTime: 5,
      },
      playStartPosition: 2,
      recordSession: {
        id: "space-stop-record-session",
        startTime: 2,
        trackIds: [audioTrack.id, midiTrack.id],
      },
      recordingClips: [
        { trackId: audioTrack.id, startTime: 2 },
        { trackId: midiTrack.id, startTime: 2 },
      ],
      syncMIDITrackToBackend: vi.fn().mockResolvedValue(undefined),
    });

    registerShortcutSurface({ kind: "timeline" }, () => "unmatched");
    activateShortcutContext({ kind: "timeline" });

    expect(dispatchGlobalShortcut({
      key: " ",
      code: "Space",
      source: "browser",
    }, "windows")).toBe(true);

    await vi.waitFor(() => {
      expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledTimes(1);
      expect(nativeBridge.getLastCompletedMIDIClips).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      const completedState = useDAWStore.getState();
      expect(completedState.tracks.find((track) => track.id === audioTrack.id)?.clips)
        .toHaveLength(1);
      expect(completedState.tracks.find((track) => track.id === midiTrack.id)?.midiClips)
        .toHaveLength(1);
    });

    const state = useDAWStore.getState();
    const recordedAudioClip = state.tracks.find((track) => track.id === audioTrack.id)?.clips[0];
    const recordedMIDIClip = state.tracks.find((track) => track.id === midiTrack.id)?.midiClips[0];

    expect(recordedAudioClip).toBeDefined();
    expect(recordedMIDIClip).toBeDefined();
    expect(state.selectedClipIds).toEqual([recordedAudioClip!.id, recordedMIDIClip!.id]);
    expect(state.selectedClipId).toBe(recordedMIDIClip!.id);
    expect(state.selectedTrackId).toBeNull();
    expect(state.selectedTrackIds).toEqual([]);
    expect(state.lastSelectedTrackId).toBeNull();
    expect(state.transport).toMatchObject({
      isPlaying: false,
      isPaused: false,
      isRecording: false,
    });
    expect(state.recordSession).toBeNull();
    expect(state.recordingClips).toEqual([]);
    expect(nativeBridge.setTransportPlaying).toHaveBeenCalledWith(false);
    expect(nativeBridge.setTransportRecording).toHaveBeenCalledWith(false);
  });

  it.each(["timeline", "track_control_panel", "mixer"] as const)(
    "queues a single Delete from %s before the take arrives, without touching older selections", async context => {
      const { stop, finish, pressDelete, expectNoFallback, prior } = startSlowStop(context);
      expect(pressDelete()).toBe(true);
      await vi.waitFor(() => expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledOnce());
      expect(pressDelete()).toBe(true);
      expectNoFallback();
      expect(useDAWStore.getState()).toMatchObject(prior);
      finish([recordedAudio]);
      await stop;
      expectNoFallback();
      expect(useDAWStore.getState().tracks[0].clips).toHaveLength(1);
      expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["RECORD_TAKE", "DELETE_SELECTED_CLIPS"]);
      useDAWStore.getState().undo();
      const restored = useDAWStore.getState();
      expect(restored.selectedClipIds).toEqual([restored.tracks[0].clips[1].id]);
      expect(restored.tracks[0].clips[1].filePath).toBe(recordedAudio.filePath);
      restored.undo();
      expect(useDAWStore.getState()).toMatchObject(prior);
    },
  );

  it.each(["track_control_panel", "mixer"] as const)("routes Delete after a successful %s recording to the new clip", async context => {
    const { stop, finish, pressDelete, expectNoFallback } = startSlowStop(context);
    finish([recordedAudio]);
    await stop;
    expect(getActiveShortcutContext().kind).toBe("timeline");
    expect(pressDelete()).toBe(true);
    expectNoFallback();
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(1);
  });

  it("does not steal focus or queue Delete from a modal or text editor", async () => {
    const { stop, finish, pressDelete, expectNoFallback } = startSlowStop("mixer");
    expect(pressDelete(true)).toBe(false);
    activateShortcutContext({ kind: "modal" });
    pressDelete();
    finish([recordedAudio]);
    await stop;
    expect(getActiveShortcutContext().kind).toBe("modal");
    expectNoFallback();
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(2);
  });

  it.each(["empty", "failed MIDI read", "locked at request", "locked at completion", "frozen"])(
    "never falls back to unrelated content on %s", async condition => {
      const { stop, finish, pressDelete, expectNoFallback, prior } = startSlowStop();
      if (condition === "failed MIDI read") vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockRejectedValueOnce(new Error("MIDI"));
      if (condition === "locked at request") useDAWStore.setState({ globalLocked: true });
      pressDelete();
      useDAWStore.setState({ globalLocked: false });
      if (condition === "locked at completion") useDAWStore.setState({ lockSettings: { ...initialState.lockSettings, items: true } });
      if (condition === "frozen") useDAWStore.setState(s => ({ tracks: s.tracks.map(t => ({ ...t, frozen: true })) }));
      finish(condition === "empty" ? [] : [recordedAudio]);
      await stop;
      expectNoFallback();
      expect(useDAWStore.getState().tracks[0].clips).toHaveLength(condition === "empty" ? 1 : 2);
      expect(commandManager.getUndoStack().map(command => command.type)).toEqual(condition === "empty" ? [] : ["RECORD_TAKE"]);
      if (condition === "empty") expect(useDAWStore.getState()).toMatchObject(prior);
    },
  );

  it.each(["clip", "track", "range", "razor"] as const)(
    "keeps an explicit %s selection during Stop and cancels an earlier Delete", async target => {
      const task = startSlowStop();
      expect(task.pressDelete()).toBe(true);
      const state = useDAWStore.getState();
      switch (target) {
        case "clip": state.selectClip("earlier"); break;
        case "track": useDAWStore.setState({ selectedTrackIds: ["Guitar"], selectedClipId: null, selectedClipIds: [] }); break;
        case "range": state.setTimeSelection(7, 8); break;
        case "razor": useDAWStore.setState({ razorEdits: [{ trackId: "Guitar", start: 10, end: 15 }] }); break;
      }
      const { selectedClipIds, selectedTrackIds, razorEdits, timeSelection } = useDAWStore.getState();
      expect(task.pressDelete()).toBe(true);
      task.finish([recordedAudio]);
      await task.stop;
      const result = useDAWStore.getState();
      expect(result).toMatchObject({ selectedClipIds, selectedTrackIds, razorEdits, timeSelection });
      expect(result.tracks[0].clips).toHaveLength(2);
      task.expectNoFallback();
      expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["RECORD_TAKE"]);
    },
  );

  it.each(["timeline", "track_control_panel", "mixer"] as const)(
    "protects the previous %s selection after an empty take until deliberate reselection", async context => {
      const task = startSlowStop(context);
      task.finish([]);
      await task.stop;
      expect(task.pressDelete()).toBe(true);
      expect(task.pressDelete()).toBe(true);
      task.expectNoFallback();
      expect(useDAWStore.getState()).toMatchObject(task.prior);
      expect(task.showToast).toHaveBeenCalledWith(expect.stringContaining("Select"), "info");
      activateShortcutContext({ kind: "timeline" });
      useDAWStore.setState({ razorEdits: [] });
      useDAWStore.getState().selectClip("earlier");
      expect(task.pressDelete()).toBe(true);
      expect(useDAWStore.getState().tracks[0].clips).toHaveLength(0);
    },
  );

  it.each(["MIDI read error", "missing MIDI", "missing audio"] as const)(
    "protects the surviving part of a take after %s until its clip is reselected", async failure => {
      const extra = failure === "missing audio" ? armedAudioTrack("Bass", 1) : armedInstrumentTrack();
      const task = startSlowStop("timeline", [extra]);
      if (failure === "MIDI read error") vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockRejectedValueOnce(Error("read failed"));
      expect(task.pressDelete()).toBe(true);
      task.finish([recordedAudio]);
      await task.stop;
      expect(task.pressDelete()).toBe(true);
      task.expectNoFallback();
      const state = useDAWStore.getState();
      expect(state.tracks[0].clips).toHaveLength(2);
      expect(state.selectedClipIds).toEqual([state.tracks[0].clips[1].id]);
      state.selectClip(state.selectedClipIds[0]);
      expect(task.pressDelete()).toBe(true);
      expect(useDAWStore.getState().tracks[0].clips).toHaveLength(1);
    },
  );

  it("keeps a second Delete from falling through to the previous time range", async () => {
    const task = startSlowStop();
    task.finish([recordedAudio]);
    await task.stop;
    expect(task.pressDelete()).toBe(true);
    expect(task.pressDelete()).toBe(true);
    task.expectNoFallback();
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(1);
    expect(useDAWStore.getState().timeSelection).toEqual(task.prior.timeSelection);
  });

  it("does not treat detached Delete as deliberate reselection during or after an empty Stop", async () => {
    const task = startSlowStop();
    const request = createDetachedMainActionRequest("track.deleteSelected");
    expect(executeDetachedMainActionRequest(request, getRegisteredAction)).toBe(false);
    task.finish([]);
    await task.stop;
    const preview = extractMixerUISnapshot();
    preview.tracks[0].pan = 0.4;
    applyRemoteMixerUISnapshot(preview);
    cancelPendingMixerRemoteEdit();
    expect(useDAWStore.getState().tracks[0].pan).toBe(0.4);
    expect(useDAWStore.getState().selectedTrackIds).toBe(task.prior.selectedTrackIds);
    expect(executeDetachedMainActionRequest(request, getRegisteredAction)).toBe(false);
    task.expectNoFallback();
  });

  it("protects capture targets from removal, freeze, in-place rendering and export until Stop finishes", async () => {
    const task = startSlowStop();
    useDAWStore.setState({ deleteSelectedTracks: initialState.deleteSelectedTracks });
    const remove = vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
    const freeze = vi.spyOn(nativeBridge, "freezeTrack");
    const chooseFile = vi.spyOn(nativeBridge, "showRenderSaveDialog").mockResolvedValue("");
    try {
      const state = useDAWStore.getState();
      expect(() => beginRenderBatch(useDAWStore.getState)).toThrow(/recording/);
      expect(await state.toggleSelectedTracksFreeze(["Guitar"])).toBe(false);
      await state.removeTrack("Guitar");
      expect(await state.consolidateTrack("Guitar")).toBeNull();
      await state.renderClipInPlace("earlier");
      await state.renderTrackInPlace("Guitar");
      expect(remove).not.toHaveBeenCalled();
      expect(freeze).not.toHaveBeenCalled();
      expect(chooseFile).not.toHaveBeenCalled();
    } finally {
      task.finish([recordedAudio]);
      await task.stop;
    }
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(2);
    await useDAWStore.getState().consolidateTrack("Guitar");
    expect(chooseFile).toHaveBeenCalledOnce();
  });

  it("blocks unrelated speech, dialogue and stem work while native recording results are pending", async () => {
    const { insertNarration } = await import("../services/speechSynthesis");
    const { editProductionDocument } = await import("../services/productionWorkflows");
    const { rehearseDialogueRange } = await import("../services/dialogueRehearsal");
    const { insertStemSet } = await import("../services/stemInsertion");
    const { startStemJob } = await import("../services/stemJobs");
    const { DEFAULT_STEM_OPTIONS } = await import("../utils/stemWorkflow");
    const task = startSlowStop();
    try {
      const state = useDAWStore.getState();
      expect(() => editProductionDocument(state.productionDocument, "Change cue")).toThrow(/Finish the current edit/);
      await expect(rehearseDialogueRange("scene", { start: 1, end: 2 })).rejects.toThrow(/Stop transport/);
      await expect(insertNarration("request", "Guitar")).rejects.toThrow(/Finish the current edit/);
      await expect(startStemJob("Guitar", "earlier", ["Vocals"], DEFAULT_STEM_OPTIONS)).rejects.toThrow(/Finish the current edit/);
      await expect(insertStemSet("request", ["Vocals"])).rejects.toThrow(/Finish the current edit/);
    } finally {
      task.finish([recordedAudio]);
      await task.stop;
    }
  });

  it("rejects a fresh recording while a render owns the project", async () => {
    useDAWStore.setState({ tracks: [armedAudioTrack("Guitar", 0)], showToast: vi.fn() });
    const batch = beginRenderBatch(useDAWStore.getState);
    try {
      await useDAWStore.getState().record();
      expect(nativeBridge.startPreparedRecording).not.toHaveBeenCalled();
      expect(useDAWStore.getState().showToast).toHaveBeenCalledWith(expect.stringContaining("render"), "info");
    } finally { batch.release(); }
  });

  it("blocks tab and project retirement until the take is published", async () => {
    const task = startSlowStop();
    await vi.waitFor(() => expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledOnce());
    const state = useDAWStore.getState();
    const quit = vi.spyOn(nativeBridge, "quitApplication").mockResolvedValue(undefined);
    const reset = vi.spyOn(nativeBridge, "resetClipLauncher").mockResolvedValue(true);
    try {
      expect(await state.addProjectTab("Second")).toBe(false);
      expect(await state.requestCloseProject()).toBe(false);
      expect(await state.requestQuit()).toBe(false);
      expect(await state.requestNewProject()).toBe(false);
      expect(await state.requestOpenProject("C:/other.osproj")).toBe(false);
      expect(await state.newProject()).toBe(false);
      expect(await state.loadProject("C:/other.osproj")).toBe(false);
      expect(quit).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
    } finally {
      task.finish([recordedAudio]);
      await task.stop;
    }
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(2);
  });

  it.each([false, true])("waits for a delayed take before serializing (recovery = %s)", async recoveryOnly => {
    useDAWStore.setState({ projectPath: "C:/session.osproj" });
    const write = vi.spyOn(nativeBridge, "saveProjectToFile").mockResolvedValue(true);
    const task = startSlowStop();
    const save = useDAWStore.getState().saveProject(false, recoveryOnly);
    await vi.waitFor(() => expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledOnce());
    expect(write).not.toHaveBeenCalled();
    task.finish([recordedAudio]);
    await task.stop;
    expect(await save).toBe(true);
    const [, json, recovery] = write.mock.calls[0];
    expect(recovery).toBe(recoveryOnly);
    expect(JSON.parse(json).tracks[0].clips.map((clip: {filePath: string}) => clip.filePath)).toEqual(["C:/old.wav", "C:/take.wav"]);
  });

  it("joins a second Stop and blocks fresh starts until the previous recording has drained", async () => {
    const { stop, finish, showToast } = startSlowStop();
    const secondStop = useDAWStore.getState().stop();
    await useDAWStore.getState().play();
    await useDAWStore.getState().toggleRecord();
    await useDAWStore.getState().pause();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("Finishing recording"), "info");
    expect(nativeBridge.startPreparedRecording).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledOnce());
    expect(nativeBridge.setTransportPlaying).toHaveBeenCalledExactlyOnceWith(false);
    finish([recordedAudio]);
    await Promise.all([secondStop, stop]);
    const state = useDAWStore.getState();
    expect(state.selectedClipIds).toEqual([state.tracks[0].clips[1].id]);
    expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["RECORD_TAKE"]);
  });

  it("discards a queued Delete and stale results when activation changes, even with the same IDs", async () => {
    const old = startSlowStop();
    old.pressDelete();
    await vi.waitFor(() => expect(nativeBridge.getLastCompletedClips).toHaveBeenCalledOnce());
    advanceProjectEpoch();
    const replacement = startSlowStop();
    old.finish([recordedAudio]);
    await old.stop;
    expect(useDAWStore.getState()).toMatchObject(replacement.prior);
    expect(commandManager.canUndo()).toBe(false);
    replacement.finish([{ ...recordedAudio, filePath: "C:/replacement.wav" }]);
    await replacement.stop;
    expect(useDAWStore.getState().tracks[0].clips.map(clip => clip.filePath)).toEqual(["C:/old.wav", "C:/replacement.wav"]);
    expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["RECORD_TAKE"]);
  });

  it("Delete during MIDI sync removes only the new punch clips, in one undoable edit after Record", async () => {
    const guitar = armedAudioTrack("Guitar", 0);
    guitar.clips = [{ id: "old", name: "Earlier take", filePath: "C:/old.wav", startTime: 0, duration: 9,
      offset: 0, color: "#123", volumeDB: 0, fadeIn: 0, fadeOut: 0 }];
    const tracks = [guitar, armedAudioTrack("Bass", 1), armedInstrumentTrack()];
    const razorEdits = [{ trackId: guitar.id, start: 0, end: 1 }];
    const timeSelection = { start: 3, end: 6 };
    let finishSync!: () => void;
    const pending = new Promise<void>(resolve => { finishSync = resolve; });
    const syncMIDI = vi.fn().mockResolvedValue(undefined).mockReturnValueOnce(pending);
    useDAWStore.setState({
      tracks, selectedClipIds: ["old"], selectedClipId: "old", selectedTrackIds: [guitar.id],
      selectedTrackId: guitar.id, razorEdits, timeSelection, rippleMode: "off",
      transport: { ...initialState.transport, isPlaying: true, isRecording: true, currentTime: 7,
        punchEnabled: true, punchStart: 3, punchEnd: 6 },
      recordSession: { id: "punch", startTime: 2, trackIds: tracks.map(track => track.id) },
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined), syncMIDITrackToBackend: syncMIDI,
    });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { trackId: guitar.id, filePath: "C:/lead.wav", startTime: 3, duration: 3 },
      { trackId: "Bass", filePath: "C:/bass.wav", startTime: 3, duration: 3 },
    ]);
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockResolvedValue([
      { trackId: "track-midi", startTime: 3, duration: 3, events: [
        { type: "noteOn", timestamp: 0.1, note: 38, velocity: 87, channel: 10 },
        { type: "noteOff", timestamp: 0.5, note: 38, velocity: 0, channel: 10 },
      ] },
    ]);
    registerShortcutSurface({ kind: "timeline" }, () => "unmatched");
    activateShortcutContext({ kind: "timeline" });
    const stop = useDAWStore.getState().stop();
    await vi.waitFor(() => expect(syncMIDI).toHaveBeenCalled());
    const state = useDAWStore.getState();
    const ids = [state.tracks[0].clips[1].id, state.tracks[1].clips[0].id, state.tracks[2].midiClips[0].id];
    expect(state).toMatchObject({ selectedClipIds: ids, selectedClipId: ids[2], razorEdits: [], timeSelection });
    expect(dispatchGlobalShortcut({ key: "Delete", code: "Delete", source: "browser" }, "windows")).toBe(true);
    finishSync();
    await stop;
    const afterDelete = () => {
      expect(useDAWStore.getState().selectedClipIds).toEqual([]);
      expect(useDAWStore.getState().tracks).toHaveLength(3);
      expect(useDAWStore.getState().tracks.flatMap(t => [...t.clips, ...t.midiClips])).toEqual(guitar.clips);
    };
    afterDelete();
    expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["RECORD_TAKE", "DELETE_SELECTED_CLIPS"]);
    state.undo();
    expect(useDAWStore.getState().selectedClipIds).toEqual(ids);
    state.undo();
    expect(useDAWStore.getState()).toMatchObject({ selectedClipIds: ["old"], selectedTrackIds: [guitar.id], razorEdits, timeSelection });
    state.redo();
    expect(useDAWStore.getState()).toMatchObject({ selectedClipIds: ids, razorEdits: [], timeSelection });
    state.redo();
    afterDelete();
  });

  it("keeps prior selection and razor edits on empty Stop, without making a history entry", async () => {
    const razorEdits = [{ trackId: "track-midi", start: 0, end: 1 }];
    useDAWStore.setState({
      tracks: [armedInstrumentTrack()], selectedClipIds: ["prior"], selectedClipId: "prior", razorEdits,
      recordSession: { id: "midi", startTime: 0, trackIds: ["track-midi"] }, showToast: vi.fn(),
    });
    await useDAWStore.getState().stop();
    expect(useDAWStore.getState()).toMatchObject({ selectedClipIds: ["prior"], selectedClipId: "prior", razorEdits });
    expect(commandManager.canUndo()).toBe(false);
  });

  it("selects the successful audio take and preserves its Undo if the MIDI result fails", async () => {
    const showToast = vi.fn();
    useDAWStore.setState({
      tracks: [armedAudioTrack("Guitar", 0), armedInstrumentTrack()], showToast,
      recordSession: { id: "mixed", startTime: 0, trackIds: ["Guitar", "track-midi"] },
    });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { trackId: "Guitar", filePath: "C:/take.wav", startTime: 0, duration: 3 },
    ]);
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockRejectedValue(new Error("MIDI unavailable"));
    await useDAWStore.getState().stop();
    const state = useDAWStore.getState();
    expect(state.selectedClipIds).toEqual([state.tracks[0].clips[0].id]);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("Could not read completed MIDI"), "error");
    state.undo();
    expect(useDAWStore.getState().tracks[0].clips).toHaveLength(0);
  });

  it("finalizes completed clips when transport sync cleared isRecording but a record session remains", async () => {
    const audioTrack = {
      ...createDefaultTrack("track-audio", "Audio", "#f97316", "audio"),
      armed: false,
    };
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      {
        trackId: audioTrack.id,
        filePath: "C:/recordings/take.wav",
        startTime: 2,
        duration: 3,
      },
    ]);

    useDAWStore.setState({
      tracks: [audioTrack],
      recordSession: { id: "record-session", startTime: 2, trackIds: [audioTrack.id] },
      transport: {
        ...useDAWStore.getState().transport,
        isPlaying: false,
        isPaused: false,
        isRecording: false,
        currentTime: 5,
      },
      playStartPosition: 2,
    });

    await useDAWStore.getState().stop();

    const recordedAudioClip = useDAWStore.getState().tracks[0].clips[0];
    expect(nativeBridge.getLastCompletedClips).toHaveBeenCalled();
    expect(recordedAudioClip).toMatchObject({
      filePath: "C:/recordings/take.wav",
      startTime: 2,
      duration: 3,
    });
  });

  it("warns about a disconnected named input even if it is cached as open and keeps audio recording", async () => {
    const showToast = vi.fn();
    const drums = armedInstrumentTrack({ name: "Drums", type: "midi", midiInputDevice: "TD-17" });
    vi.mocked(nativeBridge.getOpenMIDIDevices).mockResolvedValue(["TD-17"]);
    useDAWStore.setState({
      tracks: [armedAudioTrack("Guitar", 0), drums], showToast,
      syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
    });
    await useDAWStore.getState().record();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("MIDI input unavailable for Drums (TD-17)"), "error");
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalledWith("Keyboard");
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledWith(drums.id, "TD-17", 0);
    expect(nativeBridge.startPreparedRecording).toHaveBeenCalledOnce();
    expect(useDAWStore.getState().transport.isRecording).toBe(true);
  });

  it("rechecks a shared MIDI port once and reports a failed open even with a cached handle", async () => {
    const showToast = vi.fn();
    vi.mocked(nativeBridge.openMIDIDevice).mockResolvedValue(false);
    useDAWStore.setState({
      tracks: [armedInstrumentTrack(), armedInstrumentTrack({ id: "second", name: "Pads", midiInputDevice: "" })],
      showToast, syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
    });
    await useDAWStore.getState().record();
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("Keyboard");
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("Instrument (Keyboard), Pads (Keyboard)"), "error");
  });

  it("does not mistake failed MIDI enumeration for a missing device when the named input opens", async () => {
    const showToast = vi.fn();
    vi.mocked(nativeBridge.getMIDIInputDevices).mockRejectedValue(new Error("Enumeration failed"));
    useDAWStore.setState({
      tracks: [armedInstrumentTrack()], showToast, syncClipsWithBackend: vi.fn().mockResolvedValue(undefined),
    });
    await useDAWStore.getState().record();
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledWith("Keyboard");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("reports an omitted MIDI take alongside successful audio without losing that take or its undo", async () => {
    const showToast = vi.fn();
    const drums = armedInstrumentTrack({ name: "Drums", type: "midi", midiInputDevice: "TD-17", armed: false });
    useDAWStore.setState({
      tracks: [armedAudioTrack("Guitar", 0), drums], showToast,
      recordSession: { id: "band", startTime: 2, trackIds: ["Guitar", drums.id] },
      transport: { ...initialState.transport, isPlaying: true, isRecording: true, currentTime: 5 },
    });
    vi.mocked(nativeBridge.getLastCompletedClips).mockResolvedValue([
      { trackId: "Guitar", filePath: "C:/take.wav", startTime: 2, duration: 3 },
    ]);
    await useDAWStore.getState().stop();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("No MIDI events recorded on Drums (TD-17)"), "info");
    expect(useDAWStore.getState().tracks[0].clips[0].filePath).toBe("C:/take.wav");
    expect(useDAWStore.getState().tracks[1].midiClips).toHaveLength(0);
    expect(useDAWStore.getState().canUndo).toBe(true);
  });

  it("counts controller-only MIDI and names only the missing target from the original session", async () => {
    const showToast = vi.fn();
    const pads = armedInstrumentTrack({ name: "Pads" });
    const drums = armedInstrumentTrack({ id: "drums", name: "Drums", midiInputDevice: "TD-17" });
    useDAWStore.setState({
      tracks: [pads, drums, armedInstrumentTrack({ id: "later", name: "Later" })], showToast,
      recordSession: { id: "midi", startTime: 0, trackIds: [pads.id, drums.id] },
      transport: { ...initialState.transport, isPlaying: true, isRecording: true },
      syncMIDITrackToBackend: vi.fn().mockResolvedValue(undefined),
    });
    vi.mocked(nativeBridge.getLastCompletedMIDIClips).mockResolvedValue([
      { trackId: pads.id, startTime: 0, duration: 1, events: [
        { timestamp: 0.1, type: "cc", controller: 4, value: 51, channel: 10 },
      ] },
      { trackId: drums.id, startTime: 0, duration: 1, events: [] },
    ]);
    await useDAWStore.getState().stop();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(
      "No MIDI events recorded on Drums (TD-17). Check the input and MIDI channel.", "info",
    );
    expect(useDAWStore.getState().tracks[0].midiClips[0].events[0]).toMatchObject({ type: "cc", controller: 4, value: 51 });
  });

  it("prepares MIDI input routing when an instrument track is armed", async () => {
    useDAWStore.setState({
      tracks: [armedInstrumentTrack({ armed: false, midiInputDevice: "" })],
    });

    await useDAWStore.getState().toggleTrackArmed("track-midi");

    expect(nativeBridge.addTrack).toHaveBeenCalledWith("track-midi", "instrument");
    expect(nativeBridge.setTrackType).toHaveBeenCalledWith("track-midi", "instrument");
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("track-midi", true);
    expect(nativeBridge.getMIDIInputDevices).toHaveBeenCalled();
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledWith("Keyboard");
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledWith("track-midi", "", 0);
  });
});

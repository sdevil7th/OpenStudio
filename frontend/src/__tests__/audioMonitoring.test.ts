import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { monitorsAudioInput, useAudioMonitoring } from "../store/audioMonitoring";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { captureSerializedProject } from "../store/actions/project";
import { getRegisteredAction } from "../store/actionRegistry";
import { startMixerUISync } from "../utils/mixerWindowSync";

describe("Audio input monitoring preference", () => {
  const read = useAudioMonitoring.getState;
  beforeEach(() => useAudioMonitoring.setState(useAudioMonitoring.getInitialState()));
  afterEach(() => { vi.restoreAllMocks(); });

  it("starts with monitoring on arm and honours an independent monitor switch", () => {
    expect(read().mode).toBe("automatic");
    for (const armed of [false, true]) {
      for (const monitor of [false, true]) {
        expect(monitorsAudioInput("automatic", armed, monitor)).toBe(armed || monitor);
        expect(monitorsAudioInput("manual", armed, monitor)).toBe(monitor);
        expect(monitorsAudioInput("direct", armed, monitor)).toBe(false);
      }
    }
  });

  it("does not misreport a rejected write or overwrite a pending write", async () => {
    vi.spyOn(nativeBridge, "getAudioMonitoringMode").mockResolvedValue("direct");
    const write = vi.spyOn(nativeBridge, "setAudioMonitoringMode").mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("disconnected")).mockResolvedValue(true);
    await read().load();
    const pending = read().save("automatic");
    expect(read().mode).toBe("direct");
    expect(await read().save("manual")).toBe(false);
    expect(await pending).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
    expect(await read().save("automatic")).toBe(false);
    expect(read().mode).toBe("direct");
    expect(await read().save("manual")).toBe(true);
    expect(read().mode).toBe("manual");
  });

  it("requires an engine response before changing settings, and retries read failures", async () => {
    const load = vi.spyOn(nativeBridge, "getAudioMonitoringMode")
      .mockRejectedValueOnce(new Error("initializing")).mockResolvedValue("manual");
    await read().load();
    expect(read().status).toBe("unavailable");
    expect(await read().save("direct")).toBe(false);
    await Promise.all([read().load(), read().load()]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(read().mode).toBe("manual");
  });
});

describe("live monitoring controls", () => {
  const initial = useDAWStore.getState();
  const state = useDAWStore.getState;
  const audio = () => createDefaultTrack("vocal", "Vocal", "#fff", "audio");
  const midi = () => createDefaultTrack("kit", "Kit", "#fff", "midi");

  beforeEach(() => {
    commandManager.clear();
    useAudioMonitoring.setState({ mode: "automatic", status: "ready" });
    useDAWStore.setState({ tracks: [audio()], selectedTrackIds: ["vocal"], showToast: vi.fn() });
    vi.spyOn(nativeBridge, "setTrackRecordArm").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackInputMonitoring").mockResolvedValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    commandManager.clear();
    useDAWStore.setState(initial);
    useAudioMonitoring.setState(useAudioMonitoring.getInitialState());
  });

  it("actually silences an armed track and restores follow-arm without pinning a live return", async () => {
    await state().toggleTrackArmed("vocal");
    await state().toggleTrackMonitor("vocal");
    expect(state().tracks[0]).toMatchObject({ armed: true, monitorEnabled: false, monitorAutoOff: true });
    expect(nativeBridge.setTrackInputMonitoring).toHaveBeenLastCalledWith("vocal", false, true);
    expect(monitorsAudioInput("automatic", true, false, true)).toBe(false);
    await state().toggleTrackArmed("vocal");
    expect(state().tracks[0]).toMatchObject({ armed: false, monitorEnabled: false, monitorAutoOff: false });
    state().undo();
    await commandManager.whenIdle();
    expect(state().tracks[0]).toMatchObject({ armed: true, monitorEnabled: false, monitorAutoOff: true });
    await state().toggleSelectedTracksMonitor();
    expect(nativeBridge.setTrackInputMonitoring).toHaveBeenLastCalledWith("vocal", false, false);
    expect(state().tracks[0]).toMatchObject({ armed: true, monitorEnabled: false, monitorAutoOff: false });
    state().undo();
    await commandManager.whenIdle();
    expect(state().tracks[0].monitorAutoOff).toBe(true);
  });

  it("rolls back a linked arm if native input access fails", async () => {
    useDAWStore.setState({ tracks: [audio(), { ...audio(), id: "other" }], selectedTrackIds: ["vocal", "other"] });
    vi.mocked(nativeBridge.setTrackRecordArm).mockImplementation(async (id, armed) => id !== "other" || !armed);
    expect(await state().toggleSelectedTracksArmed()).toBe(false);
    expect(state().tracks.every(track => !track.armed)).toBe(true);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenLastCalledWith("vocal", false);
    expect(commandManager.canUndo()).toBe(false);
    expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("permission"), "error");
  });

  it("blocks Direct mode live audio from shortcuts, track actions and NAM leases", async () => {
    useAudioMonitoring.setState({ mode: "direct" });
    expect(getRegisteredAction("track.toggleSelectedMonitor")?.canHandleShortcut?.()).toBe(false);
    expect(await state().toggleSelectedTracksMonitor()).toBe(false);
    await state().toggleTrackMonitor("vocal");
    expect(await state().setTrackMonitorTransient("vocal", true)).toBe(false);
    expect(nativeBridge.setTrackInputMonitoring).not.toHaveBeenCalled();
    expect(commandManager.canUndo()).toBe(false);
  });

  it("opens each already connected MIDI port once on Monitor, even in Direct mode", async () => {
    useAudioMonitoring.setState({ mode: "direct" });
    useDAWStore.setState({ tracks: [audio(), midi()], selectedTrackIds: ["vocal", "kit"] });
    vi.spyOn(nativeBridge, "getMIDIInputDevices").mockResolvedValue(["TD-17", "Keys", "TD-17"]);
    const open = vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(true);
    expect(await state().toggleSelectedTracksMonitor()).toBe(true);
    expect(open.mock.calls).toEqual([["TD-17"], ["Keys"]]);
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.calls).toEqual([["kit", true]]);
    expect(state().tracks[1].armed).toBe(false);
  });

  it("does not persist a temporary NAM return", async () => {
    await state().setTrackMonitorTransient("vocal", true);
    expect(state().tracks[0].previewMonitorActive).toBe(true);
    const saved = await captureSerializedProject(state());
    expect(saved.tracks[0].monitorEnabled).toBe(false);
    expect(saved.tracks[0]).not.toHaveProperty("previewMonitorActive");
    await state().toggleTrackMonitor("vocal");
    expect(state().tracks[0]).toMatchObject({ previewMonitorActive: false, monitorEnabled: false });
  });

  it("publishes device mode changes to an already detached mixer", () => {
    const publish = vi.spyOn(nativeBridge, "publishMixerUISnapshot").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "subscribe").mockReturnValue(() => {});
    const stop = startMixerUISync();
    try {
      useAudioMonitoring.setState({ mode: "direct" });
      const calls = publish.mock.calls;
      expect(calls[calls.length - 1][0].payload).toMatchObject({ audioMonitoringMode: "direct" });
    } finally { stop(); }
  });
});

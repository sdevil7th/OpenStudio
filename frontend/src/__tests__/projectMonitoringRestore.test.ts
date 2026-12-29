import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { advanceProjectEpoch } from "../utils/projectLifetime";

const initial = useDAWStore.getState();
const state = useDAWStore.getState;
const path = "C:/test.osproj";
const stage = [{ automationKey: "limiter", name: "Limiter", type: "builtin", pluginPath: "OpenStudio Limiter",
  pluginFormat: "Built-in", state: "limiter", bypassed: false, forceFloat: false }];

describe("restoring live inputs", () => {
  beforeEach(() => {
    commandManager.clear();
    useDAWStore.setState({ ...initial, tracks: [], showToast: vi.fn() });
    const tracks = [
      { ...createDefaultTrack("bass", "Bass", "#abc", "audio"), inputType: "mono", inputStartChannel: 1, inputChannelCount: 1,
        armed: true, monitorEnabled: true, inputFXPaths: ["OpenStudio Gate"], inputFXStates: ["gate"],
        trackFXPaths: ["OpenStudio NAM Rack"], trackFXStates: ["bass rack"] },
      { ...createDefaultTrack("drums", "Drums", "#def", "audio"), inputStartChannel: 2, inputChannelCount: 2,
        armed: true, monitorEnabled: false },
      { ...createDefaultTrack("guitar", "Guitar", "#123", "audio"), inputType: "mono", inputStartChannel: 0, inputChannelCount: 1,
        armed: false, monitorEnabled: true },
    ];
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(JSON.stringify({
      tracks, masterFXStageState: stage, monitorFXStageState: stage,
    }));
    vi.spyOn(nativeBridge, "getMasterFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getMonitoringFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge, "getNAMLibrary").mockResolvedValue({ installed: [] } as any);
    vi.spyOn(nativeBridge, "getBuiltInPluginState").mockResolvedValue({ modelState: { ampModelPath: "C:/amp.nam" } });
    vi.spyOn(nativeBridge, "fileExists").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackInputChannels").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setPluginState").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "removeTrackFX").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "replaceTrackSends").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setFXStageState").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackInputMonitoring").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackRecordArm").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackMIDIInput").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "getMIDIInputDevices").mockResolvedValue(["TD-17", "Keys", "TD-17"]);
    vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    commandManager.clear();
    useDAWStore.setState(initial);
  });

  it.each([true, false])("opens without a frame when the WebView is hidden before or during a paint (hidden initially: %s)", async hidden => {
    const request = vi.fn(() => 42);
    const cancel = vi.fn();
    vi.stubGlobal("document", { hidden });
    vi.stubGlobal("requestAnimationFrame", request);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    try {
      expect(await state().loadProject(path)).toBe(true);
      if (hidden) expect(request).not.toHaveBeenCalled();
      else expect(cancel).toHaveBeenCalledWith(42);
      expect(nativeBridge.loadProjectFromFile).toHaveBeenCalledTimes(1);
      expect(state().isProjectLoading).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  function expectNoLiveInputs() {
    expect(nativeBridge.setTrackInputMonitoring).not.toHaveBeenCalled();
    expect(nativeBridge.setTrackRecordArm).not.toHaveBeenCalled();
    expect(state().tracks.every(track => !track.armed && !track.monitorEnabled)).toBe(true);
  }

  function loadMIDITracks() {
    const tracks = [
      { ...createDefaultTrack("kit", "Kit", "#fff", "midi"), armed: true, midiChannel: 10 },
      { ...createDefaultTrack("synth", "Synth", "#fff", "instrument"), monitorEnabled: true, midiInputDevice: "" },
      { ...createDefaultTrack("pads", "Pads", "#fff", "midi"), armed: true, midiInputDevice: "TD-17", midiChannel: 3 },
      { ...createDefaultTrack("copy", "Copy", "#fff", "midi"), midiInputDevice: "TD-17" },
    ];
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({ tracks }));
    return state().loadProject(path);
  }

  it("restores an automatic monitoring opt-out before arming without a transient live return", async () => {
    const track = { ...createDefaultTrack("vocal", "Vocal", "#abc", "audio"), armed: true, monitorAutoOff: true };
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({ tracks: [track] }));
    expect(await state().loadProject(path)).toBe(true);
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.calls).toEqual([["vocal", false, true]]);
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(nativeBridge.setTrackRecordArm).mock.invocationCallOrder[0]);
    expect(state().tracks[0]).toMatchObject({ armed: true, monitorEnabled: false, monitorAutoOff: true });
  });

  it("opens each available MIDI port once after both saved live switches succeed, without remapping All Inputs", async () => {
    expect(await loadMIDITracks()).toBe(true);
    expect(nativeBridge.getMIDIInputDevices).toHaveBeenCalledTimes(1);
    expect(vi.mocked(nativeBridge.openMIDIDevice).mock.calls).toEqual([["TD-17"], ["Keys"]]);
    const lastSwitch = Math.max(...vi.mocked(nativeBridge.setTrackRecordArm).mock.invocationCallOrder,
      ...vi.mocked(nativeBridge.setTrackInputMonitoring).mock.invocationCallOrder);
    expect(vi.mocked(nativeBridge.getMIDIInputDevices).mock.invocationCallOrder[0]).toBeGreaterThan(lastSwitch);
    expect(vi.mocked(nativeBridge.openMIDIDevice).mock.invocationCallOrder[0]).toBeGreaterThan(lastSwitch);
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledWith("kit", "", 10);
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledWith("synth", "", 0);
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledWith("pads", "TD-17", 3);
    expect(state().tracks.map(t => [t.id, t.midiInputDevice, t.armed, t.monitorEnabled])).toEqual([
      ["kit", undefined, true, false], ["synth", "", false, true],
      ["pads", "TD-17", true, false], ["copy", "TD-17", false, false],
    ]);
    expect(state().isModified).toBe(false);
  });

  it.each(["midi", "instrument"] as const)("opens All Inputs on a monitored, unarmed %s track", async type => {
    const track = { ...createDefaultTrack("monitor", "Monitor", "#fff", type), monitorEnabled: true };
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({ tracks: [track] }));
    expect(await state().loadProject(path)).toBe(true);
    expect(nativeBridge.getMIDIInputDevices).toHaveBeenCalledTimes(1);
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledTimes(2);
    expect(nativeBridge.setTrackRecordArm).not.toHaveBeenCalled();
  });

  it("keeps inactive or record-safe omni inputs idle and requests a saved named port even when unplugged", async () => {
    const tracks = [
      createDefaultTrack("idle", "Idle", "#fff", "midi"),
      { ...createDefaultTrack("safe", "Safe", "#fff", "instrument"), armed: true, recordSafe: true },
      { ...createDefaultTrack("kit", "Kit", "#fff", "midi"), armed: true, midiInputDevice: "Missing kit" },
    ];
    vi.mocked(nativeBridge.openMIDIDevice).mockResolvedValue(false);
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({ tracks }));
    expect(await state().loadProject(path)).toBe(true);
    expect(nativeBridge.getMIDIInputDevices).not.toHaveBeenCalled();
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("Missing kit");
    expect(state().tracks[2]).toMatchObject({ armed: true, midiInputDevice: "Missing kit" });
    expect(state().isModified).toBe(false);
    expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("Missing kit"), "warning");
  });

  it.each(["graph", "arm"])("never opens MIDI ports after rejected %s activation", async failure => {
    if (failure === "graph") vi.mocked(nativeBridge.replaceTrackSends).mockResolvedValueOnce(false);
    else vi.mocked(nativeBridge.setTrackRecordArm).mockResolvedValueOnce(false);
    expect(await loadMIDITracks()).toBe(true);
    expect(nativeBridge.getMIDIInputDevices).not.toHaveBeenCalled();
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalled();
    expect(state().tracks.every(track => !track.armed && !track.monitorEnabled)).toBe(true);
  });

  it("still requests named ports when enumeration fails and leaves other inputs usable", async () => {
    vi.mocked(nativeBridge.getMIDIInputDevices).mockRejectedValue(new Error("MIDI temporarily busy"));
    expect(await loadMIDITracks()).toBe(true);
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("TD-17");
    expect(state().tracks[0].armed).toBe(true);
    expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("Could not check MIDI inputs"), "warning");
  });

  it.each(["enumerate", "open"])("drops stale %s results before requesting other ports in a replacement project", async stage => {
    if (stage === "enumerate") vi.mocked(nativeBridge.getMIDIInputDevices).mockImplementationOnce(async () => {
      advanceProjectEpoch();
      return ["Keys"];
    });
    else vi.mocked(nativeBridge.openMIDIDevice).mockImplementationOnce(async () => {
      advanceProjectEpoch();
      return true;
    });
    expect(await loadMIDITracks()).toBe(false);
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledTimes(stage === "enumerate" ? 0 : 1);
    expect(state().showToast).not.toHaveBeenCalledWith(expect.stringContaining("Loaded project"), "success");
  });

  it("restores only the saved switches after all channels, FX, sends and NAM files are ready", async () => {
    let resume!: (available: boolean) => void;
    const pending = new Promise<boolean>(resolve => { resume = resolve; });
    vi.mocked(nativeBridge.fileExists).mockImplementation(async file => file === "C:/amp.nam" ? pending : true);
    const loading = state().loadProject(path);
    try {
      await vi.waitFor(() => expect(nativeBridge.fileExists).toHaveBeenCalledWith("C:/amp.nam"));
      expect(state().tracks).toHaveLength(3);
      expect(nativeBridge.setTrackInputChannels).toHaveBeenCalledWith("bass", 1, 1);
      expect(nativeBridge.setTrackInputChannels).toHaveBeenCalledWith("drums", 2, 2);
      expect(nativeBridge.setPluginState).toHaveBeenCalledWith("bass", 0, true, "gate");
      expect(nativeBridge.setPluginState).toHaveBeenCalledWith("bass", 0, false, "bass rack");
      expect(nativeBridge.replaceTrackSends).toHaveBeenCalledTimes(3);
      expect(nativeBridge.setFXStageState).toHaveBeenCalledWith("master", stage);
      expect(nativeBridge.setFXStageState).toHaveBeenCalledWith("monitor", stage);
      expectNoLiveInputs();
    } finally {
      resume(true);
      await loading;
    }
    expect(await loading).toBe(true);
    expect(nativeBridge.getMIDIInputDevices).not.toHaveBeenCalled();
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalled();
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.calls).toEqual([["bass", true], ["guitar", true]]);
    expect(vi.mocked(nativeBridge.setTrackRecordArm).mock.calls).toEqual([["bass", true], ["drums", true]]);
    expect(state().tracks.map(track => [track.id, track.armed, track.monitorEnabled])).toEqual([
      ["bass", true, true], ["drums", true, false], ["guitar", false, true],
    ]);
    expect(state().isModified).toBe(false);
  });

  it.each(["sends", "rack state", "monitor FX", "missing NAM", "bypassed FX", "fader"])(
    "keeps all live inputs off when the saved graph is incomplete (%s)", async failure => {
      if (failure === "sends") vi.mocked(nativeBridge.replaceTrackSends).mockResolvedValueOnce(false);
      if (failure === "rack state") vi.mocked(nativeBridge.setPluginState).mockImplementation(async (_, __, input) => input);
      if (failure === "monitor FX") vi.mocked(nativeBridge.setFXStageState).mockImplementation(async chain => chain !== "monitor");
      if (failure === "missing NAM") vi.mocked(nativeBridge.fileExists).mockResolvedValue(false);
      if (failure === "fader") vi.spyOn(nativeBridge, "setTrackVolume").mockResolvedValueOnce(false);
      expect(await state().loadProject(path, { bypassFX: failure === "bypassed FX" })).toBe(true);
      expectNoLiveInputs();
      expect(state().isModified).toBe(true);
      expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("input monitoring are off"), expect.any(String));
    },
  );

  it("never admits default channels when the input mapping fails", async () => {
    vi.mocked(nativeBridge.setTrackInputChannels).mockResolvedValueOnce(false);
    expect(await state().loadProject(path)).toBe(false);
    expectNoLiveInputs();
    expect(state().projectRestoreError).toMatch(/input channels on Bass/);
  });

  it("disables previously admitted inputs if a later monitoring request is rejected", async () => {
    vi.mocked(nativeBridge.setTrackInputMonitoring).mockImplementation(async (id, on) => !on || id !== "guitar");
    expect(await state().loadProject(path)).toBe(true);
    expect(nativeBridge.setTrackInputMonitoring).toHaveBeenCalledWith("bass", false);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("bass", false);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("drums", false);
    expect(state().tracks.every(track => !track.armed && !track.monitorEnabled)).toBe(true);
    expect(state().showToast).toHaveBeenCalledWith(expect.stringContaining("Guitar: input monitoring was rejected"), "error");
  });

  it("fails the restore if a previously enabled input cannot be confirmed off", async () => {
    vi.mocked(nativeBridge.setTrackInputMonitoring).mockImplementation(async (id, on) => id === "guitar" ? !on : on);
    expect(await state().loadProject(path)).toBe(false);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("drums", false);
    expect(state().projectRestoreError).toMatch(/Could not confirm that live inputs were disabled/);
  });

  it("does not send delayed switches to a replacement session with the same track IDs", async () => {
    vi.mocked(nativeBridge.setTrackInputMonitoring).mockImplementationOnce(async () => {
      advanceProjectEpoch();
      return false;
    });
    expect(await state().loadProject(path)).toBe(false);
    expect(vi.mocked(nativeBridge.setTrackInputMonitoring).mock.calls).toEqual([["bass", true]]);
    expect(nativeBridge.setTrackRecordArm).not.toHaveBeenCalled();
  });
});

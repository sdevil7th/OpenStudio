import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { changeMIDIInput, reconnectMIDIInput, refreshAllMIDIInputs } from "../utils/midiInput";
import { retireProjectActivation } from "../utils/projectLifetime";

const initial = useDAWStore.getState();
const showToast = vi.fn();

describe("MIDI input recovery", () => {
  beforeEach(() => {
    commandManager.clear();
    showToast.mockReset();
    useDAWStore.setState({
      ...initial,
      showToast,
      tracks: [{
        ...createDefaultTrack("kit", "Drums", "#fff", "instrument"),
        armed: true, midiInputDevice: "TD-17", midiChannel: 10,
      }],
    });
    vi.spyOn(nativeBridge, "hasNativeBackend").mockReturnValue(true);
    vi.spyOn(nativeBridge, "getMIDIInputDevices").mockResolvedValue(["TD-17", "Keys"]);
    vi.spyOn(nativeBridge, "closeMIDIDevice").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "openMIDIDevice").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackMIDIInput").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("kit");
    vi.spyOn(nativeBridge, "setTrackType").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "setTrackRecordArm").mockResolvedValue(true);
  });

  afterEach(() => {
    commandManager.clear();
    useDAWStore.setState(initial);
    vi.restoreAllMocks();
  });

  it("acquires newly attached hardware only for live All Inputs routes", async () => {
    const open = vi.spyOn(nativeBridge, "getOpenMIDIDevices").mockResolvedValue(["Keys"]);
    await refreshAllMIDIInputs(["TD-17", "Keys"]);
    expect(open).not.toHaveBeenCalled();
    const track = { ...useDAWStore.getState().tracks[0], midiInputDevice: "" };
    useDAWStore.setState({ tracks: [track] });
    await refreshAllMIDIInputs(["TD-17", "Keys", "TD-17"]);
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("TD-17");
    useDAWStore.setState({ tracks: [{ ...track, armed: false, monitorEnabled: false }] });
    await refreshAllMIDIInputs(["Other"]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(nativeBridge.closeMIDIDevice).not.toHaveBeenCalled();
  });

  it("ignores incoming All Inputs hotplug results for a retired project", async () => {
    vi.spyOn(nativeBridge, "getOpenMIDIDevices").mockResolvedValue([]);
    useDAWStore.setState({ tracks: [{ ...useDAWStore.getState().tracks[0], midiInputDevice: "" }] });
    const pending = refreshAllMIDIInputs(["TD-17"]);
    retireProjectActivation();
    await pending;
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalled();
  });

  it("reopens one shared input once, without changing any track or history", async () => {
    const tracks = useDAWStore.getState().tracks;
    await Promise.all([reconnectMIDIInput("TD-17"), reconnectMIDIInput("TD-17")]);
    expect(nativeBridge.closeMIDIDevice).toHaveBeenCalledExactlyOnceWith("TD-17");
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("TD-17");
    expect(nativeBridge.setTrackMIDIInput).not.toHaveBeenCalled();
    expect(useDAWStore.getState().tracks).toBe(tracks);
    expect(commandManager.canUndo()).toBe(false);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("TD-17 reopened"), "success");
  });

  it("keeps the named input when only another port is present", async () => {
    vi.mocked(nativeBridge.getMIDIInputDevices).mockResolvedValue(["Keys"]);
    await reconnectMIDIInput("TD-17");
    expect(nativeBridge.closeMIDIDevice).not.toHaveBeenCalled();
    expect(nativeBridge.openMIDIDevice).not.toHaveBeenCalled();
    expect(useDAWStore.getState().tracks[0].midiInputDevice).toBe("TD-17");
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("TD-17 is unavailable"), "error");
  });

  it("rejects reconnect while playing or if preparation starts during enumeration", async () => {
    useDAWStore.setState({ transport: { ...initial.transport, isPlaying: true } });
    await reconnectMIDIInput("TD-17");
    expect(nativeBridge.getMIDIInputDevices).not.toHaveBeenCalled();
    useDAWStore.setState({ transport: initial.transport });
    const operation = reconnectMIDIInput("TD-17");
    useDAWStore.setState({ isPreparingToRecord: true });
    await operation;
    expect(nativeBridge.closeMIDIDevice).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(2);
  });

  it("does not close an input after a tab switch during enumeration", async () => {
    const operation = reconnectMIDIInput("TD-17");
    retireProjectActivation();
    await operation;
    expect(nativeBridge.closeMIDIDevice).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("always finishes a successful close even if the project changes meanwhile", async () => {
    vi.mocked(nativeBridge.closeMIDIDevice).mockImplementation(async () => {
      retireProjectActivation();
      return true;
    });
    await reconnectMIDIInput("TD-17");
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledExactlyOnceWith("TD-17");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("reports an unsuccessful open and lets the user retry the same port", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(nativeBridge.openMIDIDevice).mockResolvedValueOnce(false);
    await reconnectMIDIInput("TD-17");
    expect(showToast).toHaveBeenLastCalledWith(expect.stringContaining("Could not reopen TD-17"), "error");
    await reconnectMIDIInput("TD-17");
    expect(showToast).toHaveBeenLastCalledWith(expect.stringContaining("TD-17 reopened"), "success");
  });

  it("revalidates each distinct port in All Inputs and restores channel, route and arm through history", async () => {
    vi.mocked(nativeBridge.getMIDIInputDevices).mockResolvedValue(["TD-17", "Keys", "TD-17"]);
    await changeMIDIInput("kit", { midiInputDevice: "" });
    expect(nativeBridge.openMIDIDevice).toHaveBeenCalledTimes(2);
    expect(nativeBridge.setTrackRecordArm).toHaveBeenCalledWith("kit", true);
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenLastCalledWith("kit", "", 10);
    await changeMIDIInput("kit", { midiChannel: 0 });
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenLastCalledWith("kit", "", 0);
    for (let i = 0; i < 2; ++i) {
      expect(commandManager.undo()).toBe(true);
      expect(await commandManager.whenIdle()).toBe(true);
    }
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenLastCalledWith("kit", "TD-17", 10);
    expect(useDAWStore.getState().tracks[0]).toMatchObject({ midiInputDevice: "TD-17", midiChannel: 10, armed: true });
    for (let i = 0; i < 2; ++i) {
      expect(commandManager.redo()).toBe(true);
      expect(await commandManager.whenIdle()).toBe(true);
    }
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenLastCalledWith("kit", "", 0);
    expect(useDAWStore.getState().tracks[0]).toMatchObject({ midiInputDevice: "", midiChannel: 0, armed: true });
  });

  it("never commits a rejected or stale route change", async () => {
    vi.mocked(nativeBridge.setTrackMIDIInput).mockResolvedValueOnce(false);
    await changeMIDIInput("kit", { midiInputDevice: "Keys" });
    expect(commandManager.canUndo()).toBe(false);
    const change = changeMIDIInput("kit", { midiInputDevice: "Keys" });
    retireProjectActivation();
    await change;
    expect(nativeBridge.setTrackMIDIInput).toHaveBeenCalledTimes(1);
    expect(useDAWStore.getState().tracks[0].midiInputDevice).toBe("TD-17");
    expect(commandManager.canUndo()).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import type { FXStageSlotState } from "../services/fxStageState";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";

const initial = useDAWStore.getState();
const trackId = "guitar";
const gain = "OpenStudio Gain Phase";
const comp = "OpenStudio Compressor";
const vendor = "VST3-Fixture-faea5362-12345678";
const script = "C:/JSFX/extensionless";

type TestSlot = { name: string; type: string; state: string; bypassed?: boolean };
const builtin = (name: string, state = ""): TestSlot => ({ name, type: "builtin", state });
function installTrackChain(input: boolean, live: TestSlot[]) {
  const list = vi.spyOn(nativeBridge, input ? "getTrackInputFX" : "getTrackFX").mockImplementation(async () =>
    live.map((slot, index) => ({ ...slot, pluginPath: slot.name, index })));
  const addBuiltIn = vi.spyOn(nativeBridge, "addTrackBuiltInFX").mockImplementation(async (_track, name, isInput) => {
    if (isInput !== input) throw new Error("Wrong chain");
    live.push(builtin(name));
    return true;
  });
  const addExternal = vi.spyOn(nativeBridge, input ? "addTrackInputFX" : "addTrackFX").mockImplementation(async (_track, name) => {
    if (name !== vendor) return false;
    live.push({ name, type: "vst3", state: "" });
    return true;
  });
  const addScript = vi.spyOn(nativeBridge, "addTrackJSFX").mockImplementation(async (_track, name, isInput) => {
    if (isInput !== input || name !== script) return false;
    live.push({ name, type: "jsfx", state: "" });
    return true;
  });
  const remove = vi.spyOn(nativeBridge, input ? "removeTrackInputFX" : "removeTrackFX").mockImplementation(async (_track, index) => {
    if (!live[index]) return false;
    live.splice(index, 1);
    return true;
  });
  vi.spyOn(nativeBridge, "getPluginState").mockImplementation(async (_track, i) => live[i].state);
  vi.spyOn(nativeBridge, "setPluginState").mockImplementation(async (_track, i, _input, state) => {
    live[i].state = state;
    return true;
  });
  vi.spyOn(nativeBridge, input ? "bypassTrackInputFX" : "bypassTrackFX").mockImplementation(async (_track, i, bypassed) => {
    live[i].bypassed = bypassed;
    return true;
  });
  return { list, addBuiltIn, addExternal, addScript, remove };
}

function recall(pluginIds: string[], chain: "input" | "track" | "master" = "track") {
  useDAWStore.setState({ fxChainPresets: [{ name: "Guitar chain", plugins: pluginIds.map(pluginId => ({ pluginId })) }] });
  return useDAWStore.getState().loadFXChainPreset(trackId, 0, chain);
}

describe("FX chain preset recall", () => {
  beforeEach(() => {
    commandManager.clear();
    useDAWStore.setState({ tracks: [createDefaultTrack(trackId, "Guitar DI", "#555", "audio", [])], isModified: false });
    vi.spyOn(nativeBridge, "getAvailableBuiltInFX").mockResolvedValue([gain, comp].map(name => ({ name, category: "Effects" })));
    vi.spyOn(nativeBridge, "getAvailableJSFX").mockResolvedValue([{ name: "Script", filePath: script, author: "test", isStock: false, type: "jsfx", tags: [] }]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    commandManager.clear();
    useDAWStore.setState(initial);
  });

  it("recalls stock effects by legacy name and undoes/restores the original order, state and bypass in one entry", async () => {
    const original = [{ ...builtin(comp, "saved-comp"), bypassed: true }, builtin(gain, "saved-gain")];
    const live = structuredClone(original);
    const { addExternal, remove } = installTrackChain(false, live);
    await recall([gain, comp]);
    expect(live).toEqual([builtin(gain), builtin(comp)]);
    expect(addExternal).not.toHaveBeenCalled();
    expect(remove.mock.calls).toEqual([[trackId, 1], [trackId, 0]]);
    expect(useDAWStore.getState().tracks[0].trackFxCount).toBe(2);
    expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["LOAD_TRACK_FX_CHAIN_PRESET"]);
    expect(commandManager.undo()).toBe(true);
    expect(await commandManager.whenIdle()).toBe(true);
    expect(live).toEqual(original);
    expect(commandManager.redo()).toBe(true);
    expect(await commandManager.whenIdle()).toBe(true);
    expect(live).toEqual([builtin(gain), builtin(comp)]);
  });

  it("removes a staged insert and preserves the live originals when the next legacy reference cannot load", async () => {
    const original = { ...builtin(comp, "keep"), bypassed: true };
    const live = [original];
    const { remove } = installTrackChain(false, live);
    await recall([gain, "VST3-missing"]);
    expect(live).toEqual([original]);
    expect(live[0]).toBe(original);
    expect(remove.mock.calls).toEqual([[trackId, 1]]);
    expect(commandManager.getUndoStack()).toEqual([]);
    expect(useDAWStore.getState().isModified).toBe(false);
  });

  it("restores removed original inserts if the engine refuses a later removal", async () => {
    const original = [builtin(comp, "first"), builtin(gain, "second")];
    const live = structuredClone(original);
    const { remove } = installTrackChain(false, live);
    const nativeRemove = remove.getMockImplementation()!;
    remove.mockImplementationOnce(nativeRemove).mockResolvedValueOnce(false);
    await recall([comp]);
    expect(live).toEqual(original);
    expect(commandManager.getUndoStack()).toEqual([]);
    expect(useDAWStore.getState().isModified).toBe(false);
  });

  it("dispatches stock, JSFX catalog paths and the exact external identifier on the input chain", async () => {
    const live: TestSlot[] = [];
    const { addBuiltIn, addScript, addExternal } = installTrackChain(true, live);
    await recall([gain, script, vendor], "input");
    expect(addBuiltIn).toHaveBeenCalledWith(trackId, gain, true);
    expect(addScript).toHaveBeenCalledWith(trackId, script, true);
    expect(addExternal).toHaveBeenCalledWith(trackId, vendor, false);
    expect(live.map(slot => slot.type)).toEqual(["builtin", "jsfx", "vst3"]);
    expect(useDAWStore.getState().tracks[0].inputFxCount).toBe(3);
  });

  it("prepares Master presets through the atomic stage API", async () => {
    let live: FXStageSlotState[] = [];
    vi.spyOn(nativeBridge, "getFXStageState").mockImplementation(async () => structuredClone(live));
    vi.spyOn(nativeBridge, "getAvailablePlugins").mockResolvedValue([{ identifier: vendor, name: "Vendor", pluginFormat: "VST3" }]);
    const setStage = vi.spyOn(nativeBridge, "setFXStageState").mockImplementation(async (_chain, slots) => {
      live = structuredClone(slots);
      return true;
    });
    const remove = vi.spyOn(nativeBridge, "removeMasterFX");
    await recall([gain, vendor], "master");
    expect(live.map(slot => [slot.name, slot.type, slot.pluginPath])).toEqual([[gain, "builtin", gain], ["Vendor", "plugin", vendor]]);
    expect(setStage).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(commandManager.getUndoStack().map(command => command.type)).toEqual(["EDIT_FX_STAGE"]);
  });

  it("keeps the old Master chain and history when native stage preparation rejects the preset", async () => {
    const live: FXStageSlotState[] = [{ automationKey: "original", name: gain, type: "builtin", pluginPath: gain,
      pluginFormat: "Built-in", state: "saved-gain", bypassed: true, forceFloat: false }];
    vi.spyOn(nativeBridge, "getFXStageState").mockResolvedValue(live);
    const set = vi.spyOn(nativeBridge, "setFXStageState").mockResolvedValue(false);
    const remove = vi.spyOn(nativeBridge, "removeMasterFX");
    await recall([comp], "master");
    expect(set).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(commandManager.getUndoStack()).toEqual([]);
    expect(useDAWStore.getState().isModified).toBe(false);
  });
});

import type { StoreApi } from "zustand";
import { nativeBridge, type MIDILearnMappingInfo } from "../../services/NativeBridge";
import type { FXStageSlotType } from "../../services/fxStageState";
import { getFXChainSlots, notifyFXChainChanged, type FXChainType } from "../../utils/fxChain";
import { clearPluginParameterManifests, registerPluginParameterManifest, validatePluginAutomationLane } from "../../utils/pluginParameterManifest";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { editFXStage } from "../../utils/stageFXHistory";
import { commandManager } from "../commands";
import type { DAWActions, DAWState, Track } from "../useDAWStore";
import { remapTrackFXAutomationLanes } from "./automation";
import { syncAutomationLaneToBackend } from "./storeHelpers";

type Store = StoreApi<DAWState & DAWActions>;
type TrackChain = Exclude<FXChainType, "master">;
type Preset = DAWState["fxChainPresets"][number];
type Slot = { index: number; name: string; type?: string; pluginPath?: string; bypassed?: boolean; precisionOverride?: "auto" | "float32" };
type Processor = { name: string; pluginPath: string; type: FXStageSlotType; state: string; bypassed: boolean; forceFloat: boolean; sidechain?: string; pluginFormat?: string };

async function resolvePreset(preset: Preset, chain: FXChainType): Promise<Processor[]> {
  const [effects, scripts, catalogue] = await Promise.all([
    nativeBridge.getAvailableBuiltInFX(), nativeBridge.getAvailableJSFX(),
    chain === "master" ? nativeBridge.getAvailablePlugins() : [],
  ]);
  const builtIns = new Map(effects.map(effect => [effect.name.toLowerCase(), effect.name]));
  const scriptNames = new Map(scripts.map(script => [script.filePath, script.name]));
  return preset.plugins.map(({ pluginId, state = "" }) => {
    const path = pluginId.trim();
    if (!path) throw new Error("The preset contains an empty plug-in reference");
    const builtIn = builtIns.get(path.toLowerCase());
    const script = scriptNames.get(path);
    const type = builtIn ? "builtin" : /\.jsfx$/i.test(path) || script ? "jsfx" : "plugin";
    const entry = type === "plugin" ? catalogue.find(plugin => plugin.identifier === path || plugin.fileOrIdentifier === path) : undefined;
    const name = builtIn ?? script ?? entry?.name ?? (path.split(/[\\/]/).pop() || path);
    const pluginFormat = type === "builtin" ? "Built-in" : type === "jsfx" ? "JSFX" : entry?.pluginFormat || "Plugin";
    return { name, pluginPath: builtIn ?? path, type, state, bypassed: false, forceFloat: false, pluginFormat };
  });
}

function trackPresetOperation(set: Store["setState"], get: Store["getState"], trackId: string, chain: TrackChain, epoch: number) {
  const input = chain === "input";
  const live = (): Promise<Slot[]> => getFXChainSlots(trackId, chain);
  const remove = (index: number) => input ? nativeBridge.removeTrackInputFX(trackId, index) : nativeBridge.removeTrackFX(trackId, index);
  const bypass = (index: number) => input ? nativeBridge.bypassTrackInputFX(trackId, index, true) : nativeBridge.bypassTrackFX(trackId, index, true);
  const isMapping = (mapping: MIDILearnMappingInfo) => mapping.trackId === trackId && mapping.chainType === chain;
  const isParameter = (param: string) => !remapTrackFXAutomationLanes([{ param, points: [] }], chain, () => null).length;
  const isLane = (lane: Track["automationLanes"][number]) => isParameter(lane.unavailableParameter?.param ?? lane.param);
  const current = () => epoch === getProjectEpoch() && get().tracks.some(track => track.id === trackId);
  function requireCurrent() {
    if (!current()) throw new Error("The project changed during FX preset recall");
  }
  const trackFields = (track: Track) => ({
    lanes: track.automationLanes.filter(isLane),
    safe: (track.automationSafeParams ?? []).filter(isParameter),
    unavailable: (track.unavailableFX ?? []).filter(slot => slot.chain === chain),
  });
  async function capture() {
    const track = get().tracks.find(track => track.id === trackId);
    if (!track || track.frozen || get().globalLocked || get().automationRecoveryBusy || get().isProjectLoading || get().transport.isRecording) {
      throw new Error("The selected track cannot be edited right now");
    }
    if (!input && (await nativeBridge.getARAStatus(trackId)).active) throw new Error("The track has an active ARA editor");
    requireCurrent();
    const slots = await live();
    const processors = await Promise.all(slots.map(async (slot): Promise<Processor> => ({
      name: slot.name, pluginPath: slot.pluginPath || slot.name,
      type: slot.type === "builtin" || slot.type === "jsfx" ? slot.type : "plugin",
      state: await nativeBridge.getPluginState(trackId, slot.index, input),
      bypassed: !!slot.bypassed, forceFloat: slot.precisionOverride === "float32",
      sidechain: input ? "" : await nativeBridge.getSidechainSource(trackId, slot.index),
    })));
    if (processors.some(slot => !slot.pluginPath || typeof slot.state !== "string")) throw new Error("The original chain could not be saved for Undo");
    const mappings = (await nativeBridge.getMIDILearnMappings()).filter(isMapping);
    requireCurrent();
    return { ...structuredClone(trackFields(track)), processors, mappings };
  }
  type Snapshot = Awaited<ReturnType<typeof capture>>;
  async function add(slot: Processor, index: number) {
    requireCurrent();
    const added = slot.type === "builtin" ? await nativeBridge.addTrackBuiltInFX(trackId, slot.pluginPath, input)
      : slot.type === "jsfx" ? await nativeBridge.addTrackJSFX(trackId, slot.pluginPath, input)
      : input ? await nativeBridge.addTrackInputFX(trackId, slot.pluginPath, false) : await nativeBridge.addTrackFX(trackId, slot.pluginPath, false);
    if (!added) throw new Error(`Could not load ${slot.name}`);
    requireCurrent();
    if (slot.state && !await nativeBridge.setPluginState(trackId, index, input, slot.state)) throw new Error(`Could not restore ${slot.name}`);
    requireCurrent();
    if (slot.bypassed && !await bypass(index)) throw new Error(`Could not bypass ${slot.name}`);
    requireCurrent();
    if (slot.forceFloat && !await nativeBridge.setTrackPluginPrecisionOverride(trackId, index, input, "float32")) throw new Error(`Could not restore precision for ${slot.name}`);
    requireCurrent();
    if (slot.sidechain && !await nativeBridge.setSidechainSource(trackId, index, slot.sidechain)) throw new Error(`Could not restore sidechain for ${slot.name}`);
  }

  async function apply(snapshot: Snapshot, markModified: boolean) {
    requireCurrent();
    const slots = await live();
    clearPluginParameterManifests(trackId, chain);
    for (const slot of snapshot.lanes.length ? slots : []) {
      requireCurrent();
      const schema = await nativeBridge.getPluginParameters(trackId, slot.index, input);
      requireCurrent();
      registerPluginParameterManifest(trackId, `${slot.type === "builtin" ? "builtin" : "plugin"}_${chain}_${slot.index}_`, schema, slot.pluginPath ?? "");
    }
    requireCurrent();
    if (snapshot.mappings.length) {
      const maps = (await nativeBridge.getMIDILearnMappings()).filter(mapping => !isMapping(mapping));
      requireCurrent();
      if (!await nativeBridge.setMIDILearnMappings([...maps, ...snapshot.mappings])) throw new Error("Could not restore MIDI Learn assignments");
    }
    requireCurrent();
    const lanes = snapshot.lanes.map(lane => validatePluginAutomationLane(trackId, lane));
    for (const lane of lanes) {
      requireCurrent();
      await syncAutomationLaneToBackend(trackId, lane, true);
    }
    requireCurrent();
    set(state => ({
      tracks: state.tracks.map(track => track.id !== trackId ? track : {
        ...track, [input ? "inputFxCount" : "trackFxCount"]: slots.length,
        automationLanes: [...track.automationLanes.filter(lane => !isLane(lane)), ...structuredClone(lanes)],
        automationSafeParams: [...(track.automationSafeParams ?? []).filter(param => !isParameter(param)), ...snapshot.safe],
        unavailableFX: [...(track.unavailableFX ?? []).filter(slot => slot.chain !== chain), ...structuredClone(snapshot.unavailable)],
      }),
      isModified: state.isModified || markModified,
    }));
    notifyFXChainChanged({ trackId, chainType: chain });
  }

  // Stage every replacement at the end of the live list before removing any original.
  // If preparation fails, the original processors and their native assignments stay in place.
  async function replace(before: Snapshot, after: Snapshot) {
    const count = before.processors.length;
    let remainingOriginals = count;
    try {
      for (const [i, slot] of after.processors.entries()) await add(slot, count + i);
      requireCurrent();
      if ((await live()).length !== count + after.processors.length) throw new Error("The chain changed while loading the preset");
      while (remainingOriginals) {
        requireCurrent();
        if (!await remove(remainingOriginals - 1)) throw new Error("The audio engine rejected FX chain replacement");
        remainingOriginals--;
      }
      await apply(after, true);
      return true;
    } catch (error) {
      if (!current()) return false;
      try {
        for (let i = (await live()).length - 1; i >= remainingOriginals; i--) {
          requireCurrent();
          if (!await remove(i)) throw new Error("Could not remove an uncommitted insert");
        }
        if (remainingOriginals !== count) {
          for (let i = remainingOriginals; i < count; i++) await add(before.processors[i], i);
          await apply(before, false);
        }
      } catch (rollbackError) {
        if (current()) set({ projectRestoreError: `FX preset rollback failed: ${String(rollbackError)}`, isModified: true });
        throw new Error(`${String(error)}. Rollback failed: ${String(rollbackError)}`);
      }
      throw error;
    }
  }
  return { capture, replace };
}

export async function recallFXChainPreset(set: Store["setState"], get: Store["getState"], trackId: string, preset: Preset, chain: FXChainType): Promise<boolean> {
  const epoch = getProjectEpoch();
  const description = `Load FX chain preset “${preset.name}”`;
  if (commandManager.isBusy() || get().isProjectLoading || get().globalLocked || get().automationRecoveryBusy || get().transport.isRecording) return false;
  if (chain === "master") {
    // The native Master stage validates and builds an entire new chain before publishing it.
    return editFXStage("master", description, async () => {
      const processors = await resolvePreset(preset, chain);
      if (epoch !== getProjectEpoch()) return false;
      const installed = await nativeBridge.setFXStageState("master", processors.map(slot => ({
        automationKey: crypto.randomUUID(), name: slot.name, type: slot.type, pluginPath: slot.pluginPath,
        state: slot.state, bypassed: false, forceFloat: false, pluginFormat: slot.pluginFormat ?? "Plugin",
      })));
      if (!installed || epoch !== getProjectEpoch()) return false;
      if (get().unavailableFXStages?.master) {
        const unavailableFXStages = { ...get().unavailableFXStages };
        delete unavailableFXStages.master;
        set({ unavailableFXStages });
      }
      return true;
    });
  }
  const { capture, replace } = trackPresetOperation(set, get, trackId, chain, epoch);
  let before: Awaited<ReturnType<typeof capture>>;
  let after: Awaited<ReturnType<typeof capture>>;
  return commandManager.execute({
    type: "LOAD_TRACK_FX_CHAIN_PRESET", description, timestamp: Date.now(),
    execute: async () => {
      if (epoch !== getProjectEpoch()) return false;
      const current = await capture();
      before ??= current;
      after ??= { processors: await resolvePreset(preset, chain), mappings: [], lanes: [], safe: [], unavailable: [] };
      return replace(current, after);
    },
    undo: async () => epoch === getProjectEpoch() && replace(await capture(), before),
  });
}

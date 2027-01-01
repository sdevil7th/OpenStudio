// @ts-nocheck
import { checkAssistedMix, sameStrip, stripParameters } from "../../utils/assistedStrip";
import { checkFinish, finishParameters } from "../../utils/masterFinish";
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { recallFXChainPreset } from "./fxChainPreset";

// @ts-nocheck
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SetFn = (...args: any[]) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GetFn = () => any;

const automationLaneHeightEditSnapshots = new Map<
  string,
  { height: number | undefined }
>();

function automationLaneHeightEditKey(trackId: string, laneId: string) {
  return `${trackId}:${laneId}`;
}

function normalizedAutomationLaneHeight(height: unknown) {
  const value = typeof height === "number" && Number.isFinite(height) ? height : 60;
  return Math.max(24, Math.min(240, value));
}

function applyAutomationLaneHeight(
  set: SetFn,
  get: GetFn,
  trackId: string,
  laneId: string,
  height: number | undefined,
) {
  const track = get().tracks.find((candidate) => candidate.id === trackId);
  const lane = track?.automationLanes.find((candidate) => candidate.id === laneId);
  if (!lane) return false;

  const nextHeight = height === undefined
    ? undefined
    : normalizedAutomationLaneHeight(height);
  if (
    lane.height === nextHeight
    || (lane.height === undefined && normalizedAutomationLaneHeight(nextHeight) === 60)
  ) {
    return false;
  }

  set((state) => ({
    tracks: state.tracks.map((candidateTrack) =>
      candidateTrack.id !== trackId
        ? candidateTrack
        : {
            ...candidateTrack,
            automationLanes: candidateTrack.automationLanes.map((candidateLane) => {
              if (candidateLane.id !== laneId) return candidateLane;
              if (nextHeight === undefined) {
                const { height: _height, ...laneWithoutHeight } = candidateLane;
                return laneWithoutHeight;
              }
              return { ...candidateLane, height: nextHeight };
            }),
          },
    ),
    isModified: true,
  }));
  return true;
}

export const routingActions = (set: SetFn, get: GetFn) => ({
    storePluginState: async (trackId, fxIndex, slot, isInputFX) => {
      const key = `${trackId}-${fxIndex}`;
      const storeFn = slot === "a" ? nativeBridge.storePluginStateA : nativeBridge.storePluginStateB;
      try {
        const success = await storeFn.call(nativeBridge, trackId, fxIndex, isInputFX);
        if (success) {
          set((s) => ({
            pluginABStates: {
              ...s.pluginABStates,
              [key]: {
                ...s.pluginABStates[key],
                [slot]: "stored",
                active: s.pluginABStates[key]?.active || "a",
              },
            },
          }));
        }
      } catch (e) {
        console.error("[Store] Failed to store plugin state:", e);
      }
    },

    recallPluginState: async (trackId, fxIndex, slot, isInputFX) => {
      const key = `${trackId}-${fxIndex}`;
      const recallFn = slot === "a" ? nativeBridge.recallPluginStateA : nativeBridge.recallPluginStateB;
      try {
        const success = await recallFn.call(nativeBridge, trackId, fxIndex, isInputFX);
        if (success) {
          set((s) => ({
            pluginABStates: {
              ...s.pluginABStates,
              [key]: {
                ...s.pluginABStates[key],
                active: slot,
              },
            },
          }));
        }
      } catch (e) {
        console.error("[Store] Failed to recall plugin state:", e);
      }
    },

    togglePluginAB: async (trackId, fxIndex, isInputFX) => {
      const key = `${trackId}-${fxIndex}`;
      const current = get().pluginABStates[key];
      const currentSlot = current?.active || "a";
      const targetSlot = currentSlot === "a" ? "b" : "a";

      // First store the current state into the current slot
      const storeFn = currentSlot === "a" ? nativeBridge.storePluginStateA : nativeBridge.storePluginStateB;
      await storeFn.call(nativeBridge, trackId, fxIndex, isInputFX);

      // Then recall the target slot
      const recallFn = targetSlot === "a" ? nativeBridge.recallPluginStateA : nativeBridge.recallPluginStateB;
      const success = await recallFn.call(nativeBridge, trackId, fxIndex, isInputFX);

      if (success) {
        set((s) => ({
          pluginABStates: {
            ...s.pluginABStates,
            [key]: {
              ...s.pluginABStates[key],
              [currentSlot]: "stored",
              active: targetSlot,
            },
          },
        }));
      }
    },

    // ========== FX Chain Presets ==========
    saveFXChainPreset: async (trackId, name, chainType) => {
      try {
        let fxSlots: Array<{ name: string; pluginPath?: string }> = [];
        if (chainType === "master") {
          fxSlots = await nativeBridge.getMasterFX();
        } else if (chainType === "input") {
          fxSlots = await nativeBridge.getTrackInputFX(trackId);
        } else {
          fxSlots = await nativeBridge.getTrackFX(trackId);
        }

        const preset = {
          name,
          plugins: fxSlots.map((fx) => ({
            pluginId: fx.pluginPath || fx.name,
          })),
        };

        set((s) => ({
          fxChainPresets: [...s.fxChainPresets, preset],
          isModified: true,
        }));

        get().showToast(`FX chain preset "${name}" saved`, "success");
      } catch (e) {
        console.error("[Store] Failed to save FX chain preset:", e);
        get().showToast("Failed to save FX chain preset", "error");
      }
    },

    loadFXChainPreset: async (trackId, presetIndex, chainType) => {
      const { fxChainPresets, showToast } = get();
      const preset = fxChainPresets[presetIndex];
      if (!preset) return;

      try {
        if (await recallFXChainPreset(set, get, trackId, preset, chainType)) {
          showToast(`Loaded FX chain preset "${preset.name}"`, "success");
        } else if (chainType === "master" || !commandManager.getError()) {
          showToast(`Could not load FX chain preset "${preset.name}"`, "error");
        }
      } catch (e) {
        console.error("[Store] Failed to load FX chain preset:", e);
        showToast("Failed to load FX chain preset", "error");
      }
    },

    deleteFXChainPreset: (index) => {
      set((s) => ({
        fxChainPresets: s.fxChainPresets.filter((_, i) => i !== index),
        isModified: true,
      }));
    },

    // Sprint 20: Metering + Analysis + Project
    toggleLoudnessMeter: () =>
      set((s) => ({ showLoudnessMeter: !s.showLoudnessMeter })),

    togglePhaseCorrelation: () =>
      set((s) => ({ showPhaseCorrelation: !s.showPhaseCorrelation })),

    toggleProjectTemplates: () =>
      set((s) => ({ showProjectTemplates: !s.showProjectTemplates })),

    archiveSession: async () => {
      const { showToast } = get(),epoch=getProjectEpoch();
      if (get().transport.isRecording || get().isProjectLoading || commandManager.isBusy()) return;
      try {
        if (!await get().saveProject()) return;
        if(epoch!==getProjectEpoch()||get().isModified)return;
        const projectPath=get().projectPath;
        const zipPath=await nativeBridge.showSaveDialog(projectPath.replace(/\.(osproj|openstudio)$/i, "")+"_archive.zip","Archive Session","*.zip");
        if(!zipPath||epoch!==getProjectEpoch())return;
        if(get().isModified) { showToast("Project changed while choosing the destination. Archive again to save the latest edits.","info"); return; }
        const success=await nativeBridge.archiveSession(projectPath,zipPath);
        showToast(success?`Archive created: ${zipPath}. Plugin-owned files may need separate transfer; see collection-report.json.`:"Archive failed. Relink missing files and choose a new ZIP filename.",success?"success":"error");
      } catch(error) { showToast(`Archive failed: ${String(error)}`,"error"); }
    },

    // Sprint 21: Timeline Interaction
    setTrackWaveformZoom: (trackId, zoom) => {
      const clamped = Math.max(0.1, Math.min(5.0, zoom));
      set((s) => ({
        tracks: s.tracks.map((t) =>
          t.id === trackId ? { ...t, waveformZoom: clamped } : t,
        ),
      }));
    },

    beginAutomationLaneHeightEdit: (trackId, laneId) => {
      const key = automationLaneHeightEditKey(trackId, laneId);
      if (automationLaneHeightEditSnapshots.has(key)) return;
      const track = get().tracks.find((candidate) => candidate.id === trackId);
      const lane = track?.automationLanes.find((candidate) => candidate.id === laneId);
      if (!lane) return;
      automationLaneHeightEditSnapshots.set(key, { height: lane.height });
    },

    setAutomationLaneHeight: (trackId, laneId, height) => {
      if (!automationLaneHeightEditSnapshots.has(
        automationLaneHeightEditKey(trackId, laneId),
      )) {
        return;
      }
      applyAutomationLaneHeight(set, get, trackId, laneId, height);
    },

    commitAutomationLaneHeightEdit: (trackId, laneId) => {
      const key = automationLaneHeightEditKey(trackId, laneId);
      const snapshot = automationLaneHeightEditSnapshots.get(key);
      automationLaneHeightEditSnapshots.delete(key);
      if (!snapshot) return;

      const track = get().tracks.find((candidate) => candidate.id === trackId);
      const lane = track?.automationLanes.find((candidate) => candidate.id === laneId);
      if (!lane) return;
      const oldHeight = snapshot.height;
      const newHeight = lane.height;
      if (
        oldHeight === newHeight
        || normalizedAutomationLaneHeight(oldHeight) === normalizedAutomationLaneHeight(newHeight)
      ) {
        return;
      }

      commandManager.push({
        type: "SET_AUTOMATION_LANE_HEIGHT",
        description: "Resize automation lane",
        timestamp: Date.now(),
        execute: () => {
          applyAutomationLaneHeight(set, get, trackId, laneId, newHeight);
        },
        undo: () => {
          applyAutomationLaneHeight(set, get, trackId, laneId, oldHeight);
        },
      });
      set({
        canUndo: commandManager.canUndo(),
        canRedo: commandManager.canRedo(),
      });
    },

    toggleSpectralView: (trackId: string) => {
      const track = get().tracks.find((candidate) => candidate.id === trackId);
      if (!track) return;
      const oldValue = Boolean(track.spectralView);
      const newValue = !oldValue;
      const applyValue = (spectralView: boolean) => set((current) => ({
        tracks: current.tracks.map((candidate) => candidate.id === trackId
          ? { ...candidate, spectralView }
          : candidate),
        isModified: true,
      }));
      commandManager.execute({
        type: "TOGGLE_TRACK_SPECTRAL_VIEW",
        description: newValue ? "Show track spectral view" : "Show track waveform view",
        timestamp: Date.now(),
        execute: () => applyValue(newValue),
        undo: () => applyValue(oldValue),
      });
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    toggleCrosshair: () =>
      set((s) => ({ showCrosshair: !s.showCrosshair })),

    slipEditClip: (clipId, newOffset) => {
      const state = get();

      // Find the clip and its old offset
      let oldOffset: number | null = null;
      let trackId: string | null = null;
      let isMidi = false;
      for (const track of state.tracks) {
        const audioClip = track.clips.find((c) => c.id === clipId);
        if (audioClip) {
          oldOffset = audioClip.offset || 0;
          trackId = track.id;
          break;
        }

        const midiClip = track.midiClips.find((c) => c.id === clipId);
        if (midiClip) {
          oldOffset = midiClip.offset || 0;
          trackId = track.id;
          isMidi = true;
          break;
        }
      }
      if (oldOffset === null || oldOffset === newOffset) return;

      const capturedOldOffset = oldOffset;
      const command: Command = {
        type: "SLIP_EDIT_CLIP",
        description: "Slip edit clip",
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks.map((track) => ({
              ...track,
              clips: isMidi
                ? track.clips
                : track.clips.map((clip) =>
                    clip.id === clipId
                      ? { ...clip, offset: newOffset }
                      : clip,
                  ),
              midiClips: isMidi
                ? track.midiClips.map((clip) =>
                    clip.id === clipId
                      ? { ...clip, offset: newOffset }
                      : clip,
                  )
                : track.midiClips,
            })),
          }));
          if (isMidi && trackId) void get().syncMIDITrackToBackend(trackId, { debounce: false });
        },
        undo: () => {
          set((s) => ({
            tracks: s.tracks.map((track) => ({
              ...track,
              clips: isMidi
                ? track.clips
                : track.clips.map((clip) =>
                    clip.id === clipId
                      ? { ...clip, offset: capturedOldOffset }
                      : clip,
                  ),
              midiClips: isMidi
                ? track.midiClips.map((clip) =>
                    clip.id === clipId
                      ? { ...clip, offset: capturedOldOffset }
                      : clip,
                  )
                : track.midiClips,
            })),
          }));
          if (isMidi && trackId) void get().syncMIDITrackToBackend(trackId, { debounce: false });
        },
      };

      commandManager.execute(command);
      set({
        canUndo: commandManager.canUndo(),
        canRedo: commandManager.canRedo(),
        isModified: true,
      });
    },


    saveMixerSnapshot: (name: string) => {
      const state = get();
      const snapshot: MixerSnapshot = {
        name,
        masterFinish: state.masterFinish ?? null,
        timestamp: Date.now(),
        tracks: state.tracks.map((t) => ({
          id: t.id,
          volume: t.volumeDB,
          pan: t.pan,
          mute: t.muted,
          solo: t.soloed,
          assistedMix: t.assistedMix ?? null,
        })),
      };
      set((s) => {
        const updated = [...s.mixerSnapshots, snapshot];
        return { mixerSnapshots: updated, isModified: true };
      });
      get().showToast(`Mixer snapshot "${name}" saved`, "success");
    },

    recallMixerSnapshot: (index: number) => {
      const state = get();
      const snapshot = state.mixerSnapshots[index];
      if (!snapshot) return;
      const recallFinish = Object.hasOwn(snapshot, "masterFinish");
      const oldFinish = state.masterFinish;
      if (recallFinish && snapshot.masterFinish !== null) {
        try { checkFinish(snapshot.masterFinish); }
        catch { get().showToast("Invalid master settings in this snapshot.", "error"); return; }
      }
      const epoch = getProjectEpoch();
      const strips = [];
      for (const saved of snapshot.tracks) {
        if (!Object.hasOwn(saved, "assistedMix")) continue;
        const previous = state.tracks.find(t => t.id === saved.id);
        if (!previous) continue;
        if (saved.assistedMix != null) {
          try { checkAssistedMix(saved.assistedMix); }
          catch { get().showToast("Invalid assisted balance in the mixer snapshot.", "error"); return; }
        }
        if (!sameStrip(saved.assistedMix?.strip, previous.assistedMix?.strip))
          strips.push({id:saved.id, before:previous.assistedMix?.strip, after:saved.assistedMix?.strip});
      }
      const restoreMaster = recallFinish && (snapshot.masterFinish ?? undefined) !== oldFinish;
      const recallWithFinish = (finish, update, forward) => async () => {
        if (epoch !== getProjectEpoch()) return false;
        const done = [];
        let ok = true;
        for (const row of strips) {
          const params = stripParameters(forward ? row.after : row.before);
          ok = await nativeBridge.setAssistedStrip(row.id, params).catch(() => false);
          if (epoch !== getProjectEpoch()) return false;
          if (!ok) break;
          done.push(row);
        }
        if (ok && restoreMaster) ok = await nativeBridge.setStudioFinish(finishParameters(finish, get().transport.tempo))
          .catch(() => false);
        if (epoch !== getProjectEpoch()) return false;
        if (!ok) {
          for (const row of done) {
            if (epoch !== getProjectEpoch()) return false;
            await nativeBridge.setAssistedStrip(row.id, stripParameters(forward ? row.before : row.after)).catch(() => false);
          }
          if (epoch === getProjectEpoch()) get().showToast("Could not restore mixer processing.", "error");
          return false;
        }
        if (restoreMaster) set({ masterFinish: finish, isModified: true });
        update();
        return true;
      };

      // Capture old state for undo
      const oldTrackStates = state.tracks.map((t) => ({
        id: t.id,
        volumeDB: t.volumeDB,
        volume: t.volume,
        pan: t.pan,
        muted: t.muted,
        soloed: t.soloed,
        assistedMix: t.assistedMix,
      }));

      const command: Command = {
        type: "RECALL_MIXER_SNAPSHOT",
        description: `Recall mixer snapshot "${snapshot.name}"`,
        timestamp: Date.now(),
        execute: () => {
          set((s) => ({
            tracks: s.tracks.map((t) => {
              const saved = snapshot.tracks.find((st) => st.id === t.id);
              if (!saved) return t;
              const volume = saved.volume <= -60 ? 0 : Math.pow(10, saved.volume / 20);
              return {
                ...t,
                volumeDB: saved.volume,
                volume,
                pan: saved.pan,
                muted: saved.mute,
                soloed: saved.solo,
                assistedMix: Object.hasOwn(saved, 'assistedMix') ? saved.assistedMix ?? undefined : t.assistedMix,
              };
            }),
          }));
          // Sync to backend
          for (const saved of snapshot.tracks) {
            nativeBridge.setTrackVolume(saved.id, saved.volume).catch(() => {});
            nativeBridge.setTrackPan(saved.id, saved.pan).catch(() => {});
            nativeBridge.setTrackMute(saved.id, saved.mute).catch(() => {});
            nativeBridge.setTrackSolo(saved.id, saved.solo).catch(() => {});
          }
        },
        undo: () => {
          set((s) => ({
            tracks: s.tracks.map((t) => {
              const old = oldTrackStates.find((ot) => ot.id === t.id);
              if (!old) return t;
              return {
                ...t,
                volumeDB: old.volumeDB,
                volume: old.volume,
                pan: old.pan,
                muted: old.muted,
                soloed: old.soloed,
                assistedMix: old.assistedMix,
              };
            }),
          }));
          // Sync old state to backend
          for (const old of oldTrackStates) {
            nativeBridge.setTrackVolume(old.id, old.volumeDB).catch(() => {});
            nativeBridge.setTrackPan(old.id, old.pan).catch(() => {});
            nativeBridge.setTrackMute(old.id, old.muted).catch(() => {});
            nativeBridge.setTrackSolo(old.id, old.soloed).catch(() => {});
          }
        },
      };

      const notify = () => {
        set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
        get().showToast(`Recalled mixer snapshot "${snapshot.name}"`, "success");
      };
      if (restoreMaster || strips.length) {
        const pending = commandManager.execute({
          ...command,
          execute: recallWithFinish(snapshot.masterFinish ?? undefined, command.execute, true),
          undo: recallWithFinish(oldFinish, command.undo, false)
        });
        void Promise.resolve(pending).then(ok => { if (ok && epoch === getProjectEpoch()) notify(); });
      } else {
        commandManager.execute(command);
        notify();
      }
    },

    deleteMixerSnapshot: (index: number) => {
      set((s) => {
        const updated = s.mixerSnapshots.filter((_, i) => i !== index);
        return { mixerSnapshots: updated };
      });
    },

});

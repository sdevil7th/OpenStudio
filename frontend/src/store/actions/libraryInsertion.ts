import type { StateCreator } from "zustand";
import { createDefaultTrack, type DAWActions, type DAWState } from "../useDAWStore";
import { buildStarterTracks, findStarterContent, STOCK_SOUNDS } from "../../data/starterContent";
import { musicalWarpClock } from "../../utils/audioWarp";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { syncTrackMIDIClipsToBackend } from "../../utils/midiClipSerialization";
import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";

type Store = DAWState & DAWActions;
type LibraryTrack = ReturnType<typeof buildStarterTracks>[number];
type Set = Parameters<StateCreator<Store>>[0];
export function libraryInsertionActions(set: Set, get: () => Store) {
  return {
    insertStarterContent: async (id: string, includePattern = true) => {
      const entry = findStarterContent(id), initial = get(), epoch = getProjectEpoch();
      const blocked = () => get().transport.isPlaying || get().transport.isRecording || get().globalLocked || get().lockSettings.items
        || get().isProjectLoading || !!get().projectRestoreError;
      if (!entry || blocked() || commandManager.isBusy()) return false;
      const current = () => getProjectEpoch() === epoch && !blocked();
      const start = initial.transport.currentTime;
      if (!Number.isFinite(start) || start < 0) return false;
      const clock = musicalWarpClock(initial.transport.tempo, initial.tempoMarkers), startBeat = clock.toBeats(start);
      let tracks: LibraryTrack[] | null = null;
      const oldSelection = { selectedTrackId: initial.selectedTrackId, selectedTrackIds: [...initial.selectedTrackIds], selectedClipId: initial.selectedClipId, selectedClipIds: [...initial.selectedClipIds] };
      const require = (accepted: boolean, message: string) => { if (!accepted) throw new Error(message); };
      const prepare = async (track: LibraryTrack) => {
        require(current(), "The project changed during library insertion.");
        require(await nativeBridge.addTrack(track.id, "instrument") === track.id, "The new instrument track could not be created.");
        require(current(), "The project changed during library insertion.");
        require(await nativeBridge.setTrackRecordArm(track.id, false), "The new track could not be disarmed.");
        require(await nativeBridge.setTrackInputMonitoring(track.id, false), "The new track monitoring could not be disabled.");
        require(await nativeBridge.setTrackVolume(track.id, track.volumeDB), "The new track level was rejected.");
        require(await nativeBridge.setTrackPan(track.id, track.pan), "The new track pan was rejected.");
        require(await nativeBridge.addTrackBuiltInFX(track.id, track.trackFXPaths![0], false), "The factory instrument could not be loaded.");
        require(current(), "The project changed during library insertion.");
        require(await nativeBridge.setPluginState(track.id, 0, false, track.trackFXStates![0]), "The complete factory sound could not be restored.");
        require(current(), "The project changed during library insertion.");
        require(await syncTrackMIDIClipsToBackend(track.id, track.midiClips, []), "The starter pattern could not be scheduled.");
      };
      const remove = async (track: LibraryTrack) => require(await nativeBridge.removeTrack(track.id), "The inserted track could not be removed.");
      const execute = async () => {
        if (!current()) return false;
        if (!tracks) {
          const states = new Map<string, string>();
          for (const soundId of entry.sounds) {
            const sound = STOCK_SOUNDS.find(item => item.id === soundId)!;
            const state = await nativeBridge.getBuiltInFXPresetData(sound.plugin, sound.preset, true);
            require(!!state, `Factory sound ${sound.name} is unavailable.`); require(current(), "The project changed during library insertion.");
            states.set(soundId, state!);
          }
          tracks = buildStarterTracks(entry, states, (trackId, name, color) => createDefaultTrack(trackId, name, color, "instrument", get().tracks));
          tracks = tracks.map(track => ({ ...track, midiClips: includePattern ? track.midiClips.map(clip => ({ ...clip, startTime: start,
            loopEnabled: false, duration: clock.toSeconds(startBeat + entry.bars * 4) - start,
            events: clip.events.map(event => ({ ...event, timestamp: clock.toSeconds(startBeat + event.timestamp * entry.tempo / 60) - start })),
          })) : [] }));
        }
        const prepared: LibraryTrack[] = [];
        try {
          for (const track of tracks) {
            require(!get().tracks.some(item => item.id === track.id), "The inserted track identity is already in use.");
            prepared.push(track); await prepare(track);
          }
          require(current(), "The project changed during library insertion.");
          set(state => ({ tracks: [...state.tracks, ...tracks!], selectedTrackId: tracks![0].id, selectedTrackIds: tracks!.map(track => track.id),
            selectedClipId: tracks![0].midiClips[0]?.id ?? null, selectedClipIds: tracks!.flatMap(track => track.midiClips.map(clip => clip.id)), isModified: true }));
          return true;
        } catch (error) {
          const cleanup = await Promise.allSettled(prepared.map(remove));
          if (cleanup.some(result => result.status === "rejected") && getProjectEpoch() === epoch)
            get().showToast("Library insertion failed and a native track could not be retired. Reopen the saved project before continuing playback.", "error");
          throw error;
        }
      };
      const undo = async () => {
        if (!current() || !tracks) return false;
        const removed: LibraryTrack[] = [];
        try {
          for (const track of tracks) { await remove(track); removed.push(track); require(current(), "The project changed during library Undo."); }
        } catch (error) {
          if (current()) for (const track of removed) await prepare(track);
          throw error;
        }
        const ids = new Set(tracks.map(track => track.id));
        set(state => ({ tracks: state.tracks.filter(track => !ids.has(track.id)), ...oldSelection, isModified: true }));
        return true;
      };
      const accepted = await commandManager.execute({ type: "INSERT_STARTER_CONTENT", description: `Insert starter: ${entry.name}`, timestamp: Date.now(), execute, undo });
      if (!accepted && getProjectEpoch() === epoch) get().showToast(commandManager.getError() || "The starter could not be inserted.", "error");
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() }); return accepted;
    },
  };
}

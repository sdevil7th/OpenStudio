import type { StateCreator } from "zustand";
import type { DAWActions, DAWState, MIDIClip } from "../useDAWStore";
import { commandManager } from "../commands";
import { musicalWarpClock } from "../../utils/audioWarp";
import { captureMIDIGroove, parseGrooveDocument, previewMIDIGroove, uniqueGrooveName, type GrooveSettings } from "../../utils/grooveExchange";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { syncTrackMIDIClipsToBackend } from "../../utils/midiClipSerialization";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
export const grooveExchangeActions = (set: Set, get: () => Store) => {
  const find = (trackId: string, clipId: string) => get().tracks.find(track => track.id === trackId)?.midiClips.find(clip => clip.id === clipId);
  return {
    openGrooveExchange: (trackId?: string, clipId?: string) => {
      const state = get();
      const entry = state.tracks.flatMap(track => track.midiClips.map(clip => ({ trackId: track.id, clipId: clip.id })));
      const target = entry.find(item => item.trackId === trackId && item.clipId === clipId)
        ?? entry.find(item => item.clipId === state.selectedClipId)
        ?? entry.find(item => item.clipId === state.pianoRollClipId) ?? entry[0] ?? null;
      set({ showGrooveExchange: true, grooveExchangeTarget: target, grooveExchangeError: "" });
    },
    closeGrooveExchange: () => set({ showGrooveExchange: false }),
    importTimingGrooveDocument: (json: string) => {
      if (commandManager.isBusy()) throw new Error("Wait for the current edit to finish.");
      if (get().timingGrooves.length >= 64) throw new Error("A project can hold up to 64 grooves.");
      const groove = parseGrooveDocument(json); groove.name = uniqueGrooveName(groove.name, get().timingGrooves);
      get().saveTimingGroove(groove);
      if (!get().timingGrooves.some(item => item.id === groove.id)) throw new Error("The groove could not be added.");
      set({ grooveExchangeId: groove.id }); return groove.id;
    },
    captureMIDITimingGroove: (trackId: string, clipId: string, name: string, grid: number, steps: number) => {
      const state = get(), clip = find(trackId, clipId);
      if (!clip || commandManager.isBusy()) throw new Error("Choose a MIDI clip after the current edit finishes.");
      if (state.timingGrooves.length >= 64) throw new Error("A project can hold up to 64 grooves.");
      const groove = captureMIDIGroove(clip, name, grid, steps, musicalWarpClock(state.transport.tempo, state.tempoMarkers));
      groove.name = uniqueGrooveName(groove.name, state.timingGrooves); state.saveTimingGroove(groove);
      set({ grooveExchangeId: groove.id }); return groove.id;
    },
    applyTimingGrooveToMIDI: async (trackId: string, clipId: string, grooveId: string, settings: GrooveSettings) => {
      const state = get(), track = state.tracks.find(track => track.id === trackId), clip = find(trackId, clipId);
      const groove = state.timingGrooves.find(item => item.id === grooveId), epoch = getProjectEpoch();
      const blocked = () => get().globalLocked || get().lockSettings.items || get().transport.isPlaying || get().transport.isRecording
        || !!get().tracks.find(item => item.id === trackId)?.frozen || !!find(trackId, clipId)?.locked;
      if (!track || !clip || !groove || commandManager.isBusy() || blocked()) return false;
      set({ grooveExchangeError: "" });
      try {
        const result = previewMIDIGroove(clip, groove, settings, musicalWarpClock(state.transport.tempo, state.tempoMarkers));
        if (!result.changed) return true;
        const before = clip.events.map(event => ({ ...event })), after = result.events.map(event => ({ ...event }));
        const oldSelected = [...state.selectedNoteIds], newSelected = oldSelected.map(id => result.idMap.get(id) ?? id);
        const write = (events: MIDIClip["events"], selectedNoteIds: string[]) => set(current => ({
          tracks: current.tracks.map(item => item.id === trackId ? { ...item, midiClips: item.midiClips.map(source => source.id === clipId
            ? { ...source, events: events.map(event => ({ ...event })) } : source) } : item), selectedNoteIds, isModified: true,
        }));
        const sync = async () => {
          const live = get().tracks.find(item => item.id === trackId);
          if (!live || !await syncTrackMIDIClipsToBackend(trackId, live.midiClips, live.midiEffects ?? []))
            throw new Error("Native MIDI schedule rejected the groove edit.");
        };
        const publish = async (events: MIDIClip["events"], selected: string[]) => {
          const original = find(trackId, clipId), selection = [...get().selectedNoteIds];
          if (getProjectEpoch() !== epoch || !original || blocked()) return false;
          write(events, selected); const applied = find(trackId, clipId);
          try {
            await sync();
            if (getProjectEpoch() !== epoch) return false;
            if (find(trackId, clipId) !== applied || blocked()) throw new Error("The MIDI clip changed during groove publication.");
            return true;
          } catch (error) {
            if (getProjectEpoch() === epoch) {
              // Preserve later metadata/notes, but compensate our still-owned
              // event array and synchronise whichever source won the race.
              if (find(trackId, clipId)?.events === applied?.events) write(original.events, selection);
              await sync().catch(() => {});
            }
            throw error;
          }
        };
        const accepted = await commandManager.execute({ type: "APPLY_MIDI_GROOVE", description: `Apply MIDI groove: ${groove.name}`, timestamp: Date.now(),
          execute: () => publish(after, newSelected), undo: () => publish(before, oldSelected) });
        if (!accepted && getProjectEpoch() === epoch) set({ grooveExchangeError: commandManager.getError() || "The groove edit could not be published." });
        set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() }); return accepted;
      } catch (error) { if (getProjectEpoch() === epoch) set({ grooveExchangeError: String(error) }); return false; }
    },
  };
};

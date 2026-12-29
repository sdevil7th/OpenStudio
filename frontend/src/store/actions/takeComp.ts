import type { StateCreator } from "zustand";
import type { AudioClip, DAWActions, DAWState, Track } from "../useDAWStore";
import { commandManager } from "../commands";
import { compFingerprint, compIsCurrent, copyCompData, createTakeComp, materializeTakeComp, swipeTakeComp, takeCompForClip, takeCompBounceProblem, takeSourceWindow, type TakeComp } from "../../utils/takeComp";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { nativeBridge } from "../../services/NativeBridge";
import { getProjectEpoch } from "../../utils/projectLifetime";
import { getClipPlaybackGainEnvelope } from "../../utils/clipCrossfades";
import { beginRenderBatch } from "../../utils/renderBatch";
import { recordingInProgress } from "../../utils/recordingStop";
import { mediaPathKey, projectMediaInventory } from "../../utils/projectMedia";

type Store = DAWState & DAWActions;
type Set = Parameters<StateCreator<Store>>[0];
type Get = () => Store;
export interface TakeCompTarget { trackId: string; clipId: string; compId?: string }

export const takeCompActions = (set: Set, get: Get) => {
  const resolve = (override?: TakeCompTarget) => {
    const state = get(), target = override ?? state.takeCompTarget;
    const track = state.tracks.find(candidate => candidate.id === target?.trackId);
    if (!target || !track) return null;
    const comp = track.takeComps?.find(candidate => candidate.id === target.compId);
    const clip = track.clips.find(candidate => candidate.id === target.clipId);
    return { state, target, track, comp, clip };
  };
  const locked = (track: Track, clips: AudioClip[]) => commandManager.isBusy() || get().globalLocked || get().lockSettings.items
    || recordingInProgress(get()) || track.frozen || clips.some(clip => clip.locked);
  const transact = (description: string, nextTracks: Track[], target: TakeCompTarget, selection: string[], confirmed = false) => {
    const before = get();
    const epoch = getProjectEpoch();
    const capture = (tracks: Track[]) => tracks.filter(track => nextTracks.find(next => next.id === track.id) !== before.tracks.find(previous => previous.id === track.id))
      .map(track => ({ id: track.id, clips: copyCompData(track.clips), takeComps: copyCompData(track.takeComps ?? []), takeLaneClipId: track.takeLaneClipId }));
    const apply = (patches: ReturnType<typeof capture>, editor: TakeCompTarget | null, selectedClipId: string | null, selectedClipIds: string[]) => {
      set(state => ({ tracks: state.tracks.map(track => {
        const patch = patches.find(candidate => candidate.id === track.id);
        return patch ? { ...track, clips: copyCompData(patch.clips), takeComps: copyCompData(patch.takeComps), takeLaneClipId: patch.takeLaneClipId } : track;
      }), takeCompTarget: state.takeCompTarget ? editor : null, selectedClipId, selectedClipIds: [...selectedClipIds], isModified: true }));
      if (!confirmed) void get().syncClipsWithBackend().catch(logBridgeError("take comp"));
    };
    const previous = capture(before.tracks), next = capture(nextTracks);
    const checkedApply = async (patches: typeof next, editor: TakeCompTarget | null, selectedId: string | null, selectedIds: string[]) => {
      if (getProjectEpoch() !== epoch || get().transport.isPlaying || recordingInProgress(get())
        || patches.some(patch => !get().tracks.some(track => track.id === patch.id))) return false;
      const rollback = get().tracks.filter(track => patches.some(patch => patch.id === track.id)).map(track => ({ id: track.id,
        clips: copyCompData(track.clips), takeComps: copyCompData(track.takeComps ?? []), takeLaneClipId: track.takeLaneClipId }));
      const old = get(); apply(patches, editor, selectedId, selectedIds);
      const appliedTracks = get().tracks;
      try {
        await get().syncClipsWithBackend();
        if (getProjectEpoch() !== epoch) return false;
        if (get().transport.isPlaying || recordingInProgress(get())
          || patches.some(patch => get().tracks.find(track => track.id === patch.id)?.clips !== appliedTracks.find(track => track.id === patch.id)?.clips))
          throw new Error("The comp changed during native publication.");
        return true;
      }
      catch (error) {
        if (getProjectEpoch() === epoch) {
          // Compensate only our still-owned values; never overwrite later edits.
          const owned = rollback.filter(patch => get().tracks.find(track => track.id === patch.id)?.clips === appliedTracks.find(track => track.id === patch.id)?.clips);
          apply(owned, old.takeCompTarget, old.selectedClipId, old.selectedClipIds);
          await get().syncClipsWithBackend().catch(logBridgeError("restore failed comp publication"));
        }
        throw error;
      }
    };
    const result = commandManager.execute({ type: "EDIT_TAKE_COMP", description, timestamp: Date.now(),
      execute: () => confirmed ? checkedApply(next, target, selection[0] ?? null, selection) : apply(next, target, selection[0] ?? null, selection),
      undo: () => confirmed ? checkedApply(previous, before.takeCompTarget, before.selectedClipId, before.selectedClipIds) : apply(previous, before.takeCompTarget, before.selectedClipId, before.selectedClipIds) });
    set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    return result;
  };
  const save = (comp: TakeComp, track: Track, target: TakeCompTarget) => {
    if (comp.regions.length > 2048) { get().showToast("This comp has reached the 2048-region limit.", "error"); return; }
    const clips = materializeTakeComp(comp), ids = new Set(comp.clipIds);
    const updated = { ...comp, clipIds: clips.map(clip => clip.id), fingerprint: compFingerprint(clips), flattened: false, bounced: false };
    transact("Edit take comp", get().tracks.map(item => item.id === track.id ? { ...item,
      clips: [...item.clips.filter(clip => !ids.has(clip.id)), ...clips].sort((a, b) => a.startTime - b.startTime),
      takeComps: [...(item.takeComps ?? []).filter(item => item.id !== comp.id), updated] } : item),
    { ...target, compId: comp.id }, clips.map(clip => clip.id));
  };
  const editTrackTakes = (id: string, description: string, edit: (track: Track) => Track) => {
    const track = get().tracks.find(track => track.id === id);
    if (!track || locked(track, track.clips)) return;
    const before = copyCompData(track), after = edit(copyCompData(track));
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const apply = (snapshot: Track) => {
      set(state => ({ tracks: state.tracks.map(track => track.id === id ? { ...track, clips: copyCompData(snapshot.clips),
        takes: copyCompData(snapshot.takes), activeTakeIndex: snapshot.activeTakeIndex } : track), isModified: true }));
      void get().syncClipsWithBackend().catch(logBridgeError("track takes"));
    };
    commandManager.execute({ type: "EDIT_TRACK_TAKES", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before) });
    set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
  };
  const mainLane = (track: Track): Track => {
    const active = track.activeTakeIndex;
    if (active <= 0 || active > track.takes.length) return track;
    const takes = [...track.takes], main = takes[active - 1];
    takes[active - 1] = track.clips;
    return { ...track, clips: main, takes, activeTakeIndex: 0 };
  };
  const editable = () => {
    const entry = resolve();
    if (!entry || locked(entry.track, entry.comp ? entry.track.clips.filter(clip => entry.comp!.clipIds.includes(clip.id)) : entry.clip ? [entry.clip] : [])) return null;
    if (entry.comp && !compIsCurrent(entry.track, entry.comp)) {
      get().showToast("Comp clips changed outside the editor. Restore the original or keep the current flattened clips.", "error"); return null;
    }
    return entry;
  };
  const metadataEdit = (description: string, entry: NonNullable<ReturnType<typeof resolve>>, comp: TakeComp) => {
    transact(description, get().tracks.map(track => track.id === entry.track.id ? { ...track,
      takeComps: [...(track.takeComps ?? []).filter(item => item.id !== comp.id), comp] } : track),
      { ...entry.target, compId: comp.id }, comp.clipIds);
  };
  const playlistName = (name: string) => name.trim().slice(0, 80);
  const cancelBounce = () => {
    const job = get().takeCompBounceJob;
    if (job) { set({ takeCompBounceJob: null }); void nativeBridge.cancelTakeCompBounce(job.id).catch(logBridgeError("cancel comp bounce")); }
  };
  return {
    cancelTakeCompBounce: cancelBounce,
    toggleTakeCompLanes: (trackId: string, clipId?: string) => {
      const track = get().tracks.find(track => track.id === trackId);
      if (!track || locked(track, [])) return;
      const clip = track.clips.find(clip => clip.id === (clipId ?? get().selectedClipId));
      const id = clip ? takeCompForClip(track, clip.id)?.original.id ?? clip.id
        : track.takeComps?.find(comp => comp.original.id === clipId)?.original.id ?? track.takeLaneClipId;
      if (!id) return;
      transact("Toggle timeline take lanes", get().tracks.map(item => item.id === trackId ? { ...item,
        takeLaneClipId: track.takeLaneClipId === id ? undefined : id } : item),
        get().takeCompTarget ?? { trackId, clipId: clip?.id ?? id }, get().selectedClipIds);
    },
    saveTakeCompPlaylist: (name: string, replaceId?: string) => {
      const entry = editable(); if (!entry) return;
      try {
        const comp = entry.comp ?? (entry.clip ? createTakeComp(entry.clip) : null); if (!comp) return;
        const clean = playlistName(name), playlists = comp.playlists ?? [];
        if (!clean || /[\u0000-\u001f\u007f]/.test(clean) || playlists.some(item => item.id !== replaceId && item.name.toLowerCase() === clean.toLowerCase())
          || (!replaceId && playlists.length >= 16) || (replaceId && !playlists.some(item => item.id === replaceId))) {
          get().showToast("Use a unique playlist name (1–80 characters); a comp can hold 16 playlists.", "error"); return;
        }
        const id = replaceId ?? crypto.randomUUID();
        const playlist = { id, name: clean, regions: copyCompData(comp.regions), crossfadeMs: comp.crossfadeMs };
        metadataEdit(replaceId ? "Update comp playlist" : "Save comp playlist", entry,
          { ...comp, activePlaylistId: id, playlists: replaceId ? playlists.map(item => item.id === id ? playlist : item) : [...playlists, playlist] });
      } catch (error) { get().showToast(String(error), "error"); }
    },
    selectTakeCompPlaylist: (id: string) => {
      const entry = editable(), playlist = entry?.comp?.playlists?.find(item => item.id === id);
      if (!entry?.comp || !playlist) return;
      save({ ...entry.comp, regions: copyCompData(playlist.regions), crossfadeMs: playlist.crossfadeMs, activePlaylistId: id }, entry.track, entry.target);
    },
    renameTakeCompPlaylist: (id: string, name: string) => {
      const entry = editable(), comp = entry?.comp, clean = playlistName(name);
      if (!entry || !comp || !comp.playlists?.some(item => item.id === id) || !clean || /[\u0000-\u001f\u007f]/.test(clean)
        || comp.playlists.some(item => item.id !== id && item.name.toLowerCase() === clean.toLowerCase())) return;
      metadataEdit("Rename comp playlist", entry, { ...comp, playlists: comp.playlists.map(item => item.id === id ? { ...item, name: clean } : item) });
    },
    deleteTakeCompPlaylist: (id: string) => {
      const entry = editable(), comp = entry?.comp;
      if (!entry || !comp?.playlists?.some(item => item.id === id)) return;
      metadataEdit("Delete comp playlist", entry, { ...comp, playlists: comp.playlists.filter(item => item.id !== id),
        activePlaylistId: comp.activePlaylistId === id ? undefined : comp.activePlaylistId });
    },
    bounceTakeComp: async () => {
      const entry = editable(); if (!entry?.comp || get().takeCompBounceJob || get().transport.isPlaying) return false;
      const comp = entry.comp, problem = takeCompBounceProblem(comp);
      const rate = get().projectSampleRate || 48000;
      if (problem || ![44100, 48000, 88200, 96000].includes(rate)) { set({ takeCompError: problem ?? "Choose 44.1, 48, 88.2 or 96 kHz for a comp bounce." }); return false; }
      let batch: ReturnType<typeof beginRenderBatch>;
      try { batch = beginRenderBatch(get); } catch (error) { set({ takeCompError: String(error) }); return false; }
      const id = crypto.randomUUID(), epoch = getProjectEpoch();
      const pieces = entry.track.clips.filter(clip => comp.clipIds.includes(clip.id));
      const current = () => getProjectEpoch() === epoch && get().takeCompBounceJob?.id === id
        && !get().transport.isPlaying && !recordingInProgress(get())
        && get().tracks.find(track => track.id === entry.track.id)?.takeComps?.find(item => item.id === comp.id) === comp
        && get().tracks.find(track => track.id === entry.track.id)?.clips.filter(clip => comp.clipIds.includes(clip.id)).length === pieces.length
        && get().tracks.find(track => track.id === entry.track.id)?.clips.filter(clip => comp.clipIds.includes(clip.id)).every((clip, i) => clip === pieces[i])
        && !get().globalLocked && !get().lockSettings.items
        && !get().tracks.find(track => track.id === entry.track.id)?.frozen && pieces.every(clip => !clip.locked);
      set({ takeCompBounceJob: { id, compId: comp.id }, takeCompError: "" });
      const timer = setInterval(() => { if (!current()) void nativeBridge.cancelTakeCompBounce(id).catch(logBridgeError("retire comp bounce")); }, 100);
      let output: string | undefined, retained = false;
      try {
        // Saving the first playlist is metadata-only. Its original clip can
        // still have standalone edge fades, whereas swiped clips already
        // carry them as gain layers. Use the same conversion exactly once.
        const renderPieces = pieces.some(clip => clip.fadeIn > 0 || clip.fadeOut > 0)
          ? materializeTakeComp(comp) : pieces;
        const result = await nativeBridge.bounceTakeComp(id, { duration: comp.duration, sampleRate: rate,
          clips: renderPieces.map(clip => ({ filePath: clip.filePath, startTime: clip.startTime - comp.startTime, duration: clip.duration,
            offset: clip.offset, volumeDB: clip.volumeDB, muted: !!clip.muted, gainEnvelope: getClipPlaybackGainEnvelope(clip) })) });
        output = result.filePath;
        batch.assertCurrent();
        if (!current() || !result.success || result.cancelled) {
          if (getProjectEpoch() === epoch) set({ takeCompError: result.cancelled ? "Bounce cancelled; the comp was kept." : result.error || "The comp changed; the bounce was not applied." });
          return false;
        }
        if (!output || result.sampleRate !== rate || !Number.isFinite(result.duration) || Math.abs(result.duration! - comp.duration) > 1 / rate)
          throw new Error("Comp bounce returned invalid output audio.");
        const clip: AudioClip = { id: crypto.randomUUID(), name: `${comp.name} (bounced)`, filePath: output, startTime: comp.startTime,
          duration: comp.duration, sourceLength: result.duration, sampleRate: rate, offset: 0, volumeDB: 0, fadeIn: 0, fadeOut: 0,
          color: pieces[0]?.color ?? entry.track.color };
        const ids = new Set(comp.clipIds), updated = { ...comp, flattened: true, bounced: true, clipIds: [clip.id], fingerprint: compFingerprint([clip]) };
        retained = await transact("Bounce take comp (retain sources and playlists)", get().tracks.map(track => track.id === entry.track.id ? { ...track,
          clips: [...track.clips.filter(clip => !ids.has(clip.id)), clip].sort((a, b) => a.startTime - b.startTime),
          takeComps: track.takeComps?.map(item => item.id === comp.id ? updated : item) } : track),
          { ...entry.target, clipId: clip.id }, [clip.id], true) === true;
        if (!retained && getProjectEpoch() === epoch) set({ takeCompError: "Native playback rejected the bounced clip; the comp was restored." });
        return retained;
      } catch (error) { if (getProjectEpoch() === epoch) set({ takeCompError: String(error) }); return false; }
      finally {
        clearInterval(timer); batch.release();
        if (output && !retained && !projectMediaInventory(get()).some(item => mediaPathKey(item.path) === mediaPathKey(output!)))
          await nativeBridge.discardTakeCompBounce(output).catch(logBridgeError("discard comp bounce"));
        if (get().takeCompBounceJob?.id === id) set({ takeCompBounceJob: null });
      }
    },
    promoteClipsToTake: (trackId: string) => editTrackTakes(trackId, "Move clips to take lane", track => {
      if (!track.clips.length) return track;
      const normalized = mainLane(track);
      return { ...normalized, takes: [...normalized.takes, normalized.clips], clips: [], activeTakeIndex: 0 };
    }),
    setActiveTake: (trackId: string, takeIndex: number) => editTrackTakes(trackId, "Switch track take lane", track => {
      if (!Number.isInteger(takeIndex) || takeIndex < 0 || takeIndex > track.takes.length || takeIndex === track.activeTakeIndex) return track;
      const normalized = mainLane(track);
      if (takeIndex === 0) return normalized;
      const takes = [...normalized.takes], clips = takes[takeIndex - 1];
      takes[takeIndex - 1] = normalized.clips;
      return { ...normalized, clips, takes, activeTakeIndex: takeIndex };
    }),
    deleteTake: (trackId: string, takeIndex: number) => editTrackTakes(trackId, "Delete track take lane", track => {
      if (!Number.isInteger(takeIndex) || takeIndex < 1 || takeIndex > track.takes.length) return track;
      const normalized = mainLane(track);
      return { ...normalized, takes: normalized.takes.filter((_, index) => index !== takeIndex - 1) };
    }),
    openTakeCompEditor: (clipId?: string) => {
      const id = clipId ?? get().selectedClipId;
      const track = get().tracks.find(item => item.clips.some(clip => clip.id === id));
      if (!track || !id) return;
      set({ takeCompTarget: { trackId: track.id, clipId: id, compId: takeCompForClip(track, id)?.id } });
    },
    closeTakeCompEditor: () => { cancelBounce(); set({ takeCompTarget: null, takeCompError: "" }); },
    swipeTakeComp: (source: number, start: number, end: number, crossfadeMs?: number, target?: TakeCompTarget) => {
      const entry = resolve(target);
      if (!entry || locked(entry.track, entry.comp ? entry.track.clips.filter(clip => entry.comp!.clipIds.includes(clip.id)) : entry.clip ? [entry.clip] : [])) return;
      if (entry.comp && !compIsCurrent(entry.track, entry.comp)) { get().showToast("Comp clips changed outside the editor. Restore the original or keep the current flattened clips.", "error"); return; }
      if (!entry.comp && !entry.clip) return;
      try {
        const original = entry.comp ?? createTakeComp(entry.clip!);
        // Apply crossfade uses a zero-width range. A real swipe wholly
        // outside the recorded pass must not materialize or revise the stack.
        if (!original.sources[source] || (start !== end &&
          !takeSourceWindow(original.startTime, original.sources[source], Math.min(start, end), Math.max(start, end)))) return;
        let next = swipeTakeComp(original, source, start, end);
        if (crossfadeMs !== undefined && Number.isFinite(crossfadeMs) && crossfadeMs !== next.crossfadeMs)
          next = { ...next, crossfadeMs: Math.max(0, Math.min(50, crossfadeMs)) };
        if (next === original && entry.comp && !entry.comp.flattened) return;
        save(next, entry.track, entry.target);
      } catch (error) { get().showToast(String(error), "error"); }
    },
    flattenTakeComp: () => {
      const entry = resolve();
      if (!entry?.comp || entry.comp.flattened || locked(entry.track, entry.track.clips.filter(clip => entry.comp!.clipIds.includes(clip.id)))) return;
      const comp = entry.comp, ids = new Set(comp.clipIds);
      const clips = entry.track.clips.map(clip => ids.has(clip.id) ? { ...clip, compSessionId: undefined, groupId: undefined } : clip);
      transact("Flatten take comp (retain original takes)", get().tracks.map(track => track.id === entry.track.id ? { ...track, clips,
        takeComps: track.takeComps?.map(item => item.id === comp.id ? { ...item, flattened: true,
          detached: !compIsCurrent(entry.track, comp), fingerprint: compFingerprint(clips.filter(clip => ids.has(clip.id))) } : item) } : track), entry.target, comp.clipIds);
    },
    restoreTakeCompOriginal: () => {
      const entry = resolve();
      if (!entry?.comp) return;
      const comp = entry.comp, ids = new Set(comp.clipIds);
      if (get().tracks.some(track => locked(track, track.clips.filter(clip => ids.has(clip.id))) && (track.id === entry.track.id || track.clips.some(clip => ids.has(clip.id))))) return;
      const tracks = get().tracks.map(track => ({ ...track, clips: [
        ...track.clips.filter(clip => !ids.has(clip.id)), ...(track.id === entry.track.id ? [copyCompData(comp.original)] : [])
      ].sort((a, b) => a.startTime - b.startTime), takeComps: track.takeComps?.filter(item => item.id !== comp.id) }));
      transact("Restore original take stack", tracks, { trackId: entry.track.id, clipId: comp.original.id }, [comp.original.id]);
    },
  };
};

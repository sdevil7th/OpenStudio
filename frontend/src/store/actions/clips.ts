// @ts-nocheck
/**
 * Clip management actions — add, remove, select, deselect, copy, cut, paste clips.
 * Extracted from useDAWStore.ts for modularity.
 */

import { nativeBridge } from "../../services/NativeBridge";
import { commandManager } from "../commands";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { syncAutomationLaneToBackend, syncTempoMarkersToBackend } from "./storeHelpers";
import { serializeMIDIClipsForBackend } from "../../utils/midiClipSerialization";
import { createDefaultTrack } from "../useDAWStore";
import { hasTiming } from "../../utils/desktopTempoEligibility";
import { tempoPolicy } from "../../utils/importTempo";
import { getProjectActivation, getProjectEpoch } from "../../utils/projectLifetime";
import { getClipPlaybackGainEnvelope, reconcileCrossfadeTracks } from "../../utils/clipCrossfades";
import { prepareImportedProjectRateCopy } from "./audioConversion";
import { isVideoPath } from "../../utils/linkedVideo";
import { importLinkedVideo } from "../../services/linkedVideo";
import { mediaPathKey } from "../../utils/projectMedia";

import { clipSyncCache, enqueueClipBackendSync, makeClipKey, requireClipBridgeSuccess,
  type SyncedPlaybackClip } from "./clipBackendSync";
export { resetSyncCache } from "./clipBackendSync";
const AUDIO_PLAYBACK_LOG_PREFIX = "[audio.playback]";

function clampInsertIndex(index, trackCount) {
  if (!Number.isFinite(Number(index))) return trackCount;
  return Math.max(0, Math.min(trackCount, Math.round(Number(index))));
}

function normalizeMIDIVelocity(value, fallback = 80) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  if (parsed > 0 && parsed < 1) return Math.max(1, Math.min(127, Math.round(parsed * 127)));
  return Math.max(1, Math.min(127, Math.round(parsed)));
}

function normalizeMIDIImportTrack(rawTrack, index, fallbackName) {
  const events = [];
  const ccEvents = [];
  let maxTime = 0;
  const rawEvents = Array.isArray(rawTrack?.events) ? rawTrack.events : [];

  for (const rawEvent of rawEvents) {
    const timestamp = Math.max(0, Number(rawEvent?.timestamp) || 0);
    // The projection is half-open. Keep the last controller or pressure
    // release audible even when no later note extends the source window.
    const point = ["polyPressure", "channelPressure", "programChange", "pitchBend", "cc"].includes(rawEvent?.type);
    maxTime = Math.max(maxTime, timestamp + (point && timestamp > 0 ? 1 / 44100 : 0));
    const channel = Number.isFinite(Number(rawEvent?.channel))
      ? Math.max(1, Math.min(16, Math.round(Number(rawEvent.channel))))
      : undefined;

    if (rawEvent?.type === "noteOn" || rawEvent?.type === "noteOff") {
      const noteValue = Number(rawEvent.note);
      const releaseValue = Number(rawEvent.releaseVelocity ?? rawEvent.velocity ?? 0);
      events.push({
        timestamp,
        type: rawEvent.type,
        note: Math.max(0, Math.min(127, Math.round(Number.isFinite(noteValue) ? noteValue : 60))),
        velocity: rawEvent.type === "noteOn" ? normalizeMIDIVelocity(rawEvent.velocity)
          : Math.max(0, Math.min(127, Math.round(Number.isFinite(releaseValue) ? releaseValue : 0))),
        ...(rawEvent.type === "noteOff" && rawEvent.releaseVelocity !== undefined
          ? { releaseVelocity: Math.max(0, Math.min(127, Math.round(Number.isFinite(releaseValue) ? releaseValue : 0))) } : {}),
        channel,
      });
      continue;
    }

    if (rawEvent?.type === "cc") {
      ccEvents.push({
        time: timestamp,
        cc: Math.max(0, Math.min(127, Math.round(Number(rawEvent.controller) || 0))),
        value: Math.max(0, Math.min(127, Math.round(Number(rawEvent.value) || 0))),
        channel,
      });
      continue;
    }

    if (rawEvent?.type === "pitchBend") {
      const bend = Number(rawEvent.value);
      events.push({
        timestamp,
        type: "pitchBend",
        value: Math.max(0, Math.min(16383, Math.round(Number.isFinite(bend) ? bend : 8192))),
        channel,
      });
      continue;
    }
    if (["programChange", "channelPressure", "polyPressure"].includes(rawEvent?.type)) {
      const value = Number(rawEvent.value), note = Number(rawEvent.note);
      events.push({ timestamp, type: rawEvent.type,
        value: Math.max(0, Math.min(127, Math.round(Number.isFinite(value) ? value : 0))), channel,
        ...(rawEvent.type === "polyPressure" ? { note: Math.max(0, Math.min(127, Math.round(Number.isFinite(note) ? note : 60))) } : {}) });
    }
  }


  return {
    name: rawTrack?.name || fallbackName || `MIDI Track ${index + 1}`,
    channel: rawTrack?.channel,
    events,
    ccEvents,
    duration: Math.max(0.25, maxTime || 4),
    isEmpty: events.length === 0 && ccEvents.length === 0,
  };
}

function mergeMIDIImportTracks(normalizedTracks, baseName) {
  const events = [];
  const ccEvents = [];
  let duration = 0;

  for (const track of normalizedTracks) {
    duration = Math.max(duration, Number(track.duration) || 0);
    events.push(...(track.events || []).map((event) => ({ ...event })));
    ccEvents.push(...(track.ccEvents || []).map((event) => ({ ...event })));
  }

  return {
    name: baseName,
    // Equal timestamp and payload do not identify a duplicate MIDI event.
    // Stable order preserves repeated hits and same-tick controller resets.
    events: events.sort((a, b) => a.timestamp - b.timestamp),
    ccEvents: ccEvents.sort((a, b) => a.time - b.time),
    duration: Math.max(0.25, duration || 4),
  };
}

function syncMIDITrackIds(get, trackIds) {
  const state = get();
  for (const trackId of trackIds) {
    const track = state.tracks.find((candidate) => candidate.id === trackId);
    if (!track) continue;
    nativeBridge
      .setTrackMIDIClips(track.id, serializeMIDIClipsForBackend(track.midiClips || [], track.midiEffects || []))
      .catch(logBridgeError("midi sync"));
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SetFn = (...args: any[]) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GetFn = () => any;

export const clipActions = (set: SetFn, get: GetFn) => ({
    addClip: (trackId, clip) => {
      if (get().tracks.find(t => t.id === trackId)?.linkedVideoOwner) throw new Error("Use the linked video editor for this track.");
      set((state) => ({
        tracks: state.tracks.map((t) =>
          t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t,
        ),
      }));
    },

    removeClip: (trackId, clipId) => {
      if (get().tracks.find(t => t.id === trackId)?.linkedVideoOwner) throw new Error("Use the linked video editor for this track.");
      set((state) => ({
        tracks: reconcileCrossfadeTracks(state.tracks.map((t) =>
          t.id === trackId
            ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
            : t,
        )),
      }));
    },

    importExternalMediaAtTimeline: async (request) => {
      if (isVideoPath(request.filePath)) { await importLinkedVideo(request.filePath, request.startTime ?? 0); return; }
      if (request.trackId && get().tracks.find(t => t.id === request.trackId)?.linkedVideoOwner) throw new Error("Import other media on a separate audio track.");
      const startedAt = performance.now();
      const projectEpoch = getProjectEpoch();
      const sourcePath = request.filePath;
      const fileName = sourcePath.split(/[/\\]/).pop() || "Audio";
      const clipName = request.name || fileName.replace(/\.[^.]+$/, "") || "Audio";
      const existingTrack = request.trackId
        ? get().tracks.find((track) => track.id === request.trackId)
        : null;
      const createdTrackId = existingTrack ? null : (request.trackId || crypto.randomUUID());
      const trackId = existingTrack?.id || createdTrackId;
      const trackColor = existingTrack?.color || `hsl(${(get().tracks.length * 60) % 360}, 60%, 50%)`;
      const provisionalDuration = Math.max(0.25, request.duration || 4);
      const clipId = crypto.randomUUID();
      const provisionalClip = {
        id: clipId,
        filePath: sourcePath,
        name: clipName,
        startTime: Math.max(0, request.startTime || 0),
        duration: provisionalDuration,
        offset: 0,
        color: trackColor,
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
        sampleRate: request.sampleRate || 44100,
        sourceLength: provisionalDuration,
        importStatus: "probing",
        waveformStatus: request.waveformStatus || "preview",
      };
      let createdTrack = createdTrackId
        ? createDefaultTrack(createdTrackId, clipName, trackColor, "audio", get().tracks)
        : null;
      const requestedInsertIndex = request.insertIndex;
      const syncCreatedTrackLayout = async () => {
        if (!createdTrack) return;
        await nativeBridge.setTrackInputChannels(createdTrack.id, createdTrack.inputStartChannel, createdTrack.inputChannelCount);
        await nativeBridge.setTrackChannelCount(createdTrack.id, createdTrack.trackChannelCount);
        const index = get().tracks.findIndex(track => track.id === createdTrack.id);
        if (index >= 0) await nativeBridge.reorderTrack(createdTrack.id, index);
      };

      let replayClip = provisionalClip;
      let nativeTrackReady = Promise.resolve(true);
      let generation = 0;
      let inspectedMediaInfo = null;
      const importPolicy = get().projectAudioImportPolicy;
      const eligible = (state) => {
        const {transport, tracks} = state;
        const pending = transport.importBatch ?? [];
        return !hasTiming(state) && !transport.isRecording && tempoPolicy() !== "off" &&
          tracks.every(track=>!track.midiClips?.length && !track.automationLanes?.some(lane=>lane.points.length) &&
            track.clips.every(clip=>clip.importStatus==="failed" || pending.includes(clip.id)));
      };
      const command = {
        type: "IMPORT_EXTERNAL_MEDIA",
        description: `Import "${clipName}"`,
        timestamp: Date.now(),
        execute: () => {
          const run = ++generation;
          set((state) => {
            let tracks = state.tracks;
            if (createdTrack && !tracks.some((track) => track.id === createdTrack.id)) {
              const newTracks = [...tracks];
              newTracks.splice(clampInsertIndex(requestedInsertIndex, newTracks.length), 0, createdTrack);
              tracks = newTracks;
              nativeTrackReady = nativeBridge.addTrack(createdTrack.id, "audio").then(async ready => {
                if (!ready) return false;
                await syncCreatedTrackLayout();
                return true;
              }).catch(() => false);
            }

            return {
              ...(run===1 && eligible(state) ? {transport:{...state.transport,
                importBatch:[...(state.transport.importBatch??[]),clipId]}} : {}),
              tracks: tracks.map((track) =>
                track.id === trackId && !track.clips.some((clip) => clip.id === clipId)
                  ? { ...track, clips: [...track.clips, replayClip] }
                  : track,
              ),
              isModified: true,
              selectedTrackIds: [trackId],
              selectedTrackId: trackId,
              selectedClipIds: [clipId],
              selectedClipId: clipId,
            };
          });
          if (replayClip.importStatus === "ready" && inspectedMediaInfo) {
            const info = replayClip.originalFilePath ? { ...inspectedMediaInfo, filePath: replayClip.filePath,
              sampleRate: replayClip.sampleRate, originalFilePath: replayClip.originalFilePath } : inspectedMediaInfo;
            void prepareAndPublish(run, info).catch(error => {
              if (error?.name !== "AbortError") console.error("[DAWStore] Import redo failed:", error);
            });
          }
        },
        undo: () => {
          ++generation;
          get().cancelProjectRateCopy(clipId);
          const current = get().tracks
            .flatMap((track) => track.clips.map((clip) => ({ trackId: track.id, clip })))
            .find((entry) => entry.clip.id === clipId);
          if (current) {
            nativeBridge.removePlaybackClipById(current.trackId, current.clip.id).catch(() => false);
          }
          if (createdTrack) {
            nativeBridge.removeTrack(createdTrack.id).catch(() => false);
          }
          set((state) => ({
            ...(state.transport.importBatch?.includes(clipId) ? {transport:{...state.transport,importBatch:undefined}} : {}),
            tracks: createdTrack
              ? state.tracks.filter((track) => track.id !== createdTrack.id)
              : state.tracks.map((track) =>
                  track.id === trackId
                    ? { ...track, clips: track.clips.filter((clip) => clip.id !== clipId) }
                    : track,
                ),
            isModified: true,
            selectedTrackIds: state.selectedTrackIds.filter((id) => id !== createdTrack?.id),
            selectedClipIds: state.selectedClipIds.filter((id) => id !== clipId),
            selectedClipId: state.selectedClipId === clipId ? null : state.selectedClipId,
            selectedTrackId: state.selectedTrackId === createdTrack?.id ? null : state.selectedTrackId,
          }));
        },
      };

      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });

      const updateClip = (patch) => {
        replayClip = { ...replayClip, ...patch };
        if (getProjectEpoch() !== projectEpoch) return;
        set((state) => ({
          tracks: state.tracks.map((track) =>
            track.clips.some(clip => clip.id === clipId)
              ? {
                  ...track,
                  clips: track.clips.map((clip) =>
                    clip.id === clipId ? { ...clip, ...patch } : clip,
                  ),
                }
              : track,
          ),
        }));
      };
      const clipStillExists = () =>
        getProjectEpoch() === projectEpoch && get().tracks.some((track) => track.clips.some((clip) => clip.id === clipId));

      const prepareAndPublish = async (run, originalInfo) => {
        const stillValid = () => generation === run && clipStillExists()
          && get().tracks.some(track => track.clips.some(clip => clip.id === clipId && clip.filePath === originalInfo.filePath));
        if (!stillValid()) return;
        const mediaInfo = importPolicy === "project-rate-copy" && originalInfo.sampleRate !== get().projectSampleRate
          ? await prepareImportedProjectRateCopy(set, get, trackId, clipId, originalInfo, stillValid)
          : originalInfo;
        if (!stillValid()) return;
        updateClip({ filePath: mediaInfo.filePath, sampleRate: mediaInfo.sampleRate,
          sourceLength: mediaInfo.duration, originalFilePath: mediaInfo.originalFilePath,
          importStatus: "preparingPlayback" });
        replayClip = { ...replayClip, importStatus: "ready", waveformStatus: "building" };
        const ready = await nativeTrackReady;
        if (generation !== run || !clipStillExists()) return;
        if (!ready) throw new Error("The audio engine could not create the track.");
        await syncCreatedTrackLayout();
        if (generation !== run || !clipStillExists()) return;
        const entry = get().tracks.flatMap(track => track.clips.map(clip => ({ trackId: track.id, clip })))
          .find(item => item.clip.id === clipId && item.clip.filePath === mediaInfo.filePath);
        if (!entry) return;
        const live = entry.clip;
        const accepted = await nativeBridge.addPlaybackClip(entry.trackId, mediaInfo.filePath,
          live.startTime, live.duration, live.offset, live.volumeDB, live.fadeIn, live.fadeOut, clipId,
          live.pitchCorrectionSourceFilePath, live.pitchCorrectionSourceOffset, live.fadeInShape ?? 0, live.fadeOutShape ?? 0);
        if (generation !== run || !clipStillExists()) return;
        if (!accepted) throw new Error("The audio engine could not prepare the imported clip.");
        const envelope = getClipPlaybackGainEnvelope(live);
        if (envelope.length) await nativeBridge.setClipGainEnvelope(entry.trackId, clipId, envelope);
        if (generation === run && clipStillExists()) updateClip({ importStatus: "ready", waveformStatus: "building" });
      };

      try {
        const mediaInfo = await nativeBridge.probeMediaFile(sourcePath);
        if (!mediaInfo || !mediaInfo.filePath || !mediaInfo.duration) {
          updateClip({ importStatus: "failed" });
          throw new Error("Unsupported file format or failed to read: " + sourcePath);
        }
        inspectedMediaInfo = mediaInfo;
        updateClip({
          filePath: mediaInfo.filePath,
          duration: mediaInfo.duration,
          sampleRate: mediaInfo.sampleRate,
          sourceLength: mediaInfo.duration,
          importStatus: "preparingPlayback",
        });
        if (createdTrack) {
          const channels = Math.max(1, Math.min(8, Math.round(mediaInfo.numChannels || 2)));
          createdTrack = { ...createdTrack, inputType: channels === 1 ? "mono" : "stereo",
            inputChannelCount: channels === 1 ? 1 : 2, trackChannelCount: channels };
          if (clipStillExists()) set(state => ({ tracks: state.tracks.map(track =>
            track.id === createdTrack.id ? { ...track, inputType: createdTrack.inputType,
              inputChannelCount: createdTrack.inputChannelCount, trackChannelCount: createdTrack.trackChannelCount } : track) }));
        }

        // Retain decoded metadata even if Undo happened during the probe.
        // Redo can then restore the finished import without leaving a placeholder.
        replayClip = { ...replayClip, importStatus: "ready", waveformStatus: "building" };
        await prepareAndPublish(generation, mediaInfo);
        if (clipStillExists()) {
          updateClip({ importStatus: "ready", waveformStatus: "building" });
          console.log("[audio.import] external import ready", {
            filePath: mediaInfo.filePath,
            ms: Number((performance.now() - startedAt).toFixed(1)),
          });
        }
      } catch (error) {
        if (error?.name === "AbortError") {
          if (clipStillExists()) updateClip({ importStatus: "ready" });
          return;
        }
        updateClip({ importStatus: "failed" });
        console.error("[DAWStore] Failed to import external media:", error);
        throw error;
      }
    },

    importExternalMIDIAtTimeline: async (request) => {
      if (get().globalLocked || get().projectTabBusy || get().isProjectLoading) return;
      const activation = getProjectActivation();
      const sourcePath = request.filePath;
      const fileName = sourcePath.split(/[/\\]/).pop() || "MIDI";
      const baseName = request.name || fileName.replace(/\.[^.]+$/, "") || "MIDI";
      const shouldUsePreviewTracks = Array.isArray(request.parsedTracks) && request.parsedTracks.length > 0;

      const importResult = shouldUsePreviewTracks
        ? { success: true, tracks: request.parsedTracks, sourceTempoInfo: request.sourceTempoInfo }
        : await nativeBridge.importMIDIFile(sourcePath);
      if (getProjectActivation() !== activation || get().globalLocked || get().projectTabBusy || get().isProjectLoading) return;
      if (request.targetTrackId && !get().tracks.some(track => track.id === request.targetTrackId && !track.frozen)) {
        throw new Error("The target MIDI track is unavailable. Select a track and try again.");
      }
      const normalizedTracks = (importResult.tracks || [])
        .map((track, index) => normalizeMIDIImportTrack(track, index, importResult.tracks?.length === 1 ? baseName : `${baseName} ${index + 1}`))
        .filter((track) => !track.isEmpty);

      if (normalizedTracks.length === 0) {
        throw new Error(importResult.error || "No supported MIDI events found in file: " + sourcePath);
      }

      const mergedSource = mergeMIDIImportTracks(normalizedTracks, baseName);
      const existingTrack = request.targetTrackId
        ? get().tracks.find((track) => track.id === request.targetTrackId)
        : null;
      const canUseExistingTrack =
        existingTrack &&
        (existingTrack.type === "midi" || existingTrack.type === "instrument");
      const initialTracks = get().tracks;
      const targetTrackIndex = existingTrack
        ? initialTracks.findIndex((track) => track.id === existingTrack.id)
        : -1;
      const insertIndex = clampInsertIndex(
        request.insertIndex ?? (targetTrackIndex >= 0 ? targetTrackIndex : initialTracks.length),
        initialTracks.length,
      );
      const startTime = Math.max(0, request.startTime || 0);
      const touchedTrackIds = [];
      const importedClipIds = [];
      const createdTracks = [];
      const importedEntries = [];
      const targetTrackId = canUseExistingTrack ? existingTrack.id : crypto.randomUUID();
      const clipId = crypto.randomUUID();
      const color = canUseExistingTrack
        ? existingTrack.color || "#4361ee"
        : `hsl(${(insertIndex * 60) % 360}, 60%, 50%)`;

      if (!canUseExistingTrack) {
        createdTracks.push(createDefaultTrack(targetTrackId, baseName, color, "midi", initialTracks));
      }
      touchedTrackIds.push(targetTrackId);
      importedClipIds.push(clipId);
      importedEntries.push({
        trackId: targetTrackId,
        clip: {
          id: clipId,
          name: baseName,
          startTime,
          duration: mergedSource.duration,
          offset: 0,
          sourceStart: 0,
          sourceLength: mergedSource.duration,
          loopEnabled: true,
          loopOffset: 0,
          loopLength: mergedSource.duration,
          events: mergedSource.events,
          ccEvents: mergedSource.ccEvents,
          sourceTempoInfo: importResult.sourceTempoInfo,
          color,
        },
      });

      const syncAfterCreate = () => {
        const createdTrackIds = createdTracks.map((track) => track.id);
        if (createdTrackIds.length > 0) {
          const owner = getProjectActivation();
          Promise
            .all(createdTracks.map((track) => nativeBridge.addTrack(track.id, "midi").catch(() => false)))
            .finally(() => {
              if (getProjectActivation() === owner) syncMIDITrackIds(get, touchedTrackIds);
            });
        } else {
          syncMIDITrackIds(get, touchedTrackIds);
        }
      };

      const command = {
        type: "IMPORT_EXTERNAL_MIDI",
        description: `Import MIDI "${baseName}"`,
        timestamp: Date.now(),
        execute: () => {
          set((state) => {
            let tracks = state.tracks;
            if (createdTracks.length > 0) {
              const newTracks = [...tracks];
              let offset = 0;
              for (const track of createdTracks) {
                if (newTracks.some((candidate) => candidate.id === track.id)) continue;
                newTracks.splice(clampInsertIndex(insertIndex + offset, newTracks.length), 0, track);
                offset += 1;
              }
              tracks = newTracks;
            }

            return {
              tracks: tracks.map((track) => {
                const clipsForTrack = importedEntries
                  .filter((entry) => entry.trackId === track.id && !track.midiClips.some((clip) => clip.id === entry.clip.id))
                  .map((entry) => entry.clip);
                return clipsForTrack.length > 0
                  ? { ...track, midiClips: [...track.midiClips, ...clipsForTrack] }
                  : track;
              }),
              selectedTrackId: touchedTrackIds[0] || state.selectedTrackId,
              selectedTrackIds: [...touchedTrackIds],
              lastSelectedTrackId: touchedTrackIds[touchedTrackIds.length - 1] || state.lastSelectedTrackId,
              selectedClipId: importedClipIds[0] || state.selectedClipId,
              selectedClipIds: [...importedClipIds],
              isModified: true,
            };
          });
          syncAfterCreate();
        },
        undo: () => {
          for (const track of createdTracks) {
            nativeBridge.removeTrack(track.id).catch(() => false);
          }
          set((state) => ({
            tracks: createdTracks.length > 0
              ? state.tracks.filter((track) => !createdTracks.some((created) => created.id === track.id))
              : state.tracks.map((track) =>
                  touchedTrackIds.includes(track.id)
                    ? { ...track, midiClips: track.midiClips.filter((clip) => !importedClipIds.includes(clip.id)) }
                    : track,
                ),
            selectedClipId: importedClipIds.includes(state.selectedClipId) ? null : state.selectedClipId,
            selectedClipIds: state.selectedClipIds.filter((id) => !importedClipIds.includes(id)),
            selectedTrackId: touchedTrackIds.includes(state.selectedTrackId) ? null : state.selectedTrackId,
            selectedTrackIds: state.selectedTrackIds.filter((id) => !touchedTrackIds.includes(id)),
            lastSelectedTrackId: touchedTrackIds.includes(state.lastSelectedTrackId) ? null : state.lastSelectedTrackId,
            isModified: true,
          }));
          if (createdTracks.length === 0) {
            syncMIDITrackIds(get, touchedTrackIds);
          }
        },
      };

      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    syncClipsWithBackend: () => enqueueClipBackendSync(async () => {
      const syncStart = performance.now();
      const { tracks, missingMediaFiles } = get();
      const totalTrackClips = tracks.reduce((sum, track) => sum + track.clips.length, 0);
      const mutedTrackClips = tracks.reduce(
        (sum, track) => sum + track.clips.filter((clip) => clip.muted).length,
        0,
      );
      console.log(`${AUDIO_PLAYBACK_LOG_PREFIX} syncClipsWithBackend:start`, {
        totalTracks: tracks.length,
        totalTrackClips,
        mutedTrackClips,
      });

      // Build current clip set with keys
      const currentClips = new Map<string, SyncedPlaybackClip>();
      // Only paths already reported by this document's Missing Media inventory
      // need an existence probe. A restored original becomes playable on the next sync.
      const knownMissing = new Set(missingMediaFiles.filter(item => item.kind !== "nam").map(item => mediaPathKey(item.path)));
      const offlinePaths = new Set<string>();
      const recoveredPaths = new Set<string>();
      if (knownMissing.size) {
        const usedPaths = new Map<string,string>();
        for (const track of tracks) for (const clip of track.clips) {
          if (clip.muted || !clip.filePath) continue;
          const key = mediaPathKey(clip.filePath);
          if (knownMissing.has(key)) usedPaths.set(key,clip.filePath);
        }
        await Promise.all([...usedPaths].map(async ([key,path]) => {
          if (await nativeBridge.fileExists(path)) recoveredPaths.add(key);
          else offlinePaths.add(key);
        }));
      }
      for (const track of tracks) {
        for (const clip of track.clips) {
          if (clip.filePath && !clip.muted) {
            const offset = clip.offset || 0;
            const volumeDB = clip.volumeDB || 0;
            const fadeIn = clip.fadeIn || 0;
            const fadeOut = clip.fadeOut || 0;
            const fadeInCurve = clip.fadeInShape ?? 0;
            const fadeOutCurve = clip.fadeOutShape ?? 0;
            const offline = offlinePaths.size > 0 && offlinePaths.has(mediaPathKey(clip.filePath));
            const key = makeClipKey(track.id, clip.id, clip.filePath, clip.startTime, clip.duration, offset, volumeDB, fadeIn, fadeOut, fadeInCurve, fadeOutCurve) + (offline ? "|missing" : "");
            currentClips.set(key, {
              trackId: track.id,
              filePath: clip.filePath,
              startTime: clip.startTime,
              duration: clip.duration,
              offset,
              volumeDB,
              fadeIn,
              fadeOut,
              fadeInCurve,
              fadeOutCurve,
              clipId: clip.id,
              pitchCorrectionSourceFilePath: clip.pitchCorrectionSourceFilePath,
              pitchCorrectionSourceOffset: clip.pitchCorrectionSourceOffset,
              ...(offline ? { missingProjectMedia:true } : {}),
            });
          }
        }
      }

      const currentKeys = new Set(currentClips.keys());

      // Diff: find clips to remove (in old set but not in new)
      const toRemove: string[] = [];
      for (const key of clipSyncCache.clips.keys()) {
        if (!currentKeys.has(key)) toRemove.push(key);
      }

      // Diff: find clips to add (in new set but not in old)
      const toAdd: string[] = [];
      for (const key of currentKeys) {
        if (!clipSyncCache.clips.has(key)) toAdd.push(key);
      }

      // If more than 60% changed, just do a full clear+rebuild (cheaper than many removes)
      const t1 = performance.now();
      const totalOld = clipSyncCache.clips.size;
      const fullRebuild = totalOld === 0 || toRemove.length > totalOld * 0.6;
      console.log(`${AUDIO_PLAYBACK_LOG_PREFIX} syncClipsWithBackend:diff`, {
        cachedKeys: totalOld,
        currentKeys: currentKeys.size,
        toAdd: toAdd.length,
        toRemove: toRemove.length,
        fullRebuild,
      });
      if (toAdd.length > 0) {
        console.log(`${AUDIO_PLAYBACK_LOG_PREFIX} syncClipsWithBackend:toAdd`, toAdd.map((key) => currentClips.get(key)).filter(Boolean).map((clip) => ({
          trackId: clip!.trackId,
          clipId: clip!.clipId,
          filePath: clip!.filePath,
          startTime: clip!.startTime,
          duration: clip!.duration,
          offset: clip!.offset,
        })));
      }
      if (toRemove.length > 0) {
        console.log(`${AUDIO_PLAYBACK_LOG_PREFIX} syncClipsWithBackend:toRemoveKeys`, toRemove);
      }
      if (fullRebuild) {
        // Full rebuild — clear first, then batch-add all clips in parallel
        requireClipBridgeSuccess(
          await nativeBridge.clearPlaybackClips(),
          "clearPlaybackClips",
        );
        clipSyncCache.envelopes.clear();
        const allClips = Array.from(currentClips.values());
        if (allClips.length > 0) {
          requireClipBridgeSuccess(
            await nativeBridge.addPlaybackClipsBatch(allClips),
            "addPlaybackClipsBatch",
          );
        }
      } else {
        // Incremental: batch remove old in parallel, then batch add new in parallel
        if (toRemove.length > 0) {
          const removalResults = await Promise.all(
            toRemove.map((key) => {
              const clip = clipSyncCache.clips.get(key)!;
              return nativeBridge.removePlaybackClipById(clip.trackId, clip.clipId);
            }),
          );
          requireClipBridgeSuccess(
            removalResults.every((result) => result === true),
            "removePlaybackClipById",
          );
        }
        if (toAdd.length > 0) {
          const clipsToAdd = toAdd.map((key) => currentClips.get(key)!);
          for (const clip of clipsToAdd) clipSyncCache.envelopes.delete(`${clip.trackId}::${clip.clipId}`);
          requireClipBridgeSuccess(
            await nativeBridge.addPlaybackClipsBatch(clipsToAdd),
            "addPlaybackClipsBatch",
          );
        }
      }
      const t2 = performance.now();

      // Update cache
      clipSyncCache.clips = new Map(currentClips);

      // Collect all fire-and-forget sync promises to run in parallel
      const syncPromises: Promise<any>[] = [];

      // Sync MIDI clips for MIDI/instrument tracks so backend playback can
      // schedule the same note/CC data the frontend edits.
      for (const track of tracks) {
        if (track.type !== "midi" && track.type !== "instrument") continue;

        const midiClipsPayload = serializeMIDIClipsForBackend(track.midiClips, track.midiEffects || []);

        syncPromises.push(
          nativeBridge.setTrackMIDIClips(track.id, midiClipsPayload).catch(logBridgeError("sync")),
        );
      }

      // Manual gain and independent crossfades compose at publication time.
      // Empty updates clear a removed layer on Undo without removing the clip.
      const nextEnvelopeKeys = new Set<string>();
      for (const track of tracks) {
        for (const clip of track.clips) {
          if (clip.muted || !clip.filePath) continue;
          const key = `${track.id}::${clip.id}`;
          const envelope = getClipPlaybackGainEnvelope(clip);
          const signature = JSON.stringify(envelope);
          nextEnvelopeKeys.add(key);
          if (clipSyncCache.envelopes.get(key) === signature || (!envelope.length && !clipSyncCache.envelopes.has(key))) continue;
          syncPromises.push(nativeBridge.setClipGainEnvelope(track.id, clip.id, envelope).then(success => {
            requireClipBridgeSuccess(success, "setClipGainEnvelope");
            clipSyncCache.envelopes.set(key, signature);
          }));
        }
      }
      for (const key of clipSyncCache.envelopes.keys()) if (!nextEnvelopeKeys.has(key)) clipSyncCache.envelopes.delete(key);

      // Sync automation lanes to backend (all lanes, even empty ones, to sync modes)
      for (const track of tracks) {
        for (const lane of track.automationLanes) {
          syncPromises.push(syncAutomationLaneToBackend(track.id, lane));
        }
      }
      // Sync master automation lanes
      for (const lane of get().masterAutomationLanes) {
        syncPromises.push(syncAutomationLaneToBackend("master", lane));
      }
      // Also sync tempo markers to backend
      syncTempoMarkersToBackend(get().tempoMarkers);

      // Wait for all auxiliary syncs in parallel (not sequentially)
      await Promise.all(syncPromises);
      if (recoveredPaths.size && get().missingMediaFiles === missingMediaFiles) {
        const remaining = missingMediaFiles.filter(item => item.kind === "nam" || !recoveredPaths.has(mediaPathKey(item.path)));
        set({ missingMediaFiles:remaining, ...(remaining.length ? {} : {showMissingMedia:false}) });
      }
      const t3 = performance.now();

      console.log(`${AUDIO_PLAYBACK_LOG_PREFIX} frontend clips synced: total=${currentClips.size}, added=${toAdd.length}, removed=${toRemove.length}`, {
        fullRebuild,
        clipsMs: Number((t2 - t1).toFixed(1)),
        auxMs: Number((t3 - t2).toFixed(1)),
        totalMs: Number((t3 - syncStart).toFixed(1)),
      });
      console.log(`[DAW] syncClipsWithBackend: clips=${(t2 - t1).toFixed(0)}ms, aux=${(t3 - t2).toFixed(0)}ms, total=${(t3 - syncStart).toFixed(0)}ms (added: ${toAdd.length}, removed: ${toRemove.length}, auxCalls: ${syncPromises.length})`);
    }),

    importMedia: async (filePath, trackId, startTime) => {
      // Media Explorer must use the same undo, probe lifetime and project-rate
      // conversion policy as timeline and menu imports.
      const state = get();
      if (state.globalLocked || state.projectTabBusy || state.isProjectLoading) return;
      const target = state.tracks.find(t => t.id === trackId);
      if (!target || target.type !== "audio" || target.frozen || target.linkedVideoOwner) {
        throw new Error("Choose an editable audio track for this file.");
      }
      await state.importExternalMediaAtTimeline({ filePath, trackId, startTime });
    },


});

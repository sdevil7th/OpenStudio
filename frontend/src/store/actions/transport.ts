/**
 * Transport actions — play, record, stop, pause, seek, tempo, loop, punch,
 * time selection, record modes, playhead behavior.
 * Extracted from useDAWStore.ts for modularity.
 */

import { finishParameters } from "../../utils/masterFinish";
import { nativeBridge } from "../../services/NativeBridge";
import type { StoreApi } from "zustand";
import type { DAWState, DAWActions, AudioClip, RecordingClip, MIDIClip, MIDIEvent, Track } from "../useDAWStore";
import { useDialogueRecording } from "../dialogueRecordingStore";
import { commandManager } from "../commands";
import type { Command } from "../commands";
import { logBridgeError } from "../../utils/bridgeErrorHandler";
import { trimForReplaceRecording } from "./clipEditing";
import { resetSyncCache } from "./clips";
import { getProjectActivation, getProjectEpoch } from "../../utils/projectLifetime";
import { beginRecordingStop, currentRecordingStop, type SubscribeToRecordingStore } from "../../utils/recordingStop";
import { activateShortcutContext, getActiveShortcutContext, isEditableShortcutTarget } from "../../utils/shortcutContext";
import { isTimelineClipGestureLocked } from "../../utils/clipEditLock";
import { isRenderBatchActive } from "../../utils/renderBatch";

const AUDIO_TRANSPORT_LOG_PREFIX = "[audio.transport]";
const AUDIO_RECORD_LOG_PREFIX = "[audio.record]";

let recordStartInFlight = false;
let recordStartToken = 0;
let recordStartProjectEpoch = -1;
let playRequestToken = 0;

function quantizeRecordedMIDIEvents(events: MIDIEvent[], gridSeconds: number, strength: number) {
  const grid = Math.max(0.001, gridSeconds || 0.125);
  const amount = Math.max(0, Math.min(1, strength ?? 1));
  if (!events.length || amount <= 0) {
    return events.map((event) => ({ ...event })).sort((a, b) => a.timestamp - b.timestamp);
  }

  const nextEvents = events.map((event) => ({ ...event })).sort((a, b) => a.timestamp - b.timestamp);
  const noteOnStacks = new Map<string, number[]>();
  const moveRanges: Array<{ start: number; end: number; delta: number; channel: number; note?: number }> = [];

  const noteKey = (event: MIDIEvent) => `${event.channel ?? 1}:${event.note ?? -1}`;
  nextEvents.forEach((event, index) => {
    if (event.note === undefined) return;
    const key = noteKey(event);
    if (event.type === "noteOn" && (event.velocity ?? 0) > 0) {
      const stack = noteOnStacks.get(key) || [];
      stack.push(index);
      noteOnStacks.set(key, stack);
      return;
    }

    if (event.type !== "noteOff") return;
    const stack = noteOnStacks.get(key);
    const noteOnIndex = stack?.shift();
    if (noteOnIndex === undefined) return;

    const noteOn = nextEvents[noteOnIndex];
    const originalStart = Math.max(0, noteOn.timestamp || 0);
    const originalEnd = Math.max(originalStart + 0.001, event.timestamp || originalStart + 0.001);
    const targetStart = Math.max(0, Math.round(originalStart / grid) * grid);
    const nextStart = Math.max(0, originalStart + (targetStart - originalStart) * amount);
    const delta = nextStart - originalStart;
    noteOn.timestamp = nextStart;
    event.timestamp = Math.max(nextStart + 0.001, originalEnd + delta);
    moveRanges.push({ start: originalStart, end: originalEnd, delta, channel: noteOn.channel ?? 1, note: noteOn.note });
  });

  const controllerDeltaAt = (event: MIDIEvent) => {
    const time = event.timestamp;
    const candidates = moveRanges.filter((range) =>
      range.channel === (event.channel ?? 1) && (event.type !== "polyPressure" || range.note === event.note)
      && time >= range.start && time <= range.end,
    );
    if (candidates.length === 0) return 0;
    candidates.sort((a, b) => Math.abs(time - a.start) - Math.abs(time - b.start));
    return candidates[0].delta;
  };

  return nextEvents.map((event) => {
    if (event.type === "noteOn" || event.type === "noteOff") return event;
    const delta = controllerDeltaAt(event);
    return delta === 0 ? event : { ...event, timestamp: Math.max(0, (event.timestamp || 0) + delta) };
  }).sort((a, b) => a.timestamp - b.timestamp);
}

function asArray<T>(value: ArrayLike<T> | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value.length === "number") return Array.from(value);
  return [];
}

class RecordingRouteError extends Error {}

async function syncArmedTracksBeforeRecording(armedTracks: Array<{ track: Track }>, isCurrent: () => boolean) {
  // A newly created native track starts on the default stereo pair. Finish
  // mapping the whole take before reasserting any live input switches.
  for (const { track } of armedTracks) {
    if (!isCurrent()) return;
    if (!await nativeBridge.addTrack(track.id, track.type))
      throw new RecordingRouteError(`Could not prepare recording on ${track.name}.`);
    if (!isCurrent()) return;
    if (track.type !== "bus" && !await nativeBridge.setTrackType(track.id, track.type) && nativeBridge.hasNativeBackend())
      throw new RecordingRouteError(`Could not prepare the track type on ${track.name}.`);
    if (!isCurrent()) return;
    if (!await nativeBridge.setTrackInputChannels(
      track.id,
      track.inputStartChannel ?? 0,
      track.inputChannelCount ?? 2,
    )) throw new RecordingRouteError(`Could not set recording inputs on ${track.name}.`);

    if (track.type === "midi" || track.type === "instrument" || track.inputType === "midi") {
      if (!isCurrent()) return;
      if (!await nativeBridge.setTrackMIDIInput(
        track.id,
        track.midiInputDevice || "",
        track.midiChannel ?? 0,
      ) && nativeBridge.hasNativeBackend()) throw new RecordingRouteError(`Could not set the MIDI input on ${track.name}.`);
    }
  }
  for (const { track } of armedTracks) {
    if (!isCurrent()) return;
    const restored = track.monitorAutoOff
      ? await nativeBridge.setTrackInputMonitoring(track.id, track.monitorEnabled, true)
      : await nativeBridge.setTrackInputMonitoring(track.id, track.monitorEnabled);
    if (!restored)
      throw new RecordingRouteError(`Could not restore monitoring on ${track.name}.`);
    if (!isCurrent()) return;
    if (!await nativeBridge.setTrackRecordArm(track.id, track.armed))
      throw new RecordingRouteError(`Could not arm ${track.name}.`);
  }
}

function isMidiInputTrack(track: Track) {
  return track.type === "midi" || track.type === "instrument" || track.inputType === "midi";
}

async function missingRecordingInputHint(armedTracks: Array<{ track: Track }>) {
  const audioTracks = armedTracks.filter(({ track }) => track.type === "audio" && !isMidiInputTrack(track));
  if (!audioTracks.length) return;

  // Only diagnose a rejected start from the running device's actual input mask.
  // Device capabilities and channel counts alone cannot identify holes in a route.
  const setup = await nativeBridge.getAudioDeviceSetup().catch(() => undefined);
  const device = setup?.current;
  if (setup?.error || !device?.audioDeviceRunning || device.audioDeviceStatus !== "running"
    || !device.inputDevice || device.microphonePermissionRequired || device.microphonePermissionGranted === false) return;
  const { activeInputChannelIndices: indices, numInputChannels: total } = device;
  if (!Array.isArray(indices) || total == null || !Number.isInteger(total) || total <= 0
    || indices.some(i => !Number.isInteger(i) || i < 0 || i >= total)) return;
  const active = new Set(indices);
  if (active.size !== indices.length || active.size !== device.numActiveInputChannels) return;

  const affected: string[] = [];
  for (const { track } of audioTracks) {
    const start = track.inputStartChannel ?? 0;
    const width = track.inputChannelCount ?? 2;
    if (!Number.isSafeInteger(start) || start < 0 || (width !== 1 && width !== 2)) continue;
    const missing = (width === 1 ? [start] : [start, start + 1]).filter(i => !active.has(i));
    if (missing.length) affected.push(`${track.name} (${missing.map(i => i + 1).join(", ")})`);
  }
  if (affected.length) return `Recording failed. Inactive inputs on ${affected.join(", ")}. Choose active inputs or disarm those tracks.`;
}

async function ensureMIDIInputsReadyForRecording(armedMidiTracks: Track[], get: GetFn, isCurrent: () => boolean) {
  if (armedMidiTracks.length === 0) return;

  let available: Set<string> | undefined;
  try {
    const devices = await nativeBridge.getMIDIInputDevices();
    if (Array.isArray(devices) && devices.every(device => typeof device === "string")) {
      available = new Set(devices);
    }
  } catch (error) {
    console.warn(`${AUDIO_RECORD_LOG_PREFIX} record:getMIDIInputDevices failed`, error);
  }

  // A cached open name can outlive the USB endpoint. Let native open
  // validate each distinct device once, without changing any saved route.
  const opened = new Map<string, boolean>();
  const unavailable: string[] = [];
  const noDevices: string[] = [];
  for (const track of armedMidiTracks) {
    if (!isCurrent()) return;
    const deviceName = track.midiInputDevice?.trim();
    if (deviceName && available && !available.has(deviceName)) {
      unavailable.push(`${track.name} (${deviceName})`);
      continue;
    }
    if (!deviceName && !available?.size) {
      noDevices.push(track.name);
      continue;
    }
    for (const input of deviceName ? [deviceName] : available ?? []) {
      if (!opened.has(input)) {
        opened.set(input, await nativeBridge.openMIDIDevice(input).catch(() => false));
        if (!isCurrent()) return;
      }
      if (!opened.get(input)) unavailable.push(`${track.name} (${input})`);
    }
  }

  // Other inputs and the virtual keyboard can still record.
  if (unavailable.length) {
    get().showToast(`MIDI input unavailable for ${unavailable.join(", ")}. Reconnect the device or choose another input.`, "error");
  } else if (noDevices.length) {
    const reason = available ? "No MIDI devices found" : "Could not check MIDI devices";
    get().showToast(`${reason} for ${noDevices.join(", ")}. The virtual keyboard still works.`, "info");
  }
}

async function clearPitchRoutesForCorrectedSourcesBeforePlayback(reason: string) {
  try {
    const cleared = await nativeBridge.clearPitchPreviewRoutesForCorrectedSources();
    if (cleared > 0) {
      console.warn(`${AUDIO_TRANSPORT_LOG_PREFIX} ${reason}:clearedPitchPreviewRoutes`, { correctedSourceClipCount: cleared });
    }
  } catch (error) {
    console.warn(`${AUDIO_TRANSPORT_LOG_PREFIX} ${reason}:clearPitchPreviewRoutesForCorrectedSources failed`, error);
  }
}

type SetFn = StoreApi<DAWState & DAWActions>["setState"];
type GetFn = StoreApi<DAWState & DAWActions>["getState"];

function finishingRecording(get: GetFn) {
  if (!currentRecordingStop()) return false;
  get().showToast("Finishing recording. Try again when the take is ready.", "info");
  return true;
}

function focusRecordedSelection() {
  const { kind } = getActiveShortcutContext();
  if (kind !== "application" && kind !== "track_control_panel" && kind !== "mixer" && kind !== "timeline_ruler") return;
  if (typeof document !== "undefined" && isEditableShortcutTarget(document.activeElement)) return;
  activateShortcutContext({ kind: "timeline" });
}

export const transportActions = (set: SetFn, get: GetFn, subscribe: SubscribeToRecordingStore) => ({
    play: async () => {
      if(get().projectTabBusy||get().isProjectLoading||get().projectRestoreError)return;
      if (finishingRecording(get)) return;
      const requestToken = ++playRequestToken;
      const projectEpoch = getProjectEpoch();
      const isCurrentPlayRequest = () => requestToken === playRequestToken && projectEpoch === getProjectEpoch();
      const { transport, syncClipsWithBackend, pixelsPerSecond, timeSelection } = get();
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:start`, {
        transportBefore: transport,
      });
      console.log("[DAW] PLAY requested", {
        currentTime: transport.currentTime,
        loopEnabled: transport.loopEnabled,
        loopStart: transport.loopStart,
        loopEnd: transport.loopEnd,
        timeSelection,
      });

      // If time selection exists and loop is enabled, start from selection and sync loop bounds
      let startTime = transport.currentTime;
      if (timeSelection && transport.loopEnabled) {
        startTime = timeSelection.start;
        set((state) => ({
          transport: {
            ...state.transport,
            currentTime: timeSelection.start,
            loopStart: timeSelection.start,
            loopEnd: timeSelection.end,
          },
        }));
      } else if (transport.loopEnabled && transport.loopEnd > transport.loopStart) {
        // Loop enabled without time selection — if playhead is outside loop region, snap to loopStart
        if (startTime < transport.loopStart || startTime >= transport.loopEnd) {
          startTime = transport.loopStart;
          set((state) => ({
            transport: {
              ...state.transport,
              currentTime: transport.loopStart,
            },
          }));
        }
      }

      // Store the start position for stop behavior
      if(!await get().prepareAutomationAutoJoin(startTime) || !isCurrentPlayRequest())return;
      set({ playStartPosition: startTime });

      // Scroll timeline so playhead is visible (position it ~100px from left edge)
      set({ scrollX: Math.max(0, startTime * pixelsPerSecond - 100) });

      // Check if any track has ARA active — if so, use minimal play path
      // (matching the plugin-initiated requestStartPlayback path that works).
      // Skip syncClipsWithBackend when ARA is active — ARA tracks don't use
      // PlaybackEngine clips (fillTrackBuffer is skipped), and the full sync
      // disrupts the ARA renderer causing ~300ms/block.
      const araActive = await nativeBridge.hasAnyActiveARA();
      if (!isCurrentPlayRequest()) return;
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:ara`, { araActive, startTime });

      if (araActive) {
        await clearPitchRoutesForCorrectedSourcesBeforePlayback("play:ara");
        if (!isCurrentPlayRequest()) return;
        const positionResult = await nativeBridge.setTransportPosition(startTime);
        if (!isCurrentPlayRequest()) return;
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:setTransportPosition`, { startTime, positionResult });
        set((state) => ({
          transport: {
            ...state.transport,
            isPlaying: true,
            isPaused: false,
            isRecording: false,
          },
          recordingClips: [],
          recordSession: null,
          recordingMIDIPreviews: {},
        }));
        const playingResult = await nativeBridge.setTransportPlaying(true);
        if (!isCurrentPlayRequest()) {
          await nativeBridge.setTransportPlaying(false).catch(logBridgeError("play:cancelled"));
          return;
        }
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:setTransportPlaying`, { playingResult, mode: "ara" });
      } else {
        await syncClipsWithBackend();
        if (!isCurrentPlayRequest()) return;
        await clearPitchRoutesForCorrectedSourcesBeforePlayback("play:standard");
        if (!isCurrentPlayRequest()) return;
        const positionResult = await nativeBridge.setTransportPosition(startTime);
        if (!isCurrentPlayRequest()) return;
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:setTransportPosition`, { startTime, positionResult });
        set((state) => ({
          transport: {
            ...state.transport,
            isPlaying: true,
            isPaused: false,
            isRecording: false,
          },
          recordingClips: [],
          recordSession: null,
          recordingMIDIPreviews: {},
        }));
        const playingResult = await nativeBridge.setTransportPlaying(true);
        if (!isCurrentPlayRequest()) {
          await nativeBridge.setTransportPlaying(false).catch(logBridgeError("play:cancelled"));
          return;
        }
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} play:setTransportPlaying`, { playingResult, mode: "standard" });
      }

    },

    toggleRecord: async () => {
      const state = get();
      if ((recordStartInFlight && recordStartProjectEpoch === getProjectEpoch())
        || state.isPreparingToRecord || state.transport.isRecording || state.recordSession) {
        await state.stop();
        return;
      }
      await state.record();
    },

    record: async (dialoguePunch) => {
      if(get().projectTabBusy||get().isProjectLoading||get().projectRestoreError)return;
      if (finishingRecording(get)) return;
      if (isRenderBatchActive()) {
        get().showToast("Wait for the render to finish before recording.", "info");
        return;
      }
      if (recordStartInFlight && recordStartProjectEpoch !== getProjectEpoch()) {
        recordStartToken += 1;
        recordStartInFlight = false;
      }
      if (recordStartInFlight) {
        console.warn(`${AUDIO_RECORD_LOG_PREFIX} record ignored because a start is already in flight`);
        return;
      }

      const { tracks, transport, pixelsPerSecond, timeSelection } = get();
      if (transport.isRecording || get().recordSession) {
        console.warn(`${AUDIO_RECORD_LOG_PREFIX} record ignored because transport is already recording`);
        return;
      }

      const armedTracks = tracks
        .map((t) => ({ track: t }))
        .filter(({ track }) => track.armed);
      if (dialoguePunch && (transport.isPlaying || transport.loopEnabled || armedTracks.length !== 1
        || armedTracks[0].track.id !== dialoguePunch.trackId)) throw new Error("The armed recording destination changed.");
      if (armedTracks.length === 0) {
        get().showToast?.("Arm a track before recording", "info");
        return;
      }

      recordStartInFlight = true;
      const projectEpoch = getProjectEpoch();
      recordStartProjectEpoch = projectEpoch;
      const recordToken = ++recordStartToken;
      const transportRequestToken = ++playRequestToken;
      const isCurrentRecordRequest = () => recordToken === recordStartToken
        && projectEpoch === getProjectEpoch() && transportRequestToken === playRequestToken;
      set({ isPreparingToRecord: true });
      console.log(`${AUDIO_RECORD_LOG_PREFIX} record:start`, {
        transportBefore: transport,
        armedTrackIds: armedTracks.map(({ track }) => track.id),
      });

      let nativeStartRejected = false;
      try {
      const wasAlreadyPlaying = transport.isPlaying;
      const clickedPlayheadTime = transport.currentTime;
      const armedMidiTracks = armedTracks
        .map(({ track }) => track)
        .filter(isMidiInputTrack);

      if (!wasAlreadyPlaying) {
        await ensureMIDIInputsReadyForRecording(armedMidiTracks, get, isCurrentRecordRequest);
        if (!isCurrentRecordRequest()) return;
      }

      // If time selection exists and loop is enabled, start from selection
      if (!wasAlreadyPlaying && timeSelection && transport.loopEnabled) {
        set((state) => ({
          transport: {
            ...state.transport,
            currentTime: timeSelection.start,
            loopStart: timeSelection.start,
            loopEnd: timeSelection.end,
          },
        }));
      } else if (!wasAlreadyPlaying && transport.loopEnabled && transport.loopEnd > transport.loopStart) {
        // Loop enabled without time selection — if playhead is outside loop region, snap to loopStart
        if (transport.currentTime < transport.loopStart || transport.currentTime >= transport.loopEnd) {
          set((state) => ({
            transport: {
              ...state.transport,
              currentTime: transport.loopStart,
            },
          }));
        }
      }

      const currentTime = wasAlreadyPlaying ? clickedPlayheadTime : get().transport.currentTime;

      if (!wasAlreadyPlaying && (!await get().prepareAutomationAutoJoin(currentTime) || !isCurrentRecordRequest())) return;

      // Store the start position for stop behavior (only if not already playing)
      if (!wasAlreadyPlaying) {
        set({ playStartPosition: currentTime });
        // Scroll timeline so playhead is visible
        set({ scrollX: Math.max(0, currentTime * pixelsPerSecond - 100) });
      }

      // Create recording clips for armed tracks at current position
      const newRecordingClips: RecordingClip[] = armedTracks.map(
        ({ track }) => ({
          trackId: track.id,
          startTime: currentTime,
        }),
      );
      const nextRecordSession = {
        id: dialoguePunch?.id ?? crypto.randomUUID(),
        startTime: currentTime,
        trackIds: armedTracks.map(({ track }) => track.id),
        ...(dialoguePunch ? { dialoguePunch } : {}),
      };

      // Only sync clips with backend if we're starting fresh (not already playing)
      if (!wasAlreadyPlaying) {
        // Sync clips FIRST (slow), then position + play back-to-back
        try {
          await get().syncClipsWithBackend();
        } catch (error) {
          console.warn(`${AUDIO_RECORD_LOG_PREFIX} record:syncClipsWithBackend failed; continuing with recording`, error);
        }
        if (!isCurrentRecordRequest()) return;
        await syncArmedTracksBeforeRecording(armedTracks, isCurrentRecordRequest);
        if (!isCurrentRecordRequest()) return;
        const positionResult = await nativeBridge.setTransportPosition(currentTime);
        if (!isCurrentRecordRequest()) return;
        if (dialoguePunch && !positionResult) throw new Error("The recorder could not set the cue start position.");
        console.log(`${AUDIO_RECORD_LOG_PREFIX} record:setTransportPosition`, { currentTime, positionResult });
      } else {
        console.log(
          "[DAW] Punch-in recording: already playing, preserving playback state",
        );
        await syncArmedTracksBeforeRecording(armedTracks, isCurrentRecordRequest);
        if (!isCurrentRecordRequest()) return;
      }

      if (!isCurrentRecordRequest()) {
        console.warn(`${AUDIO_RECORD_LOG_PREFIX} record start cancelled before native recording`);
        return;
      }

      // Sync punch range with backend before recording starts
      const punchState = get().transport;
      if (dialoguePunch && (get().tracks.filter(t => t.armed).length !== 1
        || !get().tracks.find(t => t.id === dialoguePunch.trackId)?.armed || punchState.loopEnabled)) {
        throw new Error("The recording destination or transport changed.");
      }
      const punchResult = dialoguePunch
        ? await nativeBridge.setPunchRange(dialoguePunch.start + dialoguePunch.inputLatencySeconds, dialoguePunch.end + dialoguePunch.inputLatencySeconds, true)
        : await nativeBridge.setPunchRange(punchState.punchStart, punchState.punchEnd, punchState.punchEnabled);
      if (!isCurrentRecordRequest()) return;
      if (dialoguePunch && !punchResult) throw new Error("The recorder rejected the cue punch range.");
      console.log(`${AUDIO_RECORD_LOG_PREFIX} record:setPunchRange`, {
        punchStart: punchState.punchStart,
        punchEnd: punchState.punchEnd,
        punchEnabled: punchState.punchEnabled,
        punchResult,
      });

      // A fresh start prepares writers before the same native operation publishes
      // playback. Punch-in keeps the existing rolling transport and position.
      const cycle = await nativeBridge.configureRecordingCycle(punchState.loopEnabled, punchState.loopStart, punchState.loopEnd);
      if (!isCurrentRecordRequest()) return;
      const recordingResult = wasAlreadyPlaying
        ? await nativeBridge.setTransportRecording(true)
        : await nativeBridge.startPreparedRecording();
      if (!isCurrentRecordRequest()) return;
      console.log(`${AUDIO_RECORD_LOG_PREFIX} record:nativeCommit`, { recordingResult, wasAlreadyPlaying });
      if (!recordingResult) {
        nativeStartRejected = recordingResult === false;
        throw new Error("Native recording did not start");
      }
      set((state) => ({
        isPreparingToRecord: false,
        transport: { ...state.transport, isPlaying: true, isPaused: false, isRecording: true },
        recordingClips: newRecordingClips,
        recordSession: { ...nextRecordSession, nativeAudioCycle: cycle === "audio" },
        recordingMIDIPreviews: {},
      }));
      if (wasAlreadyPlaying) {
        void ensureMIDIInputsReadyForRecording(armedMidiTracks, get, isCurrentRecordRequest).catch((error) => {
          console.warn(`${AUDIO_RECORD_LOG_PREFIX} record:punchInMIDIInputReadiness failed`, error);
        });
      }
      } catch (error) {
        if (!isCurrentRecordRequest()) return;
        console.error(`${AUDIO_RECORD_LOG_PREFIX} record failed`, error);
        if (!transport.isPlaying) {
          await nativeBridge.setTransportPlaying(false).catch(logBridgeError("record:failedStartPlayback"));
          if (!isCurrentRecordRequest()) return;
        }
        const hint = error instanceof RecordingRouteError ? error.message
          : nativeStartRejected ? await missingRecordingInputHint(armedTracks) : undefined;
        if (!isCurrentRecordRequest()) return;
        get().showToast?.(hint ?? "Failed to start recording", "error");
        set((state) => ({
          isPreparingToRecord: false,
          transport: {
            ...state.transport,
            isPlaying: transport.isPlaying,
            isPaused: transport.isPaused,
            isRecording: transport.isRecording,
          },
          recordingClips: transport.isRecording ? state.recordingClips : [],
          recordSession: transport.isRecording ? state.recordSession : null,
          recordingMIDIPreviews: transport.isRecording ? state.recordingMIDIPreviews : {},
        }));
      } finally {
        if (recordToken === recordStartToken) {
          recordStartInFlight = false;
          if (projectEpoch === getProjectEpoch()) set({ isPreparingToRecord: false });
        }
      }
    },

    pause: async () => {
      if (currentRecordingStop()) return;
      const pauseRequestToken = ++playRequestToken;
      const projectEpoch = getProjectEpoch();
      const isCurrentPause = () => pauseRequestToken === playRequestToken && projectEpoch === getProjectEpoch();
      const pauseTime = get().transport.currentTime;
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} pause`, {
        transportBefore: get().transport,
      });
      set((state) => ({
        transport: { ...state.transport, isPlaying: false, isPaused: true },
      }));
      const result = await nativeBridge.setTransportPlaying(false);
      if (!result || !isCurrentPause()) return;
      const automationStopTime = nativeBridge.hasNativeBackend() ? await nativeBridge.getTransportPosition() : pauseTime;
      if (!isCurrentPause()) return;
      get().endAutomationWriteSession?.(automationStopTime);
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} pause:setTransportPlaying`, { result });
    },

    stop: async () => {
      const existingStop = currentRecordingStop();
      if (existingStop) return existingStop.done;
      const stopRequestToken = ++playRequestToken;
      const stopProjectEpoch = getProjectEpoch();
      const stopActivation = getProjectActivation();
      const { playStartPosition, transport, addClip, playheadStopBehavior } = get();
      const activeRecordSession = get().recordSession;
      const wasPreparingToRecord = recordStartInFlight || get().isPreparingToRecord;
      const wasRecording = transport.isRecording || Boolean(activeRecordSession) || wasPreparingToRecord;
      const recordingStop = wasRecording ? beginRecordingStop(subscribe) : undefined;
      try {
      if (!activeRecordSession && useDialogueRecording.getState().active) {
        const { cancelPendingDialogueStart } = await import("../../services/dialogueRecording");
        cancelPendingDialogueStart();
      }
      if (recordStartInFlight) {
        recordStartToken += 1;
        recordStartInFlight = false;
      }
      const wasPlaying = transport.isPlaying || transport.isPaused;
      console.log("[useDAWStore] STOP called. Was recording:", wasRecording);

      // Determine where to place playhead after stop
      // "stop-in-place": keep at current position (first stop press)
      // "return-to-start": go back to where play started (always)
      // Double-stop convention: if already stopped, go to start position
      let stopTime: number;
      if (!wasPlaying) {
        // Already stopped — return to play start position (double-stop)
        stopTime = playStartPosition;
      } else if (playheadStopBehavior === "stop-in-place") {
        stopTime = transport.currentTime;
      } else {
        stopTime = playStartPosition;
      }
      const intendedStopTime = stopTime;

      set((state) => ({
        isPreparingToRecord: false,
        transport: {
          ...state.transport,
          isPlaying: false,
          isPaused: false,
          isRecording: false,
          currentTime: stopTime,
        },
        recordingClips: [], // Clear recording clips
        recordSession: null,
        recordingMIDIPreviews: {},
        // Reset scroll to bring playhead into view
        scrollX: Math.max(0, stopTime * state.pixelsPerSecond - 100), // Keep 100px margin
        // Reset all meter levels and automation display values to zero on stop
        masterLevel: 0,
        meterLevels: {},
        peakLevels: {},
        automatedParamValues: {},
      }));
      console.log(
        "[useDAWStore] STOP State updated. Transport stopped, recordingClips cleared.",
      );
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} stop:stateUpdated`, {
        stopTime,
        wasPlaying,
        wasRecording,
      });

      // Invalidate queued sync work immediately. Await the barrier below before
      // directly registering completed recording clips with the backend.
      const clipSyncResetBarrier = resetSyncCache();

      // Stop playback and recording
      const playingResult = await nativeBridge.setTransportPlaying(false);
      // An editor drain may overlap a fresh Play or replacement project.
      // Its old Stop must not seek or close that new automation session.
      if (stopRequestToken !== playRequestToken || stopProjectEpoch !== getProjectEpoch()) return;
      if (!playingResult) return;
      const recordingResult = await nativeBridge.setTransportRecording(false);
      if (stopRequestToken !== playRequestToken || stopProjectEpoch !== getProjectEpoch()) return;
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} stop:native`, { playingResult, recordingResult });
      const automationStopTime = nativeBridge.hasNativeBackend() ? await nativeBridge.getTransportPosition() : transport.currentTime;
      if (stopRequestToken !== playRequestToken || stopProjectEpoch !== getProjectEpoch()) return;
      await nativeBridge.setTransportPosition(intendedStopTime).catch(logBridgeError("stop:setTransportPositionEarly"));
      if (stopRequestToken !== playRequestToken || stopProjectEpoch !== getProjectEpoch()) return;
      console.log("[useDAWStore] STOP Native transport stopped.");
      get().endAutomationWriteSession?.(automationStopTime);
      await clipSyncResetBarrier;
      if (stopActivation !== getProjectActivation()) return;

      // If we were recording, fetch the new clips and add them to the tracks
      if (wasRecording) {
        // Both reads drain their own native results. Wait for both before
        // publishing the take so Delete cannot see a partial audio/MIDI edit.
        const [audioResult, midiResult] = await Promise.allSettled([
          nativeBridge.getLastCompletedClips(),
          nativeBridge.getLastCompletedMIDIClips(),
        ]);
        if (stopActivation !== getProjectActivation()) return;
        let newClips = audioResult.status === "fulfilled" ? audioResult.value : [];
        const newMIDIClips = midiResult.status === "fulfilled" ? asArray(midiResult.value) : [];
        let attachedDialogueTake = false;
        if (activeRecordSession?.dialoguePunch && stopProjectEpoch === getProjectEpoch()) {
          const { finalizeDialogueRecording } = await import("../../services/dialogueRecording");
          attachedDialogueTake = await finalizeDialogueRecording(activeRecordSession.dialoguePunch, newClips);
          if (attachedDialogueTake) newClips = [];
          if (stopProjectEpoch !== getProjectEpoch() || stopRequestToken !== playRequestToken) return;
        }
        const before = get();
        const tracksBeforeRecordInsert = before.tracks;
        const selectionBeforeRecordInsert = {
          selectedClipId: before.selectedClipId,
          selectedClipIds: before.selectedClipIds,
          selectedTrackId: before.selectedTrackId,
          selectedTrackIds: before.selectedTrackIds,
          lastSelectedTrackId: before.lastSelectedTrackId,
          razorEdits: before.razorEdits,
        };
        const recordedClipIds: string[] = [];
        const recordedPlaybackClips: Array<{ trackId: string; clip: AudioClip }> = [];
        const currentTracks = before.tracks;
        const currentRecordMode = get().recordMode;
        let protectedOverlap = false;
        const tracksByIdAtStop = new Map(currentTracks.map((track) => [track.id, track]));
        const recordSessionTrackIds = new Set(activeRecordSession?.trackIds || []);
        const armedAudioTrackIds = new Set(
          currentTracks
            .filter((track) => (recordSessionTrackIds.has(track.id) || track.armed) && track.type === "audio")
            .map((track) => track.id),
        );
        const armedMIDITrackIds = new Set(
          currentTracks
            .filter((track) => (recordSessionTrackIds.has(track.id) || track.armed) && (track.type === "midi" || track.type === "instrument"))
            .map((track) => track.id),
        );
        console.log(
          "[useDAWStore] Received recorded clips:",
          JSON.stringify(newClips, null, 2),
          "mode:", currentRecordMode,
        );
        console.log(`${AUDIO_RECORD_LOG_PREFIX} stop:getLastCompletedClips`, {
          count: newClips.length,
          clips: newClips,
        });
        const completedAudioClips = newClips.filter((clipInfo) => {
          const track = tracksByIdAtStop.get(clipInfo.trackId);
          if (clipInfo.duration <= 0 || !track || track.type !== "audio") {
            console.warn("[useDAWStore] Ignoring completed audio recording", {
              trackId: clipInfo.trackId,
              duration: clipInfo.duration,
              trackExists: Boolean(track),
              trackType: track?.type,
            });
            return false;
          }

          if (!armedAudioTrackIds.has(clipInfo.trackId)) {
            console.warn("[useDAWStore] Accepting completed audio recording for a track outside the current armed audio set", {
              trackId: clipInfo.trackId,
              duration: clipInfo.duration,
            });
          }

          return true;
        });

        // Group clips by trackId for loop recording take handling
        const clipsByTrack = new Map<string, typeof newClips>();
        for (const clipInfo of completedAudioClips) {
          const existing = clipsByTrack.get(clipInfo.trackId) || [];
          existing.push(clipInfo);
          clipsByTrack.set(clipInfo.trackId, existing);
        }

        for (const [trackId, trackClips] of clipsByTrack) {
          const track = currentTracks.find((t) => t.id === trackId);
          const clipColor = track?.color || "#4361ee";

          // Create AudioClip objects for each recorded clip
          const recordedClips: AudioClip[] = trackClips.map((clipInfo, idx) => ({
            id: crypto.randomUUID(),
            name: trackClips.length > 1 ? `Take ${idx + 1}` : "Recording",
            filePath: clipInfo.filePath,
            startTime: clipInfo.startTime,
            duration: clipInfo.duration,
            offset: clipInfo.sourceOffset ?? 0,
            color: clipColor,
            volumeDB: 0,
            fadeIn: 0,
            fadeOut: 0,
            sampleRate: get().audioDeviceSetup?.sampleRate || 44100,
          }));

          const activeClip = recordedClips[recordedClips.length - 1];
          if (currentRecordMode === "replace" && activeClip && track) {
            const replacement = trimForReplaceRecording(before, track, activeClip);
            protectedOverlap ||= replacement.protectedOverlap;
            if (replacement.changed) {
              set(s => ({ tracks: s.tracks.map(t => t.id === trackId ? { ...t, clips: replacement.clips } : t) }));
            }
          }

          if (recordedClips.length > 1) {
            // The visible item and the backend must both use the last pass.
            // Other passes remain immutable alternate sources for comping.
            const mainClip = recordedClips[recordedClips.length - 1];
            // A rolling punch-in can start part-way through the first cycle.
            // Store that delay on the take so moving the stack preserves it.
            mainClip.takes = recordedClips.slice(0, -1).map(take =>
              take.filePath === mainClip.filePath
                ? { ...take, takeStartOffset: take.startTime - mainClip.startTime }
                : take);
            addClip(trackId, mainClip);
            recordedClipIds.push(mainClip.id);
          } else if (recordedClips.length === 1) {
            addClip(trackId, recordedClips[0]);
            recordedClipIds.push(recordedClips[0].id);
          }

          // Register clips with backend
          for (const newClip of recordedClips) {
            console.log("[useDAWStore] Recording clip:", trackId,
              "startTime:", newClip.startTime.toFixed(3),
              "duration:", newClip.duration.toFixed(3),
              "file:", newClip.filePath);
          }

          // Register the active clip with the playback backend
          if (activeClip) {
            recordedPlaybackClips.push({ trackId, clip: activeClip });
            if (currentRecordMode !== "replace") nativeBridge.addPlaybackClip(
              trackId,
              activeClip.filePath,
              activeClip.startTime,
              activeClip.duration,
              activeClip.offset,
              activeClip.volumeDB || 0,
              activeClip.fadeIn || 0,
              activeClip.fadeOut || 0,
              activeClip.id,
              activeClip.pitchCorrectionSourceFilePath,
              activeClip.pitchCorrectionSourceOffset,
            ).catch((e) => console.warn("[useDAWStore] addPlaybackClip after record failed:", e));
            nativeBridge.refreshWaveformPeaks(activeClip.filePath).catch(logBridgeError("sync"));
          }
        }

        if (protectedOverlap) {
          get().showToast("Replace kept protected material intact. Check the overlapping take before playback.", "info");
        }
        console.log("[useDAWStore] Received MIDI clips:", newMIDIClips.length, newMIDIClips.map((clipInfo) => ({
          trackId: clipInfo?.trackId,
          eventCount: asArray(clipInfo?.events).length,
          armedMIDITrack: armedMIDITrackIds.has(clipInfo?.trackId),
          trackExists: tracksByIdAtStop.has(clipInfo?.trackId),
        })));
        const completedMIDIClips = newMIDIClips.filter((midiClipInfo) => {
          const events = asArray(midiClipInfo?.events);
          const track = tracksByIdAtStop.get(midiClipInfo?.trackId);

          if (events.length === 0 || !track) {
            console.warn("[useDAWStore] Ignoring completed MIDI recording", {
              trackId: midiClipInfo?.trackId,
              eventCount: events.length,
              trackExists: Boolean(track),
            });
            return false;
          }

          if (!armedMIDITrackIds.has(midiClipInfo.trackId)) {
            console.warn("[useDAWStore] Accepting completed MIDI recording for a track outside the armed MIDI snapshot", {
              trackId: midiClipInfo.trackId,
              trackType: track.type,
              eventCount: events.length,
            });
          }

          return true;
        });

        // Native omits empty takes entirely. Account for each original target,
        // including valid controller-only clips, even when audio was captured.
        const capturedMIDI = new Set(completedMIDIClips.map(clip => clip.trackId));
        const missingMIDI = currentTracks
          .filter(track => armedMIDITrackIds.has(track.id) && !capturedMIDI.has(track.id)
            && (!activeRecordSession || recordSessionTrackIds.has(track.id)))
          .map(track => track.midiInputDevice ? `${track.name} (${track.midiInputDevice})` : track.name);
        const capturedAudio = new Set(completedAudioClips.map(clip => clip.trackId));
        const missingAudio = currentTracks.filter(track => armedAudioTrackIds.has(track.id)
          && (!activeRecordSession || recordSessionTrackIds.has(track.id)) && !capturedAudio.has(track.id));
        const partialTake = audioResult.status === "rejected" || midiResult.status === "rejected"
          || missingMIDI.length > 0 || missingAudio.length > 0
          || (activeRecordSession?.trackIds.some(id => !tracksByIdAtStop.has(id)) ?? false);
        if (activeRecordSession || transport.isRecording) {
          if (audioResult.status === "rejected" || midiResult.status === "rejected") {
            const failed = [
              audioResult.status === "rejected" && "audio",
              midiResult.status === "rejected" && "MIDI",
            ].filter(Boolean).join(" and ");
            get().showToast(`Could not read completed ${failed} takes. Check your recording folder.`, "error");
          } else if (missingMIDI.length) {
            get().showToast(`No MIDI events recorded on ${missingMIDI.join(", ")}. Check the input and MIDI channel.`, "info");
          } else if (missingAudio.length && (capturedAudio.size || capturedMIDI.size)) {
            get().showToast(`No audio recorded on ${missingAudio.map(track => track.name).join(", ")}. Check the recording folder.`, "error");
          } else if (!attachedDialogueTake && completedAudioClips.length === 0 && completedMIDIClips.length === 0) {
            get().showToast("Recording stopped, but no completed clip was returned", "error");
          }
        }

        const recordedMIDITrackIdsToSync = new Set<string>();
        for (const midiClipInfo of completedMIDIClips) {
          const track = get().tracks.find((t) => t.id === midiClipInfo.trackId);
          const clipColor = track?.color || "#4361ee";
          const inputQuantizeEnabled = Boolean(get().midiInputQuantizeEnabled);
          const inputQuantizeGridBeats = Math.max(0.03125, get().midiInputQuantizeGridBeats || 0.25);
          const inputQuantizeStrength = Math.max(0, Math.min(1, get().midiInputQuantizeStrength ?? 1));
          const inputQuantizeGridSeconds = inputQuantizeGridBeats / Math.max(0.001, get().transport.tempo / 60);

          // Convert backend events to frontend MIDIEvent format
          const recordedEvents: MIDIEvent[] = asArray(midiClipInfo.events).map((e) => ({
            timestamp: e.timestamp,
            type: e.type as MIDIEvent["type"],
            note: e.note,
            velocity: e.velocity,
            ...(e.releaseVelocity !== undefined ? { releaseVelocity: e.releaseVelocity } : {}),
            controller: e.controller,
            value: e.value,
            channel: e.channel,
          }));
          const events = inputQuantizeEnabled
            ? quantizeRecordedMIDIEvents(recordedEvents, inputQuantizeGridSeconds, inputQuantizeStrength)
            : recordedEvents;
          const recordedContentEnd = events.reduce((max, event) => Math.max(max, event.timestamp || 0), 0);
          // Point events at the right edge would be excluded by the playback
          // window. Leave one sample for a final pressure release or controller.
          const lastPoint = events.reduce((end, event) => event.type === "noteOff"
            ? end : Math.max(end, event.timestamp), -Infinity);
          const midiClipDuration = Math.max(midiClipInfo.duration, recordedContentEnd,
            lastPoint + 1 / (get().audioDeviceSetup?.sampleRate || 44100));

          const newMIDIClip: MIDIClip = {
            id: crypto.randomUUID(),
            name: "MIDI Recording",
            startTime: midiClipInfo.startTime,
            duration: midiClipDuration,
            offset: 0,
            sourceStart: 0,
            sourceLength: midiClipDuration,
            loopEnabled: true,
            loopOffset: 0,
            loopLength: midiClipDuration,
            events,
            ccEvents: [],
            color: clipColor,
          };
          recordedClipIds.push(newMIDIClip.id);

          set((s) => ({
            tracks: s.tracks.map((t) =>
              t.id === midiClipInfo.trackId
                ? { ...t, midiClips: [...t.midiClips, newMIDIClip] }
                : t,
            ),
            isModified: true,
          }));

          console.log("[useDAWStore] Added MIDI clip to track", midiClipInfo.trackId,
            "with", events.length, "events, duration:", midiClipDuration.toFixed(3),
            "inputQuantize:", inputQuantizeEnabled ? `${inputQuantizeGridBeats} beats @ ${inputQuantizeStrength}` : "off");

          recordedMIDITrackIdsToSync.add(midiClipInfo.trackId);
        }

        if (recordedClipIds.length > 0) {
          // Razor ranges take precedence over item selection for Delete.
          // Keep the loop/time selection, but target only this take's items.
          const selectionAfterRecordInsert = recordingStop?.selectionChanged ? selectionBeforeRecordInsert : {
            selectedClipIds: recordedClipIds,
            selectedClipId: recordedClipIds[recordedClipIds.length - 1],
            selectedTrackId: null,
            selectedTrackIds: [],
            lastSelectedTrackId: null,
            razorEdits: [],
          };
          recordingStop?.publish(() => set({ ...selectionAfterRecordInsert, isModified: true }),
            partialTake, Boolean(before.timeSelection));
          const tracksAfterRecordInsert = get().tracks;
          // Replace can retire a playback voice and create two independent
          // tails. Publish that complete edit through the normal clip queue.
          const syncReplace = currentRecordMode === "replace" && recordedPlaybackClips.length > 0;
          const publishReplace = () => get().syncClipsWithBackend().catch(error => {
            logBridgeError("replace recording")(error);
            get().showToast("Playback could not be updated after Replace. Save the project and retry playback.", "error");
          });
          const midiTrackIdsToSync = [...recordedMIDITrackIdsToSync];

          commandManager.push({
            type: "RECORD_TAKE",
            description: "Record take",
            timestamp: Date.now(),
            execute: () => {
              set({
                tracks: tracksAfterRecordInsert,
                ...selectionAfterRecordInsert,
                isModified: true,
              });
              if (syncReplace) void publishReplace();
              else for (const { trackId, clip } of recordedPlaybackClips) {
                void nativeBridge.addPlaybackClip(
                  trackId,
                  clip.filePath,
                  clip.startTime,
                  clip.duration,
                  clip.offset || 0,
                  clip.volumeDB || 0,
                  clip.fadeIn || 0,
                  clip.fadeOut || 0,
                  clip.id,
                  clip.pitchCorrectionSourceFilePath,
                  clip.pitchCorrectionSourceOffset,
                ).catch(logBridgeError("sync"));
                void nativeBridge.refreshWaveformPeaks(clip.filePath).catch(logBridgeError("sync"));
              }
              for (const trackId of midiTrackIdsToSync) {
                void get().syncMIDITrackToBackend?.(trackId, { debounce: false });
              }
            },
            undo: () => {
              set({
                tracks: tracksBeforeRecordInsert,
                ...selectionBeforeRecordInsert,
                isModified: true,
              });
              if (syncReplace) void publishReplace();
              else for (const { trackId, clip } of recordedPlaybackClips) {
                void nativeBridge.removePlaybackClipById(trackId, clip.id).catch(logBridgeError("sync"));
              }
              for (const trackId of midiTrackIdsToSync) {
                void get().syncMIDITrackToBackend?.(trackId, { debounce: false });
              }
            },
          });
          set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
          if (recordingStop && currentRecordingStop() === recordingStop) {
            if (!recordingStop.selectionChanged) focusRecordedSelection();
            // Delete only these items. Never replay a generic Delete against
            // whatever else may have become selected while the host drained.
            const state = get();
            if (recordingStop.deleteRequested && !partialTake && !recordingStop.selectionChanged
              && !activeRecordSession?.dialoguePunch && (activeRecordSession || transport.isRecording)
              && state.selectedClipIds === recordedClipIds && !state.projectTabBusy && !state.isProjectLoading
              && !recordedPlaybackClips.some(({ trackId }) => tracksByIdAtStop.get(trackId)?.frozen)
              && !midiTrackIdsToSync.some(trackId => tracksByIdAtStop.get(trackId)?.frozen)
              && !isTimelineClipGestureLocked(state, recordedClipIds)) {
              state.deleteSelectedClips();
            }
          }
          if (syncReplace) await publishReplace();
          // Commit history before any async sync. A fast Delete must be a
          // later edit, and changing selection during sync must stay effective.
          for (const trackId of midiTrackIdsToSync) {
            if (stopActivation !== getProjectActivation()) return;
            await get().syncMIDITrackToBackend?.(trackId, { debounce: false }).catch(logBridgeError("midi sync"));
          }
        }
      }

      // Reset backend position to match frontend stop position
      if (stopActivation !== getProjectActivation() || stopRequestToken !== playRequestToken) return;
      const finalStopTime = intendedStopTime;
      set((state) => ({
        transport: {
          ...state.transport,
          isPlaying: false,
          isPaused: false,
          isRecording: false,
          currentTime: finalStopTime,
        },
        scrollX: Math.max(0, finalStopTime * state.pixelsPerSecond - 100),
      }));
      const positionResult = await nativeBridge.setTransportPosition(finalStopTime);
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} stop:setTransportPosition`, { finalStopTime, positionResult });
      } finally {
        recordingStop?.finish();
        if (activeRecordSession?.dialoguePunch) {
          const { releaseUnfinalizedDialogueRecording } = await import("../../services/dialogueRecording");
          await releaseUnfinalizedDialogueRecording(activeRecordSession.dialoguePunch);
        }
      }
    },

    togglePlayPause: async () => {
      const { transport } = get();
      // Recording cannot be paused like ordinary playback: stopping is what
      // asks the backend for completed audio/MIDI takes and clears the active
      // record session. This also keeps custom bindings and Command Palette
      // execution safe, not only the factory Space binding.
      if (transport.isRecording || get().recordSession || get().isPreparingToRecord
        || (recordStartInFlight && recordStartProjectEpoch === getProjectEpoch())) {
        await get().stop();
        return;
      }
      if (transport.isPlaying) {
        get().pause();
      } else {
        await get().play();
      }
    },

    setCurrentTime: (time) => {
      set((state) => ({
        transport: { ...state.transport, currentTime: time },
      }));
    },

    goToStart: async () => {
      // Absolute project start is independent of the time selection and loop.
      // Use the same native seek path for the transport button and shortcuts.
      set({ scrollX: 0 });
      await get().seekTo(0);
    },

    seekTo: async (time) => {
      if (get().recordSession?.dialoguePunch || get().recordSession?.nativeAudioCycle) return;
      const { transport } = get();
      const wasPlaying = transport.isPlaying && !transport.isPaused;
      const wasRecording = transport.isRecording;
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:start`, {
        time,
        transportBefore: transport,
        wasPlaying,
        wasRecording,
      });

      // If playing, pause first
      if (wasPlaying) {
        const pauseResult = await nativeBridge.setTransportPlaying(false);
        get().endAutomationWriteSession?.();
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:pauseForSeek`, { pauseResult });
        if (wasRecording) {
          const recordingPauseResult = await nativeBridge.setTransportRecording(false);
          console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:pauseRecordingForSeek`, { recordingPauseResult });
        }
      }

      // Update position in store
      set((state) => ({
        transport: { ...state.transport, currentTime: time },
      }));

      // Sync position with backend
      const positionResult = await nativeBridge.setTransportPosition(time);
      console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:setTransportPosition`, { time, positionResult });

      // If was playing, resume playback from new position
      if (wasPlaying) {
        const resumeResult = await nativeBridge.setTransportPlaying(true);
        console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:resumePlayback`, { resumeResult });
        if (wasRecording) {
          const resumeRecordingResult = await nativeBridge.setTransportRecording(true);
          console.log(`${AUDIO_TRANSPORT_LOG_PREFIX} seek:resumeRecording`, { resumeRecordingResult });
        }
      }
    },

    setTempo: async (tempo, intent = "manual") => {
      if (!Number.isFinite(tempo) || tempo < 20 || tempo > 400 || get().globalLocked) return;
      const oldTempo = get().transport.tempo;
      const oldIntent = get().transport.tempoIntent;
      if (oldTempo === tempo && oldIntent === intent) return;

      const command: Command = {
        type: "SET_TEMPO",
        description: `Set tempo to ${tempo} BPM`,
        timestamp: Date.now(),
        execute: async () => {
          set((s) => ({ transport: { ...s.transport, tempo, tempoIntent:intent, importBatch:undefined }, isModified: true }));
          if (oldTempo === tempo) return;
          await nativeBridge.setTempo(tempo);
          if(get().masterFinish) await nativeBridge.setStudioFinish(finishParameters(get().masterFinish,tempo));
          if (get().metronomeTrackId) await get().generateMetronomeTrack();
        },
        undo: async () => {
          set((s) => ({ transport: { ...s.transport, tempo: oldTempo, tempoIntent:oldIntent, importBatch:undefined }, isModified: true }));
          if (oldTempo === tempo) return;
          await nativeBridge.setTempo(oldTempo);
          if(get().masterFinish) await nativeBridge.setStudioFinish(finishParameters(get().masterFinish,oldTempo));
          if (get().metronomeTrackId) await get().generateMetronomeTrack();
        },
      };

      await commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    toggleLoop: () => {
      if (get().recordSession?.dialoguePunch || get().recordSession?.nativeAudioCycle) return;
      const { projectRange, transport } = get();
      const enabling = !transport.loopEnabled;
      set((state) => ({
        transport: {
          ...state.transport,
          loopEnabled: enabling,
          // When enabling loop, sync to the project range
          ...(enabling && projectRange.end > projectRange.start
            ? { loopStart: projectRange.start, loopEnd: projectRange.end }
            : {}),
        },
      }));
    },

    setLoopRegion: (start, end) => {
      if (get().recordSession?.nativeAudioCycle) return;
      set((state) => ({
        transport: { ...state.transport, loopStart: start, loopEnd: end },
      }));
    },

    togglePunch: () => {
      if (get().recordSession?.dialoguePunch || get().recordSession?.nativeAudioCycle) return;
      const { transport, timeSelection } = get();
      const enabling = !transport.punchEnabled;
      set((state) => ({
        transport: {
          ...state.transport,
          punchEnabled: enabling,
          // When enabling punch, sync to time selection if it exists
          ...(enabling && timeSelection
            ? { punchStart: timeSelection.start, punchEnd: timeSelection.end }
            : {}),
        },
      }));
      // Sync with backend
      const t = get().transport;
      nativeBridge.setPunchRange(t.punchStart, t.punchEnd, t.punchEnabled).catch(logBridgeError("sync"));
    },

    setPunchRange: (start, end) => {
      if (get().recordSession?.dialoguePunch || get().recordSession?.nativeAudioCycle) return;
      set((state) => ({
        transport: { ...state.transport, punchStart: start, punchEnd: end },
      }));
      const t = get().transport;
      nativeBridge.setPunchRange(start, end, t.punchEnabled).catch(logBridgeError("sync"));
    },

    setTrackRecordSafe: (trackId, safe) => {
      const track = get().tracks.find(t => t.id === trackId);
      if (!track || track.recordSafe === safe || (!safe && track.linkedVideoOwner)) return;
      const before = { recordSafe: track.recordSafe, armed: track.armed, monitorAutoOff: !!track.monitorAutoOff };
      const after = { recordSafe: safe, armed: safe ? false : track.armed, monitorAutoOff: !safe && before.monitorAutoOff };
      const epoch = getProjectEpoch();
      const apply = async (next: typeof before) => {
        const owner = getProjectActivation();
        const current = () => epoch === getProjectEpoch() && owner === getProjectActivation()
          && get().tracks.some(t => t.id === trackId);
        if (!current() || !await nativeBridge.setTrackRecordSafe(trackId, next.recordSafe) || !current()) return false;
        if (next.armed) {
          const ready = !next.monitorAutoOff || await nativeBridge.setTrackInputMonitoring(trackId, false, true).catch(() => false);
          if (!current()) return false;
          if (!ready || !await nativeBridge.setTrackRecordArm(trackId, true).catch(() => false)) {
            if (current()) await nativeBridge.setTrackRecordSafe(trackId, true);
            return false;
          }
        }
        if (!current()) return false;
        set(state => ({ tracks: state.tracks.map(t => t.id === trackId ? { ...t, ...next } : t), isModified: true }));
        return true;
      };
      return commandManager.execute({
        type: "SET_TRACK_RECORD_SAFE", description: "Change record protection", timestamp: Date.now(),
        execute: () => apply(after), undo: () => apply(before),
      });
    },

    setTimeSelection: (start, end) => {
      const state = get();
      if (state.globalLocked || state.lockSettings?.timeSelection) return;
      if (!Number.isFinite(start) || !Number.isFinite(end)) return;
      set({ timeSelection: { start, end } });
    },

    clearTimeSelection: () => {
      const state = get();
      if (state.globalLocked || state.lockSettings?.timeSelection) return;
      set({ timeSelection: null });
    },

    setLoopToSelection: () => {
      if (get().recordSession?.nativeAudioCycle) return;
      const { timeSelection } = get();
      if (timeSelection) {
        set((state) => ({
          transport: {
            ...state.transport,
            loopEnabled: true,
            loopStart: timeSelection.start,
            loopEnd: timeSelection.end,
          },
        }));
      }
    },

    setMetronomeVolume: async (volume) => {
      set({ metronomeVolume: volume });
      await nativeBridge.setMetronomeVolume(volume);
    },

    setMetronomeAccentBeats: async (accentBeats) => {
      set({ metronomeAccentBeats: accentBeats });
      await nativeBridge.setMetronomeAccentBeats(accentBeats);
      // Regenerate metronome track if it exists
      if (get().metronomeTrackId) {
        await get().generateMetronomeTrack();
      }
    },

    setTimeSignature: async (numerator, denominator) => {
      const oldTimeSig = { ...get().timeSignature };
      const oldAccents = [...get().metronomeAccentBeats];

      // Compute new accents
      const newAccents = Array(numerator).fill(false);
      newAccents[0] = true;
      for (let i = 1; i < Math.min(oldAccents.length, numerator); i++) {
        newAccents[i] = oldAccents[i];
      }

      const command: Command = {
        type: "SET_TIME_SIGNATURE",
        description: `Set time signature to ${numerator}/${denominator}`,
        timestamp: Date.now(),
        execute: async () => {
          set({ timeSignature: { numerator, denominator }, metronomeAccentBeats: newAccents });
          await nativeBridge.setTimeSignature(numerator, denominator);
          await nativeBridge.setMetronomeAccentBeats(newAccents);
          if (get().metronomeTrackId) await get().generateMetronomeTrack();
        },
        undo: async () => {
          set({ timeSignature: oldTimeSig, metronomeAccentBeats: oldAccents });
          await nativeBridge.setTimeSignature(oldTimeSig.numerator, oldTimeSig.denominator);
          await nativeBridge.setMetronomeAccentBeats(oldAccents);
          if (get().metronomeTrackId) await get().generateMetronomeTrack();
        },
      };

      commandManager.execute(command);
      set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
    },

    generateMetronomeTrack: async () => {
      const state = get();

      // Remove existing metronome track if any
      if (state.metronomeTrackId) {
        await get().removeMetronomeTrack();
      }

      const { projectRange } = get();

      // Call backend to render metronome to WAV file
      const filePath = await nativeBridge.renderMetronomeToFile(
        projectRange.start,
        projectRange.end,
      );

      if (!filePath) {
        console.error("[DAW] Failed to render metronome to file");
        return;
      }
      const mediaInfo = await nativeBridge.importMediaFile(filePath).catch(() => null);

      // Create a new track for the metronome
      const trackId = await nativeBridge.addTrack();
      if (!trackId) {
        console.error("[DAW] Failed to create metronome track");
        return;
      }

      // Add track to frontend state
      get().addTrack({
        id: trackId,
        name: "Metronome",
        color: "#f59e0b",
      });

      // Create the clip
      const duration = projectRange.end - projectRange.start;
      const clipId = crypto.randomUUID();
      const clip: AudioClip = {
        id: clipId,
        filePath: filePath,
        name: "Metronome",
        startTime: projectRange.start,
        duration: duration,
        offset: 0,
        color: "#f59e0b",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
        sampleRate: mediaInfo?.sampleRate,
        sourceLength: mediaInfo?.duration || duration,
      };

      get().addClip(trackId, clip);

      // Register clip with backend for playback
      await nativeBridge.addPlaybackClip(
        trackId,
        filePath,
        projectRange.start,
        duration,
        0, 0, 0, 0,
        clip.id,
        clip.pitchCorrectionSourceFilePath,
        clip.pitchCorrectionSourceOffset,
      );
      await nativeBridge.refreshWaveformPeaks(filePath).catch(logBridgeError("sync"));

      set({ metronomeTrackId: trackId, isModified: true });
    },

    removeMetronomeTrack: async () => {
      const { metronomeTrackId } = get();
      if (!metronomeTrackId) return;

      await get().removeTrack(metronomeTrackId);
      set({ metronomeTrackId: null });
    },

    setProjectRange: (start, end) => {
      const newStart = Math.max(0, start);
      const newEnd = Math.max(start, end);
      set({
        projectRange: { start: newStart, end: newEnd },
        isModified: true,
      });
      // Sync loop region when loop is active and range is valid
      if (get().transport.loopEnabled && newEnd > newStart) {
        set((state) => ({
          transport: {
            ...state.transport,
            loopStart: newStart,
            loopEnd: newEnd,
          },
        }));
      }
      // Regenerate metronome track if it exists
      if (get().metronomeTrackId) {
        get().generateMetronomeTrack();
      }
    },

    tapTempo: () => {
      const now = performance.now();
      const { tapTimestamps } = get();

      // Add new timestamp
      const newTimestamps = [...tapTimestamps, now];

      // Keep only last 8 taps
      const MAX_TAPS = 8;
      if (newTimestamps.length > MAX_TAPS) {
        newTimestamps.shift();
      }

      // Calculate BPM if we have at least 2 taps
      if (newTimestamps.length >= 2) {
        // Calculate intervals between taps
        const intervals: number[] = [];
        for (let i = 1; i < newTimestamps.length; i++) {
          intervals.push(newTimestamps[i] - newTimestamps[i - 1]);
        }

        // Calculate average interval in milliseconds
        const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;

        // Convert to BPM (60000 ms per minute)
        const bpm = Math.round(60000 / avgInterval);

        // Clamp BPM to reasonable range (40-240)
        const clampedBpm = Math.max(40, Math.min(240, bpm));

        // Update tempo
        set({ tapTimestamps: newTimestamps });
        get().setTempo(clampedBpm);
      } else {
        // Just store the timestamp
        set({ tapTimestamps: newTimestamps });
      }

      // Reset tap timestamps after 2 seconds of inactivity
      setTimeout(() => {
        const { tapTimestamps: currentTaps } = get();
        if (currentTaps.length > 0 && performance.now() - currentTaps[currentTaps.length - 1] > 2000) {
          set({ tapTimestamps: [] });
        }
      }, 2000);
    },


} satisfies Partial<DAWActions>);

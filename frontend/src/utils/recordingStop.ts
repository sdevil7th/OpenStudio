import { getProjectActivation } from "./projectLifetime";
import { isClipEditLocked } from "./clipEditLock";
import type { StoreApi } from "zustand";
import type { DAWState, DAWActions } from "../store/useDAWStore";

type State = DAWState & DAWActions;
export type SubscribeToRecordingStore = StoreApi<State>["subscribe"];

// Stop clears transport synchronously, then drains the native take. Only this
// activation owns the gap. Never retain tracks, a selection or a store here.
interface RecordingStop {
  activation: number;
  published: boolean;
  selectionChanged: boolean;
  deleteRequested: boolean;
  publish: (select: () => void, protectSelection: boolean, preserveRange: boolean) => void;
  done: Promise<void>;
  finish: () => void;
}

let pending: RecordingStop | undefined;
let protectedActivation: number | undefined;
let unsubscribe: (() => void) | undefined;

export function recordingInProgress(state: Pick<DAWState, "transport" | "isPreparingToRecord" | "recordSession">) {
  return Boolean(state.transport.isRecording || state.isPreparingToRecord || state.recordSession || currentRecordingStop());
}

function stopWatching() {
  unsubscribe?.();
  unsubscribe = undefined;
  protectedActivation = undefined;
}

function selectionChanged(state: State, previous: State) {
  // Even re-clicking the same item publishes a fresh immutable selection.
  return state.selectedClipIds !== previous.selectedClipIds || state.selectedClipId !== previous.selectedClipId
    || state.selectedTrackIds !== previous.selectedTrackIds || state.selectedTrackId !== previous.selectedTrackId
    || state.razorEdits !== previous.razorEdits || state.timeSelection !== previous.timeSelection;
}

export function currentRecordingStop() {
  return pending?.activation === getProjectActivation() ? pending : undefined;
}

export function beginRecordingStop(subscribe: SubscribeToRecordingStore) {
  stopWatching();
  let selectingTake = false;
  let resolve!: () => void;
  const done = new Promise<void>(complete => { resolve = complete; });
  const stop: RecordingStop = {
    activation: getProjectActivation(), published: false, selectionChanged: false, deleteRequested: false, done,
    publish(select, protectSelection, preserveRange) {
      if (currentRecordingStop() !== stop) return;
      selectingTake = true;
      try { select(); }
      finally { selectingTake = false; }
      stop.published = true;
      if (stop.selectionChanged || (!protectSelection && !preserveRange)) stopWatching();
      else if (protectSelection) protectedActivation = stop.activation;
    },
    finish() {
      if (pending === stop) {
        if (stop.activation !== getProjectActivation()) stopWatching();
        else if (!stop.published && !stop.selectionChanged) protectedActivation = stop.activation;
        pending = undefined;
      }
      resolve();
    },
  };
  pending = stop;
  unsubscribe = subscribe((state, previous) => {
    if (getProjectActivation() !== stop.activation || state.transport.isRecording) {
      stopWatching();
      return;
    }
    if (selectingTake || !selectionChanged(state, previous)) return;
    if (!stop.published && pending === stop) {
      stop.selectionChanged = true;
      stop.deleteRequested = false;
    } else if (stop.published && protectedActivation === undefined && previous.selectedClipIds.length
      && !state.selectedClipIds.length && !state.selectedTrackIds.length && state.tracks !== previous.tracks
      && state.timeSelection && state.timeSelection === previous.timeSelection && !state.razorEdits.length) {
      // Deleting the take leaves the loop in place. A second Delete must not
      // ripple unrelated material inside that old range.
      protectedActivation = stop.activation;
      return;
    }
    stopWatching();
  });
  return stop;
}

export function awaitingRecordedSelection() {
  const stop = currentRecordingStop();
  return Boolean(stop && !stop.published) || protectedActivation === getProjectActivation();
}

/** Consume the shortcut even when locked. It must never fall through to an
 * older selection, a razor range, or the previously selected track. */
export function queueRecordedDelete(state: State) {
  if (protectedActivation === getProjectActivation()) {
    state.showToast("Select the items or range again before deleting.", "info");
    return true;
  }
  const stop = currentRecordingStop();
  if (!stop || stop.published) return false;
  if (stop.selectionChanged) state.showToast("Finishing recording. Delete again when the take is ready.", "info");
  else if (!isClipEditLocked(state)) stop.deleteRequested = true;
  return true;
}

import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { useDAWStore, type Track } from "../store/useDAWStore";
import { getProjectActivation } from "./projectLifetime";

// An input port is shared by all tracks, even when a track is set to All Inputs.
const reconnecting = new Set<string>();

// Native code retains named requests across disconnects. All Inputs can also
// acquire a new device that had never been present when the track was armed.
export async function refreshAllMIDIInputs(inputs: string[]) {
  const activation = getProjectActivation();
  const needed = () => {
    const state = useDAWStore.getState();
    return activation === getProjectActivation() && !state.isProjectLoading && !state.projectTabBusy
      && state.tracks.some(t => (t.armed || t.monitorEnabled) && !t.midiInputDevice
        && (t.type === "midi" || t.type === "instrument"));
  };
  if (!inputs.length || !needed()) return;
  const open = new Set(await nativeBridge.getOpenMIDIDevices());
  for (const name of new Set(inputs)) {
    if (!needed()) return;
    if (name && !open.has(name) && !reconnecting.has(name)) await nativeBridge.openMIDIDevice(name);
  }
}

function canReconnect() {
  const { transport, recordSession, isPreparingToRecord, isProjectLoading, projectTabBusy } = useDAWStore.getState();
  return !transport.isPlaying && !transport.isRecording && !recordSession && !isPreparingToRecord
    && !isProjectLoading && !projectTabBusy;
}

/** Reacquire one existing port without writing any track or project settings. */
export async function reconnectMIDIInput(device: string) {
  if (!device || reconnecting.has(device)) return;
  const activation = getProjectActivation();
  const show = (message: string, type: "success" | "error" | "info") => {
    if (activation === getProjectActivation()) useDAWStore.getState().showToast(message, type);
  };
  const stopped = () => {
    if (activation !== getProjectActivation()) return false;
    if (canReconnect()) return true;
    show("Stop playback and recording before reconnecting a MIDI input.", "info");
    return false;
  };
  if (!stopped()) return;
  reconnecting.add(device);
  try {
    const available = await nativeBridge.getMIDIInputDevices();
    if (!stopped()) return;
    if (!available.includes(device)) {
      show(`${device} is unavailable. Connect the device and retry.`, "error");
      return;
    }
    // Once closed, always attempt to reopen even if transport or project
    // changes in between. Other tracks may be using this port.
    if (!await nativeBridge.closeMIDIDevice(device) || !await nativeBridge.openMIDIDevice(device)) {
      throw new Error("MIDI input could not be reopened");
    }
    show(`${device} reopened. Play a note to check the input meter.`, "success");
  } catch (error) {
    console.error("MIDI input reconnect failed", error);
    show(`Could not reopen ${device}. Check the connection and retry.`, "error");
  } finally {
    reconnecting.delete(device);
  }
}

type Input = Pick<Track, "midiInputDevice" | "midiChannel">;

async function applyInput(trackId: string, input: Input) {
  const activation = getProjectActivation();
  const current = () => activation === getProjectActivation()
    ? useDAWStore.getState().tracks.find(
      track => track.id === trackId && (track.type === "midi" || track.type === "instrument"),
    )
    : undefined;
  const target = current();
  if (!target || (target.type !== "midi" && target.type !== "instrument")) return false;
  const device = input.midiInputDevice ?? "";
  // Always revalidate the endpoint in native code. A cached list of open
  // names cannot establish that a reconnected USB device still works.
  const inputs = device ? [device] : await nativeBridge.getMIDIInputDevices();
  const unavailable: string[] = [];
  for (const name of new Set(inputs)) {
    if (!current()) return false;
    if (!await nativeBridge.openMIDIDevice(name).catch(() => false)) unavailable.push(name);
  }
  if (!current()) return false;
  if (nativeBridge.hasNativeBackend()) {
    // Newly added tracks can reach the selector before their native setup.
    // The backend accepts an explicit existing ID without adding a duplicate.
    if (await nativeBridge.addTrack(trackId, target.type) !== trackId || !current()) return false;
    if (!await nativeBridge.setTrackType(trackId, target.type)) return false;
    const live = current();
    if (!live || !await nativeBridge.setTrackRecordArm(trackId, live.armed) || !current()) return false;
  }
  const accepted = await nativeBridge.setTrackMIDIInput(trackId, device, input.midiChannel ?? 0);
  if (!current() || (!accepted && nativeBridge.hasNativeBackend())) return false;
  useDAWStore.setState(state => ({
    tracks: state.tracks.map(track => track.id === trackId ? { ...track, ...input } : track),
    isModified: true,
  }));
  if (unavailable.length) {
    useDAWStore.getState().showToast(`MIDI input unavailable. Reconnect ${unavailable.join(", ")}.`, "error");
  }
  return true;
}

export async function changeMIDIInput(trackId: string, input: Input) {
  const state = useDAWStore.getState();
  const track = state.tracks.find(t => t.id === trackId);
  if (!track || state.globalLocked || state.isProjectLoading || state.projectTabBusy) return;
  const before = { midiInputDevice: track.midiInputDevice, midiChannel: track.midiChannel };
  const after = { ...before, ...input };
  if (after.midiInputDevice === before.midiInputDevice && after.midiChannel === before.midiChannel) return;
  const activation = getProjectActivation();
  const accepted = await commandManager.execute({
    type: "SET_TRACK_MIDI_INPUT",
    description: `Change MIDI input on ${track.name}`,
    timestamp: Date.now(),
    execute: () => applyInput(trackId, after),
    undo: () => applyInput(trackId, before),
  });
  if (activation !== getProjectActivation()) return;
  if (!accepted) state.showToast("Could not apply the MIDI input. Check the track and try again.", "error");
  useDAWStore.setState({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
}

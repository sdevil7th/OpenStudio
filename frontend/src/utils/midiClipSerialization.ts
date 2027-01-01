import { nativeBridge } from "../services/NativeBridge";
import type { MIDIClip, MIDITrackEffect } from "../store/useDAWStore";
import { serializeMIDIClipsForBackend } from "./midiClipProjection";

export * from "./midiClipProjection";

export async function syncTrackMIDIClipsToBackend(trackId: string, clips: MIDIClip[], midiEffects: MIDITrackEffect[] = []) {
  return nativeBridge.setTrackMIDIClips(trackId, serializeMIDIClipsForBackend(clips, midiEffects));
}

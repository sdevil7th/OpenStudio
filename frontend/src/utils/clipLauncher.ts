import { validateLauncherMIDI } from "./launcherMIDI";
import type { AudioClip, MIDIClip, MIDIEvent, Track } from "../store/useDAWStore";
import { getClipPlaybackGainEnvelope } from "./clipCrossfades";
import { createTakeComp, materializeTakeComp } from "./takeComp";

export const LAUNCH_QUANTIZE = ["none", "1/4", "1/2", "1bar", "2bar", "4bar"] as const;
export type LaunchQuantize = typeof LAUNCH_QUANTIZE[number];
// clip retains the legacy display/seconds descriptor; MIDI uses an empty filePath,
// a dedicated immutable midiSource and canonical beatEvents, never an audio reader.
export interface LauncherStretch { mode: "tempo"; beats: number; downbeatSeconds: number }
export interface LauncherSlot { stretch?: LauncherStretch; id: string; kind?: "audio" | "midi"; clip: AudioClip; midiSource?: MIDIClip; lengthBeats?: number; beatEvents?: MIDIEvent[]; mode: "oneShot" | "loop" | "toggle"; follow: "none" | "next" | "previous" | "random" | "stop"; followBeats: number }
export interface LauncherDocument { numTracks: number; numSlots: number; trackIds: Array<string | null>; slots: Array<Array<LauncherSlot | null>>; sceneNames: string[]; quantize: LaunchQuantize }
export interface LauncherSlotState { trackIndex: number; slotIndex: number; clipId: string; state: "playing" | "queued" | "stopped" | "error"; stopQueued?: boolean; preparing?: boolean; stretchLatencySamples?: number; stretchPayloadBytes?: number; position: number; error: string }
export interface LauncherNativeState { revision: string; slots: LauncherSlotState[]; capturing: boolean; captureReady: boolean; captureId: string; captureOverflow: boolean; captureRows: number; captureError?: string }
export interface LauncherRuntime extends LauncherNativeState { ready: boolean; loading: boolean; error: string; key: string; captureEpoch: number | null; retry: number; launchPending: boolean }
export interface LauncherCaptureRow { trackId: string; slotId: string; clip: AudioClip; start: number; duration: number; sourcePosition: number; audible: boolean; kind?: "audio" | "midi"; events?: MIDIEvent[] }
export interface LauncherCapture { id: string; ready: boolean; overflow: boolean; error?: string; rows: LauncherCaptureRow[] }
export const emptyLauncherRuntime = (): LauncherRuntime => ({ revision: "", slots: [], capturing: false, captureReady: false, captureId: "", captureOverflow: false, captureRows: 0, captureError: "", ready: false, loading: false, error: "", key: "", captureEpoch: null, retry: 0, launchPending: false });
export const createLauncherDocument = (): LauncherDocument => ({ numTracks: 0, numSlots: 8, trackIds: [], slots: [], sceneNames: Array.from({ length: 8 }, (_, i) => `Scene ${i + 1}`), quantize: "1bar" });
const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const integer = (v: unknown, lo: number, hi: number): v is number => finite(v, lo, hi) && Number.isInteger(v);
export function launcherAudioSnapshot(source: AudioClip): AudioClip {
  return { id: crypto.randomUUID(), name: source.name, filePath: source.filePath, startTime: 0, duration: source.duration, offset: source.offset ?? 0,
    ...(source.launcherStretch?{launcherStretch:structuredClone(source.launcherStretch)}:{}),...(source.speechSynthesis?{speechSynthesis:structuredClone(source.speechSynthesis)}:{}), sampleRate: source.sampleRate, color: source.color, volumeDB: source.volumeDB ?? 0, fadeIn: source.fadeIn ?? 0, fadeOut: source.fadeOut ?? 0,
    fadeInShape: source.fadeInShape ?? 0, fadeOutShape: source.fadeOutShape ?? 0, gainEnvelope: structuredClone(getClipPlaybackGainEnvelope(source)) };
}
export function parseLauncherDocument(value: unknown, tracks: Array<Pick<Track, "id">> = []): LauncherDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid clip launcher.");
  const d = value as Record<string, unknown>;
  // Some 1.1.0 files used an empty disabled placeholder instead of a grid.
  // Only migrate this exact empty shape. Never discard a saved scene or slot.
  if (d.enabled === false && Array.isArray(d.scenes) && d.scenes.length === 0
    && d.slots && typeof d.slots === "object" && !Array.isArray(d.slots)
    && Object.keys(d.slots).length === 0 && Object.keys(d).length === 3) return createLauncherDocument();
  if (!integer(d.numTracks, 0, 32) || !integer(d.numSlots, 1, 32) || !LAUNCH_QUANTIZE.includes(d.quantize as LaunchQuantize) || !Array.isArray(d.slots)) throw new Error("Launcher supports 0–32 lanes and 1–32 scenes.");
  if (d.slots.length > d.numTracks) throw new Error("Launcher rows exceed its lane count.");
  const trackIds = d.trackIds === undefined ? Array.from({ length: d.numTracks }, (_, i) => tracks[i]?.id ?? null) : d.trackIds;
  if (!Array.isArray(trackIds) || trackIds.length !== d.numTracks || trackIds.some(id => id !== null && (typeof id !== "string" || !id || id.length > 256))
    || new Set(trackIds.filter(Boolean)).size !== trackIds.filter(Boolean).length) throw new Error("Assign each destination to one launcher lane.");
  const sceneNames = d.sceneNames ?? Array.from({ length: d.numSlots }, (_, i) => `Scene ${i + 1}`);
  if (!Array.isArray(sceneNames) || sceneNames.length !== d.numSlots || sceneNames.some(name => typeof name !== "string" || !name.trim() || name.length > 80)) throw new Error("Invalid scene names.");
  const sourceRows = d.slots, laneCount = d.numTracks, sceneCount = d.numSlots;
  let populated = 0; const ids = new Set<string>();
  const slots = Array.from({ length: laneCount }, (_, l) => {
    const row = sourceRows[l] as unknown;
    if (row !== undefined && (!Array.isArray(row) || row.length > sceneCount)) throw new Error("Invalid launcher scene row.");
    return Array.from({ length: sceneCount }, (_, s): LauncherSlot | null => {
      const raw = (row as unknown[] | undefined)?.[s]; if (raw == null) return null;
      if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid launcher slot.");
      const item = raw as Record<string, unknown>; if (!item.clip && !item.filePath) return null; // Old empty/state-only slots.
      if (item.kind === "midi") {
        if(item.stretch!==undefined)throw new Error("MIDI slots cannot use audio stretching.");
        const slot = validateLauncherMIDI(item);
        if (ids.has(slot.id) || ++populated > 256) throw new Error("Duplicate or oversized launcher slot bank.");
        ids.add(slot.id); return slot;
      }
      if (item.kind !== undefined && item.kind !== "audio") throw new Error("Unsupported launcher slot kind.");
      const source = (item.clip ?? { id: crypto.randomUUID(), name: item.name || "Audio", filePath: item.filePath, duration: item.duration, offset: 0, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: "#3b82f6" }) as AudioClip;
      const id = item.id ?? crypto.randomUUID(), mode = item.mode ?? "oneShot", follow = item.follow ?? "none", followBeats = item.followBeats ?? 4;
      if (typeof id !== "string" || !id || id.length > 128 || ids.has(id) || !["oneShot", "loop", "toggle"].includes(String(mode)) || !["none", "next", "previous", "random", "stop"].includes(String(follow))
        || !finite(followBeats, .0625, 4096) || !source || typeof source !== "object" || typeof source.filePath !== "string" || !source.filePath || source.filePath.length > 32768
        || typeof source.name !== "string" || !source.name.trim() || source.name.length > 256 || !finite(source.duration, .01, 14400) || !finite(source.offset, 0, 1e9)
        || !finite(source.volumeDB, -60, 12) || !finite(source.fadeIn, 0, source.duration) || !finite(source.fadeOut, 0, source.duration)) throw new Error("Invalid launcher audio source or timing.");
      if (++populated > 256) throw new Error("A project launcher can contain up to 256 audio slots."); ids.add(id);
      let previous = -1; for (const point of source.gainEnvelope ?? []) { if (!finite(point.time, 0, source.duration) || point.time <= previous || !finite(point.gain, 0, 2)) throw new Error("Invalid launcher gain envelope."); previous = point.time; }
      if ((source.gainEnvelope?.length ?? 0) > 16384) throw new Error("Launcher gain envelope is oversized.");
      if (source.sampleRate !== undefined && !finite(source.sampleRate, 8000, 384000)) throw new Error("Invalid launcher sample rate.");
      if (source.fadeInShape !== undefined && !integer(source.fadeInShape, 0, 4) || source.fadeOutShape !== undefined && !integer(source.fadeOutShape, 0, 4)) throw new Error("Invalid launcher fade curve.");
      let stretch: LauncherStretch | undefined;
      if(item.stretch!==undefined){
        const raw=item.stretch as LauncherStretch;
        if(!raw||raw.mode!=="tempo"||!finite(raw.beats,1,64)||!finite(raw.downbeatSeconds,0,source.duration-.000001)||source.duration<.1||source.duration>8||source.launcherStretch!==undefined||mode!=="loop"||follow!=="none")
          throw new Error("Experimental stretch requires a 0.1–8 second loop, 1–64 beats, a valid downbeat and no follow action.");
        stretch={mode:"tempo",beats:raw.beats,downbeatSeconds:raw.downbeatSeconds};
      }
      const clip = launcherAudioSnapshot(source);
      return { id, clip: { ...clip, id: typeof source.id === "string" ? source.id : String(id), startTime: 0 }, ...(stretch?{stretch}:{}), mode: mode as LauncherSlot["mode"], follow: follow as LauncherSlot["follow"], followBeats };
    });
  });
  if(slots.some(row=>row.some(slot=>slot?.stretch))&&(populated!==1||laneCount!==1))throw new Error("The stretch prototype supports exactly one populated audio slot; clear other slots first.");
  let eventCount = 0;
  for (const row of slots) {
    const kinds = new Set(row.filter(Boolean).map(slot => slot!.kind === "midi" ? "midi" : "audio"));
    if (kinds.size > 1) throw new Error("A launcher lane cannot mix audio and MIDI slots.");
    for (const slot of row) eventCount += slot?.beatEvents?.length ?? 0;
  }
  if (eventCount > 65536) throw new Error("A launcher supports up to 65,536 MIDI source events.");
  return { numTracks: d.numTracks, numSlots: d.numSlots, trackIds: [...trackIds], slots, sceneNames: [...sceneNames], quantize: d.quantize as LaunchQuantize };
}
export function resizeLauncher(doc: LauncherDocument, lanes: number, scenes: number): LauncherDocument {
  return parseLauncherDocument({ ...doc, numTracks: lanes, numSlots: scenes, trackIds: Array.from({ length: lanes }, (_, l) => doc.trackIds[l] ?? null),
    slots: Array.from({ length: lanes }, (_, l) => Array.from({ length: scenes }, (_, s) => doc.slots[l]?.[s] ?? null)), sceneNames: Array.from({ length: scenes }, (_, s) => doc.sceneNames[s] ?? `Scene ${s + 1}`) });
}
export function launcherWireDocument(doc: LauncherDocument, tracks: Track[]) {
  return { ...doc, trackIds: doc.trackIds.map(id => tracks.some(track => track.id === id && (doc.slots[doc.trackIds.indexOf(id)]?.some(slot => slot?.kind === "midi") ? ["midi", "instrument"].includes(track.type) : track.type === "audio" && !track.midiClips.length) && !track.frozen) ? id : null) };
}
export const launcherKey = (doc: LauncherDocument, tracks: Track[]) => JSON.stringify({ ...launcherWireDocument(doc, tracks), quantize: undefined,
  fx: doc.trackIds.map(id => { const t = tracks.find(t => t.id === id); return [id, t?.inputFxCount, t?.trackFxCount, t?.instrumentPlugin]; }) });
export function launcherAudioSources(doc: LauncherDocument): AudioClip[] { return doc.slots.flatMap(row => row.flatMap(slot => slot && slot.kind !== "midi" ? [slot.clip] : [])); }
export function relinkLauncher(doc: LauncherDocument, oldPath: string, path: string): LauncherDocument { return { ...doc, slots: doc.slots.map(row => row.map(slot => slot?.kind !== "midi" && slot?.clip.filePath === oldPath ? { ...slot, clip: { ...slot.clip, filePath: path } } : slot)) }; }
function fragment(source: AudioClip, offset: number, duration: number, startTime: number): AudioClip {
  const clip = launcherAudioSnapshot(source), comp = createTakeComp(clip); comp.crossfadeMs = 0; comp.regions = [{ id: crypto.randomUUID(), source: 0, start: offset, end: Math.min(clip.duration, offset + duration) }];
  const result = materializeTakeComp(comp)[0]; return { ...result, id: crypto.randomUUID(), name: source.name, startTime, groupId: source.groupId, compSessionId: undefined };
}
export function capturedLauncherTracks(tracks: Track[], capture: LauncherCapture, allowPartial = false): Track[] {
  if (capture.error) throw new Error(capture.error);
  if (!capture.ready || capture.error || capture.overflow && !allowPartial || !Array.isArray(capture.rows) || capture.rows.length > 4096) throw new Error("Finish capture before inserting. A truncated take requires explicit partial-take selection.");
  const byTrack = new Map<string, LauncherCaptureRow[]>();
  for (const row of capture.rows.filter(row => row.kind !== "midi")) {
    if (!finite(row.start, 0, 1e9) || !finite(row.duration, .000001, 1e9) || !finite(row.sourcePosition, 0, 1e9) || typeof row.audible !== "boolean") throw new Error("Invalid captured launcher timing.");
    if (row.audible && row.sourcePosition + row.duration > row.clip.duration + 1 / (row.clip.sampleRate ?? 8000) + 1e-6) throw new Error("Captured source window exceeds its audio.");
    const track = tracks.find(t => t.id === row.trackId); if (!track || track.frozen || track.type !== "audio" || track.midiClips.length) throw new Error("A captured destination is missing, frozen or no longer an audio-only track.");
    const rows = byTrack.get(row.trackId) ?? []; rows.push(row); byTrack.set(row.trackId, rows);
  }
  return tracks.map(track => {
    const rows = byTrack.get(track.id); if (!rows) return track;
    const ranges = rows.map(row => [row.start, row.start + row.duration]).sort((a, b) => a[0] - b[0]);
    const surviving: AudioClip[] = [];
    for (const source of track.clips) {
      if (!ranges.some(([a, b]) => source.startTime < b && source.startTime + source.duration > a)) { surviving.push(source); continue; }
      if (source.locked || source.takes?.length || source.warp || source.compSessionId || source.crossfadeLayers?.length) throw new Error("A performed range intersects a locked, warped, comped or linked-fade item. Use an empty audio track or flatten/unlock that item first.");
      let pieces = [[source.startTime, source.startTime + source.duration]];
      for (const [a, b] of ranges) pieces = pieces.flatMap(([x, y]) => b <= x || a >= y ? [[x, y]] : [...(x < a ? [[x, a]] : []), ...(y > b ? [[b, y]] : [])]);
      surviving.push(...pieces.filter(([a, b]) => b - a > 1e-7).map(([a, b]) => fragment(source, a - source.startTime, b - a, a)));
    }
    return { ...track, clips: [...surviving, ...rows.filter(row => row.audible).map(row => fragment(row.clip, row.sourcePosition, row.duration, row.start))].sort((a, b) => a.startTime - b.startTime) };
  });
}

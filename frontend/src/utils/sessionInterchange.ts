import type { AudioClip, DAWState } from "../store/useDAWStore";
import { getClipPlaybackGainEnvelope } from "./clipCrossfades";

export interface InterchangeIssue { code: string; message: string; trackId: string; severity: "warning" | "error"; }
export interface InterchangeClip { id: string; name: string; filePath: string; position: number; length: number; offset: number; volumeDB: number; missing?: boolean; }
export interface InterchangeTrack { id: string; name: string; supported: boolean; clips: InterchangeClip[]; }
export interface InterchangePreview {
  success: true; name: string; sampleRate: number; compositionId: string;
  compositions: Array<{ id: string; name: string }>; tracks: InterchangeTrack[]; issues: InterchangeIssue[];
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, limit = 32768): v is string => typeof v === "string" && v.length > 0 && v.length <= limit;
const numeric = (v: unknown, min = 0, max = 86400): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const clean = (v: string) => v.replace(/[\x00-\x1f]/g, " ");
export function parseInterchangePreview(value: unknown): InterchangePreview {
  if (!record(value) || value.success !== true || !text(value.name, 256) || !numeric(value.sampleRate, 8000, 192000)
    || !text(value.compositionId, 256) || !Array.isArray(value.compositions) || value.compositions.length > 32
    || !Array.isArray(value.tracks) || value.tracks.length > 256 || !Array.isArray(value.issues) || value.issues.length > 1024)
    throw new Error("The AAF adapter returned an unsupported or oversized session.");
  const ids = new Set<string>(); let count = 0;
  const tracks = value.tracks.map((t): InterchangeTrack => {
    if (!record(t) || !text(t.id, 256) || ids.has(t.id) || !text(t.name, 256) || typeof t.supported !== "boolean" || !Array.isArray(t.clips)) throw new Error("Invalid AAF track mapping.");
    ids.add(t.id); const clipIds = new Set<string>();
    const clips = t.clips.map((c): InterchangeClip => {
      if (++count > 4096 || !record(c) || !text(c.id, 512) || clipIds.has(c.id) || !text(c.name, 256) || !text(c.filePath)
        || !numeric(c.position) || !numeric(c.length, .000001) || !numeric(c.offset) || c.position + c.length > 86400 || c.offset + c.length > 86400 || !numeric(c.volumeDB, -150, 24)) throw new Error("Invalid AAF audio clip.");
      clipIds.add(c.id); return { id: c.id, name: clean(c.name), filePath: c.filePath, position: c.position, length: c.length, offset: c.offset, volumeDB: c.volumeDB, missing: c.missing === true };
    });
    return { id: t.id, name: clean(t.name), supported: t.supported, clips };
  });
  const compositionIds = new Set<string>();
  const compositions = value.compositions.map(c => {
    if (!record(c) || !text(c.id, 256) || compositionIds.has(c.id) || !text(c.name, 256)) throw new Error("Invalid AAF composition list.");
    compositionIds.add(c.id); return { id: c.id, name: clean(c.name) };
  });
  if (!compositionIds.has(value.compositionId)) throw new Error("The reviewed AAF composition is missing.");
  const issues = value.issues.map((i): InterchangeIssue => {
    if (!record(i) || !text(i.code, 128) || !text(i.message, 2048) || typeof i.trackId !== "string" || i.trackId.length > 256 || !["warning", "error"].includes(String(i.severity))) throw new Error("Invalid compatibility report.");
    return { code: i.code, message: clean(i.message), trackId: i.trackId, severity: i.severity as InterchangeIssue["severity"] };
  });
  return { success: true, name: clean(value.name), sampleRate: value.sampleRate, compositionId: value.compositionId, compositions, tracks, issues };
}
export interface ExportInterchangeClip extends InterchangeClip { fadeIn: number; fadeOut: number; fadeInShape: number; fadeOutShape: number; envelope: Array<{ time: number; gain: number }>; }
export interface ExportInterchangePlan { tracks: Array<{ id: string; name: string; clips: ExportInterchangeClip[] }>; issues: InterchangeIssue[]; }
export function planInterchangeExport(state: Pick<DAWState, "tracks" | "markers" | "regions" | "tempoMarkers">, selected: string[], includeMuted = false): ExportInterchangePlan {
  const issues: InterchangeIssue[] = [{ code: "audio_subset", severity: "warning", trackId: "", message: "Embedded PCM24 audio only. Stereo channels/overlaps become separate mono lanes; assign L/R pan in the recipient. Original stereo/mix parity is not asserted. Clip gain, fades and gain envelopes are baked with zero handles. Track/master FX, instruments, routing, pan, mixer gain, automation, MIDI and timecode are not evaluated or transferred." }];
  const warning = (code: string, message: string, trackId = "", severity: InterchangeIssue["severity"] = "warning") => issues.push({ code, message, trackId, severity });
  if (state.markers.length || state.regions.length || state.tempoMarkers.length) warning("musical_map", "Markers, sections, tempo/meter changes and musical structure are not transferred. Use MIDI export separately where appropriate.");
  const tracks: ExportInterchangePlan["tracks"] = [];
  if (!selected.length || selected.length > 128 || new Set(selected).size !== selected.length) throw new Error("Choose 1–128 distinct tracks.");
  for (const id of selected) {
    const track = state.tracks.find(t => t.id === id); if (!track) throw new Error("An export track was removed.");
    if (track.midiClips.length) warning("midi_excluded", track.name + ": MIDI clips are excluded; use File > Export MIDI separately.", id);
    if (track.muted && !includeMuted) { warning("muted_track", track.name + ": muted track excluded.", id); continue; }
    const clips: ExportInterchangeClip[] = [];
    for (const c of track.clips) {
      if (c.muted && !includeMuted) { warning("muted_clip", track.name + ": muted clip excluded: " + c.name, id); continue; }
      if (c.reversed || (c.playbackRate ?? 1) !== 1 || (c.pitchSemitones ?? 0) !== 0 || (c.pitchSession && c.pitchSession.status !== "ready")) {
        warning("render_first", track.name + ": finish pitch rendering or render/glue transformed clip first: " + c.name, id, "error"); continue;
      }
      if (![c.startTime, c.duration, c.offset].every(Number.isFinite) || c.startTime < 0 || c.offset < 0 || c.duration <= 0 || c.startTime + c.duration > 86400 || c.offset + c.duration > 86400 || !c.filePath) {
        warning("invalid_clip", track.name + ": missing source or invalid clip timing: " + c.name, id, "error"); continue;
      }
      clips.push({ id: c.id, name: c.name || "Audio", filePath: c.filePath, position: c.startTime, length: c.duration, offset: c.offset,
        volumeDB: c.volumeDB, fadeIn: Math.min(c.duration, c.fadeIn), fadeOut: Math.min(c.duration, c.fadeOut), fadeInShape: c.fadeInShape ?? 0,
        fadeOutShape: c.fadeOutShape ?? 0, envelope: getClipPlaybackGainEnvelope(c) });
    }
    if (clips.length) tracks.push({ id, name: track.name, clips: clips.sort((a, b) => a.position - b.position) });
    else warning("empty_track", track.name + ": no transferable audio clips.", id);
  }
  if (tracks.reduce((n, t) => n + t.clips.length, 0) > 4096) throw new Error("AAF export supports at most 4096 clips.");
  return { tracks, issues };
}
export function interchangeClip(clip: InterchangeClip, file: { filePath: string; duration: number; sampleRate: number }, shift: number): Omit<AudioClip, "id" | "color"> {
  if (!numeric(shift) || clip.position + shift + clip.length > 86400 || !numeric(file.duration, .000001) || !numeric(file.sampleRate, 8000, 192000)
    || file.duration + 1 / file.sampleRate < clip.offset + clip.length) throw new Error("Imported media does not cover the complete AAF source interval.");
  return { name: clip.name, filePath: file.filePath, startTime: clip.position + shift, duration: clip.length, offset: clip.offset,
    volumeDB: clip.volumeDB, fadeIn: 0, fadeOut: 0, sampleRate: file.sampleRate, sourceLength: file.duration };
}

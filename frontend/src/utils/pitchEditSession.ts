import type { AudioClip } from "../store/useDAWStore";
import type { PitchNoteData } from "../services/NativeBridge";

export interface PitchEditSession {
  version: 1; sourceRevision: string; duration: number; notes: PitchNoteData[]; ranges: [number, number][];
  scaleKey: number; scaleType: string; snapMode: "off" | "chromatic" | "scale";
  status: "pending" | "ready" | "error"; error?: string;
}
export function pitchSessionSourceRevision(clip: Pick<AudioClip, "filePath" | "offset" | "duration" | "startTime" | "pitchCorrectionSourceFilePath" | "pitchCorrectionSourceOffset" | "reversed" | "playbackRate" | "pitchSemitones" | "activeTakeIndex">): string {
  return JSON.stringify([clip.pitchCorrectionSourceFilePath ?? clip.filePath, clip.pitchCorrectionSourceOffset ?? clip.offset,
    clip.duration, clip.reversed ?? false, clip.playbackRate ?? 1, clip.pitchSemitones ?? 0, clip.activeTakeIndex ?? 0]);
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
export function mergePitchRanges(ranges: readonly (readonly number[])[]): [number, number][] {
  const result: [number, number][] = [];
  for (const range of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = result[result.length - 1];
    if (last && range[0] <= last[1] + .000001) last[1] = Math.max(last[1], range[1]);
    else result.push([range[0], range[1]]);
  }
  return result;
}
/** Bounded optional project field; old projects need no migration or re-render. */
export function parsePitchEditSession(value: unknown, _clipDuration?: number): PitchEditSession {
  if (!record(value) || value.version !== 1 || typeof value.sourceRevision !== "string" || value.sourceRevision.length > 40000
    || !finite(value.duration, .000001, 1e9) || !Array.isArray(value.notes) || value.notes.length > 4096 || !Array.isArray(value.ranges) || value.ranges.length > 4096
    || !finite(value.scaleKey, 0, 11) || !Number.isInteger(value.scaleKey) || typeof value.scaleType !== "string" || !/^[a-z_]{1,40}$/.test(value.scaleType)
    || !["off", "chromatic", "scale"].includes(String(value.snapMode)) || !["pending", "ready", "error"].includes(String(value.status))
    || new TextEncoder().encode(JSON.stringify(value)).length > 2 * 1024 * 1024) throw new Error("Invalid or oversized pitch edit session.");
  const duration = value.duration;
  const ids = new Set<string>(); let samples = 0;
  const notes = value.notes.map(raw => {
    if (!record(raw) || typeof raw.id !== "string" || !raw.id || raw.id.length > 512 || ids.has(raw.id)
      || !finite(raw.startTime, 0, duration + .01) || !finite(raw.endTime, raw.startTime + .000001, duration + .05)
      || !finite(raw.detectedPitch, -24, 160) || !finite(raw.correctedPitch, -24, 160)
      || !finite(raw.driftCorrectionAmount, -4, 4) || !finite(raw.vibratoDepth, 0, 8) || !finite(raw.vibratoRate, 0, 100)
      || !finite(raw.transitionIn, 0, 10000) || !finite(raw.transitionOut, 0, 10000)
      || !finite(raw.formantShift, -48, 48) || !finite(raw.gain, -120, 60) || typeof raw.voiced !== "boolean"
      || !Array.isArray(raw.pitchDrift) || raw.pitchDrift.length > 16384 || raw.pitchDrift.some(sample => !finite(sample, -240, 240)))
      throw new Error("Invalid pitch note state.");
    ids.add(raw.id); samples += raw.pitchDrift.length;
    if (samples > 200000) throw new Error("Pitch note curves exceed the session limit.");
    const note: PitchNoteData = { id: raw.id, startTime: raw.startTime, endTime: raw.endTime,
      detectedPitch: raw.detectedPitch, correctedPitch: raw.correctedPitch, driftCorrectionAmount: raw.driftCorrectionAmount,
      vibratoDepth: raw.vibratoDepth, vibratoRate: raw.vibratoRate, transitionIn: raw.transitionIn, transitionOut: raw.transitionOut,
      formantShift: raw.formantShift, gain: raw.gain, voiced: raw.voiced, pitchDrift: [...raw.pitchDrift] };
    for (const key of ["effectiveStartTime", "effectiveEndTime"] as const) if (raw[key] !== undefined) {
      if (!finite(raw[key], 0, duration + 10)) throw new Error("Invalid pitch note shoulder.");
      note[key] = raw[key];
    }
    for (const key of ["wordGroupId", "entryBoundaryKind", "exitBoundaryKind", "entryBoundaryReason", "exitBoundaryReason"] as const)
      if (typeof raw[key] === "string") note[key] = raw[key].slice(0, 1024);
    for (const key of ["entryBoundaryScore", "exitBoundaryScore"] as const) if (finite(raw[key], -1e6, 1e6)) note[key] = raw[key];
    return note;
  });
  const ranges = value.ranges.map(range => {
    if (!Array.isArray(range) || range.length !== 2 || !finite(range[0], 0, duration) || !finite(range[1], range[0] + .000001, duration + .01)) throw new Error("Invalid pitch analysis coverage.");
    return [range[0], range[1]] as [number, number];
  });
  return { version: 1, sourceRevision: value.sourceRevision, duration, notes, ranges: mergePitchRanges(ranges),
    scaleKey: value.scaleKey, scaleType: value.scaleType, snapMode: value.snapMode as PitchEditSession["snapMode"],
    status: value.status as PitchEditSession["status"], ...(typeof value.error === "string" ? { error: value.error.slice(0, 4096) } : {}) };
}
export function currentPitchSession(clip: AudioClip): PitchEditSession | undefined {
  if (!clip.pitchSession || clip.pitchSession.sourceRevision !== pitchSessionSourceRevision(clip)) return undefined;
  return parsePitchEditSession(clip.pitchSession, clip.duration);
}
/** Keep accepted note identities and edits; fresh frames can still be fetched.
 * New detector notes are clipped to previously unknown time ranges. */
export function mergeRecalledPitchNotes(existing: PitchNoteData[], incoming: PitchNoteData[], protectedRanges: [number, number][]): PitchNoteData[] {
  if (!protectedRanges.length) return incoming;
  const fresh: PitchNoteData[] = [];
  for (const note of incoming) {
    let spans: [number, number][] = [[note.startTime, note.endTime]];
    for (const [start, end] of protectedRanges) spans = spans.flatMap(([a, b]) => {
      if (end <= a || start >= b) return [[a, b] as [number, number]];
      return [...(a < start ? [[a, start] as [number, number]] : []), ...(b > end ? [[end, b] as [number, number]] : [])];
    });
    spans.forEach(([startTime, endTime], index) => { if (endTime - startTime >= .01) fresh.push({ ...note, id: note.id + ":recall:" + index,
      startTime, endTime, effectiveStartTime: startTime, effectiveEndTime: endTime }); });
  }
  const kept = existing.filter(note => protectedRanges.some(([start, end]) => note.endTime > start && note.startTime < end));
  return [...kept, ...fresh].sort((a, b) => a.startTime - b.startTime);
}

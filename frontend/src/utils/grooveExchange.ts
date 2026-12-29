import type { MIDIClip } from "../store/useDAWStore";
import { grooveGridTarget, musicalWarpClock, validTimingGroove, type TimingGroove } from "./audioWarp";
import { getMIDIClipSourceLoopLength } from "./midiClipSerialization";
import { noteIdFor, parseMIDINotePairs } from "./midiNotes";

export const GROOVE_DOCUMENT_MAX_BYTES = 64 * 1024;
export interface GrooveDocument { format: "openstudio-groove"; version: 1; name: string; gridBeats: number; offsets: number[]; velocities?: (number | null)[] }
export interface GrooveSettings { timingStrength: number; velocityStrength: number; swing: number }
type Clock = ReturnType<typeof musicalWarpClock>;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const checkName = (name: unknown): name is string => typeof name === "string" && !!name.trim()
  && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name);

export function parseGrooveDocument(json: string): TimingGroove {
  if (new TextEncoder().encode(json).length > GROOVE_DOCUMENT_MAX_BYTES) throw new Error("Groove files are limited to 64 KiB.");
  const value = JSON.parse(json.replace(/^\uFEFF/, ""));
  if (!value || Array.isArray(value) || typeof value !== "object" || value.format !== "openstudio-groove" || value.version !== 1)
    throw new Error("Choose a version-1 OpenStudio groove file.");
  if (Object.keys(value).some(key => !["format", "version", "name", "gridBeats", "offsets", "velocities"].includes(key)) || !checkName(value.name))
    throw new Error("The groove contains unsupported fields or an invalid name.");
  const groove: TimingGroove = { id: crypto.randomUUID(), name: value.name.trim(), gridBeats: value.gridBeats, offsets: value.offsets,
    ...(value.velocities === undefined ? {} : { velocities: value.velocities }) };
  if (!validTimingGroove(groove)) throw new Error("Use 2–64 steps, a valid quarter-note grid and bounded timing/velocity values.");
  return groove;
}
export function serializeGrooveDocument(groove: TimingGroove): string {
  if (!validTimingGroove(groove)) throw new Error("The selected groove is invalid.");
  const document: GrooveDocument = { format: "openstudio-groove", version: 1, name: groove.name.trim() || "Timing groove",
    gridBeats: groove.gridBeats, offsets: [...groove.offsets], ...(groove.velocities ? { velocities: [...groove.velocities] } : {}) };
  const text = JSON.stringify(document, null, 2) + "\n";
  parseGrooveDocument(text); return text;
}
export function uniqueGrooveName(name: string, existing: readonly TimingGroove[]) {
  let candidate = name, suffix = 2;
  while (existing.some(item => item.name.toLowerCase() === candidate.toLowerCase())) {
    const tail = ` (${suffix++})`; candidate = name.slice(0, 80 - tail.length) + tail;
  }
  return candidate;
}
export function grooveMIDIWindow(clip: MIDIClip) {
  if (clip.events.length > 8192) throw new Error("Groove editing supports up to 8,192 MIDI events in one clip.");
  if (clip.loopEnabled !== false && getMIDIClipSourceLoopLength(clip) < clip.duration - .000001)
    throw new Error("Convert repeated MIDI loops to a single source pass before applying a groove.");
  const start = (clip.sourceStart ?? 0) + (clip.loopOffset ?? 0) + (clip.offset ?? 0);
  if (![start, clip.startTime, clip.duration].every(Number.isFinite) || start < 0 || clip.startTime < 0 || clip.duration <= 0)
    throw new Error("The MIDI source window is invalid.");
  return { start, end: start + clip.duration };
}
export function captureMIDIGroove(clip: MIDIClip, name: string, gridBeats: number, steps: number, clock: Clock): TimingGroove {
  const window = grooveMIDIWindow(clip);
  if (!checkName(name) || !Number.isInteger(steps) || steps < 2 || steps > 64 || !Number.isFinite(gridBeats) || gridBeats < 1 / 32 || gridBeats > 4)
    throw new Error("Choose a name, 2–64 steps and a supported grid.");
  const sums = Array<number>(steps).fill(0), velocities = [...sums], counts = [...sums];
  const pairs = parseMIDINotePairs(clip.events, clip.id);
  if (pairs.length > 4096) throw new Error("Groove editing supports up to 4,096 notes at a time.");
  for (const pair of pairs) {
    if (pair.startTime < window.start || pair.noteOff.timestamp > window.end || pair.muted) continue;
    const beat = clock.toBeats(clip.startTime + pair.startTime - window.start), slot = Math.round(beat / gridBeats), index = ((slot % steps) + steps) % steps;
    sums[index] += clamp(beat - slot * gridBeats, -.49 * gridBeats, .49 * gridBeats);
    velocities[index] += clamp(pair.noteOn.velocity ?? 80, 1, 127); counts[index]++;
  }
  if (!counts.some(Boolean)) throw new Error("This clip has no fully visible, unmuted notes to capture.");
  return { id: crypto.randomUUID(), name: name.trim(), gridBeats, offsets: sums.map((sum, i) => counts[i] ? sum / counts[i] : 0),
    velocities: velocities.map((sum, i) => counts[i] ? Math.round(sum / counts[i]) : null) };
}
export function previewMIDIGroove(clip: MIDIClip, groove: TimingGroove, settings: GrooveSettings, clock: Clock) {
  if (!validTimingGroove(groove) || ![settings.timingStrength, settings.velocityStrength, settings.swing].every(value => Number.isFinite(value) && value >= 0 && value <= 1))
    throw new Error("Groove strength and swing must be between 0 and 100%. ");
  const window = grooveMIDIWindow(clip), pairs = parseMIDINotePairs(clip.events, clip.id);
  if (pairs.length > 4096) throw new Error("Groove editing supports up to 4,096 notes at a time.");
  const replacements = new Map<number, MIDIClip["events"][number]>(), idMap = new Map<string, string>();
  const rows: { id: string; note: number; before: number; after: number; velocityBefore: number; velocityAfter: number }[] = [];
  let skipped = 0, changed = 0;
  for (const pair of pairs) {
    const end = pair.noteOff.timestamp, length = end - pair.startTime;
    if (!Number.isFinite(length) || !Number.isFinite(pair.startTime)) throw new Error("The MIDI clip contains invalid note timing.");
    if (end <= window.start || pair.startTime >= window.end) continue;
    if (pair.startTime < window.start || end > window.end || length <= 0 || pair.noteOn.velocity === 0) { skipped++; continue; }
    const projectTime = clip.startTime + pair.startTime - window.start;
    const target = grooveGridTarget(clock.toBeats(projectTime), groove.gridBeats, settings.swing, groove);
    const desired = clock.toSeconds(target.beat) - clip.startTime + window.start;
    const time = settings.timingStrength === 0 ? pair.startTime : clamp(pair.startTime + (desired - pair.startTime) * settings.timingStrength, window.start, window.end - length);
    const velocity = pair.noteOn.velocity ?? 80, targetVelocity = groove.velocities?.[target.index];
    const nextVelocity = settings.velocityStrength === 0 || targetVelocity == null ? velocity
      : clamp(Math.round(velocity + (targetVelocity - velocity) * settings.velocityStrength), 1, 127);
    rows.push({ id: pair.id, note: pair.noteNumber, before: projectTime, after: clip.startTime + time - window.start, velocityBefore: velocity, velocityAfter: nextVelocity });
    if (Math.abs(time - pair.startTime) < 1e-12 && velocity === nextVelocity) continue;
    const identity = pair.noteOn.notePairId ?? crypto.randomUUID();
    replacements.set(pair.onIndex, { ...pair.noteOn, notePairId: identity, timestamp: time, velocity: nextVelocity });
    replacements.set(pair.offIndex, { ...pair.noteOff, notePairId: identity, timestamp: time + length });
    idMap.set(pair.id, noteIdFor(clip.id, time, pair.noteNumber, identity)); changed++;
  }
  return { events: replacements.size ? clip.events.map((event, i) => replacements.get(i) ?? event).sort((a, b) => a.timestamp - b.timestamp) : clip.events,
    rows, skipped, changed, idMap };
}

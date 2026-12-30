import type { MIDIClip, MIDIEvent } from "../store/useDAWStore";
import { getVisibleMIDIEventsForClip } from "./midiClipSerialization";
import { parseMIDINotePairs, type MIDINotePair } from "./midiNotes";

export interface ExpressionPoint { position: number; value: number }
export interface NoteExpressionDraft { channel: number; bendRange: number; sendBendRange: boolean; pitch: ExpressionPoint[]; pressure: ExpressionPoint[]; slide: ExpressionPoint[] }
const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
export function validateExpressionDraft(draft: NoteExpressionDraft) {
  if (!Number.isInteger(draft.channel) || draft.channel < 1 || draft.channel > 16 || !Number.isInteger(draft.bendRange) || draft.bendRange < 1 || draft.bendRange > 96 || typeof draft.sendBendRange !== "boolean") throw new Error("Choose a valid channel and 1–96 semitone bend range.");
  for (const [name, points] of [["pitch", draft.pitch], ["pressure", draft.pressure], ["slide", draft.slide]] as const) {
    if (!Array.isArray(points) || points.length < 2 || points.length > 64 || points[0].position !== 0 || points[points.length - 1].position !== 1) throw new Error("Each curve needs 2–64 points with endpoints at 0% and 100%.");
    let previous = -1;
    for (const point of points) {
      if (!finite(point.position, 0, 1) || point.position <= previous || !finite(point.value, name === "pitch" ? -draft.bendRange : 0, name === "pitch" ? draft.bendRange : 1)) throw new Error("Curve positions must increase and values must fit the selected range.");
      previous = point.position;
    }
  }
}
export function fullMIDISourceProblem(clip: MIDIClip): string | null {
  const source = clip.sourceLength ?? clip.loopLength ?? clip.duration;
  return Math.abs(clip.offset ?? 0) > 1e-8 || Math.abs(clip.sourceStart ?? 0) > 1e-8 || Math.abs(clip.loopOffset ?? 0) > 1e-8 || Math.abs(source - clip.duration) > 1e-6
    ? "Choose an untrimmed, single-pass MIDI source. Make a separate source copy before baking trimmed or repeated content." : null;
}
export function uniqueExpressionNote(clip: MIDIClip, noteId: string) {
  const pairs = parseMIDINotePairs(clip.events, clip.id).filter(pair => pair.id === noteId || midiSourceNoteKey(pair) === noteId);
  if (pairs.length !== 1) throw new Error("Select one uniquely identified note. Overlapping legacy notes with identical pitch/time need distinct pair identities first.");
  return pairs[0];
}
export function midiSourceNoteKey(pair: MIDINotePair) { return JSON.stringify([pair.id, pair.onIndex]); }
function controlled(event: MIDIEvent, channel: number) { return (event.channel ?? 1) === channel && (event.type === "pitchBend" || event.type === "channelPressure" || event.type === "cc" && event.controller === 74); }
export function readNoteExpression(clip: MIDIClip, noteId: string, bendRange = 2): NoteExpressionDraft {
  const pair = uniqueExpressionNote(clip, noteId), channel = pair.channel ?? 1;
  let msb = 127, lsb = 127, cents = 0, mode = "none";
  // Read an explicitly recorded RPN 0 before the onset, including equal-time
  // setup. Displaying a different range would misrepresent an existing bend.
  const ordered = clip.events.map((event, index) => ({ event, index })).sort((a, b) => a.event.timestamp - b.event.timestamp || a.index - b.index);
  for (const { event, index: i } of ordered) {
    if ((event.channel ?? 1) !== channel || event.type !== "cc" || event.timestamp > pair.startTime || event.timestamp === pair.startTime && i > pair.onIndex) continue;
    if (event.controller === 101) { msb = event.value ?? 127; mode = "rpn"; }
    if (event.controller === 100) { lsb = event.value ?? 127; mode = "rpn"; }
    if (event.controller === 99 || event.controller === 98) mode = "nrpn";
    if (mode === "rpn" && msb === 0 && lsb === 0 && event.controller === 6) bendRange = event.value ?? bendRange;
    if (mode === "rpn" && msb === 0 && lsb === 0 && event.controller === 38) cents = event.value ?? 0;
  }
  if (cents) throw new Error("This note uses a fractional bend range. The curve editor currently supports integer semitone ranges.");
  if (!Number.isInteger(bendRange) || bendRange < 1 || bendRange > 96) throw new Error("The recorded note bend range is outside 1–96 semitones.");
  const curve = (kind: "pitch" | "pressure" | "slide"): ExpressionPoint[] => {
    const fallback = kind === "pitch" ? (pair.pitchBend ?? 0) * bendRange : kind === "pressure" ? pair.pressure ?? 0 : pair.slide ?? .5;
    const type = kind === "pitch" ? "pitchBend" : kind === "pressure" ? "channelPressure" : "cc";
    const values = clip.events.filter(event => (event.channel ?? 1) === channel && event.type === type && (type !== "cc" || event.controller === 74)
      && event.timestamp >= pair.startTime && event.timestamp < pair.startTime + pair.duration).sort((a, b) => a.timestamp - b.timestamp);
    // Existing raw controller lanes remain authoritative. Reduce display points
    // to the editor bound; baking always uses the explicitly reviewed draft.
    const points: ExpressionPoint[] = [{ position: 0, value: fallback }];
    for (const event of values) {
      const position = Math.max(0, Math.min(1, (event.timestamp - pair.startTime) / pair.duration));
      const raw = event.value ?? (type === "pitchBend" ? 8192 : 0);
      const value = kind === "pitch" ? (raw - 8192) / (raw >= 8192 ? 8191 : 8192) * bendRange : raw / 127;
      if (position === points[points.length - 1].position) points[points.length - 1] = { position, value }; else points.push({ position, value });
    }
    const reduced = points.length > 63 ? Array.from({ length: 63 }, (_, i) => points[Math.round(i * (points.length - 1) / 62)]) : points;
    return [...reduced, { position: 1, value: reduced[reduced.length - 1].value }];
  };
  return { channel, bendRange, sendBendRange: false, pitch: curve("pitch"), pressure: curve("pressure"), slide: curve("slide") };
}
function interpolate(points: ExpressionPoint[], position: number) {
  const index = Math.max(1, points.findIndex(point => point.position >= position));
  const a = points[index - 1], b = points[index];
  return a.value + (b.value - a.value) * (position - a.position) / (b.position - a.position);
}
/** Emit ordinary MIDI 1 channel expression, with an explicitly isolated member
 * channel. No hidden renderer metadata or plugin-specific protocol is required. */
export function bakeNoteExpression(clip: MIDIClip, noteId: string, draft: NoteExpressionDraft, otherClips: MIDIClip[] = []): MIDIClip {
  validateExpressionDraft(draft); const problem = fullMIDISourceProblem(clip); if (problem) throw new Error(problem);
  const pair = uniqueExpressionNote(clip, noteId), start = pair.startTime, end = pair.noteOff.timestamp, channel = draft.channel;
  if (pair.muted || start < 0 || end > clip.duration + 1e-8) throw new Error("Choose an audible note contained in the clip source.");
  if (end - start < .01 - 1e-9) throw new Error("Expression baking requires a note at least 10 ms long.");
  if (parseMIDINotePairs(clip.events, clip.id).some(other => other.onIndex !== pair.onIndex && (other.channel ?? 1) === channel && !other.muted && other.startTime < end && other.noteOff.timestamp > start)) throw new Error("Independent expression needs a channel with no overlapping notes.");
  const absoluteStart = clip.startTime + start, absoluteEnd = clip.startTime + end;
  for (const other of otherClips.filter(other => other.id !== clip.id && !other.muted && other.startTime <= absoluteEnd && other.startTime + other.duration >= absoluteStart)) {
    const events = getVisibleMIDIEventsForClip(other);
    if (events.some(event => (event.channel ?? 1) === channel && (event.timestamp + other.startTime >= absoluteStart && event.timestamp + other.startTime <= absoluteEnd || controlled(event, channel)))
      || parseMIDINotePairs(events).some(note => (note.channel ?? 1) === channel && other.startTime + note.startTime <= absoluteEnd && other.startTime + note.noteOff.timestamp >= absoluteStart))
      throw new Error("Another clip uses this expression channel in the note range. Choose a separate channel/track.");
  }
  if ((clip.ccEvents ?? []).some(event => (event.channel ?? 1) === channel && event.cc === 74 && event.time >= start && event.time < end)) throw new Error("The separate CC74 lane already controls this range. Remove or move those points before baking slide.");
  const sampleCount = Math.ceil((end - start) * 50);
  if (sampleCount > 6000) throw new Error("Expression baking supports notes up to 120 seconds.");
  const positions = [...new Set([0, ...Array.from({ length: Math.max(1, sampleCount) }, (_, i) => i / Math.max(1, sampleCount)), ...draft.pitch.map(point => point.position), ...draft.pressure.map(point => point.position), ...draft.slide.map(point => point.position)])].filter(value => value < 1).sort((a, b) => a - b);
  if (positions.length * 3 > 20000) throw new Error("The expression draft exceeds the event limit.");
  const generated: MIDIEvent[] = [];
  const cc = (controller: number, value: number): MIDIEvent => ({ timestamp: start, type: "cc", controller, value, channel });
  if (draft.sendBendRange) generated.push(cc(101, 0), cc(100, 0), cc(6, draft.bendRange), cc(38, 0), cc(101, 127), cc(100, 127));
  for (const position of positions) {
    const pitch = interpolate(draft.pitch, position) / draft.bendRange;
    const timestamp = start + position * (end - start);
    generated.push({ timestamp, channel, type: "pitchBend", value: Math.round(8192 + pitch * (pitch >= 0 ? 8191 : 8192)) },
      { timestamp, channel, type: "channelPressure", value: Math.round(interpolate(draft.pressure, position) * 127) },
      { timestamp, channel, type: "cc", controller: 74, value: Math.round(interpolate(draft.slide, position) * 127) });
  }
  const reset: MIDIEvent[] = [{ timestamp: end, channel, type: "pitchBend", value: 8192 }, { timestamp: end, channel, type: "channelPressure", value: 0 }, { timestamp: end, channel, type: "cc", controller: 74, value: 64 }];
  const neutral = (event: MIDIEvent) => event.type === "pitchBend" ? (event.value ?? 8192) === 8192 : event.type === "channelPressure" ? event.value === 0 : event.value === 64;
  const oldRange = new Set<number>();
  if (draft.sendBendRange) for (let i = 0; i + 5 < clip.events.length; ++i) {
    const bundle = clip.events.slice(i, i + 6), controllers = [101, 100, 6, 38, 101, 100];
    if (bundle.every((event, index) => event.type === "cc" && (event.channel ?? 1) === channel && event.timestamp === start && event.controller === controllers[index])
      && bundle[0].value === 0 && bundle[1].value === 0 && bundle[3].value === 0 && bundle[4].value === 127 && bundle[5].value === 127)
      for (let index = i; index < i + 6; ++index) oldRange.add(index);
  }
  const retained = clip.events.filter((event, index) => !oldRange.has(index) && !(controlled(event, channel) && (event.timestamp >= start && event.timestamp < end || event.timestamp === end && neutral(event))));
  // A reset comes after this note's release, before any existing expression or
  // next onset at the boundary; setup at the start precedes its musical onset.
  const afterNote = retained.find(event => event === pair.noteOff);
  const before = retained.filter(event => event.timestamp < start || event.timestamp === start && event !== pair.noteOn);
  const middle = retained.filter(event => event.timestamp > start && event.timestamp < end);
  const tail = retained.filter(event => event.timestamp >= end && event !== afterNote);
  const identity = pair.noteOn.notePairId ?? crypto.randomUUID();
  const on: MIDIEvent = { ...pair.noteOn, channel, notePairId: identity, pitchBend: draft.pitch[0].value / draft.bendRange, pressure: draft.pressure[0].value, slide: draft.slide[0].value };
  const off: MIDIEvent = { ...pair.noteOff, channel, notePairId: identity };
  const events = [...before, ...generated, on, ...middle, off, ...reset, ...tail].sort((a, b) => a.timestamp - b.timestamp);
  // Keep final resets inside the normal half-open source window. A source
  // ending exactly at note-off receives a disclosed, undoable 1 ms tail.
  const duration = Math.max(clip.duration, end + .001);
  return { ...clip, duration, sourceLength: duration, loopLength: duration, events };
}

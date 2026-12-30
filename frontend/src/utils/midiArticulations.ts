import type { MIDIClip, MIDIEvent } from "../store/useDAWStore";
import { parseMIDINotePairs } from "./midiNotes";
import { uniqueExpressionNote } from "./midiNoteExpression";

export interface ArticulationEntry { id: string; name: string; type: "keyswitch" | "cc" | "program"; channel: number; number: number; value: number; leadMs: number; durationMs: number }
export interface ArticulationMap { id: string; name: string; entries: ArticulationEntry[] }
const integer = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const text = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && v.length <= max;
export function parseArticulationMap(value: unknown): ArticulationMap {
  if (!value || typeof value !== "object") throw new Error("Invalid articulation map.");
  const map = value as Record<string, unknown>;
  if (!text(map.id, 128) || !text(map.name, 80) || !Array.isArray(map.entries) || map.entries.length > 128) throw new Error("Invalid articulation map identity or size.");
  const ids = new Set<string>();
  const entries = map.entries.map(raw => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid articulation entry.");
    const e = raw as Record<string, unknown>;
    if (!text(e.id, 128) || ids.has(e.id) || !text(e.name, 80) || !["keyswitch", "cc", "program"].includes(String(e.type))
      || !integer(e.channel, 1, 16) || !integer(e.number, 0, 127) || !integer(e.value, e.type === "keyswitch" ? 1 : 0, 127)
      || !integer(e.leadMs, 0, 500) || !integer(e.durationMs, 10, 200)) throw new Error("Invalid or duplicate articulation entry.");
    ids.add(e.id); return { id: e.id, name: e.name, type: e.type as ArticulationEntry["type"], channel: e.channel, number: e.number, value: e.value, leadMs: e.leadMs, durationMs: e.durationMs };
  });
  return { id: map.id, name: map.name, entries };
}
export function createGuitarArticulationMap(): ArticulationMap {
  return { id: crypto.randomUUID(), name: "Stock guitar keyswitches", entries: ["Sustain", "Palm mute", "Harmonic", "Hammer / pull", "Legato slide", "Slide in", "Slide out", "Dead note", "Pop"].map((name, i) => ({ id: crypto.randomUUID(), name, type: "keyswitch", channel: 1, number: 24 + i, value: 100, leadMs: 20, durationMs: 10 })) };
}
export function applyArticulationToNote(clip: MIDIClip, noteId: string, raw: ArticulationEntry): MIDIClip {
  const entry = parseArticulationMap({ id: "one", name: "one", entries: [raw] }).entries[0];
  const pair = uniqueExpressionNote(clip, noteId);
  const start = pair.startTime - entry.leadMs / 1000, end = start + entry.durationMs / 1000;
  if (start < -1e-9) throw new Error("The keyswitch/controller lead precedes the clip source. Choose a later note or reduce Lead ms.");
  if (entry.type === "keyswitch" && end > (clip.sourceLength ?? clip.duration) + 1e-8) throw new Error("The keyswitch release would exceed the clip source.");
  if (entry.type === "keyswitch" && parseMIDINotePairs(clip.events, clip.id).some(other => other.noteNumber === entry.number && (other.channel ?? 1) === entry.channel && other.startTime < end && other.startTime + other.duration > start)) throw new Error("This keyswitch overlaps an existing note on the same key/channel.");
  const trigger: MIDIEvent[] = entry.type === "keyswitch" ? [
    { timestamp: Math.max(0, start), type: "noteOn", note: entry.number, velocity: entry.value, channel: entry.channel, notePairId: crypto.randomUUID() },
    { timestamp: end, type: "noteOff", note: entry.number, velocity: 0, channel: entry.channel },
  ] : [{ timestamp: Math.max(0, start), type: entry.type === "cc" ? "cc" : "programChange", controller: entry.type === "cc" ? entry.number : undefined, value: entry.type === "cc" ? entry.value : entry.number, channel: entry.channel }];
  if (entry.type === "keyswitch") trigger[1].notePairId = trigger[0].notePairId;
  // Preserve pre-note setup and releases at the trigger time; place the trigger
  // before musical onsets at that same time. All other source events survive.
  const at = trigger[0].timestamp;
  const before = clip.events.filter(event => event.timestamp < at || event.timestamp === at && event.type !== "noteOn");
  const after = clip.events.filter(event => event.timestamp > at || event.timestamp === at && event.type === "noteOn");
  return { ...clip, events: [...before, ...trigger, ...after].sort((a, b) => a.timestamp - b.timestamp) };
}

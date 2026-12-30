import type { MIDIClip, MIDIEvent, TempoMarker } from "../store/useDAWStore";
import { musicalWarpClock } from "./audioWarp";
import { drumClipFingerprint } from "./drumPatterns";

export const COMPOSITION_SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10] } as const;
export const CHORD_QUALITIES = { major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6], augmented: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], major7: [0, 4, 7, 11], minor7: [0, 3, 7, 10], dominant7: [0, 4, 7, 10], halfDiminished7: [0, 3, 6, 10], power: [0, 7], diatonic: [] } as const;
export type ChordQuality = keyof typeof CHORD_QUALITIES;
export interface ChordRegion { id: string; startBeat: number; lengthBeats: number; rootNote: number; quality: ChordQuality; inversion: number; velocity: number }
export interface ChordTrack { keyRoot: number; scale: keyof typeof COMPOSITION_SCALES; regions: ChordRegion[] }
export interface HarmonySource { chordTrack: ChordTrack; channel: number; fingerprint: string }
export const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const createChordTrack = (): ChordTrack => ({ keyRoot: 0, scale: "major", regions: [] });
const integer = (value: unknown, lo: number, hi: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= lo && value <= hi;
const finite = (value: unknown, lo: number, hi: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= lo && value <= hi;
const owns = (value: object, key: unknown) => typeof key === "string" && Object.prototype.hasOwnProperty.call(value, key);
export function chordNotes(region: Pick<ChordRegion, "rootNote" | "quality" | "inversion">, track: Pick<ChordTrack, "keyRoot" | "scale">): number[] {
  let notes: number[];
  if (region.quality === "diatonic") {
    const scale = COMPOSITION_SCALES[track.scale];
    const degree = scale.findIndex(value => (track.keyRoot + value) % 12 === region.rootNote % 12);
    if (degree < 0) throw new Error("A diatonic chord root must belong to the project key.");
    notes = [0, 2, 4].map(offset => region.rootNote + scale[(degree + offset) % 7] - scale[degree] + 12 * Math.floor((degree + offset) / 7));
  } else notes = CHORD_QUALITIES[region.quality].map(value => region.rootNote + value);
  if (!integer(region.inversion, 0, notes.length - 1)) throw new Error("This chord has no such inversion.");
  notes = notes.map((note, i) => note + (i < region.inversion ? 12 : 0)).sort((a, b) => a - b);
  if (notes.some(note => !integer(note, 0, 127))) throw new Error("The chord voicing exceeds the MIDI note range.");
  return notes;
}
export function parseChordTrack(value: unknown): ChordTrack {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid chord track.");
  const data = value as Record<string, unknown>;
  if (!integer(data.keyRoot, 0, 11) || !owns(COMPOSITION_SCALES, data.scale) || !Array.isArray(data.regions) || data.regions.length > 512) throw new Error("Invalid project key or chord track size.");
  const track: ChordTrack = { keyRoot: data.keyRoot, scale: data.scale as ChordTrack["scale"], regions: [] };
  const ids = new Set<string>();
  for (const raw of data.regions) {
    if (!raw || typeof raw !== "object") throw new Error("Invalid chord region.");
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id || r.id.length > 128 || ids.has(r.id) || !finite(r.startBeat, 0, 1e7) || !finite(r.lengthBeats, .0625, 256)
      || !integer(r.rootNote, 0, 127) || !owns(CHORD_QUALITIES, r.quality) || !integer(r.inversion, 0, 3) || !integer(r.velocity, 1, 127)) throw new Error("Invalid or duplicate chord region.");
    ids.add(r.id);
    const region = { id: r.id, startBeat: r.startBeat, lengthBeats: r.lengthBeats, rootNote: r.rootNote, quality: r.quality as ChordQuality, inversion: r.inversion, velocity: r.velocity };
    chordNotes(region, track); track.regions.push(region);
  }
  track.regions.sort((a, b) => a.startBeat - b.startBeat);
  for (let i = 1; i < track.regions.length; ++i) if (track.regions[i].startBeat < track.regions[i - 1].startBeat + track.regions[i - 1].lengthBeats - 1e-8) throw new Error("Chord-track regions cannot overlap.");
  return track;
}
export function chordLabel(region: ChordRegion) { return `${NOTE_NAMES[region.rootNote % 12]} ${region.quality}${region.inversion ? ` inv ${region.inversion}` : ""}`; }
export function diatonicProgression(track: ChordTrack, startBeat: number, lengthBeats = 4): ChordRegion[] {
  const scale = COMPOSITION_SCALES[track.scale];
  return [0, 4, 5, 3].map((degree, i) => ({ id: crypto.randomUUID(), startBeat: startBeat + i * lengthBeats, lengthBeats, rootNote: 48 + track.keyRoot + scale[degree], quality: "diatonic", inversion: 0, velocity: 90 }));
}
export function createHarmonyClip(value: ChordTrack, color: string, tempo: number, markers: readonly Pick<TempoMarker, "time" | "tempo">[], channel = 1, id: string = crypto.randomUUID()): MIDIClip {
  const track = parseChordTrack(value); if (!track.regions.length || !integer(channel, 1, 16)) throw new Error("Add chords and choose a valid MIDI channel first.");
  const clock = musicalWarpClock(tempo, markers), startTime = clock.toSeconds(track.regions[0].startBeat);
  const last = track.regions[track.regions.length - 1], duration = clock.toSeconds(last.startBeat + last.lengthBeats) - startTime;
  if (!finite(startTime, 0, 1e9) || !finite(duration, .001, 1e9)) throw new Error("The chord track has invalid timing.");
  const events: MIDIEvent[] = [];
  for (const region of track.regions) for (const note of chordNotes(region, track)) {
    const notePairId = crypto.randomUUID();
    events.push({ timestamp: clock.toSeconds(region.startBeat) - startTime, type: "noteOn", note, channel, velocity: region.velocity, notePairId },
      { timestamp: clock.toSeconds(region.startBeat + region.lengthBeats * .95) - startTime, type: "noteOff", note, channel, velocity: 0, notePairId });
  }
  events.sort((a, b) => a.timestamp - b.timestamp);
  const clip: MIDIClip = { id, name: "Chord track", color, startTime, duration, sourceStart: 0, sourceLength: duration, offset: 0, loopEnabled: false, loopOffset: 0, loopLength: duration, events, ccEvents: [] };
  clip.harmonySource = { chordTrack: structuredClone(track), channel, fingerprint: drumClipFingerprint(clip) };
  return clip;
}
export function harmonyClipIsCurrent(clip: MIDIClip) { return !!clip.harmonySource && clip.harmonySource.fingerprint === drumClipFingerprint(clip); }

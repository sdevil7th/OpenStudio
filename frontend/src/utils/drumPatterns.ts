import type { MIDIClip, MIDIEvent, TempoMarker } from "../store/useDAWStore";
import { musicalWarpClock } from "./audioWarp";
import { sortMIDIEvents } from "./midiNotes";

export const DRUM_STEP_SIZES = { "1/4": 1, "1/8": .5, "1/16": .25, "1/32": .125, "1/8T": 1 / 3, "1/16T": 1 / 6 } as const;
export type DrumStepSize = keyof typeof DRUM_STEP_SIZES;
export const DEFAULT_DRUM_LANES = [
  { note: 36, name: "Kick" }, { note: 38, name: "Snare" }, { note: 42, name: "Closed hat" }, { note: 46, name: "Open hat" },
  { note: 44, name: "Pedal hat" }, { note: 41, name: "Low tom" }, { note: 45, name: "Mid tom" }, { note: 48, name: "High tom" },
  { note: 49, name: "Crash" }, { note: 51, name: "Ride" }, { note: 53, name: "Ride bell" }, { note: 37, name: "Side stick" },
  { note: 39, name: "Clap" }, { note: 54, name: "Tambourine" }, { note: 56, name: "Cowbell" }, { note: 69, name: "Shaker" },
];
export interface DrumPattern {
  id: string; name: string; stepCount: number; stepSize: DrumStepSize; pitchCount: number;
  notes: number[]; laneNames: string[]; mutedRows: boolean[];
  steps: boolean[][]; velocities: number[][]; probabilities: number[][]; gates: number[][];
  swing: number; channel: number; seed: number;
}
export interface StepSequencerState extends DrumPattern { selectedPitch: number; selectedStep: number }
export interface DrumPatternSource { pattern: DrumPattern; repeats: number; fingerprint: string }
export const cloneDrumData = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function createStepSequencer(): StepSequencerState {
  return { id: crypto.randomUUID(), name: "Drum pattern", stepCount: 16, stepSize: "1/16", pitchCount: 16,
    notes: DEFAULT_DRUM_LANES.map(lane => lane.note), laneNames: DEFAULT_DRUM_LANES.map(lane => lane.name), mutedRows: Array<boolean>(16).fill(false),
    steps: Array.from({ length: 16 }, () => Array<boolean>(16).fill(false)),
    velocities: Array.from({ length: 16 }, () => Array<number>(16).fill(100)),
    probabilities: Array.from({ length: 16 }, () => Array<number>(16).fill(100)),
    gates: Array.from({ length: 16 }, () => Array<number>(16).fill(85)),
    swing: 0, channel: 10, seed: 1, selectedPitch: 0, selectedStep: 0 };
}
const integer = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
function matrix<T>(value: unknown, rows: number, columns: number, valid: (v: unknown) => v is T): value is T[][] {
  return Array.isArray(value) && value.length === rows && value.every(row => Array.isArray(row) && row.length === columns && row.every(valid));
}
/** Normalize optional pre-editor fields while preserving the old generic
 * sequencer's descending pitch mapping when an old pattern contains notes. */
export function parseDrumPattern(value: unknown): DrumPattern {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid drum pattern");
  const data = value as Record<string, unknown>, rows = data.pitchCount, count = data.stepCount;
  if (!integer(rows, 1, 32) || !integer(count, 4, 64) || typeof data.stepSize !== "string" || !Object.prototype.hasOwnProperty.call(DRUM_STEP_SIZES, data.stepSize)) throw new Error("Invalid drum pattern dimensions or grid");
  if (!matrix(data.steps, rows, count, (v): v is boolean => typeof v === "boolean") || !matrix(data.velocities, rows, count, (v): v is number => integer(v, 0, 127))) throw new Error("Invalid drum steps or velocities");
  const sourceSteps = data.steps, sourceVelocities = data.velocities;
  const legacy = data.notes === undefined;
  const hasNotes = data.steps.some(row => row.some(Boolean));
  const notes = legacy ? Array.from({ length: rows }, (_, row) => hasNotes ? 60 - Math.floor(rows / 2) + rows - 1 - row : DEFAULT_DRUM_LANES[row]?.note ?? row) : data.notes;
  if (!Array.isArray(notes) || notes.length !== rows || notes.some(note => !integer(note, 0, 127)) || new Set(notes).size !== notes.length) throw new Error("Drum lanes need distinct MIDI input notes");
  const names = data.laneNames ?? notes.map(note => DEFAULT_DRUM_LANES.find(lane => lane.note === note)?.name ?? `MIDI ${note}`);
  const muted = data.mutedRows ?? Array<boolean>(rows).fill(false);
  const probabilities = data.probabilities ?? Array.from({ length: rows }, () => Array<number>(count).fill(100));
  const gates = data.gates ?? Array.from({ length: rows }, () => Array<number>(count).fill(85));
  if (!Array.isArray(names) || names.length !== rows || names.some(name => typeof name !== "string" || !name.trim() || name.length > 80)
    || !Array.isArray(muted) || muted.length !== rows || muted.some(value => typeof value !== "boolean")
    || !matrix(probabilities, rows, count, (v): v is number => integer(v, 0, 100)) || !matrix(gates, rows, count, (v): v is number => integer(v, 1, 100))) throw new Error("Invalid drum lane/step settings");
  const id = data.id ?? crypto.randomUUID(), name = data.name ?? "Drum pattern", swing = data.swing ?? 0, channel = data.channel ?? 10, seed = data.seed ?? 1;
  if (typeof id !== "string" || !id || id.length > 128 || typeof name !== "string" || !name.trim() || name.length > 80
    || !integer(swing, 0, 100) || !integer(channel, 1, 16) || !integer(seed, 1, 2147483647)) throw new Error("Invalid drum pattern properties");
  return { id, name, swing, channel, seed, pitchCount: rows, stepCount: count, stepSize: data.stepSize as DrumStepSize,
    notes: [...notes], laneNames: names as string[], mutedRows: muted as boolean[],
    steps: sourceSteps.map((row, r) => row.map((on, c) => on && sourceVelocities[r][c] !== 0)),
    velocities: sourceVelocities.map(row => row.map(value => Math.max(1, value))), probabilities, gates };
}
export function patternFromSequencer(state: StepSequencerState): DrumPattern { return cloneDrumData(parseDrumPattern(state)); }
export function resizeDrumPattern(pattern: StepSequencerState, count: number): StepSequencerState {
  return { ...pattern, stepCount: count, selectedStep: Math.min(count - 1, pattern.selectedStep),
    steps: pattern.steps.map(row => Array.from({ length: count }, (_, i) => row[i] ?? false)),
    velocities: pattern.velocities.map(row => Array.from({ length: count }, (_, i) => row[i] ?? 100)),
    probabilities: pattern.probabilities.map(row => Array.from({ length: count }, (_, i) => row[i] ?? 100)),
    gates: pattern.gates.map(row => Array.from({ length: count }, (_, i) => row[i] ?? 85)) };
}
function chance(seed: string) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; ++i) { hash ^= seed.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  // Final avalanche avoids closely related cells clustering in the same range.
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x7feb352d); hash ^= hash >>> 15; hash = Math.imul(hash, 0x846ca68b); hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}
export function compileDrumPattern(pattern: DrumPattern, start: number, tempo: number, tempoMarkers: readonly Pick<TempoMarker, "time" | "tempo">[], repeats = 1) {
  const parsed = parseDrumPattern(pattern);
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(tempo) || tempo <= 0 || !integer(repeats, 1, 16)) throw new Error("Invalid pattern insertion time, tempo or repeat count");
  const clock = musicalWarpClock(tempo, tempoMarkers), origin = clock.toBeats(start), step = DRUM_STEP_SIZES[parsed.stepSize];
  const total = parsed.stepCount * repeats, duration = clock.toSeconds(origin + total * step) - start;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1e9) throw new Error("The pattern duration is outside the supported range.");
  const beatAt = (index: number) => index * step + (index < total && index % 2 ? step * .49 * parsed.swing / 100 : 0);
  const events: MIDIEvent[] = [];
  for (let repeat = 0; repeat < repeats; ++repeat) for (let row = 0; row < parsed.pitchCount; ++row) for (let column = 0; column < parsed.stepCount; ++column) {
    if (parsed.mutedRows[row] || !parsed.steps[row][column] || chance(`${parsed.seed}:${repeat}:${row}:${column}`) * 100 >= parsed.probabilities[row][column]) continue;
    const index = repeat * parsed.stepCount + column, beat = beatAt(index), endBeat = beat + (beatAt(index + 1) - beat) * parsed.gates[row][column] / 100;
    const timestamp = Math.max(0, clock.toSeconds(origin + beat) - start), end = Math.min(duration, clock.toSeconds(origin + endBeat) - start);
    events.push({ timestamp, type: "noteOn", note: parsed.notes[row], channel: parsed.channel, velocity: parsed.velocities[row][column] },
      { timestamp: end, type: "noteOff", note: parsed.notes[row], channel: parsed.channel, velocity: 0 });
  }
  return { events: sortMIDIEvents(events), duration };
}
export function drumClipFingerprint(clip: MIDIClip): string {
  return JSON.stringify([clip.duration, clip.offset ?? 0, clip.sourceStart ?? 0, clip.sourceLength ?? 0, clip.loopEnabled ?? false,
    clip.loopOffset ?? 0, clip.loopLength ?? 0, clip.events, clip.ccEvents ?? [], clip.muted ?? false]);
}
export function drumClipIsCurrent(clip: MIDIClip): boolean { return !!clip.drumPattern && drumClipFingerprint(clip) === clip.drumPattern.fingerprint; }
export function createDrumMIDIClip(pattern: DrumPattern, trackColor: string, start: number, tempo: number, tempoMarkers: readonly Pick<TempoMarker, "time" | "tempo">[], repeats = 1, id: string = crypto.randomUUID()): MIDIClip {
  const { events, duration } = compileDrumPattern(pattern, start, tempo, tempoMarkers, repeats);
  const clip: MIDIClip = { id, name: pattern.name, startTime: start, duration, offset: 0, sourceStart: 0, sourceLength: duration,
    loopEnabled: true, loopOffset: 0, loopLength: duration, events, ccEvents: [], color: trackColor };
  clip.drumPattern = { pattern: patternFromSequencer({ ...pattern, selectedPitch: 0, selectedStep: 0 }), repeats, fingerprint: drumClipFingerprint(clip) };
  return clip;
}

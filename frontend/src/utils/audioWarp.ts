import type { AudioClip, TempoMarker } from "../store/useDAWStore";
import { getClipPlaybackGainEnvelope, interpolateClipGain, sampleGain } from "./clipCrossfades";
import { fadeCurve } from "./fadeUtils";

export interface WarpMarker { id: string; source: number; target: number }
export interface AudioWarpState { original: AudioClip; markers: WarpMarker[]; renderedFile: string; fingerprint: string }
export interface TimingGroove { id: string; name: string; gridBeats: number; offsets: number[]; velocities?: (number | null)[] }
export interface AudioWarpRequest { mode: "analyze" | "render"; filePath: string; offset: number; duration: number; sensitivity?: number; minGap?: number; markers?: WarpMarker[] }
export interface AudioWarpResult { success: boolean; error?: string; cancelled?: boolean; filePath?: string; duration?: number; sampleRate?: number; transients?: number[]; identity?: boolean }
export const cloneWarpData = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function identityWarp(duration: number): WarpMarker[] {
  return [{ id: crypto.randomUUID(), source: 0, target: 0 }, { id: crypto.randomUUID(), source: duration, target: duration }];
}
export function validateWarpMap(markers: readonly WarpMarker[], duration: number, rate = 48000): string | null {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600) return "Warp editing supports source windows up to 600 seconds.";
  if (markers.length < 2 || markers.length > 1024) return "A warp map needs 2–1024 markers.";
  if (markers[0].source !== 0 || markers[0].target !== 0 || Math.abs(markers[markers.length - 1].source - duration) > 0.5 / rate)
    return "Keep the first marker at zero and the last source marker at the source end.";
  const ids = new Set<string>();
  for (let i = 0; i < markers.length; ++i) {
    const marker = markers[i];
    if (typeof marker.id !== "string" || !marker.id || marker.id.length > 128 || ids.has(marker.id) || !Number.isFinite(marker.source) || !Number.isFinite(marker.target) || marker.source < 0 || marker.target < 0 || marker.target > 600)
      return "Marker IDs and times must be valid and unique.";
    ids.add(marker.id);
    if (!i) continue;
    const input = marker.source - markers[i - 1].source, output = marker.target - markers[i - 1].target;
    if (input < 1 / rate - 1e-12 || output < 1 / rate - 1e-12 || output / input < 0.125 - 1e-9 || output / input > 8 + 1e-9)
      return "Keep markers ordered and at least one sample apart, with segment lengths between 1/8× and 8×.";
  }
  return null;
}
export function mapWarpTime(markers: readonly WarpMarker[], source: number): number {
  if (markers.length < 2) return source;
  let i = 1;
  while (i < markers.length - 1 && markers[i].source < source) i++;
  const left = markers[i - 1], right = markers[i];
  return left.target + (source - left.source) * (right.target - left.target) / Math.max(1e-12, right.source - left.source);
}

/** Piecewise-constant quarter-note clock matching the host's tempo markers. */
export function musicalWarpClock(baseTempo: number, markers: readonly Pick<TempoMarker, "time" | "tempo">[]) {
  const changes = [{ time: 0, tempo: baseTempo }, ...markers].filter(marker => Number.isFinite(marker.time) && marker.time >= 0 && Number.isFinite(marker.tempo) && marker.tempo > 0)
    .sort((a, b) => a.time - b.time);
  const toBeats = (time: number) => {
    let beats = 0, previous = 0, tempo = baseTempo;
    for (const change of changes) {
      if (change.time > time) break;
      beats += (change.time - previous) * tempo / 60; previous = change.time; tempo = change.tempo;
    }
    return beats + (time - previous) * tempo / 60;
  };
  const toSeconds = (beats: number) => {
    let previousTime = 0, previousBeat = 0, tempo = baseTempo;
    for (const change of changes) {
      const atBeat = previousBeat + (change.time - previousTime) * tempo / 60;
      if (atBeat > beats) break;
      previousBeat = atBeat; previousTime = change.time; tempo = change.tempo;
    }
    return previousTime + (beats - previousBeat) * 60 / tempo;
  };
  return { toBeats, toSeconds };
}

export function grooveGridTarget(beat: number, step: number, swing: number, groove?: TimingGroove) {
  const slot = Math.round(beat / step);
  const index = groove ? ((slot % groove.offsets.length) + groove.offsets.length) % groove.offsets.length : 0;
  const offset = Math.max(-step * .49, Math.min(step * .49,
    (groove?.offsets[index] ?? 0) + (Math.abs(slot) % 2 ? Math.max(0, Math.min(1, swing)) * step * .49 : 0)));
  return { slot, index, beat: Math.max(0, slot * step + offset) };
}
export function quantizeWarpMarkers(markers: readonly WarpMarker[], start: number, clock: ReturnType<typeof musicalWarpClock>, grid: number, strength: number, swing: number, groove?: TimingGroove, rate = 48000): WarpMarker[] {
  const step = groove?.gridBeats ?? grid;
  if (!Number.isFinite(step) || step <= 0) return cloneWarpData([...markers]);
  const amount = Math.max(0, Math.min(1, strength));
  if (amount === 0) return cloneWarpData([...markers]);
  const desired = markers.map((marker, i) => {
    if (!i || i === markers.length - 1) return { ...marker };
    const target = grooveGridTarget(clock.toBeats(start + marker.target), step, swing, groove);
    const desired = clock.toSeconds(target.beat) - start;
    return { ...marker, target: marker.target + (desired - marker.target) * amount };
  });
  const minimum = Array<number>(markers.length).fill(0), maximum = [...minimum];
  for (let i = markers.length - 2; i >= 0; --i) {
    const span = markers[i + 1].source - markers[i].source;
    minimum[i] = minimum[i + 1] + Math.max(1 / rate, span * 0.125);
    maximum[i] = maximum[i + 1] + span * 8;
  }
  for (let i = 1; i < desired.length - 1; ++i) {
    const span = markers[i].source - markers[i - 1].source, end = markers[markers.length - 1].target;
    const lower = Math.max(desired[i - 1].target + Math.max(1 / rate, span * 0.125), end - maximum[i]);
    const upper = Math.min(desired[i - 1].target + span * 8, end - minimum[i]);
    desired[i].target = Math.max(lower, Math.min(upper, desired[i].target));
  }
  return desired;
}
export function captureTimingGroove(name: string, markers: readonly WarpMarker[], start: number, clock: ReturnType<typeof musicalWarpClock>, grid: number, steps: number): TimingGroove {
  const count = Math.max(2, Math.min(64, Math.round(steps))), sums = Array<number>(count).fill(0), hits = Array<number>(count).fill(0);
  for (const marker of markers.slice(1, -1)) {
    const beat = clock.toBeats(start + marker.target), slot = Math.round(beat / grid), index = ((slot % count) + count) % count;
    sums[index] += Math.max(-0.49 * grid, Math.min(0.49 * grid, beat - slot * grid)); hits[index]++;
  }
  return { id: crypto.randomUUID(), name: name.trim().slice(0, 80) || "Timing groove", gridBeats: grid, offsets: sums.map((sum, i) => hits[i] ? sum / hits[i] : 0) };
}
export function validTimingGroove(value: unknown): value is TimingGroove {
  const groove = value as TimingGroove | undefined;
  return !!groove && typeof groove.id === "string" && !!groove.id && groove.id.length <= 128 && typeof groove.name === "string" && groove.name.length <= 80
    && Number.isFinite(groove.gridBeats) && groove.gridBeats >= 1 / 32 && groove.gridBeats <= 4 && Array.isArray(groove.offsets)
    && groove.offsets.length >= 2 && groove.offsets.length <= 64 && groove.offsets.every(value => Number.isFinite(value) && Math.abs(value) <= groove.gridBeats * 0.49 + 1e-9)
    && (groove.velocities === undefined || (Array.isArray(groove.velocities) && groove.velocities.length === groove.offsets.length
      && groove.velocities.every(value => value === null || (Number.isInteger(value) && value >= 1 && value <= 127))));
}

export function warpFingerprint(clip: AudioClip): string {
  return JSON.stringify([clip.filePath, clip.offset, clip.duration, clip.fadeIn, clip.fadeOut, clip.fadeInShape ?? 0, clip.fadeOutShape ?? 0,
    clip.gainEnvelope ?? [], clip.crossfadeLayers ?? [], clip.playbackRate ?? 1, clip.pitchSemitones ?? 0,
    clip.pitchCorrectionSourceFilePath ?? "", clip.pitchCorrectionSourceOffset ?? 0]);
}
export function warpIsCurrent(clip: AudioClip): boolean { return !!clip.warp && clip.filePath === clip.warp.renderedFile && warpFingerprint(clip) === clip.warp.fingerprint; }
export function audioWarpSource(clip: AudioClip, useCurrent = false): AudioClip {
  const { warp: _warp, ...source } = cloneWarpData(!useCurrent && clip.warp ? clip.warp.original : clip);
  return source;
}
export function createWarpedClip(live: AudioClip, original: AudioClip, markers: WarpMarker[], result: AudioWarpResult): AudioClip {
  const map = (time: number) => mapWarpTime(markers, time);
  const duration = result.duration!, envelope = getClipPlaybackGainEnvelope(original);
  const fadeIn = Math.min(original.duration, Math.max(0, original.fadeIn)), fadeOut = Math.min(original.duration, Math.max(0, original.fadeOut));
  const knots = [0, original.duration, fadeIn, original.duration - fadeOut, ...markers.map(marker => marker.source), ...envelope.map(point => point.time)].filter(time => time >= 0 && time <= original.duration);
  const points = sampleGain(time => interpolateClipGain(envelope, time)
    * (fadeIn ? fadeCurve(time / fadeIn, original.fadeInShape ?? 0) : 1)
    * (fadeOut ? fadeCurve((original.duration - time) / fadeOut, original.fadeOutShape ?? 0) : 1), knots).map(point => ({ time: map(point.time), gain: point.gain }));
  const output: AudioClip = { ...cloneWarpData(live), filePath: result.filePath!, offset: 0, duration, sourceLength: duration,
    sampleRate: result.sampleRate, originalFilePath: original.filePath, playbackRate: 1, pitchSemitones: 0,
    pitchCorrectionSourceFilePath: undefined, pitchCorrectionSourceOffset: undefined, fadeIn: 0, fadeOut: 0, gainEnvelope: points, crossfadeLayers: undefined, warp: undefined };
  const { warp: _prior, ...source } = cloneWarpData(original);
  output.warp = { original: source, markers: cloneWarpData(markers), renderedFile: result.filePath!, fingerprint: warpFingerprint(output) };
  return output;
}

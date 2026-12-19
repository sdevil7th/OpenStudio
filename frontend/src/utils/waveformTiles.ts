import type { WaveformPeak } from "../services/NativeBridge";
import { joinWaveformData, type WaveformData } from "./waveformData";

export const WAVEFORM_TILE_PEAKS = 4096;
export interface WaveformTileRequest {
  key: string;
  filePath: string;
  samplesPerPixel: number;
  startSample: number;
  numPixels: number;
  sourceRangeStartSample: number;
  sourceRangeEndSample: number;
}

/** Fixed source tiles, cropped to clip bounds, are shared by prefetch and drawing. */
export function planWaveformTiles(
  filePath: string,
  samplesPerPixel: number,
  firstSample: number,
  endSample: number,
  sourceStart = 0,
  sourceEnd = -1,
): WaveformTileRequest[] {
  if (!filePath || ![samplesPerPixel, firstSample, endSample, sourceStart, sourceEnd].every(Number.isFinite)
    || !Number.isInteger(samplesPerPixel) || samplesPerPixel < 1 || firstSample < 0
    || endSample <= firstSample || sourceStart < 0 || (sourceEnd >= 0 && sourceEnd <= sourceStart)) return [];
  const tileSamples = WAVEFORM_TILE_PEAKS * samplesPerPixel;
  const first = Math.max(firstSample, sourceStart);
  const last = sourceEnd >= 0 ? Math.min(endSample, sourceEnd) : endSample;
  if (last <= first) return [];
  const requests: WaveformTileRequest[] = [];
  // A viewport must not produce an unbounded request burst at extreme geometry.
  for (let tileStart = Math.floor(first / tileSamples) * tileSamples;
    tileStart < last && requests.length < 16; tileStart += tileSamples) {
    // Keep the source peak grid and exact edge bounds, but never request the
    // potentially thousands of silent bins before a short trimmed clip. Crop
    // against the clip, not the viewport, so a pan reuses the same cache key.
    const startSample = Math.max(tileStart, Math.floor(sourceStart / samplesPerPixel) * samplesPerPixel);
    const rangeStart = sourceStart > startSample ? Math.round(sourceStart) : 0;
    const rangeEnd = sourceEnd >= 0 && sourceEnd < tileStart + tileSamples ? Math.round(sourceEnd) : -1;
    const end = rangeEnd >= 0 ? rangeEnd : tileStart + tileSamples;
    const numPixels = Math.ceil((end - startSample) / samplesPerPixel);
    if (numPixels < 1) continue;
    const suffix = rangeStart > 0 || rangeEnd >= 0 ? `|bounds:${rangeStart}:${rangeEnd}` : "";
    requests.push({
      key: `${filePath}-${samplesPerPixel}-${startSample}${suffix}`,
      filePath, samplesPerPixel, startSample, numPixels,
      sourceRangeStartSample: rangeStart, sourceRangeEndSample: rangeEnd,
    });
  }
  return requests;
}

const windowParts = new WeakMap<WaveformData, { keys: string[]; parts: WaveformData[] }>();

/** Drop windows as soon as any backing tile is invalidated or evicted. */
export function pruneWaveformWindows(sourceCache: ReadonlyMap<string, WaveformData>, windows: Map<string, WaveformData>) {
  for (const [key, data] of windows) {
    const source = windowParts.get(data);
    if (!source || source.keys.some((id, i) => sourceCache.get(id) !== source.parts[i])) windows.delete(key);
  }
}

/** Unrelated tile arrivals do not invalidate already assembled visible windows. */
export function readWaveformTileWindow(requests: readonly WaveformTileRequest[],
  sourceCache: ReadonlyMap<string, WaveformPeak[]>, windows: Map<string, WaveformPeak[]>): WaveformPeak[] | undefined;
export function readWaveformTileWindow(requests: readonly WaveformTileRequest[],
  sourceCache: ReadonlyMap<string, WaveformData>, windows: Map<string, WaveformData>): WaveformData | undefined;
export function readWaveformTileWindow(
  requests: readonly WaveformTileRequest[],
  sourceCache: ReadonlyMap<string, WaveformData>,
  windows: Map<string, WaveformData>,
): WaveformData | undefined {
  if (requests.length === 0) return undefined;
  const parts = requests.map((request) => sourceCache.get(request.key));
  if (parts.some((part) => !part)) return undefined;
  if (parts.length === 1) return parts[0];
  const key = requests.map((request) => request.key).join("\n");
  let combined = windows.get(key);
  const previous = combined && windowParts.get(combined);
  if (!combined || !previous || parts.some((part, i) => part !== previous.parts[i])) {
    combined = joinWaveformData(parts as WaveformData[]);
    if (windows.size >= 64) windows.delete(windows.keys().next().value!);
    windows.set(key, combined);
    windowParts.set(combined, { keys: requests.map(request => request.key), parts: parts as WaveformData[] });
  }
  return combined;
}

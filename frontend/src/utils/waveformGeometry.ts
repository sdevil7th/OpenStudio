import type { AudioClip } from "../store/useDAWStore";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "./clipCrossfades";
import { fadeCurve } from "./fadeUtils";
import { waveformChannels, type WaveformData } from "./waveformData";

/** X advances uniformly in each half of a waveform polygon. Retain only Y:
 * half the numeric storage of interleaved XY, without reducing precision or
 * moving the same allocation into an unmeasured ArrayBuffer/native path. */
export interface WaveformPolygon {
  start: number;
  end: number;
  count: number;
  ys: number[];
}

// Return validity instead of a boxed float for every sample. Scalar extrema
// remain on one reader, and joined-tile location is reused until a boundary.
class PeakRangeReader {
  minimum = 0;
  maximum = 0;
  hasMinimum = false;
  hasMaximum = false;
  private leaf?: WaveformData;
  private first = 0;
  private last = 0;
  constructor(private readonly source: WaveformData) {}

  private locate(data: WaveformData, index: number, first = 0): void {
    if (Array.isArray(data) || data.kind === "packed") {
      this.leaf = data; this.first = first; this.last = first + data.length;
      return;
    }
    let lo = 0, hi = data.ends.length - 1;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (index < data.ends[mid]) hi = mid; else lo = mid + 1; }
    const offset = lo ? data.ends[lo - 1] : 0;
    this.locate(data.parts[lo], index - offset, first + offset);
  }

  read(index: number, end: number, channel: number): void {
    this.hasMinimum = false; this.hasMaximum = false;
    if (index < 0 || index >= this.source.length) return;
    for (let bin = index; bin < Math.min(this.source.length, end); bin++) {
      if (!this.leaf || bin < this.first || bin >= this.last) this.locate(this.source, bin);
      const leaf = this.leaf!, offset = bin - this.first;
      let minimum: number | undefined, maximum: number | undefined;
      if (Array.isArray(leaf)) {
        const peak = leaf[offset]?.channels[channel]; minimum = peak?.min; maximum = peak?.max;
      } else if (leaf.kind === "packed" && channel < leaf.channels) {
        const base = (offset * leaf.channels + channel) * 2;
        minimum = leaf.samples[base]; maximum = leaf.samples[base + 1];
      }
      if (bin === index) {
        this.hasMinimum = minimum !== undefined; this.hasMaximum = maximum !== undefined;
        if (this.hasMinimum) this.minimum = minimum!;
        if (this.hasMaximum) this.maximum = maximum!;
      } else {
        if (this.hasMinimum && minimum !== undefined) this.minimum = Math.min(this.minimum, minimum);
        if (this.hasMaximum && maximum !== undefined) this.maximum = Math.max(this.maximum, maximum);
      }
    }
  }
}

interface GeometryOptions {
  clip: AudioClip; width: number; clipHeight: number; trackWaveformZoom: number;
  pixelsPerSecond: number; fileSR: number; cacheSpp: number; alignedStartSample: number;
  peakScale: number; waveformData: WaveformData; verticalOffset: number;
  visibleStartPx: number; visibleEndPx: number;
}

export function buildWaveformGeometry(options: GeometryOptions): WaveformPolygon[] {
  const { clip, width, clipHeight, trackWaveformZoom, pixelsPerSecond, fileSR,
    cacheSpp, alignedStartSample, peakScale, waveformData, verticalOffset, visibleStartPx, visibleEndPx } = options;
  if (!waveformData.length) return [];
  const startInData = ((clip.offset || 0) * fileSR - alignedStartSample) / cacheSpp;
  const available = Math.max(0, waveformData.length - Math.max(0, startInData));
  const dataStart = startInData < 0 ? Math.ceil(-startInData / peakScale) : 0;
  const end = Math.min(Math.ceil(width), dataStart + Math.ceil(available / peakScale), visibleEndPx);
  const start = visibleStartPx, count = Math.ceil(end - start);
  if (count <= 0) return [];
  const channels = waveformChannels(waveformData) || 1;
  const channelHeight = Math.max(8, clipHeight - 10) / channels;
  const halfHeight = channelHeight / 2 - 2;
  const gain = (clip.volumeDB <= -60 ? 0 : Math.pow(10, clip.volumeDB / 20)) * trackWaveformZoom;
  const envelope = getClipPlaybackGainEnvelope(clip), reader = new PeakRangeReader(waveformData);
  const pixelGain = (x: number) => {
    const time = x / pixelsPerSecond;
    let fade = 1;
    if (clip.fadeIn > 0 && time < clip.fadeIn) fade *= fadeCurve(time / clip.fadeIn, clip.fadeInShape ?? 0);
    if (clip.fadeOut > 0 && time > clip.duration - clip.fadeOut) fade *= fadeCurve((clip.duration - time) / clip.fadeOut, clip.fadeOutShape ?? 0);
    return gain * fade * interpolateClipGain(envelope, time);
  };
  const result: WaveformPolygon[] = [];
  for (let channel = 0; channel < channels; channel++) {
    const ys = new Array<number>(count * 2).fill(NaN);
    const center = 5 + channel * channelHeight + channelHeight / 2 + verticalOffset * halfHeight;
    let points = 0;
    for (let i = 0; i < count; i++) {
      const x = start + i;
      reader.read(Math.floor(startInData + x * peakScale), Math.ceil(startInData + (x + 1) * peakScale), channel);
      const multiplier = pixelGain(x);
      if (reader.hasMaximum) { ys[i] = center - Math.max(-1, Math.min(1, reader.maximum * multiplier)) * halfHeight; points++; }
      // Normal integer viewport bounds share the same source bin/gain for both
      // halves. Preserve the old independent grids for fractional bounds too.
      if (Number.isInteger(end - start) && reader.hasMinimum) {
        ys[count * 2 - 1 - i] = center - Math.max(-1, Math.min(1, reader.minimum * multiplier)) * halfHeight; points++;
      }
    }
    if (!Number.isInteger(end - start)) for (let i = 0; i < count; i++) {
      const x = end - 1 - i;
      // The previous descending loop stops at start, even for partial pixels.
      if (x < start) break;
      reader.read(Math.floor(startInData + x * peakScale), Math.ceil(startInData + (x + 1) * peakScale), channel);
      if (reader.hasMinimum) { ys[count + i] = center - Math.max(-1, Math.min(1, reader.minimum * pixelGain(x))) * halfHeight; points++; }
    }
    if (points) result.push({ start, end, count, ys });
  }
  return result;
}

export function traceWaveformPolygon(context: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void }, polygon: WaveformPolygon): void {
  let first = true;
  for (let i = 0; i < polygon.ys.length; i++) {
    const y = polygon.ys[i];
    if (Number.isNaN(y)) continue; // Canvas likewise ignores non-finite vertices.
    const x = i < polygon.count ? polygon.start + i : polygon.end - 1 - (i - polygon.count);
    if (first) { context.moveTo(x, y); first = false; } else context.lineTo(x, y);
  }
}

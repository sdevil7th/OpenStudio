import type { WaveformPeak } from "../services/NativeBridge";

/** Timeline-only packed storage. Other bridge consumers retain their existing
 * object arrays. Joined views reference tiles rather than copying their payload. */
export interface PackedWaveformData {
  readonly kind: "packed";
  readonly length: number;
  readonly channels: number;
  readonly samples: Float32Array;
}
interface JoinedWaveformData {
  readonly kind: "joined";
  readonly length: number;
  readonly parts: readonly WaveformData[];
  readonly ends: readonly number[];
}
export type WaveformData = WaveformPeak[] | PackedWaveformData | JoinedWaveformData;

export function waveformChannels(data: WaveformData): number {
  if (Array.isArray(data)) return data[0]?.channels.length ?? 0;
  if (data.kind === "packed") return data.channels;
  for (const part of data.parts) if (part.length) return waveformChannels(part);
  return 0;
}

export function waveformValue(data: WaveformData, index: number, channel: number, maximum: boolean): number | undefined {
  if (index < 0 || index >= data.length || channel < 0) return undefined;
  if (Array.isArray(data)) return maximum ? data[index]?.channels[channel]?.max : data[index]?.channels[channel]?.min;
  if (data.kind === "packed") {
    if (channel >= data.channels) return undefined;
    return data.samples[(index * data.channels + channel) * 2 + (maximum ? 1 : 0)];
  }
  let lo = 0, hi = data.ends.length - 1;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (index < data.ends[mid]) hi = mid; else lo = mid + 1; }
  return waveformValue(data.parts[lo], index - (lo ? data.ends[lo - 1] : 0), channel, maximum);
}

export function joinWaveformData(parts: WaveformData[]): WaveformData {
  if (parts.every(Array.isArray)) return (parts as WaveformPeak[][]).flat();
  let length = 0;
  const ends = parts.map(part => (length += part.length));
  return { kind: "joined", length, parts, ends };
}

export function waveformStorageBytes(data: WaveformData): number {
  if (Array.isArray(data)) return data.length * (64 + (data[0]?.channels.length ?? 1) * 32);
  if (data.kind === "packed") return data.samples.buffer.byteLength + 192;
  return data.parts.reduce((bytes, part) => bytes + waveformStorageBytes(part), 64 + data.parts.length * 16);
}

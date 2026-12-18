import { waveformStorageBytes, type WaveformData } from "./waveformData";

export const WAVEFORM_CACHE_BUDGET = 32 * 1024 * 1024;
// Packed tiles count their complete backing buffer plus metadata. Legacy tiles
// include estimated peak/channel objects and arrays. Not a browser heap limit.
export const waveformPayloadBytes = waveformStorageBytes;

/** Recency metadata stays outside immutable React cache snapshots. Reading an
 * existing tile counts as use; insertion order alone is not an LRU policy. */
export class WaveformCacheRetention {
  private access = new Map<string, number>();
  private serial = 0;

  touch(key: string): void { this.access.set(key, ++this.serial); }
  clear(): void { this.access.clear(); this.serial = 0; }

  trim(cache: Map<string, WaveformData>, budget = WAVEFORM_CACHE_BUDGET): void {
    for (const key of this.access.keys()) if (!cache.has(key)) this.access.delete(key);
    let bytes = 0;
    for (const peaks of cache.values()) bytes += waveformPayloadBytes(peaks);
    if (bytes <= budget) return;
    const oldestFirst = [...cache.keys()].sort((a,b) => (this.access.get(a) ?? 0) - (this.access.get(b) ?? 0));
    for (const key of oldestFirst) {
      if (bytes <= budget) break;
      bytes -= waveformPayloadBytes(cache.get(key)!);
      cache.delete(key); this.access.delete(key);
    }
  }
}

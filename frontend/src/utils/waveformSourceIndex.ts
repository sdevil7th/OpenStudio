import type { WaveformData } from "./waveformData";

/** Index only the currently retained tiles. A cache replacement/eviction builds
 * a new index; lookup never visits other sources or retains retired payloads. */
export function indexWaveformSources(cache: ReadonlyMap<string, WaveformData>,
  sources = new Map<string, Array<readonly [string, WaveformData]>>()) {
  sources.clear();
  for (const entry of cache) {
    const match = /^(.*)-\d+-\d+(?:\|bounds:\d+:-?\d+)?$/.exec(entry[0]);
    if (!match) continue;
    const entries = sources.get(match[1]);
    if (entries) entries.push(entry);
    else sources.set(match[1], [entry]);
  }
  return sources;
}

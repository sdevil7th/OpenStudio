import type { WaveformData } from "./waveformData";
import { indexWaveformSources } from "./waveformSourceIndex";

/** One owner for transient peak data. React/Konva may retain an older event
 * handler or hook for another commit; it must not own an immutable snapshot of
 * every buffer in a retired document. All such views see these same maps. */
export class WaveformCacheStore {
  readonly cache = new Map<string, WaveformData>();
  readonly sources = new Map<string, Array<readonly [string, WaveformData]>>();

  replace(next: ReadonlyMap<string, WaveformData>): void {
    if (next === this.cache) return;
    this.cache.clear();
    for (const [key, data] of next) this.cache.set(key, data);
    indexWaveformSources(this.cache, this.sources);
  }

  clear(): void { this.cache.clear(); this.sources.clear(); }

  // Create the persistent callback outside the component's render scope, so
  // its closure cannot retain unrelated document data from that render.
  publisher(notify: () => void): (next: ReadonlyMap<string, WaveformData>) => void {
    return next => { this.replace(next); notify(); };
  }
}

import { describe, expect, it } from "vitest";
import { indexWaveformSources } from "../utils/waveformSourceIndex";
import { planWaveformTiles } from "../utils/waveformTiles";
import type { WaveformPeak } from "../services/NativeBridge";

describe("waveform source lookup", () => {
  it("separates similar paths and keeps trimmed and untrimmed resolutions", () => {
    const paths = ["C:/media/take-512-0.wav", "C:/media/take-512-0.wav-extra", "C:/media/β-12.wav"];
    const cache = new Map<string, WaveformPeak[]>();
    for (const file of paths) for (const spp of [256, 512]) {
      for (const tile of planWaveformTiles(file, spp, 0, 3_000_000, 17, 2_900_000)) {
        cache.set(tile.key, [{ channels: [{ min: -.5, max: .6 }] }]);
      }
    }
    const indexed = indexWaveformSources(cache);
    expect([...indexed.keys()]).toEqual(paths);
    for (const file of paths) {
      const entries = indexed.get(file)!;
      expect(entries).toHaveLength(5);
      for (const [key, data] of entries) expect(data).toBe(cache.get(key));
    }
  });

  it("does not carry retired payloads into replacement or empty caches", () => {
    const key = "take.wav-512-0|bounds:0:96000";
    const old: WaveformPeak[] = [{ channels: [{ min: -1, max: 1 }] }];
    const replacement: WaveformPeak[] = [{ channels: [{ min: 0, max: 0 }] }];
    expect(indexWaveformSources(new Map([[key, old]])).get("take.wav")![0][1]).toBe(old);
    expect(indexWaveformSources(new Map([[key, replacement]])).get("take.wav")![0][1]).toBe(replacement);
    expect(indexWaveformSources(new Map()).size).toBe(0);
  });
});

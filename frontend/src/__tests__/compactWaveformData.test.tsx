import { describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactElement } from "react";
import { ReferenceTimelineWaveform } from "./fixtures/waveformGeometryReference";
import { planClipCrossfades } from "../utils/clipCrossfades";
import { buildWaveformGeometry } from "../utils/waveformGeometry";
import { TimelineWaveform } from "../components/TimelineWaveform";
import type { WaveformPeak } from "../services/NativeBridge";
import { joinWaveformData, waveformChannels, waveformStorageBytes, waveformValue, type PackedWaveformData, type WaveformData } from "../utils/waveformData";
import { planWaveformTiles, pruneWaveformWindows, readWaveformTileWindow } from "../utils/waveformTiles";
import { WaveformCacheRetention } from "../utils/waveformCacheRetention";
import { buildScrollbarOverview } from "../utils/scrollbarOverview";
import { indexWaveformSources } from "../utils/waveformSourceIndex";
import type { Track } from "../store/useDAWStore";
import { WaveformCacheStore } from "../utils/waveformCacheStore";

vi.mock("react-konva", () => ({ Line: "line", Shape: "shape", Text: "text" }));

const pack = (peaks: WaveformPeak[]): PackedWaveformData => ({ kind: "packed", length: peaks.length,
  channels: peaks[0]?.channels.length ?? 0,
  samples: new Float32Array(peaks.flatMap(p => p.channels.flatMap(c => [c.min, c.max]))) });
const peaks: WaveformPeak[] = Array.from({ length: 600 }, (_, i) => ({ channels: [
  { min: -Math.fround((i % 7 + 1) / 10), max: Math.fround((i % 9 + 1) / 10) },
  { min: -0.25, max: 0.5 }] }));
type Props = ComponentProps<typeof TimelineWaveform>;
type Shape = ReactElement<{ points: number[]; sceneFunc: (context: unknown) => void }>;
const render = (props: Props): Shape[] => (TimelineWaveform as unknown as {
  type: (props: Props) => ReactElement<{ children: Shape[] }>;
}).type(props).props.children;
const reference = (props: Props): Shape[] => (ReferenceTimelineWaveform as unknown as {
  type: (props: Props) => ReactElement<{ children: Shape[] }>;
}).type(props).props.children;
const geometry = (shapes: Shape[]) => (Array.isArray(shapes) ? shapes : []).map(shape => {
  if (shape.props.points) return shape.props.points;
  const points: number[] = [];
  const vertex = (x: number, y: number) => points.push(x, y);
  shape.props.sceneFunc({ beginPath() {}, moveTo: vertex, lineTo: vertex, closePath() {}, fillStrokeShape() {} });
  return points;
});
const props: Props = {
  clip: { id: "test", name: "Test", filePath: "test.wav", color: "#4361ee", startTime: 3, duration: 4,
    offset: 2, volumeDB: -6, fadeIn: 1, fadeOut: 1, gainEnvelope: [{time: 0, gain: 1}, {time: 4, gain: 0.5}] },
  width: 400, clipHeight: 90, trackColor: "#4361ee", trackWaveformZoom: 1, pixelsPerSecond: 100,
  fileSR: 44100, cacheSpp: 441, alignedStartSample: 44100, peakScale: 1,
  waveformScaleView: { verticalOffset: 0, spectrogramDbFloor: -60, spectrogramScale: 1 },
  visibleStartPx: 0, visibleEndPx: 400, isSpectral: false,
};

describe("compact timeline waveforms", () => {
  it("releases retired payloads from old cache/index views and refreshes subsequent publications", () => {
    const store = new WaveformCacheStore(), notify = vi.fn(), publish = store.publisher(notify);
    const cacheView = store.cache, sourceView = store.sources, data = pack(peaks);
    const key = "test.wav-441-44100";
    publish(new Map([[key, data]]));
    expect(cacheView.get(key)).toBe(data);
    expect(sourceView.get("test.wav")![0][1]).toBe(data);
    publish(new Map());
    expect(cacheView.size).toBe(0);
    expect(sourceView.size).toBe(0);
    expect(notify).toHaveBeenCalledTimes(2);
    const replacement = pack(peaks.slice(0, 2));
    publish(new Map([[key, replacement]]));
    expect(store.cache).toBe(cacheView);
    expect(store.sources).toBe(sourceView);
    expect(cacheView.get(key)).toBe(replacement);
    expect(sourceView.get("test.wav")![0][1]).toBe(replacement);
    store.clear();
    expect(cacheView.size).toBe(0);
    expect(sourceView.size).toBe(0);
  });
  it("reads mixed joined tiles in order without copying backing data or inventing missing channels", () => {
    const first = pack(peaks.slice(0, 100)), last = pack(peaks.slice(200));
    const joined = joinWaveformData([first, pack([]), peaks.slice(100, 200), last]);
    expect(waveformChannels(joined)).toBe(2);
    expect(joined.length).toBe(peaks.length);
    for (let i = 0; i < peaks.length; i++) for (let ch = 0; ch < 2; ch++) {
      expect(waveformValue(joined, i, ch, false)).toBe(peaks[i].channels[ch].min);
      expect(waveformValue(joined, i, ch, true)).toBe(peaks[i].channels[ch].max);
    }
    first.samples[0] = -0.75; // A view, not a duplicate payload.
    expect(waveformValue(joined, 0, 0, false)).toBe(-0.75);
    for (const [i, ch] of [[-1, 0], [600, 0], [0, 2], [0, -1]])
      expect(waveformValue(joined, i, ch, true)).toBeUndefined();
    expect(waveformValue(joinWaveformData([]), 0, 0, true)).toBeUndefined();
  });

  it("accounts for full backing buffers and drops joined windows after source eviction/replacement", () => {
    const first = pack(peaks), second = pack(peaks);
    const slice = { ...first, length: 1, samples: first.samples.subarray(0, 4) };
    expect(waveformStorageBytes(slice)).toBe(first.samples.buffer.byteLength + 192);
    const requests = planWaveformTiles("test.wav", 1, 4000, 5000);
    const source = new Map<string, WaveformData>([[requests[0].key, first], [requests[1].key, second]]);
    const windows = new Map<string, WaveformData>(), policy = new WaveformCacheRetention();
    const joined = readWaveformTileWindow(requests, source, windows)!;
    expect(readWaveformTileWindow(requests, source, windows)).toBe(joined);
    source.set(requests[0].key, pack(peaks.slice(0, 20)));
    pruneWaveformWindows(source, windows);
    expect(windows.size).toBe(0);
    expect(readWaveformTileWindow(requests, source, windows)).not.toBe(joined);
    policy.touch(requests[1].key);
    policy.trim(source, waveformStorageBytes(second));
    expect([...source.keys()]).toEqual([requests[1].key]);
    pruneWaveformWindows(source, windows);
    expect(windows.size).toBe(0);
    expect(readWaveformTileWindow(requests, source, windows)).toBeUndefined();
  });

  it("matches exact stereo drawing geometry across source rates, zoom, trimming, fades and gain", () => {
    const variants = [pack(peaks), joinWaveformData([pack(peaks.slice(0, 200)), pack(peaks.slice(200))])];
    for (const fileSR of [44100, 48000, 96000]) for (const peakScale of [0.37, 1, 3.7])
      for (const alignedStartSample of [fileSR, fileSR * 3]) {
        const options = { ...props, fileSR, peakScale, alignedStartSample, visibleStartPx: 17, visibleEndPx: 299 };
        const expected = geometry(reference({ ...options, waveformData: peaks }));
        for (const waveformData of variants) {
          const actual = render({ ...options, waveformData });
          expect(geometry(actual)).toEqual(expected);
          for (const points of geometry(actual)) expect(points.every(Number.isFinite)).toBe(true);
        }
      }
    // Independent oracle for source alignment and the full top/bottom polygon.
    const plain = geometry(render({ ...props, clip: { ...props.clip, volumeDB: 0, fadeIn: 0, fadeOut: 0, gainEnvelope: [] }, waveformData: pack(peaks) }));
    expect(plain[0]).toHaveLength(1600);
    expect(plain[0][1]).toBe(25 - peaks[100].channels[0].max * 18);
    expect(plain[1][1]).toBe(65 - peaks[100].channels[1].max * 18);
  });

  it("preserves independent fractional pixel grids and missing channel boundaries", () => {
    const sparse = peaks.map((p, i) => ({ channels: i % 3 ? p.channels : p.channels.slice(0, 1) }));
    const data = joinWaveformData([pack(peaks.slice(0, 120)), joinWaveformData([[], sparse.slice(120, 300)]), pack(peaks.slice(300))]);
    for (const visibleStartPx of [0, 17, 17.25]) for (const visibleEndPx of [17, 299, 299.75])
      for (const verticalOffset of [-.7, 0, 1.25]) for (const peakScale of [.37, 1, 3.7]) {
        const options = { ...props, waveformData: data, visibleStartPx, visibleEndPx, peakScale,
          waveformScaleView: { ...props.waveformScaleView, verticalOffset } };
        expect(geometry(render(options))).toEqual(geometry(reference(options)));
      }
    const options = { ...props, waveformData: pack(peaks), verticalOffset: 0 };
    const compact = buildWaveformGeometry(options);
    expect(compact.reduce((n, p) => n + p.ys.length, 0)).toBe(geometry(reference(options)).flat().length / 2);
  });

  it("preserves all fade shapes, crossfade gain layers and extreme display gains", () => {
    const partner = { ...props.clip, id: 'partner', startTime: 5, duration: 3 };
    const plan = planClipCrossfades([props.clip, partner])!;
    for (const fadeInShape of [0, 1, 2, 3, 4, 5, 6]) for (const volumeDB of [-60, -6, 12]) {
      const options = { ...props, waveformData: pack(peaks), trackWaveformZoom: 2.5,
        clip: { ...props.clip, volumeDB, fadeInShape, fadeOutShape: 6 - fadeInShape,
          crossfadeLayers: [plan.layers.get(props.clip.id)!] } };
      expect(geometry(render(options))).toEqual(geometry(reference(options)));
    }
  });

  it("matches spectral cells, including joined boundaries and visible clipping", () => {
    const cells = (waveformData: WaveformData) => {
      const result: unknown[] = []; let color: unknown;
      const [shape] = render({ ...props, waveformData, isSpectral: true, visibleStartPx: 17, visibleEndPx: 299,
        waveformScaleView: { verticalOffset: 0.5, spectrogramDbFloor: -40, spectrogramScale: 2 } });
      shape.props.sceneFunc({ setAttr(_key: string, value: unknown) { color = value; },
        fillRect(x: number, y: number, width: number, height: number) { result.push({ x, y, width, height, color }); } });
      return result;
    };
    expect(cells(pack(peaks))).toEqual(cells(peaks));
    expect(cells(joinWaveformData([pack(peaks.slice(0, 200)), pack(peaks.slice(200))]))).toEqual(cells(peaks));
    expect(cells(peaks).length).toBeGreaterThan(0);
  });

  it("preserves overview amplitudes and source-index identity for compact tiles", () => {
    const track = { type: "audio", clips: [{ ...props.clip, sampleRate: 44100 }], midiClips: [],
      soloed: false, muted: false } as unknown as Track;
    const key = "test.wav-441-44100", compact = pack(peaks);
    const objectCache = new Map([[key, peaks]]), compactCache = new Map([[key, compact]]);
    expect(buildScrollbarOverview([track], 8, compactCache)).toEqual(buildScrollbarOverview([track], 8, objectCache));
    expect(buildScrollbarOverview([track], 8, compactCache)).not.toEqual(buildScrollbarOverview([track], 8, new Map()));
    expect(indexWaveformSources(compactCache).get("test.wav")![0][1]).toBe(compact);
  });
});

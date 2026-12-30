import { describe, expect, it, vi } from "vitest";
import type { MIDIClip } from "../store/useDAWStore";
import { MIDIClipPreviewCache } from "../utils/midiClipPreviewCache";
import * as midiNotes from "../utils/midiNotes";

const clip = (id: string, notes = 1): MIDIClip => ({ id, name: id, color: "#4361ee", startTime: 0, duration: 4, sourceLength: 4,
  events: Array.from({ length: notes }, (_, n) => [
    { type: "noteOn" as const, timestamp: n / 10, note: 60 + n % 12, velocity: 100 },
    { type: "noteOff" as const, timestamp: n / 10 + .05, note: 60 + n % 12, velocity: 0 },
  ]).flat() });

describe("historical MIDI preview retention", () => {
  it("pairs notes once when rebuilding an inferred loop without changing repeat timing", () => {
    const source: MIDIClip = { ...clip("inferred"), sourceLength: undefined, duration: 2, events: [
      { type: "noteOn", timestamp: .25, note: 60, velocity: 100 },
      { type: "noteOff", timestamp: .5, note: 60, velocity: 0 },
      { type: "noteOn", timestamp: .75, note: 64, velocity: 100 },
      { type: "noteOff", timestamp: 1, note: 64, velocity: 0 },
    ] };
    const parse = vi.spyOn(midiNotes, "matchMIDINotePairs");
    try {
      const cache = new MIDIClipPreviewCache();
      expect(cache.get(source).visible(0, 2, 2)).toEqual([
        { note: 60, start: .25, end: .5 }, { note: 64, start: .75, end: 1 },
        { note: 60, start: 1.25, end: 1.5 }, { note: 64, start: 1.75, end: 2 },
      ]);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally { parse.mockRestore(); }
  });
  it("bounds retained event data even while all project clips remain alive", () => {
    const clips = Array.from({ length: 1000 }, (_, n) => clip(String(n), 8));
    const cache = new MIDIClipPreviewCache(64, 128);
    for (const c of clips) {
      expect(cache.get(c).visible(0, 4, 4)).toHaveLength(8);
      expect(cache.statistics.events).toBeLessThanOrEqual(64);
    }
    expect(cache.statistics).toEqual({ entries: 4, events: 64 });
  });
  it("reuses recent previews and reconstructs evicted ones without changing notes", () => {
    const cache = new MIDIClipPreviewCache(6, 2), a = clip("a"), b = clip("b"), c = clip("c");
    const first = cache.get(a), evicted = cache.get(b);
    expect(cache.get(a)).toBe(first);
    cache.get(c);
    expect(cache.get(a)).toBe(first);
    const rebuilt = cache.get(b);
    expect(rebuilt).not.toBe(evicted);
    expect(rebuilt.visible(0, 4, 4)).toEqual(evicted.visible(0, 4, 4));
  });
  it("invalidates immutable edits with reused IDs and restores Undo objects", () => {
    const cache = new MIDIClipPreviewCache(), original = clip("a", 3);
    const first = cache.get(original);
    const changed = { ...original, events: original.events.map(event => ({ ...event, note: event.note! + 12 })) };
    expect(cache.get(changed).pitchRange).toEqual({ min: 72, max: 74 });
    expect(cache.get(original)).toBe(first);
    expect(first.pitchRange).toEqual({ min: 60, max: 62 });
  });
  it("keeps oversized active previews usable without retaining them in history", () => {
    const cache = new MIDIClipPreviewCache(4, 2), small = clip("small"), large = clip("large", 10);
    const kept = cache.get(small), active = cache.get(large);
    expect(cache.statistics).toEqual({ entries: 1, events: 2 });
    cache.clear();
    expect(cache.statistics).toEqual({ entries: 0, events: 0 });
    expect(active.visible(0, 4, 4)).toHaveLength(10);
    expect(kept.visible(0, 4, 4)).toHaveLength(1);
    expect(cache.get(small)).not.toBe(kept);
  });
  it("preserves clipped loop placement across eviction", () => {
    const cache = new MIDIClipPreviewCache(12, 1);
    const loop = { ...clip("loop"), duration: 4, offset: .02, sourceLength: 1, loopLength: 1, loopEnabled: true };
    const expected = cache.get(loop).visible(0, 4, 4);
    cache.get(clip("other"));
    expect(cache.get(loop).visible(0, 4, 4)).toEqual(expected);
    expect(expected[0]).toEqual({ note: 60, start: 0, end: .030000000000000002 });
    expect(expected).toHaveLength(5);
  });
});

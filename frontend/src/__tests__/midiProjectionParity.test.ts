import { describe, expect, it } from "vitest";
import type { MIDIClip, MIDIEvent } from "../store/useDAWStore";
import { getVisibleMIDIEventsForClip } from "../utils/midiClipSerialization";
import { MIDIClipPreviewCache } from "../utils/midiClipPreviewCache";
import { MIDIThumbnailIndex } from "../utils/midiPreview";
import { referenceVisibleMIDIEventsForClip } from "./fixtures/midiProjectionReference";

function check(clip: MIDIClip) {
  const before = structuredClone(clip);
  for (const options of [{}, { includeMuted: true }, { preserveNoteIdentity: true },
    { includeMuted: true, preserveNoteIdentity: true }]) {
    expect(getVisibleMIDIEventsForClip(clip, options)).toEqual(referenceVisibleMIDIEventsForClip(clip, options));
  }
  const expected = new MIDIThumbnailIndex();
  const projected = referenceVisibleMIDIEventsForClip(clip);
  expected.update(projected);
  const cache = new MIDIClipPreviewCache(1e6);
  const actual = cache.get(clip);
  expect(actual.pitchRange).toEqual(expected.pitchRange);
  expect(cache.statistics.events).toBe(projected.length);
  for (const start of [0, .125, .5, 1.75, 4]) for (const width of [1, 256, 10000]) {
    expect(actual.sampleVisible(start, start + .75, clip.duration, width))
      .toEqual(expected.sampleVisible(start, start + .75, clip.duration, width));
    expect(actual.visible(start, start + .75, clip.duration)).toEqual(expected.visible(start, start + .75, clip.duration));
  }
  expect(clip).toEqual(before);
}

describe("compact MIDI projection compatibility", () => {
  it("preserves unsorted overlaps, tagged pairs, missing channels, chance, expression, looping and trims", () => {
    let seed = 7919;
    const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
    for (let run = 0; run < 90; run++) {
      const events: MIDIEvent[] = Array.from({ length: 180 }, () => ({
        type: (["noteOn", "noteOff", "noteOn", "cc", "polyPressure"] as const)[random(5)],
        timestamp: random(32) / 16, note: random(8) === 0 ? undefined : 60 + random(4),
        channel: [undefined, 1, 2][random(3)], velocity: [0, 1, 64, 127, -3, 255][random(6)],
        notePairId: [undefined, "", "a", "b"][random(4)], muted: random(9) === 0,
        releaseVelocity: [undefined, 0, 45, 200][random(4)],
        probability: [undefined, 0, .5, 1, 75][random(5)], playCount: [undefined, 1, 2][random(3)],
        velocityVariance: [undefined, 0, 20][random(3)], pressure: random(100), controller: 64,
      }));
      check({ id: `fixture:${run}`, name: "Projection", color: "#123456", startTime: 0,
        duration: [0, .5, 2, 4.5][run % 4], offset: [0, .125, 1.25][run % 3],
        loopOffset: run % 2 ? .25 : 0, sourceStart: run % 5 ? 0 : .125,
        sourceLength: run % 3 ? 1.5 : undefined, loopLength: run % 7 ? undefined : 2,
        loopEnabled: run % 5 ? undefined : false, ccEvents: [{ cc: 64, time: 2.75, value: 1 }], events });
    }
  });
  it("keeps FIFO drawing at equal-time boundaries, held notes and zero-velocity releases", () => {
    check({ id: "boundary", name: "Boundary", color: "#123456", startTime: 0, duration: 4, loopEnabled: false,
      events: [
        { type: "noteOn", timestamp: 0, note: 60, channel: 1, notePairId: "a" },
        { type: "noteOn", timestamp: .25, note: 60, channel: 1, notePairId: "b" },
        { type: "noteOff", timestamp: .5, note: 60, channel: 1, notePairId: "b" },
        { type: "noteOff", timestamp: 1, note: 60, channel: 1, notePairId: "a" },
        { type: "noteOn", timestamp: 1, note: 60, channel: 1 },
        { type: "noteOn", timestamp: 2, note: 60, channel: 1, velocity: 0 },
        { type: "noteOn", timestamp: 2, note: 72, channel: 2 },
        { type: "noteOff", timestamp: 3, note: 72, channel: 1 },
        { type: "cc", timestamp: 3.5, controller: 64, value: 127 },
      ] });
  });
  it("keeps the full projected-event budget for controller-only clips", () => {
    const cache = new MIDIClipPreviewCache(4);
    const clip: MIDIClip = { id: "cc", name: "CC", color: "#123456", startTime: 0, duration: 4,
      loopEnabled: false, events: Array.from({ length: 5 }, (_, i) => ({ type: "cc", timestamp: i / 2, controller: 1, value: 64 })) };
    expect(cache.get(clip).visible(0, 4, 4)).toEqual([]);
    expect(cache.statistics).toEqual({ entries: 0, events: 0 });
  });
});

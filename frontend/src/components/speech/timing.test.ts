import { describe, it, expect } from "vitest";
import { cueWindow, estimatedSeconds } from "./timing";
import type { LyricCue } from "../../utils/productionDocument";

describe("Speech cue guide", () => {
  const cue: LyricCue = { id: "line", start: 12, end: 17.5, text: "Hello.", kind: "speech", voiceId: "" };
  it("keeps extra audio visible and preserves legitimate overlaps", () => {
    const lines = [
      { ...cue, id: "first", start: 10, end: 12 },
      cue,
      { ...cue, id: "next", start: 17, end: 20 },
    ];
    const [before, row, next] = cueWindow(lines, cue, 12.13);
    expect(row.audio / row.width).toBeCloseTo(12.13 / 5.5);
    expect(row.left + row.audio).toBeLessThanOrEqual(100);
    expect(next.overlaps).toBe(true);
    expect(before.overlaps).toBe(false);
    const [short] = cueWindow([cue], cue, 4.84);
    expect(short.audio / short.width).toBeCloseTo(4.84 / 5.5);
  });
  it("leaves empty scripts at zero and estimates common scripts", () => {
    expect(estimatedSeconds(" ")).toBe(0);
    for (const text of ["আমি বাংলা বলি।", "नमस्ते भारत।", "Hello, world.", "ひらがな。"])
      expect(estimatedSeconds(text)).toBeGreaterThan(0);
  });
  it("distinguishes a take crossing the next start from an overlap in the saved cues", () => {
    const next = { ...cue, id: "next", start: 18, end: 23 };
    expect(cueWindow([cue, next], cue, 6)[1]).toMatchObject({ overlaps: false, overrun: false });
    expect(cueWindow([cue, next], cue, 6.1)[1]).toMatchObject({ overlaps: false, overrun: true });
    const extended = { ...cue, end: 18.1 };
    expect(cueWindow([extended, next], extended, 6.1)[1]).toMatchObject({ overlaps: true, overrun: false });
  });
});

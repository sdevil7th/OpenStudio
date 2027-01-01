import { describe, expect, it } from "vitest";
import { phoneMixName, phoneMixRange } from "./phoneMix";

describe("native phone preparation", () => {
  it("aligns the stereo print to zero and includes MIDI and a bounded tail", () => {
    expect(phoneMixRange([{clips:[{startTime:10,duration:1}],midiClips:[{startTime:60,duration:8}]}]))
      .toEqual({startTime:0,endTime:68,addTail:true,tailLength:3000});
    expect(phoneMixRange([{clips:[{startTime:1798,duration:1.5}]}]).tailLength).toBe(500);
    expect(phoneMixRange([{clips:[{startTime:0,duration:1800}]}]).addTail).toBe(false);
    expect(() => phoneMixRange([{clips:[]}])).toThrow();
    for (const duration of [NaN,Infinity,-1,1800.01])
      expect(() => phoneMixRange([{clips:[{startTime:0,duration}]}])).toThrow();
  });
  it("names each mix by project and collected save, never by an untrusted filename", () => {
    const id = "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb";
    expect(phoneMixName(id,123)).toBe(`StudioMix-${id}-123.wav`);
    expect(() => phoneMixName("../../session",123)).toThrow();
    expect(() => phoneMixName(id,1.5)).toThrow();
  });
});

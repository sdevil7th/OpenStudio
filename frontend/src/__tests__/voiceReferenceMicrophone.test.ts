import { describe, expect, it, vi } from "vitest";
vi.mock("../services/productionJobs", () => ({ productionLibrary: vi.fn() }));
import { microphoneIntervalFits, parseMicrophoneStatus } from "../components/VoiceReferenceMicrophone";

describe("microphone reference excerpt", () => {
  it("accepts an exact tail within 3–15 seconds", () => {
    expect(microphoneIntervalFits(20, 5, 15)).toBe(true);
    expect(microphoneIntervalFits(7.125, 4.125, 3)).toBe(true);
    expect(microphoneIntervalFits(7.125, 4.126, 3)).toBe(false);
    expect(microphoneIntervalFits(20, -1, 3)).toBe(false);
    expect(microphoneIntervalFits(20, 0, 2.99)).toBe(false);
    expect(microphoneIntervalFits(20, 0, 15.01)).toBe(false);
    expect(microphoneIntervalFits(NaN, 0, 3)).toBe(false);
  });
  it("rejects an expired take and preserves a device interruption", () => {
    const reply = {session:"mine", phase:"interrupted", seconds:4.5, level:0};
    expect(parseMicrophoneStatus(reply,"mine")).toEqual(reply);
    expect(() => parseMicrophoneStatus(reply,"previous")).toThrow();
    expect(() => parseMicrophoneStatus({...reply,seconds:30},"mine")).toThrow();
    expect(() => parseMicrophoneStatus({...reply,phase:"stolen"},"mine")).toThrow();
  });
});

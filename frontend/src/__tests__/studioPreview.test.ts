import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";

const address = { trackId: "pads", chain: "track", fxIndex: 2, instanceId: "synth" } as const;
const host = nativeBridge as unknown as { isNative: boolean };
const wasNative = host.isNative;
const backend = {
  resolveBuiltInPluginRoute: vi.fn().mockResolvedValue(4),
  sendBuiltInPreview: vi.fn().mockResolvedValue(true),
  setBuiltInPreviewMotion: vi.fn().mockResolvedValue(true),
};
beforeEach(() => {
  vi.stubGlobal("window", { __JUCE__: { backend } });
  host.isNative = true;
});
afterEach(() => {
  host.isNative = wasNative;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("routes both audition axes together and preserves existing note and kit call shapes", async () => {
  await nativeBridge.sendBuiltInPreview(address, "pad", 60, true, 100, undefined, [0, 127]);
  await nativeBridge.setBuiltInPreviewMotion("pad", 64, 0);
  await nativeBridge.sendBuiltInPreview(address, "pad", 60, false);
  await nativeBridge.sendBuiltInPreview(address, "kit", 46, true, 48, 112);
  await nativeBridge.sendBuiltInPreview(address, "keys", 50, true, 70);
  expect(backend.sendBuiltInPreview.mock.calls).toEqual([
    ["pads", "track", 4, "pad", 60, true, 100, 0, 0, 127],
    ["pads", "track", 4, "pad", 60, false],
    ["pads", "track", 4, "kit", 46, true, 48, 112],
    ["pads", "track", 4, "keys", 50, true, 70],
  ]);
  expect(backend.setBuiltInPreviewMotion.mock.calls).toEqual([["pad", 64, 0]]);
});

it("rejects malformed coordinates, ambiguous pedals and motion on release before reaching a host", async () => {
  for (const invalid of [-1, 1.5, 128, NaN, Infinity]) {
    expect(await nativeBridge.setBuiltInPreviewMotion("pad", invalid, 0)).toBe(false);
    expect(await nativeBridge.sendBuiltInPreview(address, "pad", 60, true, 100, undefined, [64, invalid])).toBe(false);
  }
  expect(await nativeBridge.setBuiltInPreviewMotion("", 64, 0)).toBe(false);
  expect(await nativeBridge.sendBuiltInPreview(address, "pad", 60, false, 100, undefined, [64, 0])).toBe(false);
  expect(await nativeBridge.sendBuiltInPreview(address, "pad", 60, true, 100, 64, [64, 0])).toBe(false);
  expect(backend.resolveBuiltInPluginRoute).not.toHaveBeenCalled();
  expect(backend.sendBuiltInPreview).not.toHaveBeenCalled();
  expect(backend.setBuiltInPreviewMotion).not.toHaveBeenCalled();
});

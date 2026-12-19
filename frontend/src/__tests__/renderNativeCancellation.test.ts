import { afterEach, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";

const options = {
  source: "master", startTime: 0, endTime: 1, filePath: "test.wav", format: "wav",
  sampleRate: 48000, bitDepth: 24, channels: 2, normalize: false, addTail: false, tailLength: 0,
};

function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>(done => { resolve = done; });
  return { promise, resolve };
}

function bridgeWithRender() {
  const output = deferred();
  const render = vi.fn((_args: unknown) => output.promise);
  const cancel = vi.fn().mockResolvedValue(true);
  vi.stubGlobal("window", { __JUCE__: { backend: {
    renderProject: render, renderProjectWithDither: render, cancelAudioRender: cancel,
  } } });
  const Bridge = nativeBridge.constructor as new () => typeof nativeBridge;
  const bridge = new Bridge();
  bridge.setAutomationSnapshotGuard(async () => true);
  return { bridge, output, render, cancel };
}

afterEach(() => vi.unstubAllGlobals());

it("never admits or cancels a native job when aborted during automation preparation", async () => {
  const { bridge, render, cancel } = bridgeWithRender();
  const preflight = deferred();
  bridge.setAutomationSnapshotGuard(() => preflight.promise);
  const controller = new AbortController();
  const result = bridge.renderProject({ ...options, signal: controller.signal });
  controller.abort();
  preflight.resolve(true);
  await expect(result).resolves.toBe(false);
  expect(render).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
});

it.each(["plain", "dithered"])("cancels the exact %s render ID and awaits its final result", async mode => {
  const { bridge, output, render, cancel } = bridgeWithRender();
  const controller = new AbortController();
  const request = { ...options, signal: controller.signal };
  const result = mode === "dithered"
    ? bridge.renderProjectWithDither({ ...request, ditherType: "tpdf" })
    : bridge.renderProject(request);
  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
  const args = render.mock.calls[0] as unknown[];
  const id = args[args.length - 1];
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  expect(args.length).toBe(mode === "dithered" ? 16 : 15);
  controller.abort();
  expect(cancel).toHaveBeenCalledExactlyOnceWith(id);
  output.resolve(mode === "dithered");
  await expect(result).resolves.toBe(mode === "dithered");
});

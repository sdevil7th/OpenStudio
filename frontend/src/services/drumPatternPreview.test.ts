import { describe, expect, it, vi } from "vitest";
import { DrumPatternPreviewController, type DrumPreviewResult } from "./drumPatternPreview";
import { emptyMediaPreview } from "./mediaPreview";

const address = { trackId: "drums", fxIndex: 0, instanceId: "instance" }, request = { duration: 1, events: [] };
const result: DrumPreviewResult = { success: true, filePath: "C:/generated/drum-preview-test.wav", duration: 5, tailTruncated: true };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const flush = async () => { for (let i = 0; i < 10; ++i) await Promise.resolve(); };
function setup() {
  const port = {
    renderDrumPatternPreview: vi.fn(async () => result), cancelDrumPatternPreview: vi.fn(async () => true), discardDrumPatternPreview: vi.fn(async () => true),
    previewAudioFile: vi.fn(async (path: string) => ({ ...emptyMediaPreview, state: "playing" as const, path, duration: 5 })),
    stopPreview: vi.fn(async () => ({ ...emptyMediaPreview, state: "stopped" as const })), getMediaPreviewState: vi.fn(async () => ({ ...emptyMediaPreview })),
    seekMediaPreview: vi.fn(async () => ({ ...emptyMediaPreview })), setMediaPreviewVolume: vi.fn(async () => ({ ...emptyMediaPreview })),
  };
  const changed = vi.fn(), controller = new DrumPatternPreviewController(port, changed);
  return { port, controller, changed };
}
describe("isolated drum pattern audition lifecycle", () => {
  it("passes exact compiled notes and snapshots to the renderer, then plays its output", async () => {
    const { port, controller, changed } = setup(); await controller.start(address, request);
    expect(port.renderDrumPatternPreview).toHaveBeenCalledWith(expect.any(String), address, request);
    expect(port.previewAudioFile).toHaveBeenCalledWith(result.filePath, expect.any(String), undefined);
    expect(changed.mock.lastCall?.[0]).toMatchObject({ busy: false, tailTruncated: true, audio: { state: "playing" } }); controller.dispose();
  });
  it("cancels pending work and deletes late output without playing it", async () => {
    const { port, controller } = setup(), pending = deferred<DrumPreviewResult>(); port.renderDrumPatternPreview.mockReturnValueOnce(pending.promise);
    const rendering = controller.start(address, request); await flush(); await controller.stop(); pending.resolve(result); await rendering;
    expect(port.cancelDrumPatternPreview).toHaveBeenCalledTimes(1); expect(port.previewAudioFile).not.toHaveBeenCalled();
    expect(port.discardDrumPatternPreview).toHaveBeenCalledWith(result.filePath); controller.dispose();
  });
  it("discards superseded renders while keeping the newer player lease", async () => {
    const { port, controller } = setup(), pending = deferred<DrumPreviewResult>(); port.renderDrumPatternPreview.mockReturnValueOnce(pending.promise);
    const first = controller.start(address, request); await flush(); await controller.start(address, request);
    pending.resolve({ ...result, filePath: "old.wav" }); await first;
    expect(port.previewAudioFile).toHaveBeenCalledTimes(1); expect(port.discardDrumPatternPreview).toHaveBeenCalledWith("old.wav"); controller.dispose();
  });
  it("checks project/source validity after a render and resets busy state", async () => {
    const { port, controller, changed } = setup(), pending = deferred<DrumPreviewResult>(); port.renderDrumPatternPreview.mockReturnValueOnce(pending.promise);
    let current = true; const rendering = controller.start(address, request, () => current); await flush(); current = false; pending.resolve(result); await rendering;
    expect(port.previewAudioFile).not.toHaveBeenCalled(); expect(changed.mock.lastCall?.[0].busy).toBe(false); controller.dispose();
  });
  it("stops the native reader before deleting its file on stop, EOF and disposal", async () => {
    const { port, controller } = setup(); await controller.start(address, request); await controller.stop();
    expect(port.stopPreview.mock.invocationCallOrder[0]).toBeLessThan(port.discardDrumPatternPreview.mock.invocationCallOrder[0]);
    await controller.start(address, request); port.getMediaPreviewState.mockResolvedValueOnce({ ...emptyMediaPreview, state: "ended" }); await controller.poll(); await flush();
    expect(port.discardDrumPatternPreview).toHaveBeenCalledTimes(2);
    await controller.start(address, request); controller.dispose(); await flush(); expect(port.discardDrumPatternPreview).toHaveBeenCalledTimes(3);
  });
  it("preserves renderer/player errors and rejects malformed success responses", async () => {
    const { port, controller, changed } = setup(); port.renderDrumPatternPreview.mockResolvedValueOnce({ success: false, error: "Instrument removed" });
    await controller.start(address, request); expect(changed.mock.lastCall?.[0].error).toBe("Instrument removed");
    port.renderDrumPatternPreview.mockResolvedValueOnce({ ...result, duration: NaN }); await controller.start(address, request);
    expect(port.previewAudioFile).not.toHaveBeenCalled(); expect(port.discardDrumPatternPreview).toHaveBeenCalledWith(result.filePath);
    port.previewAudioFile.mockResolvedValueOnce({ ...emptyMediaPreview, state: "error" as never, error: "No audio device" } as never);
    await controller.start(address, request); expect(changed.mock.lastCall?.[0].error).toBe("No audio device"); controller.dispose();
  });
  it("never starts playback after panel disposal", async () => {
    const { port, controller, changed } = setup(), pending = deferred<DrumPreviewResult>(); port.renderDrumPatternPreview.mockReturnValueOnce(pending.promise);
    const rendering = controller.start(address, request); await flush(); controller.dispose(); const count = changed.mock.calls.length;
    pending.resolve(result); await rendering; expect(port.previewAudioFile).not.toHaveBeenCalled(); expect(changed.mock.calls).toHaveLength(count);
  });
});

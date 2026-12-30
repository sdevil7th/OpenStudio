import { describe, expect, it, vi } from "vitest";
import { emptyMediaPreview, MediaPreviewController, type MediaPreviewPort, type MediaPreviewState } from "./mediaPreview";

const state = (overrides: Partial<MediaPreviewState> = {}): MediaPreviewState => ({ ...emptyMediaPreview, ...overrides });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function setup() {
  const port = {
    previewAudioFile: vi.fn(async (path: string, _owner: string) => state({ path, state: "loading" })),
    stopPreview: vi.fn(async (_owner: string) => state({ state: "stopped" })),
    getMediaPreviewState: vi.fn(async (_owner: string) => state({ path: "/audio.wav", state: "playing", duration: 10 })),
    seekMediaPreview: vi.fn(async (_owner: string, seconds: number) => state({ state: "playing", position: seconds, duration: 10 })),
    setMediaPreviewVolume: vi.fn(async (_owner: string, volumeDb: number) => state({ state: "playing", volumeDb })),
  } satisfies MediaPreviewPort;
  const changed = vi.fn<(value: MediaPreviewState) => void>();
  return { port, changed, controller: new MediaPreviewController(port, changed) };
}

describe("Media Explorer audition lifecycle", () => {
  it("does not turn loading into playing before the backend confirms it", async () => {
    const { controller, changed } = setup();
    await controller.start("/audio.wav");
    expect(changed.mock.lastCall?.[0].state).toBe("loading");
    await controller.poll();
    expect(changed.mock.lastCall?.[0].state).toBe("playing");
    controller.dispose();
  });
  it("discards a late play reply after Stop", async () => {
    const { controller, port, changed } = setup();
    const pending = deferred<MediaPreviewState>();
    port.previewAudioFile.mockReturnValueOnce(pending.promise);
    const play = controller.start("/old.wav");
    await controller.stop();
    pending.resolve(state({ state: "playing", path: "/old.wav" }));
    await play;
    expect(changed.mock.lastCall?.[0].state).toBe("stopped");
    controller.dispose();
  });
  it("discards late status and start replies when switching files", async () => {
    const { controller, port, changed } = setup();
    await controller.start("/old.wav");
    const pending = deferred<MediaPreviewState>();
    port.getMediaPreviewState.mockReturnValueOnce(pending.promise);
    const poll = controller.poll();
    await controller.start("/new.wav");
    pending.resolve(state({ state: "ended", path: "/old.wav" }));
    await poll;
    expect(changed.mock.lastCall?.[0]).toMatchObject({ path: "/new.wav", state: "loading" });
    controller.dispose();
  });
  it("shows native EOF and failures and allows retry", async () => {
    const { controller, port, changed } = setup();
    await controller.start("/audio.wav");
    port.getMediaPreviewState.mockResolvedValueOnce(state({ state: "ended", position: 10, duration: 10 }));
    await controller.poll();
    expect(changed.mock.lastCall?.[0].state).toBe("ended");
    port.previewAudioFile.mockResolvedValueOnce(state({ state: "error", error: "Unreadable file" }));
    await controller.start("/bad.wav");
    expect(changed.mock.lastCall?.[0].error).toBe("Unreadable file");
    await controller.start("/good.wav");
    expect(changed.mock.lastCall?.[0]).toMatchObject({ state: "loading", path: "/good.wav", error: "" });
    controller.dispose();
  });
  it("stops on bridge failure without claiming playback succeeded", async () => {
    const { controller, port, changed } = setup();
    port.previewAudioFile.mockRejectedValueOnce(new Error("Device unavailable"));
    await controller.start("/audio.wav");
    expect(changed.mock.lastCall?.[0]).toMatchObject({ state: "error", error: "Preview unavailable: Device unavailable" });
    expect(port.stopPreview).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it("forwards seek and volume using the same owner and cancels on disposal", async () => {
    const { controller, port, changed } = setup();
    await controller.start("/audio.wav");
    const owner = port.previewAudioFile.mock.calls[0][1];
    await controller.seek(4.5);
    await controller.volume(-18);
    expect(port.seekMediaPreview).toHaveBeenCalledWith(owner, 4.5);
    expect(port.setMediaPreviewVolume).toHaveBeenCalledWith(owner, -18);
    const pending = deferred<MediaPreviewState>();
    port.getMediaPreviewState.mockReturnValueOnce(pending.promise);
    const poll = controller.poll();
    controller.dispose();
    const calls = changed.mock.calls.length;
    pending.resolve(state({ state: "playing" }));
    await poll;
    expect(changed.mock.calls.length).toBe(calls);
    expect(port.stopPreview).toHaveBeenCalledWith(owner);
    await controller.start("/ignored.wav");
    expect(port.previewAudioFile).toHaveBeenCalledOnce();
  });
  it("gives a reopened panel a distinct native owner", async () => {
    const first = setup(), second = setup();
    await first.controller.start("/a.wav");
    await second.controller.start("/b.wav");
    expect(first.port.previewAudioFile.mock.calls[0][1]).not.toBe(second.port.previewAudioFile.mock.calls[0][1]);
    first.controller.dispose(); second.controller.dispose();
  });
});

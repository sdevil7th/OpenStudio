import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as hub from "../services/hubModels";
import { nativeBridge } from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import { generateYuE2Song, insertYuE2Song, songProblem, type SongRequest } from "../services/yue2";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { retireProjectActivation } from "../utils/projectLifetime";

const state = useDAWStore.getState;
const initial = state(), initialJob = jobs.useProductionJob.getState();
const existing = createDefaultTrack("source", "Original");
const request: SongRequest = { device: "cpu", style: "acoustic", lyrics: "[Verse]", abc: "X:1", plan: "melody", seed: 0 };
const response = { files: { song: "/local/YuE2.wav" }, metadata: { seed: 0, duration: 8.25, device: "cpu", truncated: false } };
const generate = (controller = new AbortController()) => generateYuE2Song(request, controller.signal, vi.fn());

beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, tracks: [existing] });
  vi.spyOn(hub, "runHubModel").mockResolvedValue(response);
  vi.spyOn(nativeBridge, "probeMediaFile").mockImplementation(async filePath =>
    ({ filePath, sampleRate: 48000, duration: 8.25, numChannels: 2, format: "WAV" }));
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id!);
  vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackInputChannels").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackChannelCount").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "reorderTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  jobs.useProductionJob.setState(initialJob);
  useDAWStore.setState(initial);
  commandManager.clear();
});

it("validates the score, seed and style before requesting local work", async () => {
  expect(songProblem({ ...request, abc: "", plan: "off", seed: -1 })).toBe("");
  expect(songProblem({ ...request, plan: "off" })).toContain("ABC");
  expect(songProblem({ ...request, seed: 3.5 })).toContain("seed");
  await expect(generateYuE2Song({ ...request, style: "  " }, new AbortController().signal, vi.fn())).rejects.toThrow(/style/);
  expect(hub.runHubModel).not.toHaveBeenCalled();
});

it("retains both devices when the Radeon generates music and the CPU decodes it", async () => {
  vi.mocked(hub.runHubModel).mockResolvedValueOnce({
    ...response, metadata: { ...response.metadata, device: "rocm", decoderDevice: "cpu" },
  });
  expect(await generate()).toMatchObject({ device: "rocm", decoderDevice: "cpu" });
});

it("only adds a preview after explicit insertion and supports one-step Undo and Redo", async () => {
  const song = await generate();
  expect(hub.runHubModel).toHaveBeenCalledWith("yue2", request);
  expect(song).toMatchObject({ ...response.metadata, filePath: response.files.song });
  expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  await insertYuE2Song(song, 17);
  expect(state().tracks).toMatchObject([existing,
    { name: "YuE2 song", clips: [{ filePath: song.filePath, startTime: 17, duration: 8.25, offset: 0 }] }]);
  expect(commandManager.getUndoStack()).toHaveLength(1);
  await commandManager.undo();
  expect(state().tracks).toEqual([existing]);
  retireProjectActivation();
  await commandManager.redo();
  expect(state().tracks).toHaveLength(2);
});

it("drops stale replies and prevents inserting an old preview in another activation", async () => {
  const pending = generate();
  retireProjectActivation();
  await expect(pending).rejects.toThrow(/project changed/);
  const song = await generate();
  retireProjectActivation();
  await expect(insertYuE2Song(song, 0)).rejects.toThrow(/project changed/);
  expect(nativeBridge.addTrack).not.toHaveBeenCalled();
});

it("rejects invalid output, locked timelines and partial imports", async () => {
  vi.mocked(hub.runHubModel).mockResolvedValueOnce({ ...response, files: { song: "bad.json" } });
  await expect(generate()).rejects.toThrow(/WAV/);
  const song = await generate();
  useDAWStore.setState({ globalLocked: true });
  await expect(insertYuE2Song(song, 0)).rejects.toThrow(/unlock/);
  useDAWStore.setState({ globalLocked: false });
  await expect(insertYuE2Song({ ...song, duration: 10 }, 0)).rejects.toThrow(/duration/);
  expect(state().tracks).toEqual([existing]);
  expect(commandManager.canUndo()).toBe(false);
});

it("only cancels the owned request and ignores a late success", async () => {
  const cancel = vi.spyOn(jobs, "cancelProductionTask").mockResolvedValue(undefined);
  vi.mocked(hub.runHubModel).mockImplementation(async () => {
    jobs.useProductionJob.setState({ busy: true, requestId: "owned" });
    return response;
  });
  for (const owner of ["owned", "other"]) {
    jobs.useProductionJob.setState({ busy: false });
    const controller = new AbortController();
    const pending = generate(controller);
    jobs.useProductionJob.setState({ requestId: owner });
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
  }
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(nativeBridge.addTrack).not.toHaveBeenCalled();
});

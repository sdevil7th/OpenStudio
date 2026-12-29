import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DeformerPanel from "../components/DeformerPanel";
import { commandManager } from "../store/commands";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { retireProjectActivation } from "../utils/projectLifetime";
import { nativeBridge } from "../services/NativeBridge";
import * as hub from "../services/hubModels";
import * as jobs from "../services/productionJobs";
import { deformerStems, separateDeformer } from "../services/deformer";

const initial = useDAWStore.getState();
const initialJob = jobs.useProductionJob.getState();
const clip: AudioClip = {
  id: "c", filePath: "C:/source.wav", name: "Song", startTime: 9, offset: 4.125,
  duration: 3.5, volumeDB: 0, fadeIn: 0, fadeOut: 0, sampleRate: 48000, color: "#fff",
};
const track = { ...createDefaultTrack("t", "Music", "#fff", "audio"), clips: [clip] };
const files = { drums: "C:/drums.wav", bass: "C:/bass.wav" };
const separate = (controller = new AbortController()) =>
  separateDeformer("t", "c", ["bass", "drums"], "auto", controller.signal, vi.fn());

beforeEach(() => {
  commandManager.clear();
  useDAWStore.setState({ ...initial, tracks: [track], showStemSeparation: true, stemSepTrackId: "t", stemSepClipId: "c" });
  vi.spyOn(hub, "runHubModel").mockResolvedValue({ files });
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id!);
  vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackInputChannels").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackChannelCount").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "reorderTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "probeMediaFile").mockImplementation(async filePath =>
    ({ filePath, sampleRate: 48000, duration: 3.5, numChannels: 2, format: "WAV" }));
});
afterEach(() => {
  vi.restoreAllMocks();
  jobs.useProductionJob.setState(initialJob);
  useDAWStore.setState(initial);
  commandManager.clear();
});

describe("DeFormer timeline integration", () => {
  it("shows the twelve choices, the noncommercial restriction and the shared setup entry", () => {
    vi.spyOn(hub, "useHubModelStatus").mockReturnValue({ ready: false, checking: false, error: "" });
    const html = renderToStaticMarkup(createElement(DeformerPanel, { trackId: "t", clipId: "c" }));
    expect(html.match(/type="checkbox"/g)).toHaveLength(12);
    expect(html).toContain("CC BY-NC 4.0");
    expect(html).toContain("Noncommercial use only");
    expect(html).toContain("Open AI Tools Setup");
    expect(html).toContain("Automatic");
    expect(html).toContain("CPU only");
    expect(html).not.toContain("Separate and add tracks");
    expect(hub.runHubModel).not.toHaveBeenCalled();
  });

  it("honours the trimmed source range, places the cropped WAVs without a second offset and undoes the set together", async () => {
    expect(deformerStems).toEqual(["drums", "bass", "vocals", "piano", "ac_guitar", "e_guitar",
      "wind", "pitched_perc", "keys", "sitar", "sfx", "strings"]);
    await separate();
    expect(hub.runHubModel).toHaveBeenCalledWith("deformer", {
      filePath: clip.filePath, duration: 3.5, offset: 4.125, stems: ["drums", "bass"], device: "auto",
    });
    const readyClip = { startTime: 9, offset: 0, duration: 3.5, sampleRate: 48000, importStatus: "ready" };
    const expectedTracks = [track,
      { name: "Drums", clips: [{ ...readyClip, filePath: files.drums }] },
      { name: "Bass", clips: [{ ...readyClip, filePath: files.bass }] },
    ];
    expect(useDAWStore.getState().tracks).toMatchObject(expectedTracks);
    expect(commandManager.getUndoStack()).toHaveLength(1);
    expect(commandManager.undo()).toBe(true);
    expect(await commandManager.whenIdle()).toBe(true);
    expect(useDAWStore.getState().tracks).toEqual([track]);
    retireProjectActivation();
    expect(commandManager.redo()).toBe(true);
    expect(await commandManager.whenIdle()).toBe(true);
    expect(useDAWStore.getState().tracks).toMatchObject(expectedTracks);
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(4);
    expect(hub.runHubModel).toHaveBeenCalledTimes(1);
  });

  it("unwinds both native tracks if the second stem fails on Redo and allows retry", async () => {
    await separate();
    const inserted = useDAWStore.getState().tracks;
    commandManager.undo(); await commandManager.whenIdle();
    vi.mocked(nativeBridge.removeTrack).mockClear();
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("offline stem"));
    commandManager.redo();
    expect(await commandManager.whenIdle()).toBe(false);
    expect(nativeBridge.removeTrack).toHaveBeenCalledTimes(2);
    expect(vi.mocked(nativeBridge.removeTrack).mock.calls).toEqual([[inserted[2].id], [inserted[1].id]]);
    expect(useDAWStore.getState().tracks).toEqual([track]);
    expect(commandManager.canRedo()).toBe(true);
    commandManager.redo();
    expect(await commandManager.whenIdle()).toBe(true);
    expect(useDAWStore.getState().tracks).toEqual(inserted);
    expect(hub.runHubModel).toHaveBeenCalledTimes(1);
  });

  it("restores a removed stem when the other track rejects Undo, then retries", async () => {
    await separate();
    const inserted = useDAWStore.getState().tracks;
    vi.mocked(nativeBridge.removeTrack).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    commandManager.undo();
    expect(await commandManager.whenIdle()).toBe(false);
    expect(useDAWStore.getState().tracks).toEqual(inserted);
    expect(nativeBridge.addTrack).toHaveBeenLastCalledWith(inserted[2].id, "audio");
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(3);
    expect(commandManager.canUndo()).toBe(true);
    commandManager.undo();
    expect(await commandManager.whenIdle()).toBe(true);
    expect(useDAWStore.getState().tracks).toEqual([track]);
  });

  it("passes explicit CPU selection to the local runner", async () => {
    await separateDeformer("t", "c", ["drums"], "cpu", new AbortController().signal, vi.fn());
    expect(hub.runHubModel).toHaveBeenCalledWith("deformer", expect.objectContaining({ device: "cpu" }));
    expect(useDAWStore.getState().tracks).toHaveLength(2);
  });

  it("rejects incomplete, repeated or wrong-length results without leaving tracks", async () => {
    vi.mocked(hub.runHubModel).mockResolvedValueOnce({ files: { drums: files.drums } });
    await expect(separate()).rejects.toThrow(/separate WAV/);
    vi.mocked(hub.runHubModel).mockResolvedValueOnce({ files: { ...files, bass: files.drums } });
    await expect(separate()).rejects.toThrow(/duplicate/);
    expect(nativeBridge.addTrack).not.toHaveBeenCalled();
    vi.mocked(nativeBridge.probeMediaFile).mockImplementation(async filePath =>
      ({ filePath, sampleRate: 48000, duration: filePath === files.bass ? 1 : 3.5, numChannels: 2, format: "WAV" }));
    await expect(separate()).rejects.toThrow(/length/);
    expect(useDAWStore.getState().tracks).toEqual([track]);
    expect(commandManager.canUndo()).toBe(false);
  });

  it("discards a result if a project tab is reactivated or the source moves", async () => {
    const first = separate();
    retireProjectActivation();
    await expect(first).rejects.toThrow(/changed/);
    const second = separate();
    useDAWStore.setState({ tracks: [{ ...track, clips: [{ ...clip, startTime: 12 }] }] });
    await expect(second).rejects.toThrow(/changed/);
    expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });

  it("rolls back the batch if the source changes during media inspection", async () => {
    vi.mocked(nativeBridge.probeMediaFile).mockImplementationOnce(async filePath => {
      retireProjectActivation();
      return { filePath, sampleRate: 48000, duration: 3.5, numChannels: 2, format: "WAV" };
    });
    await expect(separate()).rejects.toThrow(/changed/);
    expect(useDAWStore.getState().tracks).toEqual([track]);
    expect(commandManager.canUndo()).toBe(false);
  });

  it("cancels only the owned task and ignores a late success", async () => {
    const cancel = vi.spyOn(jobs, "cancelProductionTask").mockResolvedValue(undefined);
    vi.mocked(hub.runHubModel).mockImplementation(async () => {
      jobs.useProductionJob.setState({ busy: true, requestId: "owned" });
      return { files };
    });
    const first = new AbortController(), pending = separate(first);
    first.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(cancel).toHaveBeenCalledTimes(1);
    jobs.useProductionJob.setState({ busy: false });
    const second = new AbortController(), late = separate(second);
    jobs.useProductionJob.setState({ requestId: "other" });
    second.abort();
    await expect(late).rejects.toThrow(/cancelled/);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });

  it("does not start for locked clips or an empty selection", async () => {
    await expect(separateDeformer("t", "c", [], "auto", new AbortController().signal, vi.fn())).rejects.toThrow(/Choose/);
    useDAWStore.setState({ globalLocked: true });
    await expect(separate()).rejects.toThrow(/unlock/);
    expect(hub.runHubModel).not.toHaveBeenCalled();
  });
});

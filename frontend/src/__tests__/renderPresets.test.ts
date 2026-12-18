import { describe, expect, it } from "vitest";
import { createDefaultRenderDialogOptions } from "../store/useDAWStore";
import { applyRenderPreset, captureRenderPreset, deleteRenderPreset, readRenderPresets,
  RENDER_PRESETS_KEY, saveRenderPreset, writeRenderPresets } from "../utils/renderPresets";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); } };
}
const state = () => ({ renderDialogOptions: { ...createDefaultRenderDialogOptions(), directory: "C:\\Current project",
  fileName: "current-mix", source: "selected_items" as const, bounds: "custom" as const, startTime: 13, endTime: 27 },
  ditherType: "shaped2" as const, secondaryOutputEnabled: true,
  secondaryOutputFormat: "mp3", secondaryOutputBitDepth: 24 });

describe("named render output presets", () => {
  it("round trips supported formats, precision, tail, dither and secondary output", () => {
    const storage = memory();
    for (const format of ["wav", "aiff", "flac", "mp3", "ogg", "raw"] as const) {
      const current = state(); current.renderDialogOptions.format = format;
      current.renderDialogOptions.sampleRate = 96000; current.renderDialogOptions.bitDepth = 22;
      current.renderDialogOptions.tailLength = 4321; current.renderDialogOptions.normalize = true;
      current.renderDialogOptions.dither = true; current.secondaryOutputFormat = format === "aiff" ? "wav" : "aiff";
      current.secondaryOutputBitDepth = 20;
      const saved = captureRenderPreset(current);
      saveRenderPreset(storage, format.toUpperCase(), saved);
      expect(readRenderPresets(storage).find(preset => preset.name === format.toUpperCase())?.settings).toEqual(saved);
    }
    expect(readRenderPresets(storage)).toHaveLength(6);
  });

  it("applies output settings to the current range and paths, with no saved project fields", () => {
    const earlier = state();
    const saved = captureRenderPreset(earlier);
    earlier.renderDialogOptions.directory = "C:\\Another project";
    earlier.renderDialogOptions.startTime = 100; earlier.renderDialogOptions.endTime = 120;
    const result = applyRenderPreset(earlier, { ...saved, format: "flac", sampleRate: 48000 });
    expect(result.renderDialogOptions).toMatchObject({ directory: "C:\\Another project", startTime: 100,
      endTime: 120, source: "selected_items", bounds: "custom", fileName: "current-mix", format: "flac", sampleRate: 48000 });
    expect(saved).not.toHaveProperty("directory"); expect(saved).not.toHaveProperty("startTime");
    expect(earlier.renderDialogOptions.format).toBe("wav");
  });

  it("strips injected paths, selections and project state on both load and application", () => {
    const storage = memory(), settings = captureRenderPreset(state());
    storage.setItem(RENDER_PRESETS_KEY, JSON.stringify({ version: 1, presets: [{ id: "fixture", name: "Fixture",
      settings: { ...settings, directory: "unsafe", startTime: 9999, tracks: [{ id: "other" }], source: "stems" } }] }));
    const loaded = readRenderPresets(storage)[0];
    expect(loaded.settings).toEqual(settings);
    expect(applyRenderPreset(state(), loaded.settings)).toEqual(state());
  });

  it("requires explicit replacement and preserves an existing preset ID", () => {
    const storage = memory(), settings = captureRenderPreset(state());
    const first = saveRenderPreset(storage, "  Master WAV  ", settings)[0];
    expect(first.name).toBe("Master WAV");
    expect(() => saveRenderPreset(storage, "master wav", settings)).toThrow(/already exists/);
    const changed = saveRenderPreset(storage, "Master WAV", { ...settings, normalize: true }, first.id);
    expect(changed).toHaveLength(1); expect(changed[0].id).toBe(first.id);
    expect(readRenderPresets(storage)[0].settings.normalize).toBe(true);
    expect(deleteRenderPreset(storage, first.id)).toEqual([]);
    expect(() => saveRenderPreset(storage, "Master WAV", settings, first.id)).toThrow(/removed/);
  });

  it("keeps corrupt and future-version libraries unchanged when saving fails", () => {
    for (const text of ["{", JSON.stringify({ version: 2, presets: [] }), JSON.stringify({ version: 1, presets: [{}] })]) {
      const storage = memory(); storage.setItem(RENDER_PRESETS_KEY, text);
      expect(() => saveRenderPreset(storage, "New", captureRenderPreset(state()))).toThrow();
      expect(storage.getItem(RENDER_PRESETS_KEY)).toBe(text);
    }
  });

  it("rejects unsupported and non-finite settings before replacing saved data", () => {
    const storage = memory(), settings = captureRenderPreset(state());
    const first = saveRenderPreset(storage, "Safe", settings)[0], before = storage.getItem(RENDER_PRESETS_KEY);
    for (const invalid of [{ tailLength: NaN }, { sampleRate: 0 }, { secondaryOutputFormat: "wav" },
      { format: "flac", bitDepth: 32 }, { channels: "surround" }]) {
      expect(() => saveRenderPreset(storage, "Safe", { ...settings, ...invalid } as typeof settings, first.id)).toThrow();
      expect(storage.getItem(RENDER_PRESETS_KEY)).toBe(before);
    }
  });

  it("propagates storage failures without reporting a successful save", () => {
    const storage = memory(), settings = captureRenderPreset(state());
    saveRenderPreset(storage, "Retained", settings);
    const before = storage.getItem(RENDER_PRESETS_KEY);
    expect(() => saveRenderPreset({ getItem: storage.getItem, setItem: () => { throw new Error("storage full"); } },
      "New", settings)).toThrow("storage full");
    expect(storage.getItem(RENDER_PRESETS_KEY)).toBe(before);
  });

  it("bounds names and library capacity, retaining the last valid library", () => {
    const storage = memory(), settings = captureRenderPreset(state());
    for (const name of [" ", "bad\nname", "x".repeat(81)])
      expect(() => saveRenderPreset(storage, name, settings)).toThrow(/name/);
    writeRenderPresets(storage, Array.from({ length: 64 }, (_, index) => ({ id: `preset-${index}`, name: `Preset ${index}`, settings })));
    const before = storage.getItem(RENDER_PRESETS_KEY);
    expect(() => saveRenderPreset(storage, "65th", settings)).toThrow(/full/);
    expect(storage.getItem(RENDER_PRESETS_KEY)).toBe(before);
  });
});

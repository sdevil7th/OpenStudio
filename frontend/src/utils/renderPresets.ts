import type { DAWState, RenderDialogOptions } from "../store/useDAWStore";
import type { DitherType } from "./renderDither";

export const RENDER_PRESETS_KEY = "openstudio.render-output-presets.v1";
const maximumPresets = 64;
const outputKeys = ["format", "sampleRate", "bitDepth", "channels", "normalize", "dither",
  "mp3Bitrate", "oggQuality", "addTail", "tailLength"] as const;
export type RenderPresetSettings = Pick<RenderDialogOptions, typeof outputKeys[number]> & {
  ditherType: DitherType;
  secondaryOutputEnabled: boolean;
  secondaryOutputFormat: string;
  secondaryOutputBitDepth: number;
};
export interface RenderPreset { id: string; name: string; settings: RenderPresetSettings }
type RenderState = Pick<DAWState, "renderDialogOptions" | "ditherType" | "secondaryOutputEnabled"
  | "secondaryOutputFormat" | "secondaryOutputBitDepth">;
type PresetStorage = Pick<Storage, "getItem" | "setItem">;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const member = <T extends string | number>(value: unknown, values: readonly T[]): value is T =>
  values.some(candidate => candidate === value);

function validateSettings(value: unknown): RenderPresetSettings {
  if (!record(value)
      || !member(value.format, ["wav", "aiff", "flac", "mp3", "ogg", "raw"] as const)
      || !member(value.sampleRate, [44100, 48000, 88200, 96000, 192000] as const)
      || !member(value.bitDepth, [16, 18, 20, 22, 24, 32] as const)
      || !member(value.channels, ["mono", "stereo"] as const)
      || !member(value.ditherType, ["none", "tpdf", "shaped", "rpdf", "shaped2"] as const)
      || typeof value.normalize !== "boolean" || typeof value.dither !== "boolean"
      || typeof value.addTail !== "boolean" || typeof value.secondaryOutputEnabled !== "boolean"
      || !member(value.mp3Bitrate, [128, 192, 256, 320])
      || !member(value.oggQuality, [3, 5, 6, 7, 8, 10])
      || !member(value.secondaryOutputFormat, ["mp3", "flac", "ogg", "wav", "aiff"])
      || !member(value.secondaryOutputBitDepth, [16, 18, 20, 22, 24, 32])
      || typeof value.tailLength !== "number" || !Number.isFinite(value.tailLength)
      || value.tailLength < 0 || value.tailLength > 600000
      || (value.secondaryOutputEnabled && value.secondaryOutputFormat === value.format)
      || (value.format === "flac" && value.bitDepth === 32)) {
    throw new Error("The preset has unsupported output settings. Check format, tail and secondary output.");
  }
  // Explicit allowlist: persisted paths, selections or unknown fields never enter
  // the current project, even when a saved library has been edited externally.
  return {
    format: value.format, sampleRate: value.sampleRate, bitDepth: value.bitDepth,
    channels: value.channels, normalize: value.normalize, dither: value.dither,
    mp3Bitrate: value.mp3Bitrate, oggQuality: value.oggQuality,
    addTail: value.addTail, tailLength: value.tailLength, ditherType: value.ditherType,
    secondaryOutputEnabled: value.secondaryOutputEnabled,
    secondaryOutputFormat: value.secondaryOutputFormat,
    secondaryOutputBitDepth: value.secondaryOutputBitDepth,
  };
}

export function captureRenderPreset(state: RenderState): RenderPresetSettings {
  return validateSettings({ ...state.renderDialogOptions, ditherType: state.ditherType,
    secondaryOutputEnabled: state.secondaryOutputEnabled,
    secondaryOutputFormat: state.secondaryOutputFormat,
    secondaryOutputBitDepth: state.secondaryOutputBitDepth });
}

export function applyRenderPreset(state: RenderState, settings: RenderPresetSettings): RenderState {
  const { ditherType, secondaryOutputEnabled, secondaryOutputFormat, secondaryOutputBitDepth, ...output } = validateSettings(settings);
  return { renderDialogOptions: { ...state.renderDialogOptions, ...output }, ditherType,
    secondaryOutputEnabled, secondaryOutputFormat, secondaryOutputBitDepth };
}

export function renderPresetName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))
    throw new Error("Use a preset name with 1–80 characters and no line breaks.");
  return name;
}

export function readRenderPresets(storage: PresetStorage): RenderPreset[] {
  const text = storage.getItem(RENDER_PRESETS_KEY);
  if (text === null) return [];
  if (text.length > 131072) throw new Error("The saved preset library is too large.");
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { throw new Error("Saved output presets could not be read. Reload or reset the saved library."); }
  if (!record(data) || data.version !== 1 || !Array.isArray(data.presets) || data.presets.length > maximumPresets)
    throw new Error("The saved preset library has an unsupported format.");
  const ids = new Set<string>(), names = new Set<string>();
  return data.presets.map((entry: unknown) => {
    if (!record(entry) || typeof entry.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(entry.id)
        || typeof entry.name !== "string") throw new Error("A saved preset is invalid.");
    const name = renderPresetName(entry.name), key = name.toLowerCase();
    if (ids.has(entry.id) || names.has(key)) throw new Error("The saved preset library contains duplicates.");
    ids.add(entry.id); names.add(key);
    return { id: entry.id, name, settings: validateSettings(entry.settings) };
  });
}

export function writeRenderPresets(storage: PresetStorage, presets: RenderPreset[]): void {
  const text = JSON.stringify({ version: 1, presets });
  // Validate the same boundary on save and load; do not discard good entries to
  // make corrupt or future-version libraries writable.
  const validated = readRenderPresets({ getItem: () => text, setItem: () => {} });
  storage.setItem(RENDER_PRESETS_KEY, JSON.stringify({ version: 1, presets: validated }));
}

export function saveRenderPreset(storage: PresetStorage, name: string, settings: RenderPresetSettings,
                                 replaceId?: string): RenderPreset[] {
  const presets = readRenderPresets(storage);
  const validName = renderPresetName(name);
  const existing = presets.find(preset => preset.name.toLowerCase() === validName.toLowerCase());
  if (existing && existing.id !== replaceId) throw new Error("A preset with this name already exists.");
  if (replaceId && !presets.some(preset => preset.id === replaceId))
    throw new Error("This preset was removed. Save it under a new name.");
  const next = { id: replaceId ?? crypto.randomUUID(), name: validName, settings: validateSettings(settings) };
  const updated = replaceId ? presets.map(preset => preset.id === replaceId ? next : preset) : [...presets, next];
  if (updated.length > maximumPresets) throw new Error("The preset library is full (64 presets). Remove one first.");
  writeRenderPresets(storage, updated);
  return updated;
}

export function deleteRenderPreset(storage: PresetStorage, id: string): RenderPreset[] {
  const updated = readRenderPresets(storage).filter(preset => preset.id !== id);
  writeRenderPresets(storage, updated);
  return updated;
}

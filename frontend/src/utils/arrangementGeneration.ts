import type { AudioClip, DAWState } from "../store/useDAWStore";
import { ACE_STEP_MODEL_ID, ACE_MUSIC_FLASH_MODEL_ID, FLASH_METERS, MINIMAX_MUSIC_3_MODEL_ID } from "../data/aiWorkflows";
import { musicalWarpClock } from "./audioWarp";
import { chordLabel } from "./compositionHarmony";

export const ARRANGEMENT_REQUEST_KEY = "_openStudioArrangement";
export interface GenerationArrangement {
  version: 1;
  mode: "track" | "variation" | "inpaint-selection" | "continue-clip";
  target: string;
  start: number;
  end: number;
  bounded: boolean;
  outputOffset: number;
  regionId?: string;
  musical: boolean;
  signature: string;
  guidance: string;
  bpm: number;
  meter: string;
  key: string;
}
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const musicalSignature = (state: DAWState) => {
  // Canonical musical values survive project parsing and property-order changes.
  const text = JSON.stringify([state.transport.tempo,
    [...state.tempoMarkers].sort((a, b) => a.time - b.time).map(marker => [marker.time, marker.tempo]),
    [state.timeSignature.numerator, state.timeSignature.denominator], state.chordTrack.keyRoot, state.chordTrack.scale,
    [...state.chordTrack.regions].sort((a, b) => a.startBeat - b.startBeat).map(chord => [chord.startBeat, chord.lengthBeats, chord.rootNote, chord.quality, chord.inversion])]);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; ++i) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); }
  return `${text.length}:${a >>> 0}:${b >>> 0}`;
};

/** Snapshot at submission. Cursor/selection changes never retarget a running job. */
export function captureGenerationArrangement(state: DAWState, params: Record<string, unknown>, source?: {
  clip: AudioClip; mode: GenerationArrangement["mode"]; range?: { start: number; end: number } | null; extensionDuration?: number;
}): GenerationArrangement {
  const mode = source?.mode ?? "track", musical = params.useArrangementContext === true;
  let start = state.transport.currentTime, end = start + Number(params.duration ?? 30), bounded = false, target = "Cursor", outputOffset = 0;
  let regionId: string | undefined;
  if (source) {
    const clip = source.clip;
    if ((clip.playbackRate ?? 1) !== 1 || clip.reversed || (clip.pitchSemitones ?? 0) !== 0)
      throw new Error("Render or glue this clip's speed, reverse and pitch edits before using it as an AI source.");
    start = clip.startTime; end = start + clip.duration; bounded = true; target = clip.name || "Source clip";
    if (mode === "continue-clip") { start = end; end += source.extensionDuration ?? 20; target = `After ${target}`; }
    if (mode === "inpaint-selection") {
      const range = source.range;
      if (!range || !finite(range.start) || !finite(range.end) || range.start < 0 || range.end > clip.duration || range.end <= range.start)
        throw new Error("Create a time selection overlapping the source clip before inpainting.");
      outputOffset = range.start; start += range.start; end = clip.startTime + range.end; target = `Selection in ${target}`;
    }
  } else if (params.arrangementTarget === "selection") {
    if (!state.timeSelection) throw new Error("Create a time selection before generating for it.");
    start = Math.min(state.timeSelection.start, state.timeSelection.end); end = Math.max(state.timeSelection.start, state.timeSelection.end);
    bounded = true; target = "Time selection";
  } else if (typeof params.arrangementTarget === "string" && params.arrangementTarget.startsWith("region:")) {
    const region = state.regions.find(region => `region:${region.id}` === params.arrangementTarget);
    if (!region) throw new Error("The chosen section is missing. Choose another generation target.");
    start = region.startTime; end = region.endTime; regionId = region.id; target = region.name || "Section"; bounded = true;
  }
  if (!finite(start) || !finite(end) || start < 0 || end - start < .01 || end > 1e9)
    throw new Error("Choose a generation range of at least 0.01 seconds.");
  const clock = musicalWarpClock(state.transport.tempo, state.tempoMarkers);
  const changes = state.tempoMarkers.filter(marker => marker.time <= start).sort((a, b) => a.time - b.time);
  const bpm = changes.length ? changes[changes.length - 1].tempo : state.transport.tempo;
  const key = `${NOTE_NAMES[state.chordTrack.keyRoot]} ${state.chordTrack.scale}`;
  const meter = `${state.timeSignature.numerator}/${state.timeSignature.denominator}`;
  const beats = clock.toBeats(end) - clock.toBeats(start);
  const chords = state.chordTrack.regions.filter(chord => clock.toSeconds(chord.startBeat) < end && clock.toSeconds(chord.startBeat + chord.lengthBeats) > start)
    .slice(0, 32).map(chord => `${chordLabel(chord)} at +${Math.max(0, clock.toSeconds(chord.startBeat) - start).toFixed(2)}s`);
  const sections = state.regions.filter(region => region.startTime < end && region.endTime > start).slice(0, 16).map(region => region.name);
  const tempoChanges = state.tempoMarkers.filter(marker => marker.time > start && marker.time < end).slice(0, 32)
    .map(marker => `${marker.tempo} BPM at +${(marker.time - start).toFixed(2)}s`);
  const guidance = [`Arrangement: ${target}; ${beats.toFixed(2)} quarter-note beats / ${(end - start).toFixed(2)} seconds.`,
    `${bpm} BPM, ${meter}, ${key}.`, sections.length ? `Sections: ${sections.join(", ")}.` : "",
    tempoChanges.length ? `Tempo changes: ${tempoChanges.join("; ")}.` : "", chords.length ? `Chords: ${chords.join("; ")}.` : ""].filter(Boolean).join(" ").slice(0, 6000);
  return { version: 1, mode, target, start, end, bounded, outputOffset, regionId, musical,
    signature: musical ? musicalSignature(state) : "", guidance, bpm, meter, key };
}

/** Saved requests are untrusted project/journal data. Fail closed on malformed scope. */
export function readGenerationArrangement(params: Record<string, unknown>): GenerationArrangement | undefined {
  if (!(ARRANGEMENT_REQUEST_KEY in params)) return undefined;
  const value = params[ARRANGEMENT_REQUEST_KEY] as GenerationArrangement | undefined;
  if (!value || value.version !== 1 || !["track", "variation", "inpaint-selection", "continue-clip"].includes(value.mode)
    || !finite(value.start) || !finite(value.end) || value.start < 0 || value.end - value.start < .01 || value.end > 1e9
    || !finite(value.outputOffset) || value.outputOffset < 0 || value.outputOffset > 1e9
    || typeof value.bounded !== "boolean" || typeof value.musical !== "boolean" || !finite(value.bpm) || value.bpm <= 0
    || (value.mode !== "track" && !value.bounded) || (value.mode !== "inpaint-selection" && value.outputOffset !== 0)
    || [value.target, value.signature, value.guidance, value.meter, value.key].some(field => typeof field !== "string" || field.length > 64000)
    || (value.regionId !== undefined && typeof value.regionId !== "string")) throw new Error("The saved arrangement generation scope is invalid.");
  return value;
}

export function arrangementGenerationProblem(state: DAWState, context: GenerationArrangement): string | null {
  if (context.musical && musicalSignature(state) !== context.signature)
    return "The tempo, meter or chord track changed. Generate again with the current arrangement.";
  if (context.regionId) {
    const region = state.regions.find(region => region.id === context.regionId);
    if (!region || region.startTime !== context.start || region.endTime !== context.end)
      return "The generation section moved or was removed. Choose its current boundaries.";
  }
  return null;
}

export function applyGenerationArrangement(params: Record<string, unknown>, modelId: string, context: GenerationArrangement): Record<string, unknown> {
  const result: Record<string, unknown> = { ...params, [ARRANGEMENT_REQUEST_KEY]: context };
  if (context.mode === "track" && context.bounded) {
    const seconds = context.end - context.start;
    // Request limits are model-specific; placement still stops at the exact boundary.
    const minimum = modelId === ACE_STEP_MODEL_ID ? 10 : modelId === MINIMAX_MUSIC_3_MODEL_ID ? 5 : 1;
    const maximum = modelId === ACE_STEP_MODEL_ID || modelId === ACE_MUSIC_FLASH_MODEL_ID ? 600 : modelId === MINIMAX_MUSIC_3_MODEL_ID ? 300 : 360;
    if (seconds > maximum) throw new Error(`This model supports at most ${maximum} seconds. Choose a shorter range.`);
    result.duration = Math.max(minimum, seconds);
  }
  if (context.musical) {
    result.prompt = [String(params.prompt ?? "").trim(), context.guidance].filter(Boolean).join("\n\n");
    if (modelId === ACE_MUSIC_FLASH_MODEL_ID) {
      // The service takes beats per bar. Never turn 6/8 into 6/4 or silently drop a nonstandard key.
      // The full map is still included as descriptive guidance.
      result.bpm = context.bpm >= 40 && context.bpm <= 240 ? context.bpm : 0;
      result.timesignature = FLASH_METERS.includes(context.meter) ? context.meter : "auto";
      result.keyscale = / (major|minor)$/.test(context.key) ? context.key : "auto";
    } else if (modelId === ACE_STEP_MODEL_ID) {
      if (context.bpm < 40 || context.bpm > 240) throw new Error("ACE-Step arrangement tempo must be between 40 and 240 BPM.");
      result.bpm = Math.round(context.bpm);
      // ACE's key/meter fields only represent these scales and meters. The full
      // musical map remains descriptive guidance, never an unsupported argument.
      if (!["4/4", "3/4", "6/8", "5/4", "7/8"].includes(context.meter) || !/ (major|minor)$/.test(context.key))
        throw new Error("ACE-Step arrangement context supports major/minor and 4/4, 3/4, 6/8, 5/4 or 7/8. Disable arrangement context or choose another model for this project.");
      result.timesignature = context.meter;
      result.keyscale = context.key;
    }
  }
  if (modelId === ACE_MUSIC_FLASH_MODEL_ID && String(params.score ?? "").trim()) {
    // An imported ABC score sets the tempo, meter and key. Preserve the draft's
    // manual controls so clearing the score restores them.
    result.bpm = 0;
    result.timesignature = "auto";
    result.keyscale = "auto";
  }
  return result;
}

export function generatedArrangementPlacement(context: GenerationArrangement, fileDuration: number) {
  const duration = Math.min(context.end - context.start, fileDuration - context.outputOffset);
  if (!finite(fileDuration) || !finite(duration) || duration <= 0) throw new Error("The generated file ends before the requested replacement range. Its history artifact was retained.");
  return { startTime: context.start, offset: context.outputOffset, duration: context.bounded ? duration : fileDuration };
}

import { useShallow } from "zustand/react/shallow";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { applyGenerationArrangement, captureGenerationArrangement, readGenerationArrangement, type GenerationArrangement } from "../utils/arrangementGeneration";
import { Checkbox, Select } from "./ui";

export function useArrangementGenerationPreview(params: Record<string, unknown>, modelId: string, source?: {
  clip: AudioClip; mode: GenerationArrangement["mode"]; range?: { start: number; end: number } | null; extensionDuration?: number;
}) {
  // Subscribe to context data only; metering and background progress are unrelated.
  const data = useDAWStore(useShallow(state => ({ tempo: state.transport.tempo, cursor: state.transport.currentTime,
    tempoMarkers: state.tempoMarkers, timeSignature: state.timeSignature, chordTrack: state.chordTrack,
    regions: state.regions, timeSelection: state.timeSelection })));
  try {
    const state = useDAWStore.getState();
    const context = captureGenerationArrangement(state, params, source);
    return { context, params: applyGenerationArrangement(params, modelId, context), error: "", regions: data.regions };
  } catch (error) { return { context: undefined, params, error: error instanceof Error ? error.message : String(error), regions: data.regions }; }
}

export function ArrangementGenerationControls({ params, preview, onChange, disabled, source = false }: {
  params: Record<string, unknown>; preview: ReturnType<typeof useArrangementGenerationPreview>;
  onChange: (params: Record<string, unknown>) => void; disabled: boolean; source?: boolean;
}) {
  const running = useDAWStore(useShallow(state => ({ record: disabled ? [...state.aiGenerationHistory].reverse().find(record => record.status === "queued" || record.status === "running") : undefined })));
  let context = preview.context;
  try { if (running.record) context = readGenerationArrangement(running.record.params) ?? context; } catch { /* Keep the validated live preview. */ }
  const error = disabled && running.record ? "" : preview.error;
  return <section aria-label="Arrangement target" className="space-y-3 rounded border border-neutral-700 bg-neutral-950/50 p-4">
    <p className="text-sm font-semibold">{running.record ? "Captured arrangement target" : "Arrangement target"}</p>
    {!source && <Select label="Generate for" value={String(params.arrangementTarget ?? "cursor")} disabled={disabled}
      onChange={value => onChange({ ...params, arrangementTarget: value })} fullWidth
      options={[{ value: "cursor", label: "Cursor (use requested duration)" }, { value: "selection", label: "Time selection" },
        ...preview.regions.map(region => ({ value: `region:${region.id}`, label: `Section: ${region.name || "Untitled"}` }))]} />}
    <Checkbox label="Use arrangement tempo, meter, key and chords" checked={params.useArrangementContext === true} disabled={disabled}
      onChange={event => onChange({ ...params, useArrangementContext: event.target.checked })} />
    {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : context && <>
      <p className="break-words text-sm">{context.target}: {context.start.toFixed(2)}–{context.end.toFixed(2)} s</p>
      {context.musical && <p className="break-words text-xs text-daw-text-secondary">{context.guidance}</p>}
      <p className="text-xs leading-5 text-daw-text-secondary">
        {source ? "The source file is used before track FX. Replacements and variations are separate alternatives; the original stays intact. " : "Overlapping output is placed on an alternative track. "}
        {context.bounded ? "Placement stops at this boundary. Short model output is kept short. " : "The cursor is captured when you generate. "}
        Musical context guides the model; tempo changes and exact chord or key adherence are not guaranteed. Compare or mute alternatives before playback.
      </p>
    </>}
  </section>;
}

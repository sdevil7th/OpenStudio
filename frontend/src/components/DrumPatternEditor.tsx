import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { nativeBridge, type BuiltInPluginSchema } from "../services/NativeBridge";
import { DrumPatternPreviewController, emptyDrumPreview, type DrumPreviewAddress } from "../services/drumPatternPreview";
import { compileDrumPattern, DRUM_STEP_SIZES, drumClipIsCurrent, patternFromSequencer } from "../utils/drumPatterns";
import { getProjectEpoch } from "../utils/projectLifetime";
import { drumPadFromSchema } from "./builtin/instrumentDrumPads";
import { Button, Input, Modal, NativeSelect } from "./ui";

// Text/number gestures commit once on blur/Enter, rather than creating an undo
// record for each intermediate keystroke (including temporary empty values).
function NumberField({ value, label, change, min, max, step = 1, disabled = false }: {
  value: number; label: string; change: (value: number) => void; min: number; max: number; step?: number; disabled?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return <Input type="number" label={label} aria-label={label} value={draft} min={min} max={max} step={step} disabled={disabled} fullWidth inputClassName="min-w-0" className="w-28 max-w-full"
    onChange={e => setDraft(e.target.value)} onBlur={() => {
      const parsed = Number(draft);
      if (draft.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max && (step !== 1 || Number.isInteger(parsed))) { if (parsed !== value) change(parsed); }
      setDraft(String(value));
    }} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
function TextField({ value, label, change, disabled = false }: { value: string; label: string; change: (value: string) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <Input label={label} aria-label={label} value={draft} maxLength={80} disabled={disabled} fullWidth inputClassName="min-w-0" className="w-44 max-w-full"
    onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft.trim() && draft.trim() !== value) change(draft.trim()); setDraft(value); }}
    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

export function DrumPatternEditor() {
  const s = useDAWStore(useShallow(state => ({ pattern: state.stepSequencer, library: state.drumPatterns, target: state.drumPatternTarget,
    tracks: state.tracks, selectedTrackId: state.selectedTrackId, error: state.drumPatternError, busy: state.drumTrackBusy,
    tempo: state.transport.tempo, markers: state.tempoMarkers, recording: state.transport.isRecording,
    locked: state.globalLocked || state.lockSettings.items, mode: state.showDrumEditor, close: state.closeDrumEditor,
    edit: state.editDrumPattern, lane: state.editDrumLane, step: state.editDrumStep, toggle: state.toggleStep,
    select: state.selectDrumStep, count: state.setStepCount, grid: state.setStepSize, clear: state.clearStepSequencer,
    save: state.saveDrumPattern, load: state.loadDrumPattern, remove: state.deleteDrumPattern, fresh: state.newDrumPattern,
    createTrack: state.createDrumTrack, insert: state.generateMIDIClipFromSteps, update: state.updateDrumPatternClip,
    canUndo: state.canUndo, canRedo: state.canRedo,
  })));
  const [trackId, setTrackId] = useState(s.selectedTrackId ?? ""), [start, setStart] = useState(useDAWStore.getState().transport.currentTime);
  const [repeats, setRepeats] = useState(1), [libraryId, setLibraryId] = useState("");
  const [schema, setSchema] = useState<BuiltInPluginSchema | null>(null), [preview, setPreview] = useState({ ...emptyDrumPreview });
  const [localError, setLocalError] = useState("");
  const auditionRevision = useRef(0);
  const audition = useRef<DrumPatternPreviewController | null>(null), gridRef = useRef<HTMLDivElement>(null);
  const tracks = s.tracks.filter(track => ["midi", "instrument"].includes(track.type));
  const track = tracks.find(track => track.id === trackId), disabled = s.locked || s.recording || !!s.busy;
  const targetTrack = s.tracks.find(track => track.id === s.target?.trackId), targetClip = targetTrack?.midiClips?.find(clip => clip.id === s.target?.clipId);
  const p = s.pattern, row = p.selectedPitch, col = p.selectedStep;
  const patternKey = JSON.stringify(patternFromSequencer(p));
  useEffect(() => {
    if (!tracks.some(track => track.id === trackId)) setTrackId(tracks[0]?.id ?? "");
  }, [s.tracks, trackId]); // Track deletion/undo must not leave a stale destination.
  useEffect(() => {
    if (!s.target) return;
    const state = useDAWStore.getState(), target = state.tracks.find(track => track.id === s.target?.trackId)?.midiClips?.find(clip => clip.id === s.target?.clipId);
    if (target) { setTrackId(s.target.trackId); setStart(target.startTime); setRepeats(target.drumPattern?.repeats ?? 1); }
  }, [s.target]);
  useEffect(() => {
    const controller = new DrumPatternPreviewController(nativeBridge, setPreview); audition.current = controller;
    const interval = window.setInterval(() => void controller.poll(), 150);
    return () => { window.clearInterval(interval); controller.dispose(); audition.current = null; };
  }, []);
  useEffect(() => {
    ++auditionRevision.current; void audition.current?.stop();
    let alive = true; setSchema(null);
    const refresh = async () => {
      try {
        const effects = trackId ? await nativeBridge.getTrackFX(trackId) : [];
        const index = effects.findIndex(effect => effect.name === "OpenStudio Drums");
        const next = index >= 0 ? await nativeBridge.getBuiltInPluginSchema({ trackId, chain: "track", fxIndex: index }) : null;
        if (alive) setSchema(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      } catch { if (alive) setSchema(null); }
    };
    void refresh(); const interval = window.setInterval(() => void refresh(), 1500);
    return () => { alive = false; window.clearInterval(interval); };
  }, [trackId, track?.trackFxCount]);
  useEffect(() => { ++auditionRevision.current; void audition.current?.stop(); }, [patternKey, s.tempo, s.markers, s.recording, s.locked, track?.frozen, schema?.instanceId, start, repeats]);
  useEffect(() => registerScopedActionExecutor({ kind: "modal" }, id => {
    if (id !== "edit.undo" && id !== "edit.redo") return "unmatched";
    const state = useDAWStore.getState(); if (id === "edit.undo") state.undo(); else state.redo(); return "handled";
  }, ["edit.undo", "edit.redo"]), []);
  const listen = async (lane?: number) => {
    setLocalError(""); const ticket = ++auditionRevision.current;
    try {
      const state = useDAWStore.getState(), epoch = getProjectEpoch(), pattern = state.stepSequencer;
      const selected = state.tracks.find(track => track.id === trackId);
      if (!selected || selected.frozen || disabled) return;
      const effects = await nativeBridge.getTrackFX(trackId), index = effects.findIndex(effect => effect.name === "OpenStudio Drums");
      if (index < 0) { setLocalError("Audition requires OpenStudio Drums in the selected track's FX chain. You can insert MIDI into any MIDI or instrument track."); return; }
      const currentSchema = await nativeBridge.getBuiltInPluginSchema({ trackId, chain: "track", fxIndex: index });
      const address: DrumPreviewAddress = { trackId, fxIndex: index, instanceId: currentSchema.instanceId ?? "" };
      if (!address.instanceId) throw new Error("The instrument is no longer available.");
      const request = lane === undefined ? compileDrumPattern(pattern, start, state.transport.tempo, state.tempoMarkers, repeats) : {
        duration: .2, events: [
          { timestamp: 0, type: "noteOn" as const, note: pattern.notes[lane], channel: pattern.channel, velocity: pattern.velocities[lane][pattern.selectedStep] },
          { timestamp: .1, type: "noteOff" as const, note: pattern.notes[lane], channel: pattern.channel, velocity: 0 },
        ],
      };
      await audition.current?.start(address, request, () => {
        const live = useDAWStore.getState();
        return ticket === auditionRevision.current && epoch === getProjectEpoch() && (live.showDrumEditor || live.showStepSequencer) && JSON.stringify(patternFromSequencer(live.stepSequencer)) === JSON.stringify(patternFromSequencer(pattern))
          && live.tracks.some(track => track.id === trackId && !track.frozen) && !live.globalLocked && !live.lockSettings.items && !live.transport.isRecording;
      });
    } catch (error) { setLocalError(String(error)); }
  };
  const arrow = (event: KeyboardEvent<HTMLButtonElement>, r: number, c: number) => {
    const directions: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    const delta = directions[event.key]; if (!delta) return;
    event.preventDefault(); event.stopPropagation();
    const nextRow = Math.max(0, Math.min(p.pitchCount - 1, r + delta[0])), nextCol = Math.max(0, Math.min(p.stepCount - 1, c + delta[1]));
    s.select(nextRow, nextCol); gridRef.current?.querySelector<HTMLButtonElement>(`[data-drum-cell="${nextRow}-${nextCol}"]`)?.focus();
  };
  return <Modal isOpen onClose={s.close} title={s.mode ? "Drum editor & step sequencer" : "Step sequencer"} size="xl" fullHeight>
    <div className="flex min-w-0 flex-col gap-3 p-4 text-sm">
      <p className="text-daw-text-secondary">Build a pattern, audition the stock kit, then insert ordinary MIDI. Arrow keys move between steps; Enter toggles a hit.</p>
      <div className="flex flex-wrap items-end gap-2">
        <NativeSelect label="Destination track" value={trackId} onChange={id => setTrackId(String(id))} options={[{ value: "", label: "Choose a MIDI / instrument track" }, ...tracks.map(track => ({ value: track.id, label: track.name }))]} />
        <Button disabled={disabled} onClick={() => void s.createTrack().then(id => { if (id) setTrackId(id); })}>{s.busy ? "Creating drums…" : "Create drum track"}</Button>
        <Button disabled={!s.canUndo || s.recording} onClick={() => useDAWStore.getState().undo()}>Undo</Button>
        <Button disabled={!s.canRedo || s.recording} onClick={() => useDAWStore.getState().redo()}>Redo</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <TextField label="Pattern name" value={p.name} change={name => s.edit({ name })} disabled={disabled} />
        <NumberField label="Steps" value={p.stepCount} min={4} max={64} change={s.count} disabled={disabled} />
        <NativeSelect label="Step grid" value={p.stepSize} onChange={size => s.grid(String(size))} disabled={disabled} options={Object.keys(DRUM_STEP_SIZES).map(value => ({ value, label: value.endsWith("T") ? `${value.slice(0, -1)} triplet` : value }))} />
        <NumberField label="Swing (%)" value={p.swing} min={0} max={100} change={swing => s.edit({ swing })} disabled={disabled} />
        <NumberField label="MIDI channel" value={p.channel} min={1} max={16} change={channel => s.edit({ channel })} disabled={disabled} />
        <Button disabled={disabled} onClick={() => s.edit({ seed: p.seed >= 2147483647 ? 1 : p.seed + 1 })}>New variation</Button>
        <span className="pb-2 text-daw-text-secondary">Variation {p.seed}</span>
      </div>
      <div ref={gridRef} className="max-h-[48vh] overflow-auto rounded border border-daw-border" tabIndex={0} aria-label="Drum steps, scroll for more lanes or steps">
        <table className="w-max border-separate border-spacing-1 text-xs">
          <caption className="sr-only">Drum pattern. Each row is a MIDI note; each column is a step.</caption>
          <thead><tr><th scope="col" className="sticky left-0 z-10 min-w-44 bg-daw-panel px-2 text-left">Lane / MIDI note</th>
            {Array.from({ length: p.stepCount }, (_, c) => <th scope="col" key={c} className="min-w-8">{c + 1}</th>)}</tr></thead>
          <tbody>{p.notes.map((note, r) => {
            const mapping = schema ? drumPadFromSchema(schema, note) : null;
            return <tr key={r} className={p.mutedRows[r] ? "opacity-60" : ""}>
              <th scope="row" className="sticky left-0 z-10 bg-daw-panel text-left">
                <button type="button" className={`min-h-8 w-44 truncate rounded px-2 text-left focus-visible:outline-2 focus-visible:outline-daw-accent ${r === row ? "bg-daw-accent/20" : "hover:bg-daw-border"}`}
                  onClick={() => s.select(r, col)} title={mapping ? `Input ${note}: ${mapping.label}` : `MIDI input ${note}`}>
                  {p.laneNames[r]} · {note}{p.mutedRows[r] ? " · muted" : ""}{mapping?.ignored ? " · ignored" : ""}
                </button>
              </th>
              {p.steps[r].map((on, c) => <td key={c}><button type="button" data-drum-cell={`${r}-${c}`} aria-label={`${p.laneNames[r]} step ${c + 1}`} aria-pressed={on}
                tabIndex={r === row && c === col ? 0 : -1} disabled={disabled} onFocus={() => s.select(r, c)} onKeyDown={e => arrow(e, r, c)}
                onClick={() => s.toggle(r, c)} title={`Velocity ${p.velocities[r][c]}, chance ${p.probabilities[r][c]}%, gate ${p.gates[r][c]}%`}
                className={`h-8 w-8 rounded border text-[10px] focus-visible:outline-2 focus-visible:outline-daw-text ${on ? "border-daw-accent bg-daw-accent text-white" : c % 4 === 0 ? "border-daw-border bg-daw-border" : "border-daw-border bg-daw-dark"} ${r === row && c === col ? "ring-2 ring-amber-300" : ""}`}>
                {on ? p.velocities[r][c] : <span className="sr-only">Off</span>}
              </button></td>)}
            </tr>;
          })}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-2" aria-label="Selected lane and step">
        <TextField label="Lane name" value={p.laneNames[row]} change={name => s.lane(row, { name })} disabled={disabled} />
        <NumberField label="Lane MIDI note" value={p.notes[row]} min={0} max={127} change={note => s.lane(row, { note })} disabled={disabled} />
        <Button disabled={disabled} active={p.mutedRows[row]} onClick={() => s.lane(row, { muted: !p.mutedRows[row] })}>{p.mutedRows[row] ? "Unmute lane" : "Mute lane"}</Button>
        <Button disabled={disabled || !track || track.frozen} onClick={() => void listen(row)}>Audition lane</Button>
        <NumberField label={`Step ${col + 1} velocity`} value={p.velocities[row][col]} min={1} max={127} change={velocity => s.step(row, col, { velocity })} disabled={disabled} />
        <NumberField label="Chance (%)" value={p.probabilities[row][col]} min={0} max={100} change={probability => s.step(row, col, { probability })} disabled={disabled} />
        <NumberField label="Gate (%)" value={p.gates[row][col]} min={1} max={100} change={gate => s.step(row, col, { gate })} disabled={disabled} />
      </div>
      {schema && <p className="text-daw-text-secondary">Kit mapping for MIDI {p.notes[row]}: {drumPadFromSchema(schema, p.notes[row]).label}. Edit the kit and output routing in the track FX editor.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <NativeSelect label="Saved project patterns" value={libraryId} onChange={id => setLibraryId(String(id))} options={[{ value: "", label: "Choose a saved pattern" }, ...s.library.map(pattern => ({ value: pattern.id, label: pattern.name }))]} />
        <Button disabled={disabled} onClick={s.save}>Save pattern</Button>
        <Button disabled={disabled || !s.library.some(pattern => pattern.id === libraryId)} onClick={() => s.load(libraryId)}>Load pattern</Button>
        <Button disabled={disabled || !s.library.some(pattern => pattern.id === libraryId)} onClick={() => s.remove(libraryId)}>Delete saved pattern</Button>
        <Button disabled={disabled} onClick={() => s.edit({ id: crypto.randomUUID(), name: `${p.name.slice(0, 75)} copy` })}>Copy pattern</Button>
        <Button disabled={disabled} onClick={s.fresh}>New pattern</Button>
        <Button disabled={disabled} onClick={s.clear}>Clear hits</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <NumberField label="Insert at (s)" value={start} min={0} max={1e9} step={.001} change={setStart} />
        <Button onClick={() => setStart(useDAWStore.getState().transport.currentTime)}>Use playhead</Button>
        <NumberField label="Repeats" value={repeats} min={1} max={16} change={setRepeats} />
        <Button disabled={disabled || !track || track.frozen} onClick={() => void listen()}>Preview pattern</Button>
        <Button disabled={!preview.busy && !["playing", "loading"].includes(preview.audio.state)} onClick={() => { ++auditionRevision.current; void audition.current?.stop(); }}>Stop audition</Button>
        <NumberField label="Audition level (dB)" value={preview.audio.volumeDb} min={-60} max={0} change={value => void audition.current?.volume(value)} />
        <Button variant="primary" disabled={disabled || !track || track.frozen} onClick={() => s.insert(trackId, start, repeats)}>{s.target ? "Insert copy as MIDI" : "Insert as MIDI"}</Button>
        <Button disabled={disabled || !targetClip || targetClip.locked || !!targetTrack?.frozen || !drumClipIsCurrent(targetClip)} onClick={s.update}>Update pattern clip</Button>
      </div>
      <p className="text-daw-text-secondary">Chance is baked for each variation and repeat. Audition uses the stock kit alone in stereo, bypasses mixer FX, and includes up to 4 seconds of tail. Inserted MIDI captures the current tempo map.</p>
      {targetClip && !drumClipIsCurrent(targetClip) && <p role="status">This clip has later MIDI, trim, loop or mute edits. Insert a copy to preserve them.</p>}
      <p role="status" aria-live="polite">{preview.busy ? "Rendering drum audition…" : preview.audio.state === "playing" ? `Audition ${preview.audio.position.toFixed(1)} / ${preview.audio.duration.toFixed(1)} s` : ""}{preview.tailTruncated ? " · Audition tail limited to 4 seconds." : ""}</p>
      {(s.error || localError || preview.error || preview.audio.error) && <p role="alert" className="text-red-300">{s.error || localError || preview.error || preview.audio.error}</p>}
    </div>
  </Modal>;
}

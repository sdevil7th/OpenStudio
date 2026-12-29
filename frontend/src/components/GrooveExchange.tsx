import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { musicalWarpClock } from "../utils/audioWarp";
import { previewMIDIGroove } from "../utils/grooveExchange";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { GrooveFileControls } from "./GrooveFileControls";
import { Button, Input, Modal, NativeSelect } from "./ui";

const grids = [{ value: 1, label: "1/4" }, { value: .5, label: "1/8" }, { value: .25, label: "1/16" },
  { value: .125, label: "1/32" }, { value: 1 / 3, label: "1/8 triplet" }, { value: 1 / 6, label: "1/16 triplet" }];
export function GrooveExchange() {
  const { open, target, tracks, grooves, id, tempo, tempoMarkers, locked, recording, playing, busy, error, canUndo, canRedo, historyError, selectedIds, primaryId } = useDAWStore(useShallow(state => ({
    open: state.showGrooveExchange, target: state.grooveExchangeTarget, tracks: state.tracks, grooves: state.timingGrooves,
    id: state.grooveExchangeId, tempo: state.transport.tempo, tempoMarkers: state.tempoMarkers, locked: state.globalLocked || state.lockSettings.items,
    recording: state.transport.isRecording, playing: state.transport.isPlaying, busy: state.historyBusy, error: state.grooveExchangeError,
    canUndo: state.canUndo, canRedo: state.canRedo, historyError: state.historyError, selectedIds: state.selectedClipIds, primaryId: state.selectedClipId,
  })));
  const [timing, setTiming] = useState(100), [velocity, setVelocity] = useState(100), [swing, setSwing] = useState(0);
  const [grid, setGrid] = useState(.25), [steps, setSteps] = useState(16), [name, setName] = useState("My MIDI groove"), [localError, setLocalError] = useState("");
  const track = tracks.find(item => item.id === target?.trackId), clip = track?.midiClips.find(item => item.id === target?.clipId);
  const groove = grooves.find(item => item.id === id) ?? grooves[0];
  const clock = useMemo(() => musicalWarpClock(tempo, tempoMarkers), [tempo, tempoMarkers]);
  const settings = useMemo(() => ({ timingStrength: timing / 100, velocityStrength: velocity / 100, swing: swing / 100 }), [timing, velocity, swing]);
  const preview = useMemo(() => {
    try { return { result: clip && groove ? previewMIDIGroove(clip, groove, settings, clock) : null, error: "" }; }
    catch (error) { return { result: null, error: String(error) }; }
  }, [clip, groove, settings, clock]);
  useEffect(() => registerScopedActionExecutor({ kind: "modal" }, action => {
    const state = useDAWStore.getState();
    if (action === "edit.undo" && state.canUndo) state.undo();
    else if (action === "edit.redo" && state.canRedo) state.redo();
    else return "unmatched";
    return "handled";
  }, ["edit.undo", "edit.redo"]), []);
  const disabled = locked || recording || playing || busy || !!track?.frozen || !!clip?.locked;
  const midiClips = tracks.flatMap(track => track.midiClips.map(clip => ({ value: JSON.stringify([track.id, clip.id]), label: `${track.name} · ${clip.name}` })));
  const audioClip = tracks.flatMap(track => track.clips).find(clip => selectedIds.includes(clip.id) || primaryId === clip.id);
  return <Modal isOpen={open} onClose={() => useDAWStore.getState().closeGrooveExchange()} title="Groove Exchange" size="xl" fullHeight>
    <div className="space-y-4 p-4">
      <p className="text-sm text-daw-text-secondary">Exchange timing and velocity patterns between projects. Preview is visual; MIDI edits apply to all fully visible notes in one source pass. Controller times stay unchanged.</p>
      <div className="flex flex-wrap items-end gap-3">
        <NativeSelect label="Project groove" value={groove?.id ?? ""} disabled={busy}
          options={grooves.length ? grooves.map(item => ({ value: item.id, label: item.name })) : [{ value: "", label: "Import or capture a groove" }]}
          onChange={value => useDAWStore.setState({ grooveExchangeId: String(value) })} />
        <GrooveFileControls groove={groove} disabled={busy} onImported={id => useDAWStore.setState({ grooveExchangeId: id })} />
        <Button variant="ghost" disabled={busy || !groove} onClick={() => { if (groove) useDAWStore.getState().deleteTimingGroove(groove.id); }}>Remove project groove</Button>
      </div>
      {groove && <section className="space-y-2 rounded border border-daw-border p-3" aria-label="Stored groove pattern">
        <p className="text-xs text-daw-text-muted">{groove.offsets.length} steps · grid {grids.find(item => Math.abs(item.value - groove.gridBeats) < 1e-9)?.label ?? `${groove.gridBeats.toFixed(4)} quarter notes`} · {groove.velocities ? "timing and velocity targets" : "timing only"} · aligned to project start</p>
        <svg viewBox="0 0 640 100" className="h-24 w-full rounded bg-daw-dark" role="img" aria-label="Stored timing offsets and velocity targets">
          {groove.offsets.map((offset, i) => {
            const cell = 640 / groove.offsets.length, x = (i + .5) * cell, shifted = x + offset / groove.gridBeats * cell;
            return <g key={i}><line x1={x} x2={x} y1={4} y2={96} stroke="#555" />
              <line x1={x} x2={shifted} y1={18} y2={18} stroke="#fbbf24" /><circle cx={shifted} cy={18} r={3} fill="#38bdf8" />
              {groove.velocities?.[i] != null && <rect x={x - cell * .25} width={cell * .5} y={94 - groove.velocities[i]! / 127 * 58}
                height={groove.velocities[i]! / 127 * 58} fill="#38bdf8" />}</g>;
          })}
        </svg>
      </section>}
      <section className="space-y-3 rounded border border-daw-border p-3" aria-label="MIDI groove editing">
        <NativeSelect label="MIDI clip" value={target ? JSON.stringify([target.trackId, target.clipId]) : ""} disabled={busy}
          options={midiClips.length ? midiClips : [{ value: "", label: "No MIDI clips in this project" }]} onChange={value => {
            const [trackId, clipId] = JSON.parse(String(value)); useDAWStore.setState({ grooveExchangeTarget: { trackId, clipId } });
          }} />
        <div className="flex flex-wrap items-end gap-3">
          <Input label="Timing strength (%)" fullWidth type="number" min={0} max={100} value={timing} className="w-36" onChange={event => setTiming(Math.max(0, Math.min(100, Number(event.target.value))))} />
          <Input label="Velocity strength (%)" fullWidth type="number" min={0} max={100} value={velocity} className="w-36" onChange={event => setVelocity(Math.max(0, Math.min(100, Number(event.target.value))))} />
          <Input label="Swing (%)" fullWidth type="number" min={0} max={100} value={swing} className="w-28" onChange={event => setSwing(Math.max(0, Math.min(100, Number(event.target.value))))} />
        </div>
        {preview.result && <>
          <p role="status" className="text-sm">{preview.result.changed} notes would change · {preview.result.skipped} boundary/inactive notes kept · duration and source window kept</p>
          <div className="max-w-full overflow-x-auto" tabIndex={0} aria-label="MIDI before and after preview">
            <table className="w-full text-left text-xs tabular-nums"><thead><tr><th>Note</th><th>Before (s)</th><th>After (s)</th><th>Velocity</th></tr></thead>
              <tbody>{preview.result.rows.slice(0, 16).map(row => <tr key={row.id}><td>{row.note}</td><td>{row.before.toFixed(4)}</td><td>{row.after.toFixed(4)}</td><td>{row.velocityBefore} → {row.velocityAfter}</td></tr>)}</tbody>
            </table>
          </div>
        </>}
        <Button disabled={disabled || !target || !preview.result?.changed} onClick={() => {
          if (target && groove) void useDAWStore.getState().applyTimingGrooveToMIDI(target.trackId, target.clipId, groove.id, settings);
        }}>Apply groove to MIDI clip</Button>
        <p className="text-xs text-daw-text-muted">Stop playback before applying. Repeated source loops must first become a single pass. Each application is one Undo step.</p>
      </section>
      <section className="flex flex-wrap items-end gap-3" aria-label="Capture MIDI groove">
        <Input label="Groove name" fullWidth maxLength={80} value={name} className="w-44" onChange={event => setName(event.target.value)} />
        <NativeSelect label="Capture grid" value={grid} options={grids} onChange={value => setGrid(Number(value))} />
        <Input label="Pattern steps" fullWidth type="number" min={2} max={64} value={steps} className="w-28" onChange={event => setSteps(Number(event.target.value))} />
        <Button disabled={busy || recording || !target} onClick={() => {
          try { if (target) useDAWStore.getState().captureMIDITimingGroove(target.trackId, target.clipId, name, grid, steps); setLocalError(""); }
          catch (error) { setLocalError(String(error)); }
        }}>Capture from MIDI clip</Button>
      </section>
      <p className="text-xs text-daw-text-muted">Capture averages hits and velocities per project grid step; empty velocity steps leave notes unchanged. Projects hold up to 64 grooves. Audio anchors use timing only.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!audioClip || busy} onClick={() => { if (!audioClip) return; useDAWStore.setState({ grooveExchangeId: groove?.id ?? "" }); useDAWStore.getState().closeGrooveExchange(); useDAWStore.getState().openAudioWarpEditor(audioClip.id); }}>Use with selected audio anchors…</Button>
        <Button variant="ghost" disabled={!canUndo || busy} onClick={() => useDAWStore.getState().undo()}>Undo groove edit</Button>
        <Button variant="ghost" disabled={!canRedo || busy} onClick={() => useDAWStore.getState().redo()}>Redo groove edit</Button>
      </div>
      {(localError || preview.error || error || historyError) && <p role="alert" className="break-words text-sm text-orange-300">{localError || preview.error || error || historyError}</p>}
    </div>
  </Modal>;
}

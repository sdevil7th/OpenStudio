import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { useDAWStore } from "../store/useDAWStore";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { audioWarpSource, captureTimingGroove, cloneWarpData, identityWarp, mapWarpTime, musicalWarpClock, quantizeWarpMarkers, validateWarpMap, warpIsCurrent, type WarpMarker } from "../utils/audioWarp";
import { getProjectEpoch } from "../utils/projectLifetime";
import { matchesActionShortcut } from "../utils/globalShortcutDispatcher";
import { isEditableShortcutTarget } from "../utils/shortcutContext";
import { Button, Input, Modal, NativeSelect } from "./ui";
import { GrooveFileControls } from "./GrooveFileControls";

type EditorStep = { kind: "draft"; before: WarpMarker[]; after: WarpMarker[] } | { kind: "project" };
interface DraftHistory { past: EditorStep[]; future: EditorStep[] }
const gridOptions = [{ value: 1, label: "1/4" }, { value: .5, label: "1/8" }, { value: .25, label: "1/16" }, { value: .125, label: "1/32" }, { value: 1 / 3, label: "1/8 triplet" }, { value: 1 / 6, label: "1/16 triplet" }];
export function AudioWarpEditor() {
  const { target, tracks, job, error, close, cancel, analyze, apply, restore, grooves, saveGroove, deleteGroove, tempo, tempoMarkers, recording, locked, canUndo, canRedo } = useDAWStore(useShallow(state => ({
    target: state.audioWarpTarget, tracks: state.tracks, job: state.audioWarpJob, error: state.audioWarpError,
    close: state.closeAudioWarpEditor, cancel: state.cancelAudioWarpWork, analyze: state.analyzeAudioWarp, apply: state.applyAudioWarp, restore: state.restoreAudioWarp,
    grooves: state.timingGrooves, saveGroove: state.saveTimingGroove, deleteGroove: state.deleteTimingGroove,
    tempo: state.transport.tempo, tempoMarkers: state.tempoMarkers, recording: state.transport.isRecording,
    locked: state.globalLocked || state.lockSettings.items, canUndo: state.canUndo, canRedo: state.canRedo,
  })));
  const track = tracks.find(track => track.clips.some(clip => clip.id === target)), clip = track?.clips.find(clip => clip.id === target);
  const [useCurrent, setUseCurrent] = useState(false);
  const source = useMemo(() => clip ? audioWarpSource(clip, useCurrent) : null, [clip, useCurrent]);
  const [markers, setMarkers] = useState<WarpMarker[]>([]), markersRef = useRef(markers);
  const [history, setHistory] = useState<DraftHistory>({ past: [], future: [] });
  const [selectedId, setSelectedId] = useState("");
  const [newTime, setNewTime] = useState(0), [grid, setGrid] = useState(0.25), [strength, setStrength] = useState(100), [swing, setSwing] = useState(0);
  const [sensitivity, setSensitivity] = useState(0.5), [grooveId, setGrooveId] = useState(() => useDAWStore.getState().grooveExchangeId), [grooveName, setGrooveName] = useState("My timing groove");
  const [peaks, setPeaks] = useState<{ min: number; max: number }[]>([]), [waveformError, setWaveformError] = useState("");
  const [preview, setPreview] = useState({ ...emptyMediaPreview }), audition = useRef<MediaPreviewController | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: string; before: WarpMarker[]; extent: number } | null>(null);
  const undoRef = useRef<(redo: boolean) => void>(() => undefined);
  const clock = useMemo(() => musicalWarpClock(tempo, tempoMarkers), [tempo, tempoMarkers]);
  const disabled = locked || recording || !!track?.frozen || !!clip?.locked;
  const staleSource = !!(clip?.warp && !useCurrent && !warpIsCurrent(clip));
  const selectedGroove = grooves.find(groove => groove.id === grooveId);
  useEffect(() => { if (grooveId && !selectedGroove) setGrooveId(""); }, [grooveId, selectedGroove]);
  const problem = source ? validateWarpMap(markers, source.duration, source.sampleRate ?? 48000) : "The clip is no longer available.";
  const extent = drag.current?.extent ?? Math.max(source?.duration ?? 1, ...markers.map(marker => Number.isFinite(marker.target) ? marker.target : 0)) * 1.15;
  const selected = markers.find(marker => marker.id === selectedId);
  const setDraft = (next: WarpMarker[]) => { markersRef.current = next; setMarkers(next); };
  const change = (next: WarpMarker[], before = markersRef.current) => {
    if (JSON.stringify(next) === JSON.stringify(before)) { setDraft(next); return; }
    setHistory(history => ({ past: [...history.past.slice(-99), { kind: "draft", before: cloneWarpData(before), after: cloneWarpData(next) }], future: [] })); setDraft(cloneWarpData(next));
  };
  undoRef.current = redo => {
    cancel(); void audition.current?.stop();
    const stack = redo ? history.future : history.past;
    if (stack.length) {
      const step = stack[stack.length - 1];
      setHistory(previous => redo ? { past: [...previous.past, step], future: previous.future.slice(0, -1) }
        : { past: previous.past.slice(0, -1), future: [...previous.future, step] });
      if (step.kind === "draft") setDraft(cloneWarpData(redo ? step.after : step.before));
      else { const state = useDAWStore.getState(); if (redo) state.redo(); else state.undo(); }
    } else { const state = useDAWStore.getState(); if (redo) state.redo(); else state.undo(); }
  };
  useEffect(() => registerScopedActionExecutor({ kind: "modal" }, id => {
    if (id !== "edit.undo" && id !== "edit.redo") return "unmatched";
    undoRef.current(id === "edit.redo"); return "handled";
  }, ["edit.undo", "edit.redo"]), []);
  useEffect(() => {
    cancel(); void audition.current?.stop(); drag.current = null; setDragging(false);
    const initial = !useCurrent && clip?.warp ? cloneWarpData(clip.warp.markers) : source ? identityWarp(source.duration) : [];
    markersRef.current = initial; setMarkers(initial); setHistory({ past: [], future: [] }); setSelectedId(initial[1]?.id ?? ""); setNewTime((source?.duration ?? 0) / 2);
  }, [clip, source, useCurrent, cancel]);
  useEffect(() => {
    const controller = new MediaPreviewController(nativeBridge, setPreview); audition.current = controller;
    const epoch = getProjectEpoch(), timer = window.setInterval(() => {
      if (epoch !== getProjectEpoch()) { controller.dispose(); cancel(); close(); }
      else void controller.poll();
    }, 150);
    const leave = () => { cancel(); void controller.stop(); };
    window.addEventListener("pagehide", leave);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", leave); controller.dispose(); cancel(); audition.current = null; };
  }, [cancel, close]);
  useEffect(() => {
    let current = true; setPeaks([]); setWaveformError("");
    if (!source) return;
    void (async () => {
      const rate = source.sampleRate ?? (await nativeBridge.probeMediaFile(source.filePath))?.sampleRate;
      if (!rate || !Number.isFinite(rate)) throw new Error("Source sample rate is unavailable.");
      if (!current) return [];
      const stride = Math.max(1, Math.ceil(source.duration * rate / 800));
      return nativeBridge.getWaveformPeaks(source.filePath, stride, Math.floor(source.offset * rate), 800,
        Math.floor(source.offset * rate), Math.ceil((source.offset + source.duration) * rate));
    })().then(data => {
      if (current) setPeaks(data.map(peak => ({ min: Math.min(0, ...peak.channels.map(channel => channel.min)), max: Math.max(0, ...peak.channels.map(channel => channel.max)) })));
    }).catch(() => { if (current) setWaveformError("Waveform unavailable; source audition may still work."); });
    return () => { current = false; };
  }, [source]);
  const addMarker = (time: number) => {
    if (!source || markers.length >= 1024 || time <= 0 || time >= source.duration || markers.some(marker => Math.abs(marker.source - time) < 0.001)) return;
    const marker = { id: crypto.randomUUID(), source: time, target: mapWarpTime(markers, time) };
    change([...markers, marker].sort((a, b) => a.source - b.source)); setSelectedId(marker.id);
  };
  const detect = async () => {
    const atSource = source, atMarkers = markersRef.current;
    const times = await analyze(useCurrent, sensitivity);
    if (!times || !atSource || markersRef.current !== atMarkers) return;
    const interior = times.filter(time => Number.isFinite(time) && time > 0.001 && time < atSource.duration - 0.001).slice(0, 1022)
      .map(time => ({ id: crypto.randomUUID(), source: time, target: mapWarpTime(atMarkers, time) }));
    change([atMarkers[0], ...interior, atMarkers[atMarkers.length - 1]]);
  };
  const auditionClip = (rendered: boolean) => {
    const item = rendered ? clip : source;
    if (item) void audition.current?.start(item.filePath, { start: item.offset, end: item.offset + item.duration });
  };
  const projectGrooveEdit = (edit: () => void) => {
    const before = useDAWStore.getState().timingGrooves; edit();
    if (useDAWStore.getState().timingGrooves !== before) setHistory(history => ({ past: [...history.past.slice(-99), { kind: "project" }], future: [] }));
  };
  const waveform = (warped: boolean) => peaks.map((peak, i) => {
    const time = i / 800 * (source?.duration ?? 0), mapped = warped && !problem ? mapWarpTime(markers, time) : time;
    return `M${mapped / extent * 800},${30 - peak.max * 25}V${30 - peak.min * 25}`;
  }).join(" ");
  const onClose = () => { void audition.current?.stop(); close(); };
  return <Modal isOpen={!!target} onClose={onClose} title={`Audio warp & grooves${clip ? ` · ${clip.name}` : ""}`} size="xl" fullHeight>
    <div className="flex min-w-0 shrink-0 flex-col gap-3 p-4" onKeyDown={event => {
      if (event.defaultPrevented || isEditableShortcutTarget(event.target)) return;
      const redo = matchesActionShortcut(event.nativeEvent, "edit.redo");
      if (redo || matchesActionShortcut(event.nativeEvent, "edit.undo")) { event.preventDefault(); event.stopPropagation(); undoRef.current(redo); }
    }}>
      {!source || !clip ? <p role="alert">The selected audio clip is no longer available.</p> : <>
        <p className="text-sm text-daw-text-secondary">Add or detect source anchors, then move their target times. Apply warp updates the audio; closing discards unrendered draft changes. Original audio is retained.</p>
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Detection threshold" aria-label="Warp detection threshold" type="number" min={0.1} max={1} step={0.1} value={sensitivity} onChange={e => setSensitivity(Math.max(0.1, Math.min(1, Number(e.target.value))))} className="w-28 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <Button disabled={!!job || disabled || staleSource} onClick={() => { void detect(); }}>Detect transients</Button>
          <Input label="New source time (s)" aria-label="New warp source time" type="number" min={0} max={source.duration} step={0.01} value={newTime} onChange={e => setNewTime(Number(e.target.value))} className="w-28 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <Button disabled={!!job || disabled || !!problem} onClick={() => addMarker(newTime)}>Add marker</Button>
          <Button variant="ghost" disabled={!!job || disabled} onClick={() => change(identityWarp(source.duration))}>Reset draft map</Button>
        </div>
        <div className="rounded border border-daw-border bg-neutral-950 p-2 text-xs text-neutral-400">
          <p>Source · double-click to add an anchor · {source.duration.toFixed(3)} s</p>
          <svg viewBox="0 0 800 60" preserveAspectRatio="none" role="img" aria-label="Warp source waveform" className="h-16 w-full touch-none text-sky-300"
            onDoubleClick={e => { if (disabled || job || problem) return; const rect = e.currentTarget.getBoundingClientRect(); addMarker((e.clientX - rect.left) / rect.width * extent); }}>
            <path d={waveform(false)} stroke="currentColor" />
            {markers.map((marker, i) => <line key={marker.id} x1={marker.source / extent * 800} x2={marker.source / extent * 800} y1={0} y2={60} stroke={i === 0 || i === markers.length - 1 ? "#9ca3af" : "#fbbf24"} />)}
          </svg>
          <p>Draft warp · drag target handles or use the marker fields · {(markers[markers.length - 1]?.target ?? 0).toFixed(3)} s</p>
          <svg viewBox="0 0 800 70" preserveAspectRatio="none" role="img" aria-label="Warp target waveform" className="h-20 w-full touch-none text-sky-300"
            onPointerDown={e => {
              if (disabled || job) return;
              const id = (e.target as SVGElement).closest("[data-warp-id]")?.getAttribute("data-warp-id");
              if (!id || id === markers[0]?.id) return;
              e.currentTarget.setPointerCapture(e.pointerId); setSelectedId(id); drag.current = { id, before: cloneWarpData(markersRef.current), extent }; setDragging(true);
            }} onPointerMove={e => {
              if (!drag.current) return; const rect = e.currentTarget.getBoundingClientRect();
              const target = Math.max(0, Math.min(600, (e.clientX - rect.left) / rect.width * drag.current.extent));
              setDraft(markersRef.current.map(marker => marker.id === drag.current!.id ? { ...marker, target } : marker));
            }} onPointerUp={() => { if (!drag.current) return; const before = drag.current.before; drag.current = null; setDragging(false); change(markersRef.current, before); }}
            onPointerCancel={() => { if (drag.current) setDraft(drag.current.before); drag.current = null; setDragging(false); }}>
            <path d={waveform(true)} stroke="currentColor" />
            {markers.map((marker, i) => <g key={marker.id} data-warp-id={marker.id} className="cursor-ew-resize">
              <line x1={marker.target / extent * 800} x2={marker.target / extent * 800} y1={0} y2={70} stroke={marker.id === selectedId ? "#fbbf24" : "#9ca3af"} />
              <circle cx={marker.target / extent * 800} cy={52} r={14} fill="transparent" />
              <circle cx={marker.target / extent * 800} cy={52} r={7} fill={marker.id === selectedId ? "#fbbf24" : "#e5e7eb"} />
              <text x={marker.target / extent * 800 + 8} y={64} fill="currentColor" fontSize={10}>{i + 1}</text>
            </g>)}
          </svg>
          {waveformError && <p role="status">{waveformError}</p>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect label="Marker" value={selectedId} onChange={value => setSelectedId(String(value))} options={markers.map((marker, i) => ({ value: marker.id, label: `${i + 1}: ${marker.source.toFixed(3)} → ${marker.target.toFixed(3)} s` }))} />
          <Input label="Source (s)" aria-label="Selected warp source time" type="number" step={0.001} value={selected?.source ?? 0}
            disabled={!!job || disabled || !selected || selected === markers[0] || selected === markers[markers.length - 1]}
            onChange={e => change(markers.map(marker => marker.id === selectedId ? { ...marker, source: Number(e.target.value) } : marker))} className="w-28 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <Input label="Target (s)" aria-label="Selected warp target time" type="number" step={0.001} min={0} max={600} value={selected?.target ?? 0}
            disabled={!!job || disabled || !selected || selected === markers[0]}
            onChange={e => change(markers.map(marker => marker.id === selectedId ? { ...marker, target: Number(e.target.value) } : marker))} className="w-28 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <Button disabled={!!job || disabled || !selected || selected === markers[0] || selected === markers[markers.length - 1]} onClick={() => change(markers.filter(marker => marker.id !== selectedId))}>Delete marker</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2 border-t border-daw-border pt-2">
          <NativeSelect label="Musical grid" value={selectedGroove?.gridBeats ?? grid} disabled={!!selectedGroove} onChange={value => setGrid(Number(value))}
            options={selectedGroove && !gridOptions.some(option => option.value === selectedGroove.gridBeats)
              ? [...gridOptions, { value: selectedGroove.gridBeats, label: `${selectedGroove.gridBeats} quarter notes` }] : gridOptions} />
          <Input label="Strength (%)" aria-label="Warp quantise strength" type="number" min={0} max={100} value={strength} onChange={e => setStrength(Math.max(0, Math.min(100, Number(e.target.value))))} className="w-24 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <Input label="Swing (%)" aria-label="Warp swing" type="number" min={0} max={100} value={swing} onChange={e => setSwing(Math.max(0, Math.min(100, Number(e.target.value))))} className="w-24 max-w-full min-w-0" fullWidth inputClassName="min-w-0 tabular-nums" />
          <NativeSelect label="Timing groove" value={grooveId} onChange={value => setGrooveId(String(value))} options={[{ value: "", label: "Grid / swing" }, ...grooves.map(groove => ({ value: groove.id, label: groove.name }))]} />
          <Button disabled={!!job || disabled || !!problem || markers.length < 3} onClick={() => change(quantizeWarpMarkers(markers, clip.startTime, clock, grid, strength / 100, swing / 100, grooves.find(groove => groove.id === grooveId), source.sampleRate ?? 48000))}>Quantise markers</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Groove name" aria-label="Timing groove name" maxLength={80} value={grooveName} onChange={e => setGrooveName(e.target.value)} className="w-44 max-w-full min-w-0" fullWidth inputClassName="min-w-0" />
          <Button disabled={!!job || !!problem || markers.length < 3} onClick={() => projectGrooveEdit(() => saveGroove(captureTimingGroove(grooveName, markers, clip.startTime, clock, selectedGroove?.gridBeats ?? grid, 16)))}>Capture timing groove</Button>
          <Button variant="ghost" disabled={!grooveId} onClick={() => { projectGrooveEdit(() => deleteGroove(grooveId)); setGrooveId(""); }}>Delete saved groove</Button>
          <span className="text-xs text-daw-text-muted">Capture: 16 grid steps · audio uses timing only · saved in this project</span>
        </div>
        <GrooveFileControls groove={selectedGroove} disabled={!!job || disabled} onImported={setGrooveId} importDocument={json => {
          let id = ""; projectGrooveEdit(() => { id = useDAWStore.getState().importTimingGrooveDocument(json); }); return id;
        }} />
        {(problem || staleSource || disabled) && <p role="alert" className="text-sm text-amber-300">{disabled ? "Editing is unavailable during recording, freeze, or global/item locks." : staleSource ? "This clip changed outside warp editing. Restore the original or use current audio as a new source." : problem}</p>}
        {error && <p role="alert" className="text-sm text-orange-300">{error}</p>}
        <div className="flex flex-wrap gap-2 border-t border-daw-border pt-2">
          <Button disabled={!!job || disabled || staleSource || !!problem || dragging} variant="primary" onClick={() => { void audition.current?.stop(); void apply(markers, useCurrent).then(success => { if (success) setUseCurrent(false); }); }}>Apply warp</Button>
          {job && <Button variant="danger" onClick={cancel}>Cancel {job.mode === "render" ? "render" : "analysis"}</Button>}
          <Button variant="ghost" disabled={!history.past.length && !canUndo} onClick={() => undoRef.current(false)}>Undo</Button>
          <Button variant="ghost" disabled={!history.future.length && !canRedo} onClick={() => undoRef.current(true)}>Redo</Button>
          <Button disabled={!clip.warp || !!job || disabled} onClick={() => { void audition.current?.stop(); restore(); setUseCurrent(false); }}>Restore original audio</Button>
          <Button variant="ghost" disabled={!!job} onClick={() => { setUseCurrent(true); change(identityWarp(clip.duration)); }}>Use current audio as new source</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => auditionClip(false)}>Audition source</Button>
          <Button size="sm" variant="ghost" onClick={() => auditionClip(true)}>Audition current clip</Button>
          <Button size="sm" variant="ghost" onClick={() => { void audition.current?.stop(); }}>Stop audition</Button>
          <p role="status" className="self-center text-xs text-daw-text-muted">{job ? `${job.mode === "render" ? "Rendering" : "Analyzing"} source window…` : preview.state === "playing" ? "Source audition · FX bypassed" : "Draft changes are heard after Apply warp."}</p>
        </div>
        {preview.error && <p role="alert" className="text-sm text-orange-300">{preview.error}</p>}
      </>}
    </div>
  </Modal>;
}

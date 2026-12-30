import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { TakeWaveform } from "./TakeCompWaveform";
import { Play, Square } from "lucide-react";
import { nativeBridge } from "../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { compIsCurrent, createTakeComp, takeSourceWindow } from "../utils/takeComp";
import { getProjectEpoch } from "../utils/projectLifetime";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { Button, Input, Modal, NativeSelect } from "./ui";

export function TakeCompEditor() {
  const { target, tracks, close, swipe, flatten, restore, undo, redo, canUndo, canRedo, globalLocked, itemLocked, recording, job, error, playing } = useDAWStore(useShallow(state => ({
    target: state.takeCompTarget, tracks: state.tracks, close: state.closeTakeCompEditor,
    swipe: state.swipeTakeComp, flatten: state.flattenTakeComp, restore: state.restoreTakeCompOriginal,
    undo: state.undo, redo: state.redo, canUndo: state.canUndo, canRedo: state.canRedo,
    globalLocked: state.globalLocked, itemLocked: state.lockSettings.items, recording: state.transport.isRecording,
    job: state.takeCompBounceJob, error: state.takeCompError, playing: state.transport.isPlaying,
  })));
  const track = tracks.find(item => item.id === target?.trackId);
  const saved = track?.takeComps?.find(comp => comp.id === target?.compId);
  const original = track?.clips.find(clip => clip.id === target?.clipId);
  const resolved = useMemo(() => {
    try { return { comp: saved ?? (original ? createTakeComp(original) : null), error: "" }; }
    catch (error) { return { comp: null, error: String(error) }; }
  }, [saved, original]);
  const comp = resolved.comp;
  const activePlaylist = saved?.playlists?.find(item => item.id === saved.activePlaylistId);
  const playlistChanged = !!activePlaylist && (activePlaylist.crossfadeMs !== saved?.crossfadeMs
    || JSON.stringify(activePlaylist.regions) !== JSON.stringify(saved?.regions));
  const [rangeStart, setRangeStart] = useState(0), [rangeEnd, setRangeEnd] = useState(0);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [crossfade, setCrossfade] = useState(5);
  const [playlistName, setPlaylistName] = useState("");
  const [drag, setDrag] = useState<{ lane: number; start: number; end: number } | null>(null);
  const [preview, setPreview] = useState({ ...emptyMediaPreview });
  const audition = useRef<MediaPreviewController | null>(null);
  const dragRef = useRef(drag);
  const sessionId = `${target?.trackId}:${saved?.original.id ?? target?.clipId}`;
  const changed = !!(saved && track && !compIsCurrent(track, saved));
  const disabled = globalLocked || itemLocked || recording || !!job || !!track?.frozen
    || !!track?.clips.some(clip => (saved ? saved.clipIds.includes(clip.id) : clip.id === original?.id) && clip.locked);

  useEffect(() => {
    setRangeStart(0); setRangeEnd(comp?.duration ?? 0); setSourceIndex(0); setCrossfade(comp?.crossfadeMs ?? 5);
    dragRef.current = null; setDrag(null);
    // Retain the selected range while a swipe changes the comp's region list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  useEffect(() => { setCrossfade(comp?.crossfadeMs ?? 5); }, [comp?.crossfadeMs]);
  useEffect(() => {
    const controller = new MediaPreviewController(nativeBridge, setPreview);
    audition.current = controller;
    const epoch = getProjectEpoch();
    const timer = window.setInterval(() => {
      if (getProjectEpoch() !== epoch) { controller.dispose(); close(); }
      else void controller.poll();
    }, 150);
    const leave = () => { void controller.stop(); };
    window.addEventListener("pagehide", leave);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", leave); controller.dispose(); audition.current = null; };
  }, [close]);
  useEffect(() => registerScopedActionExecutor({ kind: "modal" }, action => {
    const state = useDAWStore.getState();
    if (action !== "edit.undo" && action !== "edit.redo") return "unmatched";
    void audition.current?.stop();
    if (action === "edit.undo" && state.canUndo) state.undo();
    else if (action === "edit.redo" && state.canRedo) state.redo();
    else return "claimed_noop";
    return "handled";
  }, ["edit.undo", "edit.redo"]), []);

  const stopAudition = () => { void audition.current?.stop(); };
  const auditionRange = (source?: AudioClip) => {
    if (!source || !comp) return;
    const range = takeSourceWindow(comp.startTime, source, rangeStart, rangeEnd);
    if (range) return { start: range.fileStart, end: range.fileEnd };
  };
  const apply = (lane: number, start: number, end: number) => { stopAudition(); swipe(lane, start, end, crossfade); };
  const timeAt = (event: React.PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(comp?.duration ?? 0, (event.clientX - bounds.left) / Math.max(1, bounds.width) * (comp?.duration ?? 0)));
  };
  const title = `Take lanes & comping${comp ? ` · ${comp.name}` : ""}`;
  return <Modal isOpen={!!target} onClose={() => { stopAudition(); close(); }} title={title} size="workspace" fullHeight>
    <div className="flex shrink-0 min-w-0 flex-col gap-3 p-4">
      <p className="text-sm text-daw-text-secondary">Drag across a take to use that range. Keyboard users can choose a take, enter a start/end range, and choose Use range. Original files are retained.</p>
      {!comp ? <p role="alert">{resolved.error || "This clip is no longer available."}</p> : <>
        <div className="flex min-w-0 flex-wrap items-end gap-2 rounded border border-daw-border p-3" aria-label="Comp playlists">
          <div className="w-52 max-w-full min-w-0"><NativeSelect label="Comp playlist" fullWidth value={saved?.activePlaylistId ?? ""} disabled={disabled || changed}
            options={[{ value: "", label: "Working comp" }, ...(saved?.playlists ?? []).map(item => ({ value: item.id, label: item.name }))]}
            onChange={value => {
              if (!value) return; stopAudition(); useDAWStore.getState().selectTakeCompPlaylist(String(value));
              setPlaylistName(saved?.playlists?.find(item => item.id === value)?.name ?? "");
            }} /></div>
          <Input label="Playlist name" fullWidth value={playlistName} maxLength={80} disabled={disabled || changed}
            onChange={event => setPlaylistName(event.target.value)} className="w-44 max-w-full min-w-0" />
          <Button disabled={disabled || changed || !playlistName.trim()} onClick={() => useDAWStore.getState().saveTakeCompPlaylist(playlistName)}>Save new playlist</Button>
          <Button disabled={disabled || changed || !saved?.activePlaylistId || !playlistChanged} onClick={() => {
            const active = saved?.playlists?.find(item => item.id === saved.activePlaylistId);
            if (active) useDAWStore.getState().saveTakeCompPlaylist(active.name, active.id);
          }}>Update playlist</Button>
          <Button disabled={disabled || changed || !saved?.activePlaylistId || !playlistName.trim()}
            onClick={() => useDAWStore.getState().renameTakeCompPlaylist(saved!.activePlaylistId!, playlistName)}>Rename playlist</Button>
          <Button disabled={disabled || changed || !saved?.activePlaylistId}
            onClick={() => useDAWStore.getState().deleteTakeCompPlaylist(saved!.activePlaylistId!)}>Delete playlist</Button>
        </div>
        {playlistChanged && <p className="text-xs text-daw-text-muted">Working changes are not saved to the selected playlist. Choose Update playlist or save a new version.</p>}
        <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="w-52 max-w-full min-w-0"><NativeSelect label="Take" fullWidth value={sourceIndex} onChange={value => setSourceIndex(Number(value))}
              options={comp.sources.map((source, i) => ({ value: i, label: `${i + 1}: ${source.name}` }))} /></div>
            <Input label="Start (seconds)" aria-label="Comp range start" type="number" min={0} max={comp.duration} step={0.01} fullWidth
              value={rangeStart} onChange={event => setRangeStart(Number(event.target.value))} className="w-32 max-w-full min-w-0" inputClassName="min-w-0 tabular-nums" />
            <Input label="End (seconds)" aria-label="Comp range end" type="number" min={0} max={comp.duration} step={0.01} fullWidth
              value={rangeEnd} onChange={event => setRangeEnd(Number(event.target.value))} className="w-32 max-w-full min-w-0" inputClassName="min-w-0 tabular-nums" />
            <Button variant="primary" disabled={disabled || changed || !auditionRange(comp.sources[sourceIndex])} onClick={() => apply(sourceIndex, rangeStart, rangeEnd)}>Use range</Button>
          </div>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <Input label="Crossfade (ms)" aria-label="Comp crossfade milliseconds" type="number" min={0} max={50} step={1} fullWidth
              value={crossfade} onChange={event => setCrossfade(Math.max(0, Math.min(50, Number(event.target.value))))} className="w-28 max-w-full min-w-0" inputClassName="min-w-0 tabular-nums" />
            <Button variant="secondary" disabled={!saved || disabled || changed || saved.crossfadeMs === crossfade}
              onClick={() => apply(sourceIndex, rangeStart, rangeStart)}>Apply crossfade</Button>
          </div>
        </div>
        <p className="text-xs text-daw-text-muted">Project start {comp.startTime.toFixed(3)} s · Length {comp.duration.toFixed(3)} s · Range times are relative to this take stack.</p>
        {disabled && <p role="status" className="text-sm text-amber-300">Editing is unavailable while recording or when the track/items are locked or frozen.</p>}
        {changed && <p role="alert" className="text-sm text-amber-300">Comp clips changed outside this editor. Restore the original take stack, or flatten to retain the current edits. Range replacement is paused to protect them.</p>}
        {saved?.flattened && <p role="status" className="text-sm text-daw-text-secondary">Flattened to ordinary clips. Original takes remain available here.{!changed && " A new range edit resumes comping."}</p>}
        {saved?.bounced && <p className="text-sm text-daw-text-secondary">Bounced to one float WAV before track FX. Original takes and playlists are retained; choosing a playlist or swiping resumes comping.</p>}
        <div className="flex max-h-[45vh] min-h-0 flex-col gap-2 overflow-y-auto rounded border border-daw-border p-2">
          {comp.sources.map((source, lane) => <div key={`${source.id}:${lane}`} className="flex min-w-0 items-center gap-2 rounded bg-daw-dark p-2">
            <div className="w-28 shrink-0">
              <p className="truncate text-xs font-medium" title={source.name}>Take {lane + 1} · {source.name}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" aria-label={`Audition take ${lane + 1}`} disabled={!auditionRange(source)} onClick={() => {
                  const range = auditionRange(source);
                  if (range) void audition.current?.start(source.filePath, range);
                }}><Play size={12} /></Button>
                <Button size="sm" variant="ghost" disabled={disabled || changed} aria-label={`Use entire take ${lane + 1}`} onClick={() => apply(lane, 0, comp.duration)}>Use all</Button>
              </div>
            </div>
            <svg viewBox="0 0 640 64" preserveAspectRatio="none" role="img" aria-label={`Take ${lane + 1} waveform; drag to choose a range`}
              className="h-16 min-w-0 flex-1 touch-none select-none rounded bg-neutral-950 text-neutral-400"
              onPointerDown={event => {
                if (disabled || changed || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                const start = timeAt(event); dragRef.current = { lane, start, end: start }; setDrag(dragRef.current); setSourceIndex(lane);
              }} onPointerMove={event => {
                if (!dragRef.current || dragRef.current.lane !== lane) return;
                dragRef.current = { ...dragRef.current, end: timeAt(event) }; setDrag(dragRef.current);
              }} onPointerCancel={() => { dragRef.current = null; setDrag(null); }}
              onPointerUp={event => {
                const selection = dragRef.current; dragRef.current = null; setDrag(null);
                if (!selection || selection.lane !== lane) return;
                const end = timeAt(event), start = Math.min(selection.start, end), stop = Math.max(selection.start, end);
                setRangeStart(start); setRangeEnd(stop); if (stop - start > 0.001) apply(lane, start, stop);
              }}>
              <TakeWaveform source={source} stackStart={comp.startTime} duration={comp.duration} />
              {comp.regions.filter(region => region.source === lane).map(region => <rect key={region.id} x={region.start / comp.duration * 640} y={0}
                width={(region.end - region.start) / comp.duration * 640} height={64} fill="#38bdf8" fillOpacity={0.18} stroke="#38bdf8" />)}
              {drag?.lane === lane && <rect x={Math.min(drag.start, drag.end) / comp.duration * 640} y={0}
                width={Math.abs(drag.end - drag.start) / comp.duration * 640} height={64} fill="#fbbf24" fillOpacity={0.3} />}
            </svg>
          </div>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" disabled={!canUndo} onClick={() => { stopAudition(); undo(); }}>Undo</Button>
          <Button variant="ghost" disabled={!canRedo} onClick={() => { stopAudition(); redo(); }}>Redo</Button>
          <Button disabled={!saved || disabled || saved.flattened} onClick={() => { stopAudition(); flatten(); }}>Flatten comp</Button>
          <Button disabled={!saved || disabled} onClick={() => { stopAudition(); restore(); }}>Restore original takes</Button>
          <Button disabled={!track || globalLocked || recording || !!job} onClick={() => {
            if (!track) return; const id = comp.original.id;
            close(); useDAWStore.getState().toggleTakeCompLanes(track.id, id);
          }}>{track?.takeLaneClipId === comp.original.id ? "Collapse timeline lanes" : "Show timeline lanes"}</Button>
          <Button disabled={!saved || disabled || changed || playing || saved.bounced} onClick={() => { stopAudition(); void useDAWStore.getState().bounceTakeComp(); }}>Bounce comp to one file</Button>
          {job && <Button onClick={() => useDAWStore.getState().cancelTakeCompBounce()}>Cancel bounce</Button>}
          <Button variant="ghost" aria-label="Stop take audition" onClick={stopAudition}><Square size={12} /> Stop audition</Button>
        </div>
        <p role="status" className="text-xs text-daw-text-muted">{preview.state === "playing" ? "Auditioning source range" : preview.state === "loading" ? "Loading audition…" : preview.state === "ended" ? "Audition finished" : "Source audition uses the audio output and bypasses clip/track FX."}</p>
        <p className="text-xs text-daw-text-muted">Bounce writes a stereo float WAV before track FX and retains the takes and playlists. Stop playback before bouncing.</p>
        {preview.error && <p role="alert" className="text-sm text-orange-300">{preview.error}</p>}
        {error && <p role="alert" className="text-sm text-orange-300">{error}</p>}
      </>}
    </div>
  </Modal>;
}

import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore, type MIDIClip } from "../store/useDAWStore";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { CHORD_QUALITIES, COMPOSITION_SCALES, NOTE_NAMES, chordLabel, chordNotes, harmonyClipIsCurrent, type ChordRegion } from "../utils/compositionHarmony";
import { createGuitarArticulationMap, type ArticulationEntry, type ArticulationMap } from "../utils/midiArticulations";
import { fullMIDISourceProblem, midiSourceNoteKey, readNoteExpression, type ExpressionPoint, type NoteExpressionDraft } from "../utils/midiNoteExpression";
import { parseMIDINotePairs } from "../utils/midiNotes";
import { Button, Input, Modal, NativeSelect } from "./ui";

function NumberDraft({ label, value, change, min, max, step = 1, disabled = false }: { label: string; value: number; change: (value: number) => void; min: number; max: number; step?: number; disabled?: boolean }) {
  const [text, setText] = useState(String(value)); useEffect(() => setText(String(value)), [value]);
  return <Input label={label} aria-label={label} type="number" value={text} min={min} max={max} step={step} disabled={disabled} fullWidth inputClassName="min-w-0" className="w-32 max-w-full" onChange={e => setText(e.target.value)}
    onBlur={() => { const n = Number(text); if (text.trim() && Number.isFinite(n) && n >= min && n <= max && (step !== 1 || Number.isInteger(n))) change(n); setText(String(value)); }}
    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
function CurveEditor({ label, points, change, min, max, disabled }: { label: string; points: ExpressionPoint[]; change: (points: ExpressionPoint[]) => void; min: number; max: number; disabled: boolean }) {
  const [selected, setSelected] = useState(0);
  useEffect(() => setSelected(index => Math.min(index, points.length - 1)), [points.length]);
  const point = points[Math.min(selected, points.length - 1)];
  return <fieldset className="flex min-w-0 flex-col gap-2 rounded border border-daw-border p-3" disabled={disabled}>
    <legend className="px-1 font-medium">{label}</legend>
    <svg viewBox="0 0 400 90" className="h-24 w-full rounded bg-daw-dark" role="img" aria-label={`${label} curve preview`}>
      <line x1={0} x2={400} y1={45} y2={45} stroke="#4b5563" />
      <polyline points={points.map(point => `${point.position * 400},${82 - (point.value - min) / (max - min) * 74}`).join(" ")} fill="none" stroke="#60a5fa" strokeWidth={2} />
      {points.map((point, i) => <circle key={i} cx={point.position * 400} cy={82 - (point.value - min) / (max - min) * 74} r={i === selected ? 5 : 3} fill={i === selected ? "#fbbf24" : "#60a5fa"} />)}
    </svg>
    <div className="flex flex-wrap items-end gap-2">
      <NativeSelect label={`${label} point`} value={String(selected)} onChange={value => setSelected(Number(value))} options={points.map((point, i) => ({ value: String(i), label: `${i + 1}: ${(point.position * 100).toFixed(1)}% / ${point.value.toFixed(2)}` }))} />
      <NumberDraft label={`${label} position (%)`} value={point.position * 100} min={0} max={100} step={.1} disabled={selected === 0 || selected === points.length - 1}
        change={position => { if (position / 100 > points[selected - 1]?.position && position / 100 < points[selected + 1]?.position) change(points.map((point, i) => i === selected ? { ...point, position: position / 100 } : point)); }} />
      <NumberDraft label={`${label} value`} value={point.value} min={min} max={max} step={.01} change={value => change(points.map((point, i) => i === selected ? { ...point, value } : point))} />
      <Button disabled={points.length >= 64 || selected === points.length - 1} onClick={() => { const next = points[selected + 1]; change([...points.slice(0, selected + 1), { position: (point.position + next.position) / 2, value: (point.value + next.value) / 2 }, ...points.slice(selected + 1)]); setSelected(selected + 1); }}>Add {label.toLowerCase()} point</Button>
      <Button disabled={selected === 0 || selected === points.length - 1} onClick={() => { change(points.filter((_, i) => i !== selected)); setSelected(selected - 1); }}>Delete {label.toLowerCase()} point</Button>
    </div>
  </fieldset>;
}
const blankRegion = (startBeat = 0): ChordRegion => ({ id: crypto.randomUUID(), startBeat, lengthBeats: 4, rootNote: 60, quality: "major", inversion: 0, velocity: 90 });
const blankEntry = (): ArticulationEntry => ({ id: crypto.randomUUID(), name: "New articulation", type: "keyswitch", channel: 1, number: 24, value: 100, leadMs: 20, durationMs: 10 });

export function CompositionEditor() {
  const s = useDAWStore(useShallow(state => ({ editor: state.compositionEditor, chords: state.chordTrack, maps: state.articulationMaps, tracks: state.tracks,
    selectedTrack: state.selectedTrackId, selectedNotes: state.selectedNoteIds, error: state.compositionError, locked: state.globalLocked || state.lockSettings.items || state.transport.isRecording,
    canUndo: state.canUndo, canRedo: state.canRedo, close: state.closeCompositionEditor, key: state.setCompositionKey, upsert: state.upsertChordRegion, remove: state.deleteChordRegion,
    progression: state.addDiatonicProgression, insert: state.insertChordTrackMIDI, update: state.updateChordTrackMIDI, saveMap: state.saveArticulationMap, deleteMap: state.deleteArticulationMap,
    assign: state.assignArticulationMap, articulation: state.applyMIDIArticulation, expression: state.applyMIDINoteExpression,
  })));
  const [tab, setTab] = useState(s.editor?.tab ?? "harmony");
  const initialTrack = s.tracks.find(track => track.midiClips.some(clip => clip.id === s.editor?.clipId));
  const [trackId, setTrackId] = useState(initialTrack?.id ?? s.selectedTrack ?? ""), [clipId, setClipId] = useState(s.editor?.clipId ?? "");
  const track = s.tracks.find(track => track.id === trackId), clips = track?.midiClips ?? [], clip = clips.find(clip => clip.id === clipId);
  const [regionId, setRegionId] = useState(s.editor?.regionId ?? s.chords.regions[0]?.id ?? ""), [region, setRegion] = useState<ChordRegion>(() => blankRegion());
  const [channel, setChannel] = useState(1), [localError, setLocalError] = useState("");
  const [mapId, setMapId] = useState(track?.articulationMapId ?? ""), [map, setMap] = useState<ArticulationMap | null>(null), [entryId, setEntryId] = useState("");
  const entries = map?.entries ?? [], entry = entries.find(entry => entry.id === entryId);
  const pairs = useMemo(() => clip ? parseMIDINotePairs(clip.events, clip.id) : [], [clip]);
  const [noteId, setNoteId] = useState(""), [expression, setExpression] = useState<NoteExpressionDraft | null>(null);
  const note = pairs.find(pair => midiSourceNoteKey(pair) === noteId), disabled = s.locked || !!track?.frozen || !!clip?.locked;
  const savedMap = s.maps.find(map => map.id === mapId), assignedMap = s.maps.find(map => map.id === track?.articulationMapId);
  const [articulationId, setArticulationId] = useState("");
  useEffect(() => {
    const eligible = s.tracks.filter(track => ["midi", "instrument"].includes(track.type));
    if (!eligible.some(track => track.id === trackId)) setTrackId(eligible[0]?.id ?? "");
  }, [s.tracks, trackId]);
  useEffect(() => { if (!clips.some(clip => clip.id === clipId)) setClipId(clips[0]?.id ?? ""); }, [clips, clipId]);
  useEffect(() => { setTab(s.editor?.tab ?? "harmony"); if (s.editor?.regionId) setRegionId(s.editor.regionId); }, [s.editor]);
  useEffect(() => { const saved = s.chords.regions.find(region => region.id === regionId); if (saved) setRegion(structuredClone(saved)); }, [regionId, s.chords]);
  useEffect(() => { setMapId(track?.articulationMapId ?? ""); }, [trackId, track?.articulationMapId]);
  useEffect(() => { if (savedMap) { setMap(structuredClone(savedMap)); setEntryId(savedMap.entries[0]?.id ?? ""); } else if (mapId) { setMap(null); setEntryId(""); } }, [savedMap]);
  useEffect(() => { setArticulationId(assignedMap?.entries[0]?.id ?? ""); }, [assignedMap]);
  useEffect(() => {
    if (!pairs.some(pair => midiSourceNoteKey(pair) === noteId)) { const next = pairs.find(pair => s.selectedNotes.includes(pair.id)) ?? pairs[0]; setNoteId(next ? midiSourceNoteKey(next) : ""); }
  }, [pairs, noteId, s.selectedNotes]);
  useEffect(() => {
    setLocalError("");
    if (!clip || !noteId) { setExpression(null); return; }
    try { setExpression(readNoteExpression(clip, noteId, track?.midiPitchBendRangeUp ?? 2)); }
    catch (e) { setExpression(null); setLocalError(String(e)); }
  }, [clip, noteId, track?.midiPitchBendRangeUp]);
  useEffect(() => registerScopedActionExecutor({ kind: "modal" }, id => {
    if (id !== "edit.undo" && id !== "edit.redo") return "unmatched";
    const state = useDAWStore.getState(); if (id === "edit.undo") state.undo(); else state.redo(); return "handled";
  }, ["edit.undo", "edit.redo"]), []);
  const editEntry = (patch: Partial<ArticulationEntry>) => { if (map && entry) setMap({ ...map, entries: map.entries.map(item => item.id === entry.id ? { ...item, ...patch } : item) }); };
  const sourceProblem = clip ? fullMIDISourceProblem(clip) : "Choose a MIDI clip.";
  const voices = (() => { try { return chordNotes(region, s.chords).map(note => `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`).join(" · "); } catch (e) { return String(e); } })();
  return <Modal isOpen={!!s.editor} onClose={s.close} title="Composition & expression" size="xl" fullHeight>
    <div className="flex min-w-0 flex-col gap-4 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2" aria-label="Composition pages">
        {([ ["harmony", "Chords"], ["articulations", "Articulations"], ["expression", "Note expression"] ] as const).map(([value, label]) => <Button key={value} active={tab === value} aria-pressed={tab === value} onClick={() => { setTab(value); setLocalError(""); }}>{label}</Button>)}
        <Button disabled={!s.canUndo || s.locked} onClick={() => useDAWStore.getState().undo()}>Undo</Button><Button disabled={!s.canRedo || s.locked} onClick={() => useDAWStore.getState().redo()}>Redo</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <NativeSelect label="MIDI destination" value={trackId} onChange={value => setTrackId(String(value))} options={[{ value: "", label: "Choose a MIDI / instrument track" }, ...s.tracks.filter(track => ["midi", "instrument"].includes(track.type)).map(track => ({ value: track.id, label: track.name }))]} />
        <NativeSelect label="MIDI source clip" value={clipId} onChange={value => setClipId(String(value))} options={[{ value: "", label: "Choose a MIDI clip" }, ...clips.map(clip => ({ value: clip.id, label: clip.name }))]} />
      </div>
      {tab === "harmony" && <>
        <p className="text-daw-text-secondary">Chord regions use project quarter-note beats from zero. The timeline chord lane follows tempo changes; generated MIDI captures the current map. Key changes revoice diatonic regions by scale degree.</p>
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect label="Project key root" value={String(s.chords.keyRoot)} disabled={s.locked} onChange={value => s.key(Number(value), s.chords.scale)} options={NOTE_NAMES.map((name, i) => ({ value: String(i), label: name }))} />
          <NativeSelect label="Project scale" value={s.chords.scale} disabled={s.locked} onChange={value => s.key(s.chords.keyRoot, String(value) as typeof s.chords.scale)} options={Object.keys(COMPOSITION_SCALES).map(value => ({ value, label: value }))} />
          <Button onClick={() => { const state = useDAWStore.getState(); state.setPianoRollScaleRoot(s.chords.keyRoot); state.setPianoRollScaleType(s.chords.scale); }}>Use key in piano roll</Button>
          <Button disabled={s.locked} onClick={s.progression}>Add 1–5–6–4 progression</Button>
        </div>
        <div className="max-h-52 overflow-auto rounded border border-daw-border" aria-label="Project chord regions">
          {s.chords.regions.length ? <table className="w-full text-left text-xs"><thead><tr><th className="p-2">Chord</th><th>Start beat (0-based)</th><th>Quarter beats</th><th>Velocity</th></tr></thead><tbody>{s.chords.regions.map(item => <tr key={item.id} className={regionId === item.id ? "bg-daw-accent/20" : ""}>
            <td className="p-1"><Button size="sm" onClick={() => setRegionId(item.id)}>{chordLabel(item)}</Button></td><td>{item.startBeat}</td><td>{item.lengthBeats}</td><td>{item.velocity}</td>
          </tr>)}</tbody></table> : <p className="p-3">No chord regions. Add a progression or save a new chord below.</p>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <NumberDraft label="Chord start beat" value={region.startBeat} min={0} max={1e7} step={.0625} change={startBeat => setRegion({ ...region, startBeat })} />
          <NumberDraft label="Chord length (beats)" value={region.lengthBeats} min={.0625} max={256} step={.0625} change={lengthBeats => setRegion({ ...region, lengthBeats })} />
          <NumberDraft label="Chord root MIDI" value={region.rootNote} min={0} max={127} change={rootNote => setRegion({ ...region, rootNote })} />
          <NativeSelect label="Chord quality" value={region.quality} onChange={value => setRegion({ ...region, quality: String(value) as ChordRegion["quality"], inversion: 0 })} options={Object.keys(CHORD_QUALITIES).map(value => ({ value, label: value }))} />
          <NumberDraft label="Chord inversion" value={region.inversion} min={0} max={3} change={inversion => setRegion({ ...region, inversion })} />
          <NumberDraft label="Chord velocity" value={region.velocity} min={1} max={127} change={velocity => setRegion({ ...region, velocity })} />
        </div>
        <p aria-live="polite">Voicing: {voices}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={s.locked} onClick={() => { const start = Math.max(0, ...s.chords.regions.map(r => r.startBeat + r.lengthBeats)); const next = blankRegion(start); setRegion(next); setRegionId(next.id); }}>New chord draft</Button>
          <Button variant="primary" disabled={s.locked} onClick={() => { s.upsert(region); setRegionId(region.id); }}>Save chord</Button>
          <Button disabled={s.locked || !s.chords.regions.some(r => r.id === regionId)} onClick={() => s.remove(regionId)}>Delete chord</Button>
          <NumberDraft label="Chord MIDI channel" value={channel} min={1} max={16} change={setChannel} />
          <Button disabled={s.locked || !track || track.frozen || !s.chords.regions.length} onClick={() => { const id = s.insert(trackId, channel); if (id) setClipId(id); }}>Insert chords as MIDI</Button>
          <Button disabled={disabled || !clip || !harmonyClipIsCurrent(clip)} onClick={() => { if (clip) s.update(trackId, clip.id); }}>Update harmony clip</Button>
        </div>
        <p className="text-daw-text-secondary">Update uses the clip's saved channel and current project chord positions. Later note/trim/loop/mute edits disable update; insert a copy to preserve them. Chords guide composition; they do not automatically reharmonize other clips.</p>
      </>}
      {tab === "articulations" && <>
        <p className="text-daw-text-secondary">Save a map, assign it to a track, then bake a selected switch before a note. The resulting keyswitch, CC or program is ordinary MIDI. Changing a map does not rewrite existing switches.</p>
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect label="Articulation map" value={mapId} onChange={value => setMapId(String(value))} options={[{ value: "", label: "Choose a project map" }, ...s.maps.map(map => ({ value: map.id, label: map.name }))]} />
          <Button onClick={() => { const next = { id: crypto.randomUUID(), name: "My articulation map", entries: [blankEntry()] }; setMap(next); setEntryId(next.entries[0].id); setMapId(""); }}>New map draft</Button>
          <Button onClick={() => { const next = createGuitarArticulationMap(); setMap(next); setEntryId(next.entries[0].id); setMapId(""); }}>Stock guitar map draft</Button>
          <Button disabled={s.locked || !savedMap} onClick={() => s.deleteMap(mapId)}>Delete saved map</Button>
          <Button disabled={s.locked || !track || track.frozen || !savedMap} onClick={() => s.assign(trackId, mapId)}>Assign map to track</Button>
          <Button disabled={s.locked || !track?.articulationMapId} onClick={() => s.assign(trackId, null)}>Unassign map</Button>
        </div>
        {map && <>
          <Input label="Map name" aria-label="Map name" value={map.name} maxLength={80} onChange={e => setMap({ ...map, name: e.target.value })} />
          <div className="flex flex-wrap items-end gap-2">
            <NativeSelect label="Map entry" value={entryId} onChange={value => setEntryId(String(value))} options={entries.map(entry => ({ value: entry.id, label: entry.name }))} />
            <Button disabled={entries.length >= 128} onClick={() => { const next = blankEntry(); setMap({ ...map, entries: [...entries, next] }); setEntryId(next.id); }}>Add map entry</Button>
            <Button disabled={!entry} onClick={() => { const next = entries.filter(item => item.id !== entryId); setMap({ ...map, entries: next }); setEntryId(next[0]?.id ?? ""); }}>Delete draft entry</Button>
          </div>
          {entry && <div className="flex flex-wrap items-end gap-2">
            <Input label="Articulation name" aria-label="Articulation name" value={entry.name} maxLength={80} className="w-44" onChange={e => editEntry({ name: e.target.value })} />
            <NativeSelect label="Switch type" value={entry.type} onChange={value => editEntry({ type: String(value) as ArticulationEntry["type"] })} options={[{ value: "keyswitch", label: "Keyswitch" }, { value: "cc", label: "Control change" }, { value: "program", label: "Program change" }]} />
            <NumberDraft label="Switch channel" value={entry.channel} min={1} max={16} change={channel => editEntry({ channel })} />
            <NumberDraft label={entry.type === "keyswitch" ? "Keyswitch MIDI note" : entry.type === "cc" ? "Controller number" : "Program (0-based)"} value={entry.number} min={0} max={127} change={number => editEntry({ number })} />
            {entry.type !== "program" && <NumberDraft label={entry.type === "keyswitch" ? "Switch velocity" : "Controller value"} value={entry.value} min={entry.type === "keyswitch" ? 1 : 0} max={127} change={value => editEntry({ value })} />}
            <NumberDraft label="Lead ms" value={entry.leadMs} min={0} max={500} change={leadMs => editEntry({ leadMs })} />
            {entry.type === "keyswitch" && <NumberDraft label="Switch length ms" value={entry.durationMs} min={10} max={200} change={durationMs => editEntry({ durationMs })} />}
          </div>}
          <Button variant="primary" disabled={s.locked} onClick={() => { s.saveMap(map); if (useDAWStore.getState().articulationMaps.some(item => item.id === map.id)) setMapId(map.id); }}>Save articulation map</Button>
        </>}
        <p>Assigned to this track: {assignedMap?.name ?? "None"}.</p>
        <NoteChoice clip={clip} noteId={noteId} change={setNoteId} />
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect label="Articulation to bake" value={articulationId} onChange={value => setArticulationId(String(value))} options={(assignedMap?.entries ?? []).map(entry => ({ value: entry.id, label: entry.name }))} />
          <Button variant="primary" disabled={disabled || !clip || !note || !articulationId || !!sourceProblem} onClick={() => {
            if (!clip || !note || !s.articulation(trackId, clip.id, noteId, articulationId)) return;
            const current = useDAWStore.getState().tracks.find(track => track.id === trackId)?.midiClips.find(item => item.id === clip.id);
            const updated = current && parseMIDINotePairs(current.events, current.id).find(pair => pair.startTime === note.startTime && pair.noteNumber === note.noteNumber && pair.channel === note.channel);
            if (updated) setNoteId(midiSourceNoteKey(updated));
          }}>Bake articulation before note</Button>
        </div>
        <p className="text-daw-text-secondary">The stock guitar draft uses MIDI 24–32. Enable its Plucked loop engine and articulation keys in the FX editor; Legacy does not consume those switches. Other libraries require their documented mapping. Lead time cannot precede the clip source; reduce it or choose a later note.</p>
      </>}
      {tab === "expression" && <>
        <p className="text-daw-text-secondary">Edit pitch (semitones), pressure and slide curves for one note. Bake writes MIDI 1 pitch bend, channel pressure and CC74 using 50 Hz samples plus curve anchors. These are channel messages: independent notes need separate channels and a compatible destination.</p>
        <NoteChoice clip={clip} noteId={noteId} change={setNoteId} />
        {expression && <>
          <div className="flex flex-wrap items-end gap-2">
            <NumberDraft label="Expression channel" value={expression.channel} min={1} max={16} change={channel => setExpression({ ...expression, channel })} />
            <NumberDraft label="Bend range (semitones)" value={expression.bendRange} min={1} max={96} change={bendRange => setExpression({ ...expression, bendRange, pitch: expression.pitch.map(point => ({ ...point, value: Math.max(-bendRange, Math.min(bendRange, point.value)) })) })} />
            <label className="flex min-h-8 items-center gap-2"><input type="checkbox" checked={expression.sendBendRange} onChange={e => setExpression({ ...expression, sendBendRange: e.target.checked })} />Send channel bend range (RPN 0)</label>
            <Button onClick={() => setExpression({ ...expression, pitch: [{ position: 0, value: 0 }, { position: 1, value: 0 }], pressure: [{ position: 0, value: 0 }, { position: 1, value: 0 }], slide: [{ position: 0, value: .5 }, { position: 1, value: .5 }] })}>Neutral curve draft</Button>
          </div>
          {([ ["pitch", "Pitch", -expression.bendRange, expression.bendRange], ["pressure", "Pressure", 0, 1], ["slide", "Slide", 0, 1] ] as const).map(([key, label, min, max]) => <CurveEditor key={key} label={label} min={min} max={max} points={expression[key]} disabled={disabled} change={points => setExpression({ ...expression, [key]: points })} />)}
          <Button variant="primary" disabled={disabled || !clip || !note || !!sourceProblem} onClick={() => {
            if (!clip || !note || !s.expression(trackId, clip.id, noteId, expression)) return;
            const current = useDAWStore.getState().tracks.find(track => track.id === trackId)?.midiClips.find(item => item.id === clip.id);
            const updated = current && parseMIDINotePairs(current.events, current.id).find(pair => pair.startTime === note.startTime && pair.noteNumber === note.noteNumber && pair.channel === expression.channel);
            if (updated) setNoteId(midiSourceNoteKey(updated));
          }}>Bake note expression</Button>
        </>}
        <p className="text-daw-text-secondary">Bake replaces pitch/pressure/CC74 inside the chosen note window on its output channel, sends neutral resets after release, and adds 1 ms of source tail if required to retain them. Separate CC74 lane conflicts and overlapping channel notes/clips are rejected. Existing messages on other channels survive. Curves are baked controller events; moving or resizing notes later does not move them automatically.</p>
        <p className="text-daw-text-secondary">For stock Synth, enable MPE zones, choose a configured member channel and matching note bend range, keep the track input channel on All, and route pressure/slide in the Matrix. Recorded RPN 0 is read within this source only. Match the destination range. This editor does not configure MPE zones or guarantee that a plugin or hardware device implements these messages. RPN 0 affects that channel's range for subsequent notes too.</p>
      </>}
      {tab !== "harmony" && sourceProblem && <p role="status">{sourceProblem}</p>}
      {(s.error || localError) && <p role="alert" className="text-red-300">{s.error || localError}</p>}
      <p className="text-daw-text-secondary">Form and curve drafts are saved only by their Save/Bake buttons. Each applied edit supports project Undo. Playback and export use the ordinary MIDI path.</p>
    </div>
  </Modal>;
}
function NoteChoice({ clip, noteId, change }: { clip?: MIDIClip; noteId: string; change: (id: string) => void }) {
  const pairs = clip ? parseMIDINotePairs(clip.events, clip.id) : [];
  return <NativeSelect label="Target MIDI note" value={noteId} onChange={value => change(String(value))} options={pairs.map((pair, i) => ({ value: midiSourceNoteKey(pair), label: `${i + 1}. ${NOTE_NAMES[pair.noteNumber % 12]}${Math.floor(pair.noteNumber / 12) - 1} · ${pair.startTime.toFixed(3)} s · ch ${pair.channel ?? 1}` }))} />;
}

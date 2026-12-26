import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { runProductionTask, writeProductionText } from "../services/productionJobs";
import { insertScoreTracks } from "../services/productionWorkflows";
import { getProjectEpoch } from "../utils/projectLifetime";
import { parseScoreDocument, selectedScore, exportMusicXML, scoreMIDI, scoreClock, type ScoreDocument } from "../utils/scoreExchange";
import { Button, Checkbox, Input, NativeSelect } from "./ui";
export function ScorePreview({ score }: { score: ScoreDocument }) {
  const [part, setPart] = useState(0), [bar, setBar] = useState(0), [count, setCount] = useState(4);
  const host = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(entries => { const width = entries[0]?.contentRect.width || 880; setCount(width < 550 ? 1 : width < 800 ? 2 : 4); });
    observer.observe(host.current); return () => observer.disconnect();
  }, []);
  const right = 40 + count * 205;
  const p = score.parts[Math.min(part, score.parts.length - 1)], span = score.numerator * 4 / score.denominator;
  const notes = p?.notes.filter(n => n.startBeat < (bar + count) * span && n.startBeat + n.lengthBeats > bar * span).slice(0, 256) || [];
  return <section ref={host} aria-label="Concert pitch score preview" className="space-y-2 rounded border border-daw-border p-3">
    <NativeSelect label="Preview score part" value={part} options={score.parts.map((p, i) => ({ value: i, label: p.name }))} onChange={v => setPart(Number(v))} fullWidth />
    <div className="flex flex-wrap items-center gap-2"><Button size="sm" disabled={bar === 0} onClick={() => setBar(b => Math.max(0, b - count))}>Previous measures</Button><span className="text-xs">Measures {bar + 1}–{bar + count}</span><Button size="sm" disabled={bar >= 252} onClick={() => setBar(b => b + count)}>Next measures</Button></div>
    <svg viewBox={"0 0 " + (right + 20) + " 180"} role="img" aria-label="Pitched notes on a treble reference staff; duration shown by horizontal lines" className="w-full rounded bg-neutral-100">
      {[60,70,80,90,100].map(y => <line key={y} x1={30} x2={right} y1={y} y2={y} stroke="#555" strokeWidth={1} />)}
      {Array.from({ length: count + 1 }, (_, i) => i).map(i => <g key={i}><line x1={40 + i * 205} x2={40 + i * 205} y1={55} y2={105} stroke="#333" /><text x={45 + i * 205} y={35} fontSize={12} fill="#222">{bar + i + 1}</text></g>)}
      {notes.map((n, i) => { const x = 40 + (Math.max(bar * span, n.startBeat) - bar * span) / span * 205, y = Math.max(45, Math.min(135, 100 - ((Math.floor(n.pitch / 12) - 1) * 7 + [0,0,1,1,2,3,3,4,4,5,5,6][n.pitch % 12] - 30) * 5)); return <g key={i}><title>{"MIDI " + n.pitch + ", beat " + n.startBeat.toFixed(3) + ", length " + n.lengthBeats.toFixed(3)}</title><line x1={x} x2={Math.min(right, x + n.lengthBeats / span * 205)} y1={y} y2={y} stroke="#247" strokeWidth={2} /><ellipse cx={x} cy={y} rx={5} ry={3.5} fill="#123" /><text x={x + 3} y={Math.min(158, y + 14)} fontSize={12} fill="#123">{n.pitch}</text></g>; })}
    </svg>
    <p className="text-xs text-daw-text-secondary">Timing/pitch reference with MIDI note labels, up to 256 notes across {count} measures. Use a notation app for engraving, spelling, clefs, layout and printing.</p>
  </section>;
}
export function ScorePanel({ run, blocked }: { run: (fn: () => Promise<unknown> | unknown) => void; blocked: boolean }) {
  const source = useDAWStore(useShallow(s => ({ tracks: s.tracks, selected: s.selectedTrackIds, projectId: s.projectPersistentId, tempo: s.transport.tempo, markers: s.tempoMarkers, meter: s.timeSignature })));
  const [ids, setIds] = useState(() => source.selected.filter(id => source.tracks.some(t => t.id === id && ["midi", "instrument"].includes(t.type))));
  const [incoming, setIncoming] = useState<{ score: ScoreDocument; epoch: number } | null>(null), [reviewed, setReviewed] = useState(false), [adopt, setAdopt] = useState(false), [offset, setOffset] = useState(0);
  const exported = useMemo(() => { try { return { score: selectedScore(useDAWStore.getState(), ids), error: "" }; } catch (e) { return { score: null, error: String(e) }; } }, [source.tracks, source.tempo, source.markers, source.meter, ids]);
  return <div className="space-y-4">
    <WorkflowHelp title="Score exchange details">Concert-pitch MusicXML partwise exchange. Export up to 32 parts / 8192 notes / 256 measures with rounded note timing. Import keeps source performance durations as seconds; adopting the source tempo/meter is optional and replaces the project map with one Undo. MIDI tracks need instruments or hardware destinations after insertion.</WorkflowHelp>
    <fieldset className="space-y-2"><legend className="mb-2 font-medium">MIDI tracks for score export</legend>{source.tracks.filter(t => ["midi", "instrument"].includes(t.type)).map(t => <label key={t.id} className="flex min-h-6 items-center gap-2"><Checkbox checked={ids.includes(t.id)} disabled={blocked} onChange={() => setIds(v => v.includes(t.id) ? v.filter(id => id !== t.id) : [...v, t.id])} />{t.name}</label>)}</fieldset>
    {exported.error && <p className="text-xs text-daw-text-secondary">{exported.error}</p>}
    <div className="flex flex-wrap gap-2"><Button disabled={blocked || !exported.score} onClick={() => run(async () => { const xml = exportMusicXML(exported.score!), path = await nativeBridge.showSaveDialog("Score.musicxml", "Export concert-pitch score", "*.musicxml"); if (path) await writeProductionText(path, xml); })}>Export MusicXML</Button>
      <Button disabled={blocked} onClick={() => run(async () => { const epoch = getProjectEpoch(), path = await nativeBridge.showOpenDialog("Review MusicXML score", "*.musicxml;*.xml"); if (!path) return; const score = parseScoreDocument(await runProductionTask("scoreRead", { filePath: path })); if (epoch !== getProjectEpoch()) throw new Error("The project changed."); setIncoming({ score, epoch }); setReviewed(false); })}>Review MusicXML import</Button>
      <Button disabled={blocked} onClick={() => { useDAWStore.setState({ productionPanel: null }); useDAWStore.getState().openCompositionEditor("articulations"); }}>Open Articulation Maps</Button></div>
    {(incoming?.score || exported.score) && <ScorePreview key={(incoming?.score || exported.score)!.title} score={(incoming?.score || exported.score)!} />}
    <section aria-label="Score compatibility report" className="space-y-2 rounded border border-daw-border p-3">{(incoming?.score || exported.score)?.issues.map((i, n) => <p key={n} className="break-words text-xs leading-5 text-daw-text-secondary">{i}</p>)}</section>
    {incoming && <section className="space-y-3 rounded border border-daw-border p-3"><h3 className="font-medium">{incoming.score.title} · {incoming.score.parts.length} parts</h3>
      <Input label="Score timeline offset (seconds)" type="number" min={0} max={86400} value={offset} onChange={e => { setOffset(Number(e.target.value)); setReviewed(false); }} />
      <label className="flex min-h-6 items-center gap-2"><Checkbox checked={adopt} disabled={blocked} onChange={() => { setAdopt(v => !v); setReviewed(false); }} />Replace project tempo/meter with score map (requires offset zero)</label>
      <label className="flex min-h-6 items-center gap-2"><Checkbox checked={reviewed} disabled={blocked} onChange={() => setReviewed(v => !v)} />I reviewed the score scope and map choice</label>
      <Button disabled={blocked || !reviewed || adopt && offset !== 0} onClick={() => run(async () => { await insertScoreTracks(scoreMIDI(incoming.score), incoming.epoch, offset, adopt ? scoreClock(incoming.score) : undefined); setIncoming(null); })}>Import reviewed score as MIDI</Button>
    </section>}
  </div>;
}

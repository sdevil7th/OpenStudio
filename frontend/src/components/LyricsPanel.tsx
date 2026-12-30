import { commitCueDraft, discardCueDraft, editCueDraft as setDraft } from "../services/cueDrafts";
import { WorkflowCueSidebar } from "./WorkflowCueSidebar";
import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { editProductionDocument, stageLyricsForAI, insertVocalCue } from "../services/productionWorkflows";
import { readProductionText, writeProductionText } from "../services/productionJobs";
import { exportSubtitles, parseTimedLyrics, type LyricCue, type VocalSource } from "../utils/productionDocument";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { revisionMatches } from "../utils/dialogueVariants";
import { Button, Input, NativeSelect, Textarea } from "./ui";
import { QuickNarration } from "./QuickNarration";
import {SpeechSynthesisPanel} from "./SpeechSynthesisPanel";
import { focusCurrentSpeechGeneration, useCueRewrite } from "./useCueRewrite";
export function ActiveLyricCue() {
  const cues = useDAWStore(useShallow(s => s.productionDocument.cues)); const [time, setTime] = useState(0);
  useEffect(() => { const update = () => setTime(useDAWStore.getState().transport.currentTime); update(); const timer = setInterval(update, 100); return () => clearInterval(timer); }, []);
  return <p aria-live="off" aria-label="Current lyric or speech cue" className="rounded bg-daw-dark p-3 text-base">{cues.filter(c => c.start <= time && c.end > time).map(c => c.text).join(" / ") || "No cue at the playhead"}</p>;
}
export function LyricsPanel({ run, blocked }: { run: (fn: () => Promise<unknown> | unknown) => void; blocked: boolean }) {
  const fallback = useDAWStore(s => s.productionPanel==="legacyNarration");
  const document = useDAWStore(useShallow(s => s.productionDocument));
  const id = useDAWStore(useShallow(s => s.productionCueId));
  const current = document.cues.find(c => c.id === id);
  const translation = current?.translation;
  const staleTranslation = !!translation && !revisionMatches(document.cues.find(c => c.id === translation.source.id), translation);
  const unsaved = useDAWStore(useShallow(s => s.cueDrafts.get(id)?.value));
  const draft = current ? unsaved ?? current : null;
  const [query, setQuery] = useState(""), [page, setPage] = useState(0);
  const scriptField = useRef<HTMLTextAreaElement>(null);
  const generationPanel = useRef<HTMLDivElement>(null);
  const [browseCues, setBrowseCues] = useState(false);
  const setId = (value: string) => {
    useDAWStore.setState({ productionCueId: value });
    setBrowseCues(false);
  };
  const [voiceName, setVoiceName] = useState(""), [rights, setRights] = useState<VocalSource["rights"]>("self"), [evidence, setEvidence] = useState(""), [destination, setDestination] = useState("");
  const allTracks = useDAWStore(useShallow(s => s.tracks));
  const tracks = allTracks.filter(t => !t.frozen && !t.linkedVideoOwner && ["audio", "ai"].includes(t.type));
  const results = document.cues.filter(c => c.text.toLowerCase().includes(query.toLowerCase()));
  const rewrite = useCueRewrite(current, () => {
    setBrowseCues(false);
    const originalProject = getProjectActivation();
    requestAnimationFrame(() => {
      if (getProjectActivation() === originalProject && useDAWStore.getState().productionCueId === id)
        focusCurrentSpeechGeneration(generationPanel.current);
    });
  });
  const save = () => { commitCueDraft(id); rewrite.cancel(); };
  return <div className="workflow-layout"><WorkflowCueSidebar cue={draft ?? undefined} expanded={browseCues} toggle={() => setBrowseCues(open => !open)} action="Choose or edit cue" unsaved={!!unsaved}>
    <WorkflowHelp title="Cue editing help">Timed cues are project edits, independent of a clip's stretching or pitch. SRT retains intervals; LRC ends use the next line (last line: four seconds). Speech uses recording/import, offline stock voices or the experimental permitted-reference local cloning workflow below. Vocal-source records document provenance; recording permission alone does not authorise synthetic voice creation.</WorkflowHelp>
    {!id&&<ActiveLyricCue />}
    <div className="flex flex-wrap gap-2">
      <Button disabled={blocked} onClick={() => run(() => { const start = Math.min(86399, useDAWStore.getState().transport.currentTime), cue: LyricCue = { id: crypto.randomUUID(), start, end: Math.min(86400, start + 4), text: "New cue", voiceId: "", kind: "lyric" }; editProductionDocument({ ...document, cues: [...document.cues, cue] }, "Add timed cue"); setId(cue.id); })}>New cue at cursor</Button><details><summary className="cursor-pointer px-2 py-2 text-xs">Subtitle & lyric tools</summary><div className="flex flex-wrap gap-2 p-2">
      <Button disabled={blocked} onClick={() => run(async () => { const epoch = getProjectEpoch(), before = document; const path = await nativeBridge.showOpenDialog("Import timed lyrics", "*.srt;*.lrc"); if (!path) return; const cues = parseTimedLyrics(await readProductionText(path), path.toLowerCase().endsWith(".lrc") ? "lrc" : "srt"); if (epoch !== getProjectEpoch() || before !== useDAWStore.getState().productionDocument) throw new Error("Project/cues changed during import."); editProductionDocument({ ...before, cues: [...before.cues, ...cues] }, "Import timed lyrics"); })}>Import SRT / LRC</Button>
      <Button disabled={blocked || !document.cues.length} onClick={() => run(async () => { const text = exportSubtitles(document.cues), path = await nativeBridge.showSaveDialog("Lyrics.srt", "Export timed cues", "*.srt"); if (path) await writeProductionText(path, text); })}>Export SRT</Button>
      <Button disabled={blocked || !document.cues.length} onClick={() => run(() => stageLyricsForAI(document.cues.filter(c => c.kind === "lyric")))}>Use lyrics on selected AI track</Button></div></details>
    </div>
    <Input label="Search cues" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} fullWidth />
    <div className="flex flex-wrap gap-2">{results.length>24&&<Button size="sm" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous cues</Button>}<span className="self-center text-xs">{results.length} cues · page {page + 1}</span>{results.length>24&&<Button size="sm" disabled={(page + 1) * 24 >= results.length} onClick={() => setPage(p => p + 1)}>Next cues</Button>}</div>
    <div aria-label="Timed cues" className="workflow-cue-list flex flex-col gap-1">{results.slice(page * 24, (page + 1) * 24).map(c => <Button key={c.id} className="workflow-cue-row" variant={c.id === id ? "primary" : "ghost"} onClick={() => setId(c.id)}><span>{c.text}<small>{c.start.toFixed(3)}–{c.end.toFixed(3)} s · {c.kind}</small></span></Button>)}</div>
    {draft && <section aria-label="Edit timed cue" className="space-y-3 rounded border border-daw-border p-3">
      <Textarea ref={scriptField} label="Cue text" value={draft.text} maxLength={8000} onChange={e => setDraft({ ...draft, text: e.target.value })} fullWidth />
      {rewrite.active && <Button variant="primary" disabled={blocked} onClick={() => run(rewrite.saveAndReturn)}>
        {unsaved ? "Save and return to generation" : "Return to generation"}
      </Button>}
      <Button variant="primary" disabled={blocked} onClick={() => run(save)}>Save cue</Button>
      {unsaved && <Button disabled={blocked} onClick={() => {discardCueDraft(id);rewrite.cancel();}}>Discard draft</Button>}
      <details><summary className="cursor-pointer text-xs text-daw-text-secondary">Cue timing & source</summary><div className="space-y-3 pt-3">      <div className="flex flex-wrap gap-3"><Input label="Cue start (seconds)" type="number" min={0} max={86400} value={draft.start} onChange={e => setDraft({ ...draft, start: Number(e.target.value) })} /><Input label="Cue end (seconds)" type="number" min={0} max={86400} value={draft.end} onChange={e => setDraft({ ...draft, end: Number(e.target.value) })} /></div>
      <div className="flex flex-wrap gap-3"><NativeSelect label="Cue kind" disabled={!!draft.dialogue} value={draft.kind} options={[{ value: "lyric", label: "Lyric" }, { value: "speech", label: "Speech / dialogue" }]} onChange={v => setDraft({ ...draft, kind: v as LyricCue["kind"] })} /><NativeSelect label="Vocal source" value={draft.voiceId} options={[{ value: "", label: "No linked vocal source" }, ...document.voices.map(v => ({ value: v.id, label: v.name }))]} onChange={v => setDraft({ ...draft, voiceId: String(v) })} /></div>
      <div className="flex flex-wrap gap-2"><Button disabled={blocked} onClick={() => run(() => useDAWStore.getState().seekTo(draft.start))}>Seek to cue</Button>
        <Button disabled={blocked} onClick={() => setDraft({ ...draft, start: useDAWStore.getState().transport.currentTime })}>Stamp start from playhead</Button><Button disabled={blocked} onClick={() => setDraft({ ...draft, end: useDAWStore.getState().transport.currentTime })}>Stamp end from playhead</Button>
        <Button disabled={blocked} variant="danger" onClick={() => run(() => { editProductionDocument({ ...document, cues: document.cues.filter(c => c.id !== draft.id) }, "Delete timed cue"); setId(""); })}>Delete cue</Button></div>
      <NativeSelect label="Vocal audio destination" value={destination} options={[{ value: "", label: "New audio track" }, ...tracks.map(t => ({ value: t.id, label: t.name }))]} onChange={v => setDestination(String(v))} fullWidth />
      {staleTranslation && <p role="status">The source has changed. Review the translation in Dialogue before inserting it.</p>}
      <Button disabled={blocked || staleTranslation || !current?.voiceId} onClick={() => run(() => insertVocalCue(draft.id, destination))}>Insert saved cue's vocal audio</Button>
      <WorkflowHelp title="Cue editing help">Uses the linked source from sample zero. Speech must fit the saved cue in full; extend the cue if needed. Lyrics retain their bounded source window. Save timing/source changes before insertion. Existing destination FX remain active.</WorkflowHelp>
      </div></details>
    </section>}
    </WorkflowCueSidebar><main className="workflow-editor space-y-4">
      {fallback && <QuickNarration blocked={blocked} run={run}/>}
    <div ref={generationPanel}><SpeechSynthesisPanel onRewrite={()=>{rewrite.begin();setBrowseCues(true);requestAnimationFrame(()=>scriptField.current?.focus());}} cue={current ?? null} saved={!!draft && !unsaved} blocked={blocked} run={run}/></div>
    <details><summary className="cursor-pointer rounded border border-daw-border p-3 text-sm">Recordings & source library ({document.voices.length})</summary><section aria-label="Vocal source records" className="space-y-3 rounded border border-daw-border p-3">
      <h3 className="font-medium">Vocal sources and permission</h3>
      <Input label="Vocal source label" value={voiceName} maxLength={200} onChange={e => setVoiceName(e.target.value)} fullWidth />
      <NativeSelect label="Right to use this recording" value={rights} options={[{ value: "self", label: "My own voice/recording" }, { value: "permission", label: "Speaker's explicit permission" }, { value: "licensed", label: "Licensed recording" }]} onChange={v => setRights(v as VocalSource["rights"])} fullWidth />
      <Textarea label="Source, permission or licence details" value={evidence} maxLength={4000} onChange={e => setEvidence(e.target.value)} fullWidth />
      <Button disabled={blocked || !voiceName.trim() || !evidence.trim()} onClick={() => run(async () => { const epoch = getProjectEpoch(), path = await nativeBridge.showOpenDialog("Choose authorised vocal recording", "*.wav;*.aiff;*.flac;*.ogg;*.mp3"); if (!path) return; const info = await nativeBridge.importMediaFile(path); if (!info?.duration || epoch !== getProjectEpoch() || document !== useDAWStore.getState().productionDocument) throw new Error("Recording unavailable or project changed."); editProductionDocument({ ...document, voices: [...document.voices, { id: crypto.randomUUID(), name: voiceName.trim(), filePath: info.filePath, rights, evidence: evidence.trim() }] }, "Register authorised vocal source"); })}>Choose and register recording</Button>
      {document.voices.map(v => <div key={v.id} className="flex flex-wrap items-center gap-2 rounded bg-daw-dark p-2 text-xs"><span className="min-w-0 flex-1 break-words">{v.name} · {v.rights} · {v.evidence}<br />{v.filePath}</span><Button size="sm" disabled={blocked || document.cues.some(c => c.voiceId === v.id || c.dialogue?.takes.some(t=>t.voiceId===v.id))} onClick={() => run(() => editProductionDocument({ ...document, voices: document.voices.filter(x => x.id !== v.id) }, "Remove vocal source record"))}>Remove record</Button></div>)}
    </section></details>
    </main>
  </div>;
}

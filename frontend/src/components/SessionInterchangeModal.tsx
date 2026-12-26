import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { useInterchange, startInterchange, cancelInterchange, recheckInterchange, relinkInterchangeClip, importInterchange, exportInterchange } from "../services/sessionInterchange";
import { planInterchangeExport } from "../utils/sessionInterchange";
import { getProjectEpoch } from "../utils/projectLifetime";
import { Button, Checkbox, Input, Modal, NativeSelect } from "./ui";

const subscribeHistory = (callback: () => void) => commandManager.subscribe(callback);
const historyRevision = () => commandManager.getRevision();
export function SessionInterchangeModal() {
  const daw = useDAWStore(useShallow(s => ({ tracks: s.tracks, selectedTrackIds: s.selectedTrackIds, projectName: s.projectName,
    markers: s.markers, regions: s.regions, tempoMarkers: s.tempoMarkers, historyBusy: s.historyBusy, historyError: s.historyError,
    mode: s.interchangeMode, close: s.closeInterchange, open: s.openInterchange, projectId: s.projectPersistentId })));
  const state = useInterchange(useShallow(s => ({ busy: s.busy, progress: s.progress, preview: s.preview, previewEpoch: s.previewEpoch, error: s.error, exportResult: s.exportResult })));
  useSyncExternalStore(subscribeHistory, historyRevision, historyRevision);
  const [selected, setSelected] = useState(() => daw.selectedTrackIds.length ? daw.selectedTrackIds : daw.tracks.filter(t => t.clips.length).map(t => t.id));
  const [includeMuted, setIncludeMuted] = useState(false), [rate, setRate] = useState(48000), [name, setName] = useState("OpenStudio session");
  const [parent, setParent] = useState(""), [input, setInput] = useState(() => useInterchange.getState().inputPath || ""), [mapping, setMapping] = useState<Record<string, string>>({});
  const [shift, setShift] = useState(0), [reviewed, setReviewed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const plan = useMemo(() => {
    try { return { value: planInterchangeExport(daw, selected, includeMuted), error: "" }; }
    catch (e) { return { value: undefined, error: String(e) }; }
  }, [daw.tracks, daw.markers, daw.regions, daw.tempoMarkers, selected, includeMuted]);
  const planRevision = JSON.stringify(plan);
  useEffect(() => { setReviewed(false); }, [planRevision, daw.mode, state.preview, mapping, shift, rate, parent, name]);
  useEffect(() => { if (state.preview) setMapping(Object.fromEntries(state.preview.tracks.filter(t => t.supported && t.clips.length).map(t => [t.id, ""]))); }, [state.preview?.compositionId]);
  const run = async (operation: () => Promise<unknown>) => { setBusy(true); setError(""); try { await operation(); } catch (e) { setError(String(e)); } finally { setBusy(false); } };
  const blocked = busy || state.busy || daw.historyBusy;
  const ownHistory = (redo: boolean) => { const stack = redo ? commandManager.getRedoStack() : commandManager.getUndoStack(); return stack[stack.length - 1]?.type === "IMPORT_AAF_AUDIO"; };
  const replay = (redo: boolean) => void run(async () => {
    if (!ownHistory(redo)) return;
    if (redo) commandManager.redo(); else commandManager.undo();
    if (!await commandManager.whenIdle()) throw new Error(commandManager.getError());
  });
  const issues = daw.mode === "import" ? state.preview?.issues ?? [] : plan.value?.issues ?? [];
  return <Modal isOpen title="Session Interchange" size="xl" fullHeight onClose={daw.close}
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={blocked || !ownHistory(false)} onClick={() => replay(false)}>Undo AAF import</Button><Button size="sm" disabled={blocked || !ownHistory(true)} onClick={() => replay(true)}>Redo AAF import</Button></div>
      <div className="flex flex-wrap gap-2">{state.busy && <><Button size="sm" onClick={() => void run(recheckInterchange)}>Recheck worker</Button><Button size="sm" variant="danger" onClick={() => void run(cancelInterchange)}>Cancel worker</Button></>}<Button variant="ghost" onClick={daw.close}>Close</Button></div>
    </div>}>
    <div className="space-y-4 p-4 text-sm">
      <div className="flex flex-wrap gap-2"><Button aria-pressed={daw.mode === "import"} onClick={() => daw.open("import")}>Import audio AAF</Button><Button aria-pressed={daw.mode === "export"} onClick={() => daw.open("export")}>Export audio AAF</Button>
        <Button variant="secondary" disabled={blocked} onClick={() => void run(() => startInterchange({ mode: "probe" }))}>Check AAF adapter</Button></div>
      <p className="text-xs leading-5 text-daw-text-secondary">Audio-only interchange. The bundled adapter needs Python 3.10+; it installs no models or pip packages. Review omissions before continuing. Closing this window keeps an owned worker running. Recipient-DAW compatibility requires separate qualification.</p>
      {(error || state.error || daw.historyError) && <p role="alert" className="break-words text-red-300">{error || state.error || daw.historyError}</p>}
      {state.progress.state !== "idle" && <p role="status" className="break-words text-xs">{state.progress.state} · {state.progress.phase || "AAF adapter"}{state.progress.result && typeof state.progress.result === "object" && "adapter" in state.progress.result ? " · " + String(state.progress.result.adapter) : ""}</p>}
      {daw.mode === "import" ? <>
        <div className="flex flex-wrap items-end gap-2"><Button disabled={blocked} onClick={() => void run(async () => {
          const path = await nativeBridge.showOpenDialog("Review AAF audio session", "*.aaf"); if (!path) return; setInput(path);
          await startInterchange({ mode: "import", filePath: path });
        })}>Choose AAF to review</Button><span className="min-w-0 flex-1 break-all text-xs text-daw-text-secondary">{input}</span></div>
        {state.preview && <>
          <NativeSelect label="Composition" value={state.preview.compositionId} options={state.preview.compositions.map(c => ({ value: c.id, label: c.name }))} disabled={blocked || !input}
            onChange={id => void run(() => startInterchange({ mode: "import", filePath: input, compositionId: String(id) }))} fullWidth />
          {state.previewEpoch !== getProjectEpoch() && <p className="text-amber-300">The project changed after review. Read this AAF again before importing.</p>}
          <section aria-label="AAF track mapping" className="space-y-3">
            <h3 className="font-medium">Track mapping</h3>
            <p className="text-xs leading-5 text-daw-text-secondary">Append at the original timeline positions plus the offset below. Existing destination mixer/FX remain active; overlapping clips mix together. Project tempo and meter stay as they are.</p>
            {state.preview.tracks.map(t => <div key={t.id} className="space-y-2 rounded border border-daw-border p-3">
              <label className="flex min-h-6 items-center gap-2"><Checkbox checked={Object.prototype.hasOwnProperty.call(mapping, t.id)} disabled={blocked || !t.supported || !t.clips.length}
                onChange={() => setMapping(m => { const next = { ...m }; if (Object.prototype.hasOwnProperty.call(next, t.id)) delete next[t.id]; else next[t.id] = ""; return next; })} />
                <span className="min-w-0 break-words">{t.name} · {t.clips.length} clips{t.supported ? "" : " · unsupported"}</span></label>
              {t.supported && Object.prototype.hasOwnProperty.call(mapping, t.id) && <NativeSelect label={"Destination for " + t.name} value={mapping[t.id]}
                options={[{ value: "", label: "New audio track" }, ...daw.tracks.filter(track => !track.frozen && ["audio", "ai"].includes(track.type)).map(track => ({ value: track.id, label: track.name }))]}
                onChange={value => setMapping(m => ({ ...m, [t.id]: String(value) }))} disabled={blocked} fullWidth />}
              {t.clips.filter(c => c.missing).map(c => <div key={c.id} className="flex flex-wrap items-center gap-2 text-xs text-amber-300"><span className="min-w-0 flex-1 break-all">Missing: {c.filePath}</span>
                <Button size="sm" disabled={blocked} onClick={() => void run(async () => { const path = await nativeBridge.showOpenDialog("Relink AAF source", "*.wav;*.aiff;*.flac;*.ogg"); if (path) relinkInterchangeClip(t.id, c.id, path); })}>Relink {c.name}</Button></div>)}
            </div>)}
          </section>
          <Input label="Timeline offset (seconds)" type="number" min={0} max={86400} value={shift} onChange={e => setShift(Number(e.target.value))} />
        </>}
      </> : <>
        <p className="text-xs leading-5 text-daw-text-secondary">Consolidates current audio files to PCM24, splits stereo/overlaps into mono AAF lanes, and embeds the audio. The new folder also contains WAV media and compatibility.json. There are zero trim handles. No existing folder is overwritten. Export captures a snapshot when started.</p>
        <fieldset className="space-y-2"><legend className="mb-2 font-medium">Tracks to export</legend>{daw.tracks.map(t => <label key={t.id} className="flex items-center gap-2">
          <Checkbox checked={selected.includes(t.id)} disabled={blocked} onChange={() => setSelected(v => v.includes(t.id) ? v.filter(id => id !== t.id) : [...v, t.id])} /><span className="min-w-0 break-words">{t.name} · {t.clips.length} audio / {t.midiClips.length} MIDI clips</span></label>)}</fieldset>
        <label className="flex min-h-6 items-center gap-2"><Checkbox checked={includeMuted} disabled={blocked} onChange={() => setIncludeMuted(v => !v)} />Include muted tracks and clips as audible audio</label>
        <NativeSelect label="AAF sample rate" value={rate} options={[44100, 48000, 96000].map(r => ({ value: r, label: (r / 1000) + " kHz" }))} onChange={r => setRate(Number(r))} disabled={blocked} fullWidth />
        <Input label="New export folder name" value={name} onChange={e => setName(e.target.value)} maxLength={80} />
        <Button disabled={blocked} onClick={() => void run(async () => { const path = await nativeBridge.browseForFolder("Choose interchange destination parent"); if (path) setParent(path); })}>Choose destination parent</Button>
        <p className="break-all text-xs text-daw-text-secondary">{parent || "No destination selected"}</p>
        {plan.error && <p role="alert" className="text-red-300">{plan.error}</p>}
      </>}
      <section aria-label="Interchange compatibility report" className="space-y-2 rounded border border-daw-border p-3">
        <h3 className="font-medium">Compatibility report</h3>
        {!issues.length && <p className="text-xs text-daw-text-secondary">Choose a session to review its supported audio and omissions.</p>}
        <ul className="space-y-2 text-xs leading-5">{issues.map((i, n) => <li key={i.code + n} className={i.severity === "error" ? "break-words text-red-300" : "break-words text-daw-text-secondary"}>{i.severity === "error" ? "Blocked: " : "Omitted/changed: "}{i.message}</li>)}</ul>
        <label className="flex min-h-6 items-center gap-2"><Checkbox checked={reviewed} onChange={() => setReviewed(v => !v)} disabled={blocked} />I reviewed the compatibility report</label>
      </section>
      {daw.mode === "import" ? <Button variant="primary" disabled={blocked || !reviewed || !state.preview || state.previewEpoch !== getProjectEpoch() || !Object.keys(mapping).length}
        onClick={() => void run(() => importInterchange(mapping, shift))}>Import selected audio</Button>
        : <Button variant="primary" disabled={blocked || !reviewed || !parent || !plan.value?.tracks.length || !!plan.error || plan.value.issues.some(i => i.severity === "error")}
          onClick={() => void run(() => exportInterchange(plan.value!, parent, name, rate))}>Export new AAF package</Button>}
      {state.exportResult && <p role="status" className="break-all text-xs text-daw-text-secondary">Published: {state.exportResult.directory}. The package includes compatibility.json.</p>}
    </div>
  </Modal>;
}

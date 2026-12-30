import { useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { STARTER_CONTENT, STOCK_SOUNDS, starterMatches } from "../data/starterContent";
import { Button, Input, Modal } from "./ui";
import { UserLibraryBrowser } from "./UserLibraryBrowser";

export function StarterLibrary({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"session" | "sound" | "user">("session");
  const [includePattern, setIncludePattern] = useState(true);
  const [selectedId, setSelectedId] = useState(STARTER_CONTENT[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { isProjectLoading, historyBusy, playing, recording, projectRestoreError, requestLoadStarterContent } = useDAWStore(useShallow(s => ({
    isProjectLoading: s.isProjectLoading, historyBusy: s.historyBusy, playing: s.transport.isPlaying,
    recording: s.transport.isRecording, projectRestoreError: s.projectRestoreError, requestLoadStarterContent: s.requestLoadStarterContent,
  })));
  const entries = STARTER_CONTENT.filter(entry => entry.kind === kind && starterMatches(entry, query));
  const entry = entries.find(candidate => candidate.id === selectedId) ?? entries[0];
  const blocked = busy || isProjectLoading || historyBusy || playing || recording || !!projectRestoreError;
  const open = async () => {
    if (!entry || blocked) return;
    setBusy(true); setError("");
    try {
      if (await requestLoadStarterContent(entry.id)) onClose();
      else setError("The starter could not be opened. Check the project message and any recovery error before continuing.");
    } catch { setError("The starter could not be opened. Check the project message before continuing."); }
    finally { setBusy(false); }
  };
  const insert = async () => {
    if (!entry || blocked) return;
    setBusy(true); setError("");
    try {
      if (await useDAWStore.getState().insertStarterContent(entry.id, includePattern)) onClose();
      else setError("The starter could not be inserted. Check the project message before continuing.");
    } catch { setError("The starter could not be inserted. The existing tracks were kept."); }
    finally { setBusy(false); }
  };
  return <Modal isOpen title="Starter Library" size="xl" fullHeight onClose={() => { if (!busy) onClose(); }} footer={<div className="flex flex-wrap items-center justify-between gap-3">
    <span className="min-w-0 flex-1 basis-60 text-xs text-daw-text-muted">{kind === "user" ? "Folders, tags and favourites stay on this computer." : "Insert adds new tracks in one Undo. Open as new project uses Save/Discard/Cancel."}</span>
    <Button disabled={busy} onClick={onClose}>Close</Button>
    {kind !== "user" && <><Button disabled={!entry || blocked} loading={busy} onClick={() => void open()}>Open as new project</Button>
    <Button variant="primary" disabled={!entry || blocked} loading={busy} onClick={() => void insert()}>Insert into current project</Button></>}
  </div>}>
    <div className="flex flex-col gap-4 p-4">
      <p className="text-sm text-daw-text-muted">Original MIDI, four stock instruments and complete factory sounds, plus an index of your own audio folders. Choose a starter to open or insert, or search your local audio.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Content type">
        <Button disabled={busy} aria-pressed={kind === "session"} onClick={() => setKind("session")}>Starter sessions (3)</Button>
        <Button disabled={busy} aria-pressed={kind === "sound"} onClick={() => setKind("sound")}>Stock sounds (12)</Button>
        <Button disabled={busy} aria-pressed={kind === "user"} onClick={() => setKind("user")}>Your audio folders</Button>
      </div>
      {kind === "user" ? <UserLibraryBrowser onClose={onClose} /> : <>
      <Input fullWidth label="Search starter content" placeholder="Search instruments, styles or learning goals" value={query} onChange={event => setQuery(event.target.value)} />
      <p role="status" className="text-xs text-daw-text-muted">{entries.length} {entries.length === 1 ? "result" : "results"}</p>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2" role="group" aria-label="Starter content results">
          {entries.map(candidate => <button key={candidate.id} type="button" aria-pressed={entry?.id === candidate.id} onClick={() => setSelectedId(candidate.id)} className="min-h-11 rounded border border-daw-border bg-daw-dark px-3 py-2 text-left text-sm aria-pressed:border-daw-accent aria-pressed:bg-daw-accent/10 focus-visible:outline-2 focus-visible:outline-daw-accent">
            <span className="block break-words font-medium">{candidate.name}</span>
            <span className="block text-xs text-daw-text-muted">{candidate.tags.join(" · ")} · {candidate.tempo} BPM</span>
          </button>)}
          {!entries.length && <p className="py-3 text-sm">No matching content. Try another search or content type.</p>}
        </div>
        {entry && <section aria-label="Selected starter details" className="flex min-w-0 flex-[2] basis-80 flex-col gap-3 rounded border border-daw-border p-4">
          <h3 className="break-words text-lg font-semibold">{entry.name}</h3>
          <p className="text-sm">{entry.description}</p>
          <p className="text-xs text-daw-text-muted">{entry.bars} bars · 4/4 · {entry.key} · {entry.tempo} BPM</p>
          <h4 className="text-sm font-medium">Included sounds</h4>
          <ul className="list-inside list-disc text-sm">{entry.sounds.map(id => { const sound = STOCK_SOUNDS.find(candidate => candidate.id === id)!; return <li key={id}>{sound.name} — {sound.plugin.replace("OpenStudio ", "")}</li>; })}</ul>
          <h4 className="text-sm font-medium">Try this</h4>
          <ol className="list-decimal space-y-2 pl-5 text-sm">{entry.lessons.map(step => <li key={step}>{step}</li>)}</ol>
          <p className="text-xs text-daw-text-muted">These steps are saved in Project Notes. Original MIDI and starting sounds: CC0-1.0, free to use in your music. Instrument software keeps its own license.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includePattern} onChange={event => setIncludePattern(event.target.checked)} />Include original MIDI pattern when inserting</label>
          <p className="text-xs text-daw-text-muted">Insertion adds new instrument tracks at the stopped playhead. Patterns follow this project's tempo map; its tempo, meter, key and existing FX stay as they are. Original phrases are authored in C minor. Learning notes are included when opening a new project.</p>
        </section>}
      </div>
      </>}
      {(playing || recording) && <p role="status" className="text-sm">Stop playback and recording before opening starter content.</p>}
      {projectRestoreError && <p role="alert" className="text-sm">Resolve the current session recovery error before opening another project.</p>}
      {error && <p role="alert" className="text-sm">{error}</p>}
    </div>
  </Modal>;
}

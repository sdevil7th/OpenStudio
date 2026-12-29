import { useEffect, useRef, useState } from "react";
import { MediaPreviewController } from "../services/mediaPreview";
import { useShallow } from "zustand/shallow";
import { nativeBridge, type WorkRecoveryEntry } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { aiRecoveryProblem, importRecoveredAudio, recoveryAlreadyImported, restartRecoveredAI, resumeRecoveredAIImport } from "../services/workRecovery";
import { Button, NativeSelect } from "./ui";
import { recoverStemEntry } from "../services/stemJobs";

export function WorkRecoveryItems({ entries, busy, setBusy, remove }: {
  entries: WorkRecoveryEntry[]; busy: boolean; setBusy: (value: boolean) => void; remove: (id: string) => void;
}) {
  const { tracks } = useDAWStore(useShallow(state => ({ tracks: state.tracks })));
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [prepared, setPrepared] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState("");
  const running = useRef(false);
  const preview = useRef<MediaPreviewController | null>(null);
  useEffect(() => {
    const controller = new MediaPreviewController(nativeBridge, state => {
      if (state.state !== "playing" && state.state !== "loading") setPreviewId("");
      if (state.error) setError(state.error);
    });
    preview.current = controller;
    const timer = window.setInterval(() => { void controller.poll(); }, 200);
    return () => { window.clearInterval(timer); controller.dispose(); preview.current = null; };
  }, []);
  if (!entries.length) return null;
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError("");
    try { await action(); } catch (error) { setError(String(error)); } finally { running.current = false; setBusy(false); }
  };
  const prepare = async (entry: WorkRecoveryEntry) => {
    if (entry.kind === "ai") {
      if (!entry.outputFile) throw new Error("There is no completed output to import");
      return entry.outputFile;
    }
    if (prepared[entry.id]) return prepared[entry.id];
    const result = await nativeBridge.workRecovery("repair", entry.id) as WorkRecoveryEntry;
    if (typeof result?.repairedPath !== "string" || !result.repairedPath || result.error)
      throw new Error(typeof result?.error === "string" ? result.error : "Could not repair this recording");
    setPrepared(current => ({ ...current, [entry.id]: result.repairedPath! }));
    return result.repairedPath;
  };
  return <div className="space-y-3">
    <h3 className="text-sm font-semibold text-daw-text">Recordings and AI work</h3>
    <p className="text-xs leading-5 text-daw-text-muted">Recording repair uses the complete samples already on disk. AI restart uses the saved request and seed from the beginning.</p>
    <NativeSelect label="Import destination" value={target} onChange={value => setTarget(String(value))} disabled={busy}
      options={[{ value: "", label: "New audio track (included in undo)" }, ...tracks.map(track => ({ value: track.id, label: track.name }))]} fullWidth />
    {error && <p role="alert" className="break-words text-sm text-red-300">{error}</p>}
    {entries.map(entry => {
      const hasAudio = entry.kind === "recording" ? !entry.error && (entry.duration ?? 0) > 0 : entry.kind === "ai" && !!entry.outputFile;
      const problem = entry.kind === "ai" ? aiRecoveryProblem(entry) : null;
      const imported = recoveryAlreadyImported(entry.id);
      return <section key={entry.id} className="min-w-0 space-y-2 rounded-lg border border-daw-border bg-daw-dark p-4">
        <h4 className="break-words text-sm font-medium text-daw-text">{entry.kind === "recording" ? "Interrupted recording" : entry.kind === "stem" ? "Stem separation" : "AI generation"} · {entry.projectName || entry.trackId || "Untitled"}</h4>
        <p className="break-all text-xs leading-5 text-daw-text-muted">{entry.kind === "recording" ? entry.path : entry.kind === "stem" ? "Recover results or the saved separation request into its original project." : `${entry.modelId} · ${entry.workflowId}`}</p>
        {entry.duration != null && <p className="text-xs text-daw-text-secondary">{entry.duration.toFixed(2)} seconds recoverable · {(entry.droppedSamples ?? 0)} known dropped samples · {(entry.ignoredTailBytes ?? 0)} incomplete tail bytes omitted</p>}
        {entry.error && <p className="break-words text-xs text-red-300">{entry.error}</p>}
        {entry.kind === "ai" && problem && !hasAudio && <p className="text-xs leading-5 text-amber-300">{problem}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {entry.kind === "stem" && <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(async () => {
            const record = await recoverStemEntry(entry);
            useDAWStore.getState().openStemSeparation(record.source.trackId, record.source.clipId, record.source.name, record.source.duration);
            remove(entry.id);
          })}>Recover stem request/results</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(async () => {
            if (previewId === entry.id) { await preview.current?.stop(); setPreviewId(""); }
            if (!await nativeBridge.workRecovery("dismiss", entry.id)) throw new Error("Could not dismiss this reminder");
            remove(entry.id);
          })}>Dismiss reminder</Button>
          {hasAudio && <>
            {entry.kind === "ai" && !problem && <Button variant="primary" size="sm" disabled={busy || imported} onClick={() => void run(async () => {
              await preview.current?.stop(); setPreviewId("");
              await resumeRecoveredAIImport(entry); remove(entry.id);
            })}>Resume original import</Button>}
            <Button size="sm" disabled={busy} onClick={() => void run(async () => {
              if (previewId === entry.id) { await preview.current?.stop(); setPreviewId(""); }
              else { const path = await prepare(entry); setPreviewId(entry.id); await preview.current?.start(path); }
            })}>{previewId === entry.id ? "Stop preview" : "Preview copy"}</Button>
            <Button variant="primary" size="sm" disabled={busy || imported} onClick={() => void run(async () => {
              await preview.current?.stop(); setPreviewId("");
              await importRecoveredAudio(entry, await prepare(entry), target);
              remove(entry.id);
            })}>{imported ? "Already imported" : "Import recovered audio"}</Button>
          </>}
          {entry.kind === "ai" && !hasAudio && <Button variant="primary" size="sm" disabled={busy || !!problem} onClick={() => void run(async () => {
            if (await restartRecoveredAI(entry)) remove(entry.id);
          })}>Restart generation</Button>}
        </div>
      </section>;
    })}
  </div>;
}

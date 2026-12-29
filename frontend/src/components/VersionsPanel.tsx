import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { editProductionDocument, listNamedVersions, createNamedVersion, readNamedVersion, makeReviewFile, applyReviewFile, type NamedVersion } from "../services/productionWorkflows";
import { readProductionText, writeProductionText } from "../services/productionJobs";
import { compareDocuments, describeVersionChanges, parseReviewFile, mergeReviewNotes, type ReviewFile } from "../utils/productionDocument";
import { getProjectEpoch } from "../utils/projectLifetime";
import { Button, Input, NativeSelect, Textarea, Checkbox } from "./ui";
import {CollaborationPanel} from "./CollaborationPanel";
export function VersionsPanel({ run, blocked }: { run: (fn: () => Promise<unknown> | unknown) => void; blocked: boolean }) {
  const state = useDAWStore(useShallow(s => ({ projectId: s.projectPersistentId, document: s.productionDocument })));
  const [entries, setEntries] = useState<NamedVersion[]>([]), [id, setId] = useState(""), [name, setName] = useState(""), [note, setNote] = useState("");
  const [comparison, setComparison] = useState<{ id: string; fields: string[]; details: string[]; json: string; epoch: number } | null>(null), [reviewed, setReviewed] = useState(false);
  const [author, setAuthor] = useState(""), [comment, setComment] = useState(""), [incoming, setIncoming] = useState<ReviewFile | null>(null), [strategy, setStrategy] = useState<"local" | "incoming">("local");
  const refresh = async () => setEntries(await listNamedVersions());
  useEffect(() => { setEntries([]); setId(""); setComparison(null); setIncoming(null); setReviewed(false); }, [state.projectId]);
  useEffect(() => { setReviewed(false); setComparison(null); }, [id]);
  const conflicts = incoming ? mergeReviewNotes(state.document.reviews, incoming.notes, strategy).conflicts : [];
  const selected = entries.find(v => v.id === id);
  return <div className="space-y-4">
    <CollaborationPanel run={run} blocked={blocked}/>
    <WorkflowHelp title="Version details">Named versions copy the full project and known media into immutable local snapshots. Opaque plugin resources/binaries and NAM/IR assets still need separate transfer. Up to 64 versions, 16 MiB project JSON each; media copies can be large. Restore preserves a recovery copy, changes this session with one Undo, and does not overwrite the saved project until Save.</WorkflowHelp>
    <Input label="Version name" value={name} maxLength={120} onChange={e => setName(e.target.value)} fullWidth />
    <Textarea label="Version notes" value={note} maxLength={4000} onChange={e => setNote(e.target.value)} fullWidth />
    <div className="flex flex-wrap gap-2"><Button disabled={blocked || !name.trim()} onClick={() => run(async () => { const v = await createNamedVersion(name, note); await refresh(); setId(v.id); })}>Create media-inclusive version</Button><Button disabled={blocked} onClick={() => run(refresh)}>Refresh versions</Button></div>
    <NativeSelect label="Named project version" value={id} options={[{ value: "", label: "Choose a retained version" }, ...entries.map(v => ({ value: v.id, label: v.name + " · " + new Date(v.createdAt).toLocaleString() }))]} onChange={v => setId(String(v))} fullWidth disabled={blocked} />
    {selected && <p className="break-words text-xs text-daw-text-secondary">{selected.note}<br />{selected.projectPath}<br />{selected.copied} files copied. {selected.limitations}</p>}
    <div className="flex flex-wrap gap-2"><Button disabled={blocked || !id} onClick={() => run(async () => { const epoch = getProjectEpoch(), v = await readNamedVersion(id), current = await useDAWStore.getState().captureProjectSnapshot(); if (epoch !== getProjectEpoch()) throw new Error("Project changed."); setComparison({ id, fields: compareDocuments(JSON.parse(current), JSON.parse(v.json)), details: describeVersionChanges(JSON.parse(current), JSON.parse(v.json)), json: v.json, epoch }); setReviewed(false); })}>Compare with current project</Button>
      <Button disabled={blocked || !selected} onClick={() => run(async () => { const epoch = getProjectEpoch(), path = await nativeBridge.browseForFolder("Choose portable version destination"); if (!path || epoch !== getProjectEpoch()) return; const { json, entry } = await readNamedVersion(id); const result = await nativeBridge.collectProjectMedia(json, entry.projectPath, path, entry.name); if (!result.success) throw new Error(result.error || "Portable handoff failed."); useDAWStore.getState().showToast("Portable project: " + result.projectPath, "success"); })}>Collect portable copy of version</Button></div>
    {comparison && <section aria-label="Version comparison" className="space-y-2 rounded border border-daw-border p-3">
      <p className="break-words text-sm">{comparison.fields.length ? "Changed document fields: " + comparison.fields.join(", ") : "No serialized document fields differ."}</p>
      <ul className="space-y-1 text-xs">{comparison.details.map((d, i) => <li key={i} className="break-words">{d}</li>)}</ul>
      <WorkflowHelp title="Version details">Comparison includes complete serialized fields, not audio listening. Collected media paths can differ. Restore retains the snapshot's settings, clips, FX states and production notes.</WorkflowHelp>
      <label className="flex min-h-6 items-center gap-2"><Checkbox checked={reviewed} onChange={() => setReviewed(v => !v)} disabled={blocked} />I reviewed the version and want to restore it</label>
      <Button disabled={blocked || !reviewed || comparison.id !== id} onClick={() => run(async () => { if (comparison.epoch !== getProjectEpoch()) throw new Error("Compare this version again in the current project."); if (!await useDAWStore.getState().restoreProjectVersion(comparison.json)) throw new Error("Version restore was not accepted. The recovery copy was retained."); setComparison(null); })}>Restore reviewed version</Button>
    </section>}
    <section aria-label="Portable review comments" className="space-y-3 rounded border border-daw-border p-3">
      <h3 className="font-medium">Review comments and handoff</h3>
      <WorkflowHelp title="Version details">Share a collected project through your chosen file service, then exchange .osreview comments. Nothing is sent automatically. Reviews retain a base version ID and project identity; matching IDs with changed content require the conflict choice below. This does not merge audio/project edits or provide realtime collaboration.</WorkflowHelp>
      <Input label="Review author" value={author} maxLength={200} onChange={e => setAuthor(e.target.value)} fullWidth />
      <Textarea label="Review comment" value={comment} maxLength={8000} onChange={e => setComment(e.target.value)} fullWidth />
      <Button disabled={blocked || !author.trim() || !comment.trim()} onClick={() => run(() => { const s = useDAWStore.getState(); editProductionDocument({ ...s.productionDocument, reviews: [...s.productionDocument.reviews, { id: crypto.randomUUID(), author: author.trim(), text: comment.trim(), time: s.transport.currentTime, status: "open", baseVersionId: id }] }, "Add review comment"); setComment(""); })}>Comment at playhead</Button>
      <div className="flex flex-wrap gap-2"><Button disabled={blocked || !state.document.reviews.length} onClick={() => run(async () => { const text = JSON.stringify(makeReviewFile(id), null, 2), path = await nativeBridge.showSaveDialog("Project.osreview", "Export review comments", "*.osreview"); if (path) await writeProductionText(path, text); })}>Export review file</Button>
        <Button disabled={blocked} onClick={() => run(async () => { const epoch = getProjectEpoch(), path = await nativeBridge.showOpenDialog("Review comments to merge", "*.osreview"); if (!path) return; const review = parseReviewFile(JSON.parse(await readProductionText(path))); if (epoch !== getProjectEpoch() || review.projectId !== useDAWStore.getState().projectPersistentId) throw new Error("This review belongs to another project."); setIncoming(review); })}>Review incoming comments</Button></div>
      {incoming && <div className="space-y-2 rounded bg-daw-dark p-3"><WorkflowHelp title="Version details">{incoming.notes.length} incoming notes · {conflicts.length} conflicts · base {incoming.baseVersionId || "unspecified"}{incoming.baseVersionId !== id ? " · differs from the selected base version" : ""}</WorkflowHelp>
        <NativeSelect label="Conflicting comment IDs" value={strategy} options={[{ value: "local", label: "Keep my existing comment" }, { value: "incoming", label: "Use incoming comment/status" }]} onChange={v => setStrategy(v as typeof strategy)} fullWidth />
        <Button disabled={blocked} onClick={() => run(() => { applyReviewFile(incoming, strategy); setIncoming(null); })}>Merge reviewed comments</Button></div>}
      {state.document.reviews.map(r => <div key={r.id} className="space-y-2 rounded bg-daw-dark p-3 text-xs"><p className="break-words">{r.time.toFixed(3)} s · {r.author} · {r.status} · base {r.baseVersionId || "unspecified"}<br />{r.text}</p>
        <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => run(() => useDAWStore.getState().seekTo(r.time))}>Seek to comment</Button><Button size="sm" disabled={blocked} onClick={() => run(() => editProductionDocument({ ...state.document, reviews: state.document.reviews.map(n => n.id === r.id ? { ...n, status: r.status === "open" ? "resolved" : "open" } : n) }, "Change review status"))}>{r.status === "open" ? "Resolve comment" : "Reopen comment"}</Button></div></div>)}
    </section>
  </div>;
}

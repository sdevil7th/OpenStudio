import { recordingInProgress } from "../utils/recordingStop";
import { create } from "zustand";
import { nativeBridge, type StemSepProgress, type WorkRecoveryEntry } from "./NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { getProjectEpoch } from "../utils/projectLifetime";
import { commandManager } from "../store/commands";
import { isClipEditLocked } from "../utils/clipEditLock";
import { parseStemFiles, parseStemHistory, parseStemNames, parseStemOptions, stemSourceIdentity, type StemFile, type StemOptions, type StemRecord } from "../utils/stemWorkflow";

export const useStemJob = create<{ id?: string; progress?: StemSepProgress; phase: "idle" | "starting" | "running" | "stopping" | "uncertain"; error: string }>(() => ({ phase: "idle", error: "" }));
type Job = { record: StemRecord; epoch: number; accepted: boolean; finishing: boolean; starting?: Promise<void>; stopping?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>; off?: () => void; failures: number; idle: number };
let active: Job | undefined;
const currentProject = (job: Job) => job.epoch === getProjectEpoch() && useDAWStore.getState().projectPersistentId === job.record.projectId;
export function stemSourceProblem(record: StemRecord): string | undefined {
  const s = useDAWStore.getState();
  if (s.projectPersistentId !== record.projectId) return "Open the original project or its recovery copy first.";
  const track = s.tracks.find(t => t.id === record.source.trackId), clip = track?.clips.find(c => c.id === record.source.clipId);
  if (!clip || stemSourceIdentity(clip) !== record.source.identity) return "The source clip changed or is missing. Start a new separation from the current source.";
  if (track?.frozen || isClipEditLocked(s, clip)) return "Unfreeze the source track and unlock the clip before continuing.";
  if (clip.reversed || (clip.playbackRate ?? 1) !== 1 || (clip.pitchSemitones ?? 0) !== 0) return "Render or glue transformed clips before separating stems.";
  return undefined;
}
export function rememberStemRecord(record: StemRecord): void {
  const s = useDAWStore.getState(); if (s.projectPersistentId !== record.projectId || s.isProjectLoading) return;
  const exists = s.stemSeparations.some(r => r.id === record.id);
  const records = exists ? s.stemSeparations.map(r => r.id === record.id ? record : r) : [...s.stemSeparations, record];
  useDAWStore.setState({ stemSeparations: parseStemHistory(records), isModified: true });
}
function release(job: Job) {
  clearTimeout(job.timer); job.off?.(); if (active !== job) return;
  active = undefined; useStemJob.setState({ id: undefined, phase: "idle" });
}
async function patch(job: Job, changes: Partial<StemRecord>) {
  job.record = parseStemHistory([{ ...job.record, ...changes, updatedAt: Date.now() }])[0];
  if (currentProject(job)) rememberStemRecord(job.record);
  const ok = await nativeBridge.workRecovery("updateStem", job.record.id, {
    status: job.record.status === "ready" ? "completed" : job.record.status, params: { record: job.record }, error: job.record.error || "",
    stemFiles: job.record.files.map(f => ({ name: f.name, filePath: f.filePath })),
  });
  if (ok !== true) throw new Error("The stem recovery journal could not be updated. Save the project to retain this result.");
}
function uncertain(job: Job, error: unknown) {
  if (active !== job) return;
  clearTimeout(job.timer);
  job.record = { ...job.record, status: "uncertain", error: String(error), updatedAt: Date.now() };
  if (currentProject(job)) rememberStemRecord(job.record);
  useStemJob.setState({ id: job.record.id, phase: "uncertain", error: String(error) });
}
export async function inspectStemFiles(record: StemRecord, raw: unknown): Promise<StemFile[]> {
  const files = parseStemFiles(raw, record.requested);
  return Promise.all(files.map(async file => {
    const info = await nativeBridge.importMediaFile(file.filePath);
    if (!info || !Number.isFinite(info.duration) || !Number.isFinite(info.sampleRate) || info.sampleRate <= 0
      || info.duration + 1 / info.sampleRate < record.source.offset + record.source.duration)
      throw new Error(file.name + " does not cover the complete source interval. No clips were changed.");
    return { ...file, duration: info.duration, sampleRate: info.sampleRate };
  }));
}
export async function cancelStemJob(): Promise<void> {
  const job = active; if (!job) return;
  if (job.stopping) return job.stopping;
  clearTimeout(job.timer); useStemJob.setState({ phase: "stopping", error: "" });
  job.stopping = (async () => {
    try {
      await job.starting;
      if (active !== job) return;
      if (job.accepted && !await nativeBridge.cancelStemSeparation(job.record.requestId)) throw new Error("The separator has not confirmed cancellation. Recheck or cancel again before starting another job.");
      await patch(job, { status: "cancelled", error: undefined }); release(job);
    } catch (error) { uncertain(job, error); }
    finally { job.stopping = undefined; }
  })();
  return job.stopping;
}
function observe(job: Job) {
  job.off = useDAWStore.subscribe(() => {
    if (active === job && !job.finishing && !job.stopping && (!currentProject(job) || stemSourceProblem(job.record))) void cancelStemJob();
  });
}
async function poll(job: Job): Promise<void> {
  if (active !== job || job.stopping) return;
  try {
    const progress = await nativeBridge.getStemSeparationProgress();
    if (active !== job || job.stopping) return;
    if (progress.requestId !== job.record.requestId) { uncertain(job, "The native separator reports a different request. Its output was not attached to this project."); return; }
    job.failures = 0;
    useStemJob.setState({ phase: "running", progress, error: "" });
    if (progress.state === "done") {
      job.finishing = true;
      const files = await inspectStemFiles(job.record, progress.stemFiles);
      await patch(job, { files, status: "ready", backend: progress.backend, error: progress.error });
      useStemJob.setState({ progress, error: progress.error || "" }); release(job); return;
    }
    if (progress.state === "error") {
      await patch(job, { status: "failed", error: progress.error || "Separation failed." });
      useStemJob.setState({ error: progress.error || "Separation failed." }); release(job); return;
    }
    job.idle = progress.state === "idle" ? job.idle + 1 : 0;
    if (job.idle >= 10) { uncertain(job, "The separator stopped without publishing a complete result. Recheck or cancel the request."); return; }
  } catch (error) {
    if (active !== job || job.stopping) return;
    if (job.finishing) {
      // Native terminal publication retains all raw files even if probing them
      // fails. The record and journal can be rechecked without another inference.
      job.record = { ...job.record, status: "interrupted", error: String(error) };
      if (currentProject(job)) rememberStemRecord(job.record);
      useStemJob.setState({ error: String(error) }); release(job); return;
    }
    if (++job.failures >= 3) { uncertain(job, "Progress is unavailable. Worker ownership is retained; recheck or cancel before retrying. " + String(error)); return; }
  }
  if (active === job && !job.stopping) job.timer = setTimeout(() => void poll(job), 300);
}
export async function startStemJob(trackId: string, clipId: string, names: unknown, inputOptions: StemOptions): Promise<boolean> {
  if (active) throw new Error("A stem request is running, stopping or waiting for recheck.");
  const s = useDAWStore.getState(), clip = s.tracks.find(t => t.id === trackId)?.clips.find(c => c.id === clipId);
  if (!clip || !clip.filePath || s.isProjectLoading || recordingInProgress(s) || commandManager.isBusy()) throw new Error("Finish the current edit/recording and select an audio clip first.");
  const requested = parseStemNames(names), options = parseStemOptions(inputOptions);
  let record: StemRecord = { version: 1, id: crypto.randomUUID(), requestId: crypto.randomUUID(), projectId: s.projectPersistentId,
    createdAt: Date.now(), updatedAt: Date.now(), status: "queued", files: [], placements: [], requested, options,
    source: { trackId, clipId, name: clip.name || "Audio", filePath: clip.filePath, offset: clip.offset, duration: clip.duration, startTime: clip.startTime, identity: stemSourceIdentity(clip) } };
  const problem = stemSourceProblem(record); if (problem) throw new Error(problem);
  if (s.stemSeparations.length >= 64) throw new Error("Stem history is full. Remove an old request before starting another.");
  const job: Job = { record, epoch: getProjectEpoch(), accepted: false, finishing: false, failures: 0, idle: 0 };
  active = job; useStemJob.setState({ phase: "starting", id: record.id, progress: { state: "loading", progress: 0 }, error: "" });
  job.starting = Promise.resolve().then(async () => {
    try {
      const id = await nativeBridge.workRecovery("createStem", "", { projectId: record.projectId, projectPath: s.projectPath || "", projectName: s.projectName,
        status: "queued", params: { record }, requestId: record.requestId, trackId, sourceClipId: clipId });
      if (typeof id !== "string" || !id) throw new Error("Cannot create a durable stem recovery request.");
      record = { ...record, id }; job.record = record;
      if (!currentProject(job) || stemSourceProblem(record) || job.stopping) { await patch(job, { status: "cancelled" }); release(job); return; }
      rememberStemRecord(record); useStemJob.setState({ id }); observe(job);
      job.accepted = true; // A lost start reply may still have launched this exact request.
      const result = await nativeBridge.separateStemsAsync(trackId, clipId, { ...options, stems: requested, filePath: record.source.filePath, requestId: record.requestId, recoveryJobId: id });
      if (!result.started) { job.accepted = false; throw new Error(result.error || "Stem separation did not start."); }
      if (result.requestId !== record.requestId) { job.accepted = true; uncertain(job, "The native app did not confirm the requested job identity. Update/recheck before continuing."); return; }
      job.accepted = true;
      await patch(job, { status: "running" });
      if (!currentProject(job) || stemSourceProblem(record) || job.stopping) { if (!job.stopping) void cancelStemJob(); return; }
      job.timer = setTimeout(() => void poll(job), 0);
    } catch (error) {
      if (job.accepted) { uncertain(job, error); return; }
      try { if (job.record.id.includes("/")) await patch(job, { status: "failed", error: String(error) }); } catch { /* Keep the original start failure. */ }
      useStemJob.setState({ error: String(error) }); release(job);
    }
  });
  await job.starting; return active === job && job.accepted;
}
export async function recheckStemJob(id: string): Promise<void> {
  if (active) {
    if (active.record.id !== id) throw new Error("Recheck the currently owned stem request first.");
    active.failures = 0; active.idle = 0; active.finishing = false; await poll(active); return;
  }
  const record = useDAWStore.getState().stemSeparations.find(r => r.id === id); if (!record) throw new Error("Stem request not found.");
  const epoch = getProjectEpoch(), problem = stemSourceProblem(record); if (problem) throw new Error(problem);
  const progress = await nativeBridge.getStemSeparationProgress();
  if (epoch !== getProjectEpoch()) throw new Error("The project changed during worker recheck.");
  if (progress.requestId !== record.requestId || progress.state === "idle") throw new Error("The saved worker is no longer active. Recover its journal results or restart separation from the source.");
  const job: Job = { record, epoch: getProjectEpoch(), accepted: true, finishing: false, failures: 0, idle: 0 };
  active = job; observe(job); await poll(job);
}
export async function recoverStemEntry(entry: WorkRecoveryEntry): Promise<StemRecord> {
  const epoch = getProjectEpoch();
  if (entry.kind !== "stem" || entry.projectId !== useDAWStore.getState().projectPersistentId) throw new Error("Open the original project before recovering its stems.");
  let record = parseStemHistory([{ ...(entry.params?.record as object), id: entry.id, status: "interrupted" }], true)[0];
  if (record.projectId !== entry.projectId) throw new Error("The recovered stem request belongs to another project.");
  if (entry.stemFiles?.length) record = { ...record, files: await inspectStemFiles(record, entry.stemFiles), status: "ready", error: undefined, backend: entry.backend };
  if (epoch !== getProjectEpoch()) throw new Error("The project changed during stem recovery.");
  const existing = useDAWStore.getState().stemSeparations.find(r => r.id === record.id);
  if (existing) record = { ...record, placements: existing.placements };
  rememberStemRecord(record); return record;
}
export async function recoverStemHistory(): Promise<number> {
  const epoch = getProjectEpoch(), projectId = useDAWStore.getState().projectPersistentId;
  const result = await nativeBridge.workRecovery("historyStem", projectId) as { entries?: WorkRecoveryEntry[]; truncated?: boolean };
  if (epoch !== getProjectEpoch() || projectId !== useDAWStore.getState().projectPersistentId) throw new Error("The project changed during recovery.");
  if (!result || !Array.isArray(result.entries)) throw new Error("The native app cannot read stem history. Update it and retry.");
  let count = 0;
  for (const entry of result.entries) {
    if (epoch !== getProjectEpoch()) throw new Error("The project changed during recovery.");
    const existing = useDAWStore.getState().stemSeparations.find(r => r.id === entry.id);
    if (existing?.status === "ready" || entry.status === "cancelled") continue;
    await recoverStemEntry(entry); count++;
  }
  if (result.truncated) throw new Error("The stem journal scan reached its size limit. Existing project history was retained.");
  return count;
}

export function removeStemRecord(id: string): void {
  const s = useDAWStore.getState(), index = s.stemSeparations.findIndex(r => r.id === id), record = s.stemSeparations[index];
  if (!record || active?.record.id === id || s.isProjectLoading || recordingInProgress(s) || commandManager.isBusy()) throw new Error("Finish or cancel the active request before removing it.");
  const epoch = getProjectEpoch();
  commandManager.execute({ type: "REMOVE_STEM_REQUEST", description: "Remove stem request (keep audio files)", timestamp: Date.now(),
    execute: () => { if (epoch !== getProjectEpoch()) return false; useDAWStore.setState(s => ({ stemSeparations: s.stemSeparations.filter(r => r.id !== id), isModified: true })); },
    undo: () => {
      if (epoch !== getProjectEpoch() || useDAWStore.getState().stemSeparations.length >= 64) return false;
      useDAWStore.setState(s => { const records = [...s.stemSeparations]; records.splice(index, 0, record); return { stemSeparations: records, isModified: true }; });
    } });
}

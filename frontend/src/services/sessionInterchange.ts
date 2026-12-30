import { create } from "zustand";
import { nativeBridge } from "./NativeBridge";
import { useDAWStore, createDefaultTrack, type AudioClip, type Track } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { getProjectEpoch } from "../utils/projectLifetime";
import { isClipEditLocked } from "../utils/clipEditLock";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { parseInterchangePreview, interchangeClip, type InterchangePreview, type ExportInterchangePlan } from "../utils/sessionInterchange";

export interface InterchangeProgress { requestId?: string; state: "idle" | "running" | "done" | "error" | "cancelled"; phase?: string; progress?: number; result?: unknown; error?: string; }
export const useInterchange = create<{ busy: boolean; progress: InterchangeProgress; preview?: InterchangePreview; previewEpoch?: number; inputPath?: string; error: string; exportResult?: { directory: string } }>(() => ({ busy: false, progress: { state: "idle" }, error: "" }));
type Job = { id?: string; epoch: number; starting: boolean; stopping: boolean; timer?: ReturnType<typeof setTimeout> };
let owned: Job | undefined;
const call = (action: string, options: unknown) => nativeBridge.sessionInterchange(action, options);
async function poll(job: Job) {
  if (owned !== job) return;
  try {
    const progress = await call("status", { requestId: job.id }) as InterchangeProgress;
    if (owned !== job) return;
    if (progress.state === "idle") { owned = undefined; useInterchange.setState({ progress, busy: false }); return; }
    if (progress.requestId !== job.id) throw new Error("The native interchange worker belongs to another request. Recheck its status before continuing.");
    useInterchange.setState({ progress, error: progress.error || "" });
    if (progress.state !== "running") {
      owned = undefined; useInterchange.setState({ busy: false });
      if (progress.state === "done" && progress.result && typeof progress.result === "object") {
        if ("tracks" in progress.result && Array.isArray(progress.result.tracks)) useInterchange.setState({ preview: parseInterchangePreview(progress.result), previewEpoch: job.epoch });
        if ("directory" in progress.result && typeof progress.result.directory === "string") useInterchange.setState({ exportResult: { directory: progress.result.directory } });
      }
      return;
    }
    job.timer = setTimeout(() => void poll(job), 300);
  } catch (error) {
    // Keep ownership after a lost response. Never pretend that cancellation or
    // publication failed merely because a browser timeout hid its outcome.
    useInterchange.setState({ error: String(error), busy: owned === job });
  }
}
export async function startInterchange(options: Record<string, unknown>): Promise<void> {
  if (owned) throw new Error("An interchange worker is running or awaiting recheck.");
  const job: Job = { id: crypto.randomUUID(), epoch: getProjectEpoch(), starting: true, stopping: false };
  owned = job; useInterchange.setState({ busy: true, error: "", progress: { state: "running", phase: "Starting interchange" }, ...(options.mode === "import" ? { preview: undefined, previewEpoch: undefined, inputPath: String(options.filePath || "") } : {}) });
  try {
    const reply = await call("start", { ...options, requestId: job.id }) as { started?: boolean; requestId?: string; error?: string };
    if (!reply?.started) { owned = undefined; useInterchange.setState({ busy: false }); throw new Error(reply?.error || "Interchange did not start."); }
    if (reply.requestId !== job.id) throw new Error("The native app did not confirm interchange ownership.");
    job.starting = false; await poll(job);
    if (job.stopping && owned === job) await cancelInterchange();
  } catch (error) { useInterchange.setState({ error: String(error) }); throw error; }
  finally { job.starting = false; if (job.stopping && owned === job) await cancelInterchange(); }
}
export async function recheckInterchange(): Promise<void> { if (owned?.starting) return; if (owned?.id) { clearTimeout(owned.timer); await poll(owned); } else throw new Error("There is no owned interchange task to recheck."); }
export async function cancelInterchange(): Promise<void> {
  const job = owned; if (!job) return; job.stopping = true;
  if (job.starting) return;
  if (!await call("cancel", { requestId: job.id })) { await recheckInterchange(); return; }
  clearTimeout(job.timer); job.timer = setTimeout(() => void poll(job), 100);
}
export function relinkInterchangeClip(trackId: string, clipId: string, filePath: string) {
  const s = useInterchange.getState(); if (!s.preview || s.busy) return;
  useInterchange.setState({ preview: { ...s.preview, tracks: s.preview.tracks.map(t => t.id !== trackId ? t : { ...t, clips: t.clips.map(c => c.id !== clipId ? c : { ...c, filePath, missing: false }) }) } });
}
export async function exportInterchange(plan: ExportInterchangePlan, parent: string, name: string, sampleRate: number) {
  if (plan.issues.some(i => i.severity === "error") || !plan.tracks.length) throw new Error("Resolve the report's blocking export items first.");
  await startInterchange({ mode: "export", parent, name, sampleRate, ...plan });
}

/** Append mapped audio in one native-confirmed command. Existing FX/mix remain. */
export async function importInterchange(mapping: Record<string, string>, shift: number): Promise<void> {
  const source = useInterchange.getState(), epoch = getProjectEpoch(), daw = useDAWStore.getState();
  if (!source.preview || source.previewEpoch !== epoch || source.busy || daw.isProjectLoading || daw.transport.isRecording || commandManager.isBusy() || isClipEditLocked(daw) || daw.projectRestoreError)
    throw new Error("Review this AAF in the current unlocked project before importing.");
  const preview = source.preview;
  const selected = preview.tracks.filter(t => Object.prototype.hasOwnProperty.call(mapping, t.id));
  if (!selected.length || selected.some(t => !t.supported || !t.clips.length)) throw new Error("Choose supported, nonempty audio tracks.");
  const additions: Array<{ trackId: string; clips: AudioClip[]; newTrack?: Track }> = [];
  const created = new Map<string, Track>();
  for (const track of selected) {
    const targetId = mapping[track.id];
    const target = targetId ? daw.tracks.find(t => t.id === targetId) : createDefaultTrack(crypto.randomUUID(), track.name, undefined, "audio", daw.tracks);
    if (!target || target.frozen || !["audio", "ai"].includes(target.type)) throw new Error("A mapped destination is missing, frozen or not an audio track.");
    const clips = await Promise.all(track.clips.map(async c => {
      const info = await nativeBridge.importMediaFile(c.filePath); if (!info) throw new Error("AAF media is missing or unreadable: " + c.name);
      return { ...interchangeClip(c, info, shift), id: crypto.randomUUID(), color: target.color };
    }));
    if (!targetId) created.set(target.id, target);
    const existing = additions.find(a => a.trackId === target.id);
    if (existing) existing.clips.push(...clips); else additions.push({ trackId: target.id, clips, newTrack: targetId ? undefined : target });
  }
  if (epoch !== getProjectEpoch() || useInterchange.getState().preview !== preview) throw new Error("The project or reviewed AAF changed during media preparation.");
  let first = true;
  const add = async (a: typeof additions[number], c: AudioClip) => nativeBridge.addPlaybackClip(a.trackId, c.filePath, c.startTime, c.duration, c.offset, c.volumeDB, 0, 0, c.id);
  const replay = async (undo: boolean): Promise<boolean> => {
    if (epoch !== getProjectEpoch()) return false;
    await useDAWStore.getState().syncClipsWithBackend();
    return runClipGraphTransaction(async () => {
      const valid = () => {
        const live = useDAWStore.getState();
        return epoch === getProjectEpoch() && !live.isProjectLoading && !live.transport.isRecording && (!first || !isClipEditLocked(live))
          && additions.every(a => { const t = live.tracks.find(t => t.id === a.trackId); return undo ? !!t && !t.frozen && (!a.newTrack || t.clips.length === a.clips.length && !t.midiClips.length) && a.clips.every(c => t.clips.some(x => JSON.stringify(x) === JSON.stringify(c)))
            : a.newTrack ? !t : !!t && !t.frozen && !a.clips.some(c => t.clips.some(x => x.id === c.id)); });
      };
      if (!valid()) return false;
      const rollback: Array<() => Promise<boolean>> = [];
      const step = async (execute: () => Promise<boolean>, revert: () => Promise<boolean>) => {
        if (!valid() || !await execute()) throw new Error("The native engine rejected part of the AAF import."); rollback.push(revert);
      };
      try {
        if (!undo) {
          for (const a of additions) {
            if (a.newTrack) await step(async () => {
              const id = await nativeBridge.addTrack(a.trackId, "audio");
              if (id === a.trackId) return true;
              if (id && !useDAWStore.getState().tracks.some(t => t.id === id) && !await nativeBridge.removeTrack(id)) useDAWStore.setState({ projectRestoreError: "A rejected interchange track could not be removed." });
              return false;
            }, () => nativeBridge.removeTrack(a.trackId));
            for (const c of a.clips) await step(() => add(a, c), () => nativeBridge.removePlaybackClipById(a.trackId, c.id));
          }
        } else {
          for (const a of additions) {
            for (const c of a.clips) await step(() => nativeBridge.removePlaybackClipById(a.trackId, c.id), () => add(a, c));
            if (a.newTrack) await step(() => nativeBridge.removeTrack(a.trackId), async () => (await nativeBridge.addTrack(a.trackId, "audio")) === a.trackId);
          }
        }
        if (!valid()) throw new Error("The project changed during AAF publication.");
      } catch (error) {
        if (epoch === getProjectEpoch()) {
          let restored = true;
          for (const action of rollback.reverse()) try { if (!await action()) restored = false; } catch { restored = false; }
          if (!restored) useDAWStore.setState({ projectRestoreError: "AAF publication could not restore all native resources. Reopen a saved/recovery project." });
        }
        throw error;
      }
      useDAWStore.setState(live => {
        let tracks = undo ? live.tracks.filter(t => !created.has(t.id)) : [...live.tracks, ...created.values()];
        tracks = tracks.map(t => { const a = additions.find(a => a.trackId === t.id); return a ? { ...t, clips: undo ? t.clips.filter(c => !a.clips.some(x => x.id === c.id)) : [...t.clips, ...a.clips] } : t; });
        const selectedTrackIds = undo ? live.selectedTrackIds.filter(id => tracks.some(t => t.id === id)) : additions.map(a => a.trackId);
        return { tracks, selectedTrackIds, selectedTrackId: selectedTrackIds[0] ?? tracks[0]?.id ?? null, selectedClipIds: [], selectedClipId: null, isModified: true };
      });
      first = false; return true;
    });
  };
  if (!await commandManager.execute({ type: "IMPORT_AAF_AUDIO", description: "Import AAF audio: " + preview.name, timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) }))
    throw new Error(commandManager.getError() || "AAF import was not published. The preview/media were retained.");
}

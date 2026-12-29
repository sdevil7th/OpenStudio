import { create } from "zustand";
import { nativeBridge } from "./NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { getProjectEpoch } from "../utils/projectLifetime";
import { isClipEditLocked } from "../utils/clipEditLock";
import { assistantSnapshotProblem, captureAssistantContext, parseAssistantPlan, type AssistantPlan, type AssistantSnapshot } from "../utils/localAssistant";

export interface AssistantReceipt {
  id: string; projectId: string; createdAt: number; prompt: string; model: string;
  trackIds: string[]; fingerprint: string; status: "planning" | "preview" | "applied" | "cancelled" | "error" | "interrupted";
  plan?: AssistantPlan; error?: string;
}
const key = "openstudio.localAssistant.v1";
const modelName = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9._:/-]{1,128}$/.test(value) && !/cloud/i.test(value);
export function parseAssistantReceipts(value: unknown): AssistantReceipt[] {
  if (!Array.isArray(value) || JSON.stringify(value).length > 256000) return [];
  const ids = new Set<string>();
  return value.slice(-10).flatMap(raw => {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || ids.has(raw.id) || raw.id.length > 64
      || typeof raw.projectId !== "string" || raw.projectId.length > 128 || !Number.isFinite(raw.createdAt)
      || typeof raw.prompt !== "string" || raw.prompt.length > 2000 || !modelName(raw.model)
      || !Array.isArray(raw.trackIds) || !raw.trackIds.length || raw.trackIds.length > 8 || !raw.trackIds.every((id: unknown) => typeof id === "string" && id.length <= 128)
      || typeof raw.fingerprint !== "string" || raw.fingerprint.length > 100
      || !["planning", "preview", "applied", "cancelled", "error", "interrupted"].includes(raw.status)) return [];
    ids.add(raw.id);
    return [{ id: raw.id, projectId: raw.projectId, createdAt: raw.createdAt, prompt: raw.prompt, model: raw.model,
      trackIds: [...raw.trackIds], fingerprint: raw.fingerprint, status: raw.status === "planning" ? "interrupted" : raw.status,
      ...(raw.plan && typeof raw.plan === "object" && JSON.stringify(raw.plan).length <= 16000 ? { plan: raw.plan } : {}),
      ...(typeof raw.error === "string" ? { error: raw.error.slice(0, 2000) } : {}) } as AssistantReceipt];
  });
}
function readSaved(): { enabled: boolean; model: string; receipts: AssistantReceipt[] } {
  try {
    const text = localStorage.getItem(key);
    if (!text || text.length > 256000) throw new Error("No bounded cache");
    const data = JSON.parse(text);
    return { enabled: data.enabled === true, model: modelName(data.model) ? data.model : "", receipts: parseAssistantReceipts(data.receipts) };
  } catch { return { enabled: false, model: "", receipts: [] }; }
}
const saved = readSaved();
export const useLocalAssistant = create<{
  enabled: boolean; model: string; receipts: AssistantReceipt[]; phase: string; error: string; recoveryWarning: string;
  models: { name: string; size: number }[]; snapshot?: AssistantSnapshot; plan?: AssistantPlan;
}>(() => ({ ...saved, phase: "idle", error: "", recoveryWarning: "", models: [] }));
function persist() {
  const { enabled, model, receipts } = useLocalAssistant.getState();
  try { localStorage.setItem(key, JSON.stringify({ enabled, model, receipts })); useLocalAssistant.setState({ recoveryWarning: "" }); }
  catch { useLocalAssistant.setState({ recoveryWarning: "Local proposal recovery could not be saved. The current proposal and project Undo remain available in this session." }); }
}
function receipt(id: string, patch: Partial<AssistantReceipt>) {
  useLocalAssistant.setState(state => ({ receipts: state.receipts.map(record => record.id === id ? { ...record, ...patch } : record) })); persist();
}
export function setAssistantEnabled(enabled: boolean) {
  useLocalAssistant.setState({ enabled }); persist(); if (!enabled) void cancelAssistant();
}
export function selectAssistantModel(model: string) {
  if (!modelName(model)) return;
  useLocalAssistant.setState({ model }); persist();
}
export async function discoverAssistantModels() {
  if (!useLocalAssistant.getState().enabled) throw new Error("Enable the optional local assistant first.");
  const result = await nativeBridge.localAssistant("models") as { models?: { name: string; size: number }[]; error?: string };
  if (result?.error || !Array.isArray(result?.models)) throw new Error(result?.error || "The local model list was unavailable.");
  const models = result.models.filter(model => modelName(model.name) && Number.isFinite(model.size) && model.size > 0).slice(0, 64);
  useLocalAssistant.setState({ models });
  if (!models.some(model => model.name === useLocalAssistant.getState().model)) useLocalAssistant.setState({ model: "" });
}
type Job = { id: string; epoch: number; snapshot: AssistantSnapshot; cancelled: boolean; started: boolean; failures: number; deadline: number; timer?: ReturnType<typeof setTimeout>; unsubscribe?: () => void; starting?: Promise<void> };
let active: Job | undefined;
function finish(job: Job, status: AssistantReceipt["status"], error = "", plan?: AssistantPlan) {
  receipt(job.id, { status, error, ...(plan ? { plan } : {}) });
  clearTimeout(job.timer); job.unsubscribe?.();
  if (active !== job) return;
  active = undefined;
  const current = job.epoch === getProjectEpoch() && useDAWStore.getState().projectPersistentId === job.snapshot.projectId;
  useLocalAssistant.setState({ phase: current && plan ? "preview" : "idle", error,
    plan: current ? plan : undefined, snapshot: current ? job.snapshot : undefined });
}
async function poll(job: Job) {
  if (active !== job) return;
  try {
    const progress = await nativeBridge.localAssistant("poll") as { state?: string; requestId?: string; content?: string; error?: string; running?: boolean };
    if (active !== job) return;
    if (!progress || progress.requestId !== job.id) {
      if (progress?.running === false) { finish(job, job.cancelled ? "cancelled" : "error", "No owned native request is running. The previous attempt was retained."); return; }
      throw new Error("The assistant response belongs to a different request.");
    }
    job.failures = 0;
    if (progress.state === "done") {
      if (job.cancelled || job.epoch !== getProjectEpoch()) { finish(job, "cancelled"); return; }
      try { finish(job, "preview", "", parseAssistantPlan(progress.content, job.snapshot)); }
      catch (error) { finish(job, "error", "The model proposal was rejected: " + String(error)); }
      return;
    }
    if (progress.state === "error" || progress.state === "cancelled") { finish(job, job.cancelled || progress.state === "cancelled" ? "cancelled" : "error", progress.error || ""); return; }
    if (!["checking", "planning", "cancelling"].includes(progress.state || "")) {
      if (progress.running === false) { finish(job, job.cancelled ? "cancelled" : "error", "The owned native request is no longer running."); return; }
      throw new Error("Unsupported assistant progress state.");
    }
    useLocalAssistant.setState({ phase: job.cancelled ? "cancelling" : progress.state || "planning" });
    if (Date.now() > job.deadline && !job.cancelled) { await cancelAssistant(); return; }
  } catch (error) {
    if (++job.failures >= 3) { useLocalAssistant.setState({ phase: "unknown", error: String(error) + " Recheck the owned request before starting another." }); return; }
  }
  if (active === job) job.timer = setTimeout(() => void poll(job), 500);
}
export async function recheckAssistant() { if (active) { active.failures = 0; await poll(active); } }
export async function cancelAssistant() {
  const job = active;
  if (!job) return;
  job.cancelled = true; clearTimeout(job.timer); useLocalAssistant.setState({ phase: "cancelling" });
  await job.starting;
  if (active !== job) return;
  if (!job.started) { finish(job, "cancelled"); return; }
  try { await nativeBridge.localAssistant("cancel", job.id); await poll(job); }
  catch (error) { useLocalAssistant.setState({ phase: "unknown", error: "Cancellation was not confirmed: " + String(error) + ". Recheck the owned request." }); }
}
export async function requestAssistant(prompt: string, snapshot: AssistantSnapshot) {
  const settings = useLocalAssistant.getState(), state = useDAWStore.getState();
  if (!settings.enabled || active || !modelName(settings.model)) throw new Error("Enable the assistant, select an installed model and finish the current request first.");
  if (!prompt.trim() || prompt.length > 2000) throw new Error("Enter a request of 1–2,000 characters.");
  const problem = assistantEditProblem(snapshot);
  if (problem) throw new Error(problem);
  const job: Job = { id: crypto.randomUUID(), epoch: getProjectEpoch(), snapshot: structuredClone(snapshot), cancelled: false, started: false, failures: 0, deadline: Date.now() + 150000 };
  active = job;
  useLocalAssistant.setState(current => ({ phase: "starting", error: "", plan: undefined, snapshot,
    receipts: [...current.receipts, { id: job.id, projectId: state.projectPersistentId, createdAt: Date.now(), prompt, model: settings.model,
      trackIds: [...snapshot.trackIds], fingerprint: snapshot.fingerprint, status: "planning" as const }].slice(-10) }));
  persist();
  job.unsubscribe = useDAWStore.subscribe(next => {
    if (!job.cancelled && (job.epoch !== getProjectEpoch() || next.isProjectLoading || next.transport.isRecording || next.transport.isPlaying)) void cancelAssistant();
  });
  job.starting = Promise.resolve().then(async () => {
    if (job.cancelled || job.epoch !== getProjectEpoch()) return;
    try {
      const response = await nativeBridge.localAssistant("start", JSON.stringify({ requestId: job.id, model: settings.model, prompt, context: snapshot.context })) as { started?: boolean; error?: string };
      if (response?.started !== true) { finish(job, "error", response?.error || "The local assistant request was not accepted."); return; }
      job.started = true;
      if (job.cancelled) return;
      void poll(job);
    } catch (error) {
      // The start reply can be lost after dispatch. Keep ownership and require
      // polling with our request ID; never cancel an unrelated native request.
      job.started = true; useLocalAssistant.setState({ phase: "unknown", error: "Start was not confirmed: " + String(error) + ". Recheck the owned request." });
    }
  });
  await job.starting;
}
export function restoreAssistantReceipt(record: AssistantReceipt) {
  if (active) throw new Error("Finish the active assistant request first.");
  const snapshot = captureAssistantContext(useDAWStore.getState(), record.trackIds);
  if (record.projectId !== snapshot.projectId || record.fingerprint !== snapshot.fingerprint || !record.plan) throw new Error("This proposal no longer matches the project. Generate a fresh preview.");
  const plan = parseAssistantPlan(record.plan, snapshot);
  useLocalAssistant.setState({ snapshot, plan, phase: "preview", error: "" });
}
export function assistantEditProblem(snapshot: AssistantSnapshot): string | null {
  const state = useDAWStore.getState();
  if (state.isProjectLoading || state.projectRestoreError || commandManager.isBusy() || state.transport.isPlaying || state.transport.isRecording)
    return "Stop playback/recording and finish the current edit or project restore first.";
  if (state.globalLocked) return "Unlock the project before using assistant edits.";
  return assistantSnapshotProblem(state, snapshot);
}
export async function applyAssistantPlan(snapshot: AssistantSnapshot, proposal: AssistantPlan) {
  if (active || !useLocalAssistant.getState().enabled) throw new Error("Finish planning and keep the assistant enabled before applying.");
  const problem = assistantEditProblem(snapshot); if (problem) throw new Error(problem);
  const plan = parseAssistantPlan(proposal, snapshot), state = useDAWStore.getState(), epoch = getProjectEpoch();
  if (!plan.actions.length) throw new Error("There are no supported edits to apply.");
  for (const action of plan.actions) {
    if ((action.kind === "add_marker" || action.kind === "add_region") && state.lockSettings.markers) throw new Error("Unlock markers/regions first.");
    if (action.kind === "rename_clip" && isClipEditLocked(state)) throw new Error("Unlock clips first.");
    if (action.kind === "color_track") {
      const track = state.tracks.find(track => track.id === snapshot.targets[action.target].id)!;
      if (isClipEditLocked(state) || [...track.clips, ...track.midiClips].some(clip => clip.locked)) throw new Error("Track coloring also colors its clips. Unlock them first.");
    }
  }
  const wasModified = state.isModified;
  useLocalAssistant.setState({ phase: "applying" });
  const success = await commandManager.runBatchAsync({ type: "ASSISTANT_EDIT", description: "Apply reviewed local assistant plan", isCurrent: () => epoch === getProjectEpoch() }, async () => {
    for (const action of plan.actions) {
      if (!useLocalAssistant.getState().enabled || epoch !== getProjectEpoch() || useDAWStore.getState().transport.isPlaying || useDAWStore.getState().transport.isRecording || useDAWStore.getState().globalLocked) throw new Error("The project, transport or locks changed.");
      commandManager.withBatchStep(() => {
        const current = useDAWStore.getState();
        if (action.kind === "rename_track") current.renameTracks([snapshot.targets[action.target].id], action.name);
        else if (action.kind === "color_track") current.setTracksColorWithUndo([snapshot.targets[action.target].id], action.color);
        else if (action.kind === "rename_clip") current.setClipName(snapshot.targets[action.target].id, action.name);
        else if (action.kind === "add_marker") current.addMarker(action.time, action.name);
        else current.addRegion(action.start, action.end, action.name);
      });
      if (!await commandManager.waitForBatchStep()) throw new Error("An assistant edit was rejected.");
      const after = useDAWStore.getState();
      const changed = action.kind === "rename_track" ? after.tracks.find(track => track.id === snapshot.targets[action.target].id)?.name === action.name
        : action.kind === "color_track" ? after.tracks.find(track => track.id === snapshot.targets[action.target].id)?.color === action.color
        : action.kind === "rename_clip" ? after.tracks.some(track => [...track.clips, ...track.midiClips].some(clip => clip.id === snapshot.targets[action.target].id && clip.name === action.name))
        : action.kind === "add_marker" ? after.markers.some(marker => marker.name === action.name && marker.time === action.time)
        : after.regions.some(region => region.name === action.name && region.startTime === action.start && region.endTime === action.end);
      if (!changed) throw new Error("An ordinary project command rejected the proposed change.");
    }
  });
  useLocalAssistant.setState({ phase: success ? "idle" : "preview", ...(success ? { plan: undefined } : {}) });
  if (!success) {
    if (epoch === getProjectEpoch() && !commandManager.getError().includes("Rollback failed")) useDAWStore.setState({ isModified: wasModified });
    throw new Error(commandManager.getError() || "The plan could not be applied.");
  }
  const entry = [...useLocalAssistant.getState().receipts].reverse().find(record => record.fingerprint === snapshot.fingerprint && record.projectId === snapshot.projectId && record.status === "preview");
  if (entry) receipt(entry.id, { status: "applied" });
}

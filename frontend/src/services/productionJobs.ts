import { create } from "zustand";
import { nativeBridge } from "./NativeBridge";
import { getProjectEpoch } from "../utils/projectLifetime";
import type { ModelSetupTarget } from "./aiSetup";

// Retain only the setup row while the dialog is closed. Job options can contain private data.
function setupTargetForJob(mode: string, { model, provider, language }: Record<string, unknown>): ModelSetupTarget | undefined {
  switch (mode) {
    case "hubModelSetup":
      return model === "qwen4" || model === "yue2" || model === "deformer" ? model : undefined;
    case "speechStockSetup": return "stock";
    case "speechDesignSetup": return "voice-design";
    case "speechCloneSetup":
    case "speechCloneUninstall":
      if (provider === "indicf5-local" || provider === "banglabox-local") return provider;
      return mode === "speechCloneSetup" && (provider === undefined || provider === "qwen3-local") ? "qwen3-local" : undefined;
    case "speechCloneAsrSetup":
      if (language === "es" || language === "de") return "whisper-multi";
      return language === undefined || language === "en" ? "whisper-en" : undefined;
    case "cueTranslationSetup":
      return provider === "opus" || provider === "m2m100" ? provider : undefined;
  }
}

export interface ProductionJobState { busy: boolean; mode: string; setupTarget?: ModelSetupTarget; error: string; phase: string; requestId: string; result?: Record<string, unknown>; epoch: number; }
export const useProductionJob = create<ProductionJobState>(() => ({ busy: false, mode: "", error: "", phase: "", requestId: "", epoch: 0 }));
type Job = { id: string; starting: boolean; cancel: boolean; timer?: ReturnType<typeof setTimeout>; resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void; };
const taskNames: Record<string, string> = { pictureDialogueDraft:"Transcribing linked picture audio", dubPreview:"Rendering selected dialogue for audition", dialogueAlignWords:"Aligning words to the recording", speechDesignSetup:"Setting up optional voice design", speechVoiceDesign:"Designing an original voice sample", speechBatchRun:"Generating retained speech cue batch", speechCloneAsrSetup:"Setting up local reference transcription", speechCloneTranscribe:"Transcribing the permitted reference interval", speechRepair:"Replacing the selected sentence", speechFit:"Fitting a retained speech alternative", speechCloneSetup:"Setting up the pinned local cloning model",speechCloneUninstall:"Removing the selected voice pack",speechStockSetup:"Installing offline stock voices", speechSynthesize:"Generating speech with the selected local voice", versionCreate: "Saving named version", textRead: "Reading exchange file", textWrite: "Saving exchange file", scoreRead: "Reading score", videoProbe: "Inspecting video", deliveryAnalyze: "Measuring audio" };
let owner: Job | undefined;
async function poll(job: Job): Promise<void> {
  if (owner !== job) return;
  try {
    const raw = await nativeBridge.sessionInterchange("status", { requestId: job.id }) as { requestId?: string; state: string; phase?: string; error?: string; result?: Record<string, unknown> };
    if (owner !== job) return;
    if (raw.state !== "idle" && raw.requestId !== job.id) throw new Error("A different native worker is active. Recheck before continuing.");
    useProductionJob.setState({ phase: raw.phase || raw.state, error: raw.error || "" });
    if (raw.state === "running") { job.timer = setTimeout(() => void poll(job), 250); return; }
    owner = undefined; useProductionJob.setState({ busy: false, setupTarget: undefined, result: raw.result });
    if (raw.state === "done" && raw.result?.success === true) job.resolve(raw.result);
    else job.reject(new Error(raw.error || (raw.state === "cancelled" ? "Production task cancelled." : "The native task did not publish a result.")));
  } catch (error) { useProductionJob.setState({ error: String(error), busy: owner === job }); }
}
export function runProductionTask(mode: string, options: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (owner) return Promise.reject(new Error("A production task is running or awaiting recheck."));
  return new Promise((resolve, reject) => {
    const job: Job = { id: crypto.randomUUID(), starting: true, cancel: false, resolve, reject };
    owner = job; useProductionJob.setState({ busy: true, mode, setupTarget: setupTargetForJob(mode, options), phase: taskNames[mode] || "Starting production task", requestId: job.id, error: "", result: undefined, epoch: getProjectEpoch() });
    void (async () => {
      try {
        const reply = await nativeBridge.sessionInterchange("start", { ...options, mode, requestId: job.id }) as { started?: boolean; requestId?: string; error?: string };
        if (!reply?.started) { owner = undefined; useProductionJob.setState({ busy: false, setupTarget: undefined, error: reply?.error || "Native task did not start." }); reject(new Error(reply?.error || "Native task did not start.")); return; }
        if (reply.requestId !== job.id) throw new Error("Native task ownership was not confirmed.");
        await poll(job);
      } catch (error) { useProductionJob.setState({ error: String(error) }); }
      finally { job.starting = false; if (job.cancel && owner === job) await cancelProductionTask(); }
    })();
  });
}
export async function recheckProductionTask() { if (!owner || owner.starting) return; clearTimeout(owner.timer); await poll(owner); }
export async function cancelProductionTask() {
  const job = owner; if (!job) return; job.cancel = true; if (job.starting) return;
  try { await nativeBridge.sessionInterchange("cancel", { requestId: job.id }); clearTimeout(job.timer); await poll(job); }
  catch (error) { useProductionJob.setState({ error: String(error) }); }
}
export async function productionLibrary(action: string, options: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await nativeBridge.productionLibrary(action, options);
  if (!result || typeof result !== "object" || !("success" in result) || result.success !== true) throw new Error(String(result && typeof result === "object" && "error" in result ? result.error : "Invalid production library reply."));
  return result as Record<string, unknown>;
}
export async function readProductionText(filePath: string): Promise<string> {
  const r = await runProductionTask("textRead", { filePath }); if (typeof r.text !== "string") throw new Error("Invalid text response."); return r.text;
}
export async function writeProductionText(filePath: string, text: string) { await runProductionTask("textWrite", { filePath, text }); }

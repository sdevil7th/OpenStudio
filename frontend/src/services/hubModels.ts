import { useEffect, useState, useSyncExternalStore } from "react";
import { modelSetupChanged, useModelSetupRevision } from "./aiSetup";
import { productionLibrary, runProductionTask } from "./productionJobs";

export const hubLabels = {
  deformer: "DeFormer · 12 stems", yue2: "YuE2 · Songs", qwen4: "Qwen4 · Writing",
} as const;
export type HubModel = keyof typeof hubLabels;
export function isHubModel(target: string): target is HubModel {
  return Object.prototype.hasOwnProperty.call(hubLabels, target);
}
export interface HubResult {
  files?: Record<string, string>;
  text?: string;
  metadata?: {seed?: number; truncated?: boolean; duration?: number; device?: string; decoderDevice?: string};
}
export interface HubRuntimeInfo {
  ready?: boolean;
  torchBackend?: string;
  gpuVerified?: boolean;
}
export function useHubModelStatus(model: HubModel): HubRuntimeInfo & { checking: boolean; ready: boolean; error: string } {
  const revision = useModelSetupRevision();
  const [result, set] = useState<{model: HubModel; revision: number; ready: boolean; error: string} & HubRuntimeInfo>();
  useEffect(() => {
    let current = true;
    void productionLibrary("hubModelStatus", {model}).then(data => {
      const ready = data.ready === true && data.model === model;
      if (current) set({ model, revision, ready, error: "",
        torchBackend: ready && typeof data.torchBackend === "string" ? data.torchBackend : undefined,
        gpuVerified: ready && typeof data.gpuVerified === "boolean" ? data.gpuVerified : undefined });
    }, error => { if (current) set({ model, revision, ready: false, error: String(error) }); });
    return () => { current = false; };
  }, [model, revision]);
  if (result?.model !== model || result.revision !== revision) return {checking:true,ready:false,error:""};
  return { ...result, checking: false };
}

// Setup can outlive its panel. Keep only the current attempt per model in
// memory. Consent belongs to the panel and readiness comes from the desktop.
const idle = { installing: false, issue: "" };
const setupAttempts = new Map<HubModel, typeof idle>();
const setupListeners = new Set<() => void>();
function subscribeSetup(listener: () => void) {
  setupListeners.add(listener);
  return () => { setupListeners.delete(listener); };
}
function publishSetup(model: HubModel, attempt: typeof idle) {
  setupAttempts.set(model, attempt);
  for (const listener of setupListeners) listener();
}
export function useHubSetupAttempt(model: HubModel) {
  const read = () => setupAttempts.get(model) ?? idle;
  return useSyncExternalStore(subscribeSetup, read, read);
}

export async function installHubModel(model: HubModel, confirmed: boolean) {
  if (!confirmed) throw new Error("Confirm this model download in AI Tools Setup first.");
  if (setupAttempts.get(model)?.installing) throw new Error("Setup is already running for this model.");
  publishSetup(model, { installing: true, issue: "" });
  let issue = "";
  try {
    const result = await runProductionTask("hubModelSetup", {model, confirmed});
    if (result.model !== model || result.ready !== true) throw new Error("The selected model could not be verified.");
  } catch (reason) {
    issue = reason instanceof Error ? reason.message : String(reason);
    throw reason;
  } finally {
    // A failed or interrupted repair can invalidate the existing installation.
    modelSetupChanged();
    publishSetup(model, { installing: false, issue });
  }
}

export async function runHubModel(model: HubModel, args: Record<string, unknown>): Promise<HubResult> {
  const result = await runProductionTask("hubModelRun", {...args, model}).catch(error => {
    // The pack may have been moved or removed since this editor opened.
    modelSetupChanged();
    throw error;
  });
  if (result.model !== model) throw new Error("This result belongs to another model.");
  if (model === "qwen4") {
    if (typeof result.text !== "string" || !result.text.trim()) throw new Error("No draft was returned.");
  } else if (!result.files || typeof result.files !== "object" || !Object.keys(result.files).length ||
    !Object.values(result.files).every(path => typeof path === "string" && /\.wav$/i.test(path))) {
    throw new Error("No usable audio files were returned.");
  }
  return result as HubResult;
}

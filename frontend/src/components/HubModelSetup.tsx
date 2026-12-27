import { AIModelHeading, AISetupBadge } from "./AIModelHeading";
import { useState } from "react";
import { installHubModel, useHubModelStatus, useHubSetupAttempt, hubLabels, type HubModel } from "../services/hubModels";
import { nativeBridge } from "../services/NativeBridge";
import { useProductionJob } from "../services/productionJobs";
import { useDAWStore } from "../store/useDAWStore";
import { recordingInProgress } from "../utils/recordingStop";
import { Button, Checkbox } from "./ui";

const info = {
  deformer: {
    title:"DeFormer", sources:["facebook/DeFormer"], size:"610 MB",
    by:"Meta · DeFormer M", runner:"PyTorch, torchaudio and the official DeFormer code",
    use:"Select an audio clip and open Separate Stems. Choose DeFormer to separate up to 12 instrument groups, including acoustic and electric guitar.",
  },
  yue2: {
    title:"YuE2", sources:["m-a-p/YuE2-3B", "m-a-p/YuE2-Vae"], size:"7.8 GB",
    by:"Multimodal Art Projection · YuE2-3B and VAE", runner:"PyTorch and the official YuE2 inference package",
    use:"Choose YuE2 on an AI track. Describe the style and enter lyrics to generate a stereo song. You can also provide a melody and chords in ABC notation.",
  },
  qwen4: {
    title:"Qwen4", sources:["unsloth/Qwen4-35B-A3B-GGUF"], size:"35.2 GB",
    by:"Qwen · Qwen4-35B-A3B, quantized by Unsloth (UD-Q4_K_M)", runner:"llama.cpp",
    use:"In Dialogue & Dubbing, open Speakers & translation and select a saved original line to rewrite or translate. In YuE2, draft lyrics or describe a sound. Qwen4 writes text. Choose a speech model to hear it.",
  },
} as const;

export function HubModelSetup({ model }: { model: HubModel }) {
  const status = useHubModelStatus(model);
  const { ready, checking, error } = status;
  const [confirmed, setConfirmed] = useState(false);
  const { installing, issue } = useHubSetupAttempt(model);
  const locked = useDAWStore(s => s.isProjectLoading || recordingInProgress(s) ||
    !!s.projectRestoreError || s.aiToolsStatus.installInProgress);
  const busy = useProductionJob(s => s.busy) || locked || installing;
  const item = info[model];
  const nc = model !== "qwen4";
  async function setup() {
    if (busy || !confirmed) return;
    setConfirmed(false);
    try { await installHubModel(model, confirmed); }
    catch { /* The shared setup attempt carries the error across panel changes. */ }
  }
  const preview = !nativeBridge.hasNativeBackend() && !!error;
  const state = installing ? "installing" : checking ? "checking" : preview ? "blocked"
    : ready ? "ready" : issue || error ? "failed" : "available";
  const label = installing ? "Installing…" : checking ? "Checking local files…" : preview ? "Desktop app required"
    : ready ? item.title + " · Installed" : issue || error ? "Needs attention" : "Available";
  return <section aria-label={hubLabels[model]} className="space-y-4 break-words text-sm">
    <AIModelHeading model={model} title={item.title} description={item.use} runtime={status}
      badge={<AISetupBadge state={state} label={label}/>}/>
    <div className="space-y-2 rounded border border-daw-border p-3">
      <p>{item.by}</p>
      <p>{item.size} of model files from Hugging Face, plus {item.runner}.</p>
      {model !== "qwen4" && <p>For a fresh installation, allow {model === "yue2" ? "15 GiB for CPU or Metal, or 30 GiB for CUDA or ROCm" : "8 GiB for CPU or Metal, or 23 GiB for CUDA or ROCm"} of free disk space. Repair reuses verified model files.</p>}
      <p>Requires 64-bit Python 3.11–3.13 and enough free memory to load the model.</p>
      <div className="flex flex-wrap gap-2">{item.sources.map(repo =>
        <Button key={repo} size="sm" variant="ghost" onClick={() => void nativeBridge.openExternalURL("https://huggingface.co/"+repo)}>{repo} ↗</Button>)}</div>
    </div>
    {nc ? <div className="space-y-2 rounded border border-amber-500/40 p-3">
      <p className="font-semibold">Noncommercial use only · CC BY-NC 4.0</p>
      <p>For paid work or other commercial use, obtain separate permission from the rights holder.</p>
      <Button size="sm" variant="ghost" onClick={() => void nativeBridge.openExternalURL("https://creativecommons.org/licenses/by-nc/4.0/")}>Read the license ↗</Button>
    </div> : <p>Model license · Apache 2.0</p>}
    {!checking && !preview && (error || issue) && <p role="alert" className="text-daw-record">
      {error || (ready ? "Last setup attempt failed. " + issue : issue)}
    </p>}
    {locked && <p>Finish recording, loading or installing other tools first.</p>}
    {!checking && <div className="flex flex-wrap items-center gap-4">
      <Checkbox checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}
        label={nc ? "I understand the noncommercial restriction and agree to download this model and its runner." :
          "Download Qwen4 and its local runner on this computer."}/>
      <Button variant={ready ? "ghost" : "primary"} disabled={!confirmed || busy || preview} onClick={() => void setup()}>
        {installing ? "Installing…" : (ready ? "Verify and repair " : "Install ")+item.title}
      </Button>
    </div>}
  </section>;
}

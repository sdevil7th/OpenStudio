import { AIModelHeading } from "./AIModelHeading";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/shallow";
import { modelSetupChanged, openModelSetup, useModelSetupRevision, voiceSetupLabels, type VoiceSetupTarget as Target } from "../services/aiSetup";
import { useProductionJob } from "../services/productionJobs";
import { cloningStatus, installedSpeechVoices } from "../services/speechSynthesis";
import { setupVoiceDesign, voiceDesignStatus } from "../services/voiceDesign";
import { useDAWStore } from "../store/useDAWStore";
import { cloneEngines } from "../utils/cloneLanguages";
import { recordingInProgress } from "../utils/recordingStop";
import { CloneEngineSetup } from "./CloneEngineSetup";
import { StockVoiceSetup } from "./StockVoiceSetup";
import { Button, Checkbox } from "./ui";

const descriptions = {
  stock: "Read a script with a built-in voice, without recording a sample.",
  "qwen3-local": "Use a voice recording to read a script in ten languages. VoiceDesign, transcription and translation also use this installation.",
  "indicf5-local": "Read Hindi or Bengali in a saved voice. This model needs the exact words from the voice recording.",
  "banglabox-local": "Read Bengali in a saved voice. Only the recording is needed.",
  "voice-design": "Create an original voice by describing how it should sound.",
};

async function readStatus(target: Target) {
  if (target === "stock") return { target, status: await installedSpeechVoices() } as const;
  if (target === "voice-design") return { target, status: await voiceDesignStatus() } as const;
  return { target, status: await cloningStatus(target) } as const;
}

export function AiVoiceSetup({ target }: { target: Target }) {
  // Never carry a destination, model folder or download permission across providers.
  return <section aria-label={voiceSetupLabels[target]} className="min-w-0 space-y-3 break-words text-sm">
    <AIModelHeading model={target} title={voiceSetupLabels[target]} description={descriptions[target]}/>
    <VoiceSetup key={target} target={target} />
  </section>;
}

function VoiceSetup({ target }: { target: Target }) {
  const revision = useModelSetupRevision();
  const [result, setResult] = useState<Awaited<ReturnType<typeof readStatus>>>();
  const [recheck, setRecheck] = useState(0);
  const [checkError, setCheckError] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, downloading] = useProductionJob(useShallow(s => [s.busy, s.busy && s.mode === "speechDesignSetup"]));
  const locked = useDAWStore(useShallow(s => s.aiToolsStatus.installInProgress || s.isProjectLoading || recordingInProgress(s) || !!s.projectRestoreError));
  const blocked = pending || busy || locked;
  const poll = target === "voice-design" && downloading;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const next = await readStatus(target);
        if (active) {
          setResult(next);
          setCheckError("");
        }
      } catch (e) {
        if (active) setCheckError(e instanceof Error ? e.message : String(e));
      }
      if (active && poll) timer = setTimeout(check, 1000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [target, revision, recheck, poll]);

  async function run(action: () => Promise<unknown> | unknown) {
    if (blocked) return;
    setPending(true);
    setActionError("");
    try {
      await action();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  }

  const changed = async () => { modelSetupChanged(); };
  if (checkError) return <div className="space-y-2">
    <p role="alert" className="break-words text-amber-300">{checkError}</p>
    <Button onClick={() => { setCheckError(""); setRecheck(n => n + 1); }}>Retry status check</Button>
  </div>;
  if (!result) return <p role="status">Checking local installation…</p>;

  function controls({ target, status }: NonNullable<typeof result>) {
    if (target === "stock") return <>
      <p role="status">{status.available ? "Stock voices ready" : status.canSetup ? "Stock voices need setup" : status.reason || "Stock voices unavailable"}</p>
      <StockVoiceSetup catalog={status} blocked={blocked} run={run} refresh={changed} />
    </>;
    if (target === "voice-design") {
      if (!status.available) return <p role="status">VoiceDesign is unavailable on this computer.</p>;
      if (!status.runtimeReady) return <>
        <p role="status">VoiceDesign uses the Qwen3-TTS runtime. Install Qwen3-TTS first, then return to VoiceDesign.</p>
        <Button disabled={blocked} onClick={() => openModelSetup("qwen3-local")}>Set up Qwen3-TTS</Button>
      </>;
      return <>
        <p role="status">{status.ready ? "Voice design ready" : "VoiceDesign needs setup"}</p>
        <p className="text-xs leading-relaxed">Qwen3-TTS 1.7B VoiceDesign · 4.52 GB download · CPU · 24 GiB RAM recommended · 12 GiB free disk for setup. Uses the installed local speech environment. Ten languages, under 20 seconds per sample. Your description and audio stay on this computer.</p>
        {downloading && <div className="space-y-1 text-xs">
          <progress aria-label="Voice design model download" max={status.downloadBytes} value={status.presentBytes} className="h-2 w-full accent-daw-accent"/>
          <p>Downloading and verifying · {(status.presentBytes / 1e9).toFixed(2)} / 4.52 GB</p>
        </div>}
        <Checkbox label="Download the optional pinned VoiceDesign model (Apache 2.0)" checked={confirmed} disabled={blocked} onChange={e => setConfirmed(e.target.checked)} />
        <Button disabled={blocked || !confirmed} onClick={() => void run(async () => {
          setConfirmed(false);
          try { await setupVoiceDesign(); } finally { modelSetupChanged(); }
        })}>{status.ready ? "Repair voice design setup" : "Set up optional voice design"}</Button>
      </>;
    }
    return <>
      {status.available && <p role="status">{cloneEngines[target].name} · {status.ready ? "Ready" : "Needs setup"}</p>}
      {target === "qwen3-local" && status.ready
        ? status.installPath && <p className="break-all text-xs">Install folder: {status.installPath}</p>
        : <CloneEngineSetup key={[status.installed, status.ready, status.installPath].join(":")}
            provider={target} status={status} blocked={blocked} run={run} onSetup={changed} />}
    </>;
  }

  return <>
    {locked && <p role="status">Finish the current installation, recording or project load before setup.</p>}
    {controls(result)}
    {actionError && <p role="alert" className="text-amber-300">{actionError}</p>}
  </>;
}

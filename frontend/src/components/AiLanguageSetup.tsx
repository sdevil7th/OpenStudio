import { AIModelHeading } from "./AIModelHeading";
import { useState } from "react";
import { languageSetupLabels, type LanguageSetupTarget, modelSetupChanged, openModelSetup } from "../services/aiSetup";
import { installLanguageModel, useLanguageModelStatus } from "../services/languageSetup";
import { useProductionJob } from "../services/productionJobs";
import { useDAWStore } from "../store/useDAWStore";
import { recordingInProgress } from "../utils/recordingStop";
import { Button, Checkbox } from "./ui";

const descriptions = {
  "whisper-en": "Transcribe English voice references and video dialogue, or match words to a recorded take.",
  "whisper-multi": "Transcribe video dialogue and match words to recorded takes in Spanish and German.",
  opus: "Translate English dialogue into Spanish with the compact OPUS-MT model.",
  m2m100: "Translate dialogue between supported languages, including English, Hindi and Bengali.",
};

export function AiLanguageSetup({ target }: { target: LanguageSetupTarget }) {
  // Consent is specific to one selection and cannot carry over to another pack.
  return <LanguageInstaller key={target} target={target} />;
}

function LanguageInstaller({ target }: { target: LanguageSetupTarget }) {
  const { status, error, retry } = useLanguageModelStatus(target);
  const [confirmed, setConfirmed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [issue, setIssue] = useState("");
  const locked = useDAWStore(s => s.aiToolsStatus.installInProgress || s.isProjectLoading || recordingInProgress(s) || !!s.projectRestoreError);
  const busy = useProductionJob(s => s.busy) || installing || locked;
  const size = target === "opus" ? "114 MiB" : target === "m2m100" ? "609 MiB" : "155 MB";
  const source = target === "m2m100" ? "Hugging Face and PyPI" : "Hugging Face";

  async function install() {
    if (busy || !confirmed || !status?.runtimeReady || !status.available) return;
    setIssue("");
    setInstalling(true);
    setConfirmed(false);
    try {
      await installLanguageModel(target, confirmed);
      modelSetupChanged();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
      retry();
    } finally {
      setInstalling(false);
    }
  }

  return <section aria-label={languageSetupLabels[target]} className="min-w-0 space-y-3 break-words text-sm">
    <AIModelHeading model={target} title={languageSetupLabels[target]} description={descriptions[target]}/>
    <p className="text-xs text-daw-text-secondary">
      OpenStudio stores the model with Qwen3-TTS and runs it locally. Your audio and text stay on this computer.
    </p>
    {locked && <p role="status">Finish the current installation, recording or project load before setup.</p>}
    {issue && <p role="alert" className="text-daw-record">{issue}</p>}
    {error ? <>
      <p role="alert">{error}</p>
      <Button disabled={busy} onClick={retry}>Check again</Button>
    </> : !status ? <p role="status">Checking installation…</p>
      : !status.available ? <p role="status">This model is unavailable on this system.</p>
      : !status.runtimeReady ? <>
        <p role="status">First install Qwen3-TTS for its shared speech runtime. Then return here to install this model.</p>
        <Button disabled={busy} onClick={() => openModelSetup("qwen3-local")}>Set up Qwen3-TTS</Button>
      </> : <>
        <p role="status">{installing ? "Installing and checking files…" : status.ready ? "Installed" : "Setup required"}</p>
        <Checkbox label={`Allow OpenStudio to download missing or damaged files from ${source} (about ${size})`}
          checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />
        <Button disabled={busy || !confirmed} onClick={() => void install()}>
          {status.ready ? "Verify or repair model" : "Download and install model"}
        </Button>
      </>}
  </section>;
}

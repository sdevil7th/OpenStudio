import { useEffect, useState } from "react";
import { translationModels } from "../utils/cueTranslation";
import type { AlignmentLanguage } from "../utils/speechWordTiming";
import { type LanguageSetupTarget, useModelSetupRevision } from "./aiSetup";
import { productionLibrary, runProductionTask } from "./productionJobs";
import { referenceTranscriptionStatus, setupReferenceTranscription, type ReferenceTranscriptionStatus } from "./referenceTranscript";

export function whisperTarget(language: AlignmentLanguage) {
  return language === "en" ? "whisper-en" : "whisper-multi";
}

// Spanish and German share one multilingual Whisper download.
const whisperLanguage = { "whisper-en": "en", "whisper-multi": "es" } as const;

export async function languageModelStatus(target: LanguageSetupTarget): Promise<ReferenceTranscriptionStatus> {
  if (target === "whisper-en" || target === "whisper-multi")
    return referenceTranscriptionStatus(whisperLanguage[target]);
  const { available, runtimeReady, ready } = await productionLibrary("speechCloneTranslationStatus", { provider: target });
  if (typeof available !== "boolean" || typeof runtimeReady !== "boolean" || typeof ready !== "boolean")
    throw new Error("Invalid translation setup status.");
  return { available, runtimeReady, ready };
}

export async function installLanguageModel(target: LanguageSetupTarget, confirmed: boolean) {
  if (!confirmed) throw new Error("Confirm the model download first.");
  if (target === "whisper-en" || target === "whisper-multi") {
    const status = await setupReferenceTranscription(confirmed, whisperLanguage[target]);
    if (!status.ready) throw new Error("Whisper could not be verified. Check the installation and retry.");
  } else {
    const result = await runProductionTask("cueTranslationSetup", { confirmed, provider: target });
    const expected = translationModels[target];
    if (result.model !== expected.id || result.revision !== expected.revision)
      throw new Error("The installed translation model does not match the selected version.");
  }
}

interface StatusCheck {
  target: LanguageSetupTarget;
  revision: number;
  attempt: number;
  status?: ReferenceTranscriptionStatus;
  error?: string;
}

// Only active editors ask for status. A setup return refreshes readiness without
// remounting the editor or discarding a private transcript or cue in progress.
export function useLanguageModelStatus(target?: LanguageSetupTarget) {
  const revision = useModelSetupRevision();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<StatusCheck>();
  useEffect(() => {
    if (!target) return;
    let active = true;
    const check = { target, revision, attempt };
    void languageModelStatus(target).then(
      status => { if (active) setResult({ ...check, status }); },
      error => { if (active) setResult({ ...check, error: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { active = false; };
  }, [target, revision, attempt]);
  const latest = result && result.target === target && result.revision === revision && result.attempt === attempt ? result : undefined;
  return { status: latest?.status, error: latest?.error, retry: () => setAttempt(value => value + 1) };
}

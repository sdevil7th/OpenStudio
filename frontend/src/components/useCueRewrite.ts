import { useEffect, useState } from "react";
import { commitCueDraft } from "../services/cueDrafts";
import { useDAWStore } from "../store/useDAWStore";
import { getProjectActivation } from "../utils/projectLifetime";
import type { LyricCue } from "../utils/productionDocument";

// Remember which saved revision opened the script from a speech result.
// The draft itself remains in the project tab's normal undoable editing workflow.
export function useCueRewrite(cue: LyricCue | undefined, returnToGeneration: () => void) {
  const activation = getProjectActivation();
  const [source, setSource] = useState<{ cue: LyricCue; activation: number } | null>(null);
  const active = !!source && source.cue === cue && source.activation === activation;
  useEffect(() => {
    if (!active && source) setSource(null);
  }, [active, source]);

  function saveAndReturn() {
    const state = useDAWStore.getState();
    if (!source || source.activation !== getProjectActivation() || state.productionCueId !== source.cue.id ||
        state.productionDocument.cues.find(line => line.id === source.cue.id) !== source.cue) {
      throw Error("The saved cue changed. Review the current script before returning to generation.");
    }
    commitCueDraft(source.cue.id);
    setSource(null);
    returnToGeneration();
  }
  return {
    active,
    begin: () => { if (cue) setSource({ cue, activation }); },
    cancel: () => setSource(null),
    saveAndReturn,
  };
}

export function focusCurrentSpeechGeneration(panel: HTMLElement | null, fallback?: HTMLElement | null) {
  const generate = panel?.querySelector<HTMLButtonElement>(
    'button[data-speech-generate="stock"]:enabled, button[data-speech-generate="clone"]:enabled'
  );
  const sourceButton = panel?.querySelector<HTMLButtonElement>('[aria-label="Speech source"] button[aria-pressed="true"]');
  (generate?.getClientRects().length ? generate : fallback ?? sourceButton)?.focus();
}

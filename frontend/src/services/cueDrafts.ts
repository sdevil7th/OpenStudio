import { useDAWStore } from "../store/useDAWStore";
import type { LyricCue } from "../utils/productionDocument";
import { saveDialogueCue } from "./dialogue";

// Project tabs retain these working copies in memory. The project file and
// Undo history only receive the validated, explicitly saved version.
export function editCueDraft(value: LyricCue) {
  const s = useDAWStore.getState();
  const cue = s.productionDocument.cues.find(c => c.id === value.id);
  if (!cue) return;
  const cueDrafts = new Map(s.cueDrafts);
  if (JSON.stringify(cue) === JSON.stringify(value)) cueDrafts.delete(cue.id);
  else cueDrafts.set(cue.id, { base: cueDrafts.get(cue.id)?.base ?? cue, value });
  useDAWStore.setState({ cueDrafts });
}

export function discardCueDraft(id: string) {
  const cueDrafts = new Map(useDAWStore.getState().cueDrafts);
  if (cueDrafts.delete(id)) useDAWStore.setState({ cueDrafts });
}

export function commitCueDraft(id: string) {
  const s = useDAWStore.getState();
  const draft = s.cueDrafts.get(id);
  if (!draft) return;
  const current = s.productionDocument.cues.find(c => c.id === id);
  if (!current || JSON.stringify(current) !== JSON.stringify(draft.base)) {
    throw new Error("The saved cue changed. Copy the text you want to keep, then discard this draft to load the current cue.");
  }
  saveDialogueCue(draft.value);
  discardCueDraft(id);
}

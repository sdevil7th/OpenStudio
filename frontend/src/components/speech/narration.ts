import { useDAWStore, type AudioClip } from "../../store/useDAWStore";
import type { NarrationParagraph } from "../../utils/productionDocument";
import { editProductionDocument } from "../../services/productionWorkflows";
import { planSpeechPhrases } from "../../utils/speechPreparation";
import type { Excerpt } from "./SpeechPlayer";

export const takes = (p?: NarrationParagraph) => p?.takeIds ?? (p?.requestId ? [p.requestId] : []);
export const documentNow = () => useDAWStore.getState().productionDocument;
export function editScript(change: (rows: NarrationParagraph[]) => NarrationParagraph[], description: string) {
  const doc = documentNow(),
    narration = change(doc.narration || []);
  if (narration.length > 512) throw Error("A script can contain up to 512 paragraphs.");
  editProductionDocument({ ...doc, narration }, description);
}
export function splitScript(value: string, max: number, sentences = false) {
  const lines = value.replace(/\r\n?/g, "\n").split(sentences ? /(?<=[।॥!?。]|[.](?!\d))\s+|\n+/u : /\n\s*\n/u);
  return lines
    .map((row) => row.trim())
    .filter(Boolean)
    .flatMap((row) => (row.length <= max ? [row] : planSpeechPhrases(row, 0, 1, max).map((v) => v.text)));
}
export function saveParagraph(
  id: string,
  value: string,
  original: string | undefined,
  max: number,
  sentences = false,
) {
  const parts = splitScript(value, max, sentences);
  if (!parts.length) throw Error("Enter a paragraph or remove it with the delete button.");
  editScript(
    (rows) => {
      const live = rows.find((p) => p.id === id);
      if (live?.locked || live?.text !== original)
        throw Error("This paragraph changed. Reopen it before saving.");
      if (parts.length === 1 && live?.text === parts[0]) return rows;
      const history = takes(live);
      const added = parts.map((text, i) => ({
        id: i ? crypto.randomUUID() : id,
        text,
        locked: false,
        ...(i === 0 && history.length ? { takeIds: history, review: live?.review } : {}),
      }));
      return live ? rows.flatMap((row) => (row.id === id ? added : [row])) : [...rows, ...added];
    },
    sentences ? "Split narration into sentences" : "Edit narration",
  );
}
export function clipExcerpt(clip: AudioClip, selection: { start: number; end: number } | null): Excerpt {
  if (
    !/\.wav$/i.test(clip.filePath) ||
    clip.reversed ||
    clip.launcherStretch ||
    clip.compSessionId ||
    clip.warp ||
    clip.pitchSemitones ||
    (clip.playbackRate ?? 1) !== 1 ||
    clip.activeTakeIndex !== undefined ||
    clip.linkedVideo
  )
    throw Error("Choose a dry WAV clip, or render the edited selection to a WAV and import it.");
  const start = Math.max(clip.startTime, selection?.start ?? clip.startTime);
  const end = Math.min(clip.startTime + clip.duration, selection?.end ?? Infinity);
  const duration = Math.min(15, end - start);
  if (duration < 3) throw Error("Select at least three seconds inside this clip, or clear the time selection.");
  return {
    path: clip.filePath,
    start: clip.offset + (start - clip.startTime),
    duration,
    sampleRate: clip.sampleRate || 0,
    bounded: true,
  };
}

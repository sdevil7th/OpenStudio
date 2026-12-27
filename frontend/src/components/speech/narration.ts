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
export interface TimelineExcerpt extends Excerpt {
  sourceEnd: number;
  trackName?: string;
}

export function clipExcerpt(clip: AudioClip, selection: { start: number; end: number } | null): TimelineExcerpt {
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
    throw Error("Choose the original WAV recording on the timeline. Edited takes and video clips can’t be used here.");
  if (clip.sampleRate && (clip.sampleRate < 8000 || clip.sampleRate > 48000))
    throw Error("Choose a recording made at 8 to 48 kHz.");
  const start = Math.max(clip.startTime, selection?.start ?? clip.startTime);
  const end = Math.min(clip.startTime + clip.duration, selection?.end ?? Infinity);
  // Match the native reader's sample boundaries, including exact three-second
  // selections such as 1.1 to 4.1. Keep the whole window available for trimming.
  const sourceTime = (time: number) => {
    const seconds = clip.offset + (time - clip.startTime);
    return clip.sampleRate ? Math.round(seconds * clip.sampleRate) / clip.sampleRate : seconds;
  };
  const sourceStart = sourceTime(start);
  const sourceEnd = sourceTime(end);
  const length = sourceEnd - sourceStart;
  if (length < 3 - 1e-9) throw Error("Select at least three seconds inside this clip, or clear the time selection.");
  return {
    path: clip.filePath,
    start: sourceStart,
    sourceEnd,
    duration: Math.min(15, Math.max(3, Number(length.toFixed(9)))),
    sampleRate: clip.sampleRate || 0,
    bounded: true,
  };
}

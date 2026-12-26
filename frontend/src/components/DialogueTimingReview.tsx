import { useState } from "react";
import { overlapPlayheadTime, seekOverlapWord, type SpeakerTimingReview } from "../services/overlappingDialogue";
import { Button, Input, NativeSelect } from "./ui";

type Run = (action: () => Promise<unknown> | unknown) => void;
export type WordEdits = Record<number, string>;

export function displayedStart(speaker: SpeakerTimingReview, edits: WordEdits, i: number) {
  const saved = speaker.starts[i];
  return edits[i] ?? (saved === undefined ? "" : String(Number((speaker.target.cue.start + saved).toFixed(6))));
}

export function takeStart(speaker: SpeakerTimingReview, edits: WordEdits, i: number) {
  const original = speaker.starts[i];
  if (edits[i] === undefined && original !== undefined) return original;
  const field = displayedStart(speaker, edits, i).trim();
  if (!field || !Number.isFinite(Number(field))) throw new Error("Mark each word before saving both speakers.");
  return Number(field) - speaker.target.cue.start;
}

export function SpeakerWords({speaker, edits, edit, disabled, spottingAllowed, run, isCurrent}: {
  speaker: SpeakerTimingReview; edits: WordEdits; edit: (i: number, value: string) => void; disabled: boolean; spottingAllowed: boolean; run: Run; isCurrent: () => boolean;
}) {
  const [wordIndex, setWordIndex] = useState(() => speaker.newSuggestions ? Math.max(0, speaker.starts.indexOf(undefined)) : 0);
  const start = speaker.target.cue.start;
  const value = displayedStart(speaker, edits, wordIndex);
  const uncertain = speaker.alignment && speaker.alignment.words[wordIndex].confidence < .55;
  const missing = speaker.words.flatMap((_, i) => displayedStart(speaker, edits, i).trim() ? [] : [i]);
  const suggested = speaker.suggestions?.words.find(w => w.index === wordIndex);
  const showingSuggestion = suggested && (edits[wordIndex] === undefined ? speaker.starts[wordIndex] === suggested.at
    : Math.abs(Number(value) - start - suggested.at) < 0.0000005);
  const nextMissing = missing.find(i => i > wordIndex) ?? missing.find(i => i !== wordIndex);
  let origin = "Measured by stock voice";
  if (speaker.alignment) origin = uncertain ? "Check this estimate" : "Estimated from recording";
  if (speaker.manualSource) origin = `${speaker.words.length - missing.length} of ${speaker.words.length} marked`;
  if (speaker.newSuggestions || speaker.suggestions?.words.length) {
    origin = showingSuggestion ? "Suggested from recording" : "Marked in editor";
    if (!value.trim()) origin = "Mark this word";
  }
  return <fieldset aria-label={`Timings for ${speaker.character}`} className="min-w-0 space-y-2 rounded border border-daw-border p-2">
    <legend className="px-1 text-sm">{speaker.character}</legend>
    {speaker.newSuggestions && <p className="text-xs text-daw-text-secondary" role="status">{speaker.suggestions?.words.length
      ? `${speaker.suggestions.words.length} of ${speaker.words.length} starts suggested. ${missing.length} to mark.`
      : "No word starts could be suggested. Mark the starts against picture."}</p>}
    <NativeSelect label="Word" aria-label={`${speaker.character} word`} value={String(wordIndex)} disabled={disabled} fullWidth
      options={speaker.words.map((word, i) => ({value: String(i), label: `${i + 1}. ${word.word}${speaker.newSuggestions && missing.includes(i) ? " · To mark" : ""}`}))}
      onChange={value => setWordIndex(Number(value))} />
    <Input label="Timeline start (seconds)" aria-label={`${speaker.character} word start on timeline (seconds)`} type="number" step="any" min={start}
      max={start + speaker.target.take.duration} disabled={disabled} fullWidth
      value={value} onChange={e => edit(wordIndex, e.target.value)} />
    <div className="flex flex-wrap items-center gap-2">
      {speaker.manualSource && <Button size="sm" disabled={!spottingAllowed} aria-label={`Mark ${speaker.character} word at playhead`}
        onClick={() => run(async () => {
          const at = await overlapPlayheadTime(speaker, isCurrent);
          edit(wordIndex, String(at));
          setWordIndex(speaker.newSuggestions ? nextMissing ?? wordIndex : Math.min(wordIndex + 1, speaker.words.length - 1));
        })}>Mark at playhead</Button>}
      <Button size="sm" disabled={disabled || !value.trim()} aria-label={`Seek ${speaker.character} word`}
        onClick={() => run(() => seekOverlapWord(speaker, takeStart(speaker, edits, wordIndex), isCurrent))}>Seek word</Button>
      {speaker.newSuggestions && nextMissing !== undefined && <Button size="sm" disabled={disabled}
        onClick={() => setWordIndex(nextMissing)}>Next unmarked word</Button>}
      <span className="text-xs text-daw-text-secondary">{origin}</span>
    </div>
  </fieldset>;
}

import { useEffect, useRef, useState } from "react";
import { applyOverlapReview, overlappingCharacterCues, OverlapModelNeeded, prepareOverlapReview, timingSpeakerName, type OverlapReview } from "../services/overlappingDialogue";
import { setupReferenceTranscription } from "../services/referenceTranscript";
import type { LyricCue, ProductionDocument } from "../utils/productionDocument";
import type { AlignmentLanguage } from "../utils/speechWordTiming";
import { Button, NativeSelect } from "./ui";
import { displayedStart, takeStart, SpeakerWords, type WordEdits } from "./DialogueTimingReview";
import { StereoDialogueTakesPanel } from "./StereoDialogueTakesPanel";

type Run = (action: () => Promise<unknown> | unknown) => void;
interface Props { cue: LyricCue; document: ProductionDocument; disabled: boolean; spottingAllowed: boolean; run: Run }
type PairedEdits = [WordEdits, WordEdits];


function PairEditor({cue, document, others, disabled, spottingAllowed, run}: Props & {others: LyricCue[]}) {
  const [stereo, setStereo] = useState(false);
  const [partnerId, setPartnerId] = useState("");
  const [selection, setSelection] = useState<[string, string]>(["", ""]);
  const [confirmed, setConfirmed] = useState(false);
  const [review, setReview] = useState<OverlapReview>();
  const [reviewedSuggestions, setReviewedSuggestions] = useState(false);
  const [edits, setEdits] = useState<PairedEdits>([{}, {}]);
  const [notice, setNotice] = useState<{document: ProductionDocument; text: string}>();
  const [missingModel, setMissingModel] = useState<AlignmentLanguage>();
  const generation = useRef(0);
  useEffect(() => {
    setReview(undefined); setEdits([{}, {}]); setConfirmed(false); setMissingModel(undefined);
    setNotice(last => last?.document === document ? last : undefined);
    return () => { generation.current++; };
  }, [document]);

  const partner = others.find(c => c.id === partnerId) ?? others[0];
  const cues = [cue, partner];
  const character = (c: LyricCue) => timingSpeakerName(document, c);
  const chosen = cues.map((c, i) => {
    const takes = c.dialogue?.takes ?? [];
    return takes.find(t => t.id === selection[i])?.id ?? c.dialogue?.accepted?.takeId ?? (takes.length === 1 ? takes[0].id : "");
  });
  const reset = () => {
    generation.current++; setConfirmed(false); setReview(undefined); setEdits([{}, {}]); setNotice(undefined); setMissingModel(undefined);
  };
  const currentReview = review?.[0].target.doc === document ? review : undefined;
  const requiresConfirmation = currentReview?.some(s => s.newSuggestions && s.starts.every(at => at !== undefined));
  const reviewGeneration = generation.current;
  const prepare = (mode: "manual" | "estimate") => run(async () => {
    const owner = ++generation.current;
    const active = () => generation.current === owner;
    setNotice(undefined); setReview(undefined); setEdits([{}, {}]); setReviewedSuggestions(false);
    try {
      const result = await prepareOverlapReview({cueId: cue.id, takeId: chosen[0]}, {cueId: partner.id, takeId: chosen[1]}, confirmed, active, mode);
      if (active()) setReview(result);
    } catch (error) {
      if (!active()) return;
      if (error instanceof OverlapModelNeeded) setMissingModel(error.language);
      else throw error;
    }
  });
  const apply = () => run(async () => {
    if (!currentReview) return;
    const owner = generation.current;
    const allStarts = (i: number) => currentReview[i].words.map((_, w) => takeStart(currentReview[i], edits[i], w));
    const updated = await applyOverlapReview(currentReview, [allStarts(0), allStarts(1)], () => owner === generation.current);
    setReview(undefined); setEdits([{}, {}]); setConfirmed(false);
    setNotice({document: updated, text: updated === document ? "Both takes already have these timings." : "Word timings saved for both speakers."});
  });
  return <div className="mt-3 space-y-3">
    {!currentReview && <>
    <NativeSelect label="Other overlapping cue" value={partner.id} disabled={disabled} fullWidth
      options={others.map(c => ({value: c.id, label: `${character(c)} · ${c.start.toFixed(3)} s · ${c.text}`}))}
      onChange={v => { reset(); setSelection([chosen[0], ""]); setPartnerId(String(v)); }} />
    <NativeSelect label="Recording layout" value={stereo ? "stereo" : "separate"} disabled={disabled} fullWidth
      options={[{value:"separate", label:"Separate recordings"}, {value:"stereo", label:"Stereo microphone pair"}]}
      onChange={v => { reset(); setStereo(v === "stereo"); }} />
    </>}
    {stereo ? <StereoDialogueTakesPanel key={partner.id} cue={cue} partner={partner} document={document} disabled={disabled} run={run}
      onCreated={takes => { reset(); setSelection(takes); setStereo(false); }} /> : <>
    {!currentReview && <>
    <div className="grid gap-2 sm:grid-cols-2">{cues.map((c, i) => <NativeSelect key={c.id} fullWidth
      label={`${character(c)} isolated take`} value={chosen[i]} disabled={disabled}
      options={[{value: "", label: "Choose a retained take"}, ...(c.dialogue?.takes ?? []).map(t => ({value: t.id, label: t.label}))]}
      onChange={v => { reset(); setSelection(i === 0 ? [String(v), chosen[1]] : [chosen[0], String(v)]); }} />)}</div>
    {!chosen.every(Boolean) && <p className="text-xs text-daw-text-secondary">Choose a recording for each speaker. Attach missing takes under Recording takes in that cue.</p>}
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={confirmed} disabled={disabled}
      onChange={e => { reset(); setConfirmed(e.target.checked); }} />Each take contains only its assigned speaker</label>
    </>}
    {missingModel ? <Button size="sm" disabled={disabled} onClick={() => run(async () => {
      const owner = generation.current;
      const status = await setupReferenceTranscription(true, missingModel);
      if (owner === generation.current && status.ready) setMissingModel(undefined);
    })}>{missingModel === "en" ? "Download English alignment model (155 MB)" : "Download Spanish and German alignment model (155 MB)"}</Button>
      : !currentReview && <Button size="sm" disabled={disabled || !confirmed || !chosen.every(Boolean)} onClick={() => prepare("estimate")}>Review speaker timings</Button>}
    {!currentReview && <Button size="sm" disabled={disabled || !confirmed || !chosen.every(Boolean)} onClick={() => prepare("manual")}>Mark words manually</Button>}
    {currentReview && <>
      <div className="grid gap-2 sm:grid-cols-2">{currentReview.map((speaker, i) => <SpeakerWords key={speaker.target.take.id}
        speaker={speaker} disabled={disabled} spottingAllowed={spottingAllowed} run={run} edits={edits[i]} isCurrent={() => generation.current === reviewGeneration} edit={(index, value) => setEdits(old => {
          const next: PairedEdits = [...old];
          next[i] = {...old[i], [index]: value};
          return next;
        })} />)}</div>
      {requiresConfirmation && <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" disabled={disabled} checked={reviewedSuggestions} onChange={e => setReviewedSuggestions(e.target.checked)} />
        I checked the suggested starts against the recording
      </label>}
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={disabled || (requiresConfirmation && !reviewedSuggestions) || currentReview.some((s, i) =>
        s.words.some((_, w) => !displayedStart(s, edits[i], w).trim()))} onClick={apply}>Apply both timings</Button>
        <Button size="sm" disabled={disabled} onClick={reset}>Discard review</Button></div>
    </>}
    {notice?.document === document && <p role="status" className="text-xs">{notice.text}</p>}
    </>}
  </div>;
}

export function OverlappingDialoguePanel(props: Props) {
  const [open, setOpen] = useState(false);
  const others = overlappingCharacterCues(props.cue, props.document.cues);
  if (!others.length) return null;
  return <details className="rounded border border-daw-border p-3" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer text-sm">Overlapping speakers</summary>
    {open && <PairEditor key={props.cue.id} {...props} others={others} />}
  </details>;
}

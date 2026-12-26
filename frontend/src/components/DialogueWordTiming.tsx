import { useEffect, useRef, useState } from "react";
import { alignDialogueWords, locateEstimatedWord, setDialogueWordStart, setEstimatedWordStart, verifyDialogueWordSource } from "../services/dialogue";
import { referenceTranscriptionStatus, setupReferenceTranscription, type ReferenceTranscriptionStatus } from "../services/referenceTranscript";
import { useDAWStore } from "../store/useDAWStore";
import type { DialogueTake } from "../utils/dialogue";
import { alignmentLanguage, alignmentWords } from "../utils/speechWordTiming";
import type { LyricCue, VocalSource } from "../utils/productionDocument";
import { Button, Input, NativeSelect } from "./ui";
import { displayedStart, SpeakerWords, takeStart, type WordEdits } from "./DialogueTimingReview";
import { applySingleWordReview, prepareSingleWordReview, type SpeakerTimingReview } from "../services/overlappingDialogue";

interface Props {
  cue: LyricCue;
  take: DialogueTake;
  voice?: VocalSource;
  disabled: boolean;
  spottingAllowed: boolean;
  run: (action: () => Promise<unknown> | unknown) => void;
}

function RecordingAlignment({cueId, takeId, disabled, spottingAllowed, run, ready, align}: {
  cueId: string; takeId: string; disabled: boolean; spottingAllowed: boolean; run: Props["run"];
  ready: () => Promise<boolean>; align: () => void;
}) {
  const [review, setReview] = useState<SpeakerTimingReview>();
  const [edits, setEdits] = useState<WordEdits>({});
  const [confirmed, setConfirmed] = useState(false);
  const document = useDAWStore(s => s.productionDocument);
  const owner = useRef(0);
  useEffect(() => {
    setReview(undefined); setEdits({}); setConfirmed(false);
    return () => { owner.current++; };
  }, [document, cueId, takeId]);
  const prepare = () => run(async () => {
    const epoch = ++owner.current;
    const current = () => epoch === owner.current;
    if (!(await ready()) || !current()) return;
    const speaker = await prepareSingleWordReview(cueId, takeId, current);
    if (current()) { setEdits({}); setConfirmed(false); setReview(speaker); }
  });
  if (!review || review.target.doc !== document) return <div className="flex flex-wrap gap-2">
    <Button size="sm" disabled={disabled} onClick={align}>Align words to recording</Button>
    <Button size="sm" disabled={disabled} onClick={prepare}>Review conversational timing</Button>
  </div>;
  const epoch = owner.current;
  const active = () => epoch === owner.current;
  const confirm = review.newSuggestions && review.starts.every(at => at !== undefined);
  return <div className="space-y-2">
    <SpeakerWords speaker={review} edits={edits} edit={(i, v) => setEdits(old => ({...old,[i]: v}))}
      disabled={disabled} spottingAllowed={spottingAllowed} run={run} isCurrent={active} />
    {confirm && <label className="flex items-center gap-2">
      <input type="checkbox" disabled={disabled} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      I checked the suggested starts against the recording
    </label>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="primary" disabled={disabled || (confirm && !confirmed) || review.words.some((_, i) => !displayedStart(review, edits, i).trim())}
        onClick={() => run(() => applySingleWordReview(review, review.words.map((_, i) => takeStart(review, edits, i)), active))}>Apply word timings</Button>
      <Button size="sm" disabled={disabled} onClick={() => { owner.current++; setReview(undefined); }}>Discard review</Button>
    </div>
  </div>;
}

export function DialogueWordTiming({cue, take, voice, disabled, spottingAllowed, run}: Props) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [setup, setSetup] = useState<ReferenceTranscriptionStatus | null>(null);
  const [verification, setVerification] = useState<"checking" | "ready" | "error">("checking");
  const [issue, setIssue] = useState("");
  const [retry, setRetry] = useState(0);
  const manual = take.manualWordTiming;
  const sourceTiming = take.alignment ?? manual;
  const hash = sourceTiming?.sourceSha256;
  const language=alignmentLanguage(cue.dialogue?.language);
  const stale = !!sourceTiming && (sourceTiming.text !== cue.text.trim() || language !== sourceTiming.language
    || (!!manual && manual.characterId !== cue.dialogue?.characterId));
  useEffect(()=>{setSetup(null);setDraft(null);setIndex(0);},[language,take.id]);
  const filePath = voice?.filePath;
  useEffect(() => {
    if (!open || !hash || stale) return;
    let current = true;
    setVerification("checking");
    void verifyDialogueWordSource(cue.id,take.id,hash).then(() => {
      if (current) setVerification("ready");
    }, error => {
      if (current) { setVerification("error"); setIssue(error instanceof Error ? error.message : String(error)); }
    });
    return () => { current=false; };
  }, [open, hash, stale, cue.id, take.id, filePath, retry]);
  const source = voice?.speech;
  const measured = take.offset===0 && take.duration===source?.duration ? source.wordOnsets : undefined;
  const alignment = take.alignment, words = measured ?? alignment?.words ?? (manual && open ?
    alignmentWords(manual.text, manual.language).map((word, i) => ({word, at: manual.starts[i]})) : undefined);
  const chosen = Math.min(index, Math.max(0,(words?.length ?? 0)-1));
  const word = words?.[chosen];
  const start = take.reviewedWordStarts?.[chosen] ?? word?.at ?? 0;
  const supportedRecording = take.duration>=.5 && take.duration<=20 && /\.(wav|flac)$/i.test(filePath??"");
  const eligible = !!language && supportedRecording;
  const visible = measured || (verification === "ready" && !stale);
  if (!words && !supportedRecording) return null;
  const apply = (at: number) => run(async () => {
    if (measured && source) setDialogueWordStart(cue.id,take.id,source.requestId,chosen,at);
    else if (hash) await setEstimatedWordStart(cue.id,take.id,hash,chosen,at);
    setDraft(null);
  });
  const ready = async () => {
    if(!language)return false;
    const status=await referenceTranscriptionStatus(language);
    setSetup(status);
    return status.ready;
  };
  const align = () => run(async () => {
    if (!await ready()) return;
    await alignDialogueWords(cue.id,take.id);
    setIndex(0); setDraft(null); setRetry(value=>value+1);
  });
  return <details className="mt-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm">Word timing</summary>
    {open && <div className="mt-2 space-y-2">
      {!words && !eligible && <p>Set the cue language to English, Spanish or German and save it to align this recording.</p>}
      {sourceTiming && stale && <p role="status">The saved script, language or speaker has changed. Review the updated cue to mark its words.</p>}
      {sourceTiming && !stale && verification==="checking" && <p role="status">Checking recording…</p>}
      {sourceTiming && !stale && verification==="error" && <p role="alert">{issue} <Button size="sm" disabled={disabled}
        onClick={()=>setRetry(value=>value+1)}>Recheck recording</Button></p>}
      {!measured && eligible && (!sourceTiming || stale || verification==="error") &&
        <RecordingAlignment cueId={cue.id} takeId={take.id} disabled={disabled} spottingAllowed={spottingAllowed}
          run={run} ready={ready} align={align} />}
      {eligible && setup && !setup.ready && <div className="space-y-1">
        {!setup.available ? <p>Local word alignment is unavailable on this platform.</p>
          : !setup.runtimeReady ? <p>Set up the local speech runtime in Speech &amp; Voices → Voice reference.</p>
          : <Button size="sm" disabled={disabled} onClick={()=>run(async()=>setSetup(await setupReferenceTranscription(true,language)))}>
            {language==="en"?"Download English alignment model (155 MB)":"Download Spanish and German alignment model (155 MB)"}</Button>}
      </div>}
      {visible && words && word && <>
        {manual && <p className="text-daw-text-secondary">{manual.suggestions?.words.length
          ? manual.suggestions.words.some(w => w.index === chosen && w.at === start)
            ? "Reviewed start suggested from recording" : "Marked in editor"
          : "Manually marked on the picture timeline"}</p>}
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect label="Recorded word" disabled={disabled} value={String(chosen)}
            options={words.map((w, i) => ({value:String(i), label:`${i+1}. ${w.word}${alignment && alignment.words[i].confidence<.55 ? " · Review" : ""}`}))}
            onChange={value => { setIndex(Number(value)); setDraft(null); }} />
          <Input label="Start in take (seconds)" type="number" min={0} max={take.duration}
            step="any" disabled={disabled} value={draft ?? String(Number(start.toFixed(6)))}
            onChange={event => setDraft(event.target.value)} />
        </div>
        {alignment && <p className="text-daw-text-secondary">{alignment.words[chosen].confidence < .55
          ? "Low-confidence estimate. Check this word against the recording." : "Estimated from recording."}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={disabled || !draft} onClick={() => apply(Number(draft))}>Save word start</Button>
          <Button size="sm" disabled={disabled} onClick={() => run(() => hash ? locateEstimatedWord(cue.id,take.id,chosen)
            : useDAWStore.getState().seekTo(cue.start + start))}>Locate word</Button>
          {start !== word.at && <Button size="sm" disabled={disabled} onClick={() => apply(word.at)}>
            {alignment ? "Restore estimated timing" : "Restore voice timing"}</Button>}
          <span className="text-daw-text-secondary">Timeline {(cue.start + start).toFixed(3)} s</span>
        </div>
      </>}
    </div>}
  </details>;
}

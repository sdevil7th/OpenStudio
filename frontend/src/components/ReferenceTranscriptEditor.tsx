import { useEffect, useRef, useState } from "react";
import type { CloneEngine } from "../utils/cloneLanguages";
import type { CloneReference, ReferenceTranscript } from "../utils/speechSynthesis";
import { loadReferenceTranscript, saveReferenceTranscript, referenceTranscriptionStatus, setupReferenceTranscription, transcribeReference, type ReferenceTranscriptionStatus, type ProtectedTranscript } from "../services/referenceTranscript";
import {passages} from "./VoiceReferenceMicrophone";
import { Button, Checkbox, NativeSelect, Textarea } from "./ui";
import { WorkflowHelp } from "./WorkflowHelp";

interface Props {
  reference: CloneReference;
  blocked: boolean;
  run: (fn: () => Promise<unknown>) => void;
  onSaved: (reference: CloneReference) => void;
  onStale?: () => void;
  onDirty?: (dirty: boolean) => void;
  startBlank?: boolean;
  engine?: CloneEngine;
}

export function ReferenceTranscriptEditor(props: Props) {
  const { id, sha256, transcript } = props.reference;
  // Retire private drafts and pending reads on a change of recording or vault revision.
  return <TranscriptForm key={[id, sha256, transcript?.revision ?? 0].join(":")} {...props} />;
}

function TranscriptForm({ reference, blocked, run, onSaved, onStale, onDirty, startBlank = false, engine }: Props) {
  const empty = !reference.transcript?.sha256 && (startBlank || !!reference.transcript);
  const initialLanguage = reference.transcript?.language ?? (startBlank ? "" : "en");
  const [loaded, setLoaded] = useState<ProtectedTranscript | null>(
    empty ? { reference, transcriptText: "" } : null,
  );
  const [draft, setDraft] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [language, setLanguage] = useState<ReferenceTranscript["language"] | "">(initialLanguage);
  const [asr, setAsr] = useState<ReferenceTranscriptionStatus | null>(null);
  const [download, setDownload] = useState(false);
  const [generated, setGenerated] = useState(false);
  const alive = useRef(true), ticket = useRef(0);
  const dirty = !!loaded && (draft !== loaded.transcriptText || language !== initialLanguage);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++ticket.current;
    };
  }, []);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  function publish(value: ProtectedTranscript) {
    setLoaded(value);
    setDraft(value.transcriptText);
    setLanguage(value.reference.transcript?.language ?? initialLanguage);
    setReviewed(false);
    setGenerated(false);
  }
  async function load() {
    const revision = ++ticket.current;
    const value = await loadReferenceTranscript(reference);
    if (!alive.current || revision !== ticket.current) return;
    if (value.reference.transcript?.revision !== reference.transcript?.revision) {
      onStale?.();
      throw Error("The saved words changed. Open the latest transcript to review it.");
    }
    // Reading private text is local to this form. Selecting the voice would close it.
    publish(value);
  }
  async function save(words: string) {
    if (!loaded || !language || (words && !reviewed)) return;
    const revision = ++ticket.current;
    const value = await saveReferenceTranscript(loaded, words, !words || reviewed, language);
    if (alive.current && revision === ticket.current) {
      publish(value);
      onSaved(value.reference);
    }
  }
  return <section aria-label="Protected reference transcript" className="space-y-2 rounded border border-daw-border p-3">
    <p className="text-xs">{reference.transcript?.sha256?`Saved transcript · revision ${reference.transcript.revision} (${reference.transcript.language}).`:`Enter the exact words spoken from ${Number(reference.start.toFixed(3))} to ${Number((reference.start+reference.duration).toFixed(3))} seconds in the recording.`}</p>
    {engine === "qwen3-local" && (
      <p className="text-xs text-daw-text-secondary">
        Qwen3-TTS uses English reference words when available. It uses the audio alone for other languages.
      </p>
    )}
    {engine === "indicf5-local" && (
      <p className="text-xs text-daw-text-secondary">
        IndicF5 needs the exact words in the recording, even when the output language is different.
      </p>
    )}
    {!loaded && <Button disabled={blocked} onClick={() => run(load)}>Load saved reference transcript</Button>}
    {loaded&&<>
      <NativeSelect label="Language spoken in reference" value={language} options={[...(startBlank?[{value:"",label:"Choose the recording language"}]:[]),{value:"en",label:"English"},{value:"hi",label:"Hindi"},{value:"bn",label:"Bengali"}]} disabled={blocked} onChange={v=>{++ticket.current;setLanguage(v as typeof language);setReviewed(false);setGenerated(false);}}/>
      {language&&<Button size="sm" disabled={blocked} onClick={()=>{++ticket.current;setDraft(passages[language]);setReviewed(false);setGenerated(false)}}>Use reading prompt</Button>}
      <Textarea
        label="Reference interval transcript"
        lang={language || undefined}
        value={draft}
        spellCheck={false}
        autoComplete="off"
        maxLength={1000}
        rows={4}
        disabled={blocked}
        onChange={(e) => {
          ++ticket.current;
          setDraft(e.target.value);
          setReviewed(false);
          setGenerated(false);
        }}
        fullWidth
      />
      {language==="en"&&<Button size="sm" disabled={blocked} onClick={()=>run(async()=>{const value=await referenceTranscriptionStatus();if(alive.current)setAsr(value);})}>Check local transcription</Button>}
      {asr&&language==="en"&&<div className="space-y-2 text-xs">
        <p>Whisper tiny.en drafts the English words in this excerpt locally. Check every word against the audio before saving. It can miss words or add extra ones.</p>
        {!asr.available?<p>Local transcription is unavailable on this system. You can still enter the exact words manually.</p>:!asr.runtimeReady?<p>Set up local cloning first to prepare the shared speech environment.</p>:!asr.ready?<>
          <Checkbox label="Download the optional 155 MB English transcription model from Hugging Face" checked={download} disabled={blocked} onChange={e=>setDownload(e.target.checked)}/>
          <Button disabled={blocked||!download} onClick={()=>run(async()=>{const value=await setupReferenceTranscription(download);if(alive.current){setAsr(value);setDownload(false);}})}>Set up local transcription</Button>
          <p>This MIT-licensed model uses the existing speech environment. Your audio and words stay on this computer. You can cancel setup in the task controls.</p>
        </>:<Button disabled={blocked||draft!==loaded.transcriptText} onClick={()=>run(async()=>{const revision=++ticket.current;const words=await transcribeReference(loaded);if(alive.current&&revision===ticket.current){setDraft(words);setReviewed(false);setGenerated(true);}})}>Transcribe reference into draft</Button>}
        {asr.ready&&draft!==loaded.transcriptText&&!generated&&<p>Save or discard your existing draft before transcription.</p>}
        {generated&&<p role="status">Automatic draft loaded for review. Your saved transcript has not changed.</p>}
      </div>}
      <Checkbox label="I checked these words against the exact permitted reference interval" checked={reviewed} disabled={blocked || !draft.trim() || !language || !dirty} onChange={e=>setReviewed(e.target.checked)}/>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={blocked || !language || !reviewed || !draft.trim() || !dirty} onClick={() => run(() => save(draft))}>Save protected transcript</Button>
        {loaded.transcriptText && <Button disabled={blocked || dirty} onClick={() => run(() => save(""))}>Clear saved reference transcript</Button>}
        {dirty && <Button disabled={blocked} onClick={() => publish(loaded)}>Discard transcript draft</Button>}
      </div>
    </>}
    <WorkflowHelp title="Saved transcripts">OpenStudio encrypts the words with the voice reference on this PC. Saving or clearing them affects future requests. Review and save any character bindings that use this voice again. Project Undo does not restore earlier transcript text.</WorkflowHelp>
  </section>;
}

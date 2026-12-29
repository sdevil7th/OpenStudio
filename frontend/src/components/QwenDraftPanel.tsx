import { useEffect, useId, useRef, useState } from "react";
import { openModelSetup } from "../services/aiSetup";
import { editCueDraft } from "../services/cueDrafts";
import { createReviewedTranslation } from "../services/dubbingPreparation";
import { runHubModel, useHubModelStatus } from "../services/hubModels";
import { cancelProductionTask, recheckProductionTask, useProductionJob } from "../services/productionJobs";
import { useDAWStore } from "../store/useDAWStore";
import { primaryLanguage, translationLanguages } from "../utils/cueTranslation";
import { isDialogueLanguage } from "../utils/dialogue";
import type { LyricCue } from "../utils/productionDocument";
import { getProjectActivation } from "../utils/projectLifetime";
import { Button, Checkbox, Input, NativeSelect, Textarea } from "./ui";

type Props = {
  cue: LyricCue;
  blocked: boolean;
  run: (task: () => unknown) => void;
} | {
  onLyrics: (text: string) => void;
  onStyle: (text: string) => void;
};
type Task = "translate" | "rewrite" | "lyrics" | "style";
type Preview = { source?: LyricCue; activation: number; text: string; reviewed: boolean };
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const maxInput = 4000;

// Use a language name in the prompt and keep the original tag for the saved cue.
export function qwenDraftRequest(task: Task, text: string, tag: string) {
  if (task !== "translate") return { task, text };
  let target = tag;
  try {
    const name = languageNames.of(tag);
    if (name && name.length <= 64) target = name;
  } catch {
    // The project's language tags can include codes unknown to this WebView.
  }
  return { task, text, target };
}

function validTarget(cue: LyricCue, target: string) {
  return isDialogueLanguage(target) && primaryLanguage(target) !== "und"
    && primaryLanguage(cue.dialogue?.language ?? "und") !== primaryLanguage(target);
}

// A generated rewrite is just an edit to the dialogue text field. Save cue
// performs validation and records the undoable edit, as with a typed rewrite.
export function applyReviewedQwenCue(preview: Preview, task: "translate" | "rewrite", target: string) {
  const { source, activation, reviewed } = preview;
  const text = preview.text.trim();
  const state = useDAWStore.getState();
  if (activation !== getProjectActivation() || !source || source.translation || source.kind !== "speech"
    || source.id !== state.productionCueId || !state.productionDocument.cues.includes(source)
    || state.cueDrafts.has(source.id) || state.projectTabBusy || state.isProjectLoading || state.projectRestoreError)
    throw new Error("The project or source line changed. Review a new draft for the current line.");
  if (!reviewed || !text || text.length > 8000) throw new Error("Review the Qwen4 draft first.");
  if (task === "rewrite") {
    if (source.text === text) throw new Error("The rewrite is unchanged. Edit the draft before using it.");
    editCueDraft({ ...source, text });
  } else {
    if (!validTarget(source, target)) throw new Error("Choose a different target language.");
    // This is reviewed text, independent of the OPUS and M2M100 draft stores.
    createReviewedTranslation(source.id, source.text, text, target);
  }
}

export function QwenDraftPanel(props: Props) {
  const [opened, setOpened] = useState(false);
  const cue = "cue" in props ? props.cue : undefined;
  return <details className="space-y-2" onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
    <summary>{cue ? "Rewrite or translate this line with Qwen4" : "Draft lyrics or a style with Qwen4"}</summary>
    {opened && <DraftEditor key={getProjectActivation() + "/" + (cue?.id ?? "song")} {...props}/>}
  </details>;
}

function DraftEditor(props: Props) {
  const cue = "cue" in props ? props.cue : undefined;
  const model = useHubModelStatus("qwen4");
  const job = useProductionJob();
  const languages = useId();
  const [task, setTask] = useState<Task>(cue ? "rewrite" : "lyrics");
  const [target, setTarget] = useState(primaryLanguage(cue?.dialogue?.language ?? "") === "en" ? "hi" : "en");
  const [idea, setIdea] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const active = useRef<{ id: string; cancelled: boolean } | null>(null);
  const ownJob = !!pending && job.busy && job.requestId === pending;
  const locked = !!pending || job.busy || ("blocked" in props && props.blocked);
  const text = cue?.text ?? idea;
  const stale = !!preview && (preview.activation !== getProjectActivation() || preview.source !== cue);
  const wrongTarget = !!cue && task === "translate" && !validTarget(cue, target);
  const maxOutput = task === "style" ? 1000 : 8000;
  const cancel = () => {
    if (!active.current) return;
    active.current.cancelled = true;
    const current = useProductionJob.getState();
    if (current.busy && current.requestId === active.current.id) void cancelProductionTask();
  };
  useEffect(() => () => { cancel(); active.current = null; }, []);

  async function generate() {
    if (active.current || useProductionJob.getState().busy || locked || preview || !model.ready) return;
    setMessage("");
    setError("");
    const activation = getProjectActivation();
    const request = { id: "", cancelled: false };
    active.current = request;
    try {
      const result = runHubModel("qwen4", qwenDraftRequest(task, text, target));
      request.id = useProductionJob.getState().requestId;
      setPending(request.id);
      const reply = await result;
      if (request.cancelled || activation !== getProjectActivation()) return;
      if (typeof reply.text !== "string" || !reply.text.trim()) throw new Error("Qwen4 returned an empty draft.");
      setPreview({ source: cue, activation, text: reply.text.trim(), reviewed: false });
    } catch (reason) {
      if (!request.cancelled) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (active.current === request) {
        if (request.cancelled) setMessage("Draft cancelled.");
        active.current = null;
        setPending("");
      }
    }
  }

  async function copy() {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview.text);
      setMessage("Draft copied.");
    } catch {
      output.current?.focus();
      output.current?.select();
      setMessage("Text selected. Use your usual Copy shortcut.");
    }
  }

  function apply() {
    if (!preview?.reviewed || stale || locked || preview.activation !== getProjectActivation()) return;
    if ("cue" in props) {
      if (task === "rewrite" || task === "translate")
        props.run(() => applyReviewedQwenCue(preview, task, target));
    } else {
      if (task === "lyrics") props.onLyrics(preview.text.trim());
      else if (task === "style") props.onStyle(preview.text.trim());
      setPreview(undefined);
      setMessage(task === "lyrics" ? "Added to Lyrics." : "Added to Style.");
    }
  }

  return <div className="space-y-2 text-xs">
    <p>{cue ? "Qwen4 uses your saved line. Review the result before changing the script."
      : "Describe the song in your own words. Review the draft before replacing the corresponding field."}</p>
    <NativeSelect label="Qwen4 task" value={task} disabled={locked || !!preview}
      options={cue ? [{ value:"rewrite", label:"Rewrite this line" }, { value:"translate", label:"Translate this line" }]
        : [{ value:"lyrics", label:"Write lyrics" }, { value:"style", label:"Describe a musical style" }]}
      onChange={value => { setTask(value as Task); setMessage(""); setError(""); }}/>
    {cue ? <p className="whitespace-pre-wrap rounded bg-daw-dark p-2">{cue.text}</p>
      : <Textarea label="Song idea" value={idea} maxLength={maxInput} disabled={locked || !!preview} fullWidth
          placeholder="A quiet train ride home, with acoustic guitar and soft drums" onChange={e => setIdea(e.target.value)}/>}
    {task === "translate" && <>
      <Input label="Qwen4 target language code" list={languages} value={target} disabled={locked || !!preview}
        maxLength={40} onChange={e => setTarget(e.target.value.trim().toLowerCase())}/>
      <datalist id={languages}>{translationLanguages.map(tag =>
        <option key={tag} value={tag}>{languageNames.of(tag)}</option>)}</datalist>
      {wrongTarget && <p>Enter a different language code, such as hi for Hindi or bn for Bengali.</p>}
    </>}
    {text.length > maxInput && <p>Shorten the source to {maxInput} characters before drafting.</p>}
    {!preview && (model.checking ? <p role="status">Checking Qwen4…</p> : model.ready
      ? <Button disabled={locked || wrongTarget || !text.trim() || text.length > maxInput}
          onClick={() => void generate()}>Generate Qwen4 draft</Button>
      : <Button disabled={locked} onClick={() => openModelSetup("qwen4")}>Set up Qwen4 in AI Tools</Button>)}
    {ownJob && <div className="flex flex-wrap items-center gap-2">
      <span role="status">{job.phase} · A local draft can take several minutes.</span>
      <Button onClick={cancel}>Cancel draft</Button>
      {job.error && <Button onClick={() => void recheckProductionTask()}>Recheck draft</Button>}
    </div>}
    {preview && <>
      <Textarea ref={output} label="Qwen4 draft" value={preview.text} rows={5} fullWidth readOnly={stale}
        maxLength={maxOutput} onChange={e => {
          setPreview({ ...preview, text: e.target.value, reviewed: false });
          setMessage("");
        }}/>
      {stale && <p role="alert">The source changed. Copy any text you need, then discard this draft.</p>}
      {preview.text.length > maxOutput && <p>Shorten the draft to {maxOutput} characters before using it.</p>}
      <Checkbox label="I reviewed the Qwen4 draft" checked={preview.reviewed}
        disabled={stale || locked || !preview.text.trim() || preview.text.length > maxOutput}
        onChange={e => setPreview({ ...preview, reviewed: e.target.checked })}/>
      {task === "rewrite" && <p>Use the rewrite in Dialogue text, then choose Save cue to keep it.</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void copy()}>Copy draft</Button>
        <Button variant="primary" disabled={locked || stale || !preview.reviewed || wrongTarget} onClick={apply}>
          {task === "rewrite" ? "Use rewrite" : task === "translate" ? "Create translated alternative"
            : task === "lyrics" ? "Use lyrics" : "Use style"}
        </Button>
        <Button onClick={() => { setPreview(undefined); setMessage(""); }}>Discard Qwen4 draft</Button>
      </div>
    </>}
    {message && <p role="status">{message}</p>}
    {(error || model.error || (ownJob && job.error)) && <p role="alert">{error || model.error || job.error}</p>}
  </div>;
}

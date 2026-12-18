import { useEffect, useRef, useState } from "react";
import { ChevronDown, Music2 } from "lucide-react";
import { type AIWorkflow, type AIWorkflowParam } from "../data/aiWorkflows";
import { FLASH_TEXT_LIMIT, flashSongTextLength } from "../utils/aceFlashSong";
import { ArrangementGenerationControls, type useArrangementGenerationPreview } from "./ArrangementGenerationControls";
import { Button, Checkbox, Input, Select, Textarea } from "./ui";

type Props = {
  workflow: AIWorkflow;
  params: Record<string, unknown>;
  arrangement: ReturnType<typeof useArrangementGenerationPreview>;
  onChange: (params: Record<string, unknown>) => void;
  onBeginEdit?: () => void;
  onCommitEdit?: () => void;
};

const languages = new Intl.DisplayNames(["en"], { type: "language" });

function SongNumberField({ param, value, placeholder, unit, onValue, onFocus, onBlur }: {
  param: AIWorkflowParam; value: number; placeholder: string; unit?: string;
  onValue: (value: number) => void; onFocus: () => void; onBlur: () => void;
}) {
  // Keep intermediate text local while store normalization clamps live values.
  // Clearing duration must leave an empty field for the next typed digit.
  const [draft, setDraft] = useState<string>();
  const automatic = (param.key === "bpm" || param.key === "seed") && value === param.default;
  return <Input label={param.label} type="number" min={param.min} max={param.max} step={param.key === "seed" ? 1 : "any"}
    value={draft ?? (automatic ? "" : value)} unit={unit} placeholder={placeholder} fullWidth
    onChange={event => {
      setDraft(event.target.value);
      onValue(event.target.value === "" ? Number(param.default) : event.target.valueAsNumber);
    }}
    onFocus={onFocus} onBlur={() => { setDraft(undefined); onBlur(); }}
    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

export function AceFlashSongEditor({ workflow, params, arrangement, onChange, onBeginEdit, onCommitEdit }: Props) {
  const lyricsRef = useRef<HTMLTextAreaElement>(null);
  const commit = useRef<(() => void) | undefined>(undefined);
  const finish = () => {
    commit.current?.();
    commit.current = undefined;
  };
  useEffect(() => () => finish(), []);
  const edit = {
    onFocus: () => { onBeginEdit?.(); commit.current = onCommitEdit; },
    onBlur: finish,
  };
  const change = (key: string, value: unknown) => onChange({ ...params, [key]: value });
  const vocal = workflow.id === "lyrics-style";
  const hasScore = !!String(params.score).trim();
  const count = flashSongTextLength(arrangement.params);
  const numberField = (key: string, placeholder: string, unit?: string) => {
    const param = workflow.params.find(item => item.key === key)!;
    return <SongNumberField key={key} param={param} value={Number(params[key])} placeholder={placeholder}
      unit={unit} onValue={value => change(key, value)} {...edit} />;
  };
  const select = (key: string) => {
    const param = workflow.params.find(item => item.key === key)!;
    const options = (param.options ?? []).map(value => ({
      value, label: value === "auto" ? "Auto" : key === "language" ? languages.of(value) ?? value : value,
    }));
    if (key === "language") options.sort((a, b) => a.value === "auto" ? -1 : b.value === "auto" ? 1 : a.label.localeCompare(b.label));
    return <Select label={param.label} value={String(params[key])} options={options}
      onChange={value => change(key, value)} fullWidth />;
  };
  const insertHeading = (heading: string) => {
    const box = lyricsRef.current;
    if (!box) return;
    const start = box.selectionStart;
    const before = box.value.slice(0, start);
    const prefix = before && !before.endsWith("\n") ? "\n" : "";
    const next = before + prefix + "[" + heading + "]\n";
    change("lyrics", next + box.value.slice(start));
    requestAnimationFrame(() => {
      if (box === lyricsRef.current) {
        box.focus();
        box.setSelectionRange(next.length, next.length);
      }
    });
  };

  return <div className="grid min-w-0 items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(17rem,0.75fr)]"
    data-qa="ace-flash-editor">
    <div className="min-w-0 space-y-3">
      <Textarea label="Song description" value={String(params.prompt)} onChange={e => change("prompt", e.target.value)}
        rows={4} required fullWidth {...edit}
        placeholder={vocal ? "Intimate pop ballad, airy lead vocal, warm strings and a soaring chorus"
          : workflow.params.find(p => p.key === "prompt")?.placeholder} />
      {vocal && <>
        <Textarea ref={lyricsRef} label="Lyrics" value={String(params.lyrics)} onChange={e => change("lyrics", e.target.value)}
          rows={7} required fullWidth {...edit} placeholder={"[Verse]\nWrite your first line here…\n\n[Chorus]\n"} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Insert a section heading into the lyrics">
          {["Verse", "Chorus", "Bridge", "Outro"].map(heading =>
            <Button size="sm" key={heading} onClick={() => insertHeading(heading)}
              aria-label={"Insert " + heading + " heading"}>+ {heading}</Button>)}
        </div>
        {params.language === "hi" && <p className="text-xs leading-5 text-daw-text-secondary">
          If words sound unclear, keep Hindi selected and try Latin letters, such as “nadee ke us paar”. For skipped sections, try composing a score under Melody &amp; chords.
        </p>}
        {Number(arrangement.params.duration) < 20 && <p className="text-xs leading-5 text-daw-text-secondary">
          A short take may contain only the intro. Ask for singing from the first beat or allow more time.
        </p>}
      </>}
      <p className="text-xs text-daw-text-secondary tabular-nums">
        {count.toLocaleString()} / {FLASH_TEXT_LIMIT.toLocaleString()} characters{params.useArrangementContext ? " including arrangement guidance" : ""}
      </p>
      <details className="rounded-md border border-daw-border-light bg-daw-darker/30 p-3" open={hasScore || !!params.abc || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-daw-text">
          <Music2 aria-hidden size={15} />
          Melody &amp; chords
          <span className="ml-auto text-xs text-daw-text-secondary">{hasScore ? "Your score" : params.abc ? "Compose first" : "Optional"}</span>
          <ChevronDown aria-hidden size={15} />
        </summary>
        <div className="mt-3 space-y-3">
          {!hasScore && <Checkbox label="Compose a score before rendering" checked={!!params.abc}
            onChange={event => change("abc", event.target.checked)} />}
          <Textarea label="ABC notation" fullWidth rows={5} spellCheck={false} textareaClassName="font-mono"
            placeholder={"X:1\nM:4/4\nL:1/4\nK:C\nC D E G |"} value={String(params.score)} {...edit}
            onChange={e => change("score", e.target.value)}
            helperText="Paste a score to use its tempo, key and meter. End the final bar with |." />
          {hasScore && <Select label="Transpose score" fullWidth value={Number(params.scoreSemitones)}
            onChange={value => change("scoreSemitones", value)}
            options={Array.from({length: 25}, (_, i) => ({
              value: i - 12, label: i === 12 ? "Original key" : (i > 12 ? "+" : "") + (i - 12) + (Math.abs(i - 12) === 1 ? " semitone" : " semitones"),
            }))} />}
        </div>
      </details>
    </div>
    <div className="min-w-0 space-y-3">
      <div className="space-y-3 rounded-md border border-daw-border-light bg-daw-darker/30 p-3">
        <div className="grid min-w-0 grid-cols-2 gap-3">
          {arrangement.context?.bounded
            ? <div className="text-sm text-daw-text-secondary">Target length<p className="mt-2 text-daw-text">{Number(arrangement.params.duration).toFixed(2)} s</p></div>
            : numberField("duration", "30", "s")}
          {vocal && select("language")}
          {!hasScore && !params.useArrangementContext && <>
            {numberField("bpm", "Auto", "BPM")}
            {select("keyscale")}
            {select("timesignature")}
          </>}
          {numberField("seed", "Random")}
        </div>
        <p className="text-xs leading-5 text-daw-text-secondary">
          {hasScore ? "The supplied score sets musical direction. " : params.useArrangementContext
            ? "Tempo, key and meter come from the arrangement. " : "Leave the tempo blank for automatic timing. "}
          A blank seed gives a new take each time.
        </p>
      </div>
      <ArrangementGenerationControls params={params} preview={arrangement} onChange={onChange} disabled={false} />
    </div>
  </div>;
}

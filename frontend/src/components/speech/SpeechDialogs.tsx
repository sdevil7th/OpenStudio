import { useEffect, useRef, useState } from "react";
import { Play, Square, ChevronDown, Plus, Trash2 } from "lucide-react";
import {
  productionLibrary,
  cancelProductionTask,
  recheckProductionTask,
  useProductionJob,
} from "../../services/productionJobs";
import { Button, Input, Modal } from "../ui";
import { VoiceReferenceEnrollment } from "../VoiceReferenceEnrollment";
import { ReferenceTranscriptEditor } from "../ReferenceTranscriptEditor";
import { StockVoiceSetup } from "../StockVoiceSetup";
import { CloneEngineSetup } from "../CloneEngineSetup";
import { useDAWStore } from "../../store/useDAWStore";
import { cloneEngines, needsReferenceWords } from "../../utils/cloneLanguages";
import type { CloneReference } from "../../utils/speechSynthesis";
import { deleteCloningReference, type VoiceDeletionTarget } from "../../services/speechSynthesis";
import { editProductionDocument } from "../../services/productionWorkflows";
import { documentNow } from "./narration";
import { languageName, stock, type Choice, type resolveChoice, type useVoiceChoices } from "./voiceChoices";
import type { Excerpt } from "./SpeechPlayer";

export function Pick({
  label,
  value,
  options,
  change,
  disabled = false,
  caption,
  className = "",
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (value: string) => void;
  disabled?: boolean;
  caption?: string;
  className?: string;
}) {
  return (
    <label title={label} className={"pick " + className}>
      <span>{caption ?? options.find((o) => o[0] === value)?.[1] ?? label}</span>
      <ChevronDown />
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => change(e.target.value)}>
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
const titles = {
  add: "Add my voice",
  voices: "Voice library",
  words: "Review reference words",
  models: "Local models",
  pronounce: "Pronunciation",
};
export type Sheet = keyof typeof titles;
export type Run = (action: () => Promise<unknown> | unknown) => void;
export interface ClipIntent {
  audio?: Excerpt;
  problem?: string;
  valid?: () => boolean;
}
export function SpeechDialog({
  sheet,
  show,
  choice,
  choose,
  catalogue,
  blocked,
  run,
  clip,
  error,
  lineId,
  characterId,
  text,
}: {
  lineId?: string;
  characterId?: string;
  text: string;
  sheet: Sheet;
  show: (v: Sheet | null) => void;
  choice: ReturnType<typeof resolveChoice>;
  choose: (v: Choice) => void;
  catalogue: ReturnType<typeof useVoiceChoices>;
  blocked: boolean;
  run: Run;
  clip?: ClipIntent;
  error: string;
}) {
  const { tag, provider, ref, status, list, compatible } = choice;
  const phase = useProductionJob((s) => (s.busy ? s.phase || "Working…" : ""));
  const { refs, statuses, issues, refresh, warning } = catalogue;
  const [unsaved, setUnsaved] = useState(false),
    [confirmClose, setConfirmClose] = useState(false);
  useEffect(() => {
    setConfirmClose(false);
    if (sheet !== "add" && sheet !== "words") setUnsaved(false);
  }, [sheet]);
  const [renaming, setRenaming] = useState(""),
    [name, setName] = useState("");
  const [replacing, setReplacing] = useState<CloneReference>();
  const [audition, setAudition] = useState("");
  const player = useRef<{ session: string; timer?: ReturnType<typeof setTimeout> } | undefined>(undefined);
  async function stopVoice() {
    const current = player.current;
    if (!current) return;
    player.current = undefined;
    clearTimeout(current.timer);
    setAudition("");
    await productionLibrary("voiceMicDiscard", { session: current.session });
  }
  const alive = useRef(false);
  useEffect(() => {
    alive.current = sheet === "voices" || sheet === "words";
    return () => {
      alive.current = false;
      void stopVoice().catch(() => undefined);
    };
  }, [sheet]);
  async function playVoice(voice: CloneReference) {
    await stopVoice();
    if (!alive.current || audition === voice.id) return;
    const session = crypto.randomUUID();
    player.current = { session };
    setAudition(voice.id);
    try {
      await productionLibrary("voiceMicAudition", {
        session,
        referenceId: voice.id,
        referenceHash: voice.sha256,
      });
      if (player.current?.session === session)
        player.current.timer = setTimeout(
          () => void stopVoice().catch(() => undefined),
          Math.ceil(voice.duration * 1000) + 200,
        );
    } catch (e) {
      if (player.current?.session === session) {
        player.current = undefined;
        setAudition("");
        throw e;
      }
    }
  }
  const [query, setQuery] = useState(""),
    [remove, setRemove] = useState<VoiceDeletionTarget>();
  const [scope, setScope] = useState("project"),
    [occurrence, setOccurrence] = useState("1");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const entries = useDAWStore((s) => s.productionDocument.speechPreparation?.dictionary) ?? [];
  const model = provider === stock ? compatible.find((p) => statuses[p]?.ready) || compatible[0] : provider;
  function selectReference(r: CloneReference, saved = false) {
    if (saved) void refresh();
    const engine =
      provider !== stock
        ? provider
        : compatible.find((p) => statuses[p]?.ready && !needsReferenceWords(p, r)) || model;
    if (!engine) return;
    choose({ tag, provider: engine, id: r.id });
    show(needsReferenceWords(engine, r) ? "words" : !statuses[engine]?.ready ? "models" : null);
  }
  function update(dictionary: typeof entries) {
    editProductionDocument(
      { ...documentNow(), speechPreparation: { version: 1, dictionary } },
      "Change speech pronunciation",
    );
    setFrom("");
    setTo("");
  }
  const matches = (s: string) => s.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  return (
    <Modal
      isOpen
      title={titles[sheet]}
      size="lg"
      onClose={() => {
        if ((sheet === "add" || sheet === "words") && unsaved) {
          if (!blocked) setConfirmClose((v) => !v);
        } else show(null);
      }}
      closeOnOverlayClick={sheet !== "add"}
    >
      <div className="space-y-3 text-sm text-daw-text">
        {phase && (
          <div className="flex flex-wrap items-center gap-2">
            <span role="status">{phase}</span>
            <Button size="sm" onClick={() => void recheckProductionTask()}>
              Recheck
            </Button>
            <Button size="sm" onClick={() => void cancelProductionTask()}>
              Cancel task
            </Button>
          </div>
        )}
        {error && (
          <p className="break-words text-red-300" role="alert">
            {error}
          </p>
        )}
        {confirmClose && unsaved && (
          <div
            role="alert"
            className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded border border-daw-border bg-daw-panel p-3"
          >
            <span className="mr-auto">
              {sheet === "words" ? "Discard your transcript changes?" : "Discard the unsaved excerpt?"}
            </span>
            <Button onClick={() => setConfirmClose(false)}>Keep editing</Button>
            <Button variant="danger" disabled={blocked} onClick={() => show(null)}>
              Discard
            </Button>
          </div>
        )}
        {sheet === "add" && (
          <>
            {clip?.problem && (
              <p role="alert" className="text-amber-300">
                {clip.problem}
              </p>
            )}
            {replacing && (
              <p>Record a replacement for {replacing.label}. You can keep both voices after saving.</p>
            )}
            <VoiceReferenceEnrollment
              guided
              onDirty={setUnsaved}
              wordPolicy={model === "indicf5-local" ? "required" : model === "qwen3-local" ? "optional" : "none"}
              excerpt={clip?.audio}
              validateExcerpt={clip?.valid}
              language={tag}
              blocked={blocked}
              run={run}
              onSaved={(r, transcriptFailed) => {
                if (transcriptFailed && model) {
                  void refresh();
                  choose({ tag, provider: model, id: r.id });
                  show("words");
                } else if (replacing && model && !needsReferenceWords(model, r)) {
                  void refresh();
                  choose({ tag, provider: model, id: r.id });
                  setRemove(replacing);
                  show("voices");
                } else selectReference(r, true);
              }}
            />
          </>
        )}
        {sheet === "words" &&
          (ref ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  size="sm"
                  disabled={blocked}
                  aria-label={(audition === ref.id ? "Stop " : "Listen to ") + ref.label}
                  icon={audition === ref.id ? <Square size={14} /> : <Play size={14} />}
                  onClick={() => run(() => playVoice(ref))}
                >
                  {audition === ref.id ? "Stop" : "Listen"}
                </Button>
                <strong className="min-w-0 break-words">{ref.label}</strong>
                <span className="text-xs text-daw-text-secondary">{ref.duration.toFixed(2)} s</span>
              </div>
              <ReferenceTranscriptEditor
                key={ref.id}
                reference={ref}
                blocked={blocked}
                run={run}
                startBlank={!ref.transcript?.sha256}
                onDirty={setUnsaved}
                onStale={refresh}
                engine={model}
                onSaved={(r) => selectReference(r, true)}
              />
            </>
          ) : (
            <p>Loading voice reference…</p>
          ))}
        {sheet === "models" && (
          <>
            <p>Local voices for {languageName(tag)}. Setup runs only when you choose to install.</p>
            <StockVoiceSetup catalog={catalogue.stockCatalog} blocked={blocked} run={run} refresh={refresh}/>
            {compatible.map((p) => (
              <Button
                key={p}
                disabled={blocked}
                variant={model === p ? "primary" : "default"}
                onClick={() => choose({ tag, provider: p, id: ref?.id })}
              >
                {cloneEngines[p].name} ·{" "}
                {statuses[p]?.ready ? "Ready" : statuses[p]?.available === false ? "Unavailable" : "Setup"}
              </Button>
            ))}
            {model && statuses[model] && (
              <CloneEngineSetup
                key={[model,statuses[model].installed,statuses[model].ready,statuses[model].installPath].join(":")}
                provider={model}
                blocked={blocked}
                status={statuses[model]}
                run={run}
                onSetup={refresh}
              />
            )}
            {model === provider && status?.ready && (
              <Button variant="primary" onClick={() => show(ref ? null : "voices")}>
                {ref ? "Done" : "Choose voice"}
              </Button>
            )}
          </>
        )}
        {sheet === "voices" && (
          <>
            <div className="flex items-end gap-3">
              <Input
                fullWidth
                label={"Search voices · " + languageName(tag)}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button
                disabled={blocked || !model || statuses[model]?.available === false}
                icon={<Plus size={14} />}
                onClick={() => {
                  setReplacing(undefined);
                  setRemove(undefined);
                  show("add");
                }}
              >
                Add my voice
              </Button>
            </div>
            {warning && <p className="break-words text-amber-300">{warning}</p>}
            {!!model && <strong className="block text-xs text-daw-text-secondary">My voices</strong>}
            {!!model &&
              refs
                .filter((r) => matches(r.label))
                .map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center gap-2 rounded-md border border-daw-border p-3"
                  >
                    <Button
                      size="sm"
                      disabled={blocked}
                      aria-label={(audition === r.id ? "Stop " : "Listen to ") + r.label}
                      onClick={() => run(() => playVoice(r))}
                    >
                      {audition === r.id ? <Square size={14} /> : <Play size={14} />}
                    </Button>
                    <button
                      className="flex min-w-32 flex-1 items-center gap-3 text-left"
                      onClick={() => selectReference(r)}
                    >
                      <span className="break-words">
                        {r.label}
                        <small className="block text-daw-text-secondary">
                          {r.duration.toFixed(1)} s ·{" "}
                          {r.transcript?.language ? languageName(r.transcript.language) + " · " : ""}
                          {r.rights === "self"
                            ? "My voice"
                            : r.rights === "designed"
                              ? "Designed"
                              : "Permission recorded"}{" "}
                          · {r.scope}
                        </small>
                      </span>
                    </button>
                    <Button
                      size="sm"
                      onClick={() => {
                        choose({ tag, provider: model, id: r.id });
                        show("words");
                      }}
                    >
                      Words
                    </Button>
                    <Button
                      aria-label={"Edit " + r.label}
                      disabled={blocked}
                      size="sm"
                      onClick={() => {
                        setName(r.label);
                        setRenaming(renaming === r.id ? "" : r.id);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      aria-label={"Delete " + r.label}
                      disabled={blocked}
                      size="sm"
                      onClick={() => {
                        setReplacing(undefined);
                        setRemove(r);
                        void stopVoice().catch(() => undefined);
                      }}
                    >
                      <Trash2 size={14} />
                    </Button>
                    {renaming === r.id && (
                      <div className="flex w-full flex-wrap items-end gap-2">
                        <Input
                          label="Voice name"
                          maxLength={200}
                          disabled={blocked}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <Button
                          size="sm"
                          disabled={blocked || !name.trim() || name.trim() === r.label}
                          onClick={() =>
                            run(async () => {
                              await productionLibrary("speechCloneRename", {
                                referenceId: r.id,
                                referenceHash: r.sha256,
                                previousLabel: r.label,
                                label: name.trim(),
                              });
                              setRenaming("");
                              setQuery("");
                              await refresh();
                            })
                          }
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          disabled={blocked}
                          onClick={() => {
                            setRemove(undefined);
                            setReplacing(r);
                            show("add");
                          }}
                        >
                          Replace recording
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
            {issues.map((issue) => (
              <div key={issue.id} className="space-y-2 text-xs">
                <p role="alert">{issue.error} ({issue.id.slice(0, 8)})</p>
                {issue.damagedHash && <Button disabled={blocked} onClick={() => setRemove(issue)}>
                  Delete unreadable voice {issue.id.slice(0, 8)}
                </Button>}
              </div>
            ))}
            {remove && (refs.some(r => r.id === remove.id) || issues.some(i => i.id === remove.id && i.damagedHash)) && (
              <div
                role="alert"
                className="sticky bottom-0 z-10 space-y-2 rounded border border-daw-border bg-daw-panel p-3"
              >
                <p>
                  {replacing?.id === remove.id ? "Replacement saved. " : ""}Delete{" "}
                  {"label" in remove ? remove.label : "unreadable voice"} ({remove.id.slice(0, 8)}) and its words from this
                  computer? Existing clips stay in the project.
                </p>
                <Button
                  disabled={blocked}
                  onClick={() => {
                    setRemove(undefined);
                    setReplacing(undefined);
                  }}
                >
                  {replacing?.id === remove.id ? "Keep both" : "Keep voice"}
                </Button>
                <Button
                  variant="danger"
                  disabled={blocked}
                  onClick={() =>
                    run(async () => {
                      await stopVoice();
                      await deleteCloningReference(remove, true);
                      setReplacing(undefined);
                      setRemove(undefined);
                      await refresh();
                    })
                  }
                >
                  Delete permanently
                </Button>
              </div>
            )}
            {!catalogue.voices.length && <StockVoiceSetup catalog={catalogue.stockCatalog} blocked={blocked} run={run} refresh={refresh}/>}
            {!!list.length && <strong className="block text-xs text-daw-text-secondary">Stock voices</strong>}
            {list
              .filter((v) => matches(v.name))
              .map((v) => (
                <button
                  key={v.id}
                  className="block w-full rounded-md border border-daw-border p-3 text-left hover:border-daw-accent"
                  onClick={() => {
                    choose({ tag, provider: stock, id: v.id });
                    show(null);
                  }}
                >
                  {v.name} · {v.language}
                </button>
              ))}
            {!list.some((v) => matches(v.name)) && (!model || !refs.some((r) => matches(r.label))) && (
              <p>
                No matching voices. {model ? "Record your voice or import a WAV." : "Choose another language."}
              </p>
            )}
          </>
        )}
        {sheet === "pronounce" && (
          <>
            <p>{languageName(tag)} · Exact matches change spoken words and leave captions intact.</p>
            <label className="block">
              Apply to
              <select
                className="ml-3 rounded border border-daw-border bg-daw-dark p-2"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="project">Project</option>
                {characterId && <option value="character">This character</option>}
                {lineId && (
                  <>
                    <option value="line">This line</option>
                    <option value="occurrence">One occurrence in this line</option>
                  </>
                )}
              </select>
            </label>
            {entries.map(
              (entry) =>
                entry.language === tag &&
                (!entry.characterId || entry.characterId === characterId) &&
                (!entry.lineId || entry.lineId === lineId) && (
                  <div className="flex items-center justify-between gap-2" key={JSON.stringify(entry)}>
                    <span>
                      {entry.from} → {entry.to} ·{" "}
                      {entry.characterId
                        ? "Character"
                        : entry.occurrence
                          ? "Occurrence " + entry.occurrence
                          : entry.lineId
                            ? "Line"
                            : "Project"}
                    </span>
                    <Button
                      size="sm"
                      disabled={blocked}
                      onClick={() => run(() => update(entries.filter((v) => v !== entry)))}
                    >
                      Remove
                    </Button>
                  </div>
                ),
            )}
            <Input
              label="Written as"
              value={from}
              maxLength={80}
              onChange={(e) => setFrom(e.target.value)}
              fullWidth
            />
            {scope === "occurrence" && (
              <Input
                label="Occurrence number"
                type="number"
                min={1}
                max={1000}
                value={occurrence}
                onChange={(e) => setOccurrence(e.target.value)}
              />
            )}
            <Input
              label="Spoken as"
              value={to}
              maxLength={120}
              onChange={(e) => setTo(e.target.value)}
              fullWidth
            />
            <Button
              variant="primary"
              disabled={blocked || !from.trim() || !to.trim()}
              onClick={() =>
                run(() => {
                  if (
                    scope === "occurrence" &&
                    (!Number.isInteger(+occurrence) ||
                      +occurrence < 1 ||
                      text.split(from.trim()).length <= +occurrence)
                  )
                    throw Error("Choose an occurrence present in the saved line.");
                  const item = {
                    language: tag,
                    from: from.trim(),
                    to: to.trim(),
                    lineId: scope === "line" || scope === "occurrence" ? lineId : undefined,
                    characterId: scope === "character" ? characterId : undefined,
                    occurrence: scope === "occurrence" ? +occurrence : undefined,
                  };
                  update([
                    ...entries.filter(
                      (e) =>
                        e.from !== item.from ||
                        e.language !== tag ||
                        e.lineId !== item.lineId ||
                        e.characterId !== item.characterId ||
                        e.occurrence !== item.occurrence,
                    ),
                    item,
                  ]);
                })
              }
            >
              Save pronunciation
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

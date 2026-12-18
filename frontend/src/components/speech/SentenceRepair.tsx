import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, Modal, NativeSelect, Textarea } from "../ui";
import { getProjectActivation } from "../../utils/projectLifetime";
import type { SpeechResult } from "../../utils/speechSynthesis";
import { parseSpeechResult } from "../../utils/speechSynthesis";
import { cancelProductionTask, runProductionTask, useProductionJob } from "../../services/productionJobs";
import { documentNow, splitScript } from "./narration";
import { SpeechPlayer } from "./SpeechPlayer";
import type { Run } from "./SpeechDialogs";

export function sentenceRanges(text: string) {
  let offset = 0;
  return splitScript(text, 1000, true).map((sentence) => {
    const start = text.indexOf(sentence, offset);
    offset = start + sentence.length;
    return { sentence, prefix: text.slice(0, start), suffix: text.slice(offset) };
  });
}

export function SentenceRepair({
  reading,
  generate,
  close,
  apply,
  blocked,
  run,
  error,
  limit,
}: {
  reading: SpeechResult;
  generate: (words: string) => Promise<SpeechResult>;
  close: () => void;
  apply: (value: SpeechResult) => void;
  blocked: boolean;
  run: Run;
  error: string;
  limit: number;
}) {
  const { sampleRate, duration, filePath, text } = reading;
  const choices = sentenceRanges(text);
  const [position, setPosition] = useState(0);
  const [index, select] = useState(0);
  const { prefix, suffix, sentence } = choices[index];
  const [words, edit] = useState(sentence);
  const [start, setStart] = useState("0"),
    [end, setEnd] = useState("");
  const [checked, confirm] = useState(false),
    [candidate, keep] = useState<SpeechResult>();
  const [view, setView] = useState<"source" | "excerpt" | "result">("source");
  const [owner] = useState(() => ({ document: documentNow(), activation: getProjectActivation() }));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const phase = useProductionJob((j) => (j.busy ? j.phase : ""));
  const count = Math.round(duration * sampleRate);
  const first = prefix ? Math.round(+start * sampleRate) : 0,
    last = suffix ? Math.round(+end * sampleRate) : count;
  const valid = (!prefix || (!!start && first > 0)) && (!suffix || (!!end && last < count)) && first < last;
  const updated = prefix + words.trim() + suffix;
  const original = { path: filePath, start: 0, duration, sampleRate };
  const audio =
    view === "result" && candidate
      ? { ...original, path: candidate.filePath, duration: candidate.duration }
      : view === "excerpt" && valid
        ? { ...original, start: first / sampleRate, duration: (last - first) / sampleRate, bounded: true }
        : original;
  function reset() {
    confirm(false);
    keep(undefined);
    setView("source");
  }
  function verify() {
    if (!mounted.current || owner.activation !== getProjectActivation() || owner.document !== documentNow())
      throw Error("The script changed. Reopen the paragraph to continue.");
  }
  async function render() {
    verify();
    const patch = await generate(words.trim());
    verify();
    const identity = {
      sourceRequestId: reading.requestId,
      sourceSha256: reading.sha256,
      replacementId: patch.requestId,
      replacementSha256: patch.sha256,
      firstSample: first,
      lastSample: last,
    };
    const result = parseSpeechResult(
      (await runProductionTask("speechRepair", { projectId: reading.projectId, ...identity, prefix, suffix }))
        .job,
    );
    verify();
    if (
      result.projectId !== reading.projectId ||
      result.narration?.paragraphId !== reading.narration?.paragraphId ||
      result.text !== updated ||
      result.voiceId !== reading.voiceId ||
      result.provider !== reading.provider ||
      result.sampleRate !== sampleRate ||
      !result.repair ||
      Object.entries(identity).some(([k, v]) => result.repair![k as keyof typeof identity] !== v)
    )
      throw Error("The new take did not match the selected sentence.");
    keep(result);
    setView("result");
  }
  return (
    <Modal
      isOpen
      size="lg"
      title="Replace a sentence"
      onClose={() => {
        if (!blocked) close();
      }}
      closeOnOverlayClick={false}
    >
      <div className="space-y-3 text-sm">
        <p>Listen for pauses and mark the sentence in the original. Only that interval will be regenerated.</p>
        <NativeSelect
          label="Sentence"
          value={String(index)}
          fullWidth
          disabled={blocked}
          options={choices.map((c, i) => ({ value: String(i), label: i + 1 + " · " + c.sentence }))}
          onChange={(v) => {
            select(+v);
            edit(choices[+v].sentence);
            setStart("");
            setEnd("");
            reset();
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant={view === "source" ? "primary" : "default"}
            aria-pressed={view === "source"}
            onClick={() => setView("source")}
          >
            Original · {duration.toFixed(3)} s
          </Button>
          <Button
            variant={view === "excerpt" ? "primary" : "default"}
            aria-pressed={view === "excerpt"}
            disabled={!valid}
            onClick={() => setView("excerpt")}
          >
            Selected interval
          </Button>
          {candidate && (
            <Button
              variant={view === "result" ? "primary" : "default"}
              aria-pressed={view === "result"}
              onClick={() => setView("result")}
            >
              New paragraph
            </Button>
          )}
        </div>
        <div className="speech-surface" style={{ height: "auto" }}>
          <SpeechPlayer
            key={view}
            audio={audio}
            onPosition={setPosition}
            interval={view === "source" && valid ? [first / sampleRate, last / sampleRate] : undefined}
          />
        </div>
        {view === "source" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto text-xs text-daw-text-secondary">
              Click the waveform to listen from a position.
            </span>
            {prefix && (
              <Button
                size="sm"
                disabled={blocked || position <= 0 || position >= duration}
                onClick={() => {
                  setStart(position.toFixed(3));
                  reset();
                }}
              >
                Mark start
              </Button>
            )}
            {suffix && (
              <Button
                size="sm"
                disabled={blocked || position <= 0 || position >= duration}
                onClick={() => {
                  setEnd(position.toFixed(3));
                  reset();
                }}
              >
                Mark end
              </Button>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Sentence start (s)"
            type="number"
            min={0}
            max={duration}
            step=".001"
            value={prefix ? start : "0"}
            disabled={blocked || !prefix}
            onChange={(e) => {
              setStart(e.target.value);
              reset();
            }}
          />
          <Input
            label="Sentence end (s)"
            type="number"
            min={0}
            max={duration}
            step=".001"
            value={suffix ? end : String(duration)}
            disabled={blocked || !suffix}
            onChange={(e) => {
              setEnd(e.target.value);
              reset();
            }}
          />
        </div>
        <Checkbox
          checked={checked}
          disabled={!valid || blocked}
          label="I checked that the interval contains just this sentence"
          onChange={(e) => confirm(e.target.checked)}
        />
        <Textarea
          label="Replacement sentence"
          fullWidth
          value={words}
          disabled={blocked}
          maxLength={limit - prefix.length - suffix.length}
          onChange={(e) => {
            edit(e.target.value);
            keep(undefined);
            if (view === "result") setView("source");
          }}
        />
        {error && <p role="alert">{error}</p>}
        {phase && (
          <p role="status">
            {phase} <Button onClick={() => void cancelProductionTask()}>Cancel task</Button>
          </p>
        )}
        {candidate && (
          <p role="status">Compare the full paragraph. Both takes stay available after you apply the edit.</p>
        )}
        <div className="flex justify-end gap-2">
          <Button disabled={blocked} onClick={close}>
            Cancel
          </Button>
          <Button
            variant={candidate ? "default" : "primary"}
            disabled={blocked || !checked || !valid || !words.trim() || updated.length > limit}
            onClick={() => run(render)}
          >
            Generate sentence
          </Button>
          {candidate && (
            <Button
              variant="primary"
              disabled={blocked || !checked}
              onClick={() =>
                run(() => {
                  verify();
                  apply(candidate);
                })
              }
            >
              Use new paragraph
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

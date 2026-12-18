import { useCallback, useEffect, useState } from "react";
import { Clapperboard, Mic, Sparkles } from "lucide-react";
import { Modal } from "../ui";
import { useDAWStore } from "../../store/useDAWStore";
import { maxLineDirection, parseLineDirection } from "../../utils/dialogue";
import type { LyricCue } from "../../utils/productionDocument";
import { getProjectActivation } from "../../utils/projectLifetime";
import { saveLineDirection } from "../../services/dialogue";
import { cancelProductionTask, recheckProductionTask, useProductionJob } from "../../services/productionJobs";
import {
  canDirectVoiceCue,
  deleteVoiceDesign,
  directedCueLanguage,
  generateVoiceDesign,
  retainDesignedCue,
  voiceDesignStatus,
  type VoiceDesignSample,
} from "../../services/voiceDesign";
import { SpeechPlayer } from "./SpeechPlayer";
import { languageName } from "./voiceChoices";
import "./LinePerformance.css";

const readings = {
  Neutral: "Speak plainly to a friend. Keep a relaxed, conversational pace.",
  Angry: "You feel betrayed. Start low and controlled, then let the accusation break through.",
  Afraid: "Someone could hear you. Almost whisper, catch your breath and hesitate before the last thought.",
  Relieved: "The danger has passed. Let out your breath and let a smile come through on the last words.",
  Sad: "Heartbroken and close to tears. Very quiet, voice breaking, with a long hesitant pause.",
  Urgent: "Time is running out. Speak quickly, breathlessly, with a sharp attack on the important words.",
};
const defaultVoice =
  "A woman in her early thirties, with a clear mid-range voice, a slight husky edge and a neutral American English accent.";

interface Props {
  cue: LyricCue;
  blocked: boolean;
  onClose: () => void;
  onSetup: () => void;
  onSaved: (takeId?: string) => void;
}

export function LinePerformance({ cue, blocked, onClose, onSetup, onSaved }: Props) {
  const [original] = useState(cue);
  const [activation] = useState(getProjectActivation);
  const [direction, setDirection] = useState(original.dialogue?.direction || "");
  const language = directedCueLanguage(original);
  const [description, setDescription] = useState(
    language?.tag === "en" ? defaultVoice : "An adult with a warm, clear mid-range voice.",
  );
  const [design, setDesign] = useState(false);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof voiceDesignStatus>>>();
  const [sample, setSample] = useState<VoiceDesignSample>();
  const [heard, setHeard] = useState(false);
  const markHeard = useCallback(() => setHeard(true), []);
  const [reviewed, setReviewed] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const generating = useProductionJob((s) => s.busy && s.mode === "speechVoiceDesign");
  const eligible = canDirectVoiceCue(original);
  const changed = original !== cue || activation !== getProjectActivation();
  const disabled = blocked || changed || !!pending;
  const saved = original.dialogue?.direction || "";
  const dirty = direction.trim() !== saved;
  const tooLong = description.trim().length + direction.trim().length + (direction.trim() ? 1 : 0) > 600;
  const preset = Object.entries(readings).find(([, value]) => value === direction.trim())?.[0];
  const duration = original.end - original.start;
  const tag = original.dialogue?.language || "und";

  useEffect(() => {
    if (!design) return;
    let active = true;
    voiceDesignStatus().then(
      (next) => {
        if (active) setStatus(next);
      },
      (reason) => {
        if (active) setError(String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [design]);

  function ensureCurrent() {
    const state = useDAWStore.getState();
    if (
      getProjectActivation() !== activation ||
      state.productionDocument.cues.find((c) => c.id === original.id) !== original ||
      state.cueDrafts.has(original.id) ||
      state.transport.isRecording
    )
      throw Error("The line or project changed. Reopen the saved line before continuing.");
  }
  async function perform(label: string, task: () => Promise<void>) {
    if (pending) return;
    setError("");
    setConfirmClose(false);
    setPending(label);
    try {
      ensureCurrent();
      await task();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending("");
    }
  }
  const save = () =>
    void perform("Saving direction", async () => {
      saveLineDirection(original, activation, direction);
      onSaved();
    });
  const generate = () =>
    void perform("Generating preview", async () => {
      if (!language || !eligible || !status?.ready)
        throw Error("Choose a short line in a supported language.");
      const instruction = parseLineDirection(direction);
      const result = await generateVoiceDesign(
        [description.trim(), instruction].filter(Boolean).join(" "),
        original.text,
        (preset || "Directed") + " · " + language.name,
        language.tag,
      );
      ensureCurrent();
      setHeard(false);
      setReviewed(false);
      setSample(result);
    });
  function close() {
    if (pending) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  }

  return (
    <Modal
      isOpen
      size="lg"
      title="Line performance"
      onClose={close}
      closeOnOverlayClick={false}
      showCloseButton={!pending}
    >
      <div className={"speech-surface line-performance" + (sample ? " reviewing" : "")}>
        <div className="line-script">
          <div className="row">
            <Clapperboard aria-hidden />
            <strong>{tag === "und" ? "Language unset" : languageName(tag)}</strong>
            <span className="fill" />
            <span>{duration.toFixed(2)} s available</span>
          </div>
          <p dir="auto">{original.text}</p>
        </div>

        <div className="performance-options" role="group" aria-label="Delivery suggestions">
          {Object.entries(readings).map(([name, value]) => (
            <button
              key={name}
              disabled={disabled || !!sample}
              aria-pressed={preset === name}
              className={preset === name ? "on" : ""}
              onClick={() => setDirection(value)}
            >
              {name}
            </button>
          ))}
        </div>
        <label>
          <span className="row">
            <strong>Acting direction</strong>
            <span className="fill" />
            <small>
              {direction.length} / {maxLineDirection}
            </small>
          </span>
          <textarea
            rows={2}
            dir="auto"
            placeholder="Who are you talking to? What changes halfway through the line?"
            maxLength={maxLineDirection}
            value={direction}
            readOnly={!!sample}
            disabled={disabled}
            onChange={(e) => setDirection(e.target.value)}
          />
        </label>

        <div className="performance-route">
          <button
            className={!design ? "on" : ""}
            aria-pressed={!design}
            disabled={disabled || !!sample}
            onClick={() => {
              setDesign(false);
              setError("");
            }}
          >
            <Mic aria-hidden />
            Keep current voice
          </button>
          {eligible && (
            <button
              className={design ? "on" : ""}
              aria-pressed={design}
              disabled={disabled || !!sample}
              onClick={() => setDesign(true)}
            >
              <Sparkles aria-hidden />
              Design a new voice
            </button>
          )}
        </div>
        {!design ? (
          <div>
            <p>Save a note for the actor. Stock and cloned voices do not read instructions.</p>
            <p className="muted">
              For a different delivery, choose a permitted recording of the same speaker performing it in{" "}
              <b>Voice library</b>, then choose <b>This line</b> on an unlocked line. Listen for missing words
              and changes in the voice.
            </p>
            {!eligible && (
              <p className="muted">
                {language
                  ? "VoiceDesign needs a saved script of 1–160 characters."
                  : "Written voice design is unavailable for this language."}
              </p>
            )}
          </div>
        ) : (
          <>
            <label>
              <strong>Original voice description</strong>
              <textarea
                rows={2}
                value={description}
                maxLength={600}
                readOnly={!!sample}
                disabled={disabled}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            {tooLong && (
              <p role="alert">
                Keep the voice description and direction within 600 characters combined, including a space
                between them.
              </p>
            )}
            {!sample && (
              <p className="muted">
                VoiceDesign reads the saved {language?.name} line as written. The speaker can change. Previews
                stay in the local library until deleted.
              </p>
            )}
            {!status && !error && <span role="status">Checking local VoiceDesign…</span>}
            {status && !status.ready && (
              <div>
                <p>
                  {status.available
                    ? "In the detailed editor, choose Voice reference, then Qwen3-TTS and Design an original voice."
                    : "Local VoiceDesign is unavailable on this system."}
                </p>
                {status.available && (
                  <button
                    disabled={disabled}
                    onClick={() =>
                      void perform("Opening setup", async () => {
                        if (dirty) saveLineDirection(original, activation, direction);
                        onSetup();
                      })
                    }
                  >
                    {dirty ? "Save direction and open setup" : "Open detailed speech editor"}
                  </button>
                )}
              </div>
            )}
            {sample && (
              <div className="performance-preview">
                <div className="row">
                  <strong>{sample.label}</strong>
                  <span className="fill" />
                  <span>
                    {Math.abs(duration - sample.duration).toFixed(2)} s{" "}
                    {sample.duration > duration ? "over" : "spare"}
                  </span>
                </div>
                <SpeechPlayer
                  audio={{
                    path: sample.filePath,
                    start: 0,
                    duration: sample.duration,
                    sampleRate: sample.sampleRate,
                  }}
                  onPlaying={markHeard}
                />
                <label className="row">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    disabled={disabled || !heard}
                    onChange={(e) => setReviewed(e.target.checked)}
                  />
                  I reviewed this preview
                </label>
              </div>
            )}
          </>
        )}
        {changed && <p role="alert">This line changed. Close and reopen it to review the latest version.</p>}
        {error && <p role="alert">{error}</p>}
        {pending && (
          <div className="row performance-actions">
            <span role="status">{pending}…</span>
            {generating && (
              <>
                <button onClick={() => void recheckProductionTask()}>Recheck</button>
                <button onClick={() => void cancelProductionTask()}>Cancel task</button>
              </>
            )}
          </div>
        )}
        {confirmClose ? (
          <div className="row performance-actions" role="alert">
            Discard the unsaved direction?
            <button onClick={() => setConfirmClose(false)}>Keep editing</button>
            <button onClick={onClose}>Discard direction</button>
          </div>
        ) : (
          <div className="row performance-actions">
            <small>
              {sample ? "Keeps the take and direction together." : "Acting notes are part of the project."}
            </small>
            <span className="fill" />
            {design && sample ? (
              <>
                <button
                  disabled={disabled}
                  onClick={() =>
                    void perform("Deleting preview", async () => {
                      await deleteVoiceDesign(sample.id);
                      setSample(undefined);
                    })
                  }
                >
                  Delete preview
                </button>
                <button
                  className="primary"
                  disabled={disabled || !heard || !reviewed}
                  onClick={() =>
                    void perform("Keeping take", async () => {
                      onSaved(await retainDesignedCue(original.id, sample, direction));
                    })
                  }
                >
                  Keep as take
                </button>
              </>
            ) : (
              <>
                <button className={!design ? "primary" : ""} disabled={disabled || !dirty} onClick={save}>
                  Save direction
                </button>
                {design && status?.ready && (
                  <button
                    className="primary"
                    disabled={disabled || tooLong || !description.trim()}
                    onClick={generate}
                  >
                    Generate preview
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

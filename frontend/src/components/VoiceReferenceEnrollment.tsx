import { useEffect, useRef, useState } from "react";
import { SpeechPlayer } from "./speech/SpeechPlayer";
import type { TimelineExcerpt } from "./speech/narration";
import { Mic, FolderOpen } from "lucide-react";
import { nativeBridge } from "../services/NativeBridge";
import { productionLibrary } from "../services/productionJobs";
import { addCloningReference } from "../services/speechSynthesis";
import { parseCloneReference, type CloneReference } from "../utils/speechSynthesis";
import { normalizeReferenceTranscript, saveReferenceTranscript } from "../services/referenceTranscript";
import {
  passages,
  VoiceReferenceMicrophone,
  microphoneIntervalFits,
  type MicrophoneTake,
} from "./VoiceReferenceMicrophone";
import { Button, Checkbox, Input, NativeSelect, Textarea } from "./ui";
import { hostPlatform } from "../utils/windowEnvironment";

const selfConsent =
  "This is my voice. I authorise synthetic speech from this excerpt for the use stated above.";
const speakerConsent =
  "I have this speaker's permission to generate synthetic speech from this excerpt for the use stated above.";

type WordPolicy = "optional" | "required" | "none";

// Empty means the recording alone is sufficient. A nonempty draft must never
// be silently dropped or sent to the vault without a separate review.
export function reviewedReferenceWords(policy: WordPolicy, draft: string, checked: boolean) {
  if (policy === "none") return "";
  if (!draft.trim()) return policy === "required" ? null : "";
  return checked ? draft : null;
}

export function VoiceReferenceEnrollment({
  blocked,
  language,
  run,
  onSaved,
  excerpt,
  guided = false,
  wordPolicy = "none",
  onDirty,
  validateExcerpt,
}: {
  onDirty?: (dirty: boolean) => void;
  wordPolicy?: WordPolicy;
  excerpt?: TimelineExcerpt;
  guided?: boolean;
  validateExcerpt?: () => boolean;
  blocked: boolean;
  language: string;
  run: (action: () => Promise<void>) => void;
  onSaved: (reference: CloneReference, transcriptFailed?: boolean) => void;
}) {
  const [source, setSource] = useState<"mic" | "wav" | "clip">(excerpt ? "clip" : "mic");
  const [path, setPath] = useState(excerpt?.path || ""),
    [take, setTake] = useState<MicrophoneTake | null>(null);
  const [start, setStart] = useState(String(excerpt?.start ?? 0)),
    [duration, setDuration] = useState(String(excerpt?.duration ?? 5));
  const [sampleRate, setRate] = useState(excerpt?.sampleRate || 0),
    [length, setLength] = useState(Infinity);
  const [step, setStep] = useState(0);
  const review = step > 0;
  const defaultLanguage = language === "hi" || language === "bn" ? language : "en";
  const [spokenLanguage, setSpokenLanguage] = useState<keyof typeof passages>(defaultLanguage);
  const [transcript, setTranscript] = useState("");
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    onDirty?.(!!take || (!!path && (source !== "clip" || review)));
  }, [path, take, source, review, onDirty]);
  function resetReview(clear = false) {
    setConfirmed(false);
    setChecked(false);
    if (clear) setTranscript("");
  }
  const [label, setLabel] = useState(""),
    [rights, setRights] = useState<"self" | "permission">("self");
  const [scope, setScope] = useState(""),
    [evidence, setEvidence] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const intervalValid =
    start.trim() !== "" &&
    Number.isFinite(+start) &&
    +start >= 0 &&
    +start <= 86400 &&
    duration.trim() !== "" &&
    +duration >= 3 &&
    +duration <= 15 &&
    (source !== "wav" || +start + +duration <= length + 1e-6) &&
    (source !== "clip" ||
      (!!excerpt && +start >= excerpt.start && +start + +duration <= excerpt.sourceEnd + 1e-9));
  const hasAudio =
    source === "mic"
      ? take?.phase === "stopped" && microphoneIntervalFits(take.seconds, +start, +duration)
      : !!path;
  const busyRecording = take?.phase === "recording" || take?.phase === "preview";
  const consent = rights === "self" ? selfConsent : speakerConsent;
  const reviewedWords = reviewedReferenceWords(wordPolicy, transcript, checked);
  const canSave =
    hasAudio &&
    intervalValid &&
    label.trim() &&
    scope.trim() &&
    (rights === "self" || evidence.trim()) &&
    confirmed;
  function chooseSource(next: typeof source) {
    if (source === next) return;
    setSource(next);
    setTake(null);
    setSpokenLanguage(defaultLanguage);
    resetReview(true);
    setStep(0);
    setLength(Infinity);
    const sourceClip = next === "clip" ? excerpt : undefined;
    setPath(sourceClip?.path || "");
    setStart(String(sourceClip?.start ?? 0));
    setDuration(String(sourceClip?.duration ?? 5));
    setRate(sourceClip?.sampleRate || 0);
  }
  async function chooseFile() {
    const file = await nativeBridge.showOpenDialog("Choose permitted voice reference WAV", "*.wav");
    if (file && mounted.current) {
      const info = guided ? await nativeBridge.importMediaFile(file) : null;
      if (!mounted.current) return;
      if (guided && (!info || info.duration < 3))
        throw Error("Choose a readable WAV with at least three seconds of speech.");
      setRate(info?.sampleRate || 0);
      setLength(info?.duration ?? Infinity);
      setPath(file);
      setStart("0");
      setDuration(String(Math.min(5, info?.duration ?? 5)));
      resetReview(true);
    }
  }
  async function save() {
    if (!canSave || busyRecording || reviewedWords === null) return;
    if (source === "clip" && !validateExcerpt?.())
      throw Error("The original clip changed. Select it again in the timeline.");
    const words = normalizeReferenceTranscript(reviewedWords);
    const permission = {
      label: label.trim(),
      scope: scope.trim(),
      rights,
      evidence: rights === "self" ? selfConsent : evidence.trim(),
      confirmed,
      start: +start,
      duration: +duration,
    };
    const reference =
      source === "mic" && take
        ? parseCloneReference(
            (await productionLibrary("voiceMicSave", { ...permission, session: take.session })).reference,
          )
        : await addCloningReference({ ...permission, filePath: path });
    let saved = reference;
    if (words) {
      try {
        saved = (await saveReferenceTranscript({ reference, transcriptText: "" }, words, checked, spokenLanguage))
          .reference;
      } catch {
        if (mounted.current) onSaved(reference, true);
        throw Error("Voice saved. Its words could not be saved. Review them again before generating.");
      }
    }
    if (mounted.current) onSaved(saved);
  }
  return (
    <div className="space-y-3 rounded-md border border-daw-border bg-daw-panel p-3">
      {guided && (
        <ol className="flex flex-wrap items-center gap-4 border-b border-daw-border pb-3 text-sm">
          {["Choose audio", "Review", "Save"].map((title, i) => (
            <li
              key={title}
              aria-current={step === i ? "step" : undefined}
              className={step === i ? "font-semibold text-daw-accent" : "text-daw-text-secondary"}
            >
              {i + 1} · {title}
            </li>
          ))}
          <li className="ml-auto text-xs">Local reference · 3–15 s</li>
        </ol>
      )}
      {guided && !review && source !== "clip" && (
        <p className="text-xs text-daw-text-secondary">
          OpenStudio uses a private recording as a reference. It won’t train a new model.
        </p>
      )}
      {(hostPlatform === "macos" || hostPlatform === "linux") && (
        <p className="text-xs text-daw-text-secondary">
          {hostPlatform === "macos"
            ? "Keep your login keychain unlocked to save or use a voice on this Mac."
            : "Saving and using voices requires libsecret and an unlocked Secret Service keyring."}
        </p>
      )}
      <div hidden={review}>
        <div role="group" aria-label="Recording source" className="flex flex-wrap gap-2">
          <Button
            size="sm"
            aria-pressed={source === "mic"}
            variant={source === "mic" ? "primary" : "default"}
            disabled={blocked || busyRecording}
            icon={<Mic size={14} aria-hidden />}
            onClick={() => chooseSource("mic")}
          >
            Microphone
          </Button>
          <Button
            size="sm"
            aria-pressed={source === "wav"}
            variant={source === "wav" ? "primary" : "default"}
            disabled={blocked || busyRecording}
            icon={<FolderOpen size={14} aria-hidden />}
            onClick={() => chooseSource("wav")}
          >
            Import WAV
          </Button>
          {excerpt && (
            <Button
              size="sm"
              aria-pressed={source === "clip"}
              variant={source === "clip" ? "primary" : "default"}
              disabled={blocked || busyRecording}
              onClick={() => chooseSource("clip")}
            >
              Timeline selection
            </Button>
          )}
        </div>
      </div>
      <div hidden={step === 2} className="space-y-2">
        {source === "mic" ? (
          <VoiceReferenceMicrophone
            onPrompt={(next) => {
              setSpokenLanguage(next);
              resetReview();
            }}
            review={review}
            blocked={blocked}
            start={+start}
            duration={+duration}
            language={language}
            onStart={() => resetReview(true)}
            onChange={(next, firstStop) => {
              setTake((old) => (old?.session === next?.session && old?.phase === next?.phase ? old : next));
              if (firstStop && next) {
                setStart("0");
                setDuration(String(Math.min(15, Math.floor(next.seconds * 1000) / 1000)));
              }
              if (firstStop || !next) resetReview(true);
            }}
          />
        ) : (
          <div className="space-y-2">
            {source === "clip" && excerpt ? (
              <div className="space-y-1 break-words text-sm">
                <p>Using the recording on <strong>{excerpt.trackName || "your selected track"}</strong></p>
                <p className="text-xs text-daw-text-secondary">
                  Choose one clear sentence between {excerpt.start.toFixed(3)} and {excerpt.sourceEnd.toFixed(3)} seconds
                  in the original recording. OpenStudio uses the audio before track effects and leaves the clip unchanged.
                </p>
              </div>
            ) : (
              !review && (
                <>
                  <p className="text-xs text-daw-text-secondary">
                    Choose a clean recording of one speaker. Use a mono or stereo WAV at 8–48 kHz, up to 256 MiB.
                  </p>
                  <Button disabled={blocked} onClick={() => run(chooseFile)}>
                    Choose reference WAV
                  </Button>
                </>
              )
            )}
            {path && source === "wav" && <p className="break-all text-xs">{path}</p>}
          </div>
        )}
        {(take?.phase === "stopped" || take?.phase === "preview" || path) && (
          <>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
              <Input
                label="Reference start (seconds)"
                type="number"
                min={0}
                max={86400}
                step=".001"
                value={start}
                disabled={blocked || busyRecording}
                onChange={(e) => {
                  setStart(e.target.value);
                  resetReview();
                }}
              />
              <Input
                label="Reference duration (seconds)"
                type="number"
                min={3}
                max={15}
                step=".001"
                value={duration}
                disabled={blocked || busyRecording}
                onChange={(e) => {
                  setDuration(e.target.value);
                  resetReview();
                }}
              />
            </div>
            {(!hasAudio || !intervalValid) && !busyRecording && (
              <p role="status" className="text-xs">
                Choose 3–15 seconds within the recording.
              </p>
            )}
            {guided && step !== 2 && source !== "mic" && intervalValid && (
              <div className="speech-surface" style={{ height: "auto" }}>
                <SpeechPlayer audio={{ path, start: +start, duration: +duration, sampleRate, bounded: true }} />
              </div>
            )}
            {guided && source !== "clip" && (
              <p className="text-xs text-daw-text-secondary">
                Listen for one clear voice. Trim silence, music and other speakers. A new reference leaves saved
                voices unchanged.
              </p>
            )}
            {guided && !review && (
              <Button
                variant="primary"
                disabled={blocked || busyRecording || !hasAudio || !intervalValid}
                onClick={() => setStep(1)}
              >
                Review excerpt
              </Button>
            )}
            {step === 1 && (
              <>
                {wordPolicy !== "none" && (
                  <div className="space-y-2 rounded-lg bg-daw-dark p-3">
                    <strong>Reference words · {wordPolicy === "required" ? "Required" : "Optional"}</strong>
                    <p className="text-xs text-daw-text-secondary">
                      {wordPolicy === "required"
                        ? "IndicF5 needs the exact words in this excerpt, in the language you hear."
                        : "Type the exact English words you hear, or leave this blank to use just the recording. You’ll write the new narration after saving your voice."}
                      {" "}Don’t translate. The words stay encrypted with this voice on this computer.
                    </p>
                    <NativeSelect
                      label="Language spoken in reference"
                      value={spokenLanguage}
                      options={[
                        { value: "en", label: "English" },
                        { value: "hi", label: "Hindi" },
                        { value: "bn", label: "Bengali" },
                      ]}
                      disabled={blocked}
                      onChange={(v) => {
                        setSpokenLanguage(v as keyof typeof passages);
                        resetReview();
                      }}
                    />
                    {wordPolicy === "optional" && spokenLanguage !== "en" && (
                      <p className="text-xs text-daw-text-secondary" role="status">
                        Qwen3-TTS uses only the audio for this recording. You can save these words for IndicF5.
                      </p>
                    )}
                    <Textarea
                      label="Reference interval transcript"
                      lang={spokenLanguage}
                      spellCheck={false}
                      autoComplete="off"
                      rows={3}
                      value={transcript}
                      maxLength={1000}
                      disabled={blocked}
                      fullWidth
                      onChange={(e) => {
                        setTranscript(e.target.value);
                        resetReview();
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        size="sm"
                        disabled={blocked}
                        onClick={() => {
                          setTranscript(passages[spokenLanguage]);
                          resetReview();
                        }}
                      >
                        Use reading prompt
                      </Button>
                      <Checkbox
                        label="I checked these words against the selected audio"
                        checked={checked}
                        disabled={blocked || !transcript.trim()}
                        onChange={(e) => {
                          setChecked(e.target.checked);
                          setConfirmed(false);
                        }}
                      />
                    </div>
                  </div>
                )}
                <div className="sticky -bottom-4 z-10 flex justify-between gap-2 border-t border-daw-border bg-daw-panel py-2">
                  <Button
                    disabled={blocked || busyRecording}
                    onClick={() => {
                      setStep(0);
                      resetReview();
                    }}
                  >
                    Back to audio
                  </Button>
                  <Button
                    variant="primary"
                    disabled={blocked || busyRecording || !hasAudio || !intervalValid || reviewedWords === null}
                    onClick={() => setStep(2)}
                  >
                    Continue to save
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </div>
      {((!guided && (take?.phase === "stopped" || take?.phase === "preview" || path)) || step === 2) && (
        <>
          {guided && (
            <p className="text-xs text-daw-text-secondary">
              Reviewed excerpt · {(+duration).toFixed(2)} s ·{" "}
              {source === "mic" ? "Microphone" : source === "clip" ? "Timeline selection" : "Imported WAV"}
              {reviewedWords ? " · Words checked" : ""}
            </p>
          )}
          <Input
            label="Voice name"
            placeholder="e.g. My narration voice"
            value={label}
            maxLength={200}
            disabled={blocked}
            onChange={(e) => {
              setLabel(e.target.value);
              setConfirmed(false);
            }}
            fullWidth
          />
          <NativeSelect
            label="Whose voice is this?"
            value={rights}
            disabled={blocked}
            options={[
              { value: "self", label: "My own voice" },
              { value: "permission", label: "Another speaker, with permission" },
            ]}
            onChange={(value) => {
              setRights(value as typeof rights);
              setEvidence("");
              setConfirmed(false);
            }}
            fullWidth
          />
          <Input
            label="Allowed use"
            placeholder="e.g. Narration for my film"
            value={scope}
            maxLength={1000}
            disabled={blocked}
            onChange={(e) => {
              setScope(e.target.value);
              setConfirmed(false);
            }}
            fullWidth
          />
          {rights === "permission" && (
            <Textarea
              label="Synthesis permission evidence"
              placeholder="How did the speaker authorise this use?"
              value={evidence}
              maxLength={1000}
              disabled={blocked}
              onChange={(e) => {
                setEvidence(e.target.value);
                setConfirmed(false);
              }}
              fullWidth
            />
          )}
          <Checkbox
            label={consent}
            checked={confirmed}
            disabled={blocked}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <div className="sticky -bottom-4 z-10 flex justify-end gap-2 border-t border-daw-border bg-daw-panel py-2">
            {review && (
              <Button
                disabled={blocked || busyRecording}
                onClick={() => {
                  setStep(1);
                  setConfirmed(false);
                }}
              >
                Back
              </Button>
            )}
            <Button
              variant="primary"
              disabled={blocked || busyRecording || !canSave || reviewedWords === null}
              onClick={() => run(save)}
            >
              Save voice
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

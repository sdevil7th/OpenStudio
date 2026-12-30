import { openModelSetup } from "../../services/aiSetup";
import { forSpeechLine, indicPhrases } from "../../utils/speechPreparation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useShallow } from "zustand/shallow";
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronRight,
  Clapperboard,
  FileText,
  Library,
  Lock,
  Mic,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import { Modal } from "../ui";
import { VideoReferencePreview } from "../VideoReferencePreview";
import { useDAWStore } from "../../store/useDAWStore";
import { getProjectActivation, getRecoveryDocumentId } from "../../utils/projectLifetime";
import { cloneEngines, engineLanguageTag, type OutputLanguageTag } from "../../utils/cloneLanguages";
import { bindingFor, revisionMatches } from "../../utils/dialogueVariants";
import { prepareSpeech } from "../../utils/speechPreparation";
import type { SpeechResult } from "../../utils/speechSynthesis";
import type { NarrationParagraph } from "../../utils/productionDocument";
import { acceptDialogueTake, insertAcceptedDialogue, saveDialogueCue } from "../../services/dialogue";
import { emptyDialogue } from "../../utils/dialogue";
import {
  canReviewSource,
  dialogueCueSheet,
  dialoguePlacementReview,
  dialogueSceneReview,
} from "../../utils/dialogueCueSheet";
import { languageOf } from "../../utils/dialogueVariants";
import { editProductionDocument, insertDialogueScene } from "../../services/productionWorkflows";
import { nativeBridge } from "../../services/NativeBridge";
import { importDialogueSubtitles } from "../../services/dialogue";
import {
  clearLineVoiceOverride,
  generateCharacterSpeech,
  saveCloneCharacterVoice,
  saveStockCharacterVoice,
} from "../../services/characterVoice";
import {
  productionLibrary,
  useProductionJob,
  cancelProductionTask,
  recheckProductionTask,
} from "../../services/productionJobs";
import * as speech from "../../services/speechSynthesis";
import { clipExcerpt, documentNow, editScript, saveParagraph, takes } from "./narration";
import {
  choiceForLanguage,
  languageName,
  primary,
  resolveChoice,
  stock,
  useVoiceChoices,
  type Choice,
  type Provider,
} from "./voiceChoices";
import { SentenceRepair, sentenceRanges } from "./SentenceRepair";
import { rehearseDialogueRange, stopDialogueRehearsal } from "../../services/dialogueRehearsal";
import { useDialogueRehearsal } from "../../store/dialogueRehearsalStore";
import { CueLane } from "./CueLane";
import { estimatedSeconds } from "./timing";
import { SpeechPlayer } from "./SpeechPlayer";
import { LinePerformance } from "./LinePerformance";
import { Pick, SpeechDialog, type Run, type Sheet, type ClipIntent } from "./SpeechDialogs";
import "./SpeechWorkspace.css";

interface Props {
  dub: boolean;
  blocked: boolean;
  run: Run;
  replay: (redo: boolean) => void;
  canReplay: (redo: boolean) => boolean;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  error: string;
  clearError: () => void;
}
interface Draft {
  value: string;
  before?: string;
}
type Panel = ReturnType<typeof useDAWStore.getState>["productionPanel"];
const state = useDAWStore.getState;
const number = (i: number) => String(i + 1).padStart(2, "0");
const modelName = (p: Provider) => (p === stock ? "Stock voice" : cloneEngines[p].name);
// Only unsaved text and selections survive changing tools. Audio and catalogue data stay with the active workspace.
interface Session {
  drafts: Map<string, Draft>;
  selected: string;
  blank: string;
  choice: Choice;
  target: string;
  scroll?: { script?: number; dialogue?: number };
  cursor?: { id: string; start: number; end: number };
}
const sessions = new Map<string, Session>();
function sessionForDocument() {
  const key = getRecoveryDocumentId();
  const session = sessions.get(key) ?? {
    drafts: new Map<string, Draft>(),
    selected: "",
    blank: crypto.randomUUID(),
    choice: { tag: "" },
    target: "",
  };
  sessions.delete(key);
  sessions.set(key, session);
  if (sessions.size > 16) sessions.delete(sessions.keys().next().value!);
  return session;
}
function captureClip(fromSelection = false): ClipIntent | undefined {
  const s = state();
  // A right-click names the target even if a different clip is selected. In
  // Add my voice, only offer an unambiguous selection from the current project.
  const intent = fromSelection ? null : s.speechClip;
  if (!intent && !fromSelection) return;
  if (!intent && s.selectedClipIds.length !== 1) return;
  const clipId = intent?.clipId ?? s.selectedClipIds[0];
  const track = intent
    ? s.tracks.find((t) => t.id === intent.trackId)
    : s.tracks.find((t) => t.clips.some((c) => c.id === clipId));
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!track || !clip || (intent && intent.projectId !== s.projectPersistentId))
    return intent ? { problem: "That recording is no longer available. Select it again on the timeline." } : undefined;
  const activation = getProjectActivation();
  const trackId = track.id;
  try {
    return {
      audio: {
        ...clipExcerpt(clip, intent?.range === undefined ? s.timeSelection : intent.range),
        trackName: track.name,
      },
      valid: () => activation === getProjectActivation() &&
        state().tracks.find((t) => t.id === trackId)?.clips.find((c) => c.id === clipId) === clip,
    };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : String(e) };
  }
}

function PlayheadTime() {
  const time = useDAWStore((s) => Math.floor(s.transport.currentTime * 10));
  return <span className="playpos">at playhead · {(time / 10).toFixed(1)} s</span>;
}
export function SpeechWorkspace({ dub, blocked, run, replay, canReplay, onKeyDown, error, clearError }: Props) {
  const s = useDAWStore(
    useShallow((s) => ({
      doc: s.productionDocument,
      cueId: s.productionCueId,
      cueDrafts: s.cueDrafts,
      tracks: s.tracks,
      recording: s.transport.isRecording,
    })),
  );
  const job = useProductionJob(useShallow((j) => ({ busy: j.busy, phase: j.phase })));
  const [session] = useState(sessionForDocument),
    [clip, setClip] = useState(() => captureClip());
  const playPosition = useRef(0);
  const [repair, setRepair] = useState<SpeechResult>();
  const [inspector, setInspector] = useState(false);
  const [askReplace, setAskReplace] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(clip ? "add" : null);
  const [directing, setDirecting] = useState(false);
  const [selected, setSelected] = useState(session.selected),
    [adding, add] = useState(session.drafts.has(session.blank));
  const [target, setTarget] = useState(session.target);
  const [notice, notify] = useState(""),
    [problem, warn] = useState("");
  const [choice, chooseVoice] = useState<Choice>(session.choice),
    [lineChoice, setLineChoice] = useState<{ id: string; value: Choice }>();
  const [selectedTake, selectTake] = useState(""),
    [result, setResult] = useState<SpeechResult>();
  const [results, setResults] = useState<Map<string, SpeechResult>>(() => new Map());
  const [sequence, playSequence] = useState<string[]>([]);
  const stream = useRef(false);
  const [progress, setProgress] = useState("");
  const [skipList, setSkipList] = useState<string[]>([]);
  const skip = useRef(new Set<string>());
  const routeVersion = useRef(0);
  const [mixOwner] = useState(() => crypto.randomUUID());
  const mixing = useDialogueRehearsal((v) => v.active && v.cueId === mixOwner);
  function stopScript() {
    stream.current = false;
    playSequence([]);
  }
  function endMix() {
    const v = useDialogueRehearsal.getState();
    if (v.active && v.cueId === mixOwner) void stopDialogueRehearsal();
  }
  const [pending, setPending] = useState(""),
    [autoplay, setAutoplay] = useState("");
  const [newLine, setNewLine] = useState(false),
    [line, setLine] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = (dub ? session.scroll?.dialogue : session.scroll?.script) ?? 0;
    const onScroll = () => {
      (session.scroll ??= {})[dub ? "dialogue" : "script"] = list.scrollTop;
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, [session, dub]);
  const [windowStart, setWindowStart] = useState(0);
  const [match, setMatch] = useState(false);
  const [lastInsertion, setLastInsertion] = useState<{
    request: string;
    clipId: string;
    target: string;
    start: number;
  }>();
  const [confirmCopy, setConfirmCopy] = useState(false);
  const inserting = useRef(false);
  const [, refresh] = useState(0),
    mounted = useRef(true),
    cancel = useRef(false);
  useEffect(() => {
    mounted.current = true;
    useDAWStore.setState({ speechClip: null });
    return () => {
      mounted.current = false;
      cancel.current = true;
      endMix();
      void productionLibrary("speechCloneRelease", {}).catch(() => undefined);
    };
  }, []);
  const doc = s.doc,
    paragraphs = doc.narration ?? [];
  const extra = adding || !paragraphs.length;
  const rows = extra
    ? [...paragraphs, { id: session.blank, text: "", locked: false } as NarrationParagraph]
    : paragraphs;
  const paragraph = rows.find((p) => p.id === selected) ?? rows[0];
  const cueSheet = useMemo(() => dub ? dialogueCueSheet(doc, s.tracks) : undefined, [dub, doc, s.tracks]);
  const cues = useMemo(
    () => doc.cues.filter((c) => c.dialogue && c.kind === "speech").sort((a, b) => a.start - b.start),
    [doc.cues],
  );
  const cue = cues.find((c) => c.id === s.cueId) ?? cues[0],
    dialogue = cue?.dialogue;
  const character = doc.characters?.find((c) => c.id === dialogue?.characterId);
  const binding = bindingFor(cue, character),
    useBinding = dub && !!binding && lineChoice?.id !== cue?.id;
  const id = dub ? cue?.id : paragraph.id;
  const cueRow = cueSheet?.byId.get(id);
  const approved = dialogue?.status === "approved";
  const locked = dub ? approved : paragraph.locked;
  const draft = session.drafts.get(id),
    text = draft?.value ?? (dub ? cue?.text || "" : paragraph.text);
  const catalogue = useVoiceChoices();
  const tag =
    dub && dialogue?.language && dialogue.language !== "und" ? primary(dialogue.language) : choice.tag;
  const current =
    dub && lineChoice?.id === cue?.id && lineChoice
      ? lineChoice.value
      : useBinding && binding
        ? { tag: primary(binding.language), provider: binding.provider, id: binding.voiceId }
        : dub && cue
          ? { tag }
          : choice;
  const resolved = resolveChoice(current, catalogue.voices, catalogue.refs, catalogue.statuses);
  const { provider, voice, ref, ready, limit, required, status, compatible } = resolved;
  const label = useBinding ? binding?.voiceName : voice?.name || ref?.label;
  const voiceSource = useBinding
    ? cue.voiceOverride ? "Line override" : "Character voice"
    : dub && binding
      ? "Unsaved choice"
      : ref
        ? ref.transcript?.sha256 ? languageName(ref.transcript.language) + " reference" : "My voices"
        : voice ? "Stock voice" : "Voice library";
  const validTranslation =
    !cue?.translation ||
    revisionMatches(
      doc.cues.find((v) => v.id === cue.translation?.source.id),
      cue.translation,
    );
  const activeTake =
    dialogue?.takes.find((t) => t.id === selectedTake) ??
    dialogue?.takes.find((t) => t.id === dialogue.accepted?.takeId) ??
    dialogue?.takes[dialogue.takes.length - 1];
  const source = doc.voices.find((v) => v.id === activeTake?.voiceId);
  const ownSpeech = source?.speech?.cue.id === cue?.id && !source?.speech?.narration ? source?.speech : undefined;
  const requestId = dub ? ownSpeech?.requestId : paragraph.requestId;
  const reading = result?.requestId === requestId ? result : undefined;
  const audio =
    dub && source && activeTake
      ? {
          path: source.filePath,
          start: activeTake.offset,
          duration: activeTake.duration,
          sampleRate: source.speech?.sampleRate || 0,
          bounded: !source.speech || source.speech.duration !== activeTake.duration || activeTake.offset !== 0,
        }
      : reading
        ? { path: reading.filePath, start: 0, duration: reading.duration, sampleRate: reading.sampleRate }
        : undefined;
  const duration = cue ? cue.end - cue.start : 0,
    long = !!activeTake && activeTake.duration > duration + 1e-7;
  const candidates = s.tracks.filter((t) => t.type === "audio" && !t.frozen && !t.linkedVideoOwner);
  const destination = candidates.some((t) => t.id === target) ? target : "";
  useEffect(() => {
    if (!dub && !clip && !session.selected && !sheet) {
      const field = document.getElementById("speech-" + paragraph.id);
      field?.focus({ preventScroll: true });
    }
  }, [dub, clip, session, paragraph.id]);
  useEffect(() => {
    if (!id) return;
    const row = document.getElementById((dub ? "speech-cue-" : "speech-") + id);
    row?.scrollIntoView({ block: "nearest" });
  }, [id, dub, inspector]);
  const previousSheet = useRef(sheet);
  useEffect(() => {
    if (previousSheet.current && !sheet && !dub && !inspector) {
      const cursor = session.cursor;
      const field = document.getElementById("speech-" + id) as HTMLTextAreaElement | null;
      if (field && cursor?.id === id) {
        const frame = requestAnimationFrame(() => {
          field.focus({ preventScroll: true });
          field.setSelectionRange(cursor.start, cursor.end);
        });
        previousSheet.current = sheet;
        return () => cancelAnimationFrame(frame);
      }
    }
    previousSheet.current = sheet;
  }, [sheet, dub, id, inspector, session]);
  const inserted =
    !dub &&
    lastInsertion &&
    lastInsertion.request === requestId &&
    s.tracks.some((t) => t.clips.some((c) => c.id === lastInsertion.clipId));
  const [problemReading, setReadingError] = useState("");
  const [spoken, validation] = preview(text, voice?.language || resolved.tag, provider);
  const displayDuration = activeTake?.duration ?? estimatedSeconds(spoken || text);
  const difference = displayDuration - duration;
  const canFit =
    !!activeTake &&
    duration >= 0.5 &&
    duration <= 30 &&
    activeTake.duration <= 30 &&
    duration / activeTake.duration >= 0.8;
  const outdated = dub
    ? !!cue && !!activeTake && !canReviewSource(cue, source, doc.speechPreparation)
    : !!reading && ((reading.script?.spokenText || reading.text) !== spoken || reading.text !== text.trim());
  const disabled = blocked || s.recording;
  const castBlocked = disabled || mixing || locked || !!draft || s.cueDrafts.has(id);
  const flag = paragraph.review;
  const hasFlag = !!flag && flag.requestId === requestId;
  function withTake(row: NarrationParagraph, value: SpeechResult) {
    const history = [...new Set([...takes(row), value.requestId])];
    if (history.length > 32)
      history.splice(
        history.findIndex((key) => key !== row.review?.requestId),
        1,
      );
    return { ...row, text: value.text, requestId: value.requestId, takeIds: history };
  }
  function choose(value: Choice) {
    if (dub && cue && locked) return;
    routeVersion.current++;
    stopScript();
    setAutoplay("");
    if (dub && cue) setLineChoice({ id: cue.id, value });
    else {
      session.choice = value;
      chooseVoice(value);
    }
  }
  function show(next: Sheet | null) {
    endMix();
    setAutoplay("");
    clearError();
    warn("");
    setInspector(false);
    setClip(next === "add" ? captureClip(true) : undefined);
    setSheet(next);
    stopScript();
  }
  function setupModel() {
    show(null);
    openModelSetup(provider === stock ? "stock" : provider);
  }
  function select(next: string) {
    endMix();
    setConfirmCopy(false);
    setAskReplace(false);
    setAutoplay("");
    warn("");
    notify("");
    clearError();
    if (dub) {
      selectTake("");
      setLineChoice((pending) => pending?.id === next ? pending : undefined);
      useDAWStore.setState({ productionCueId: next });
    } else {
      session.selected = next;
      setSelected(next);
    }
  }
  function preview(value: string, language: string, engine: Provider) {
    if (!value.trim()) return ["", ""];
    try {
      const spoken =
        prepareSpeech(
          value.trim(),
          language,
          engine,
          forSpeechLine(doc.speechPreparation, id, dub ? character?.id : undefined),
        )?.spokenText || value.trim();
      if (engine === "indicf5-local" || engine === "banglabox-local")
        indicPhrases(spoken, engine === "indicf5-local" ? 400 : 300);
      return [spoken, ""];
    } catch (e) {
      return ["", String(e)];
    }
  }
  function edit(key: string, value: string, before?: string) {
    session.drafts.set(key, { value, before });
    notify("");
    warn("");
    stopScript();
    refresh((n) => n + 1);
  }
  function commit(key: string, split = false) {
    const d = session.drafts.get(key);
    if (!d && !split) return true;
    if (d && !split && d.before === d.value.trim()) {
      session.drafts.delete(key);
      refresh((n) => n + 1);
      return true;
    }
    try {
      if (dub && d) {
        const live = documentNow().cues.find((c) => c.id === key);
        if (
          live?.text !== d.before ||
          !live?.dialogue ||
          live.dialogue.status === "approved" ||
          state().cueDrafts.has(key)
        )
          throw Error("Review the saved cue in Dialogue before changing its words.");
        if (!d.value.trim()) throw Error("Enter a line before generating.");
        if (live.text !== d.value.trim())
          saveDialogueCue({
            ...live,
            text: d.value.trim(),
            dialogue: { ...live.dialogue, status: "needs-review", accepted: null },
          });
      } else {
        if (!d?.value.trim() && key === session.blank && !split) {
          session.drafts.delete(key);
          return true;
        }
        saveParagraph(key, d?.value ?? paragraph.text, d ? d.before : paragraph.text, limit, split);
        if (key === session.blank) {
          session.blank = crypto.randomUUID();
          add(false);
        }
      }
      session.drafts.delete(key);
      refresh((n) => n + 1);
      warn("");
      return true;
    } catch (e) {
      warn(String(e));
      return false;
    }
  }
  function open(panel: Panel) {
    endMix();
    if (panel !== state().productionPanel) cancel.current = true;
    if (!commit(id) && panel !== null) return;
    setInspector(false);
    useDAWStore.setState({ productionPanel: panel, speechClip: null });
    setAutoplay("");
    stopScript();
    notify("");
    warn("");
    clearError();
  }
  function remember(value: SpeechResult) {
    setResults((old) => new Map([...old, [value.requestId, value] as const].slice(-32)));
  }
  useEffect(() => {
    let live = true;
    setReadingError("");
    setResult(undefined);
    if (requestId)
      void speech
        .inspectSpeechResult(requestId)
        .then((v) => {
          if (!live) return;
          if (dub ? v.cue.id !== id : v.narration?.paragraphId !== id)
            throw Error("This reading belongs to another line.");
          setResult(v);
          remember(v);
          if (!dub && !session.choice.tag) {
            const tag = v.provider === stock ? primary(v.language) : engineLanguageTag(v.provider, v.language);
            if (tag) {
              session.choice = { tag, provider: v.provider, id: v.voiceId };
              chooseVoice(session.choice);
            }
          }
        })
        .catch((e) => {
          if (live) {
            setReadingError("Cannot open this take. " + String(e));
            stopScript();
          }
        });
    return () => {
      live = false;
    };
  }, [requestId, dub, id]);
  function updateRow(
    key: string,
    change: (p: NarrationParagraph) => NarrationParagraph | undefined,
    reason: string,
  ) {
    editScript(
      (rows) =>
        rows.flatMap((row) => {
          if (row.id !== key) return [row];
          const next = change(row);
          return next ? [next] : [];
        }),
      reason,
    );
  }
  function setReading(key: string, take: string) {
    updateRow(key, (p) => (p.locked ? p : { ...p, requestId: take }), "Select narration take");
  }
  async function keepCue(value: SpeechResult) {
    const voice = await speech.adoptSpeechResult(value.requestId, true);
    const take = documentNow()
      .cues.find((c) => c.id === value.cue.id)
      ?.dialogue?.takes.find((t) => t.voiceId === voice.id);
    if (
      take &&
      mounted.current &&
      state().productionPanel === "dub" &&
      (!state().productionCueId || state().productionCueId === value.cue.id)
    ) {
      selectTake(take.id);
      audition(value);
    }
  }
  function audition(value: SpeechResult) {
    const s = state();
    if (
      !s.transport.isPlaying &&
      !s.transport.isRecording &&
      document.visibilityState === "visible" &&
      ((s.productionPanel === "narrate" && value.narration?.paragraphId === session.selected) ||
        (s.productionPanel === "dub" && s.productionCueId === value.cue.id))
    )
      setAutoplay(value.requestId);
  }
  function restoreSavedVoice() {
    routeVersion.current++;
    setAutoplay("");
    setLineChoice(undefined);
    notify("");
  }
  async function cast(lineOnly: boolean) {
    if (!dub || !cue || castBlocked || !ready || (!lineOnly && !character)) return;
    const version = routeVersion.current;
    if (provider === stock && voice) {
      await saveStockCharacterVoice(id, { voiceId: voice.id, language: voice.language, rate: 1, pitch: 1 }, lineOnly);
    } else if (provider !== stock && ref) {
      await saveCloneCharacterVoice(id, ref, resolved.tag as OutputLanguageTag, lineOnly, provider);
    } else return;
    // Stop using the temporary picker choice. Generation must recheck the
    // saved reference, including its permission record and transcript version.
    if (!mounted.current || version !== routeVersion.current) return;
    setLineChoice((pending) => pending?.id === id ? undefined : pending);
    if (state().productionPanel !== "dub" || state().productionCueId !== s.cueId) return;
    notify(lineOnly
      ? "Voice saved for this line only."
      : cue.voiceOverride
        ? "Character voice saved. This line still uses its override."
        : "Character voice saved for future takes.");
  }
  function resetLineVoice() {
    if (!dub || !cue?.voiceOverride || castBlocked) return;
    clearLineVoiceOverride(id);
    restoreSavedVoice();
    notify("Line override cleared. Existing takes are unchanged.");
  }
  function addLine() {
    const before = documentNow(),
      key = crypto.randomUUID();
    const item = {
      id: key,
      start: windowStart,
      end: Math.min(86400, windowStart + 4),
      text: line.trim(),
      kind: "speech" as const,
      voiceId: "",
      dialogue: { ...emptyDialogue(), language: resolved.tag, characterId: dialogue?.characterId || "" },
    };
    editProductionDocument({ ...before, cues: [...before.cues, item] }, "Add dialogue at cursor");
    if (!cue && current.id) setLineChoice({ id: key, value: current });
    setNewLine(false);
    setLine("");
    select(key);
  }
  async function importLines() {
    const activation = getProjectActivation();
    const path = await nativeBridge.showOpenDialog("Import dialogue subtitles", "*.srt");
    if (!path || getProjectActivation() !== activation || !mounted.current) return;
    await importDialogueSubtitles(path, 0, dialogue?.characterId || "", resolved.tag);
  }
  function renderParagraph(key: string, words: string, seed?: number) {
    return provider === stock
      ? speech.generateNarration(key, words, voice!.id, voice!.language)
      : speech.generateClonedNarration(key, words, ref!, resolved.tag as OutputLanguageTag, provider, seed);
  }
  function safeToPlay() {
    const t = state().transport;
    return !t.isPlaying && !t.isRecording && document.visibilityState === "visible";
  }
  useEffect(() => {
    if (sequence.length && sequence[0] !== id) select(sequence[0]);
  }, [sequence]);
  async function generate(queue: false | "drafts" | "changed" | "listen" = false, seed?: number) {
    if (!commit(id)) return;
    const activation = getProjectActivation(),
      initial = documentNow(),
      dictionary = JSON.stringify(initial.speechPreparation);
    const version = routeVersion.current;
    const live = () =>
      mounted.current &&
      !cancel.current &&
      activation === getProjectActivation() &&
      version === routeVersion.current;
    skip.current.clear();
    setSkipList([]);
    cancel.current = false;
    notify("");
    setAutoplay("");
    stopScript();
    stream.current = queue === "listen" && safeToPlay();
    try {
      if (dub) {
        const original = initial.cues.find((c) => c.id === id);
        if (!original || original.dialogue?.status === "approved") throw Error("Choose a saved, unlocked cue.");
        setPending(id);
        const value = useBinding
          ? await generateCharacterSpeech(id)
          : provider === stock
            ? await speech.generateSpeech(id, voice!.id, 1, 1, voice!.language)
            : await speech.generateClonedSpeech(id, ref!, resolved.tag as OutputLanguageTag, provider);
        if (
          !live() ||
          documentNow().cues.find((c) => c.id === id) !== original ||
          session.drafts.has(id) ||
          dictionary !== JSON.stringify(documentNow().speechPreparation)
        )
          throw Error("Cue changed. Review the reading in speech history.");
        await keepCue(value);
      } else {
        const items = (initial.narration || []).filter(
          (p) => !p.locked && (queue ? queue === "changed" || !p.requestId : p.id === id),
        );
        let completed = 0;
        for (const [index, p] of items.entries()) {
          if (!live()) break;
          if (skip.current.has(p.id)) continue;
          if (queue) setProgress(index + 1 + " of " + items.length);
          if (queue === "changed" && p.requestId) {
            const previous = await speech.inspectSpeechResult(p.requestId);
            if (!live()) break;
            const intended = prepareSpeech(
              p.text,
              voice?.language || resolved.tag,
              provider,
              forSpeechLine(initial.speechPreparation, p.id),
            );
            if (
              previous.text === p.text &&
              previous.provider === provider &&
              previous.voiceId === (voice?.id || ref?.id) &&
              previous.language ===
                (provider === stock
                  ? voice?.language
                  : cloneEngines[provider].languages.find((l) => l.tag === resolved.tag)?.name) &&
              previous.clone?.transcript?.revision === ref?.transcript?.revision &&
              (previous.script?.spokenText || previous.text) === (intended?.spokenText || p.text)
            )
              continue;
          }
          const unchanged = () =>
            documentNow().narration?.find((v) => v.id === p.id) === p &&
            !session.drafts.has(p.id) &&
            dictionary === JSON.stringify(documentNow().speechPreparation);
          if (!unchanged() || skip.current.has(p.id)) continue;
          setPending(p.id);
          const value = await renderParagraph(p.id, p.text, seed);
          if (!live()) {
            if (mounted.current && version !== routeVersion.current)
              notify("Voice changed. The previous reading is in speech history.");
            return;
          }
          if (skip.current.has(p.id)) continue;
          if (!unchanged()) {
            notify("Edited during generation. The earlier reading is in speech history.");
            continue;
          }
          if ([...results.values()].some((v) => v.sha256 === value.sha256))
            notify("This reading is identical to an earlier take.");
          remember(value);
          if (!queue) audition(value);
          updateRow(p.id, (row) => withTake(row, value), "Keep narration take");
          completed++;
          if (stream.current && safeToPlay()) playSequence((old) => [...old, p.id]);
          else stream.current = false;
        }
        if (queue && live())
          notify(
            completed
              ? "Generated " + completed + (completed === 1 ? " reading." : " readings.")
              : "No paragraphs needed a new take.",
          );
      }
    } finally {
      setProgress("");
      setPending("");
    }
  }
  const placement = cueSheet && cue ? dialoguePlacementReview(cueSheet, cue, activeTake) : undefined;
  const placed = placement?.clip;
  const replace = placement?.replace;
  const mixId = dub ? placed?.id : inserted ? lastInsertion?.clipId : undefined;
  const mixClip =
    mixId && (!dub || !replace)
      ? s.tracks.find((t) => t.clips.some((c) => c.id === mixId))?.clips.find((c) => c.id === mixId)
      : undefined;
  const previewOnce = !!reading && autoplay === reading.requestId;
  const scene = cueSheet && cue
    ? dialogueSceneReview(cueSheet, cues, cue, (key) => session.drafts.has(key) || s.cueDrafts.has(key))
    : undefined;
  const unavailable = provider !== stock && status?.available === false;
  const canGenerate =
    !mixing && !disabled && !locked && !!text.trim() && !validation && validForMode() && ready;
  function validForMode() {
    return !dub || (!!cue && validTranslation && !s.cueDrafts.has(cue.id));
  }
  const need = unavailable
    ? "Voice options"
    : provider === stock
      ? "Choose voice"
      : !ref
        ? "Add my voice"
        : required
          ? "Review words"
          : !status?.ready
            ? "Set up model"
            : "";
  const ids = takes(paragraph);
  const canInsert =
    !mixing &&
    !disabled &&
    !draft &&
    (dub
      ? !!cueRow?.approved && !long && activeTake?.id === cueRow.approved.id && validTranslation && !s.cueDrafts.has(id)
      : !!reading && !outdated);
  function approve() {
    if (!cue || !activeTake || long || !validTranslation || approved || draft || outdated) return;
    acceptDialogueTake(cue.id, activeTake.id);
    if (scene?.next) select(scene.next.id);
    else notify("Approved. Insert when ready.");
  }
  const message = problem || error || problemReading || validation;
  const alternatives = dub
    ? dialogue?.takes.map((t) => ({
        key: t.id,
        name: cueSheet?.voices.get(t.voiceId)?.speech?.voiceName || t.label,
        details: [
          t.duration.toFixed(2) + " s",
          cueRow?.approved?.id === t.id && "Approved",
          cueRow?.placed.some(({ clip }) => clip.dialoguePlacement?.takeId === t.id) && "On timeline",
        ].filter(Boolean).join(" · "),
        selected: t.id === activeTake?.id,
      })) || []
    : ids.map((key, i) => ({
        key,
        name: results.has(key) ? modelName(results.get(key)!.provider) : "Take " + (i + 1),
        details: "",
        selected: key === requestId,
      }));
  return (
    <>
      <Modal
        isOpen
        title="Speech & Voices"
        size="workspace"
        className="speech-frame"
        fullHeight
        onClose={() => (inspector ? setInspector(false) : open(null))}
        onKeyDown={onKeyDown}
      >
        <div className="speech-surface">
          <div className="app">
            <header className="row">
              <div className="row title">
                <AudioLines />
                <h1>Speech & Voices</h1>
              </div>
              <nav className="row" aria-label="Speech mode">
                <button className={!dub ? "here" : ""} aria-pressed={!dub} onClick={() => open("narrate")}>
                  <FileText />
                  Narrate
                </button>
                <button className={dub ? "here" : ""} aria-pressed={dub} onClick={() => open("dub")}>
                  <Clapperboard />
                  Dub to picture
                </button>
              </nav>
              <div className="row topactions">
                <button className="plain" disabled={dub && !!cue && castBlocked} onClick={() => show("voices")} aria-label="Voice library">
                  <Library />
                  <span className="extra">Voice library</span>
                </button>
                <i />
                <button
                  className="icon plain"
                  disabled={disabled || !canReplay(false)}
                  aria-label="Undo"
                  title="Undo"
                  onClick={() => replay(false)}
                >
                  <Undo2 />
                </button>
                <button
                  className="icon plain"
                  disabled={disabled || !canReplay(true)}
                  aria-label="Redo"
                  title="Redo"
                  onClick={() => replay(true)}
                >
                  <Redo2 />
                </button>
                <Pick
                  label="More speech tools"
                  value=""
                  caption="•••"
                  change={(p) => p && open(p as Panel)}
                  options={[
                    ["", "More tools"],
                    ["lyrics", "Timed lyrics & speech history"],
                    ["dialogue", "Dialogue, recording & translation"],
                    ["delivery", "Video & export"],
                    ["versions", "Versions & review"],
                    ["score", "Score exchange"],
                  ]}
                />
                <button className="icon plain" aria-label="Close Speech & Voices" onClick={() => open(null)}>
                  <X />
                </button>
              </div>
            </header>
            <div className={"workspace" + (dub ? " dub" : "") + (inspector ? " inspecting" : "")}>
              <section className="main">
                <button
                  className="drawer-toggle"
                  aria-expanded={inspector}
                  aria-controls="speech-options"
                  onClick={() => setInspector(true)}
                >
                  <Mic />
                  {languageName(resolved.tag)} · {label || "Choose voice"}
                  <ChevronRight />
                </button>
                {dub ? (
                  <>
                    <div className="row sub">
                      <b>Dialogue</b>
                      <span className="count">
                        {cues.length} {cues.length === 1 ? "cue" : "cues"}
                      </span>
                      <div className="fill" />
                      <button
                        disabled={disabled}
                        onClick={() => {
                          setWindowStart(Math.min(86399, state().transport.currentTime));
                          setNewLine(true);
                        }}
                      >
                        <Plus />
                        Line
                      </button>
                      <button onClick={() => open("dialogue")}>Import or edit cues</button>
                      <button onClick={() => open("delivery")}>Export</button>
                    </div>
                    <div className="cues" ref={listRef}>
                      {newLine && (
                        <div className="empty">
                          <b>
                            New line at {windowStart.toFixed(2)} s · {languageName(resolved.tag)}
                          </b>
                          <textarea
                            className="native w-full rounded bg-daw-panel p-2"
                            aria-label="New dialogue line"
                            value={line}
                            maxLength={1000}
                            onChange={(e) => setLine(e.target.value)}
                          />
                          <div className="row">
                            <button
                              className="primary"
                              disabled={disabled || !line.trim()}
                              onClick={() => run(addLine)}
                            >
                              Save line
                            </button>
                            <button onClick={() => setNewLine(false)}>Cancel</button>
                          </div>
                        </div>
                      )}
                      {!!cues.length && (
                        <div className="cueLabels">
                          <span>Speaker</span>
                          <span>Original</span>
                          <span>Dub</span>
                        </div>
                      )}
                      {!cues.length && !newLine && (
                        <div className="empty">
                          <b>Start with a timed line</b>
                          <p>
                            Import subtitles or mark dialogue against the picture. Assign a speaker and a
                            language to each line.
                          </p>
                          <button className="primary" disabled={disabled} onClick={() => run(importLines)}>
                            Import subtitles
                          </button>
                          <button onClick={() => open("dialogue")}>Dialogue CSV & picture transcript</button>
                        </div>
                      )}
                      {cues.map((v, i) => (
                        <div
                          id={"speech-cue-" + v.id}
                          className={"cue" + (v.id === id ? " selected" : "")}
                          key={v.id}
                          onClick={() => {
                            if (v.id !== id) select(v.id);
                          }}
                        >
                          <div className="who">
                            <b>
                              {doc.characters?.find((ch) => ch.id === v.dialogue?.characterId)?.name ||
                                "Line " + number(i)}
                            </b>
                            <small>{v.start.toFixed(2)} s · {v.dialogue?.language}</small>
                            {v.translation && !v.translation.selected && <span className="tag">Alternative</span>}
                            {cueSheet?.byId.get(v.id)?.approved && <span className="tag Approved">Approved</span>}
                          </div>
                          <p>{v.translation?.source.text || v.text}</p>
                          <textarea
                            aria-label={"Dub line " + (i + 1)}
                            className="native"
                            lang={v.dialogue?.language}
                            value={session.drafts.get(v.id)?.value ?? v.text}
                            readOnly={v.dialogue?.status === "approved" || s.recording}
                            onFocus={() => {
                              if (v.id !== id) select(v.id);
                            }}
                            onChange={(e) => edit(v.id, e.target.value, v.text)}
                            onBlur={() => commit(v.id)}
                          />
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="row sub">
                      <b>Script</b>
                      <span className="count">
                        {rows.length} {rows.length === 1 ? "paragraph" : "paragraphs"}
                      </span>
                      <div className="fill" />
                      {sequence.length > 0 ? (
                        <button onClick={stopScript}>Stop script</button>
                      ) : (
                        paragraphs.filter((p) => p.requestId).length > 1 && (
                          <button
                            disabled={s.recording || mixing}
                            onClick={() => {
                              const playable = paragraphs
                                .filter((p) => p.requestId && !session.drafts.has(p.id))
                                .map((p) => p.id);
                              if (playable.length) {
                                select(playable[0]);
                                playSequence(playable);
                              }
                            }}
                          >
                            Play script
                          </button>
                        )
                      )}
                      {paragraphs.length > 1 && (
                        <Pick
                          label="Generate script"
                          caption="Generate script"
                          value=""
                          disabled={disabled || !ready || mixing}
                          options={[
                            ["", "Apply selected voice to unlocked paragraphs"],
                            ["drafts", "Generate drafts"],
                            ["listen", "Generate drafts & listen"],
                            ["changed", "Generate missing or changed"],
                          ]}
                          change={(mode) => {
                            if (mode === "drafts" || mode === "listen" || mode === "changed")
                              run(() => generate(mode));
                          }}
                        />
                      )}
                      <button
                        disabled={rows.length >= 512 || s.recording}
                        onClick={() => {
                          if (!commit(id)) return;
                          add(true);
                          select(session.blank);
                          requestAnimationFrame(() =>
                            document.getElementById("speech-" + session.blank)?.focus(),
                          );
                        }}
                      >
                        <Plus />
                        Paragraph
                      </button>
                    </div>
                    <div className="paragraphs" ref={listRef}>
                      {rows.map((p, i) => {
                        const value = session.drafts.get(p.id)?.value ?? p.text;
                        const state =
                          pending === p.id
                            ? "Generating"
                            : session.drafts.has(p.id)
                              ? "Draft"
                              : p.requestId
                                ? p.review?.requestId === p.requestId
                                  ? "Review"
                                  : "Ready"
                                : "Draft";
                        return (
                          <div
                            className={"para" + (id === p.id ? " selected" : "")}
                            key={p.id}
                            onClick={() => {
                              if (p.id !== id) {
                                select(p.id);
                                stopScript();
                              }
                            }}
                          >
                            <span className="index">{number(i)}</span>
                            <textarea
                              id={"speech-" + p.id}
                              lang={resolved.tag}
                              aria-label={"Paragraph " + (i + 1)}
                              className="native"
                              rows={1}
                              value={value}
                              onSelect={(event) => {
                                const input = event.currentTarget;
                                session.cursor = {
                                  id: p.id,
                                  start: input.selectionStart,
                                  end: input.selectionEnd,
                                };
                              }}
                              readOnly={p.locked || s.recording}
                              placeholder="Type or paste your script here. Leave a blank line between paragraphs."
                              onFocus={() => {
                                select(p.id);
                                stopScript();
                              }}
                              onBlur={() => commit(p.id)}
                              onChange={(e) => edit(p.id, e.target.value, p.text || undefined)}
                            />
                            <div className="row lineend">
                              <span className={"tag " + state}>
                                {state === "Ready" && <Check />}
                                {state}
                              </span>
                              {progress && !p.locked && (
                                <button
                                  className="plain"
                                  aria-pressed={skipList.includes(p.id)}
                                  title="Skip this paragraph in the current queue"
                                  onClick={() => {
                                    skip.current.add(p.id);
                                    setSkipList([...skip.current]);
                                  }}
                                  disabled={skipList.includes(p.id)}
                                >
                                  {skipList.includes(p.id) ? "Skipped" : "Skip"}
                                </button>
                              )}
                              {!!p.text && (
                                <button
                                  className="icon plain"
                                  disabled={s.recording}
                                  title={p.locked ? "Unlock paragraph" : "Lock paragraph"}
                                  aria-label={(p.locked ? "Unlock" : "Lock") + " paragraph " + (i + 1)}
                                  onClick={() =>
                                    run(() =>
                                      updateRow(
                                        p.id,
                                        (v) => ({ ...v, locked: !v.locked }),
                                        "Toggle narration lock",
                                      ),
                                    )
                                  }
                                >
                                  {p.locked ? <Lock /> : <Unlock />}
                                </button>
                              )}
                              {id === p.id && !p.locked && !!p.text && (
                                <button
                                  className="icon plain"
                                  title="Delete paragraph"
                                  aria-label={"Delete paragraph " + (i + 1)}
                                  disabled={s.recording}
                                  onClick={() =>
                                    run(() => {
                                      session.drafts.delete(p.id);
                                      updateRow(p.id, () => undefined, "Delete narration paragraph");
                                    })
                                  }
                                >
                                  <Trash2 />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
                {s.recording && (
                  <div className="msg" role="status">
                    Finish recording to generate or insert speech.
                  </div>
                )}
                {unavailable && !audio && !s.recording && (
                  <div className="msg" role="status">
                    {status?.reason ||
                      "This model is unavailable here. You can still edit the script or use a recording."}
                  </div>
                )}
                {dub && cue && !validTranslation && (
                  <div className="msg" role="alert">
                    The source changed. Review its translation before generating.
                  </div>
                )}
                {message && !sheet && (
                  <div className="msg" role="alert">
                    {message}
                  </div>
                )}
                {notice && (
                  <div className="msg" role="status">
                    {notice}
                  </div>
                )}
                {job.busy && (
                  <div className="msg row" role="status">
                    {job.phase} {progress && " · " + progress}
                    <div className="fill" />
                    <button onClick={() => void recheckProductionTask()}>Recheck</button>
                    <button
                      onClick={() => {
                        cancel.current = true;
                        stopScript();
                        void cancelProductionTask();
                      }}
                    >
                      Cancel task
                    </button>
                  </div>
                )}
                <div className="player">
                  {dub && cue && scene && (
                    <CueLane
                      cues={scene.lane}
                      cue={cue}
                      duration={displayDuration}
                      estimated={!activeTake}
                      name={(line) =>
                        doc.characters?.find((ch) => ch.id === line.dialogue?.characterId)?.name ||
                        line.dialogue?.language ||
                        "Line"
                      }
                      select={select}
                    />
                  )}
                  <div className="row takehead">
                    <b>
                      {dub
                        ? cue
                          ? "Line " + number(cues.indexOf(cue))
                          : "Takes"
                        : "Paragraph " + number(rows.indexOf(paragraph))}
                    </b>
                    <div className="row takes">
                      {alternatives.map((t, i) => (
                        <button
                          key={t.key}
                          title={t.details ? t.name + " · " + t.details : t.name}
                          aria-pressed={t.selected}
                          className={"take" + (t.selected ? " active" : "")}
                          disabled={!dub && (locked || !!draft)}
                          onClick={() => {
                            setAutoplay("");
                            stopScript();
                            notify("");
                            if (dub) {
                              setAskReplace(false);
                              selectTake(t.key);
                            } else run(() => setReading(id, t.key));
                          }}
                        >
                          <em>{i < 26 ? String.fromCharCode(65 + i) : i + 1}</em>
                          {t.details ? (
                            <span className="dub-take-info">
                              <span>{t.name}</span>
                              <small>{t.details}</small>
                            </span>
                          ) : t.name}
                        </button>
                      ))}
                    </div>
                    <div className="fill" />
                    {(mixClip || mixing) && (
                      <button
                        className="plain"
                        disabled={disabled}
                        title="Play this placement through the current track effects and timeline mix"
                        onClick={() =>
                          run(async () => {
                            setAutoplay("");
                            stopScript();
                            if (mixing) return stopDialogueRehearsal();
                            if (mixClip)
                              await rehearseDialogueRange(mixOwner, {
                                start: mixClip.startTime,
                                end: mixClip.startTime + mixClip.duration,
                              });
                          })
                        }
                      >
                        {mixing ? "Stop mix" : "Play in mix"}
                      </button>
                    )}
                    {alternatives.length > 1 && (
                      <button
                        className={"plain " + (match ? "on" : "")}
                        aria-pressed={match}
                        title="Match preview RMS levels. Inserted audio stays unchanged."
                        onClick={() => setMatch((v) => !v)}
                      >
                        Match levels
                      </button>
                    )}
                    {!dub &&
                      reading?.seed !== undefined &&
                      reading.provider === provider &&
                      ref?.id === reading.clone?.id &&
                      ref?.transcript?.revision === reading.clone?.transcript?.revision &&
                      reading.provider !== stock &&
                      engineLanguageTag(reading.provider, reading.language) === resolved.tag &&
                      !outdated && (
                        <button
                          className="plain"
                          title={"Reuse seed " + reading.seed}
                          disabled={!canGenerate}
                          onClick={() => run(() => generate(false, reading.seed))}
                        >
                          Reproduce
                        </button>
                      )}
                    {audio && (
                      <button className="plain" disabled={!canGenerate} onClick={() => run(() => generate())}>
                        <Plus />
                        New take
                      </button>
                    )}
                  </div>
                  {mixing ? (
                    <div className="emptywave" role="status">
                      Playing the timeline with track effects
                    </div>
                  ) : audio && !sheet && !repair && !directing ? (
                    <SpeechPlayer
                      match={match}
                      key={id + requestId + activeTake?.id + !!sequence.length}
                      audio={audio}
                      autoPlay={(previewOnce || sequence[0] === id) && safeToPlay()}
                      reviewAt={!dub && hasFlag ? flag.at : undefined}
                      onPosition={(time) => {
                        playPosition.current = time;
                      }}
                      onStop={() => {
                        setAutoplay("");
                        stopScript();
                      }}
                      onEnd={() => {
                        if (previewOnce) setAutoplay("");
                        if (sequence[0] !== id) return;
                        if (!safeToPlay()) stopScript();
                        else playSequence((prev) => prev.slice(1));
                      }}
                    />
                  ) : (
                    <div className="emptywave">
                      {pending
                        ? "Generating speech…"
                        : requestId
                          ? "Opening take…"
                          : "Generate a take to listen before inserting."}
                    </div>
                  )}
                </div>
              </section>
              <aside id="speech-options" className={dub ? "picture" : "settings"}>
                <button className="drawer-toggle" onClick={() => setInspector(false)}>
                  Back to {dub ? "dialogue" : "script"} <X />
                </button>
                {dub && (
                  <>
                    {doc.video || s.tracks.some((t) => t.linkedVideoOwner) ? (
                      <VideoReferencePreview />
                    ) : (
                      <button onClick={() => open("delivery")}>
                        <Clapperboard />
                        Add video reference
                      </button>
                    )}
                    {cue && (
                      <div className="timemeter">
                        <div className="row timing">
                          <b>{duration.toFixed(2)} s available</b>
                          <span className="fill" />
                          <span className={difference > 1e-7 ? "warn" : "green"}>
                            {activeTake
                              ? activeTake.duration.toFixed(2) + " s"
                              : "Est. " + displayDuration.toFixed(1) + " s"}
                          </span>
                        </div>
                        <div className="bar">
                          <i
                            style={{
                              width: Math.min(100, (100 * displayDuration) / duration) + "%",
                              background: difference > 1e-7 ? "#efad56" : "var(--green)",
                            }}
                          />
                        </div>
                        {!validTranslation && <p>Source changed. Review translation in Dialogue.</p>}
                        <div className="row timing-summary">
                          <span className={difference > 1e-7 ? "warn" : ""} role="status">
                            {!activeTake && "Estimate · "}
                            {Math.abs(difference).toFixed(2)} s {difference > 1e-7 ? "over" : "spare"}
                          </span>
                          <button
                            className="link"
                            disabled={s.recording}
                            onClick={() => run(() => state().seekTo(cue.start))}
                          >
                            Go to cue
                          </button>
                        </div>
                        {long && <p>Shorten the line or extend its end. Other speakers can overlap.</p>}
                        {long && activeTake && (
                          <button
                            disabled={disabled || locked || !!draft || cue.start + activeTake.duration > 86400}
                            onClick={() =>
                              run(() =>
                                saveDialogueCue({
                                  ...cue,
                                  end: cue.start + activeTake.duration,
                                  dialogue: { ...dialogue!, accepted: null, status: "needs-review" },
                                }),
                              )
                            }
                          >
                            Extend to take
                          </button>
                        )}
                        {long && canFit && reading && !reading.fit && (
                          <button
                            disabled={disabled || locked}
                            onClick={() =>
                              run(async () => keepCue(await speech.fitSpeechResult(reading.requestId)))
                            }
                          >
                            Fit to cue
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
                {dub && cue && dialogue && !!doc.characters?.length && (
                  <div className="control">
                    <label>Speaker</label>
                    <Pick
                      label="Line speaker"
                      value={dialogue.characterId}
                      disabled={castBlocked}
                      options={[
                        ["", "Unassigned"],
                        ...doc.characters.map((ch) => [ch.id, ch.name] as [string, string]),
                      ]}
                      change={(characterId) =>
                        run(() => {
                          saveDialogueCue({
                            ...cue,
                            voiceOverride: undefined,
                            dialogue: { ...dialogue, characterId, accepted: null, status: "needs-review" },
                          });
                          setLineChoice(undefined);
                        })
                      }
                    />
                  </div>
                )}
                <div className="control">
                  <label>Language</label>
                  <Pick
                    label="Output language"
                    value={resolved.tag}
                    options={[...new Set([resolved.tag, ...catalogue.tags])].map((v) => [v, languageName(v)])}
                    disabled={dub && !!dialogue && (dialogue.language !== "und" || castBlocked)}
                    change={(v) => choose(choiceForLanguage(v, current, catalogue.refs, catalogue.statuses))}
                  />
                </div>
                <div className="control">
                  <label>
                    {reading && reading.voiceId !== (voice?.id || ref?.id) ? "Voice for next take" : "Voice"}
                  </label>
                  <button
                    className="voicepick"
                    aria-describedby={dub && cue ? "dub-voice-guidance" : undefined}
                    disabled={dub && !!cue && castBlocked}
                    onClick={() => show("voices")}
                  >
                    <span className="avatar" aria-hidden="true">{label?.[0] || <Mic />}</span>
                    <span className="desc">
                      <strong>{label || "Choose a voice"}</strong>
                      <small>{voiceSource} · {ready ? "Ready" : need}</small>
                    </span>
                    <ChevronRight />
                  </button>
                  {!!compatible.length && !unavailable && (
                    <div className="row voice-actions">
                      {ref && (
                        <button className="link" disabled={dub && !!cue && castBlocked} onClick={() => show("words")}>
                          <BookOpen />
                          {ref.transcript?.sha256 ? "Review words" : "Add words"}
                        </button>
                      )}
                      <button className="link" disabled={dub && !!cue && castBlocked} onClick={() => show("add")}>
                        <Plus />
                        Add my voice
                      </button>
                    </div>
                  )}
                </div>
                {dub && cue && (
                  <div className="dub-cast" role="group" aria-label="Save voice choice">
                    {!useBinding && ready && (
                      <>
                        <button disabled={castBlocked} aria-describedby="dub-voice-guidance" onClick={() => run(() => cast(true))}>
                          This line
                        </button>
                        {character && (
                          <button disabled={castBlocked} onClick={() => run(() => cast(false))}>
                            Use for character
                          </button>
                        )}
                      </>
                    )}
                    {binding && !useBinding && (
                      <button className="link" disabled={castBlocked} onClick={restoreSavedVoice} title={binding.voiceName}>
                        Use saved voice
                      </button>
                    )}
                    {useBinding && cue.voiceOverride && (
                      <button className="link" disabled={castBlocked} onClick={() => run(resetLineVoice)}>
                        Clear line override
                      </button>
                    )}
                    <small id="dub-voice-guidance">
                      {locked
                        ? "Reopen the line to change its voice."
                        : s.cueDrafts.has(id)
                          ? "Save the pending changes in Dialogue before choosing a voice."
                          : useBinding && cue.voiceOverride
                            ? "Only new takes of this line use this voice."
                            : "For a different delivery, choose another recording of the same actor and select This line."}
                    </small>
                  </div>
                )}
                {!!resolved.providers.length && (
                  <div className="control">
                    <label>{reading && reading.provider !== provider ? "Model for next take" : "Model"}</label>
                    <Pick
                      label="Speech model"
                      value={provider}
                      disabled={dub && !!cue && castBlocked}
                      options={resolved.providers.map((p) => [p, modelName(p)])}
                      change={(v) =>
                        choose({
                          tag: resolved.tag,
                          provider: v as Provider,
                          id: v !== stock ? ref?.id : undefined,
                        })
                      }
                    />
                    {provider !== stock &&
                      (status?.ready ? (
                        <small className="state">
                          <i />
                          {status.device ? "Ready · " + status.device.toUpperCase() : "Ready on this device"}
                        </small>
                      ) : (
                        <button className="link" disabled={disabled || (dub && !!cue && castBlocked)} onClick={setupModel}>
                          {unavailable ? "Check availability" : "Set up " + modelName(provider)}
                        </button>
                      ))}
                  </div>
                )}
                {useBinding && binding && (!ready || binding.voiceId !== (voice?.id || ref?.id)) && (
                  <p className="notice">
                    {cue.voiceOverride ? "Line voice unavailable." : "Character voice unavailable."} Choose another voice or check its setup.
                  </p>
                )}
                <div className="rule" />
                <div>
                  {dub && cue && (
                    <>
                      <button
                        className="railrow plain"
                        disabled={disabled || !!draft || s.cueDrafts.has(id) || !validTranslation}
                        title="Direct a performance for this saved line"
                        onClick={() => {
                          show(null);
                          setDirecting(true);
                        }}
                      >
                        <Clapperboard />
                        Direct line
                        <span className="fill" />
                        <ChevronRight />
                      </button>
                      {dialogue?.direction && (
                        <p className="notice break-words" dir="auto">{dialogue.direction}</p>
                      )}
                    </>
                  )}
                  <button className="railrow plain" onClick={() => show("pronounce")}>
                    <BookOpen />
                    Pronunciation
                    <span className="fill" />
                    <ChevronRight />
                  </button>
                  {spoken && spoken !== text.trim() && (
                    <p className="notice">
                      Spoken as
                      <br />
                      {spoken}
                    </p>
                  )}
                  {outdated && (
                    <div className="notice">
                      {dub
                        ? "This take no longer matches the words, speaker or language. Choose another take or generate again."
                        : "This take uses earlier words. Generate again for the current script."}
                      {!dub && reading && reading.text !== text.trim() && !locked && (
                        <button
                          className="link"
                          disabled={disabled || !!draft}
                          onClick={() =>
                            run(() =>
                              updateRow(id, (p) => ({ ...p, text: reading.text }), "Restore narration wording"),
                            )
                          }
                        >
                          Restore take text
                        </button>
                      )}
                    </div>
                  )}
                  <button className="railrow plain" disabled={disabled} onClick={setupModel}>
                    AI Tools Setup
                    <span className="fill" />
                    <ChevronRight />
                  </button>
                  {!dub && (
                    <button
                      className="railrow plain"
                      disabled={!text.trim() || locked || disabled}
                      onClick={() => commit(id, true)}
                    >
                      <Scissors />
                      Split by sentence
                    </button>
                  )}
                  {!dub && reading && !draft && !outdated && (
                    <button
                      className="railrow plain"
                      disabled={disabled || locked}
                      onClick={() => {
                        const at = Math.min(reading.duration, Math.max(0, playPosition.current));
                        if (flag && !hasFlag) run(() => setReading(id, flag.requestId));
                        else
                          run(() =>
                            updateRow(
                              id,
                              (p) => ({
                                ...p,
                                review: hasFlag ? undefined : { requestId: reading.requestId, at },
                              }),
                              "Mark narration review point",
                            ),
                          );
                      }}
                    >
                      {hasFlag
                        ? "Clear review at " + flag.at.toFixed(1) + " s"
                        : flag
                          ? "Go to flagged take"
                          : "Flag for review"}
                    </button>
                  )}
                  {!dub &&
                    reading &&
                    sentenceRanges(reading.text).length > 1 &&
                    !locked &&
                    !outdated &&
                    !draft &&
                    (reading.script ? (
                      <p className="notice">Regenerate the whole paragraph to keep pronunciation changes.</p>
                    ) : reading.provider !== provider || reading.voiceId !== (voice?.id || ref?.id) ? (
                      <p className="notice">Choose the original voice to replace a sentence.</p>
                    ) : (
                      <button
                        className="railrow plain"
                        disabled={!canGenerate}
                        onClick={() => {
                          warn("");
                          clearError();
                          setAutoplay("");
                          playSequence([]);
                          setRepair(reading);
                        }}
                      >
                        <Scissors />
                        Replace a sentence
                      </button>
                    ))}
                  {dub && (
                    <button className="railrow plain" onClick={() => open("dialogue")}>
                      Speakers & translation
                      <ChevronRight />
                    </button>
                  )}
                  <small>
                    {text.length} / {limit} characters
                  </small>
                </div>
              </aside>
            </div>
            <footer className="row">
              {dub && !approved ? (
                <span className="muted">
                  {scene?.approved ?? 0} of {scene?.count ?? 0} approved{cue ? " · " + languageOf(cue) : ""}
                </span>
              ) : dub && placement && !askReplace ? (
                <span className="dub-track" title={placement.track.name}>On {placement.track.name}</span>
              ) : (
                <>
                  <span className="muted">{dub && askReplace ? "Copy to" : "Insert on"}</span>
                  <Pick
                    label="Destination track"
                    value={destination}
                    options={[
                      ["", "New audio track"],
                      ...candidates.map((t) => [t.id, t.name] as [string, string]),
                    ]}
                    change={(v) => {
                      session.target = v;
                      setTarget(v);
                    }}
                  />
                  {dub ? <span className="playpos">at cue start</span> : <PlayheadTime />}
                </>
              )}
              <div className="fill" />
              {dub && approved && cue && scene && scene.count > 1 && !askReplace && (
                <button
                  disabled={disabled || !!scene.blocker}
                  title={scene.blocker || "Place all approved lines for this language on one new audio track"}
                  onClick={() =>
                    run(async () => {
                      await insertDialogueScene(languageOf(cue));
                      notify("Scene inserted on a new audio track.");
                    })
                  }
                >
                  Insert scene
                </button>
              )}
              {dub && approved && cue && dialogue && !askReplace && (
                <button
                  disabled={disabled}
                  onClick={() =>
                    run(() => saveDialogueCue({ ...cue, dialogue: { ...dialogue, status: "needs-review" } }))
                  }
                >
                  Reopen line
                </button>
              )}
              {askReplace && replace && (
                <>
                  <button onClick={() => setAskReplace(false)}>Cancel</button>
                  <button
                    disabled={!canInsert}
                    onClick={() =>
                      run(async () => {
                        await insertAcceptedDialogue(id, destination, true);
                        setAskReplace(false);
                        notify("Independent copy inserted. Both readings are on the timeline.");
                      })
                    }
                  >
                    Keep both
                  </button>
                </>
              )}
              {dub && !!activeTake && !approved && !draft && !outdated && (
                <button
                  className="primary cta"
                  disabled={disabled || long || !validTranslation || s.cueDrafts.has(id)}
                  title={s.cueDrafts.has(id) ? "Save the line in Dialogue before approving." : undefined}
                  onClick={() => run(approve)}
                >
                  Approve & next
                </button>
              )}
              {inserted && (
                <button
                  onClick={() => {
                    const live = state();
                    live.setScroll(Math.max(0, lastInsertion.start * live.pixelsPerSecond - 80), live.scrollY);
                    open(null);
                  }}
                >
                  View timeline
                </button>
              )}
              {dub && activeTake && !approved && !draft && !outdated ? null : !ready &&
                (!audio || outdated || !!draft) ? (
                <button
                  className="primary cta"
                  disabled={disabled}
                  onClick={() => {
                    if (unavailable || provider === stock) show("voices");
                    else if (!ref) show("add");
                    else if (required) show("words");
                    else setupModel();
                  }}
                >
                  {need}
                </button>
              ) : (!audio || outdated || !!draft) && !locked ? (
                <button className="primary cta" disabled={!canGenerate} onClick={() => run(() => generate())}>
                  <AudioLines />
                  Generate speech
                </button>
              ) : (
                <button
                  className="primary cta"
                  disabled={!canInsert || (!!placement?.blocker && (!replace || askReplace))}
                  title={placement?.blocker || (dub && approved && cueRow?.approved?.id !== activeTake?.id
                    ? "Select the approved take or reopen this line to change it."
                    : undefined)}
                  onClick={() =>
                    run(async () => {
                      if (inserting.current) return;
                      inserting.current = true;
                      try {
                        if (dub) {
                          if (replace && !askReplace) {
                            setAskReplace(true);
                            notify(placement?.blocker ||
                              "Replace this line’s current placement? The previous take will remain available.");
                            return;
                          }
                          await insertAcceptedDialogue(id, destination);
                          setAskReplace(false);
                          notify(replace
                            ? "Replaced the timeline clip. Undo restores the previous placement."
                            : placed
                              ? "Selected the existing timeline clip."
                              : "Inserted on the timeline. Undo removes this placement.");
                          return;
                        } else {
                          if (
                            inserted &&
                            lastInsertion.target === destination &&
                            Math.abs(lastInsertion.start - state().transport.currentTime) < 0.001 &&
                            !confirmCopy
                          ) {
                            setConfirmCopy(true);
                            notify("This take is already here. Confirm to add another copy.");
                            return;
                          }
                          const placement = await speech.insertNarration(reading!.requestId, destination);
                          if (placement)
                            setLastInsertion({
                              request: reading!.requestId,
                              clipId: placement.clipId,
                              target: destination,
                              start: placement.start,
                            });
                          setConfirmCopy(false);
                        }
                        notify("Inserted on the timeline. Undo removes this placement.");
                      } finally {
                        inserting.current = false;
                      }
                    })
                  }
                >
                  {dub
                    ? replace
                      ? askReplace
                        ? "Confirm replacement"
                        : "Replace on timeline"
                      : placed
                        ? "Select placement"
                        : "Insert on timeline"
                    : inserted && confirmCopy
                      ? "Confirm another copy"
                      : "Insert at playhead"}
                </button>
              )}
            </footer>
          </div>
        </div>
      </Modal>
      {repair && (
        <SentenceRepair
          reading={repair}
          run={run}
          error={error}
          blocked={disabled}
          limit={limit}
          close={() => {
            clearError();
            setRepair(undefined);
          }}
          generate={(words) => renderParagraph(id, words)}
          apply={(value) => {
            updateRow(
              id,
              (p) => {
                if (p.locked || p.requestId !== repair.requestId)
                  throw Error("Choose the original paragraph and try again.");
                return withTake(p, value);
              },
              "Replace narration sentence",
            );
            remember(value);
            setRepair(undefined);
            setInspector(false);
            notify("Sentence replaced. Undo restores the previous reading.");
          }}
        />
      )}
      {dub && cue && directing && (
        <LinePerformance
          key={cue.id}
          cue={cue}
          blocked={disabled || !!draft || s.cueDrafts.has(id) || !validTranslation}
          onClose={() => setDirecting(false)}
          onSaved={(takeId) => {
            setDirecting(false);
            if (takeId) {
              selectTake(takeId);
              notify("New performance added. Your voice assignment and approved take are unchanged.");
            } else notify("Line direction saved.");
          }}
        />
      )}
      {sheet && (
        <SpeechDialog
          lineId={dub ? cue?.id : paragraph.text ? id : undefined}
          characterId={dub ? character?.id : undefined}
          text={text}
          sheet={sheet}
          show={show}
          choice={resolved}
          choose={choose}
          catalogue={catalogue}
          blocked={disabled}
          run={run}
          clip={clip}
          error={error}
        />
      )}
    </>
  );
}

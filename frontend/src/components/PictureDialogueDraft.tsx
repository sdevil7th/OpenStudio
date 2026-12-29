import { useEffect, useId, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import {
  applyPictureDraft,
  draftPictureDialogue,
  hasPictureDialogue,
  mergeDraftLines,
  pictureDraftMatchesClip,
  splitDraftLine,
  updatePictureDraft,
  type PictureDraft,
  type PictureDraftLine,
} from "../services/pictureDialogue";
import { openModelSetup } from "../services/aiSetup";
import { useLanguageModelStatus, whisperTarget } from "../services/languageSetup";
import { referenceTranscriptionStatus } from "../services/referenceTranscript";
import type { AlignmentLanguage } from "../utils/speechWordTiming";
import { rehearseDialogueRange, stopDialogueRehearsal } from "../services/dialogueRehearsal";
import { useDialogueRehearsal } from "../store/dialogueRehearsalStore";
import { getProjectEpoch } from "../utils/projectLifetime";
import { LinkedVideoPlayback } from "./LinkedVideoPlayback";
import { Button, Input, NativeSelect, Textarea } from "./ui";

type Props = { disabled: boolean; run: (task: () => unknown) => void; onImported: (id: string) => void };
export function PictureDialogueDraft(props: Props) {
  const epoch = useDAWStore(getProjectEpoch);
  return <ProjectPictureDraft key={epoch} {...props} />;
}

function ProjectPictureDraft(props: Props) {
  const tracks = useDAWStore((s) => s.tracks);
  const draft = useDAWStore((s) => s.pictureDialogueDraft);
  const selected = useDAWStore(useShallow((s) => s.selectedClipIds));
  const [id, setId] = useState("");
  const pictures = tracks
    .filter((t) => t.linkedVideoOwner)
    .flatMap((t) => t.clips.filter(hasPictureDialogue));
  const clip = draft
    ? pictures.find((c) => c.id === draft.clipId)
    : pictures.find((c) => c.id === id) ?? pictures.find((c) => selected.includes(c.id)) ?? pictures[0];
  const [open, setOpen] = useState(!!draft);
  const reviewedClipId = draft?.clipId;
  useEffect(() => {
    if (reviewedClipId) setOpen(true);
  }, [reviewedClipId]);
  return (
    <details
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open && clip) setId(clip.id);
      }}
    >
      <summary>Draft cues from picture</summary>
      {open &&
        (!clip && !draft ? (
          <p className="text-xs">Import a linked picture with source audio in Video &amp; Export.</p>
        ) : draft ? (
          <p className="break-words text-xs">Reviewing {draft.clipName}. This draft stays in this open project tab. Import the cues before closing the project to keep them.</p>
        ) : (
            <NativeSelect
              label="Picture to transcribe"
              disabled={props.disabled}
              value={clip!.id}
              options={pictures.map((c) => ({
                value: c.id,
                label: c.name + " · " + c.startTime.toFixed(2) + " s",
              }))}
              onChange={(v) => setId(String(v))}
            />
        ))}
      {(clip || draft) && open && (
        <DraftEditor key={draft?.clipId ?? clip!.id} clip={clip} draft={draft} {...props} />
      )}
    </details>
  );
}

function DraftEditor({
  clip,
  draft,
  disabled,
  run,
  onImported,
}: Props & { clip?: AudioClip; draft: PictureDraft | null }) {
  const [start, setStart] = useState(draft?.start ?? clip!.startTime),
    [end, setEnd] = useState(draft?.end ?? (clip!.startTime + Math.min(300, clip!.duration)));
  const [language, setLanguage] = useState<AlignmentLanguage>(draft?.language ?? "en"),
    [mode, setMode] = useState<"mix" | "microphones">(draft?.channelMode ?? "mix");
  const [checkModel, setCheckModel] = useState(false);
  const { status: model, error: modelError, retry } = useLanguageModelStatus(checkModel ? whisperTarget(language) : undefined);
  const [showFrame, setShowFrame] = useState(false);
  const characters = useDAWStore(
    useShallow((s) => (s.productionDocument.characters ?? []).map((c) => c.name)),
  );
  const alive = useRef(false),
    listId = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const rehearsalId = "picture-draft-" + (draft?.clipId ?? clip!.id);
  const rehearsing = useDialogueRehearsal((s) => s.active && s.cueId === rehearsalId);
  useEffect(
    () => () => {
      if (useDialogueRehearsal.getState().cueId === rehearsalId) void stopDialogueRehearsal();
    },
    [rehearsalId],
  );
  const locked = disabled || !!draft;
  const lines = draft?.lines ?? [],
    index = Math.max(0, lines.findIndex(line => line.id === draft?.selectedLineId)),
    current = lines[index];
  const matchesSource = !!draft && pictureDraftMatchesClip(draft, clip);
  function replace(rows: PictureDraftLine[], newIndex = index) {
    if (draft) {
      const row = rows[Math.min(Math.max(0, newIndex), rows.length - 1)];
      updatePictureDraft(draft, { lines: rows, selectedLineId: row?.id ?? "" });
    }
  }
  function edit(fields: Partial<PictureDraftLine>) {
    replace(lines.map((row, i) => (i === index ? { ...row, ...fields } : row)));
  }
  function discard() {
    if (rehearsing) void stopDialogueRehearsal();
    if (draft) updatePictureDraft(draft, null);
    setShowFrame(false);
  }
  const withinRange = (time: number) => matchesSource && time >= draft!.start && time <= draft!.end + 1e-8;
  function spot(time: number) {
    useDAWStore.getState().seekTo(time);
    setShowFrame(true);
  }
  return (
    <section aria-label="Picture dialogue draft" className="space-y-2 p-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          type="number"
          label="Draft range start (timeline seconds)"
          step={0.001}
          value={draft?.start ?? (Number.isFinite(start) ? start : "")}
          disabled={locked}
          onChange={(e) => setStart(e.target.valueAsNumber)}
        />
        <Input
          type="number"
          label="Draft range end (timeline seconds)"
          step={0.001}
          value={draft?.end ?? (Number.isFinite(end) ? end : "")}
          disabled={locked}
          onChange={(e) => setEnd(e.target.valueAsNumber)}
        />
        <NativeSelect
          label="Transcription language"
          value={draft?.language ?? language}
          disabled={locked}
          onChange={(v) => {
            setLanguage(v as AlignmentLanguage);
            setCheckModel(false);
          }}
          options={[
            { value: "en", label: "English" },
            { value: "es", label: "Spanish" },
            { value: "de", label: "German" },
          ]}
        />
        <NativeSelect
          label="Soundtrack channels"
          value={draft?.channelMode ?? mode}
          disabled={locked}
          onChange={(v) => setMode(v as typeof mode)}
          options={[
            { value: "mix", label: "Mixed soundtrack" },
            { value: "microphones", label: "Isolated left and right microphones" },
          ]}
        />
      </div>
      <p className="text-xs">
        Choose up to five minutes. Isolated microphones draft each channel separately and preserve overlapping
        turns. Assign speakers by ear for a mixed soundtrack.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={locked || (checkModel && !model && !modelError)}
          onClick={() => checkModel ? retry() : setCheckModel(true)}>
          Check transcription model
        </Button>
        {model && !model.ready && model.available && (
          <Button disabled={locked} onClick={() => openModelSetup(whisperTarget(language))}>
            Set up transcription in AI Tools
          </Button>
        )}
        <Button
          disabled={locked}
          onClick={() =>
            run(async () => {
              if (!clip) return;
              const status = model ?? await referenceTranscriptionStatus(language);
              if (!alive.current) return;
              if (!status.available) throw new Error("Local transcription is unavailable on this system.");
              if (!status.ready) {
                setCheckModel(true);
                openModelSetup(whisperTarget(language));
                return;
              }
              await draftPictureDialogue(clip.id, start, end, language, mode);
            })
          }
        >
          Transcribe picture range
        </Button>
      </div>
      {modelError && <p role="alert" className="text-xs">{modelError}</p>}
      {model && <p role="status" className="text-xs">
        {model.ready ? "Transcription model ready." : model.available
          ? "Transcription model requires setup." : "Local transcription is unavailable on this system."}
      </p>}
      {draft && (
        <>
          {!matchesSource && <p role="status">The picture changed or is unavailable. Restore the original clip and timing to import this draft, or copy your edits before discarding it.</p>}
          {!lines.length && <p role="status">No draft lines in this range.</p>}
          {current && (
            <>
              <NativeSelect
                label="Draft line"
                value={current.id}
                disabled={disabled}
                options={lines.map((r, i) => ({
                  value: r.id,
                  label: i + 1 + ". " + r.start.toFixed(2) + " s · " + r.text.slice(0, 55),
                }))}
                onChange={(v) => updatePictureDraft(draft, { lines, selectedLineId: String(v) })}
              />
              <Input
                label="Draft speaker"
                value={current.speaker}
                list={listId}
                disabled={disabled}
                maxLength={100}
                onChange={(e) => edit({ speaker: e.target.value })}
                placeholder="Unassigned"
              />
              <datalist id={listId}>
                {characters.map((v, i) => (
                  <option key={i} value={v} />
                ))}
              </datalist>
              <Textarea
                label="Draft line text"
                value={current.text}
                maxLength={1000}
                disabled={disabled}
                fullWidth
                onChange={(e) => edit({ text: e.target.value })}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  label="Draft line start"
                  type="number"
                  step={0.001}
                  value={Number.isFinite(current.start) ? current.start : ""}
                  disabled={disabled}
                  onChange={(e) => edit({ start: e.target.valueAsNumber })}
                />
                <Input
                  label="Draft line end"
                  type="number"
                  step={0.001}
                  value={Number.isFinite(current.end) ? current.end : ""}
                  disabled={disabled}
                  onChange={(e) => edit({ end: e.target.valueAsNumber })}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={disabled || !withinRange(current.start)}
                  onClick={() => spot(current.start)}
                >
                  Show line start
                </Button>
                <Button
                  disabled={disabled || !withinRange(current.end)}
                  onClick={() => spot(current.end)}
                >
                  Show line end
                </Button>
                {rehearsing ? (
                  <Button onClick={() => run(stopDialogueRehearsal)}>Stop line playback</Button>
                ) : (
                  <Button
                    disabled={disabled || !withinRange(current.start) || !withinRange(current.end) || current.end <= current.start}
                    onClick={() =>
                      run(() => {
                        setShowFrame(true);
                        return rehearseDialogueRange(rehearsalId, current);
                      })
                    }
                  >
                    Play line with picture
                  </Button>
                )}
                <Button
                  disabled={disabled || lines.length >= 256}
                  onClick={() =>
                    run(() =>
                      replace([
                        ...lines.slice(0, index),
                        ...splitDraftLine(current, useDAWStore.getState().transport.currentTime),
                        ...lines.slice(index + 1),
                      ]),
                    )
                  }
                >
                  Split at playhead
                </Button>
                <Button
                  disabled={disabled || index + 1 >= lines.length}
                  onClick={() =>
                    run(() =>
                      replace([
                        ...lines.slice(0, index),
                        mergeDraftLines(current, lines[index + 1]),
                        ...lines.slice(index + 2),
                      ]),
                    )
                  }
                >
                  Merge with next line
                </Button>
                <Button disabled={disabled} onClick={() => replace(lines.filter((_, i) => i !== index))}>
                  Remove draft line
                </Button>
              </div>
              {showFrame && matchesSource && <LinkedVideoPlayback clip={clip} />}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={disabled || !lines.length || !matchesSource}
              onClick={() =>
                run(async () => {
                  const first = await applyPictureDraft(draft);
                  if (alive.current) {
                    setShowFrame(false);
                    onImported(first);
                  }
                })
              }
            >
              Import reviewed cues ({lines.length})
            </Button>
            <Button disabled={disabled} onClick={discard}>
              Discard picture draft
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

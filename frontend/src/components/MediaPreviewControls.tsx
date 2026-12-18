import { useEffect, useRef, useState, type Ref } from "react";
import { Play, Square } from "lucide-react";
import type { MediaPreviewState } from "../services/mediaPreview";
import { ProfiledRangeInput } from "./ui/ProfiledRangeInput";

export function MediaPreviewControls({ preview, onPlay, onStop, onSeek, onVolume, playButtonRef }: {
  preview: MediaPreviewState;
  onPlay: () => void;
  onStop: () => void;
  onSeek: (seconds: number) => void;
  onVolume: (decibels: number) => void;
  playButtonRef?: Ref<HTMLButtonElement>;
}) {
  const [seekDraft, setSeekDraft] = useState<number | null>(null);
  const seekRef = useRef<number | null>(null);
  const clearDraft = () => { seekRef.current = null; setSeekDraft(null); };
  useEffect(clearDraft, [preview.path]);
  const active = preview.state === "playing" || preview.state === "loading";
  const time = (seconds: number) => `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
  const commitSeek = () => {
    if (seekRef.current === null) return;
    onSeek(seekRef.current);
    clearDraft();
  };
  return (
    <section aria-label="Audio preview" className="shrink-0 border-t border-neutral-700 bg-neutral-900 p-2 text-xs text-neutral-300">
      <div className="flex items-center gap-2">
        <button ref={playButtonRef} type="button" aria-label={active ? "Stop audio preview" : "Replay audio preview"}
          disabled={!preview.path || preview.state === "error"}
          onClick={active ? onStop : onPlay}
          className="flex size-8 shrink-0 items-center justify-center rounded bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-400">
          {active ? <Square size={14} /> : <Play size={14} />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate" title={preview.path}>{preview.path.split(/[/\\]/).pop() || "Choose a file to preview"}</div>
          <div role="status" className="text-[10px] text-neutral-400">
            {preview.state === "loading" ? "Loading audio…" : preview.state === "playing" ? "Playing preview" : preview.state === "ended" ? "Preview finished" : preview.state === "stopped" ? "Preview stopped" : "Audio preview"}
          </div>
        </div>
      </div>
      {preview.error && <p role="alert" className="my-2 break-words text-xs text-orange-300">{preview.error}</p>}
      <div className="flex items-center gap-2">
        <ProfiledRangeInput aria-label="Preview position" min={0} max={preview.duration || 1} step={0.01} wheelPolicy="navigation"
          value={seekDraft ?? preview.position} disabled={preview.duration <= 0 || preview.state === "loading" || preview.state === "error"}
          onValueChange={value => { seekRef.current = value; setSeekDraft(value); }} onCommitEdit={commitSeek}
          onPointerCancel={clearDraft}
          className="h-7 min-w-0 flex-1 accent-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400" />
        <span className="shrink-0 text-[10px] tabular-nums text-neutral-400">{time(seekDraft ?? preview.position)} / {time(preview.duration)}</span>
      </div>
      <label className="mt-1 flex items-center gap-2">
        <span className="shrink-0">Level</span>
        <ProfiledRangeInput aria-label="Preview volume" min={-60} max={0} step={1} value={preview.volumeDb}
          disabled={!preview.path} onValueChange={onVolume}
          className="h-7 min-w-0 flex-1 accent-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400" />
        <span className="w-12 shrink-0 text-right tabular-nums">{preview.volumeDb <= -60 ? "Mute" : `${preview.volumeDb} dB`}</span>
      </label>
      <p className="mt-1 text-[10px] text-neutral-400">Output 1–2 · follows master level · bypasses FX</p>
    </section>
  );
}

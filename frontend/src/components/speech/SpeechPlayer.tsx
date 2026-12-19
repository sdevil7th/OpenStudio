import { ProfiledRangeInput } from "../ui";
import { useEffect, useRef, useState } from "react";
import { Play, Repeat, Square } from "lucide-react";
import { nativeBridge } from "../../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../../services/mediaPreview";

export interface Excerpt {
  path: string;
  start: number;
  duration: number;
  sampleRate: number;
  bounded?: boolean;
}
export function SpeechPlayer({
  audio,
  onEnd,
  onStop,
  onPosition,
  onPlaying,
  interval,
  reviewAt,
  autoPlay = false,
  match = false,
}: {
  audio?: Excerpt;
  match?: boolean;
  onEnd?: () => void;
  onStop?: () => void;
  onPosition?: (time: number) => void;
  onPlaying?: () => void;
  interval?: [number, number];
  reviewAt?: number;
  autoPlay?: boolean;
}) {
  const [state, update] = useState(emptyMediaPreview),
    [loop, setLoop] = useState(false);
  const [peaks, setPeaks] = useState<number[]>([]),
    owner = useRef<MediaPreviewController | null>(null);
  const { path = "", start = 0, duration = 0, sampleRate = 0, bounded = false } = audio || {};
  const range = bounded || match ? { start, end: bounded ? start + duration : -1, match } : undefined;
  const playing = state.state === "playing" || state.state === "loading";
  useEffect(() => {
    if (state.path === path && state.state === "playing") onPlaying?.();
  }, [state.path, state.state, path, onPlaying]);
  const seekTarget = useRef<number | null>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    seekTarget.current = null;
    update(emptyMediaPreview);
    const controller = new MediaPreviewController(nativeBridge, update);
    owner.current = controller;
    if (autoPlay && path) void controller.start(path, range);
    return () => {
      controller.dispose();
      owner.current = null;
    };
  }, [path, start, duration, bounded, autoPlay, match]);
  useEffect(() => {
    if (state.state === "playing" && state.path === path && seekTarget.current !== null) {
      // The first native start can return "loading" with no duration yet.
      // Seek only after the worker has prepared this exact source.
      const seconds = seekTarget.current;
      seekTarget.current = null;
      void owner.current?.seek(seconds);
    }
  }, [state.state, state.path, path]);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => void owner.current?.poll(), 90);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => {
    if (path && state.path === path && state.state === "ended") {
      if (loop) void owner.current?.start(path, range);
      else end.current?.();
    }
  }, [state.state, state.path, path, loop, start, duration, bounded, match]);
  useEffect(() => {
    setPeaks([]);
    if (!path || duration <= 0) return;
    let live = true;
    let retry: number | undefined;
    let attempts = 0;
    let reading = false;
    let complete = false;
    let readyDuringRead = false;
    // A fresh take can return [] while JUCE builds its peak cache. Subscribe
    // before reading so a fast completion can't slip between read and retry.
    const unsubscribe = nativeBridge.onPeaksReady((file) => {
      if (!live || complete || file !== path) return;
      if (reading) readyDuringRead = true;
      else void draw();
    });
    async function draw() {
      window.clearTimeout(retry);
      if (!live || complete || reading || attempts >= 4) return;
      ++attempts;
      reading = true;
      readyDuringRead = false;
      try {
        const rate = sampleRate || (await nativeBridge.probeMediaFile(path))?.sampleRate;
        if (!live || !rate) return;
        const first = Math.round(start * rate);
        const last = Math.round((start + duration) * rate);
        const spp = 2 ** Math.max(0, Math.ceil(Math.log2((last - first) / 280)));
        const data = await nativeBridge.getWaveformPeaks(
          path, spp, first, Math.ceil((last - first) / spp), first, last,
        );
        if (!live) return;
        if (data.length) {
          complete = true;
          setPeaks(
            data.map((p) => Math.max(0, ...p.channels.map((ch) => Math.max(Math.abs(ch.min), Math.abs(ch.max))))),
          );
          return;
        }
        // The WebView may have missed the event while hidden. Bound the
        // fallback and cancel it when switching takes, trimming or closing.
        if (attempts < 4) retry = window.setTimeout(draw, readyDuringRead ? 0 : 500 * attempts);
      } catch {
        // Unreadable media has no waveform. The preview reports playback errors.
      } finally {
        reading = false;
      }
    }
    void draw();
    return () => {
      live = false;
      window.clearTimeout(retry);
      unsubscribe();
    };
  }, [path, duration, sampleRate, start]);
  const position = Math.min(duration, Math.max(0, state.position - start));
  useEffect(() => {
    onPosition?.(position);
  }, [position, onPosition]);
  const label = playing ? "Stop preview" : "Play preview";
  return (
    <>
      <div className="row playback">
        <button
          className="round"
          aria-label={label}
          title={label}
          disabled={!path}
          onClick={() => {
            seekTarget.current = null;
            if (playing) {
              void owner.current?.stop();
              onStop?.();
            } else void owner.current?.start(path, range);
          }}
        >
          {playing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <div className="scrub">
          <div className="shape">
            <svg
              viewBox={"0 0 " + Math.max(peaks.length * 3, 1) + " 60"}
              preserveAspectRatio="none"
              aria-hidden
            >
              {peaks.map((peak, i) => (
                <rect
                  key={i}
                  x={i * 3}
                  y={30 - peak * 30}
                  width="2"
                  height={Math.max(0.6, peak * 60)}
                  fill="currentColor"
                />
              ))}
            </svg>
            {duration > 0 && interval && (
              <div
                className="interval"
                style={{
                  left: (100 * interval[0]) / duration + "%",
                  width: (100 * (interval[1] - interval[0])) / duration + "%",
                }}
              />
            )}
            {duration > 0 && reviewAt !== undefined && (
              <div className="review-pin" style={{ left: (100 * reviewAt) / duration + "%" }} />
            )}
            {duration > 0 && <div className="needle" style={{ left: (position / duration) * 100 + "%" }} />}
          </div>
          <ProfiledRangeInput
            aria-label="Seek preview"
            wheelPolicy="navigation"
            min={0}
            max={duration || 1}
            value={position}
            step={0.01}
            disabled={!path || state.state === "loading"}
            onValueChange={(value) => {
              const seconds = start + value;
              if (playing) void owner.current?.seek(seconds);
              else {
                seekTarget.current = seconds;
                void owner.current?.start(path, range);
              }
            }}
          />
        </div>
        <div className="time">
          {position.toFixed(1)} <span>/ {duration.toFixed(1)} s</span>
        </div>
        <button
          className={"plain icon " + (loop ? "on" : "")}
          title="Loop preview"
          aria-label="Loop preview"
          aria-pressed={loop}
          disabled={!path}
          onClick={() => setLoop(!loop)}
        >
          <Repeat />
        </button>
      </div>
      {state.error && <p role="alert">{state.error}</p>}
    </>
  );
}

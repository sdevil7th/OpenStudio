import { useEffect, useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import type { AudioClip } from "../store/useDAWStore";

export function TakeWaveform({ source, duration, start = 0, width = 640, height = 64 }: {
  source: AudioClip; duration: number; start?: number; width?: number; height?: number;
}) {
  const [path, setPath] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setPath(""); setFailed(false);
    const rate = source.sampleRate ?? 44100;
    if (start >= source.duration || duration <= 0) return;
    const pixels = Math.min(4096, Math.max(1, Math.ceil(width)));
    const stride = Math.max(1, Math.ceil(duration * rate / pixels));
    void nativeBridge.getWaveformPeaks(source.filePath, stride, Math.floor((source.offset + start) * rate), pixels,
      Math.floor(source.offset * rate), Math.ceil((source.offset + source.duration) * rate)).then(peaks => {
      if (cancelled) return;
      setPath(peaks.map((peak, i) => `M${i * width / pixels},${height / 2 - Math.max(0, ...peak.channels.map(channel => channel.max)) * height * .44}V${height / 2 - Math.min(0, ...peak.channels.map(channel => channel.min)) * height * .44}`).join(" "));
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [source.filePath, source.offset, source.duration, source.sampleRate, duration, start, width, height]);
  return <>
    <path d={path} stroke="currentColor" strokeWidth="1" className="text-sky-300" />
    {!path && <text x="8" y={height / 2} fill="currentColor" fontSize="12">{start >= source.duration ? "Outside take" : failed ? "Waveform unavailable · audio may still play" : "Loading waveform…"}</text>}
  </>;
}

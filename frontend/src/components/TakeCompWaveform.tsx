import { useEffect, useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import type { AudioClip } from "../store/useDAWStore";
import { takeSourceWindow } from "../utils/takeComp";

export function TakeWaveform({ source, duration, start = 0, stackStart, width = 640, height = 64 }: {
  source: AudioClip; duration: number; start?: number; stackStart: number; width?: number; height?: number;
}) {
  const [path, setPath] = useState("");
  const [failed, setFailed] = useState(false);
  const visible = takeSourceWindow(stackStart, source, start, start + duration);
  const visibleDuration = visible ? visible.end - visible.start : 0;
  const x = visible ? (visible.start - start) * width / duration : 0;
  const visibleWidth = visible ? visibleDuration * width / duration : 0;
  const fileStart = visible?.fileStart;
  useEffect(() => {
    let cancelled = false;
    setPath(""); setFailed(false);
    const rate = source.sampleRate ?? 44100;
    if (fileStart === undefined) return;
    const pixels = Math.min(4096, Math.max(1, Math.ceil(visibleWidth)));
    const stride = Math.max(1, Math.ceil(visibleDuration * rate / pixels));
    void nativeBridge.getWaveformPeaks(source.filePath, stride, Math.floor(fileStart * rate), pixels,
      Math.floor(source.offset * rate), Math.ceil((source.offset + source.duration) * rate)).then(peaks => {
      if (cancelled) return;
      setPath(peaks.map((peak, i) => `M${i * visibleWidth / pixels},${height / 2 - Math.max(0, ...peak.channels.map(channel => channel.max)) * height * .44}V${height / 2 - Math.min(0, ...peak.channels.map(channel => channel.min)) * height * .44}`).join(" "));
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [source.filePath, source.offset, source.duration, source.sampleRate, visibleDuration, fileStart, visibleWidth, height]);
  return <>
    <path transform={`translate(${x} 0)`} d={path} stroke="currentColor" strokeWidth="1" className="text-sky-300" />
    {!path && <text x="8" y={height / 2} fill="currentColor" fontSize="12">{visibleDuration <= 0 ? "Outside take" : failed ? "Waveform unavailable · audio may still play" : "Loading waveform…"}</text>}
  </>;
}

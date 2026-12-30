import { memo, useMemo } from "react";
import type { MIDIClip } from "../store/useDAWStore";
import type { MIDIClipPreviewCache } from "../utils/midiClipPreviewCache";
import { TimelineMIDIThumbnail } from "./TimelineMIDIThumbnail";

interface Props {
  clip: MIDIClip;
  cache: MIDIClipPreviewCache;
  epoch: number;
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  pixelsPerSecond: number;
  color: string;
  muted: boolean;
}

export const TimelineMIDIClipPreview = memo(function TimelineMIDIClipPreview({
  clip, cache, epoch, x, y, width, height, viewportWidth, pixelsPerSecond, color, muted,
}: Props) {
  // Mounted clips retain their index through pans even when it exceeds the
  // historical cache budget. Leaving the viewport releases that ownership.
  const index = useMemo(() => cache.get(clip), [cache, clip, epoch]);
  const duration = Math.max(clip.duration, .001);
  const bars = index.sampleVisible(Math.max(0, -x / pixelsPerSecond),
    Math.min(duration, (viewportWidth - x) / pixelsPerSecond), duration, Math.min(viewportWidth, width));
  if (!bars.length) return null;
  return <TimelineMIDIThumbnail bars={bars} x={x} y={y} width={width} duration={duration}
    height={height} minimum={index.pitchRange.min} maximum={index.pitchRange.max} color={color} muted={muted} />;
});

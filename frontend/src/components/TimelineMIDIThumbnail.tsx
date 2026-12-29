import { memo } from "react";
import { Shape } from "react-konva";
import type { MIDIThumbnailBar } from "../utils/midiPreview";

interface Props {
  bars: MIDIThumbnailBar[];
  x: number;
  y: number;
  width: number;
  duration: number;
  height: number;
  minimum: number;
  maximum: number;
  color: string;
  muted: boolean;
}

// Preview notes have no individual hit targets. Keep their original per-note
// alpha/compositing, but avoid mounting and reconciling a node for every bar.
export const TimelineMIDIThumbnail = memo(function TimelineMIDIThumbnail({
  bars, x, y, width, duration, height, minimum, maximum, color, muted,
}: Props) {
  const narrow = width < 60;
  const range = Math.max(1, maximum - minimum);
  const noteHeight = narrow ? Math.max(1.5, Math.min(3, height / range))
    : Math.max(2, Math.min(height / range, 4));
  return <Shape name="timeline-midi-thumbnail" x={x} y={y} listening={false}
    perfectDrawEnabled={false}
    opacity={muted ? (narrow ? 0.45 : 0.4) : (narrow ? 0.9 : 0.8)}
    sceneFunc={(context) => {
      context.setAttr("fillStyle", color);
      for (const bar of bars) {
        const noteWidth = Math.max(narrow ? 1 : 2, (Math.max(bar.end, bar.start) - bar.start) / duration * width);
        context.fillRect(bar.start / duration * width,
          5 + (maximum - bar.note) / range * (height - 4),
          narrow ? Math.max(1, width * 0.05, noteWidth) : noteWidth, noteHeight);
      }
    }} />;
});

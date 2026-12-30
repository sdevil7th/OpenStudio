import { memo } from "react";
import Konva from "konva";
import { Shape } from "react-konva";
import type { Context } from "konva/lib/Context";

interface DecorationProps {
  kind: "audio-background" | "midi-frame";
  x: number; y: number; width: number; height: number;
  color?: string; baseOpacity?: number; highlight?: boolean;
  selected?: boolean; muted?: boolean;
}
const topCorners = [4, 4, 0, 0];
function rectangle(context: Context, width: number, height: number, radius: number | number[]) {
  context.beginPath();
  Konva.Util.drawRoundedRectPath(context, width, height, radius);
  context.closePath();
}

// Batched, noninteractive artwork only. Keep the real hit surfaces, text,
// waveforms, notes and edit handles in their original paint/event order.
function draw(context: Context, shape: Konva.Shape) {
  const { kind, width, height, color, baseOpacity, highlight, selected, muted } = shape.attrs as DecorationProps;
  const alpha = shape.getAbsoluteOpacity();
  context.save();
  if (kind === "audio-background") {
    context.setAttr("globalAlpha", alpha * (baseOpacity ?? 1));
    context.setAttr("fillStyle", color);
    rectangle(context, width, height, 4); context.fill();
    if (highlight) {
      context.setAttr("globalAlpha", alpha * .04);
      context.setAttr("fillStyle", "#ffffff");
      rectangle(context, width, Math.min(12, height / 3), topCorners); context.fill();
    }
  } else {
    context.setAttr("strokeStyle", selected ? "#d9f4ff" : muted ? "#666" : "rgba(255,255,255,0.68)");
    context.setAttr("lineWidth", selected ? 1.5 : .75);
    rectangle(context, width, height, 3); context.stroke();
    if (width >= 18) {
      context.setAttr("globalAlpha", alpha * (muted ? .35 : .85));
      context.setAttr("fillStyle", selected ? "#d9f4ff" : "rgba(255,255,255,0.42)");
      context.translate(0, 2);
      rectangle(context, 4, height - 4, 2); context.fill();
      context.translate(width - 4, 0);
      rectangle(context, 4, height - 4, 2); context.fill();
    }
  }
  context.restore();
}

export const TimelineClipDecoration = memo(function TimelineClipDecoration(props: DecorationProps) {
  return <Shape {...props} name="timeline-clip-decoration" listening={false}
    perfectDrawEnabled={false} sceneFunc={draw} />;
});

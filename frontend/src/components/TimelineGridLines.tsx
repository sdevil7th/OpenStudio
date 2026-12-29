import { Shape } from "react-konva";

export interface TimelineGridStroke {
  x: number;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  dash?: number[];
}

// All lines are non-interactive. One path per style preserves the grid while
// bounding React/Konva nodes independently of visible beat/subdivision count.
export function TimelineGridLines({ lines, height }: { lines: TimelineGridStroke[]; height: number }) {
  const styles = new Map<string, { style: TimelineGridStroke; positions: number[] }>();
  for (const line of lines) {
    const key = `${line.stroke}:${line.strokeWidth}:${line.opacity}:${line.dash?.join(",")}`;
    let batch = styles.get(key);
    if (!batch) { batch = { style: line, positions: [] }; styles.set(key, batch); }
    batch.positions.push(line.x);
  }
  return [...styles].map(([key, { style, positions }]) => <Shape key={key} name="timeline-grid-lines"
    stroke={style.stroke} strokeWidth={style.strokeWidth} opacity={style.opacity} dash={style.dash}
    listening={false} perfectDrawEnabled={false}
    sceneFunc={(context, shape) => {
      context.beginPath();
      for (const x of positions) { context.moveTo(x, 0); context.lineTo(x, height); }
      context.strokeShape(shape);
    }} />);
}

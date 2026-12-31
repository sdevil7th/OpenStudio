export interface StrumOptions {
  direction: "down" | "up" | "alternate";
  spreadMs: number;
  velocityDrop: number;
}

export const defaultStrum: StrumOptions = { direction: "down", spreadMs: 36, velocityDrop: 8 };

interface Strike {
  start: number;
  duration: number;
  pitch: number;
  velocity: number;
}

// Callers supply integer positions in their native timebase (desktop µs,
// portable 480 PPQ). The first string stays on the beat. Spread is the
// complete stroke, independent of chord size, with a little acceleration.
// Keep doubled pitches together and never move a release to make room.
export function planStrum(notes: readonly Strike[], unitsPerSecond: number, options: StrumOptions) {
  const { direction, spreadMs, velocityDrop } = options;
  if (!["down", "up", "alternate"].includes(direction) ||
      !Number.isInteger(spreadMs) || spreadMs < 1 || spreadMs > 120 ||
      !Number.isInteger(velocityDrop) || velocityDrop < 0 || velocityDrop > 40 ||
      !Number.isFinite(unitsPerSecond) || unitsPerSecond <= 0) {
    throw Error("Set a stroke of 1–120 ms and a velocity drop of 0–40.");
  }

  const span = Math.round(unitsPerSecond * spreadMs / 1000);
  const result = notes.map(({velocity}) => ({ delay: 0, velocity }));
  const order = notes.map((_, i) => i).sort((a, b) =>
    notes[a].start - notes[b].start || notes[a].pitch - notes[b].pitch);
  let strokes = 0;
  for (let first = 0; first < order.length;) {
    let last = first + 1;
    let intervals = 0;
    while (last < order.length && notes[order[last]].start === notes[order[first]].start) {
      if (notes[order[last]].pitch !== notes[order[last - 1]].pitch) intervals++;
      last++;
    }
    if (intervals) {
      if (span < intervals) throw Error("Increase the stroke time to separate all pitches at this tempo.");
      const up = direction === "up" || (direction === "alternate" && strokes % 2 === 1);
      let rank = 0;
      for (let i = first; i < last; i++) {
        const index = order[i];
        const note = notes[index];
        if (i > first && note.pitch !== notes[order[i - 1]].pitch) rank++;
        const position = up ? intervals - rank : rank;
        const t = position / intervals;
        // Reserve one tick per gap so a fast stroke cannot collapse.
        const delay = position + Math.round((span - intervals) * (t + .09 * t * (1 - t)));
        if (delay >= note.duration) {
          throw Error("Shorten the stroke or lengthen the notes so each key sounds before release.");
        }
        result[index] = { delay, velocity: Math.max(1, note.velocity - Math.round(velocityDrop * t)) };
      }
      strokes++;
    }
    first = last;
  }
  if (!strokes) throw Error("Choose at least two different pitches that start together.");
  return result;
}

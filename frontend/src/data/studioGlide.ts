// Expressive string attacks use a short, connected transition. Keep the
// boundary in sync with StudioStrings.h. A preset in the desired range
// keeps its precise speed when the player reselects the technique.
export const fretGlide = { chords: 0, hammer: 12, slide: 80 } as const;
export type FretGlide = keyof typeof fretGlide;

export function fretMode(ms: number): FretGlide {
  return ms <= 0 ? "chords" : ms <= 25 ? "hammer" : "slide";
}

export function glideForMode(ms: number, mode: FretGlide) {
  return Number.isFinite(ms) && fretMode(ms) === mode ? ms : fretGlide[mode];
}

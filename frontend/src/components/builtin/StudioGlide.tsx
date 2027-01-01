import { fretGlide, fretMode, type FretGlide } from "../../data/studioGlide";
import "./StudioGlide.css";

const names: Record<FretGlide, string> = {
  chords: "Chords",
  hammer: "Hammer / pull",
  slide: "Slide",
};

export function StudioGlide({ value, change }: { value: number; change(ms: number): void }) {
  // A portable numeric draft may temporarily be empty or outside its range.
  const selected = value >= 0 && value <= 400 ? fretMode(value) : undefined;
  return <div className="studio-glide" role="group" aria-label="String transitions">
    {(Object.keys(names) as FretGlide[]).map(mode => {
      const current = selected === mode;
      const time = current ? value : fretGlide[mode];
      return <button key={mode} type="button" aria-pressed={current}
        title={names[mode] + " · Glide " + time + " ms"}
        aria-description={"Glide " + time + " ms"}
        onClick={() => { if (!current) change(time); }}>
        {names[mode]}
      </button>;
    })}
  </div>;
}

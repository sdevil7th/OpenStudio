import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { musicalWarpClock } from "../utils/audioWarp";
import { chordLabel, NOTE_NAMES } from "../utils/compositionHarmony";
import "./ChordTrackLane.css";

type LaneGeometry = CSSProperties & { "--composition-tcp-width": string };
type RegionGeometry = CSSProperties & { "--chord-left": string; "--chord-width": string };
export function ChordTrackLane({ tcpWidth }: { tcpWidth: number }) {
  const { chords, visible, tempo, markers, pps, scroll, open } = useDAWStore(useShallow(state => ({
    chords: state.chordTrack, visible: state.showChordTrack, tempo: state.transport.tempo, markers: state.tempoMarkers,
    pps: state.pixelsPerSecond, scroll: state.scrollX, open: state.openCompositionEditor,
  })));
  const rail = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useEffect(() => {
    if (!rail.current) return;
    const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width)); observer.observe(rail.current);
    return () => observer.disconnect();
  }, [visible, chords.regions.length > 0]);
  if (!visible || !chords.regions.length) return null;
  const clock = musicalWarpClock(tempo, markers);
  return <div className="sticky top-[30px] z-90 flex h-9 shrink-0 border-b border-daw-border bg-daw-panel" style={{ "--composition-tcp-width": `${tcpWidth}px` } as LaneGeometry} aria-label="Project chord track">
    <button type="button" className="composition-lane-label shrink-0 truncate px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-daw-accent" onClick={() => open("harmony")} title="Open chord track editor">Chords · {NOTE_NAMES[chords.keyRoot]} {chords.scale}</button>
    <div className="w-[6px] shrink-0 bg-daw-dark" aria-hidden="true" />
    <div ref={rail} className="relative min-w-0 flex-1 overflow-hidden" aria-label="Chord regions">
      {chords.regions.map(region => {
        const left = clock.toSeconds(region.startBeat) * pps - scroll, right = clock.toSeconds(region.startBeat + region.lengthBeats) * pps - scroll;
        if (right <= 0 || left >= width) return null;
        return <button key={region.id} type="button" className="composition-chord-region absolute inset-y-1 truncate rounded border border-amber-600 bg-amber-900 px-1 text-left text-xs text-amber-100 focus-visible:outline-2 focus-visible:outline-white"
          style={{ "--chord-left": `${left}px`, "--chord-width": `${Math.max(1, right - left - 2)}px` } as RegionGeometry}
          title={`${chordLabel(region)} · beat ${region.startBeat + 1} · ${region.lengthBeats} beats`} aria-label={`Edit chord ${chordLabel(region)} at beat ${region.startBeat + 1}`} onClick={() => open("harmony", undefined, region.id)}>{chordLabel(region)}</button>;
      })}
    </div>
  </div>;
}

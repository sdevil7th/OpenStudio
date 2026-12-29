import { useMemo, useRef, useState } from "react";
import { useDAWStore, type Track } from "../store/useDAWStore";
import { compIsCurrent, expandedTakeComp, TAKE_LANE_HEIGHT, TAKE_LANE_TOOLBAR_HEIGHT } from "../utils/takeComp";
import { TakeWaveform } from "./TakeCompWaveform";

function InlineStack({ track, top, scrollX, width, viewportHeight, pixelsPerSecond }: {
  track: Track; top: number; scrollX: number; width: number; viewportHeight: number; pixelsPerSecond: number;
}) {
  const comp = useMemo(() => expandedTakeComp(track), [track.takeLaneClipId, track.takeComps, track.clips]);
  const pointer = useRef<{ lane: number; start: number } | null>(null);
  const [drag, setDrag] = useState<{ lane: number; start: number; end: number } | null>(null);
  if (!comp) return null;
  const saved = track.takeComps?.find(item => item.id === comp.id);
  const stale = !!saved && !compIsCurrent(track, saved);
  const leftTime = Math.max(0, scrollX / pixelsPerSecond - comp.startTime);
  const endTime = Math.min(comp.duration, (scrollX + width) / pixelsPerSecond - comp.startTime);
  const left = (comp.startTime + leftTime) * pixelsPerSecond - scrollX;
  const span = Math.max(0, (endTime - leftTime) * pixelsPerSecond);
  const timeAt = (event: React.PointerEvent<SVGSVGElement>) => leftTime
    + (event.clientX - event.currentTarget.getBoundingClientRect().left) / pixelsPerSecond;
  const blocked = () => {
    const state = useDAWStore.getState();
    return stale || state.globalLocked || state.lockSettings.items || state.transport.isRecording || state.historyBusy || track.frozen
      || track.clips.some(clip => comp.clipIds.includes(clip.id) && clip.locked);
  };
  return <div data-qa="inline-take-stack" className="absolute left-0 border-y border-daw-border bg-daw-dark/95"
    style={{ top, width, height: TAKE_LANE_TOOLBAR_HEIGHT + comp.sources.length * TAKE_LANE_HEIGHT }}>
    <div className="flex h-8 items-center gap-2 px-2 text-xs">
      <button className="rounded border border-daw-border px-2 py-1" onClick={() => useDAWStore.getState().openTakeCompEditor(comp.clipIds[0])}>Edit comp / playlists…</button>
      <span className="truncate">{comp.name} · {stale ? "External edits protected" : "Drag a take range to comp"}</span>
      <button aria-label="Collapse inline take lanes" className="ml-auto px-2" onClick={() => useDAWStore.getState().toggleTakeCompLanes(track.id)}>×</button>
    </div>
    {comp.sources.map((source, lane) => {
      const y = TAKE_LANE_TOOLBAR_HEIGHT + lane * TAKE_LANE_HEIGHT;
      if (top + y + TAKE_LANE_HEIGHT < 0 || top + y > viewportHeight) return null;
      return <div key={`${source.id}:${lane}`} className="absolute left-0 w-full border-t border-daw-border" style={{ top: y, height: TAKE_LANE_HEIGHT }}>
        {span > 0 && <svg aria-label={`Timeline take ${lane + 1}: ${source.name}`} role="img" className="absolute touch-none bg-neutral-950 text-neutral-400"
          style={{ left, width: span, height: TAKE_LANE_HEIGHT }} viewBox={`0 0 ${span} ${TAKE_LANE_HEIGHT}`} preserveAspectRatio="none"
          onPointerDown={event => {
            if (event.button !== 0 || blocked()) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            pointer.current = { lane, start: timeAt(event) }; setDrag({ lane, start: timeAt(event), end: timeAt(event) }); event.stopPropagation();
          }} onPointerMove={event => { if (pointer.current?.lane === lane) setDrag({ ...pointer.current, end: timeAt(event) }); }}
          onPointerCancel={() => { pointer.current = null; setDrag(null); }}
          onPointerUp={event => {
            const pending = pointer.current; pointer.current = null; setDrag(null);
            if (!pending || blocked() || pending.lane !== lane || Math.abs(timeAt(event) - pending.start) < .001) return;
            useDAWStore.getState().swipeTakeComp(lane, pending.start, timeAt(event), comp.crossfadeMs,
              { trackId: track.id, clipId: comp.clipIds[0], compId: saved?.id });
          }}>
          <TakeWaveform source={source} stackStart={comp.startTime}
            start={leftTime} duration={endTime - leftTime} width={span} height={TAKE_LANE_HEIGHT} />
          {comp.regions.filter(region => region.source === lane).map(region => <rect key={region.id}
            x={(region.start - leftTime) * pixelsPerSecond} y={0} width={(region.end - region.start) * pixelsPerSecond}
            height={TAKE_LANE_HEIGHT} fill="#38bdf8" fillOpacity={.18} stroke="#38bdf8" />)}
          {drag?.lane === lane && <rect x={(Math.min(drag.start, drag.end) - leftTime) * pixelsPerSecond} y={0}
            width={Math.abs(drag.end - drag.start) * pixelsPerSecond} height={TAKE_LANE_HEIGHT} fill="#fbbf24" fillOpacity={.3} />}
          <text x={6} y={14} fill="white" fontSize={11} pointerEvents="none">{lane + 1}: {source.name}</text>
        </svg>}
      </div>;
    })}
  </div>;
}

export function TimelineTakeLanes({ tracks, trackYs, trackHeight, scrollX, scrollY, width, height, pixelsPerSecond }: {
  tracks: Track[]; trackYs: number[]; trackHeight: number; scrollX: number; scrollY: number; width: number; height: number; pixelsPerSecond: number;
}) {
  return <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-label="Timeline take lanes">
    {tracks.map((track, i) => track.takeLaneClipId ? <div key={track.id} className="pointer-events-auto">
      <InlineStack track={track} top={trackYs[i] + trackHeight - scrollY} scrollX={scrollX} width={width} viewportHeight={height} pixelsPerSecond={pixelsPerSecond} />
    </div> : null)}
  </div>;
}

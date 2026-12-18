import {openSpeech} from "../services/openSpeech";
import type { FocusEvent, PointerEvent } from "react";
import { useShallow } from "zustand/shallow";
import { Ellipsis, Film, Link2, MonitorPlay } from "lucide-react";
import { useDAWStore, getAutomationLaneHeight, type Track } from "../store/useDAWStore";
import { hasLinkedVideoAudio, type LinkedVideoPart } from "../utils/linkedVideo";
import { activateShortcutContext } from "../utils/shortcutContext";
import { TrackHeader } from "./TrackHeader";
import { TrackColorBar, trackHeaderControlLayout, trackHeaderSurface } from "./TrackHeaderControls";
import { TrackNameEditor } from "./TrackNameEditor";
import { MenuDropdown } from "./menus/MenuDropdown";
import { Button } from "./ui";

export function VideoTrackHeader({ track }: { track: Track }) {
  const { height, selected, part, viewerOpen } = useDAWStore(useShallow(s => ({
    height: s.trackHeight,
    selected: s.selectedTrackIds.includes(track.id),
    part: s.selectedLinkedVideoPart,
    viewerOpen: s.showVideoWindow,
  })));
  const hasAudio = hasLinkedVideoAudio(track);
  const selectRow = (row: LinkedVideoPart) => useDAWStore.getState().selectTrack(track.id, { linkedVideoPart: row });
  const openEditor = (row: LinkedVideoPart) => {
    selectRow(row);
    useDAWStore.setState({ productionPanel: "delivery" });
  };

  // Empty space uses the sortable header's mouse profile, including modifier selection.
  // Controls and keyboard focus establish their row before a subsequent shortcut.
  const activateRow = (row: LinkedVideoPart, event: FocusEvent<HTMLElement> | PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    activateShortcutContext({ kind: "track_control_panel" });
    const target = event.target as HTMLElement;
    if ("pointerId" in event) {
      if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
      if (!target.closest("button, input, select, [data-no-select]")) return;
    } else if (!target.matches(":focus-visible")) return;
    selectRow(row);
  };

  return <>
    <div role="group" aria-label={`Video track ${track.name}`} data-video-header={track.id}
      data-shortcut-context="track_control_panel" className={trackHeaderSurface(selected && part === "picture")}
      style={{ height }} tabIndex={0}
      onPointerDownCapture={e => activateRow("picture", e)} onFocusCapture={e => activateRow("picture", e)}
      onContextMenuCapture={() => activateShortcutContext({ kind: "track_control_panel" })}>
      <div className="flex h-full shrink-0 overflow-x-hidden overflow-y-auto">
        <TrackColorBar track={track} />
        <div className={trackHeaderControlLayout}>
          <Button variant="ghost" size="icon-sm" title="Edit video" aria-label="Edit video" onClick={() => openEditor("picture")}><Film size={14} /></Button>
          <TrackNameEditor trackId={track.id} name={track.name} placeholder="Video name" className="min-w-[40px] flex-1 basis-16" inputClassName="w-full min-w-0" />
          <Button size="icon-sm" title="Viewer" aria-label="Viewer" active={viewerOpen} onClick={() => {
            selectRow("picture");
            if (!useDAWStore.getState().showVideoWindow) useDAWStore.getState().toggleVideoWindow();
          }}><MonitorPlay size={13} /></Button>
          <MenuDropdown label="Video track actions" triggerIcon={<Ellipsis size={14} />} items={[
            { label: "Edit video", onClick: () => openEditor("picture") },
            { label: "Dub to picture…", onClick: () => { selectRow("picture"); openSpeech({mode:"dub",preferPlayhead:true}); } },
          ]} />
          <span data-video-row-label className="flex w-full items-center gap-1 text-[10px] text-daw-text-secondary">
            {hasAudio && <Link2 size={12} aria-label="Picture and audio linked" />}
            Video · {track.clips.length} segment{track.clips.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>
    </div>
    {hasAudio && <div data-video-audio-header={track.id} role="group" aria-label={`Linked audio track ${track.name}`}
      tabIndex={0} data-shortcut-context="track_control_panel"
      onPointerDownCapture={e => activateRow("audio", e)} onFocusCapture={e => activateRow("audio", e)}
      onContextMenu={e => {
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault(); e.stopPropagation(); openEditor("audio");
      }}>
      <TrackHeader track={track} isSelected={selected && part === "audio"} linkedAudioRow />
    </div>}
    {!hasAudio && track.showAutomation && track.automationLanes.filter(lane => lane.visible).map(lane =>
      <div key={lane.id} className="border-t border-neutral-700 bg-neutral-800 px-2 text-[10px] text-neutral-400" style={{ height: getAutomationLaneHeight(lane) }}>
        {lane.param} · retained audio automation
      </div>)}
  </>;
}

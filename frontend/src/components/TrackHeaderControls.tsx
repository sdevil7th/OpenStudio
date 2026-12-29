import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ColorPicker } from "./ColorPicker";
import { useDAWStore, type Track } from "../store/useDAWStore";

export const trackHeaderSurface = (selected?: boolean) =>
  `relative box-border flex flex-col overflow-hidden border-b border-neutral-900 ${selected ? "bg-neutral-700" : "bg-neutral-800"}`;

export const trackHeaderControlLayout =
  "min-w-0 flex-1 flex flex-wrap items-center py-1 px-2 gap-x-2 gap-y-1 content-start";

export function TrackColorBar({ track }: { track: Track }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" ref={anchor} className="relative w-2 shrink-0 self-stretch hover:brightness-125 focus-visible:outline-daw-accent"
      style={{ backgroundColor: track.color || "#666" }} title="Click to change track color"
      aria-label={`Change ${track.name} track color`} aria-expanded={open}
      data-color-bar data-no-select data-no-drag onClick={() => setOpen(true)} />
    {open && createPortal(
      <ColorPicker currentColor={track.color} anchorRef={anchor} onClose={() => setOpen(false)}
        onColorChange={color => { useDAWStore.getState().updateTrack(track.id, { color }); setOpen(false); }} />,
      document.body,
    )}
  </>;
}

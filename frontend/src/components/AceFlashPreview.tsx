import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Play, Square } from "lucide-react";
import { useShallow } from "zustand/shallow";
import { type Track, useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { getFlashPreview, subscribeFlashPreview } from "../services/aceFlashPreview";
import { Button } from "./ui";

export function AceFlashPreview({ track }: { track: Track }) {
  const path = useSyncExternalStore(subscribeFlashPreview, () => getFlashPreview(`track:${track.id}`));
  const recording = useDAWStore(useShallow(state => state.transport.isRecording));
  const player = useRef<MediaPreviewController | null>(null);
  const [preview, setPreview] = useState(emptyMediaPreview);
  useEffect(() => {
    setPreview(emptyMediaPreview);
    if (!path || recording) return;
    const controller = new MediaPreviewController(nativeBridge, setPreview);
    player.current = controller;
    const timer = window.setInterval(() => void controller.poll(), 250);
    return () => { window.clearInterval(timer); controller.dispose(); player.current = null; };
  }, [path, recording]);
  if (!path) return null;
  const active = preview.state === "playing" || preview.state === "loading";
  return <div className="flex flex-wrap items-center gap-3 rounded-md border border-daw-border bg-daw-dark p-3">
    <Button size="sm" disabled={recording} icon={active ? <Square size={14} /> : <Play size={14} />}
      onClick={() => void (active ? player.current?.stop() : player.current?.start(path))}>
      {active ? "Stop preview" : "Preview opening"}
    </Button>
    <span role="status" className="flex-1 text-xs text-daw-text-secondary">{recording
      ? "Stop recording to preview." : preview.error || "First few seconds • The full song is still rendering."}</span>
  </div>;
}

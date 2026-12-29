import { LinkedVideoPlayback } from "./LinkedVideoPlayback";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { productionLibrary } from "../services/productionJobs";
function LegacyVideoReferencePreview() {
  const video = useDAWStore(useShallow(s => s.productionDocument.video));
  const videoClips = useDAWStore(useShallow(s => s.tracks.filter(t => t.linkedVideoOwner).map(t => t.clips)));
  const [image, setImage] = useState(""), [status, setStatus] = useState(""), [frameTime, setFrameTime] = useState<number | null>(null);
  const active = useRef(0);
  useEffect(() => {
    const generation = ++active.current; setImage(""); setFrameTime(null);
    const linked = videoClips.length > 0;
    if (!video && !linked) return;
    let pending = false, previous = "", alive = true;
    const source = () => {
      const timelineTime = useDAWStore.getState().transport.currentTime;
      if (linked) {
        for (const clips of videoClips) for (const clip of clips) {
          const v = clip.linkedVideo;
          if (v?.pictureEnabled && timelineTime >= clip.startTime && timelineTime < clip.startTime + clip.duration) {
            const time = v.startTimestamp + clip.offset + timelineTime - clip.startTime;
            return { time, identity: clip.id, key: clip.id + ":" + Math.floor(time * 4), filePath: v.filePath, stream: v.videoStream, absoluteTimestamp: true, sourceBytes: v.sourceBytes, sourceModified: v.sourceModified };
          }
        }
        return null;
      }
      const time = timelineTime - video!.offset;
      return time < 0 || time >= video!.durationSeconds ? null : { time, identity: "reference", key: "reference:" + Math.floor(time * Math.min(4, video!.fps)), filePath: video!.filePath };
    };
    const draw = async () => {
      if (pending || !alive) return;
      const request = source();
      if (!request) { setImage(""); setFrameTime(null); setStatus("Outside enabled video segments"); previous = ""; return; }
      const { time, key: index } = request;
      if (index === previous) return; pending = true; setStatus("Decoding reference frame…");
      try {
        const result = await productionLibrary("videoFrame", request);
        const current = source();
        if (!alive || generation !== active.current || !current || current.identity !== request.identity || current.filePath !== request.filePath || Math.abs(current.time - time) > .5) return;
        if (typeof result.image !== "string" || !result.image.startsWith("data:image/jpeg;base64,") || result.image.length > 3 * 1024 * 1024) throw new Error("Invalid decoded frame.");
        previous = index; setImage(result.image); setFrameTime(time); setStatus("Reference frame");
      } catch (error) { if (alive) { setStatus(String(error)); previous = index; } }
      finally { pending = false; }
    };
    void draw(); const timer = setInterval(() => void draw(), 250);
    return () => { alive = false; ++active.current; clearInterval(timer); };
  }, [video, videoClips]);
  return <section aria-label="Video reference preview" className="space-y-2">
    {image ? <img src={image} alt={"Video reference at " + (frameTime?.toFixed(3) ?? "") + " seconds"} className="max-h-80 w-full rounded bg-black object-contain" /> : <div className="flex min-h-32 items-center justify-center rounded bg-black text-sm text-daw-text-secondary">{video || videoClips.length ? status || "Loading reference…" : "No video reference linked"}</div>}
    {(video || videoClips.length > 0) && <p role="status" className="break-words text-xs text-daw-text-secondary">{status}{frameTime === null ? "" : " · source " + frameTime.toFixed(3) + " s"} · Up to 4 reference frames/second; decoding can lag. This is not frame-locked video playback. Linked source audio plays through its arrangement track.</p>}
  </section>;
}

export function VideoReferencePreview() {
  const linked=useDAWStore(useShallow(s=>s.tracks.some(t=>t.linkedVideoOwner)));
  return linked ? <LinkedVideoPlayback /> : <LegacyVideoReferencePreview />;
}

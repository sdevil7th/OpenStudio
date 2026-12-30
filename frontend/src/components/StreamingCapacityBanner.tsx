import { useEffect, useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import { Button } from "./ui";

export function StreamingCapacityBanner() {
  const [pending, setPending] = useState(0);
  useEffect(() => nativeBridge.subscribe("streamingCapacity", value => {
    const count = Number((value as { pendingSources?: number } | null)?.pendingSources);
    if (Number.isFinite(count)) setPending(Math.max(0, Math.floor(count)));
  }), []);
  if (pending === 0) return null;
  return <div role="alert" className="flex shrink-0 items-start gap-3 border-b border-amber-700/60 bg-amber-950 px-4 py-3 text-amber-100">
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold">Playback streaming capacity reached</p>
      <p className="mt-1 text-xs leading-5">{pending} audio sources are waiting for streaming memory. Playback may omit their audio until capacity is available. Reduce overlapping clips or bounce them to fewer audio files. Sources retry automatically.</p>
    </div>
    <Button size="sm" variant="ghost" onClick={() => setPending(0)}>Dismiss</Button>
  </div>;
}

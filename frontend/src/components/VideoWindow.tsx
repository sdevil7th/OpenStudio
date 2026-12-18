import {openSpeech} from "../services/openSpeech";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { VideoReferencePreview } from "./VideoReferencePreview";
import { Button } from "./ui";
export function VideoWindow() {
  const show = useDAWStore(useShallow(s => s.showVideoWindow));
  if (!show) return null;
  return <aside aria-label="Video reference window" className="fixed right-4 top-20 z-[2500] w-[min(30rem,calc(100vw-2rem))] space-y-2 rounded-lg border border-daw-border bg-daw-panel p-3 shadow-xl">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-medium">Video reference</h2><div className="flex gap-2"><Button size="sm" onClick={() => useDAWStore.setState({ productionPanel: "delivery" })}>Video settings</Button><Button size="sm" onClick={()=>openSpeech({mode:"dub",preferPlayhead:true})}>Dub to picture…</Button><Button size="sm" aria-label="Close video reference window" onClick={() => useDAWStore.getState().toggleVideoWindow()}>Close</Button></div></div>
    <VideoReferencePreview />
  </aside>;
}

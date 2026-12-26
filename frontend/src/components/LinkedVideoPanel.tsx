import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { editLinkedVideo, importLinkedVideo } from "../services/linkedVideo";
import { LinkedFootageRepair } from "./LinkedFootageRepair";
import { getProjectEpoch, getProjectActivation } from "../utils/projectLifetime";
import { Button, Input } from "./ui";
import { fullVideoCrop, type VideoCrop } from "../utils/linkedVideo";
export function LinkedVideoPanel({ run, blocked }: { run: (fn: () => Promise<unknown> | unknown) => void; blocked: boolean }) {
  const { tracks, selectedClipIds, selectedTrackId } = useDAWStore(useShallow(s => ({ tracks: s.tracks, selectedClipIds: s.selectedClipIds, selectedTrackId: s.selectedTrackId })));
  const videos = tracks.filter(t => t.linkedVideoOwner), owner = videos.find(t => t.clips.some(c => selectedClipIds.includes(c.id))) ?? videos.find(t => t.id === selectedTrackId) ?? videos[0];
  const clip = owner?.clips.find(c => selectedClipIds.includes(c.id)) ?? owner?.clips[0];
  const [start, setStart] = useState(0), [offset, setOffset] = useState(0), [duration, setDuration] = useState(0), [name, setName] = useState("");
  const [crop,setCrop]=useState<VideoCrop>(fullVideoCrop);
  useEffect(()=>setCrop(clip?.linkedVideo?.crop??fullVideoCrop),[clip]);
  useEffect(() => { setStart(clip?.startTime ?? 0); setOffset(clip?.offset ?? 0); setDuration(clip?.duration ?? 0); }, [clip]);
  useEffect(() => setName(owner?.name ?? ""), [owner?.id, owner?.name]);
  return <section aria-label="Linked video tracks" className="space-y-3 rounded border border-daw-border p-3">
    <h3 className="font-medium">Linked video tracks</h3>
    <WorkflowHelp title="Moving and trimming linked clips">Each import has a video header and a linked-audio header. Drag either row to move both; picture edge handles trim both on the source frame grid. Split or delete one selected segment with the normal timeline commands. Selecting and deleting its audio removes only that contribution. Transport must be stopped for edits.</WorkflowHelp>
    <Button disabled={blocked} onClick={() => run(async () => {
      const epoch = getProjectEpoch(), activation = getProjectActivation(), time = useDAWStore.getState().transport.currentTime;
      const path = await nativeBridge.showOpenDialog("Import linked video", "*.mp4;*.mov;*.m4v;*.mkv;*.avi;*.webm;*.wmv;*.flv;*.mpeg;*.mpg");
      if (!path) return; if (epoch !== getProjectEpoch() || activation !== getProjectActivation()) throw new Error("The project changed while choosing video.");
      await importLinkedVideo(path, time);
    })}>Import linked video</Button>
    <div className="flex flex-wrap gap-1">{videos.flatMap(t => t.clips.map((c,i) => <Button key={c.id} size="sm" aria-pressed={clip?.id === c.id} onClick={() => useDAWStore.getState().selectTrack(t.id, { linkedVideoPart: "picture", linkedClipId: c.id })}>{t.name} · {i+1}</Button>))}</div>
    {clip?.linkedVideo && owner && <details><summary className="cursor-pointer text-sm">Edit selected video clip</summary><div className="space-y-3 pt-3">
      <WorkflowHelp title="Linked video editing">{clip.linkedVideo.filePath}<br />{clip.linkedVideo.width}×{clip.linkedVideo.height} · {clip.linkedVideo.frameRate.numerator}/{clip.linkedVideo.frameRate.denominator} fps · picture stream {clip.linkedVideo.videoStream} · {clip.linkedVideo.hasAudio ? `audio stream ${clip.linkedVideo.audioStream}` : "silent source"}</WorkflowHelp>
      <div className="flex flex-wrap items-end gap-2"><Input label="Video track name" value={name} onChange={e => setName(e.target.value)} /><Button disabled={blocked || !name.trim()} onClick={() => run(() => useDAWStore.getState().renameTracks([owner.id], name.trim()))}>Rename video track</Button></div>
      <div className="flex flex-wrap gap-2"><Input label="Linked timeline start (seconds)" type="number" min={0} step="any" value={start} onChange={e => setStart(Number(e.target.value))} /><Input label="Source trim start (seconds)" type="number" min={0} step="any" value={offset} onChange={e => setOffset(Number(e.target.value))} /><Input label="Linked duration (seconds)" type="number" min={0} step="any" value={duration} onChange={e => setDuration(Number(e.target.value))} /></div>
      <div className="flex flex-wrap gap-2"><Button disabled={blocked} onClick={() => run(() => editLinkedVideo(owner.id, clip.id, { kind: "placement", start, offset, duration }))}>Apply linked move / trim</Button>
        <Button disabled={blocked} onClick={() => run(() => editLinkedVideo(owner.id, clip.id, { kind: "split", time: useDAWStore.getState().transport.currentTime }))}>Split linked clip at cursor</Button>
        <Button disabled={blocked} onClick={() => run(() => useDAWStore.getState().seekTo(clip.startTime))}>Seek to linked clip</Button>
        <Button disabled={blocked} aria-pressed={clip.linkedVideo.pictureEnabled} onClick={() => run(() => editLinkedVideo(owner.id, clip.id, { kind: "picture", enabled: !clip.linkedVideo!.pictureEnabled }))}>Picture {clip.linkedVideo.pictureEnabled ? "on" : "off"}</Button>
        <Button disabled={blocked} variant="danger" onClick={() => run(() => editLinkedVideo(owner.id, clip.id, { kind: "delete" }))}>Delete linked segment</Button></div>
      <LinkedFootageRepair key={clip.id} trackId={owner.id} clip={clip} blocked={blocked} run={run}/>
      <section aria-label="Selected source audio" className="space-y-2 rounded bg-daw-dark p-2"><WorkflowHelp title="Linked video editing">{!clip.linkedVideo.hasAudio ? "This source has no audio stream." : clip.linkedVideo.audioRemoved ? "Source audio removed: silent in playback/export; waveform hidden. The original is retained for restoration." : "Selected segment's source audio is linked to picture. Removing it preserves the picture and original media."}</WorkflowHelp>
        <Button disabled={blocked || !clip.linkedVideo.hasAudio} onClick={() => run(() => editLinkedVideo(owner.id, clip.id, { kind: "audio", removed: !clip.linkedVideo!.audioRemoved }))}>{clip.linkedVideo.audioRemoved ? "Restore original audio" : "Remove selected source audio"}</Button>
      </section>
      <section aria-label="Picture crop" className="space-y-2 rounded bg-daw-dark p-2">
        <p className="text-xs">Enter the retained edges as percentages of the original picture.{clip.linkedVideo?.displayGeometry?.hdr10 && " HDR10 edges snap to even pixels."}</p>
        <div className="flex flex-wrap gap-2">{(["left","top","right","bottom"] as const).map(edge=><Input key={edge} label={`Crop ${edge} (%)`} type="number" min={0} max={100} step={.1} value={Number((crop[edge]*100).toFixed(3))} onChange={e=>setCrop(c=>({...c,[edge]:Number(e.target.value)/100}))}/>)}</div>
        <Button disabled={blocked} onClick={()=>run(()=>editLinkedVideo(owner.id,clip.id,{kind:"crop",crop}))}>Apply picture crop</Button> <Button disabled={blocked} onClick={()=>run(()=>editLinkedVideo(owner.id,clip.id,{kind:"crop",crop:fullVideoCrop}))}>Reset picture crop</Button>
      </section>
    </div></details>}
    {owner && !owner.clips.length && <p className="text-xs">This video header is empty. Undo restores its deleted segments; remove the empty track when it is no longer needed.</p>}
  </section>;
}

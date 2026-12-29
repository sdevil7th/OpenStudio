import { useEffect, useRef, useState } from "react";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { applyFootageReplacement, inspectFootageReplacement, rebuildLinkedAudio, type FootageProposal } from "../services/linkedVideoReplacement";
import { getProjectActivation } from "../utils/projectLifetime";
import { Button } from "./ui";

export function LinkedFootageRepair({trackId,clip,blocked,run}:{trackId:string;clip:AudioClip;blocked:boolean;run:(fn:()=>Promise<unknown>)=>void}) {
  const [proposal,setProposal]=useState<FootageProposal|null>(null);
  const details=useRef<HTMLDetailsElement>(null), requested=useDAWStore(s=>s.linkedVideoRepairClipId===clip.id);
  useEffect(()=>{
    if(!requested||!details.current)return;
    const editor=details.current.parentElement?.closest("details");
    if(editor)editor.open=true;
    details.current.open=true;
    details.current.querySelector<HTMLButtonElement>("[data-replace-footage]")?.focus();
    useDAWStore.setState({linkedVideoRepairClipId:null});
  },[requested]);
  const source=clip.linkedVideo!;
  const choose=(replace:boolean)=>run(async()=>{
    const activation=getProjectActivation(), before=useDAWStore.getState().tracks.find(t=>t.id===trackId)?.clips;
    const path=await nativeBridge.showOpenDialog(replace?"Choose replacement footage":"Locate original picture","*.mp4;*.mov;*.m4v;*.mkv;*.avi;*.webm;*.wmv;*.mpeg;*.mpg");
    if(!path)return;
    if(activation!==getProjectActivation()||before!==useDAWStore.getState().tracks.find(t=>t.id===trackId)?.clips)throw Error("The project changed while choosing media.");
    setProposal(null);
    if(replace)setProposal(await inspectFootageReplacement(trackId,clip.id,path));
    else if(!await useDAWStore.getState().relinkProjectMedia([{originalPath:source.filePath,newPath:path}]))
      throw Error("Could not verify the original picture. Use Replace footage to review different video.");
  });
  return <details ref={details} className="rounded border border-daw-border p-2">
    <summary className="cursor-pointer text-sm">Source files</summary>
    <p className="my-2 break-all text-xs text-daw-text-secondary">{source.filePath}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={blocked} onClick={()=>choose(false)}>Locate original picture</Button>
      <Button size="sm" disabled={blocked} onClick={()=>run(()=>rebuildLinkedAudio(clip.filePath))}>Rebuild linked audio</Button>
      <Button data-replace-footage size="sm" disabled={blocked} onClick={()=>choose(true)}>Replace footage…</Button>
    </div>
    {proposal && <section aria-label="Review replacement footage" className="mt-2 space-y-2 rounded bg-daw-dark p-2 text-xs">
      <p className="break-all">{proposal.picture.filePath}</p>
      <p>{proposal.picture.duration.toFixed(3)} s · {proposal.picture.width}×{proposal.picture.height} · {proposal.picture.frameRate.numerator}/{proposal.picture.frameRate.denominator} fps</p>
      <p>Replace picture and source audio across matching segments on this track, retaining their timeline positions, trims and crops.</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={blocked} onClick={()=>run(async()=>{await applyFootageReplacement(proposal);setProposal(null);})}>Apply replacement footage</Button>
        <Button size="sm" onClick={()=>setProposal(null)}>Cancel replacement</Button></div>
    </section>}
  </details>;
}

import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { startLinkedVideoPreview, type LinkedVideoFrame } from "../services/linkedVideoPreview";
import { fullVideoCrop, linkedFrameStepTime } from "../utils/linkedVideo";
import { getProjectActivation } from "../utils/projectLifetime";
import { Button } from "./ui";

export function LinkedVideoPlayback({clip}:{clip?:AudioClip}={}) {
  const banks=useDAWStore(useShallow(s=>s.tracks.filter(t=>t.linkedVideoOwner).map(t=>t.clips)));
  const visibleBanks=useMemo(()=>clip?[[clip]]:banks,[banks,clip]);
  const [frame,setFrame]=useState<LinkedVideoFrame|null>(null),[status,setStatus]=useState("Preparing picture…"),[retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  const playing=useDAWStore(s=>s.transport.isPlaying||s.transport.isRecording);
  const activation=useDAWStore(getProjectActivation);
  const preview=useRef<ReturnType<typeof startLinkedVideoPreview> | null>(null);
  useEffect(()=>{
    setFailed(false);
    setStatus("Preparing picture…");
    const session=startLinkedVideoPreview([],setFrame,(message,error=false)=>{setFailed(error);setStatus(message);});
    preview.current=session;
    return ()=>{preview.current=null;session.stop();};
  },[activation,retry]);
  useEffect(()=>{preview.current?.updateBanks(visibleBanks);},[activation,visibleBanks,retry]);
  const crop=frame?.clip.linkedVideo?.crop??fullVideoCrop,v=frame?.clip.linkedVideo;
  const display=v?.displayGeometry??v;
  const aspect=(frame?.displayAspect??(display?display.width/display.height:16/9))*(crop.right-crop.left)/(crop.bottom-crop.top);
  const step=(direction:-1|1)=>{
    const s=useDAWStore.getState();if(s.transport.isPlaying||s.transport.isRecording)return;
    const c=frame?.clip;if(!c?.linkedVideo)return;
    const rate=s.audioDeviceSetup?.sampleRate || s.projectSampleRate;
    void s.seekTo(linkedFrameStepTime(c,c.linkedVideo.frameRate,s.transport.currentTime,direction,rate));
  };
  return <section aria-label="Synchronized video preview" className="space-y-2">
    {(v?.displayGeometry?.hdr10||frame?.hdr10)&&<p className="text-xs text-daw-text-secondary">HDR10 · tone-mapped SDR preview</p>}
    <div className="relative mx-auto overflow-hidden rounded bg-black" style={{width:Math.min(640,360*aspect),maxWidth:"100%",aspectRatio:aspect}}>
      {frame?<img alt={`Linked video at ${frame.time.toFixed(3)} seconds`} src={frame.image} data-video-frame-time={frame.time} data-video-clock={frame.clock} data-video-decoder-starts={frame.starts}
        className="absolute" style={{maxWidth:"none",width:`${100/(crop.right-crop.left)}%`,height:`${100/(crop.bottom-crop.top)}%`,left:`${-100*crop.left/(crop.right-crop.left)}%`,top:`${-100*crop.top/(crop.bottom-crop.top)}%`}}/>:null}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={playing||!frame} onClick={()=>step(-1)}>Previous frame</Button>
      <Button size="sm" disabled={playing||!frame} onClick={()=>step(1)}>Next frame</Button>
      <span role="status" className="text-xs">{status}</span>
      {frame&&v&&<span className="text-xs">Frame {Math.floor(frame.time*v.frameRate.numerator/v.frameRate.denominator+1e-7)}</span>}
      {failed&&<Button size="sm" onClick={()=>setRetry(n=>n+1)}>Retry video</Button>}
    </div>
    <WorkflowHelp title="Preview details">Transport-synchronized preview · up to 30 fps / 640×360. Original audio uses the linked audio channel. Slow decoding may hold a frame; physical display/audio latency is not calibrated.</WorkflowHelp>
  </section>;
}

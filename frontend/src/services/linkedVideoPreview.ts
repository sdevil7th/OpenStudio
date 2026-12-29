import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { productionLibrary } from "./productionJobs";
import { getProjectActivation } from "../utils/projectLifetime";

export interface LinkedVideoFrame { image:string; time:number; clip:AudioClip; clock:number; starts:number; displayAspect?:number; hdr10?:boolean; }
type PictureBanks = readonly (readonly AudioClip[])[];

function sameDecodeInput(a: AudioClip | null, b: AudioClip) {
  if (a === b) return true;
  const left = a?.linkedVideo;
  const right = b.linkedVideo;
  return a !== null && left !== undefined && right !== undefined
    && a.id === b.id && a.startTime === b.startTime && a.offset === b.offset && a.duration === b.duration
    && left.filePath === right.filePath && left.sourceBytes === right.sourceBytes
    && left.sourceModified === right.sourceModified && left.videoStream === right.videoStream
    && left.width === right.width && left.height === right.height
    && left.startTimestamp === right.startTimestamp && left.duration === right.duration
    && left.frameRate.numerator === right.frameRate.numerator
    && left.frameRate.denominator === right.frameRate.denominator;
}
function previewRate(time: number, sourceFps: number, running: boolean) {
  const movingRate = Math.min(30, sourceFps);
  if (running || movingRate === sourceFps) return movingRate;
  const sourceIndex = Math.floor(time * sourceFps + 1e-7);
  const playIndex = Math.floor(time * movingRate + 1e-7);
  // A stopped frame on the moving grid can warm the same bounded decoder.
  // Off-grid frame stepping retains source resolution.
  return Math.abs(playIndex / movingRate - sourceIndex / sourceFps) < 1e-8 ? movingRate : sourceFps;
}
// A stopped viewer sleeps after publishing its frame. Zoom/layout changes never
// own a decoder; only transport, visibility, source identity or explicit retry do.
export function startLinkedVideoPreview(initialBanks: PictureBanks, onFrame:(frame:LinkedVideoFrame|null)=>void, onStatus:(status:string, failed?:boolean)=>void) {
  const activation=getProjectActivation(),owner=crypto.randomUUID();
  let banks = initialBanks;
  let displayed: LinkedVideoFrame | null = null;
  const present = (frame: LinkedVideoFrame | null) => { displayed = frame; onFrame(frame); };
  let alive=true,pending=false,dirty=false,failed=false,opened=false,last="",timer:ReturnType<typeof setTimeout>|undefined;
  const close=()=>{if(opened){opened=false;void productionLibrary("videoPlaybackClose",{client:owner}).catch(()=>{});}};
  const active=()=>alive&&!document.hidden&&activation===getProjectActivation();
  let stoppedClock: {cursor:number;sampleTime:number}|undefined;
  const pictureClock=()=>{
    const s=useDAWStore.getState(), t=s.transport;
    if(t.isPlaying||t.isRecording)return t.currentTime;
    if(stoppedClock?.cursor===t.currentTime)return stoppedClock.sampleTime;
    // The native transport seeks to the nearest device sample, including when
    // the edit cursor is on a fractional-rate picture boundary.
    const rate=s.audioDeviceSetup?.sampleRate||s.projectSampleRate;
    return Math.round(t.currentTime*rate)/rate;
  };
  const source=()=>{
    const now=pictureClock();
    for(const clips of banks)for(let i=clips.length-1;i>=0;--i){const c=clips[i];if(c.linkedVideo?.pictureEnabled&&now>=c.startTime&&now<c.startTime+c.duration)return c;}
    return null;
  };
  const schedule=(delay=0)=>{if(active()&&!failed&&timer===undefined)timer=setTimeout(()=>{timer=undefined;void draw();},delay);};
  const draw=async()=>{
    if(!active()||failed)return;
    if(pending){dirty=true;return;}
    dirty=false;
    const c=source(),v=c?.linkedVideo;
    if(!c||!v){close();last="";if(displayed)present(null);onStatus("Outside enabled picture segments");return;}
    const transport=useDAWStore.getState().transport,running=transport.isPlaying||transport.isRecording;
    const time=pictureClock()-c.startTime+c.offset;
    const sourceFps=v.frameRate.numerator/v.frameRate.denominator,fps=previewRate(time,sourceFps,running);
    const key=(t:number)=>`${c.id}:${fps}:${Math.round(t*1e9)}`;
    // During playback, the native sample clock can enter the next frame before
    // the timeline publishes its next position. Only a stopped frame can be
    // skipped on the strength of the UI clock alone.
    if(!running && key(time)===last)return;
    const began=performance.now();
    pending=true;opened=true;let retry=false;
    try {
      const r=await productionLibrary("videoPlaybackFrame",{client:owner,filePath:v.filePath,sourceBytes:v.sourceBytes,sourceModified:v.sourceModified,stream:v.videoStream,width:v.width,height:v.height,fps,startTimestamp:v.startTimestamp,duration:v.duration,timelineStart:c.startTime,clipDuration:c.duration,sourceOffset:c.offset});
      if(!active())return;
      const state=useDAWStore.getState(),current=state.transport;
      if(!current.isPlaying&&!current.isRecording&&current.currentTime===transport.currentTime
        && typeof r.transportTime==="number"&&Math.abs(r.transportTime-current.currentTime)<=.5/(state.audioDeviceSetup?.sampleRate||state.projectSampleRate)+1e-9)
        stoppedClock={cursor:current.currentTime,sampleTime:r.transportTime};
      const currentClip = source();
      if(!currentClip || !sameDecodeInput(currentClip,c)){retry=true;return;}
      if(r.outside){last="";if(displayed)present(null);retry=true;return;}
      if(!r.ready){onStatus("Catching up to transport…");retry=true;return;}
      const position=pictureClock()-c.startTime+c.offset;
      const moving=current.isPlaying||current.isRecording;
      if(moving!==running||previewRate(position,sourceFps,moving)!==fps){retry=true;return;}
      // On pause, even two samples in the same nominal frame can straddle a
      // variable-rate picture change. Reject a stale reply from either side.
      if(typeof r.frameTime!=="number"||!Number.isFinite(r.frameTime)
        ||Math.abs(position-r.frameTime)>(moving?Math.max(2/fps,.06):1e-9)){retry=true;return;}
      if(typeof r.image!=="string"||!r.image.startsWith("data:image/jpeg;base64,")||r.image.length>750000)throw new Error("Invalid video frame.");
      if(typeof r.transportTime!=="number"||!Number.isFinite(r.transportTime)||typeof r.decoderStarts!=="number"||!Number.isInteger(r.decoderStarts))throw new Error("Invalid video timing.");
      const presented=key(moving?r.frameTime:position);
      if (presented!==last) {
        const displayAspect = typeof r.displayWidth==="number" && typeof r.displayHeight==="number" && r.displayHeight>0
          ? r.displayWidth/r.displayHeight : undefined;
        last=presented;present({image:r.image,time:r.frameTime,clip:currentClip,clock:r.transportTime,starts:r.decoderStarts,displayAspect,hdr10:r.hdr10===true});onStatus("Following audio transport");
      }
    }catch(e){
      if(active() && sameDecodeInput(source(), c)){failed=true;present(null);onStatus(String(e),true);close();}
      else retry = true;
    }
    finally{
      pending=false;
      // A queued native frame call can finish after the first close request.
      // Retire that late session as well, without starting an idle polling loop.
      if(!active()){opened=true;close();}
      else if(useDAWStore.getState().transport.isPlaying||useDAWStore.getState().transport.isRecording)schedule(Math.max(0,1000/Math.min(30,sourceFps)-(performance.now()-began)));
      else if(dirty)schedule();
      else if(retry)schedule(1000/30);
    }
  };
  const unsubscribe=useDAWStore.subscribe((s,previous)=>{
    if(s.transport.currentTime!==previous.transport.currentTime||s.transport.isPlaying!==previous.transport.isPlaying||s.transport.isRecording!==previous.transport.isRecording){
      stoppedClock=undefined;dirty=true;if(!pending)schedule(s.transport.isPlaying||s.transport.isRecording?1000/30:0);
    }
  });
  const visibility=()=>{
    if(document.hidden){clearTimeout(timer);timer=undefined;close();last="";present(null);}
    else schedule();
  };
  document.addEventListener("visibilitychange",visibility);present(null);schedule();
  const stop=()=>{alive=false;clearTimeout(timer);unsubscribe();document.removeEventListener("visibilitychange",visibility);close();};
  const updateBanks = (next: PictureBanks) => {
    if (banks === next) return;
    const previous = source();
    banks = next;
    const clip = source();
    if (clip && sameDecodeInput(previous, clip)) {
      // Crop and audio-only edits share the decoded picture, including a reply
      // already in flight. Publish the current clip metadata for its crop.
      if (displayed && displayed.clip !== clip && sameDecodeInput(displayed.clip, clip)) {
        present({ ...displayed, clip });
      }
      return;
    }
    failed = false;
    last = "";
    if (displayed) present(null);
    onStatus("Preparing picture…");
    dirty = true;
    if (!pending) schedule();
  };
  return { stop, updateBanks };
}

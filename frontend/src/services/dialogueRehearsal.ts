import { recordingInProgress } from "../utils/recordingStop";
import { useDAWStore } from "../store/useDAWStore";
import { useDialogueRehearsal } from "../store/dialogueRehearsalStore";
import { useDialogueRecording } from "../store/dialogueRecordingStore";
import { nativeBridge } from "./NativeBridge";
import { getProjectActivation } from "../utils/projectLifetime";
import { dialogueRehearsalRange } from "../utils/dialogue";
import { isRenderBatchActive } from "../utils/renderBatch";
import { useProductionJob } from "./productionJobs";
import { commandManager } from "../store/commands";
type Job={activation:number;document:ReturnType<typeof useDAWStore.getState>["productionDocument"];cueId:string;start:number;end:number;cueStart:number;cueEnd:number;starting:boolean;finishing:boolean;pending:boolean;last:number;advanced:number;timer?:ReturnType<typeof setInterval>};
let owner:Job|undefined;
const current=(j:Job)=>owner===j&&j.activation===getProjectActivation();
async function finish(j:Job,pause:boolean,phase:string,error="",atEnd=false){
  if(owner!==j||j.finishing)return;j.finishing=true;clearInterval(j.timer);
  try{
    if(pause&&current(j)&&!recordingInProgress(useDAWStore.getState())){
      await useDAWStore.getState().pause();
      if(atEnd&&current(j)&&!useDAWStore.getState().transport.isPlaying&&!recordingInProgress(useDAWStore.getState()))await useDAWStore.getState().seekTo(j.end);
    }
  }catch(e){error=String(e);}finally{if(owner===j){owner=undefined;useDialogueRehearsal.setState({active:false,phase,error});}}
}
export async function stopDialogueRehearsal(){if(owner)await finish(owner,true,"Stopped");}
async function tick(j:Job){
  if(owner!==j||j.finishing||j.pending)return;
  const s=useDAWStore.getState();
  if(!current(j)){await finish(j,false,"Project changed");return;}
  if(recordingInProgress(s)){await finish(j,false,"Recording owns transport");return;}
  if(s.productionDocument!==j.document||s.isProjectLoading||s.transport.loopEnabled){await finish(j,true,"Stopped","Cue/project or Loop changed during rehearsal.");return;}
  if(j.starting)return;
  if(!s.transport.isPlaying){await finish(j,false,"Stopped");return;}
  j.pending=true;
  try{
    const time=nativeBridge.hasNativeBackend()?await nativeBridge.getTransportPosition():s.transport.currentTime;
    if(!current(j)||j.finishing)return;
    if(!Number.isFinite(time))throw new Error("The audio clock is unavailable.");
    if(time>=j.end){await finish(j,true,"Rehearsal complete","",true);return;}
    if(time<j.start-.1){await finish(j,true,"Stopped","The playhead left the rehearsal range.");return;}
    if(Math.abs(time-j.last)>.00001){j.last=time;j.advanced=performance.now();}
    if(performance.now()-j.advanced>5000)throw new Error("The audio clock is not advancing. Check the audio device before rehearsing.");
    useDialogueRehearsal.setState({phase:time<j.cueStart?"Pre-roll":time<j.cueEnd?"Cue":"Post-roll"});
  }catch(e){await finish(j,true,"Stopped",String(e));}finally{j.pending=false;}
}
export async function startDialogueRehearsal(cueId:string,pre:number,post:number){
  const cue=useDAWStore.getState().productionDocument.cues.find(c=>c.id===cueId && c.kind==="speech");
  if(!cue)throw Error("Choose a saved speech cue to rehearse.");
  return rehearseDialogueRange(cueId,cue,pre,post);
}
export async function rehearseDialogueRange(cueId:string,cue:{start:number;end:number},pre=0,post=0){
  if(useDialogueRecording.getState().active)throw new Error("Finish the cue recording first.");
  if(owner)throw new Error("Stop the current rehearsal first.");
  const s=useDAWStore.getState();
  if(s.isProjectLoading||s.projectRestoreError||s.transport.isPlaying||recordingInProgress(s)||s.transport.loopEnabled||s.metronomePracticeEnabled||commandManager.isBusy()||isRenderBatchActive()||useProductionJob.getState().busy
    ||s.launcherRuntime.launchPending||s.launcherRuntime.capturing||s.launcherRuntime.slots.some(x=>x.state==="playing"||x.state==="queued"))throw new Error("Stop transport/launcher, turn off Loop and finish active tasks before rehearsing a saved speech cue.");
  const range=dialogueRehearsalRange(cue,pre,post),j:Job={...range,activation:getProjectActivation(),document:s.productionDocument,cueId,cueStart:cue.start,cueEnd:cue.end,starting:true,finishing:false,pending:false,last:range.start,advanced:performance.now()};
  owner=j;useDialogueRehearsal.setState({active:true,activation:j.activation,cueId,phase:"Preparing rehearsal",error:""});j.timer=setInterval(()=>void tick(j),33);
  try{
    await s.seekTo(range.start);
    if(!current(j)||j.finishing)return;
    const live=useDAWStore.getState();
    if(recordingInProgress(live)){await finish(j,false,"Recording owns transport");return;}
    if(useDAWStore.getState().productionDocument!==j.document)throw new Error("The cue changed during rehearsal preparation.");
    await useDAWStore.getState().play();
    if(!current(j)||j.finishing)return;
    if(!useDAWStore.getState().transport.isPlaying)throw new Error("Playback did not start.");
    j.starting=false;j.advanced=performance.now();await tick(j);
  }catch(e){await finish(j,true,"Stopped",String(e));throw e;}
}

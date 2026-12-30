import {DesktopCloudQueue} from "./desktopCloudQueue";
import {useSyncExternalStore} from "react";
import {useDAWStore} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {nativeBridge} from "./NativeBridge";
import {getProjectActivation, getProjectEditRevision, projectSaveIsBusy} from "../utils/projectLifetime";
import {beginRenderBatch, isRenderBatchActive} from "../utils/renderBatch";
import {prepareForManualRender} from "../utils/renderPreparation";
import {phoneMixRange} from "../platform/project/phoneMix";

export type Provider="google"|"huggingface";
export type Connection={downloadId?:string;resolvedElsewhere?:boolean;checkPending?:boolean;reviewMix?:string;reviewedHead?:string;updatedAt?:number;additions?:number;provider:Provider;label:string;pending:boolean;synced:boolean;update:boolean;draft:boolean;queued:boolean;managed?:boolean;manageHistory?:boolean;historyDeferred?:boolean;review?:string};
type SignIn="off"|"pending"|"signed"|"expired";
type Status={google:SignIn;huggingface:SignIn;link?:Connection};
export type RemoteSong={id:string;label:string;remembered:boolean};
type Reply=Partial<Status>&{ok:boolean;managed?:boolean;error?:string;retry?:number;path?:string;id?:string;code?:string;
  projects?:RemoteSong[];ticket?:{url:string;code:string;until:number}};
type Intent="mark"|"history"|"retryHistory"|"status"|"start"|"discover"|"setup"|"create"|"open"|"check"|"adopt"|"unlink"|"disconnect"|
  "prepare"|"cancel"|"send"|"retry"|"resetDraft";
type Target={project:string;path:string;activation:number};
type SetupRetry={target:Target;provider:Provider;id:string;manageHistory:boolean;attempt:number};
type State={busy:boolean;rendering:boolean;message:string;status?:Status;failure?:string;setupRetry?:SetupRetry};
const read=useDAWStore.getState;
export const supported=()=>typeof window!=="undefined" && typeof window.__JUCE__?.backend?.desktopCloud==="function";
const target=():Target=>({project:read().projectPersistentId,path:read().projectPath||"",activation:getProjectActivation()});
const current=(t:Target)=>t.project===read().projectPersistentId && t.path===(read().projectPath||"") && t.activation===getProjectActivation();
const idle=()=>!read().isProjectLoading&&!read().projectRestoreError&&!read().projectTabBusy&&!read().transport.isPlaying&&
  !read().transport.isRecording&&!read().metronomePracticeEnabled&&!commandManager.isBusy()&&!projectSaveIsBusy();
const cannotRender="Stop playback and finish saving this project to sync its mix.";
const changed="The project changed. Save again to sync the current mix.";
class Issue extends Error {constructor(message:string,readonly retry?:number){super(message)}}

async function call(t:Target,op:Intent,provider?:Provider,params:Record<string,unknown>={}){
  const backend=window.__JUCE__?.backend;
  if(!backend?.desktopCloud)throw new Issue("Desktop sync is unavailable in this build.");
  const result=await backend.desktopCloud(JSON.stringify({...params,op,provider,project:t.project,path:t.path})) as Reply|null;
  if(!result?.ok)throw new Issue(result?.error||"Studio could not verify this transfer.",result?.retry);
  return result;
}

// One owner for both an open Project Manager and automatic saves. Keep only
// small identifiers here. Never retain a project snapshot or login capability.
const listeners=new Set<()=>void>();
let state:State={busy:false,rendering:false,message:""};
let abort:AbortController|undefined;
const queue=new DesktopCloudQueue();
const queued=(t:Target)=>queue.generation(t)!==undefined;
let nextPoll=0;
function update(patch:Partial<State>){
  state={...state,...patch};
  listeners.forEach(callback=>callback());
}
export const useCloud=()=>useSyncExternalStore(callback=>{listeners.add(callback);return ()=>{listeners.delete(callback)}},()=>state);
export const cancelRender=()=>abort?.abort();

// Keep setup retries scoped to a visible, explicitly confirmed panel. A
// timer uses only the reservation ID and cannot target a different project.
let setupGeneration=0;
export function cancelSetupRetry(){
  ++setupGeneration;
  if(state.setupRetry)update({setupRetry:undefined});
}
export function setupWait(provider:Provider){return queue.wait(target(),provider)}
export function retrySetup(retry:SetupRetry){
  if(state.setupRetry!==retry||state.busy||state.status?.link||state.status?.[retry.provider]!=="signed"||!current(retry.target)||read().isModified||setupWait(retry.provider))return;
  return runCloud("create",retry.provider,{id:retry.id,manageHistory:retry.manageHistory},retry.attempt);
}

async function refresh(t:Target){
  const status=await call(t,"status");
  if(current(t)&&status.google&&status.huggingface){
    const provider=status.link?.provider;
    if(provider&&state.status?.[provider]!=="signed"&&status[provider]==="signed")
      queue.resume(t);
    update({status:{google:status.google,huggingface:status.huggingface,link:status.link}});
  }
  return status.link;
}
async function render(t:Target,provider:Provider){
  if(!current(t)||!idle()||read().isModified)throw new Issue(cannotRender);
  const batch=beginRenderBatch(read);
  const controller=new AbortController();
  const revision=getProjectEditRevision(),history=commandManager.getRevision();
  abort=controller;
  let draft:Reply|undefined;
  try {
    const check=()=>{
      batch.assertCurrent();
      if(controller.signal.aborted)throw new Issue("Mix cancelled. Your local project was kept.");
      if(!current(t)||!idle()||read().isModified||getProjectEditRevision()!==revision||history!==commandManager.getRevision())
        throw new Issue(changed);
    };
    update({rendering:true,message:"Preparing the stereo mix…"});
    await prepareForManualRender(read().syncClipsWithBackend,"phone",check);
    check();
    const range=phoneMixRange(read().tracks);
    const frames=Math.round(range.endTime*48000)+range.tailLength*48;
    draft=await call(t,"prepare",provider,{frames,title:read().projectName||"Desktop mix"});
    check();
    if(!draft.id||!draft.path||!draft.path.endsWith("/.OpenStudioMix-"+draft.id+".wav")||await nativeBridge.fileExists(draft.path))
      throw new Issue("Cannot use this staging file. Save again to retry.");
    check();
    const ok=await nativeBridge.renderProject({source:"master",...range,filePath:draft.path,format:"wav",
      sampleRate:48000,bitDepth:32,channels:2,normalize:false,includeMetronome:false,signal:controller.signal});
    check();
    if(!ok)throw new Issue("The master could not be rendered. Check the project and try again.");
    return draft.id;
  } catch(error){
    if(draft?.id)await call(t,"cancel",provider,{id:draft.id}).catch(()=>{});
    throw error;
  } finally{
    abort=undefined;
    batch.release();
    update({rendering:false});
  }
}

type Action=Exclude<Intent,"prepare"|"send"|"cancel">|"sync";
export async function runCloud(op:Action,provider?:Provider,params:Record<string,unknown>={},attempt=0):Promise<Reply|undefined>{
  if(state.busy||!supported())return;
  const t=target();
  const generation=queue.generation(t);
  const previous=state.status?.link?.provider;
  let route=provider??state.status?.link?.provider;
  const held=()=>{
    const ms=route?queue.wait(t,route):0;
    if(ms>0)update({message:"",failure:"Storage requested a pause. Try again in "+Math.ceil(ms/60000)+" min."});
    return ms>0;
  };
  const setup=op==="create"||op==="setup";
  const manual=op==="adopt"||op==="retryHistory"||op==="open"||op==="discover";
  const transfer=manual||op==="sync"||op==="check"||setup;
  const requestGeneration=setupGeneration;
  if(transfer&&held())return;
  update({busy:true,setupRetry:op==="status"?state.setupRetry:undefined,message:op==="status"?"":"Checking cloud storage…",failure:undefined});
  try {
    let reply:Reply|undefined;
    if(op==="sync"){
      const link=await refresh(t);
      if(!link || !current(t))return;
      const p=route=link.provider;
      if(held())return;
      if(state.status?.[p]!=="signed")throw new Issue("Reconnect the original account to resume automatic sync.");
      if(link.pending){
        update({message:"Verifying queued mix…"});
        reply=await call(t,"retry",p);
      }
      if(!reply?.retry&&(!link.pending||queued(t)||(link.queued&&(await refresh(t))?.queued))){
        const id=await render(t,p);
        update({message:"Sending and verifying mix…"});
        // The helper owns this prepared mix even if its network acknowledgement
        // is lost. Keep only a newer save for a second render after Retry.
        if(generation!==undefined)queue.clear(t,generation);
        reply=await call(t,"send",p,{id});
      }
      if(reply?.retry){
        // Publication succeeded. Delay new work without replaying this mix.
        queue.delay(t,p,reply.retry);
        if(current(t)){
          await refresh(t);
          if(current(t))update({message:"Mix verified · Drive history cleanup is waiting"});
        }
        return;
      }
      if(current(t)){
        queue.verified(t,p);
        nextPoll=performance.now()+180000;
        if(queued(t)||read().isModified||(await refresh(t))?.queued){
          update({message:"Earlier mix verified · newer changes are local"});
          return;
        }
        update({message:"Synced · stereo mix verified"});
        read().showToast("Stereo mix synced to "+(p==="google"?"Google Drive":"Hugging Face"),"success");
      }
    }else{
      reply=await call(t,op,provider,params);
      if(!current(t))return;
      if(op==="check"){
        if(route)queue.verified(t,route);
        const notification=params.repair&&reply.link?.update?"New copy verified. Review it before switching sync.":reply.link?.resolvedElsewhere?"The chosen version is ready for review in Project Manager → Cloud sync.":reply.link?.update?"A phone update is ready. Open it in Project Manager → Cloud sync.":"Cloud version checked.";
        if(reply.link?.update&&!state.status?.link?.update)read().showToast(notification,"info");
        update({message:notification});
      }else update({message:""});
    }
    if(current(t)&&op!=="status"){
      try { await refresh(t); }
      catch(error) {
        // Opening or adopting already committed a file and, possibly, moved
        // the link. A failed follow-up status read must not lose its path.
        if((op!=="adopt"&&op!=="open")||!reply?.path)throw error;
        if(!current(t))return;
        update({status:undefined,failure:"Project downloaded. Reopen Cloud sync to check its connection."});
      }
    }
    if(current(t)&&op==="status"&&reply?.google&&reply?.huggingface){
      if(!reply.link&&generation!==undefined)queue.clear(t,generation);
      else if(reply.link&&state.status?.[reply.link.provider]==="expired"&&reply[reply.link.provider]==="signed")queue.resume(t);
      update({status:{google:reply.google,huggingface:reply.huggingface,link:reply.link}});
    }
    if(current(t)&&op==="create")queueSave();
    if(current(t)&&(op==="unlink"||op==="adopt"||op==="disconnect"&&provider===previous)){
      queue.clear(t);
      queue.resume(t);
    }
    return current(t)?reply:undefined;
  }catch(error){
    const retry=transfer&&error instanceof Issue&&error.retry;
    // Even a retired activation can receive a late provider rate limit.
    if(retry&&route)queue.delay(t,route,retry,setup?"setup":"transfer");
    if(current(t)){
      const text=error instanceof Error?error.message:"Unable to sync. Your local project is safe.";
      if(!retry&&op==="sync"&&route&&(!queued(t)||queue.generation(t)===generation))queue.pause(t,route);
      const linked=await refresh(t).catch(()=>undefined);
      if(!current(t))return;
      const setupRetry=requestGeneration===setupGeneration&&!linked&&op==="create"&&provider&&typeof params.id==="string"&&attempt<3&&
        error instanceof Issue&&error.retry&&error.retry>0&&error.retry<=3600000?
        {target:t,provider,id:params.id,manageHistory:params.manageHistory===true,attempt:attempt+1}:undefined;
      const delay=!setup&&retry&&route?queue.wait(t,route):0;
      const reminder=delay&&(manual||linked?.update)?" Check again in "+Math.ceil(delay/60000)+" min.":delay?" Will retry automatically.":"";
      update({setupRetry,failure:text+reminder,message:""});
      if(op==="sync"||op==="check")read().showToast("Cloud sync · "+text,"error");
    }
  }finally{
    update({busy:false,rendering:false});
  }
}
function queueSave(){
  const t=target();
  if(!t.path||state.status?.google==="off"&&state.status.huggingface==="off")return;
  const generation=queue.save(t);
  void call(t,"mark").then(result=>{
    if(!result.link)queue.clear(t,generation);
    if(result.link&&current(t)&&state.status&&!state.busy)update({status:{...state.status,link:result.link}});
  }).catch(()=>{if(current(t))update({failure:"Could not queue this save for restart. Keep this window open until synced."})});
}
export function watchCloud(){
  if(!supported())return;
  let local=target();
  let stale=true;
  nextPoll=0;
  const tick=()=>{
    if(!current(local)){
      local=target();
      stale=true;
      nextPoll=0;
      update({status:undefined,setupRetry:undefined,message:"",failure:undefined});
    }
    if(!local.path||state.busy||!idle()||isRenderBatchActive())return;
    if(stale||!state.status){
      stale=false;
      if(performance.now()>=nextPoll){
        nextPoll=performance.now()+180000;
        void runCloud("status").then(result=>{if(result)nextPoll=0});
      }
      return;
    }
    const link=state.status.link;
    if(!link || state.status[link.provider]!=="signed" || !navigator.onLine || link.draft||link.update)return;
    if(queue.wait(local,link.provider))return;
    if(link.pending||link.queued||queued(local)){
      if(!read().isModified&&queue.ready(local,link.provider))void runCloud("sync");
      return;
    }
    if(!link.update&&link.synced&&performance.now()>=nextPoll){
      nextPoll=performance.now()+180000;
      void runCloud("check",link.provider);
    }
  };
  window.addEventListener("openstudio:desktop-saved",queueSave);
  const timer=window.setInterval(tick,1500);
  return ()=>{
    window.clearInterval(timer);
    window.removeEventListener("openstudio:desktop-saved",queueSave);
  };
}

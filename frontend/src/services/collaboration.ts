import {useDAWStore,type AudioClip} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {getProjectEpoch,getProjectActivation} from "../utils/projectLifetime";
import {isClipEditLocked} from "../utils/clipEditLock";
import {parseSharedBase,parseSharedOperation,parseCollaborationState,type CollaborationState,type SharedBase,type SharedClip,type SharedMarker} from "../utils/collaboration";
import {productionLibrary} from "./productionJobs";
import {nativeBridge} from "./NativeBridge";
import {runClipGraphTransaction} from "../store/actions/clipBackendSync";
const state=()=>useDAWStore.getState();
function editable(){const s=state();if(s.isProjectLoading||s.transport.isPlaying||s.transport.isRecording||s.projectRestoreError||commandManager.isBusy()||isClipEditLocked(s)||s.lockSettings.markers)throw new Error("Stop transport and finish the current edit; unlock clips/markers before applying shared placements.");}
function ordinary(c:AudioClip){return !c.locked&&!c.muted&&!c.groupId&&!c.reversed&&!c.takes?.length&&!c.compSessionId&&!c.pitchSession&&!c.warp&&!c.gainEnvelope?.length&&!c.crossfadeLayers?.length&&!c.launcherStretch&&(c.playbackRate??1)===1&&(c.pitchSemitones??0)===0&&(!c.importStatus||c.importStatus==="ready");}
export interface SharedFile {filePath:string;available:boolean;sha256?:string;duration?:number;error:string;}
export async function inspectSharedFiles(paths:string[]):Promise<SharedFile[]>{
  const r=await productionLibrary("collabInspect",{paths});if(!Array.isArray(r.files)||r.files.length!==paths.length)throw new Error("Invalid shared-media inspection.");
  return r.files.map((f:unknown,index)=>{if(!f||typeof f!=="object"||!("filePath" in f)||f.filePath!==paths[index]||!("available" in f)||typeof f.available!=="boolean"||!("error" in f)||typeof f.error!=="string")throw new Error("Invalid selected-media identity.");
    const result=f as SharedFile;if(result.available&&(!result.sha256||!/^[a-f0-9]{64}$/.test(result.sha256)||!Number.isFinite(result.duration)))throw new Error("Incomplete shared-media identity.");return result;});
}
async function selectedBase():Promise<SharedBase>{
  editable();const projectId=state().projectPersistentId,epoch=getProjectEpoch(),activation=getProjectActivation(),markers=state().markers.map(m=>({id:m.id,time:m.time,name:m.name})),selected=new Set(state().selectedClipIds);
  const clips=state().tracks.flatMap(t=>t.clips.filter(c=>selected.has(c.id)).map(c=>{if(t.frozen||!["audio","ai"].includes(t.type)||!ordinary(c))throw new Error("Select only plain, unmuted, unlocked audio clips without groups/takes/warp/pitch/envelopes.");return{id:c.id,trackId:t.id,start:c.startTime,duration:c.duration,offset:c.offset,name:c.name.slice(0,200),filePath:c.filePath};}));
  if(clips.length!==selected.size||clips.length>16||markers.length>64||!clips.length&&!markers.length)throw new Error("Select at most 16 ordinary audio clips and/or use up to 64 existing markers.");
  const paths=[...new Set(clips.map(c=>c.filePath))];if(paths.length>8)throw new Error("Select clips from at most eight WAV files.");
  const files=await inspectSharedFiles(paths);if(epoch!==getProjectEpoch()||activation!==getProjectActivation()||projectId!==state().projectPersistentId)throw new Error("The project changed while preparing the shared base.");
  return parseSharedBase({version:1,projectId,markers,clips:clips.map(c=>{const file=files.find(f=>f.filePath===c.filePath);if(!file?.available||!file.sha256||c.offset+c.duration>file.duration!+.000001)throw new Error(file?.error||"A selected clip exceeds its complete source WAV.");const {filePath,...placement}=c;void filePath;return{...placement,asset:file.sha256};})});
}
export async function hostPlacementSession(author:string){
  const epoch=getProjectEpoch(),activation=getProjectActivation(),base=await selectedBase();const r=await productionLibrary("collabHost",{base,author});const result=parseCollaborationState(r);
  if(epoch!==getProjectEpoch()||activation!==getProjectActivation())throw new Error("The host was retained for the original project. Reopen its local connection to inspect it.");return result;
}
export async function joinPlacementSession(invitePath:string){return parseCollaborationState(await productionLibrary("collabJoin",{invitePath}));}
export async function pollPlacementSession(connectionId:string){return parseCollaborationState(await productionLibrary("collabPoll",{connectionId}));}
export async function queuePlacementEdit(connection:CollaborationState,target:string,changes:{time:number;name:string}|{start:number},expectedVersion?:number){
  const snapshot=connection.snapshot,object=snapshot?.objects.find(o=>o.value.id===target);if(!snapshot||!object||snapshot.role==="viewer"||connection.pending.length||connection.status==="revoked"||connection.status==="deleted")throw new Error("Reconnect/review the retained edit before editing this shared object.");
  const operation=parseSharedOperation({id:crypto.randomUUID(),kind:"set",target,expectedVersion:expectedVersion??object.version,changes});return parseCollaborationState(await productionLibrary("collabQueue",{connectionId:connection.connectionId,operation}));
}
export async function undoSharedPlacement(connection:CollaborationState){
  const s=connection.snapshot,object=s?.objects.find(o=>o.lastOp===s.undoOp);if(!s?.undoOp||!object||connection.pending.length)throw new Error("Your last shared edit is no longer current. Shared Undo cannot erase a peer's later edit.");
  const operation={id:crypto.randomUUID(),kind:"undo",undoId:s.undoOp,expectedVersion:object.version};return parseCollaborationState(await productionLibrary("collabQueue",{connectionId:connection.connectionId,operation}));
}
export async function discardSharedEdit(connection:CollaborationState){if(!connection.pending.length)throw new Error("No retained edit to discard.");return parseCollaborationState(await productionLibrary("collabDiscard",{connectionId:connection.connectionId,operationId:connection.pending[0].id}));}
export async function collaborationCatalogue(){
  const r=await productionLibrary("collabList",{});if(!Array.isArray(r.clients)||r.clients.length>8||!Array.isArray(r.hosts)||r.hosts.length>8||typeof r.hostRunning!=="boolean"||typeof r.activeHost!=="string")throw new Error("Invalid local collaboration catalogue.");
  const clients=r.clients.map((v:unknown)=>{if(!v||typeof v!=="object"||!("id" in v)||typeof v.id!=="string"||!/^[a-f0-9]{32}$/.test(v.id)||!("role" in v)||typeof v.role!=="string"||!("pending" in v)||typeof v.pending!=="number")throw new Error("Invalid retained connection identity.");return{id:v.id,role:v.role,pending:v.pending};});
  const hosts=r.hosts.map((v:unknown)=>{if(typeof v!=="string"||!/^[a-f0-9]{32}$/.test(v))throw new Error("Invalid retained host identity.");return v;});return{clients,hosts,hostRunning:r.hostRunning,activeHost:r.activeHost};
}
export async function collaborationOwnerConnection(hostId:string){return parseCollaborationState(await productionLibrary("collabOwner",{hostId}));}
export async function resumePlacementHost(hostId:string){await productionLibrary("collabResume",{hostId});}
export async function stopPlacementHost(){await productionLibrary("collabStop",{});}
export async function forgetPlacementConnection(connectionId:string){await productionLibrary("collabForget",{connectionId});}
export async function forgetDeletedPlacementHost(hostId:string){await productionLibrary("collabForgetHost",{hostId});}
export async function invitePlacementGuest(connectionId:string,filePath:string,role:"editor"|"viewer",author:string){return parseCollaborationState(await productionLibrary("collabInvite",{connectionId,filePath,role,author}));}
export async function revokePlacementGuest(connectionId:string,memberId:string){return parseCollaborationState(await productionLibrary("collabRevoke",{connectionId,memberId}));}
export async function deletePlacementRoom(connectionId:string){await productionLibrary("collabDelete",{connectionId});}
export function localSharedClipFiles(base:SharedBase){return base.clips.map(c=>({asset:c.asset,filePath:state().tracks.find(t=>t.id===c.trackId)?.clips.find(x=>x.id===c.id)?.filePath??"",id:c.id}));}
export async function uploadSharedClip(connection:CollaborationState,clipId:string){
  const base=connection.snapshot?.base;if(!base||base.projectId!==state().projectPersistentId)throw new Error("Open the matching local project before explicitly sharing its selected WAV.");
  const c=base.clips.find(c=>c.id===clipId),file=localSharedClipFiles(base).find(c=>c.id===clipId);if(!c||!file?.filePath)throw new Error("The selected local source is missing.");
  return parseCollaborationState(await productionLibrary("collabUpload",{connectionId:connection.connectionId,asset:c.asset,filePath:file.filePath}));
}
export async function retainSharedAudio(connectionId:string,asset:string){const r=await productionLibrary("collabDownload",{connectionId,asset});if(typeof r.filePath!=="string"||r.sha256!==asset)throw new Error("The retained shared audio identity was not confirmed.");return r.filePath;}

export async function applySharedPlacements(connectionId:string,reviewedRevision:number){
  editable();const epoch=getProjectEpoch(),activation=getProjectActivation(),connection=await pollPlacementSession(connectionId),snapshot=connection.snapshot;
  if(epoch!==getProjectEpoch()||activation!==getProjectActivation()||connection.status!=="online"||connection.pending.length||!snapshot||snapshot.revision!==reviewedRevision||snapshot.base.projectId!==state().projectPersistentId)throw new Error("The project or shared room changed. Reconnect, review this revision and apply explicitly again.");editable();
  const markers=snapshot.objects.filter(o=>o.kind==="markers").map(o=>o.value as SharedMarker),placements=snapshot.objects.filter(o=>o.kind==="clips").map(o=>o.value as SharedClip);
  const markerBefore=markers.map(m=>{const old=state().markers.find(x=>x.id===m.id);if(!old)throw new Error("A local marker was deleted. This base cannot be applied.");return{...old};});
  const pairs=placements.map(p=>{const track=state().tracks.find(t=>t.id===p.trackId),clip=track?.clips.find(c=>c.id===p.id);if(!track||track.frozen||!clip||!ordinary(clip)||clip.duration!==p.duration||clip.offset!==p.offset)throw new Error("A local clip/trim/track changed. This base cannot be applied.");return{trackId:p.trackId,before:structuredClone(clip),after:{...structuredClone(clip),startTime:p.start},asset:p.asset};});
  const paths=[...new Set(pairs.map(p=>p.before.filePath))],files=await inspectSharedFiles(paths);
  if(epoch!==getProjectEpoch()||activation!==getProjectActivation())throw new Error("The project changed during source validation.");
  for(const p of pairs)if(!files.some(f=>f.filePath===p.before.filePath&&f.available&&f.sha256===p.asset))throw new Error("Shared media is missing/changed locally. Retain the verified WAV and relink through Project Manager before applying.");
  const markerAfter=markerBefore.map(m=>({...m,...markers.find(x=>x.id===m.id)}));
  if(pairs.every(p=>p.before.startTime===p.after.startTime)&&JSON.stringify(markerBefore)===JSON.stringify(markerAfter))return;
  const write=(trackId:string,clip:AudioClip)=>nativeBridge.addPlaybackClip(trackId,clip.filePath,clip.startTime,clip.duration,clip.offset,clip.volumeDB,clip.fadeIn,clip.fadeOut,clip.id,clip.pitchCorrectionSourceFilePath,clip.pitchCorrectionSourceOffset,clip.fadeInShape??0,clip.fadeOutShape??0);
  const replay=async(undo:boolean)=>{
    if(epoch!==getProjectEpoch())return false;const replayActivation=getProjectActivation();
    return runClipGraphTransaction(async()=>{
      const expected=undo?markerAfter:markerBefore,next=undo?markerBefore:markerAfter;
      const valid=()=>epoch===getProjectEpoch()&&replayActivation===getProjectActivation()&&!state().isProjectLoading&&!state().transport.isPlaying&&!state().transport.isRecording&&!state().projectRestoreError&&!isClipEditLocked(state())&&!state().lockSettings.markers
        &&expected.every(m=>JSON.stringify(state().markers.find(x=>x.id===m.id))===JSON.stringify(m))&&pairs.every(p=>{const t=state().tracks.find(t=>t.id===p.trackId);return t&&!t.frozen&&JSON.stringify(t.clips.find(c=>c.id===p.before.id))===JSON.stringify(undo?p.after:p.before);});
      if(!valid())return false;
      const attempted:typeof pairs=[];
      try{
        for(const p of pairs){if(!valid())throw new Error("Local placements changed during publication.");attempted.push(p);if(!await write(p.trackId,undo?p.before:p.after))throw new Error("Native placement publication was rejected.");}
        if(!valid())throw new Error("Local placements changed during publication.");
      }catch(error){
        let restored=epoch===getProjectEpoch()&&replayActivation===getProjectActivation();if(restored)for(const p of attempted.reverse())try{if(!await write(p.trackId,undo?p.after:p.before))restored=false;}catch{restored=false;}
        if(!restored&&epoch===getProjectEpoch())useDAWStore.setState({projectRestoreError:"Shared-placement rollback failed. Reopen the saved/recovery project before editing."});throw error;
      }
      useDAWStore.setState(s=>({markers:s.markers.map(m=>next.find(x=>x.id===m.id)??m),tracks:s.tracks.map(t=>{const changed=pairs.filter(p=>p.trackId===t.id);return changed.length?{...t,clips:t.clips.map(c=>{const p=changed.find(p=>p.before.id===c.id);return p?(undo?p.before:p.after):c;})}:t;}),isModified:true}));return true;
    });
  };
  if(!await commandManager.execute({type:"APPLY_SHARED_PLACEMENTS",description:"Apply reviewed shared placements",timestamp:Date.now(),execute:()=>replay(false),undo:()=>replay(true)}))throw new Error(commandManager.getError()||"Shared placements were not applied.");
}

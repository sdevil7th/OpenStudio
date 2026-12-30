import { useDAWStore, type AudioClip, type Track } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { getProjectActivation, getProjectEpoch } from "../utils/projectLifetime";
import { mediaPathKey, projectMediaInventory } from "../utils/projectMedia";
import { parseLinkedVideo, type LinkedVideo } from "../utils/linkedVideo";
import { canEditLinkedVideo, linkedVoiceChanges, publishLinkedVoices, sameLinkedClips } from "./linkedVideo";
import { identifyLinkedFile, missingProjectAsset, verifiedPictureHash } from "./linkedMediaRecovery";
import { nativeBridge } from "./NativeBridge";
import { runProductionTask } from "./productionJobs";

const state=useDAWStore.getState;
type OwnerChange={trackId:string;before:AudioClip[];after:AudioClip[]};
interface Target {track:Track; clips:AudioClip[];}

function assertEditable() {
  if(!canEditLinkedVideo() || commandManager.isBusy())throw new Error("Stop playback and unlock the project before repairing footage.");
}
function sameImportedSource(a: LinkedVideo, b: LinkedVideo) {
  return mediaPathKey(a.filePath) === mediaPathKey(b.filePath) &&
    a.sourceBytes === b.sourceBytes && a.videoStream === b.videoStream && a.audioStream === b.audioStream &&
    (a.sourceSha256 && b.sourceSha256 ? a.sourceSha256 === b.sourceSha256 :
      a.sourceSha256 === b.sourceSha256 && a.sourceModified === b.sourceModified);
}
function sourceTarget(trackId:string,clipId:string):Target {
  assertEditable();
  const track=state().tracks.find(t=>t.id===trackId);
  const source=track?.clips.find(c=>c.id===clipId);
  if(!track?.linkedVideoOwner || track.frozen || !source?.linkedVideo)throw new Error("Select an editable linked video segment.");
  return {track, clips:track.clips.filter(c=>c.linkedVideo && sameImportedSource(c.linkedVideo,source.linkedVideo!))};
}

export function validateConform(clips: AudioClip[], picture: LinkedVideo) {
  for(const c of clips){
    const old=c.linkedVideo!;
    if(c.offset+c.duration>picture.duration+1e-8)throw new Error("The replacement is shorter than a retained segment. Its full source window must fit.");
    if(old.frameRate.numerator/old.frameRate.denominator!==picture.frameRate.numerator/picture.frameRate.denominator)
      throw new Error("Choose footage with the same frame rate to retain frame edits.");
    const a=old.displayGeometry??old,b=picture.displayGeometry??picture;
    if(old.width!==picture.width || old.height!==picture.height || a.width!==b.width || a.height!==b.height)
      throw new Error("Choose footage with the same coded and displayed dimensions to retain the crop.");
    if(old.hasAudio!==picture.hasAudio || (old.audioChannels && old.audioChannels!==picture.audioChannels))
      throw new Error("The replacement must preserve the source audio channel layout.");
  }
}

export interface FootageProposal {trackId:string;clipId:string;activation:number;original:AudioClip[];picture:LinkedVideo;}
export async function inspectFootageReplacement(trackId:string,clipId:string,filePath:string):Promise<FootageProposal>{
  const {track,clips}=sourceTarget(trackId,clipId), activation=getProjectActivation();
  const response=await runProductionTask("linkedVideoImport",{filePath,inspectOnly:true});
  const picture=parseLinkedVideo(response.video);
  if(!picture.sourceSha256 || mediaPathKey(picture.filePath)!==mediaPathKey(filePath))throw new Error("Could not verify the inspected footage.");
  validateConform(clips,picture);
  if(activation!==getProjectActivation()||state().tracks.find(t=>t.id===trackId)?.clips!==track.clips)throw new Error("The video changed during inspection.");
  return {trackId,clipId,activation,original:track.clips,picture};
}

function replaceClips(target:Target,picture:LinkedVideo,wav:string):OwnerChange {
  const selected=new Set(target.clips.map(c=>c.id));
  return {trackId:target.track.id,before:target.track.clips,after:target.track.clips.map(c=>!selected.has(c.id)?c:{
    ...c,filePath:wav,sampleRate:48000,sourceLength:picture.duration,linkedVideo:{
      ...picture,pictureEnabled:c.linkedVideo!.pictureEnabled,audioRemoved:c.linkedVideo!.audioRemoved,
      ...(c.linkedVideo!.crop?{crop:c.linkedVideo!.crop}:{})
    }
  })};
}

async function prepare(targets:Target[],source:LinkedVideo,digest:string,description:string) {
  const activation=getProjectActivation(),epoch=getProjectEpoch();
  const prepared=await runProductionTask("linkedVideoImport",{filePath:source.filePath,expectedSha256:digest});
  const picture=parseLinkedVideo(prepared.video);
  if(picture.sourceSha256!==digest || !picture.preparedAudioSha256 || mediaPathKey(picture.filePath)!==mediaPathKey(source.filePath)
    || typeof prepared.filePath!=="string" || !prepared.filePath || prepared.sampleRate!==48000 || prepared.duration!==picture.duration)
    throw new Error("The prepared picture and audio could not be verified.");
  assertEditable();
  if(activation!==getProjectActivation() || epoch!==getProjectEpoch() || targets.some(t=>state().tracks.find(s=>s.id===t.track.id)?.clips!==t.track.clips))
    throw new Error("The project changed while preparing footage.");
  const changes=targets.map(t=>{validateConform(t.clips,picture);return replaceClips(t,picture,prepared.filePath as string);});
  await commitSourceRepair(changes,description);
}
export async function applyFootageReplacement(proposal:FootageProposal) {
  const target=sourceTarget(proposal.trackId,proposal.clipId);
  if(getProjectActivation()!==proposal.activation || target.track.clips!==proposal.original || !proposal.picture.sourceSha256)
    throw new Error("Select the new footage again after changing the project.");
  await prepare([target],proposal.picture,proposal.picture.sourceSha256,"Replace linked footage and source audio");
}
export async function rebuildLinkedAudio(filePath:string) {
  assertEditable();
  const key=mediaPathKey(filePath), snapshot=state().tracks, activation=getProjectActivation();
  const targets=snapshot.filter(t=>t.linkedVideoOwner).map(track=>({track,clips:track.clips.filter(c=>c.linkedVideo&&mediaPathKey(c.filePath)===key)})).filter(t=>t.clips.length);
  if(!targets.length || targets.some(t=>t.track.frozen))throw new Error("Choose editable linked source audio.");
  const sources=targets.flatMap(t=>t.clips.map(c=>c.linkedVideo!));
  const source=sources[0];
  if(sources.some(v=>!sameImportedSource(v,source)))
    throw new Error("This prepared WAV has conflicting source picture identities.");
  if(!await nativeBridge.fileExists(source.filePath))throw new Error("Locate the original picture first, then rebuild its linked audio.");
  const hash=await verifiedPictureHash(source);
  if(activation!==getProjectActivation()||snapshot!==state().tracks)throw new Error("The project changed before rebuilding audio.");
  await prepare(targets,source,hash,"Rebuild linked source audio");
}

async function commitSourceRepair(changes:OwnerChange[],description:string) {
  const epoch=getProjectEpoch(), affected=new Set<string>();
  for(const {before,after} of changes)for(let i=0;i<before.length;i++)if(before[i]!==after[i]){
    for(const c of [before[i],after[i]]) {affected.add(mediaPathKey(c.filePath));affected.add(mediaPathKey(c.linkedVideo!.filePath));}
  }
  let publishedOnce=false;
  const replay=(undo:boolean)=>runClipGraphTransaction(async()=>{
    const activation=getProjectActivation();
    const current=()=>epoch===getProjectEpoch() && activation===getProjectActivation() && canEditLinkedVideo() &&
      changes.every(c=>sameLinkedClips(state().tracks.find(t=>t.id===c.trackId)?.clips,undo?c.after:c.before));
    if(!current())return false;
    if(!undo && publishedOnce){
      const files=new Map<string,string>();
      for(const c of changes)for(let i=0;i<c.after.length;i++){
        const next=c.after[i];
        if(next===c.before[i])continue;
        files.set(next.filePath,next.linkedVideo!.preparedAudioSha256!);
        files.set(next.linkedVideo!.filePath,next.linkedVideo!.sourceSha256!);
      }
      for(const [path,digest] of files)await identifyLinkedFile(path,digest);
      if(!current())return false;
    }
    const dest=new Map(changes.map(c=>[c.trackId,undo?c.before:c.after]));
    const tracks=state().tracks.map(t=>dest.has(t.id)?{...t,clips:dest.get(t.id)!}:t);
    const items=projectMediaInventory({...state(),tracks}).filter(i=>affected.has(i.key));
    const entries=(await Promise.all(items.map(i=>missingProjectAsset(i,true)))).filter(x=>x!==null);
    if(!undo && entries.some(e=>changes.some(c=>c.after.some((v,i)=>v!==c.before[i] &&
      (mediaPathKey(v.filePath)===mediaPathKey(e.path)||mediaPathKey(v.linkedVideo!.filePath)===mediaPathKey(e.path))))))
      throw new Error("The repaired media is no longer available. Locate it again.");
    const paths=new Set<string>();
    for(const c of changes)for(let i=0;i<c.before.length;i++)if(c.before[i]!==c.after[i]){paths.add(c.before[i].filePath);paths.add(c.after[i].filePath);}
    const offline=new Set((await Promise.all([...paths].map(async p=>await nativeBridge.fileExists(p)?null:p))).filter(p=>p!==null));
    const playable=(clips:AudioClip[])=>clips.map(c=>offline.has(c.filePath)?{...c,muted:true}:c);
    const published:{id:string;from:AudioClip[];to:AudioClip[]}[]=[];
    try{
      for(const c of changes){
        if(!current())throw new Error("The target project changed.");
        const before=c.before.filter((v,i)=>v!==c.after[i]),after=c.after.filter((v,i)=>v!==c.before[i]);
        const from=playable(undo?after:before),to=playable(undo?before:after);
        published.push({id:c.trackId,from,to});await publishLinkedVoices(c.trackId,linkedVoiceChanges(from,to,true));
      }
      if(!current())throw new Error("The target project changed.");
      useDAWStore.setState(s=>{
        const missing=[...s.missingMediaFiles.filter(e=>e.kind==="nam"||!affected.has(mediaPathKey(e.path))),...entries];
        return {tracks:s.tracks.map(t=>dest.has(t.id)?{...t,clips:dest.get(t.id)!}:t),missingMediaFiles:missing,
          showMissingMedia:missing.length>0,isModified:true};
      });
      if(!undo)publishedOnce=true;
      return true;
    }catch(error){
      if(epoch===getProjectEpoch() && activation===getProjectActivation()){
        try{for(const p of published.reverse())await publishLinkedVoices(p.id,linkedVoiceChanges(p.to,p.from,true));}
        catch{useDAWStore.setState({projectRestoreError:"Linked media rollback failed. Reopen the saved project."});}
      }
      throw error;
    }
  });
  if(!await commandManager.execute({type:"LINKED_VIDEO",description,timestamp:Date.now(),execute:()=>replay(false),undo:()=>replay(true)}))
    throw new Error(commandManager.getError()||"The linked source repair could not be applied.");
}

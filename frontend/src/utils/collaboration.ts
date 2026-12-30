export interface SharedMarker {id:string;time:number;name:string;}
export interface SharedClip {id:string;trackId:string;start:number;duration:number;offset:number;asset:string;name:string;}
export interface SharedBase {version:1;projectId:string;markers:SharedMarker[];clips:SharedClip[];}
export type SharedOperation={id:string;kind:"set";target:string;expectedVersion:number;changes:{time:number;name:string}|{start:number}}|{id:string;kind:"undo";undoId:string;expectedVersion:number};
export interface SharedObject {kind:"markers"|"clips";value:SharedMarker|SharedClip;version:number;lastOp:string;}
export interface SharedSnapshot {version:1;roomId:string;revision:number;base:SharedBase;baseHash:string;objects:SharedObject[];media:Array<{hash:string;bytes:number;rate:number;channels:number;frames:number;available:boolean}>;memberId:string;role:"owner"|"editor"|"viewer";members:Array<{id:string;role:"owner"|"editor"|"viewer";revoked:boolean;author:string}>;undoOp:string;}
export interface CollaborationState {connectionId:string;snapshot:SharedSnapshot|null;pending:SharedOperation[];status:"online"|"offline"|"blocked"|"revoked"|"deleted";error:string;conflict:string;}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown,max:number,empty=false):v is string=>typeof v==="string"&&(empty||!!v.trim())&&v.length<=max&&!/[\u0000-\u001f]/.test(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const number=(v:unknown,min=0,max=86400):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const revision=(v:unknown):v is number=>number(v,0,1024)&&Number.isInteger(v);
const role=(v:unknown):v is SharedSnapshot["role"]=>v==="owner"||v==="editor"||v==="viewer";
function marker(v:unknown):SharedMarker {if(!object(v)||!id(v.id)||!number(v.time)||!text(v.name,200))throw new Error("Invalid shared marker.");return{id:v.id,time:v.time,name:v.name};}
function clip(v:unknown):SharedClip {if(!object(v)||!id(v.id)||!id(v.trackId)||!number(v.start)||!number(v.duration,.000001)||!number(v.offset)||!hash(v.asset)||!text(v.name,200)||v.start+v.duration>86400)throw new Error("Invalid shared clip placement.");return{id:v.id,trackId:v.trackId,start:v.start,duration:v.duration,offset:v.offset,asset:v.asset,name:v.name};}
export function parseSharedBase(v:unknown):SharedBase {
  if(!object(v)||v.version!==1||!id(v.projectId)||!Array.isArray(v.markers)||v.markers.length>64||!Array.isArray(v.clips)||v.clips.length>16||!v.markers.length&&!v.clips.length)throw new Error("Select markers and/or at most 16 ordinary audio clips.");
  const result:SharedBase={version:1,projectId:v.projectId,markers:v.markers.map(marker),clips:v.clips.map(clip)},ids=new Set([...result.markers,...result.clips].map(o=>o.id));
  if(ids.size!==result.markers.length+result.clips.length||new Set(result.clips.map(c=>c.asset)).size>8)throw new Error("Duplicate shared IDs or more than eight assets.");return result;
}
export function parseSharedOperation(v:unknown):SharedOperation {
  if(!object(v)||!id(v.id)||!revision(v.expectedVersion))throw new Error("Invalid queued shared edit.");
  if(v.kind==="undo"&&id(v.undoId))return{id:v.id,kind:"undo",undoId:v.undoId,expectedVersion:v.expectedVersion};
  if(v.kind!=="set"||!id(v.target)||!object(v.changes))throw new Error("Invalid queued shared edit.");
  if(number(v.changes.time)&&text(v.changes.name,200))return{id:v.id,kind:"set",target:v.target,expectedVersion:v.expectedVersion,changes:{time:v.changes.time,name:v.changes.name}};
  if(number(v.changes.start))return{id:v.id,kind:"set",target:v.target,expectedVersion:v.expectedVersion,changes:{start:v.changes.start}};
  throw new Error("Only marker time/label and clip placement can be shared.");
}
export function parseSharedSnapshot(v:unknown):SharedSnapshot {
  if(!object(v)||v.version!==1||!id(v.roomId)||!revision(v.revision)||!hash(v.baseHash)||!id(v.memberId)||!role(v.role)||!Array.isArray(v.objects)||v.objects.length>80||!Array.isArray(v.media)||v.media.length>8||!Array.isArray(v.members)||v.members.length>16||!text(v.undoOp,128,true))throw new Error("Invalid shared room snapshot.");
  const base=parseSharedBase(v.base),seen=new Set<string>();
  const objects=v.objects.map((o):SharedObject=>{
    if(!object(o)||(o.kind!=="markers"&&o.kind!=="clips")||!revision(o.version)||!text(o.lastOp,128,true))throw new Error("Invalid shared object version.");
    const value=o.kind==="markers"?marker(o.value):clip(o.value),original=base[o.kind].find(c=>c.id===value.id);
    if(!original||seen.has(value.id)||o.kind==="clips"&&JSON.stringify({...original,start:0})!==JSON.stringify({...value,start:0}))throw new Error("Shared immutable source identity changed.");seen.add(value.id);
    return{kind:o.kind,value,version:o.version,lastOp:o.lastOp};
  });if(seen.size!==base.markers.length+base.clips.length)throw new Error("A shared object is missing.");
  const mediaIds=new Set<string>();const media=v.media.map(m=>{if(!object(m)||!hash(m.hash)||mediaIds.has(m.hash)||!base.clips.some(c=>c.asset===m.hash)||!number(m.bytes,44,8*1024*1024)||!number(m.rate,8000,96000)||!number(m.frames,1,96000*30)||![1,2].includes(Number(m.channels))||typeof m.available!=="boolean")throw new Error("Invalid shared media state.");mediaIds.add(m.hash);return{hash:m.hash,bytes:m.bytes,rate:m.rate,channels:m.channels as number,frames:m.frames,available:m.available};});
  const memberIds=new Set<string>();const members=v.members.map(m=>{if(!object(m)||!id(m.id)||memberIds.has(m.id)||!role(m.role)||typeof m.revoked!=="boolean"||!text(m.author,100))throw new Error("Invalid shared membership.");memberIds.add(m.id);return{id:m.id,role:m.role,revoked:m.revoked,author:m.author};});
  if(!members.some(m=>m.id===v.memberId&&m.role===v.role&&!m.revoked)||members.filter(m=>!m.revoked).length>2)throw new Error("Inconsistent shared membership.");
  return{version:1,roomId:v.roomId,revision:v.revision,base,baseHash:v.baseHash,objects,media,memberId:v.memberId,role:v.role,members,undoOp:v.undoOp};
}
export function parseCollaborationState(v:unknown):CollaborationState {
  if(!object(v)||typeof v.connectionId!=="string"||!/^[a-f0-9]{32}$/.test(v.connectionId)||!Array.isArray(v.pending)||v.pending.length>32||!text(v.error,2000,true)||!text(v.conflict,128,true)||!["online","offline","blocked","revoked","deleted"].includes(String(v.status)))throw new Error("Invalid retained collaboration connection.");
  const pending=v.pending.map(parseSharedOperation);if(new Set(pending.map(o=>o.id)).size!==pending.length)throw new Error("Duplicate queued operation ID.");
  const snapshot=v.snapshot===null?null:parseSharedSnapshot(v.snapshot);if(v.status==="online"&&!snapshot)throw new Error("An online connection needs a room snapshot.");
  return{connectionId:v.connectionId,snapshot,pending,status:v.status as CollaborationState["status"],error:v.error,conflict:v.conflict};
}

import {awaitTask} from '../awaitTask'
import {channelsOf,FRAME_LIMIT,framesOf,RATE,readFrames,type Clip,type Source} from '../session'
import {catalog,confirm,outputNames,type Choice} from './catalog'
import {checkOverlap,hop,outputBytes,type StemCheckpoint} from './checkpoint'
import type {Stereo} from './spectrum'

// Increment after changing the overlap algorithm, resampler or model layout.
// Hashes identify each pinned page table. No file, file name or terms persist.
export const pins={
  'bs-roformer-sw':'4ae9f244811d09ffa2066deb41b6ef2d150b03f1d322129ac37ad9772248fdd6',
  'deformer-s':'5c34bd6af9774dc5fc1819a09e5b0bb52c142b19fb393b8db79d4b29b882fcc0',
  'deformer-m':'eda2043b8dc54460310dc39fe825952e2ed93c1b85d1977362e8bb6a64b1e4d4',
}
export const pauseLimit=256*1024*1024
const version='48k-overlap-1'
type Address=Pick<Clip,'asset'|'start'|'offset'|'length'>
export type Recipe={
  version:typeof version;pin:string;project:string;clip:string;original:Address;input:Address;dry:boolean
  model:Choice['model'];individual:boolean;outputs?:number[];signature:string
}
export interface Pause extends Recipe {
  pages:string[];tail:string;manifest?:string;secondsPerWindow:number
}
export type Slot={ticket:string|null;pause?:Pause;damaged?:boolean}
const damaged='The saved stem pause is incomplete or incompatible. Discard it to start again.'
export const changed='The saved stem pause changed in another window. Refresh it before continuing.'
function check(ok:unknown,message=damaged):asserts ok {if(!ok)throw Error(message)}
function address({asset,start,offset,length}:Clip):Address{return {asset,start,offset,length}}
function same(a:Address,b:Address){
  return a.asset===b.asset&&a.start===b.start&&a.offset===b.offset&&a.length===b.length
}
function validAddress(a:Address){
  return typeof a?.asset==='string'&&a.asset.length>0&&a.asset.length<=256&&
    [a.start,a.offset,a.length].every(n=>Number.isSafeInteger(n)&&n>=0)&&a.length>0&&
    a.start+a.length<=FRAME_LIMIT&&a.offset+a.length<=FRAME_LIMIT
}
function validExcerpt(original:Address,input:Address,dry:boolean){
  const delta=input.start-original.start
  return delta>=0&&delta+input.length<=original.length&&
    (dry?input.offset>=original.offset+delta:input.asset===original.asset&&input.offset===original.offset+delta)
}
function linkedDry(original:Clip,input:Address){
  return !!original.processing&&input.asset===original.processing.dry&&
    input.offset===original.processing.offset+original.offset+input.start-original.start
}
const hash=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
export function readSlot(raw:unknown):Slot{
  if(raw===undefined)return {ticket:null}
  if(!raw||typeof raw!=='object')return {ticket:null,damaged:true}
  const {ticket,pause}=raw as Slot
  if(typeof ticket!=='string'||!/^[a-f0-9-]{36}$/.test(ticket))return {ticket:null,damaged:true}
  if(pause===undefined)return {ticket}
  try{
    const p=pause
    check(p.version===version&&Object.hasOwn(pins,p.model)&&p.pin===pins[p.model])
    check(typeof p.individual==='boolean'&&[p.project,p.clip].every(id=>typeof id==='string'&&id.length>0&&id.length<=256))
    check(typeof p.dry==='boolean'&&validAddress(p.original)&&validAddress(p.input)&&p.input.length<=180*RATE)
    check(validExcerpt(p.original,p.input,p.dry)&&(p.manifest===undefined||hash(p.manifest)))
    const choice=choiceOf(p)
    check(p.model!=='bs-roformer-sw'||!p.individual)
    const steps=p.pages.length
    check(Array.isArray(p.pages)&&steps>0&&(steps+1)*hop(choice)<p.input.length&&Array.from(p.pages).every(hash))
    check(hash(p.tail)&&hash(p.signature)&&Number.isFinite(p.secondsPerWindow)&&p.secondsPerWindow>0&&p.secondsPerWindow<86400)
    check(outputBytes(choice,p.input.length)<=pauseLimit)
    return {ticket,pause}
  }catch{return {ticket,damaged:true}}
}
export function choiceOf(p:Recipe):Choice {
  // For shape checks only. A fresh user approval is required for actual resume.
  return {model:p.model,individual:p.individual,outputs:p.outputs,approved:false}
}
export function matchesOriginal(p:Recipe,project:string,clip:Clip) {
  return p.project===project&&p.clip===clip.id&&same(p.original,clip)&&(!p.dry||linkedDry(clip,p.input))
}
export function matchesRecipe(p:Recipe,project:string,original:Clip,clip:Clip,dry:boolean,choice:Choice){
  return matchesOriginal(p,project,original)&&p.clip===clip.id&&same(p.input,clip)&&p.dry===dry&&
    p.model===choice.model&&p.individual===choice.individual&&outputNames(choiceOf(p)).join()===outputNames(choice).join()
}
async function digest(bytes:ArrayBuffer,signal:AbortSignal) {
  signal.throwIfAborted()
  const out=await awaitTask(crypto.subtle.digest('SHA-256',bytes),signal)
  return Array.from(new Uint8Array(out),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function recipe(project:string,original:Clip,clip:Clip,dry:boolean,source:Source,choice:Choice,signal:AbortSignal):Promise<Recipe>{
  signal.throwIfAborted()
  confirm(choice,catalog[choice.model].bytes)
  check(outputBytes(choice,clip.length)<=pauseLimit,'Saved pauses support 256 MiB of outputs. Choose fewer parts or a shorter selection.')
  check(validAddress(original)&&validAddress(clip)&&clip.id===original.id&&clip.offset+clip.length<=framesOf(source))
  check(validExcerpt(original,clip,dry)&&(!dry||linkedDry(original,clip)))
  const header={project,clip:clip.id,original:address(original),input:address(clip),dry,model:choice.model,
    individual:choice.individual,outputs:choice.outputs?.slice(),pin:pins[choice.model]}
  const hashes:string[]=[]
  for(let at=0;at<clip.length;at+=262144){
    signal.throwIfAborted()
    const planes=await awaitTask(readFrames(source,clip.offset+at,Math.min(262144,clip.length-at)),signal)
    for(const plane of planes){
      signal.throwIfAborted()
      hashes.push(await digest(plane.buffer as ArrayBuffer,signal))
    }
  }
  const signature=await digest(new TextEncoder().encode(JSON.stringify([version,header,channelsOf(source),hashes])).buffer,signal)
  signal.throwIfAborted()
  return {...header,version,signature}
}

// Individual hashes alone cannot catch stale overlap + digest pairs or
// whole pages reordered along with their hashes. Bind the small ordered
// table to this source without ever re-reading the earlier PCM here.
function manifest(signature:string,pages:string[],tail:string,signal:AbortSignal) {
  return digest(new TextEncoder().encode(JSON.stringify([version,signature,pages,tail])).buffer,signal)
}
async function verifyManifest(p:Pause,signal:AbortSignal) {
  // Existing local jobs only have per-page hashes. Continue to validate
  // those on restore and add a manifest on the next completed window.
  if(p.manifest!==undefined)check(p.manifest===await manifest(p.signature,p.pages,p.tail,signal))
}

// One contiguous page and one tail per completed hop. Keep each below 9 MiB.
export async function encodePause(key:Recipe,previous:Pause|undefined,next:StemCheckpoint,signal:AbortSignal){
  signal.throwIfAborted()
  const step=hop(next.choice),index=previous?.pages.length??0
  check(!previous||previous.signature===key.signature,changed)
  if(previous)await verifyManifest(previous,signal)
  signal.throwIfAborted()
  checkOverlap(next.choice,next.clip.length,next.resume)
  check(next.resume.start===(index+1)*step&&same(key.input,next.clip)&&key.clip===next.clip.id)
  check(key.model===next.choice.model&&key.individual===next.choice.individual&&
    outputNames(choiceOf(key)).join()===outputNames(next.choice).join())
  check(next.sink.length===outputNames(next.choice).length&&next.sink.every(pair=>pair.length===2&&
    pair.every(plane=>plane.length===index+1&&plane[index].size===step*4)))
  const page=await awaitTask(new Blob(next.sink.flatMap(pair=>pair.map(parts=>parts[index]))).arrayBuffer(),signal)
  const tail=await awaitTask(new Blob(next.resume.tail.flat().map(a=>a as Float32Array<ArrayBuffer>)).arrayBuffer(),signal)
  const pages=[...previous?.pages??[],await digest(page,signal)],overlapHash=await digest(tail,signal)
  const pause={...key,pages,tail:overlapHash,manifest:await manifest(key.signature,pages,overlapHash,signal),secondsPerWindow:next.secondsPerWindow}
  signal.throwIfAborted()
  const slot={ticket:crypto.randomUUID(),pause}
  check(readSlot(slot).pause)
  return {index,page,tail,slot}
}

export async function decodePause(p:Pause,key:Recipe,clip:Clip,source:Source,choice:Choice,file:File,
  read:(page:number|'tail')=>Promise<unknown>,signal:AbortSignal):Promise<StemCheckpoint>{
  signal.throwIfAborted()
  confirm(choice,file.size)
  check(p.signature===key.signature,'The source audio or settings changed. Reopen the original or discard this pause.')
  check(p.clip===clip.id&&same(p.input,clip)&&p.model===choice.model&&p.individual===choice.individual&&
    outputNames(choiceOf(p)).join()===outputNames(choice).join())
  await verifyManifest(p,signal)
  const step=hop(choice),count=outputNames(choice).length
  async function load(index:number|'tail',expected:string){
    signal.throwIfAborted()
    const data=await awaitTask(read(index),signal)
    check(data instanceof ArrayBuffer&&data.byteLength===count*step*8&&await digest(data,signal)===expected)
    signal.throwIfAborted()
    return data
  }
  const sink=Array.from({length:count},()=>[[] as Blob[],[] as Blob[]])
  for(const [i,expected] of p.pages.entries()){
    const data=await load(i,expected)
    // Independent blobs survive removal of the scratch record after review.
    sink.forEach((pair,j)=>pair.forEach((list,c)=>list.push(new Blob([new Uint8Array(data,(2*j+c)*step*4,step*4)]))))
  }
  const bytes=await load('tail',p.tail)
  const tail=sink.map((_,j):Stereo=>[new Float32Array(bytes,2*j*step*4,step),new Float32Array(bytes,(2*j+1)*step*4,step)])
  const resume={start:p.pages.length*step,tail}
  checkOverlap(choice,clip.length,resume)
  return {file,choice,clip,source,sink,resume,secondsPerWindow:p.secondsPerWindow}
}

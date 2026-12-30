import {retain} from '../editing'
import type {Snapshot} from '../library'
import {colors,PROJECT_LIMIT,storageBytes,TRACK_LIMIT,uid,validate,type DiskSound,type Track} from '../session'
import {chooseTake,takePeers} from '../shell/takes'
import {PageMixer} from '../stream/render'

export type PrintMode='freeze'|'consolidate'
export function planTrackPrint(state:Snapshot,source:Track,mode:PrintMode,budget:number){
  const {doc,media}=state
  validate(doc,media)
  if(!doc.tracks.includes(source)||!source.clips.length||source.id===doc.desktop?.trackId)
    throw Error('Select an editable track with audio.')
  if(source.muted || takePeers(doc,source).some(t=>t!==source && (!t.muted||t.soloed)))
    throw Error('Make this the only active take in its set first.')
  if(doc.tracks.length>=TRACK_LIMIT || doc.tracks.reduce((n,t)=>n+t.clips.length,0)>=512)
    throw Error('Leave room for one extra track and clip.')
  const from=Math.min(...source.clips.map(c=>c.start))
  const to=Math.max(...source.clips.map(c=>c.start+c.length))
  if(!Number.isSafeInteger(budget)||storageBytes(media)+(to-from)*8>Math.min(budget,PROJECT_LIMIT))
    throw Error('This stereo print exceeds the project storage limit. Free space or shorten the track.')
  // Copy only clip processing and, for Freeze, the channel insert. Strip
  // bus assignment, sends, fader, polarity, pan and automation until playback.
  const dry:Track={id:source.id,name:source.name,color:source.color,clips:source.clips,
    volume:1,muted:false,soloed:false,...(source.layers && {layers:true}),
    ...(mode==='freeze' && source.inserts && {inserts:source.inserts})}
  const isolated=retain({id:doc.id,name:doc.name,tracks:[dry]},media)
  validate(isolated.doc,isolated.media)
  return {isolated,from,to}
}
export type PrintPlan=ReturnType<typeof planTrackPrint> & {unclipped?:boolean}

export async function renderTrackPrint(wasm:WebAssembly.Module,plan:PrintPlan,report:(progress:number)=>void):Promise<DiskSound>{
  const {isolated,from,to}=plan
  const mixer=new PageMixer(wasm,isolated)
  // A dry glue print is fed back through the destination mixer. Keep float
  // peaks above unity until then. Reuse one render item across every page.
  const output=plan.unclipped?{from,to,name:'Glue',bytes:(to-from)*8}:undefined
  const parts:[Blob[],Blob[]]=[[],[]]
  let last=-1
  for(let start=from;start<to;){
    const page=await mixer.page(start,to,output)
    if(!page.left.length || page.right.length!==page.left.length ||
       !page.left.every(Number.isFinite)||!page.right.every(Number.isFinite)) throw Error('Invalid samples in this print.')
    for(const [i,plane] of [page.left,page.right].entries())
      parts[i].push(new Blob([plane.buffer as ArrayBuffer]))
    start+=page.left.length
    const percent=Math.floor(100*(start-from)/(to-from))
    if(percent!==last){report(percent);last=percent}
  }
  return {kind:'pcm-f32',frames:to-from,planes:parts.map(chunks=>new Blob(chunks))}
}

export function installTrackPrint(state:Snapshot,source:Track,mode:PrintMode,budget:number,pcm:DiskSound){
  const {from,to}=planTrackPrint(state,source,mode,budget)
  if(pcm.kind!=='pcm-f32'||pcm.frames!==to-from||pcm.planes.length!==2)
    throw Error('Incomplete print. The original take is unchanged.')
  const {doc}=state
  const asset=uid()
  const media=new Map(state.media).set(asset,pcm)
  const title=mode==='freeze'?'Frozen':'Consolidated'
  const name=title+' · '+source.name.slice(0,80)
  const target:Track={...source,id:uid(),name,color:colors[doc.tracks.length%colors.length],
    clips:[{id:uid(),asset,name,start:from,offset:0,length:to-from}]}
  delete target.layers
  if(mode==='freeze') delete target.inserts
  const ids=new Set([source.id,target.id,...takePeers(doc,source).map(t=>t.id)])
  const next=chooseTake({...doc,tracks:[...doc.tracks,target]},source,ids,target)
  validate(next,media)
  return {doc:next,media,track:next.tracks.at(-1)!}
}

import {archiveAsync,unpack} from '../archive'
import {rampAt} from '../clipLevel'
import type {Snapshot} from '../library'
import {blank,bounded,BYTE_LIMIT,channelsOf,colors,framesOf,readFrames,uid,validate,type Media,type Track} from '../session'
import {checkBank,sources,type PadBank} from './padBank'
import {padLimit} from './padSources'

const format='OpenStudio pad kit 1'
function lane(name:string,color:string):Track {
  return {id:uid(),name,color,muted:true,soloed:false,volume:1,clips:[]}
}
function rebound(bank:PadBank,map:Map<string,string>){
  return bank.map(p=>{
    if(!p) return null
    const id=map.get(p.id)
    if(!id)throw Error('A pad source is missing. Reassign it before transferring this kit.')
    return {...p,id}
  })
}

// Derive a new, independent project. No source paths, clip names, settings,
// adjacent audio or unassigned media from the original session may travel.
export async function writeKit({doc,media}:Snapshot,bank:PadBank,signal:AbortSignal){
  checkBank(bank)
  const clips=sources(doc)
  const track=lane('Pad samples',colors[0])
  const isolated:Media=new Map()
  const ids=new Map<string,string>()
  let start=0,bytes=0
  for(const [index,pad] of bank.entries()){
    signal.throwIfAborted()
    if(!pad)continue
    const c=clips.find(item=>item.id===pad.id)
    const source=c&&media.get(c.asset)
    if(!c||!source)throw Error('Reassign pad '+(index+1)+' before saving this kit.')
    if(pad.cycle && pad.cycle.to>c.length) throw Error('Reset the loop markers for pad '+(index+1)+' after trimming.')
    if(ids.has(pad.id))continue
    if(c.length>padLimit)throw Error('Trim each assigned sample to 30 seconds or less.')
    bytes+=channelsOf(source)*c.length*4
    if(bytes>BYTE_LIMIT)throw Error('A pad kit holds up to 64 MiB of audio.')
    const sound=await readFrames(source,c.offset,c.length)
    if(c.level) for(const plane of sound)for(let i=0;i<plane.length;i++)
      plane[i]*=c.level.muted?0:c.level.gain*rampAt(c.level,i)
    const id=uid(),asset=uid()
    ids.set(pad.id,id)
    isolated.set(asset,bounded(sound,isolated))
    track.clips.push({id,asset,name:'Sample '+(index+1),start,offset:0,length:c.length})
    start+=c.length
  }
  if(!ids.size)throw Error('Assign at least one sample.')
  return archiveAsync({...blank(),name:format,tracks:[track],pads:rebound(bank,ids)},isolated,signal)
}

export async function readKit(file:Blob,signal:AbortSignal){
  if(file.size>BYTE_LIMIT+65536)throw Error('This file exceeds the pad kit size limit.')
  const {doc,media}=await unpack(file,signal)
  const track=doc.tracks[0]
  if(doc.name!==format||doc.desktop||!doc.pads||doc.tracks.length!==1||!track.muted)
    throw Error('Choose a pad kit ZIP exported from Sample pads.')
  const assigned=new Set(doc.pads.flatMap(p=>p?[p.id]:[]))
  if(!assigned.size||track.clips.length!==assigned.size||media.size!==assigned.size)
    throw Error('Unexpected or missing pad samples.')
  const assets=new Set<string>()
  for(const c of track.clips){
    const src=media.get(c.asset)
    if(!assigned.delete(c.id)||!src||c.length>padLimit||c.offset||c.length!==framesOf(src)||
        assets.has(c.asset)||c.pattern||c.processing||c.level)throw Error('Invalid pad sample.')
    if(doc.pads.some(p=>p?.id===c.id && p.cycle && p.cycle.to>c.length)) throw Error('Invalid loop markers.')
    assets.add(c.asset)
  }
  return {bank:doc.pads,clips:track.clips,media}
}

export type PadKit=Awaited<ReturnType<typeof readKit>>
export function insertKit(state:Snapshot,kit:PadKit):Snapshot{
  const media=new Map(state.media)
  const track=lane('Pad samples',colors[state.doc.tracks.length%colors.length])
  const ids=new Map<string,string>()
  let start=0
  for(const c of kit.clips){
    const id=uid(),asset=uid()
    ids.set(c.id,id)
    media.set(asset,bounded(kit.media.get(c.asset)!,media))
    track.clips.push({id,asset,name:'Sample '+(kit.bank.findIndex(p=>p?.id===c.id)+1),start,offset:0,length:c.length})
    start+=c.length
  }
  const doc={...state.doc,pads:rebound(kit.bank,ids),tracks:[...state.doc.tracks,track]}
  validate(doc,media)
  return {doc,media}
}

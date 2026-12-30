import {detectTransients} from '../clipAudio'
import {sliceClip} from '../clipLevel'
import type {Snapshot} from '../library'
import {addTake,bounded,framesOf,RATE,uid,validate,type Source} from '../session'
import {independent} from '../shell/clipPolicy'
import {sources, type PadBank,checkBank} from './padBank'

export interface CapturePad {bank:PadBank;index:number}
export const padLimit=30*RATE

// A new pad source always occupies its own muted track. Leave the journal
// available for ordinary take recovery if assigning or saving is interrupted.
export function assignTake(raw:Snapshot,{index,bank}:CapturePad) {
  checkBank(bank)
  const track=raw.doc.tracks.at(-1)
  if (!track || track.clips.length!==1 || !Number.isInteger(index) || index<0 || index>=16 ||
      track.clips[0].length>padLimit) throw Error('Choose one sample of up to 30 seconds.')
  const pads=bank.map((p,i)=>i===index?{id:track.clips[0].id,shift:0,gain:1,loop:false}:p)
  const doc={...raw.doc,pads,tracks:[...raw.doc.tracks.slice(0,-1),{...track,muted:true}]}
  validate(doc,raw.media)
  return {doc,media:raw.media}
}

export function importPad(state:Snapshot,sound:Source,pad:CapturePad) {
  const asset=uid()
  const media=new Map(state.media).set(asset,bounded(sound,state.media))
  const doc=addTake(state.doc,asset,'Sample '+(pad.index+1),0,framesOf(sound))
  return assignTake({doc,media},pad)
}

// Reuse source planes. The independent lane owns new clip IDs and keeps
// source offsets and the original fade window. Never change the sounding lane.
export async function slicePads(state:Snapshot,{index,bank}:CapturePad,threshold:number,gap:number,signal:AbortSignal) {
  checkBank(bank)
  const pad=bank[index]
  const source=sources(state.doc).find(c=>c.id===pad?.id)
  if(!source || !pad || source.length>padLimit) throw Error('Choose a source up to 30 seconds.')
  const cuts=await detectTransients(state,source.id,threshold,gap,{signal})
  signal.throwIfAborted()
  if(!cuts.length) throw Error('No separate attacks found. Lower the threshold or reduce the gap.')
  const free=bank.flatMap((v,i)=>!v || i===index?[i]:[])
  if(cuts.length>=free.length) throw Error('Need '+(cuts.length+1)+' pads. Free more slots or increase the gap.')
  const doc=addTake(state.doc,source.asset,'Slices',source.start,source.length)
  const lane=doc.tracks.at(-1)!
  lane.muted=true
  const pads=bank.slice()
  const order=[index,...free.filter(i=>i>index),...free.filter(i=>i<index)]
  lane.clips=[...cuts,source.length].map((end,i)=>{
    const start=i?cuts[i-1]:0
    const clip=independent(sliceClip(source,start,end-start))
    clip.id=uid()
    clip.name=('Slice '+(i+1)+' · '+source.name).slice(0,80)
    pads[order[i]]={shift:pad.shift,gain:pad.gain,id:clip.id,loop:false,...(!i && pad.keys && {keys:pad.keys})}
    return clip
  })
  doc.pads=pads
  validate(doc,state.media)
  return {doc,media:state.media}
}

export function chromatic(bank:PadBank,index:number) {
  checkBank(bank)
  const pad=bank[index]
  if(!pad) throw Error('Choose a source pad.')
  // Do not overwrite an existing zone. In a full bank the user can
  // explicitly reassign each note from its clip picker instead.
  if(bank.some((p,i)=>p && i!==index)) throw Error('Start with one assigned pad to map the keyboard.')
  return bank.map((_,i)=>({id:pad.id,gain:pad.gain,loop:pad.loop,...(pad.cycle && {cycle:pad.cycle}),shift:i-8,...(i===8 && pad.keys && {keys:pad.keys})}))
}

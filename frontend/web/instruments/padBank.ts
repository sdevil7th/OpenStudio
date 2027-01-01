import {RATE,FRAME_LIMIT,TRACK_LIMIT,addTake,bounded,readFrames,uid,validate,type Sound,type Session} from '../session'
import {rampAt} from '../clipLevel'
import type {Snapshot} from '../library'
import {checkBank,type Pad,type PadBank} from './padSchema'
export {emptyBank,checkBank,type Pad,type PadBank} from './padSchema'

export const sources=(doc:Session)=>doc.tracks.flatMap(t=>t.id===doc.desktop?.trackId?[]:t.clips)
export function scene(bank:PadBank,index:number) {
  const base=Math.floor(index/4)*4
  return bank.slice(base,base+4).filter((p):p is Pad=>!!p)
}
export interface Hit {name:string;loop:boolean;sound:Sound;loopStart?:number}
// Use the same integer windows for playback, capture admission and print.
// No sample planes are read until the combined budget has been checked.
export function padWindow(pad:Pad,clipLength:number) {
  const cycle=pad.loop?pad.cycle:undefined
  const span=cycle?.to??clipLength
  const step=2**(pad.shift/12),length=Math.max(1,Math.round(span/step))
  return {step,span,length,loopStart:cycle?Math.round(cycle.from/step):0}
}
export function samplePlan(state:Snapshot,pads:Pad[]){
  const available=sources(state.doc)
  let frames=0
  return pads.map(pad=>{
    const c=available.find(c=>c.id===pad.id)
    if(!c) throw Error('A source clip is missing. Reassign its pad.')
    const window=padWindow(pad,c.length)
    if(window.span>c.length) throw Error('The source was trimmed. Reset the loop markers for '+c.name+'.')
    frames+=window.length
    if(c.length>RATE*30||frames>RATE*48) throw Error('Trim the source to 30 seconds or less. Keep the combined pitched samples within 48 seconds.')
    const source=state.media.get(c.asset)
    if(!source) throw Error('Missing source audio.')
    return {c,source,pad,...window}
  })
}
export async function hits(state:Snapshot,pads:Pad[],signal:AbortSignal){
  if(!pads.length||pads.length>4) throw Error('Choose up to four pads.')
  signal.throwIfAborted()
  const result:Hit[]=[]
  for(const {c,source,pad,span,step,length,loopStart} of samplePlan(state,pads)){
    signal.throwIfAborted()
    const input=await readFrames(source,c.offset,span)
    signal.throwIfAborted()
    const sound=input.map(channel=>{
      if(c.level) for(let i=0;i<channel.length;i++) channel[i]*=c.level.muted?0:c.level.gain*rampAt(c.level,i)
      const out=new Float32Array(length)
      for(let i=0;i<length;i++){
        const x=Math.min(channel.length-1,i*step),k=Math.floor(x)
        const v=channel[k]+(x-k)*(channel[Math.min(k+1,channel.length-1)]-channel[k])
        out[i]=Math.max(-1,Math.min(1,v*pad.gain))
      }
      return out
    })
    result.push({name:('Pad · '+c.name).slice(0,80),loop:pad.loop,sound,...(pad.loop && pad.cycle && {loopStart})})
  }
  return result
}

// Preserve the source clips. Commit one new lane per sounding pad and
// reference each printed asset for subsequent loop cycles.
export function insertScene(state:Snapshot,bank:PadBank,parts:Hit[],start:number,cycles:number){
  checkBank(bank)
  if(!Number.isInteger(cycles)||cycles<1||cycles>16||!parts.length||parts.length>4||
    state.doc.tracks.length+parts.length>TRACK_LIMIT) throw Error('Choose 1–16 cycles and leave a free track for each pad.')
  let doc:Session={...state.doc,pads:bank}
  const media=new Map(state.media),ids:string[]=[]
  for(const part of parts){
    const length=part.sound[0].length,count=part.loop?cycles:1
    const offset=part.loopStart??0
    const repeat=length-offset
    if(start+length+(count-1)*repeat>FRAME_LIMIT) throw Error('Scene extends past 30 minutes.')
    const asset=uid()
    media.set(asset,bounded(part.sound,media))
    doc=addTake(doc,asset,part.name,start,length)
    const track=doc.tracks.at(-1)!,first=track.clips[0]
    ids.push(first.id)
    for(let i=1;i<count;i++) track.clips.push({...first,id:uid(),start:start+length+(i-1)*repeat,offset,length:repeat})
  }
  validate(doc,media)
  return {doc,media,ids}
}

// The keyboard resolves to exactly one layer. Zone overlap is rejected on
// assignment and on archive load. Keep the bank itself at its stored tuning.
export function sampleKey(bank:PadBank,note:number,velocity:number) {
  checkBank(bank)
  if(!Number.isInteger(note) || note<0 || note>127 || !Number.isInteger(velocity) || velocity<1 || velocity>127)
    throw Error('Use MIDI notes 0–127 and velocity 1–127.')
  const index=bank.findIndex(p=>p?.keys && note>=p.keys.low && note<=p.keys.high &&
    velocity>=p.keys.soft && velocity<=p.keys.hard)
  const pad=bank[index]
  if (!pad?.keys) return
  return {index,pad:{...pad,shift:pad.shift+note-pad.keys.root,gain:pad.gain*velocity/127}}
}

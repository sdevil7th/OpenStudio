import {groupPath} from '../groups'
import {selectedOutput,resumeOutput,awaitRoute} from '../live/output'
import type {Session} from '../session'
import type {Connection} from './transport'

// Zero follows the existing mixer. A positive pair diverts the contribution,
// a negative pair copies it as a cue and retains it in the main mix.
// Output numbers are one-based in the editor. Channels 1 and 2 are always
// reserved for the main mix. Refuse missing channels before starting audio.
export interface Pins {left:number;right:number;main:boolean;db:number}
export function validPins(p:Pins,pairs:number) {
  const valid=(n:number)=>n===0 || (Number.isInteger(n) && n>=3 && n<=pairs*2)
  return !!(p.left||p.right) && valid(p.left) && valid(p.right) && typeof p.main==='boolean' &&
    Number.isInteger(p.db) && p.db>=-60 && p.db<=0
}
export interface PatchBay {
  pins?:ReadonlyMap<string,Pins>
  sink:string
  tracks:ReadonlyMap<string,number>
  groups:readonly number[]
  click:number
}
export interface Hardware {midi?:Connection;others?:Connection[];audio?:PatchBay;follow?:import('./follow').Follow}
export const routeLimit=4
export const routes=(hardware?:Hardware)=>hardware?.midi?[hardware.midi,...(hardware.others??[])]:[]
export function bundle(value:Hardware,ports:Connection[]):Hardware|undefined{
  if(ports.length>routeLimit || new Set(ports.map(p=>p.port)).size!==ports.length)
    throw Error('Choose up to four different MIDI outputs.')
  if(value.follow && ports.some(p=>p.clock!=='off')) throw Error('Turn off outgoing sync on every output before following.')
  return ports.length||value.audio||value.follow?{audio:value.audio,follow:value.follow,midi:ports[0],others:ports.slice(1)}:undefined
}
export const sink=()=>selectedOutput()?.id??''
export const pairLabel=(n:number)=>(2*n+1)+'–'+(2*n+2)
export function pairCount(ctx:AudioContext){
  return Math.min(8,Math.max(1,Math.floor((ctx.destination.maxChannelCount||2)/2)))
}

export async function inspect(signal:AbortSignal){
  const ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'})
  try{
    await awaitRoute(resumeOutput(ctx),signal)
    return pairCount(ctx)
  } finally {void ctx.close().catch(()=>{})}
}

export function outputs(doc:Session,hardware:Hardware,pairs:number){
  const {audio}=hardware
  const ports=routes(hardware)
  if(audio && audio.sink!==sink()) throw Error('Playback device changed. Check Hardware routing.')
  let highest=0
  function check(pair:number){
    if(!Number.isInteger(pair)||Math.abs(pair)>=pairs)
      throw Error('Output pair unavailable. Check Hardware routing.')
    highest=Math.max(highest,Math.abs(pair))
    return pair
  }
  const click=check(audio?.click??0)
  const paths:number[]=[], left:number[]=[], right:number[]=[], gain:number[]=[]
  const silent:number[]=[]
  for(const t of doc.tracks){
    const muted=ports.some(p=>p.tracks.get(t.id)?.externalOnly)
    if(muted && t.clips.some(c=>!c.pattern)) throw Error('MIDI only would silence audio clips on '+t.name+'. Check Hardware routing.')
    function add(bus?:number){
      let pair=audio?.tracks.get(t.id)??0
      let pins=audio?.pins?.get('track:'+t.id)
      if(audio && !pair && !pins){
        groupPath(doc,bus)
        while(bus!==undefined){
          pair=audio.groups[bus]??0
          pins=audio.pins?.get('group:'+bus)
          if(pair || pins) break
          bus=doc.buses![bus].output
        }
      }
      if (pins) {
        if (!validPins(pins,pairs)) throw Error('Check the hardware output channels and level.')
        // The sign matches ordinary pairs and controls whether Main is kept.
        pair=Math.floor((Math.max(pins.left,pins.right)-1)/2)*(pins.main?-1:1)
      }
      paths.push(check(pair))
      left.push(pins ? pins.left-1 : 2*Math.abs(pair))
      right.push(pins ? pins.right-1 : 2*Math.abs(pair)+1)
      gain.push(pins ? 10**(pins.db/20)*(pins.left===pins.right ? .5 : 1) : 1)
      silent.push(muted?1:0)
    }
    add(t.bus)
    for(const send of t.sends??[]) add(send.bus)
  }
  return {count:(highest+1)*2,click,left:Int8Array.from(left),right:Int8Array.from(right),gain:Float32Array.from(gain),paths:Int8Array.from(paths),silent:Uint8Array.from(silent)}
}

export function configure(ctx:AudioContext,count:number){
  const dest=ctx.destination
  if(count>pairCount(ctx)*2) throw Error('Output channels changed. Check Hardware routing.')
  const previous=dest.channelCount,mode=dest.channelInterpretation
  const restore=()=>{
    try{dest.channelCount=previous;dest.channelInterpretation=mode}catch{/* context retired */}
  }
  if(count===2) return ()=>{}
  try{
    dest.channelInterpretation='discrete'
    dest.channelCount=count
    if(dest.channelCount!==count || dest.channelInterpretation!=='discrete') throw Error()
    return restore
  }catch{
    restore()
    throw Error('This device refused multichannel output. Reset Hardware routing.')
  }
}

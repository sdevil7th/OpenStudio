import {combined,monoLayer,receiverRanges} from './monoExpression'
import {manager,type ZoneLayer} from './mpeManager'
import {expressive,type Zone,type Attack} from '../instruments/mpe'
import {keyPressure} from '../instruments/keyPressure'
import {clipLanes} from '../clipLanes'
import {audibleTrack} from '../groups'
import {controlBytes} from '../instruments/midi'
import {performed} from '../instruments/drumTiming'
import {localStep} from '../instruments/pattern'
import {initial,lanes} from '../instruments/expression'
import {frameAt,QUARTER,stepAt,tempoMap,type TempoMap} from '../metronome/tempoMap'
import type {Clip,Session,Track} from '../session'
import type {Span} from '../stream/range'

// Channel numbers and programs use the musician-facing 1-based convention.
// Zero program leaves the sound selected on the external device alone.
export interface Assignment {monoRange?:number;zone?:Zone;members?:number;channel:number;transpose:number;program:number;externalOnly:boolean}
export type Sync='off'|'clock'|'transport'
export interface ScoreSettings {
  clock:Sync
  offset:number
  tracks:ReadonlyMap<string,Assignment>
}
export interface Packet {frame:number;data:number[]}
export const tickUnits=QUARTER/24
export const width=(track:Track)=>clipLanes(track.clips.filter(c=>c.pattern)).count
const integer=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max

export function channels(doc:Session,settings:ScoreSettings){
  return inspectChannels(doc,settings).used
}
// Live route ownership outlasts fader, pan and transport edits. Only the
// immutable clip (including pattern, trims and placement) and receiver bend
// range determine full-layer overlap/bend validation. Keep weak successes
// with this owner. Channel allocation and actual output remain uncached.
export function createChannelInspector(){
  const checked=new Map(receiverRanges.map(range=>[range,new WeakSet<Clip>()] as const))
  return (doc:Session,settings:ScoreSettings)=>allocate(doc,settings,checked)
}

export function inspectChannels(doc:Session,settings:ScoreSettings){
  return allocate(doc,settings)
}

function allocate(doc:Session,settings:ScoreSettings,checked?:ReadonlyMap<number,WeakSet<Clip>>){
  if(!integer(settings.offset,-40,40) || !['off','clock','transport'].includes(settings.clock))
    throw Error('Invalid MIDI clock or offset.')
  const used=new Set<number>(),expression=new Set<number>()
  const mpe=[...settings.tracks.values()].filter(t=>t.zone).length
  if(mpe && mpe!==settings.tracks.size) throw Error('Use a separate output for standard MIDI and MPE.')
  for(const [id,a] of settings.tracks){
    const track=doc.tracks.find(t=>t.id===id)
    if(!track?.clips.some(c=>c.pattern)) throw Error('A MIDI track changed. Check Hardware routing.')
    if(!integer(a.channel,1,16) || !integer(a.program,0,128) || !integer(a.transpose,-24,24))
      throw Error('Check the channel, program and transpose values.')
    if(a.monoRange!==undefined){
      if(a.zone||!receiverRanges.includes(a.monoRange))throw Error('Choose a supported single-voice bend range or MPE.')
      const valid=checked?.get(a.monoRange)
      for(const clip of track.clips)if(clip.pattern&&!valid?.has(clip)){
        monoLayer(clip,a.monoRange)
        valid?.add(clip)
      }
    }
    if(a.zone){
      if(!['lower','upper'].includes(a.zone)||track.clips.some(c=>c.pattern?.voice==='drums'))
        throw Error('Use a pitched instrument track for each MPE zone.')
      const members=a.members??15
      if(!integer(members,1,15)) throw Error('Choose 1 to 15 MPE member channels.')
      const first=a.zone==='lower'?0:15-members
      for(let i=first;i<=first+members;i++) {
        if(used.has(i))throw Error('MPE zones overlap. Choose lower and upper zones with at most 14 members combined.')
        used.add(i)
        expression.add(i)
      }
      continue
    }
    if(a.members!==undefined) throw Error('Choose MPE before assigning member channels.')
    const count=width(track)
    for(let i=0;i<count;i++){
      const ch=a.channel-1+i
      if(ch>15) throw Error('Choose a lower first channel for the overlapping layers on '+track.name+'.')
      if(used.has(ch)) throw Error('Channel '+(ch+1)+' already belongs to another track or layer.')
      used.add(ch)
      if(a.monoRange)expression.add(ch)
    }
  }
  return {used:[...used],expression}
}

export function silence(channel:number,hard=false){
  const cc=0xb0|channel
  return [[cc,64,0],[cc,123,0],...(hard?[[cc,120,0]]:[]),[0xe0|channel,0,64],[cc,11,127]]
}

export function audibleIds(doc:Session,settings:ScoreSettings){
  const solo=doc.tracks.some(t=>t.soloed)
  return doc.tracks.filter(t=>settings.tracks.has(t.id)&&audibleTrack(doc,t,solo)).map(t=>t.id)
}

// Render in absolute sample frames. Clip origins, trims and pattern-local
// tempo are independent of conductor changes, just like the printed audio.
function passage(doc:Session,s:ScoreSettings,from:number,to:number,ids:string[]){
  const events:Packet[]=[]
  const put=(frame:number,data:number[])=>{
    if(events.length>=300000) throw Error('Too many MIDI events. Use fewer routes or a shorter range.')
    events.push({frame,data})
  }
  for(const t of doc.tracks){
    const a=s.tracks.get(t.id)
    if(!a || !ids.includes(t.id)) continue
    const clips=t.clips.filter(c=>c.pattern)
    const slots=clipLanes(clips).lanes
    const attacks:Attack[]=[]
    const layers:ZoneLayer[]=[]
    for(const [index,c] of clips.entries()){
      if(c.level?.muted || c.level?.gain===0 || c.start>=to || c.start+c.length<=from) continue
      const p=c.pattern!,ch=a.zone?(a.zone==='lower'?0:15):a.channel-1+slots[index]
      const left=Math.max(from,c.start),right=Math.min(to,c.start+c.length)
      const at=(step:number)=>c.start+localStep(p,step)-c.offset
      const first=attacks.length
      let hasNotes=false
      if(a.monoRange) hasNotes=monoLayer(c,a.monoRange,{from,to,channel:ch,transpose:a.transpose,send:put})
      else for(const n of performed(p)){
        const begin=Math.max(left,at(n.step)),end=Math.min(right,at(n.step+n.length))
        if(end<=begin) continue
        const key=n.pitch+a.transpose
        if(!integer(key,0,127)) throw Error('Transposition is outside the MIDI range.')
        if(a.zone) attacks.push({start:begin,end,key,note:n,time:q=>at(n.step+q/4)})
        else{
          put(begin,[0x90|ch,key,n.velocity])
          keyPressure(n,begin,end,q=>at(n.step+q/4),(frame,value)=>put(frame,[0xa0|ch,key,value]))
          put(end,[0x80|ch,key,0])
        }
        hasNotes=true
      }
      if(!hasNotes) continue
      if(a.zone){
        const points:ZoneLayer['points']=[]
        for(const {step,lane,value} of p.controls??[]){
          const frame=at(step)
          if(frame>=right)break
          points.push({frame,lane,value})
        }
        layers.push({left,right,notes:attacks.slice(first),points})
        continue
      }
      if(a.program) put(left,[0xc0|ch,a.program-1])
      const chased={...initial}
      const last={...initial}
      for(const point of p.controls??[]){
        if(a.monoRange&&combined(point.lane))continue
        const pos=at(point.step)
        if(pos>=right)break
        last[point.lane]=point.value
        if(pos<=left)chased[point.lane]=point.value
        else put(pos,controlBytes(point,ch))
      }
      for(const lane of lanes) {
        if(a.monoRange && combined(lane)) continue
        const extra=lane!=='bend' && lane!=='expression'
        // Never initialize extra controls just because the clip has a
        // future change outside this passage. Leave untouched lanes alone.
        if(!extra||chased[lane]!==initial[lane])put(left,controlBytes({step:0,lane,value:chased[lane]},ch))
        if(extra&&last[lane]!==initial[lane])put(right,controlBytes({step:0,lane,value:initial[lane]},ch))
      }
    }
    if(a.zone){
      manager(layers,a.zone==='lower'?0:15,a.program,put)
      expressive(a.zone,attacks,put,a.members)
    }
  }
  const priority=({data}:Packet)=>({8:0,12:1,9:3,10:4}[data[0]>>4]??2)
  events.sort((a,b)=>a.frame-b.frame || priority(a)-priority(b))
  return events
}

// Song Position Pointer is in six-clock (one sixteenth note) units. On
// non-grid starts send the preceding position and retain the actual pulse phase.
export function locate(map:TempoMap,frame:number){
  if(!frame) return [[0xfa]]
  const step=stepAt(map,frame,QUARTER/4)
  if(step>16383) throw Error('Position exceeds the MIDI song pointer. Use Clock only or start earlier.')
  return [[0xf2,step&127,step>>7],[0xfb]]
}

// Keep only one opening pass and one repeat. No repeating floating-point
// deadlines and no materialization of an infinite clock stream.
export function score(doc:Session,s:ScoreSettings,start:number,stop:number,loop?:Span){
  const {used,expression}=inspectChannels(doc,s)
  const ids=audibleIds(doc,s)
  const map=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const end=loop?.to??stop
  if(start>=end || start<0 || (loop && (loop.from>start || loop.to-loop.from<12000)))
    throw Error('Invalid hardware playback range.')
  const first=passage(doc,s,start,end,ids)
  const repeat=loop && start!==loop.from?passage(doc,s,loop.from,end,ids):first
  const intro=(at:number)=>s.clock==='transport'?locate(map,at):[]
  const begin=intro(start), restart=loop?intro(loop.from):[]
  function* play():Generator<Packet>{
    let base=start,from=start,events=first
    for(;;){
      if(base!==start && s.clock==='transport') yield {frame:base,data:[0xfc]}
      for(const data of base===start?begin:restart) yield {frame:base,data}
      let pulse=stepAt(map,from-1,tickUnits)+1
      let tick=s.clock==='off'?Infinity:frameAt(map,pulse*tickUnits)
      let i=0
      while(i<events.length || tick<end){
        const next=events[i]
        if(tick<end && (!next || tick<=next.frame)){
          yield {frame:base+(tick-from),data:[0xf8]}
          tick=frameAt(map,++pulse*tickUnits)
        }else{
          yield {frame:base+(next.frame-from),data:next.data}
          i++
        }
      }
      if(!loop) return
      base+=end-from
      if(!repeat.length && s.clock==='off') return
      from=loop.from
      events=repeat
    }
  }
  return {used,expression,ids,events:play()}
}

import {expressive,reserveDamper,usesMembers,type Attack} from './mpe'
import {keyPressure} from './keyPressure'
import { clipLanes } from '../clipLanes'
import {zoneSetup} from './zoneImport'
import { checkMeters,type MeterMarker } from '../metronome/meterMap'
import { FRAME_LIMIT } from '../session'
import type { Session } from '../session'
import { defaults, readClick } from '../metronome/preferences'
import { frameAt, QUARTER } from '../metronome/tempoMap'
import { passageGrid, type TimedSong } from './passage'
import { conductorAt, conductorClock, ppq, type TempoEvent } from './conductor'
import { lanes as controlLanes, initial } from './expression'
import {performed} from './drumTiming'
import { type Control, type Lane as ControlLane, localStep, validatePattern, voices, type Voice } from './pattern'
import { controlBytes, programs, midiBars, type MeterEvent, type FileMeter } from './midi'

// All editable notes, including muted tracks. Clip offsets and trims matter.
// Plain audio and every private track name stay out of the file.
export function hasSessionMidi(doc: Session) {
  return doc.tracks.some(t => t.clips.some(c => {
    const p = c.pattern
    return !!p && performed(p).some(n => localStep(p,n.step) < c.offset + c.length &&
      localStep(p,n.step+n.length) > c.offset)
  }))
}

function variable(bytes: number[], n: number) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 0x0fffffff) throw Error('Invalid MIDI interval.')
  for (const shift of [21,14,7]) if (n >= 1 << shift) bytes.push(128 | ((n >>> shift) & 127))
  bytes.push(n & 127)
}

function track(events: number[]) {
  const size = events.length
  const bytes = new Uint8Array(8 + size)
  bytes.set([77,84,114,107,size >>> 24,size >>> 16,size >>> 8,size])
  bytes.set(events,8)
  return bytes
}

interface Event { tick:number; pitch:number; velocity:number; control?:Control; keyPressure?:number }
interface Lane { voice:Voice; events:Event[]; attacks?:Attack[] }

// Format 1 uses a single conductor track. Clip-local BPM is preserved as
// elapsed time in the common timeline. Endings precede retriggers at a tick.
export function sessionMidi(doc: Session) {
  const { changes, tick } = conductorClock(doc)
  const meter = readClick(doc.metronome ?? defaults)
  const lanes: Lane[] = []
  let stop = 0
  for (const t of doc.tracks) {
    // Simultaneous patterns need independent note releases and controller
    // chase even when they use the very same patch and pitch.
    const parts = new Map<string,Lane>()
    const states = new Map<string,Record<ControlLane,number>>()
    const clips=t.clips.filter(c=>c.pattern)
    const layers=t.layers && clipLanes(clips).lanes
    for (const [index,clip] of clips.entries()) {
      if (!clip.pattern) continue
      const p = validatePattern(clip.pattern)
      stop = Math.max(stop,tick(clip.start + clip.length))
      const key=p.voice+'-'+(layers?layers[index]:0)
      const events = parts.get(key)?.events ?? []
      const count=events.length
      const attacks=parts.get(key)?.attacks??[]
      for (const n of performed(p)) {
        const start = Math.max(clip.offset,localStep(p,n.step))
        const end = Math.min(clip.offset + clip.length,localStep(p,n.step+n.length))
        if (end <= start) continue
        const first = tick(clip.start + start - clip.offset)
        const last = Math.max(first+1,tick(clip.start + end - clip.offset))
        attacks.push({start:first,end:last,key:n.pitch,note:n,
          time:q=>tick(clip.start+Math.max(0,localStep(p,n.step+q/4)-clip.offset))})
        events.push({tick:first, pitch:n.pitch, velocity:n.velocity}, {tick:last, pitch:n.pitch, velocity:0})
        stop = Math.max(stop,last)
      }
      if (events.length===count) continue
      // Each pattern owns fresh controls. Restore the defaults when an
      // unautomated clip follows an automated clip on this same channel.
      const state=states.get(key) ?? {...initial}
      const chased={...initial}
      const emit=(lane:ControlLane,value:number,offset:number)=>{
        if (state[lane]===value) return
        state[lane]=value
        events.push({tick:tick(clip.start+offset),pitch:0,velocity:0,control:{lane,value,step:0}})
      }
      for (const point of p.controls ?? []) {
        if (localStep(p,point.step)>clip.offset) break
        chased[point.lane]=point.value
      }
      for (const lane of controlLanes) emit(lane,chased[lane],0)
      for (const point of p.controls ?? []) {
        const offset=localStep(p,point.step)-clip.offset
        if (offset>0 && offset<clip.length) emit(point.lane,point.value,offset)
      }
      emit('damper',0,clip.length)
      emit('hat',0,clip.length)
      states.set(key,state)
      parts.set(key,{voice:p.voice,events,attacks})
    }
    lanes.push(...parts.values())
  }
  return encode(changes,stop,lanes,meter,signatureTicks(doc.meterMarkers,tick))
}

// The transcription worker supplies one part on a sixteenth-note clock.
// Export it directly, without PCM, timeline offsets or clip rearticulation.
export function detectedMidi(song:TimedSong, voice:Voice) {
  const {passage}=song
  const grid=passage && passageGrid(passage)
  const micros = song.tempos[0]?.micros
  if (!Number.isSafeInteger(song.bars) || song.bars<1 || song.bars>4096 ||
      song.tempos.length!==1 || song.tempos[0].tick!==0 || !Number.isSafeInteger(micros) ||
      micros<200000 || micros>(passage ? 6000000 : 3000000) ||
      (passage && (song.bars!==grid?.bars || micros!==Math.round(60000000/passage.tempo))) ||
      song.ppq!==4 || song.parts.length!==1 ||
      !song.parts[0].notes.length || song.parts[0].notes.length>65536 ||
      !Object.hasOwn(voices,voice) || voice==='drums')
    throw Error('Choose up to 65,536 detected notes in one pitched part.')
  const events:Event[] = []
  const clock=passage && conductorAt(passage.tempo,passage.markers)
  const at=(step:number)=>passage && grid && clock
    ? clock.tick(Math.min(passage.frames,frameAt(grid.map,step*(QUARTER/4))))
    : step*(ppq/4)
  let stop=passage && clock ? clock.tick(passage.frames) : song.bars*4*ppq
  for (const {pitch,velocity,start,end} of song.parts[0].notes) {
    if (!Number.isInteger(pitch) || pitch<24 || pitch>95 ||
        !Number.isInteger(velocity) || velocity<1 || velocity>127 ||
        !Number.isInteger(start) || !Number.isInteger(end) || start<0 || end<=start || end>(grid?.steps ?? song.bars*16))
      throw Error('Invalid detected notes. Try analyzing this clip again.')
    const first=at(start), last=Math.max(first+1,at(end))
    stop=Math.max(stop,last)
    events.push({tick:first,pitch,velocity},{tick:last,pitch,velocity:0})
  }
  return encode(clock?.changes ?? [{tick:0,micros}],stop,[{voice,events}],passage?.meter,
    clock?signatureTicks(passage?.meters,clock.tick):[])
}

function signatureTicks(markers:MeterMarker[]=[],tick:(frame:number)=>number):MeterEvent[] {
  checkMeters(markers,FRAME_LIMIT)
  let previous=0
  return markers.map(({frame,numerator,denominator})=>{
    const at=tick(frame)
    if(at<=previous) throw Error('Two time signatures share a MIDI tick. Move them farther apart before exporting.')
    previous=at
    return {tick:at,numerator,denominator}
  })
}

function encode(changes:TempoEvent[], stop:number, lanes:Lane[], meter:FileMeter=defaults, meters:MeterEvent[]=[]) {
  if (!lanes.length) throw Error('No editable notes remain inside the visible clip ranges.')
  if (lanes.length > 63 || lanes.filter(l => l.voice !== 'drums').length > 15)
    throw Error('For one MIDI file, use up to 15 pitched parts and 63 parts in total.')
  const eventCount=lanes.reduce((n,l)=>n+l.events.length+3,2+changes.length+meters.length)
  const notes=lanes.reduce((n,l)=>n+l.events.filter(e=>e.velocity).length,0)
  // The reader counts the whole SMF. Account for expanded key and member
  // messages across logical ports before allocating an oversized export.
  let remaining=132096
  function reserve(count:number){
    remaining-=count
    if(notes>65536||remaining<0)
      throw Error('This MIDI session exceeds the import limits. Export individual patterns.')
  }
  reserve(eventCount)
  const size = lanes.length + 1
  const header = new Uint8Array([77,84,104,100,0,0,0,6,0,1,size >>> 8,size,ppq >>> 8,ppq & 255])
  const { numerator, denominator } = meter
  const conductor = [0,255,0x58,4,numerator,Math.log2(denominator),96/denominator,8]
  let lastChange=0
  for (const event of [...changes,...meters].sort((a,b)=>a.tick-b.tick)) {
    variable(conductor,event.tick-lastChange)
    if('micros' in event) {
      const {micros}=event
      conductor.push(255,0x51,3,micros >>> 16,(micros >>> 8) & 255,micros & 255)
    } else conductor.push(255,0x58,4,event.numerator,Math.log2(event.denominator),96/event.denominator,8)
    lastChange=event.tick
  }
  stop=Math.max(stop,lastChange)
  if(midiBars(meter,meters,ppq,stop)>4096 || stop>4096*4*ppq)
    throw Error('The rounded MIDI ending exceeds 4,096 bars or 16,384 quarter notes. Shorten the selection.')
  variable(conductor,stop-lastChange)
  conductor.push(255,47,0)
  let next = 0
  const separateKits=lanes.filter(l=>l.voice==='drums').length>1
  let port=0
  const parts = lanes.map(({ voice,events,attacks },index) => {
    // MPE requires a whole zone. Export a separate logical port per
    // expressive layer, keeping ordinary tracks together on port zero.
    if(attacks?.some(a=>usesMembers(a.note))){
      reserve(zoneSetup.length/4) // Each setup event is zero delta and three CC bytes.
      const bytes=[0,255,33,1,++port,0,192,programs[voice],...zoneSetup]
      const messages:{tick:number;order:number;data:number[]}[]=[]
      const pedals:{at:number;value:number}[]=[]
      for(const e of events) if(e.control){
        messages.push({tick:e.tick,order:1,data:controlBytes(e.control,0)})
        if(e.control.lane==='damper')pedals.push({at:e.tick,value:e.control.value})
      }
      reserveDamper(attacks,pedals,stop)
      expressive('lower',attacks,(tick,data,order)=>{
        if(order===1)reserve(1) // The base count already includes both note edges.
        messages.push({tick,data,order})
      })
      messages.sort((a,b)=>a.tick-b.tick||a.order-b.order)
      let cursor=0
      for(const m of messages){
        variable(bytes,m.tick-cursor)
        bytes.push(...m.data)
        cursor=m.tick
      }
      variable(bytes,stop-cursor)
      bytes.push(255,47,0)
      return track(bytes)
    }
    for(const {note,key,start,end,time} of attacks??[])
      keyPressure(note,start,end,time,(tick,value)=>{
        reserve(1)
        events.push({tick,pitch:key,velocity:0,keyPressure:value})
      })
    if (next === 9) ++next
    const channel = voice === 'drums' ? 9 : next++
    const label = Array.from(new TextEncoder().encode(voices[voice] + ' ' + (index+1)))
    // Multiple drum tracks normally share channel ten. Give a track with
    // foot automation a logical port so its pedal cannot close another kit.
    const isolated=separateKits && voice==='drums' && events.some(e=>e.control?.lane==='hat')
    if (isolated) reserve(1)
    const bytes = [0,255,3,label.length,...label,...(isolated?[0,255,33,1,++port]:[]),0,192 | channel,programs[voice]]
    const order=(e:Event)=>e.control ? 1 : e.velocity ? 2 : e.keyPressure!==undefined ? 3 : 0
    events.sort((a,b) => a.tick - b.tick || order(a)-order(b))
    let cursor = 0
    const held = new Set<number>()
    for (const event of events) {
      if(event.keyPressure!==undefined){
        variable(bytes,event.tick-cursor)
        bytes.push(160|channel,event.pitch,event.keyPressure)
        cursor=event.tick
        continue
      }
      if (event.control) {
        variable(bytes,event.tick-cursor)
        bytes.push(...controlBytes(event.control,channel))
        cursor=event.tick
        continue
      }
      if (event.velocity > 0) {
        if (held.has(event.pitch)) throw Error('These notes collide at MIDI resolution. Check very short trims.')
        held.add(event.pitch)
      } else held.delete(event.pitch)
      variable(bytes,event.tick - cursor)
      bytes.push((event.velocity > 0 ? 144 : 128) | channel,event.pitch,event.velocity)
      cursor = event.tick
    }
    variable(bytes,stop - cursor)
    bytes.push(255,47,0)
    return track(bytes)
  })
  const file = new Blob([header,track(conductor),...parts], {type:'audio/midi'})
  if (file.size > 1024 * 1024) throw Error('This MIDI file exceeds 1 MiB. Export individual patterns.')
  return file
}

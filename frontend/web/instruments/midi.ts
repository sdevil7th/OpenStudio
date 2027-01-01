import {prepareSwitches,type Keyswitch} from './keyswitch'
import {expressive,reserveDamper,usesMembers,type Zone} from './mpe'
import {keyPressure} from './keyPressure'
import {controlsFor,decodeZones,decodeKeyPressure,expressiveLayers,expressionSlice,zoneSetup,type ImportMode,type Message} from './zoneImport'
import { validTempo, tempoHelp } from '../metronome/tempo'
import { compact, sliceControls } from './expression'
import {studioKitPitches} from './studioKit'
import {cc,defaults,laneForCC} from './controllerLanes'
import {performed} from './drumTiming'
import { maxRollStrokes, noteLimit, type Control, type Gesture, lanes, validatePattern, type Note, type Pattern, type Voice } from './pattern'

// A Standard MIDI File stays local. Read only data used for an editable pattern.
// In particular, never dispatch SysEx, controller data or embedded device names.
export interface EventNote { releaseTrim?:number; mpe?:Gesture[]; pitch: number; velocity: number; start: number; end: number; heldUntil?:number }
export interface Part { zone?:Zone; layer?:number; port?:number; track: number; channel: number; name: string; voice: Voice; notes: EventNote[] }
interface Tempo { tick: number; micros: number }
export interface FileMeter { numerator:number; denominator:number }
export interface MeterEvent extends FileMeter { tick:number }
export interface MidiSong { sourceEvents?: {sysEx:number; otherMeta:number; programs:number; controllers:number; pressure:number}; meters?:MeterEvent[]; endTick?:number; meter?:FileMeter; parts: Part[]; tempos: Tempo[]; ppq: number; bars: number; sustain?:boolean; performance?:Control[][]; useControls?:boolean }
export interface Excerpt { index: number; first: number; bars: Pattern['bars']; voice: Voice; quantize?:boolean }

function check(ok: unknown, message = 'Damaged or incomplete MIDI file.'): asserts ok {
  if (!ok) throw Error(message)
}

class Reader {
  private offset = 0
  private bytes: Uint8Array
  constructor(bytes: Uint8Array) { this.bytes = bytes }
  get done() { return this.offset === this.bytes.length }
  take(length: number) {
    const from = this.offset
    this.offset += length
    check(this.offset <= this.bytes.length)
    return this.bytes.subarray(from, this.offset)
  }
  byte() {
    check(!this.done)
    return this.bytes[this.offset++]
  }
  data() {
    const value = this.byte()
    check(value < 128, 'Invalid MIDI event data.')
    return value
  }
  uint16() { return this.byte() * 256 + this.byte() }
  chunk(type: string) {
    check(Array.from(this.take(4), b => String.fromCharCode(b)).join('') === type, 'Choose a Standard MIDI File.')
    const size = this.uint16() * 65536 + this.uint16()
    return new Reader(this.take(size))
  }
  vlq() {
    let value = 0
    for (let i = 0; i < 4; ++i) {
      const next = this.byte()
      value = value * 128 + (next & 127)
      if (next < 128) return value
    }
    throw Error('Invalid MIDI variable length.')
  }
}

function voiceFor(channel: number, program: number): Voice {
  if (channel === 9) return 'drums'
  if (program >= 8 && program <= 15) return 'bell'
  if (program >= 16 && program <= 23) return 'organ'
  if (program >= 80 && program <= 87) return 'lead'
  if (program >= 88 && program <= 95) return 'pad'
  if (program >= 24 && program <= 31) return 'pluck'
  if (program >= 32 && program <= 39) return 'bass'
  return 'keys'
}

interface Pedal { tick:number; order:number; down:boolean }

// A format 1 file can carry the pedal performance on a dedicated track.
// Order same-tick events by their stream order, use only changes of state
// and look up each release in O(log n) even in a controller-heavy file.
function sustainNotes(parts:Part[], events:Pedal[][], releases:WeakMap<EventNote,number>, end:number) {
  let changed=false
  const lanes=events.map(lane=>lane.sort((a,b)=>a.tick-b.tick || a.order-b.order)
    .filter((event,i)=>!i || lane[i-1].down!==event.down))
  for (const part of parts) {
    const lane=lanes[controlsFor(part)]
    if (!lane?.length || part.channel===10 && !part.zone) continue
    const next=new Map<number,number>()
    for (let i=part.notes.length-1;i>=0;i--) {
      const note=part.notes[i]
      let lo=0,hi=lane.length
      while (lo<hi) {
        const mid=(lo+hi)>>1, event=lane[mid]
        if (event.tick<note.end || event.tick===note.end && event.order<releases.get(note)!) lo=mid+1
        else hi=mid
      }
      if (lo && lane[lo-1].down) {
        // Only ordinary parts reattack a sustained pitch on the same lane.
        // MPE manager sustain holds each independent voice through pedal up.
        const release=lane[lo]?.tick ?? end
        const stop=part.zone ? release : Math.min(release,next.get(note.pitch) ?? end)
        if (stop>note.end) { note.heldUntil=stop; changed=true }
      }
      next.set(note.pitch,note.start)
    }
  }
  return changed
}

export function noteEnd(song:MidiSong,note:EventNote,voice:Voice) {
  return song.sustain && voice!=='drums' ? note.heldUntil ?? note.end : note.end
}

export function midiBars(initial:FileMeter,meters:MeterEvent[],ppq:number,end:number) {
  let bars=0, origin=0, active=initial
  for(const event of [...meters,{...initial,tick:end}]) {
    bars+=Math.ceil((event.tick-origin)*active.denominator/(4*ppq*active.numerator))
    origin=event.tick
    active=event
  }
  return bars
}

async function midiBytes(file:Blob){
  const size=file.size
  check(size > 0 && size <= 1024 * 1024, 'Choose a MIDI file up to 1 MiB.')
  const bytes=await file.arrayBuffer()
  check(bytes.byteLength===size)
  return bytes
}

export async function readMidi(file: Blob,mode:ImportMode='auto'): Promise<MidiSong> {
  return parseMidi(await midiBytes(file),mode)
}

// Keep an immutable copy of precisely what the user reviewed, including
// unsupported events, while the import panel offers Keep original.
export async function readForImport(source:File,mode:ImportMode){
  const bytes=await midiBytes(source)
  const song=parseMidi(bytes,mode)
  return {song,file:new File([bytes],source.name,{type:'audio/midi'})}
}

function parseMidi(bytes:ArrayBuffer,mode:ImportMode):MidiSong {
  const reader = new Reader(new Uint8Array(bytes))
  const header = reader.chunk('MThd')
  const format = header.uint16(), count = header.uint16(), ppq = header.uint16()
  check(header.done && (format === 1 || (format === 0 && count === 1)), 'Choose MIDI format 0 or 1.')
  check(count > 0 && count <= 64, 'Choose a MIDI file with up to 64 tracks.')
  check(ppq > 0 && ppq <= 0x7fff, 'Use MIDI beat timing instead of SMPTE timecode.')
  const tempos: Tempo[] = [], raw:Part[]=[]
  const ports=new Map<number,Message[]>()
  const signatures:MeterEvent[]=[]
  const pedals=Array.from({length:16},():Pedal[]=>[])
  type Automated=Control|{lane:'reset';step:number}
  const automation=Array.from({length:16},():Automated[]=>[])
  const releases=new WeakMap<EventNote,number>()
  const sourceEvents = {sysEx:0, otherMeta:0, programs:0, controllers:0, pressure:0}
  let events = 0, notes = 0, end = 0

  for (let track = 1; track <= count; ++track) {
    const stream = reader.chunk('MTrk')
    const open = new Map<number, EventNote>()
    const channels = new Map<number, Part>()
    const programs = new Map<number,number>()
    let port=0
    let tick = 0, running = 0, name = '', finished = false
    while (!stream.done) {
      check(++events <= 132096, 'Too many MIDI events. Export a shorter selection.')
      tick += stream.vlq()
      check(tick <= 4096 * ppq * 4, 'Choose up to 16,384 quarter notes of MIDI (4,096 bars in 4/4).')
      const first = stream.byte()
      if (first >= 128) running = first < 240 ? first : 0
      if (first === 0xff) {
        const type = stream.data(), payload = stream.take(stream.vlq())
        if (type !== 0x2f && type !== 0x51 && type !== 0x58) sourceEvents.otherMeta++
        if (type === 0x2f) {
          check(!payload.length && stream.done)
          finished = true
        } else if (type === 0x51) {
          check(payload.length === 3)
          const micros = payload[0] * 65536 + payload[1] * 256 + payload[2]
          check(micros && tempos.length < 4096, 'Invalid or excessive MIDI tempo events.')
          tempos.push({ tick, micros })
        } else if (type === 0x58) {
          check(payload.length===4 && payload[0]>=1 && payload[0]<=32 && payload[1]<=5 && payload[3]===8,
            'Use a meter with 1–32 beats, denominator 1, 2, 4, 8, 16 or 32, and eight 32nd notes per quarter.')
          check(signatures.length<4096,'Too many MIDI time signature events.')
          signatures.push({tick,numerator:payload[0],denominator:2**payload[1]})
        } else if(type===0x21){
          check(payload.length===1 && payload[0]<128,'Invalid MIDI port metadata.')
          port=payload[0]
        } else if (type === 3 && !name) {
          name = new TextDecoder().decode(payload.subarray(0, 96)).replace(/[\p{C}]/gu, '').trim().slice(0, 48)
        }
        continue
      }
      if (first === 0xf0 || first === 0xf7) {
        sourceEvents.sysEx++
        stream.take(stream.vlq())
        continue
      }
      check(running, 'Invalid MIDI running status.')
      const channel = running & 15, command = running >> 4
      const pitch = first < 128 ? first : stream.data()
      const lane=port*16+channel
      const velocity=command===12 || command===13?0:stream.data()
      const message:Message={tick,channel,command,key:pitch,value:velocity}
      let wire=ports.get(port)
      if(!wire) ports.set(port,wire=[])
      wire.push(message)
      if (command === 11) sourceEvents.controllers++
      if (command === 10 || command === 13) sourceEvents.pressure++
      if (command === 12) { sourceEvents.programs++; programs.set(lane,pitch); continue }
      pedals[lane]??=[]
      automation[lane]??=[]
      if (command===11 && (pitch===64 || pitch===121))
        pedals[lane].push({tick,order:events,down:pitch===64 && velocity>=64})
      if (command===14) automation[lane].push(message.control={lane:'bend',step:tick,value:(velocity<<7)+pitch-8192})
      if (command===13) automation[lane].push({lane:'pressure',step:tick,value:pitch})
      if (command===11) {
        const id=laneForCC(pitch)
        if(id) automation[lane].push({lane:id,step:tick,value:velocity})
        if(pitch===121) automation[lane].push({lane:'reset',step:tick})
      }
      if (command !== 8 && command !== 9) continue
      const key = lane * 128 + pitch
      if (command === 9 && velocity > 0) {
        if (channel===9) check(open.get(key)?.start!==tick,
          'Duplicate drum hit at the same MIDI tick. Move one strike or split the part.')
        check(!open.has(key), 'Two MIDI notes overlap on the same pitch and channel.')
        check(++notes <= 65536, 'Too many MIDI notes. Export a shorter selection.')
        const note = { start: tick, end: 0, pitch, velocity }
        open.set(key, note)
        message.note=note
        let part = channels.get(lane)
        if (!part) {
          part = { track,...(port&&{port}),channel: channel + 1,name:'',voice:voiceFor(channel,programs.get(lane)??0),notes:[] }
          check(channels.size+raw.length<1024,'Choose a file with up to 1,024 track and port parts.')
          channels.set(lane, part)
        }
        part.notes.push(note)
      } else {
        const note = open.get(key)
        check(note && tick > note.start, 'Unexpected or zero-length MIDI note ending.')
        note.end = tick
        releases.set(note,events)
        open.delete(key)
      }
    }
    check(finished && !open.size, 'A MIDI track or note has no ending.')
    end = Math.max(end, tick)
    for (const part of channels.values()) raw.push({ ...part, name })
  }
  check(reader.done)
  check(raw.length, 'No MIDI notes were found.')
  const grouped=decodeZones(raw,ports,mode,ppq,voiceFor)
  decodeKeyPressure(grouped,ports,ppq)
  if(grouped.some(p=>p.zone)){
    const used=new Set(grouped.map(controlsFor))
    for(const part of raw) if(!used.has(controlsFor(part))) automation[controlsFor(part)]=[]
  }
  tempos.sort((a, b) => a.tick - b.tick)
  const meters:MeterEvent[]=[]
  let initial:FileMeter={numerator:4,denominator:4}, previous:MeterEvent|undefined
  for(const event of signatures.sort((a,b)=>a.tick-b.tick)) {
    if(previous && previous.tick===event.tick) {
      check(event.numerator===previous.numerator && event.denominator===previous.denominator,
        'Meter changes at the same MIDI tick conflict. Keep one time signature at this position.')
      continue
    }
    if(!event.tick) initial={numerator:event.numerator,denominator:event.denominator}
    else meters.push(event)
    previous=event
  }
  check(meters.length<=256,'Use up to 256 meter changes.')
  const customMeter=meters.length || initial.numerator!==4 || initial.denominator!==4 ? initial : undefined
  const bars=midiBars(initial,meters,ppq,end)
  check(bars<=4096,'Choose up to 4,096 bars of MIDI.')
  const steps=customMeter ? Math.ceil(end*4/ppq) : bars*16
  const sustain=sustainNotes(grouped,pedals,releases,end)
  const parts=expressiveLayers(grouped,ppq,steps)
  const performance=automation.map(lane=>{
    // A format-1 reset can be on another track. Resolve it in tick order
    // without emitting new hardware controls for untouched lanes.
    const seen=new Set<Control['lane']>(['bend','expression'])
    const points:Control[]=[]
    for(const p of lane.sort((a,b)=>a.step-b.step)){
      const step=Math.round(p.step*4/ppq)
      if(step>=steps)break
      if(p.lane==='reset'){
        for(const name of seen)points.push({step,lane:name,value:defaults[name]})
        seen.clear()
        seen.add('bend')
        seen.add('expression')
      }else{
        seen.add(p.lane)
        points.push({...p,step})
      }
    }
    return compact(points)
  })
  return { parts, ppq, tempos, bars, sourceEvents, endTick:end, ...(meters.length && {meters}), ...(customMeter && {meter:customMeter}), ...(sustain && {sustain}),
    ...(performance.some(lane=>lane.length) && {performance,useControls:true}) }
}

export function excerptFor(song: MidiSong, index: number): Excerpt {
  const part = song.parts[index]
  check(part)
  const first = song.bars > 4 && song.bars !== 8 ? 1 + Math.floor(part.notes[0].start / (song.ppq * 4)) : 1
  return { index, first, bars: song.bars <= 1 ? 1 : song.bars <= 2 ? 2 : song.bars===8 ? 8 : 4, voice: part.voice }
}

// Use the same instrument for every slice of a drum part, even when the
// pedal or an extended percussion note appears only in a later window.
export function drumPatch(voice:Voice, notes:Note[], controls?:Control[]) {
  if (voice==='drums' && (controls?.some(p=>p.lane==='hat') || notes.some(n=>!lanes.includes(n.pitch))))
    return {starter:'Acoustic kit'}
}

export function checkPitch(voice:Voice,pitch:number) {
  if(voice==='drums') check(studioKitPitches.includes(pitch),
    'No pad for MIDI pitch '+pitch+'. Choose a pitched voice for this part.')
  else check(pitch>=24 && pitch<=95, 'Use MIDI pitches 24–95.')
}

// Match the recorder. Snap the lead and preserve the following strikes'
// spacing from that lead, even across the middle of its original sixteenth.
// Loose import instead measures every onset from the source grid. Convert
// directly from PPQ, never by adding up individually rounded intervals.
export function importDrumHits(source:EventNote[],ppq:number,from:number,steps:number,
                               quantize:boolean,limit:number,limitMessage:string) {
  const cells=new Map<number,EventNote[]>()
  const to=from+steps*ppq/4
  const position=(hit:EventNote)=>(hit.start-from)*4/ppq
  let count=0,adjusted=0
  for (const hit of source) {
    if (hit.start>=to) break
    // A drum is a one-shot. A long MIDI gate from the previous bar must
    // never manufacture an attack at the start of a selected excerpt.
    if (hit.start<from) continue
    check(++count<=limit,limitMessage)
    check(!hit.mpe,'Choose a pitched voice for an MPE part.')
    check(!hit.releaseTrim,'Use the drum gate for drum hits.')
    checkPitch('drums',hit.pitch)
    const at=position(hit), grid=Math.floor(at)
    let step=grid
    if (quantize) {
      const prior=cells.get(grid*128+hit.pitch)
      if (!prior || Math.floor(position(prior[0]))!==grid) step=Math.min(steps-1,Math.round(at))
    }
    const id=step*128+hit.pitch
    const cell=cells.get(id)
    if (!cell) cells.set(id,[hit])
    else {
      check(cell.length<maxRollStrokes,'Use at most '+maxRollStrokes+' strikes on the same pad per sixteenth. Split this drum part.')
      cell.push(hit)
    }
  }
  const notes:Note[]=[]
  for (const [id,hits] of cells) {
    const {pitch,velocity,start}=hits[0]
    const step=Math.floor(id/128)
    const ticks=hits.map(hit=>Math.min(119,quantize
      ? Math.round((hit.start-start)*480/ppq)
      : Math.round((hit.start-from)*480/ppq)-step*120))
    for (let i=1;i<ticks.length;i++)
      check(ticks[i]>ticks[i-1],'Two strikes on one pad share a 480-PPQ tick. Move one strike or split this drum part.')
    const note:Note={step,pitch,velocity,length:1}
    if (ticks[0]) note.delay=ticks[0]
    if (hits.length>1) note.roll=hits.slice(1).map((hit,i)=>({tick:ticks[i+1],velocity:hit.velocity}))
    notes.push(note)
    for (const [i,hit] of hits.entries()) {
      const end=ticks[i+1]??120
      if ((step*120+ticks[i])*ppq!==(hit.start-from)*480 || (step*120+end)*ppq!==(hit.end-from)*480) ++adjusted
    }
  }
  return {notes:notes.sort((a,b)=>a.step-b.step || a.pitch-b.pitch),adjusted}
}

// Use absolute tick positions for both edges. The editor converts each grid
// boundary to its absolute 48 kHz frame via atStep(), just like a drawn note.
export function midiPattern(song: MidiSong, excerpt: Excerpt) {
  check(!song.meter, 'Use Import song for this meter. Pattern excerpts use 4/4.')
  const { index, first, bars, voice } = excerpt
  const { parts, ppq, tempos } = song
  check(parts[index] && Number.isInteger(first) && first > 0 && first <= song.bars,
    'Choose a starting bar in this file.')
  const from = (first - 1) * 4 * ppq, to = from + bars * 4 * ppq
  let micros = 500000
  for (const tempo of tempos) {
    if (tempo.tick >= to) break
    check(tempo.tick <= from || tempo.micros === micros, 'Choose bars with a single tempo.')
    micros = tempo.micros
  }
  const tempo = Math.round(600000000 / micros)/10
  check(validTempo(tempo), tempoHelp)
  let notes: Note[] = []
  let adjusted = 0
  const limit=noteLimit(bars),limitMessage='This part has more than '+limit+' notes. Choose fewer bars.'
  if (voice==='drums') {
    const drums=importDrumHits(parts[index].notes,ppq,from,16*bars,excerpt.quantize!==false,limit,limitMessage)
    notes=drums.notes
    adjusted=drums.adjusted
  } else for (const note of parts[index].notes) {
    if (note.start >= to) break
    const stop=noteEnd(song,note,voice)
    if (stop <= from) continue
    check(notes.length < limit, limitMessage)
    checkPitch(voice,note.pitch)
    const start = (note.start - from) * 4 / ppq, end = (stop - from) * 4 / ppq
    const step = Math.max(0, Math.min(16 * bars - 1, Math.round(start)))
    const length = Math.max(1, Math.min(16 * bars - step, Math.round(end) - step))
    if (step !== start || step + length !== end) ++adjusted
    notes.push({ pitch: note.pitch, velocity: note.velocity, step, length,
      ...expressionSlice(note.mpe,Math.max(0,step-Math.round(start)),length) })
  }
  check(notes.length, 'No notes in this range. Choose another bar or part.')
  const controls=song.useControls
    ? sliceControls(song.performance?.[controlsFor(parts[index])],(first-1)*16,bars*16) : []
  const selected=controls.filter(p=>(voice==='drums')===(p.lane==='hat') &&
    (song.sustain!==false || p.lane!=='damper'))
  const pattern = validatePattern({ version: 1, tempo, bars, voice, notes,
    ...drumPatch(voice,notes,selected), ...(selected.length && {controls:selected}) })
  return { pattern, adjusted, tempoRounded: Math.round(60000000 / tempo) !== micros }
}

export const programs: Record<Voice, number> = {
  keys: 0, pluck: 24, bass: 33, drums: 0, organ: 16, pad: 89, lead: 80, bell: 14,
}

export function controlBytes(point:Control,channel:number) {
  if (point.lane==='pressure') return [0xd0 | channel,point.value]
  if (point.lane!=='bend') return [0xb0 | channel,cc[point.lane],point.value]
  const bend=point.value+8192
  return [0xe0 | channel,bend&127,bend>>>7]
}

/** Format 0, one self-contained track. Preserve trailing empty steps and use
 * explicit releases before attacks so adjacent repeated pitches stay distinct. */
export function writeMidi(input: Pattern,switches:readonly Keyswitch[]=[]) {
  const pattern=validatePattern(input)
  const { voice, tempo, bars, controls=[] }=pattern
  const notes=performed(pattern)
  check(notes.length, 'Add a note before exporting MIDI.')
  const ppq = 480
  const channel = voice === 'drums' ? 9 : 0
  const micros = Math.round(60000000 / tempo)
  const track = [
    0, 255, 0x58, 4, 4, 2, 24, 8,
    0, 255, 0x51, 3, micros >> 16, (micros >> 8) & 255, micros & 255,
  ]
  const triggers=prepareSwitches(pattern,switches)
  // An explicit initial program replaces the automatic voice. Use the actual
  // trigger tick since the lead can bring a later note’s program back to zero.
  if(!triggers.some(t=>t.type==='program' && t.start===0))track.push(0,0xc0 | channel,programs[voice])
  let cursor = 0
  function advance(step: number) {
    const tick = Math.round(step * (ppq / 4))
    const delta = tick - cursor
    // Eight bars at 480 PPQ fit in two VLQ bytes.
    if (delta >= 128) track.push(128 | (delta >> 7))
    track.push(delta & 127)
    cursor = tick
  }
  const mpe=notes.some(usesMembers)
  if(mpe) track.push(...zoneSetup)
  const events:{step:number;order:number;data:number[]}[]=[]
  const attacks=notes.map(note=>{
    const start=Math.round(note.step*120)
    return {note,key:note.pitch,start,end:Math.max(start+1,Math.round((note.step+note.length)*120)),
      time:(at:number)=>start+at*30}
  })
  // Swing can compress two otherwise distinct strokes onto one SMF tick.
  // Do not emit overlapping same-pitch note-ons that cannot be read back.
  if (voice==='drums') {
    const ends=new Map<number,number>()
    for (const {key,start,end} of attacks) {
      check(start>=(ends.get(key)??0),'Drum strikes overlap at MIDI resolution. Reduce swing or spread the roll.')
      ends.set(key,end)
    }
  }
  // On a shared tick, lift the manager pedal before setting a new bend on
  // its newly available member. The note-off still sorts ahead of both.
  for (const point of controls) events.push({step:point.step,order:1,data:controlBytes(point,channel)})
  if(mpe){
    reserveDamper(attacks,controls.filter(c=>c.lane==='damper').map(c=>({at:c.step*120,value:c.value})),bars*16*120)
    expressive('lower',attacks,(tick,data,order)=>events.push({step:tick/120,order,data}))
  }else for(const {note,key,start,end,time} of attacks){
    events.push({step:start/120,order:2,data:[0x90|channel,key,note.velocity]},
      {step:end/120,order:0,data:[0x80|channel,key,0]})
    keyPressure(note,start,end,time,(tick,value)=>events.push({step:tick/120,order:3,data:[0xa0|channel,key,value]}))
  }
  // A held pedal must not leak beyond this MIDI region.
  if(controls.some(p=>p.lane==='damper'))
    events.push({step:bars*16,order:1,data:[0xb0|channel,64,0]})
  if(controls.filter(p=>p.lane==='hat').at(-1)?.value)
    events.push({step:bars*16,order:1,data:[0xb0|channel,4,0]})
  for(const trigger of triggers){
    // Even with zero lead, setup precedes musical attacks at this tick.
    const {key,velocity:value,type}=trigger
    const data=type==='cc'?[0xb0,key,value]:type==='program'?[0xc0,key]:[0x90,key,value]
    events.push({step:trigger.start/120,order:1.5,data})
    if(type==='keyswitch')events.push({step:trigger.end/120,order:0,data:[0x80,key,0]})
  }
  // Delayed note positions can differ by an ULP from their matching
  // setup ticks. Order simultaneous events by the actual SMF tick.
  if(switches.length)events.sort((a,b)=>Math.round(a.step*120)-Math.round(b.step*120)||a.order-b.order)
  else events.sort((a,b)=>a.step-b.step || a.order-b.order)
  for (const event of events) {
    advance(event.step)
    track.push(...event.data)
  }
  advance(bars * 16)
  track.push(255, 47, 0)
  const data = new Uint8Array([
    77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, ppq >> 8, ppq & 255,
    77, 84, 114, 107, 0, 0, track.length >> 8, track.length & 255, ...track,
  ])
  return new Blob([data], { type: 'audio/midi' })
}

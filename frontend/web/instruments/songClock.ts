import { FRAME_LIMIT, type Session } from '../session'
import { validTempo } from '../metronome/tempo'
import {
  frameAt, QUARTER, stepAt, TEMPO_LIMIT, tempoMap, type Segment, type TempoMap, type TempoMarker,
} from '../metronome/tempoMap'
import { checkMeters,validSignature,type MeterMarker } from '../metronome/meterMap'
import type { FileMeter } from './midi'
import { passageGrid, type TimedSong } from './passage'

const stepUnits=QUARTER/4

export interface Window {
  first:number
  stop:number
  startFrame:number
  endFrame:number
  clock:Segment
}
export interface SongClock {
  tempo:number
  tempoRounded:boolean
  markers:TempoMarker[]
  meter:FileMeter
  meters?:MeterMarker[]
  adopt:boolean
  frames:number
  windows:Window[]
}

function check(ok:unknown,message:string):asserts ok {
  if (!ok) throw Error(message)
}

export function canAdoptClock(doc:Session) {
  return !doc.tracks.length && !doc.desktop && doc.tempo===undefined && !doc.tempoMarkers?.length && !doc.meterMarkers?.length &&
    !doc.metronome && !doc.markers?.length && !doc.notes
}

// Integrate the normalized conductor in project units. Rounding is relative
// to the elapsed units already accounted for, including fractional ticks.
export function songClock(song:TimedSong, doc:Session, start:number):SongClock {
  if (song.passage) {
    const {tempo,markers,meter,frames}=song.passage
    const {map}=passageGrid(song.passage)
    check(map.every(s=>validTempo(s.rate/10)),
      'This selection includes a tempo below 20 BPM. Editable instruments require 20–300 BPM.')
    return {tempo,tempoRounded:false,markers,meter,adopt:false,frames,windows:windowsFor(map,frames)}
  }
  const {ppq}=song
  const meter=song.meter ?? {numerator:4,denominator:4}
  const end=song.endTick ?? song.bars*4*ppq
  check(Number.isInteger(ppq) && ppq>0 && ppq<=32767 && Number.isSafeInteger(end) && end>0 &&
    end<=4096*4*ppq, 'Invalid MIDI clock or duration.')
  const units=(tick:number)=>Math.round(tick*QUARTER/ppq)
  const markers:TempoMarker[]=[]
  let tempo=120, tempoRounded=false, rate=1200, elapsed=0, frame=0
  let previous=-1, priorMicros=0
  for (const event of song.tempos) {
    check(Number.isSafeInteger(event.tick) && event.tick>=0 && event.tick<=end && event.tick>=previous &&
      Number.isInteger(event.micros) && event.micros>0 && event.micros<=0xffffff,'Invalid MIDI tempo event.')
    check(event.tick!==previous || event.micros===priorMicros,
      'Conflicting tempos at tick '+event.tick+'. Keep one conductor tempo at this position.')
    previous=event.tick
    priorMicros=event.micros
    const bpm=Math.round(600000000/event.micros)/10
    check(validTempo(bpm),'Tempo at tick '+event.tick+' is '+bpm+' BPM. Editable instruments require 20–300 BPM.')
    if (Math.round(60000000/bpm)!==event.micros) tempoRounded=true
    if (!event.tick) { tempo=bpm; rate=Math.round(tempo*10); continue }
    if (Math.round(bpm*10)===rate) continue
    check(markers.length<TEMPO_LIMIT,'Use up to '+TEMPO_LIMIT+' tempo changes. Shorten the song or simplify the conductor.')
    const delta=Math.round((units(event.tick)-elapsed)/rate)
    check(delta>0,'Two tempo changes fall on the same audio frame. Space the changes farther apart.')
    frame+=delta
    elapsed+=delta*rate
    rate=Math.round(bpm*10)
    check(start+frame<FRAME_LIMIT,'Tempo changes must be before 30 minutes. Shorten the song or move the playhead earlier.')
    markers.push({frame,tempo:bpm,id:'midi-'+markers.length})
  }
  const adopt=canAdoptClock(doc)
  const map=tempoMap(tempo,markers)
  check(validSignature(meter),'Invalid starting meter.')
  const meters=(song.meters??[]).map((m,index)=>{
    check(Number.isSafeInteger(m.tick) && m.tick>0 && m.tick<=end && validSignature(m),'Invalid MIDI meter change.')
    return {id:'meter-'+index,frame:frameAt(map,units(m.tick)),numerator:m.numerator,denominator:m.denominator,
      accents:Array.from({length:m.numerator},(_,i)=>!i)}
  })
  if(meters.length) checkMeters(meters,FRAME_LIMIT-start)
  const segmented=!!song.meter || !!markers.length || !!meters.length
  // Retain legacy whole-bar padding for single-tempo 4/4 songs. Every
  // other file ends at its own tick, including an incomplete final bar.
  const frames=frameAt(map,segmented ? units(end) : song.bars*4*QUARTER)
  check(frames>0,'The MIDI sequence is shorter than one audio frame.')
  return {tempo,tempoRounded,markers,meter,...(meters.length && {meters}),adopt,frames,windows:segmented ? windowsFor(map,frames) : []}
}

function windowsFor(map:TempoMap,frames:number) {
  const windows:Window[]=[]
  for (const [i,clock] of map.entries()) {
    const stop=map[i+1]?.frame ?? frames
    if (clock.frame>=stop) break
    windows.push({clock,startFrame:clock.frame,endFrame:stop,
      first:stepAt(map,clock.frame,stepUnits),stop:stepAt(map,stop-1,stepUnits)+1})
  }
  return windows
}

// Pattern origins encode the phase of integer frame rounding. Find an
// equivalent phase within one period by matching the remainder bucket.
// Each sixteenth adds stepUnits. Remainders in the same gcd-sized bucket
// always cross an integer-frame boundary together, including at half ties.
function gridOrigin(units:number, rate:number) {
  let a=stepUnits,b=rate
  while (b) { const next=a%b; a=b; b=next }
  function bucket(value:number) {
    const shifted=value+Math.floor(rate/2)
    return Math.floor(((shifted%rate+rate)%rate)/a)
  }
  const target=bucket(units)
  for (let i=0;i<rate/a;i++) if (bucket(i*stepUnits)===target) return i
  throw Error('Could not align the instrument grid.')
}

export function songSlice(window:Window, first:number, stop:number) {
  const {clock}=window
  const units=first*stepUnits-clock.units
  const source=clock.frame+Math.round(units/clock.rate)
  const start=Math.max(window.startFrame,source)
  const end=Math.min(window.endFrame,clock.frame+Math.round((stop*stepUnits-clock.units)/clock.rate))
  check(start<end,'The tempo change is too close to a grid line to create an editable clip.')
  return {start,length:end-start,offset:start-source,tempo:clock.rate/10,origin:gridOrigin(units,clock.rate)}
}

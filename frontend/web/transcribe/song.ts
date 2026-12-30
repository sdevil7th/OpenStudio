import { tempoHelp, validTempo } from '../metronome/tempo'
import { defaults } from '../metronome/preferences'
import { QUARTER, tempoAtPosition, unitsAt } from '../metronome/tempoMap'
import { FRAME_LIMIT, RATE, type Clip, type Session } from '../session'
import { passageGrid, type TimedSong, type Passage } from '../instruments/passage'
import { bins, context, detector, hop, keep, modelRate, windowSamples, type Detection, type Heads } from './analysis'

export interface SongNotes { song: TimedSong; skipped: number }

// The selection starts at beat zero. A marker on its left edge sets the
// starting rate, and one at the right edge belongs to the next selection.
export function detectionClock(doc:Session,{start,length}:Pick<Clip,'start'|'length'>) {
  const {numerator,denominator}=doc.meterMarkers?.filter(m=>m.frame<=start).at(-1) ?? doc.metronome ?? defaults
  const meters=doc.meterMarkers?.filter(m=>m.frame>start && m.frame<start+length)
    .map((m,i)=>({...m,id:'meter-'+i,frame:m.frame-start}))
  const meter={numerator,denominator}
  const tempo=tempoAtPosition(doc,start)
  const markers:Passage['markers']=[]
  let rate=tempo
  for (const marker of doc.tempoMarkers ?? []) {
    if (marker.frame<=start || marker.frame>=start+length || marker.tempo===rate) continue
    rate=marker.tempo
    markers.push({id:'change-'+markers.length,frame:marker.frame-start,tempo:rate})
  }
  const steady=validTempo(tempo) && !markers.length && !meters?.length && numerator===4 && denominator===4
  return {tempo,meter,passage:steady ? undefined : {tempo,markers,meter,...(meters?.length && {meters}),frames:length}}
}
type Read = (offset:number, count:number) => Promise<Float32Array[]>
export const readLimit = Math.ceil(windowSamples * RATE / modelRate) + 2

export function checkLength(length:number, tempo:number, passage?:Passage) {
  if (!Number.isSafeInteger(length) || length < 1 || length > FRAME_LIMIT)
    throw Error('Select up to 30 minutes of audio.')
  if (passage) {
    if (passage.frames!==length || passage.tempo!==tempo) throw Error('Mismatched detection clock.')
    return passageGrid(passage)
  }
  if (!validTempo(tempo)) throw Error(tempoHelp)
}

// Preserve the strongest collision candidate on each pitch, just as for one
// pattern. Occupancy is bounded by 72 keys × 36,000 steps at 300 BPM.
export function songNotes(hits:Detection[], length:number, tempo:number, passage?:Passage): SongNotes {
  const grid=checkLength(length,tempo,passage)
  // Exact last-bar rounding matches atStep, even at fractional frame periods.
  const bars = grid?.bars ?? Math.ceil((length - 0.5) * tempo / (240 * RATE))
  const steps = grid?.steps ?? bars * 16
  const snap=(seconds:number)=>grid
    ? Math.round(unitsAt(grid.map,Math.round(seconds*RATE))/(QUARTER/4))
    : Math.round(seconds*tempo/15)
  const occupied = new Uint8Array(steps * 72)
  const notes: TimedSong['parts'][number]['notes'] = []
  let skipped = 0
  for (const hit of hits.slice().sort((a,b) => b.confidence-a.confidence)) {
    const { pitch, velocity } = hit
    if (pitch < 24 || pitch > 95) { ++skipped; continue }
    const start = Math.min(steps-1, snap(hit.start))
    const end = Math.min(steps, Math.max(start+1, snap(hit.end)))
    const row = (pitch-24) * steps
    if (occupied.subarray(row+start,row+end).includes(1)) { ++skipped; continue }
    occupied.fill(1,row+start,row+end)
    notes.push({pitch,velocity,start,end})
  }
  if (!notes.length) throw Error('No playable notes detected. Try a clearer pitched instrument or vocal.')
  notes.sort((a,b) => a.start-b.start || a.pitch-b.pitch)
  return {
    song: { bars, ...(passage && {passage}), ppq:4, tempos:[{tick:0,micros:Math.round(60000000/tempo)}],
      parts:[{track:1,channel:1,name:'',voice:'keys',notes}] },
    skipped,
  }
}

// Slices overlap by the detector's 15 frames of context at either end.
// Derive interpolation from absolute sample positions so a later window has
// neither a fractional resampling drift nor a reset at the read boundary.
export async function analyzeSong(engine:Heads, length:number, tempo:number, read:Read, progress:(n:number)=>void, passage?:Passage) {
  checkLength(length,tempo,passage)
  return songNotes(await detectTimedNotes(engine,length,read,progress),length,tempo,passage)
}

// Keep raw note boundaries for spectral editing. MIDI quantization happens
// only in songNotes, after the neural analysis has completed.
export async function detectTimedNotes(engine:Heads,length:number,read:Read,progress:(n:number)=>void) {
  const ratio = modelRate / RATE
  const monoLength = Math.ceil(length * ratio)
  const frames = Math.ceil(monoLength / hop)
  const detection = detector(length / RATE)
  let signal = false
  for (let first=0; first<frames; first+=keep) {
    const offset = (first-context)*hop
    const from = Math.max(0,offset), to = Math.min(monoLength,offset+windowSamples)
    const base = Math.floor(from/ratio)
    // The last interpolated position can be more than two source frames
    // before EOF. Include the unused tail in finite-sample validation, as
    // the short-clip path does, without changing the model's input clock.
    const stop = to === monoLength ? length : Math.floor((to-1)/ratio)+2
    const size = stop-base
    const samples = await read(base,size)
    if (![1,2].includes(samples.length) || samples.some(x=>!(x instanceof Float32Array) || x.length !== size))
      throw Error('Incomplete mono or stereo source audio.')
    const mono = samples[0].slice()
    for (let i=0; i<size; ++i) {
      if (samples.length === 2) mono[i] = (mono[i]+samples[1][i])*0.5
      if (!Number.isFinite(mono[i])) throw Error('Invalid source samples.')
      signal ||= mono[i] !== 0
    }
    engine.input.fill(0)
    for (let i=from; i<to; ++i) {
      const position = i/ratio, at = Math.floor(position)
      const fraction = Math.fround(position-at), left = at-base
      engine.input[i-offset] = mono[left]*(1-fraction) + (mono[left+1] ?? mono[left])*fraction
    }
    engine.infer()
    const count = Math.min(keep,frames-first)
    const start = context*bins, end = start + count*bins
    detection.append(engine.notes.subarray(start,end),engine.onsets.subarray(start,end))
    progress((first+count)/frames)
  }
  if (!signal) throw Error('The selected clip is silent in mono.')
  return detection.finish()
}

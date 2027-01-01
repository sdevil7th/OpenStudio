import { expect, it } from 'vitest'
import { arrangeSong } from '../instruments/arrange'
import { readMidi } from '../instruments/midi'
import { localStep } from '../instruments/pattern'
import { detectedMidi } from '../instruments/sessionMidi'
import { defaults, setMeter } from '../metronome/preferences'
import { frameAt, QUARTER, tempoMap } from '../metronome/tempoMap'
import { addTake, blank, FRAME_LIMIT, PROJECT_LIMIT, RATE, type Session } from '../session'
import { checkLength, detectionClock, songNotes } from './song'

function fixture(start=21000,length=90000) {
  const doc=addTake(blank(),'audio','Recording',start,length)
  doc.tempo=90
  doc.metronome=setMeter(defaults,7,8)
  doc.tempoMarkers=[{id:'a',frame:start-1,tempo:75},{id:'b',frame:start,tempo:120},
    {id:'unchanged',frame:start+100,tempo:120},{id:'slow',frame:start+24000,tempo:60},
    {id:'fast',frame:start+72000,tempo:240},{id:'after',frame:start+length,tempo:19.9}]
  return {doc,clip:doc.tracks[0].clips[0]}
}
const hit={pitch:69,start:0,end:90000/RATE,velocity:80,confidence:.9}
const context=(doc:Session,budget=PROJECT_LIMIT)=>({
  state:{doc,media:new Map()}, frame:doc.tracks[0].clips[0].start, budget, commit:async()=>{},
})
const choices=[{index:0,voice:'keys' as const}]

it('crops the conductor, snaps within each tempo and keeps a hold through the changes in the file',async()=>{
  const {doc,clip}=fixture()
  const {tempo,passage}=detectionClock(doc,clip)
  expect(tempo).toBe(120)
  expect(passage?.markers.map(m=>[m.frame,m.tempo])).toEqual([[24000,60],[72000,240]])
  const {song,skipped}=songNotes([hit,{...hit,pitch:70,start:.76,end:1.25},
    {...hit,pitch:71,start:1.624,end:1.75},{...hit,confidence:.1}],clip.length,tempo,passage)
  expect(skipped).toBe(1)
  expect(song.bars).toBe(1)
  expect(song.parts[0].notes.map(n=>[n.pitch,n.start,n.end])).toEqual([[69,0,14],[70,5,7],[71,10,12]])
  const plan=arrangeSong(context(doc),song,choices)
  expect(plan.clock?.adopt).toBe(false)
  expect(plan.divided).toBe(2)
  expect(plan.lanes[0].segments.map(s=>[s.start,s.length,s.pattern.tempo]))
    .toEqual([[0,24000,120],[24000,48000,60],[72000,18000,240]])
  expect(()=>arrangeSong(context(doc,1),song,choices)).toThrow()
  const midi=await readMidi(detectedMidi(song,'organ'))
  expect(midi.endTick).toBe(3360)
  expect(midi.parts[0].notes.map(n=>[n.pitch,n.start,n.end]))
    .toEqual([[69,0,3360],[70,1200,1680],[71,2400,2880]])
})

it('keeps off-grid frame cuts, phase and partial final sixteenth without a tick round trip',async()=>{
  const {doc,clip}=fixture(42000,113451)
  doc.tempo=117.3
  doc.tempoMarkers=[{id:'slow',frame:clip.start+21371,tempo:74.1},{id:'fast',frame:clip.start+88003,tempo:183.7}]
  const {tempo,passage}=detectionClock(doc,clip)
  const map=tempoMap(tempo,passage!.markers)
  const {song}=songNotes([{...hit,end:clip.length/RATE},
    {...hit,pitch:72,start:frameAt(map,5*QUARTER/4)/RATE,end:frameAt(map,9*QUARTER/4)/RATE}],
    clip.length,tempo,passage)
  const plan=arrangeSong(context(doc),song,choices)
  const segments=plan.lanes[0].segments
  expect(segments.map(s=>s.start)).toEqual([0,21371,88003])
  expect(segments.reduce((n,s)=>n+s.length,0)).toBe(clip.length)
  expect(segments[1].offset).toBeGreaterThan(0)
  const inner=segments[1].pattern.notes.find(n=>n.pitch===72)!
  expect(segments[1].start-segments[1].offset+localStep(segments[1].pattern,inner.step)).toBe(frameAt(map,5*QUARTER/4))
  const file=await readMidi(detectedMidi(song,'keys'))
  let seconds=0
  for(const [i,change] of file.tempos.entries())
    seconds+=((file.tempos[i+1]?.tick ?? file.endTick!)-change.tick)*change.micros/(file.ppq*1e6)
  expect(Math.abs(seconds*RATE-clip.length)).toBeLessThan(9)
})

it('retains the short 4/4 route and crops a steady 5/32 selection at its actual ending',async()=>{
  const {doc,clip}=fixture()
  doc.metronome=defaults
  clip.length=15000
  expect(detectionClock(doc,clip).passage).toBeUndefined()
  doc.metronome=setMeter(defaults,5,32)
  const {tempo,passage}=detectionClock(doc,clip)
  const {song}=songNotes([{...hit,end:clip.length/RATE}],clip.length,tempo,passage)
  expect(song.bars).toBe(1)
  expect(arrangeSong(context(doc),song,choices).lanes[0].segments[0].length).toBe(15000)
  const file=await readMidi(detectedMidi(song,'keys'))
  expect(file.meter).toEqual({numerator:5,denominator:32})
  expect(file.parts[0].notes[0].end).toBe(600)
  expect(file.endTick).toBe(600)
  expect(songNotes([hit],15001,tempo,{...passage!,frames:15001}).song.bars).toBe(2)
})

it('keeps slow markers in MIDI and refuses unsupported pattern tempos or conflicting conductor ticks',async()=>{
  const {doc,clip}=fixture()
  doc.tempoMarkers=[{id:'slow',frame:0,tempo:10},{id:'later',frame:clip.start+72000,tempo:60}]
  const {tempo,passage}=detectionClock(doc,clip)
  const {song}=songNotes([hit],clip.length,tempo,passage)
  expect(()=>arrangeSong(context(doc),song,choices)).toThrow(/below 20/)
  expect((await readMidi(detectedMidi(song,'keys'))).tempos)
    .toEqual([{tick:0,micros:6000000},{tick:240,micros:1000000}])
  passage!.markers[0].frame=1
  expect(()=>detectedMidi(song,'keys')).toThrow(/share a MIDI tick/)
})

it('bounds work before loading the model and validates the marker and meter envelope',()=>{
  const {doc,clip}=fixture()
  const {tempo,passage}=detectionClock(doc,clip)
  expect(()=>checkLength(clip.length-1,tempo,passage)).toThrow(/Mismatched/)
  expect(()=>checkLength(clip.length,tempo,{...passage!,meter:{numerator:1,denominator:3}})).toThrow(/meter/)
  expect(()=>checkLength(clip.length,tempo,{...passage!,markers:[{id:'late',frame:clip.length,tempo:150}]}))
    .toThrow(/tempo marker/)
  expect(()=>checkLength(FRAME_LIMIT,tempo,{...passage!,frames:FRAME_LIMIT,meter:{numerator:1,denominator:32}}))
    .toThrow(/4,096 bars/)
})

it('retains the left-edge meter and an interior change on a tempo boundary, excluding the right edge',async()=>{
  const {doc,clip}=fixture()
  doc.meterMarkers=[
    {id:'first',frame:clip.start,numerator:3,denominator:4,accents:[true,false,false]},
    {id:'second',frame:clip.start+24000,numerator:5,denominator:8,accents:[true,false,true,false,false]},
    {id:'after',frame:clip.start+clip.length,numerator:2,denominator:4,accents:[true,false]},
  ]
  const {tempo,passage}=detectionClock(doc,clip)
  expect(passage?.meter).toEqual({numerator:3,denominator:4})
  expect(passage?.meters?.map(m=>m.frame)).toEqual([24000])
  const {song}=songNotes([hit],clip.length,tempo,passage)
  const file=await readMidi(detectedMidi(song,'keys'))
  expect(file.meter).toEqual(passage?.meter)
  expect(file.meters).toEqual([{tick:file.ppq,numerator:5,denominator:8}])
})

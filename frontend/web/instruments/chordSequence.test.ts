import {expect,it,vi} from 'vitest'
import {createChordTrack,createHarmonyClip,diatonicProgression} from '../../src/utils/compositionHarmony'
import {blank, RATE, type Session} from '../session'
import {frameAt,QUARTER,tempoMap} from '../metronome/tempoMap'
import {defaults} from '../metronome/preferences'
import {materializeSequence} from './arrange'
import {readMidi,writeMidi} from './midi'
import {chordMap,chordPattern,shapes,voiceChords} from './chordMap'
import {chordSequence,previewChords,previewSeconds} from './chordSequence'
import {performed} from './drumTiming'
import {pack,unpack} from './recipe'
import type {Player} from './player'
import {localStep,patternFrames,type Pattern} from './pattern'

function fixture() {
  const doc: Session={...blank(),tempo:117.3,tempoMarkers:[
    {id:'t1',frame:20001,tempo:100},{id:'t2',frame:19*RATE,tempo:149.1},
    {id:'after',frame:1200*RATE,tempo:10},
  ],metronome:{...defaults,numerator:3,denominator:4,accents:[true,false,false]},
  meterMarkers:[{id:'late',frame:2*RATE,numerator:7,denominator:8,accents:[true,false,false,false,true,false,false]}]}
  const track=createChordTrack()
  track.regions=[...diatonicProgression(track,.25,3.5), ...diatonicProgression(track,31,6.25)]
  track.regions[4].inversion=2
  const context={state:{doc,media:new Map()},budget:1<<28,frame:0,commit:vi.fn()}
  return {doc,track,context}
}

it('compiles long inverted chords on the project clock at exact cuts and retains the conductor',async()=>{
  const {doc,track,context}=fixture()
  const clock=tempoMap(doc.tempo!,doc.tempoMarkers)
  const plan=chordSequence(context,track,'Block chords')
  expect(plan.clock!.frames).toEqual(frameAt(clock,56*QUARTER))
  const result=await materializeSequence(context,plan,async p=>new Float32Array(patternFrames(p)),new AbortController().signal,()=>{})
  const {snapshot:{doc:after}}=result
  expect(after.tempoMarkers).toEqual(doc.tempoMarkers)
  expect(after.meterMarkers).toEqual(doc.meterMarkers)
  expect(doc.tracks).toHaveLength(0)
  const clips=after.tracks[0].clips
  expect(clips[0].length).toBe(20001)
  expect(clips[1].start).toBe(20001)
  const desktop=createHarmonyClip(track,'#128abe',doc.tempo!,doc.tempoMarkers!.map(m=>({time:m.frame/RATE,tempo:m.tempo})))
  const notes=clips.flatMap(c=>performed(unpack(pack(c.pattern!))).map(n=>{
    const at=(step:number)=>c.start+localStep(c.pattern!,step)-c.offset
    return {pitch:n.pitch,from:Math.max(c.start,at(n.step)),to:Math.min(c.start+c.length,at(n.step+n.length))}
  }))
  for (const event of desktop.events.filter(e=>e.type==='noteOn')) {
    const start=Math.round((desktop.startTime+event.timestamp)*RATE)
    expect(notes.some(n=>n.pitch===event.note && Math.abs(n.from-start)<=1)).toBe(true)
  }
  for (const event of desktop.events.filter(e=>e.type==='noteOff')) {
    const end=Math.round((desktop.startTime+event.timestamp)*RATE)
    expect(notes.some(n=>n.pitch===event.note && Math.abs(n.to-end)<=1)).toBe(true)
  }
})

it('rejects stale or over-budget placement and trims short figures to the pickup',()=>{
  const {track,context}=fixture()
  expect(()=>chordSequence({...context,frame:1},track,'Block chords')).toThrow('origin')
  expect(()=>chordSequence({...context,budget:1},track,'Block chords')).toThrow(/space/)
  track.regions[0].lengthBeats=.75
  for(const shape of shapes) {
    const notes=chordPattern(track,shape).notes
    expect(notes.filter(n=>n.step<4).every(n=>n.step+n.length<=4)).toBe(true)
  }
  track.regions[0].lengthBeats=.33
  expect(()=>chordMap(track)).toThrow(/sixteenth/)
})

it('limits a long preview from the first attack and does not publish late work after cancellation',async()=>{
  const {track,context}=fixture()
  track.regions=diatonicProgression(track,70,22)
  const plan=chordSequence(context,track,'Bass line')
  const job=new AbortController()
  const loopAudio=vi.fn()
  const player={prepareInput:vi.fn(),loopAudio,renderChannels:async(p:Pattern)=>[new Float32Array(patternFrames(p))]} as unknown as Player
  await previewChords(player,plan,job.signal)
  expect(loopAudio.mock.calls[0][0]).toHaveLength(previewSeconds*RATE)
  job.abort()
  await expect(previewChords(player,plan,job.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(loopAudio).toHaveBeenCalledTimes(1)
})

it('preserves stereo cue offsets between mono segments and starts at the first chord',async()=>{
  const {track,context}=fixture()
  const plan=chordSequence(context,track,'Block chords')
  const part=plan.lanes[0].segments.find(s=>s.pattern.notes.length)!
  plan.lanes[0].segments=[0,1,2].map(i=>({...part,start:4*i,length:4,offset:2}))
  plan.first=1
  plan.clock!.frames=11
  const left=Float32Array.of(0,0,1,2,3,4)
  const right=Float32Array.of(0,0,5,6,7,8)
  const renderChannels=vi.fn().mockResolvedValueOnce([left]).mockResolvedValueOnce([left,right]).mockResolvedValueOnce([left])
  const loopAudio=vi.fn()
  await previewChords({prepareInput:vi.fn(),renderChannels,loopAudio} as unknown as Player,plan,new AbortController().signal)
  expect(loopAudio.mock.calls[0][0]).toEqual([Float32Array.of(2,3,4,1,2,3,4,1,2,3),Float32Array.of(2,3,4,5,6,7,8,1,2,3)])
})

it('keeps the 95 percent key-up through portable settings, MIDI, and long split holds',async()=>{
  const {track,context}=fixture()
  track.regions=[{...track.regions[0],startBeat:0,lengthBeats:4}]
  const part=voiceChords(track,120,'Block chords')
  const stored=unpack(pack(part))
  expect(stored).toEqual(part)
  const file=await readMidi(writeMidi(stored))
  expect(file.parts[0].notes.map(n=>n.end)).toEqual(Array(3).fill(file.ppq*3.8))
  const encode=(...values:number[])=>btoa(String.fromCharCode(...values))
  for(const trims of [encode(3,6),encode(0,120),encode(0,1,0,2)])
    expect(()=>unpack({...pack(part),trims})).toThrow()
  const one=voiceChords({...track,regions:[{...track.regions[0],lengthBeats:.25}]},120,'Block chords')
  expect(()=>unpack({...pack(one),delays:encode(0,114)})).toThrow()
  expect(performed(unpack(pack(one)))[0].length).toBeCloseTo(.95)
  track.regions[0].lengthBeats=67
  context.state.doc={...blank(),tempo:120}
  const plan=chordSequence(context,track,'Block chords')
  const segments=plan.lanes[0].segments.filter(s=>s.pattern.notes.length)
  expect(segments.length).toBeGreaterThan(1)
  for(const s of segments.slice(0,-1))expect(s.pattern.notes.some(n=>n.releaseTrim)).toBe(false)
  const s=segments.at(-1)!
  const n=performed(s.pattern)[0]
  expect(s.start+localStep(s.pattern,n.step+n.length)-s.offset).toBe(Math.round(67*.95*RATE/2))
})

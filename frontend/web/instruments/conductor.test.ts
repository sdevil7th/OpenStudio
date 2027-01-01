import { expect, it } from 'vitest'
import { addTake, blank, FRAME_LIMIT, RATE } from '../session'
import { defaults, setMeter } from '../metronome/preferences'
import { conductorClock, ppq } from './conductor'
import { excerptFor, midiPattern, readMidi } from './midi'
import { emptyPattern } from './pattern'
import { sessionMidi } from './sessionMidi'

function fixture() {
  const doc=addTake(blank(),'source','Private name',0,2*RATE)
  doc.tempo=120
  doc.tracks[0].clips[0].pattern={
    ...emptyPattern(),tempo:120,bars:1,
    notes:[
      {step:0,length:16,pitch:60,velocity:92},
      {step:8,length:4,pitch:72,velocity:60},
    ],
    controls:[{step:8,lane:'expression',value:45}],
  }
  doc.tempoMarkers=[{id:'first',frame:24000,tempo:60},{id:'second',frame:72000,tempo:240}]
  return doc
}

it('keeps elapsed note, trim, controller and release timing across project tempo changes',async()=>{
  const doc=fixture()
  const before=structuredClone(doc)
  const file=sessionMidi(doc)
  expect(doc).toEqual(before)
  const song=await readMidi(file)
  expect(song.ppq).toBe(960)
  expect(song.tempos).toEqual([{tick:0,micros:500000},{tick:960,micros:1000000},{tick:1920,micros:250000}])
  expect(song.parts[0].notes).toEqual([
    {start:0,end:3840,pitch:60,velocity:92},
    {start:1440,end:1920,pitch:72,velocity:60},
  ])
  expect(song.performance?.[0]).toEqual([{step:6,lane:'expression',value:45}])
  expect(()=>midiPattern(song,excerptFor(song,0))).toThrow(/single tempo/)
  Object.assign(doc.tracks[0].clips[0],{start:24000,offset:24000,length:48000})
  const trimmed=await readMidi(sessionMidi(doc))
  expect(trimmed.parts[0].notes.map(n=>[n.start,n.end])).toEqual([[960,1920],[1440,1920]])
  expect(await file.text()).not.toContain('Private name')
})

it('transfers the session meter and protects fixed 4/4 pattern excerpts',async()=>{
  const doc=fixture()
  for (const denominator of [1,2,4,8,16,32]) {
    doc.metronome=setMeter(defaults,7,denominator)
    const file=sessionMidi(doc)
    const bytes=new Uint8Array(await file.arrayBuffer())
    expect(Array.from(bytes.slice(22,30))).toEqual([0,255,88,4,7,Math.log2(denominator),96/denominator,8])
    const parsed=await readMidi(file)
    expect(parsed.meter).toEqual({numerator:7,denominator})
    expect(()=>midiPattern(parsed,excerptFor(parsed,0))).toThrow(/Import song/)
  }
  doc.metronome=setMeter(defaults,4,3)
  expect(()=>sessionMidi(doc)).toThrow(/metronome/)
})

it('honors a marker at zero and keeps a conductor marker beyond the final note without moving it',async()=>{
  const doc=fixture()
  doc.tempoMarkers=[{id:'zero',frame:0,tempo:10},{id:'tail',frame:6*RATE,tempo:137.3}]
  const result=await readMidi(sessionMidi(doc))
  expect(result.tempos).toEqual([{tick:0,micros:6000000},{tick:960,micros:Math.round(600000000/1373)}])
  expect(result.parts[0].notes[0].end).toBe(320)
  expect(()=>midiPattern(result,excerptFor(result,0))).toThrow(/single tempo/)
})

it('bounds time error to half a slow tick over 256 changes through 30 minutes',async()=>{
  const doc=fixture()
  doc.tempoMarkers=Array.from({length:256},(_,i)=>({id:'m'+i,frame:i*327113,tempo:[10,299.9,12.3,137.3][i%4]}))
  const clip=doc.tracks[0].clips[0]
  clip.start=FRAME_LIMIT-clip.length
  const song=await readMidi(sessionMidi(doc))
  expect(song.tempos).toHaveLength(256)
  let elapsed=0
  for (const [i,event] of song.tempos.entries()) {
    const earlier=song.tempos[i-1]
    if (earlier) elapsed+=(event.tick-earlier.tick)*earlier.micros
    const marker=doc.tempoMarkers[i]
    expect(Math.abs(elapsed-marker.frame*20000)).toBeLessThanOrEqual((earlier?.micros??0)/2)
    expect(event.micros).toBe(Math.round(60000000/marker.tempo))
  }
  const last=song.tempos.at(-1)!
  const seconds=(elapsed+(song.parts[0].notes[0].end-last.tick)*last.micros)/ppq/1000000
  expect(Math.abs(seconds-1800)).toBeLessThanOrEqual(last.micros/(ppq*2000000))
})

it('rejects invalid maps and unrepresentable changes without moving the session',()=>{
  const doc=fixture()
  doc.tempoMarkers=[{id:'a',frame:1,tempo:137.3}]
  expect(()=>sessionMidi(doc)).toThrow(/share a MIDI tick/)
  doc.tempoMarkers=[{id:'a',frame:0,tempo:9.9}]
  expect(()=>sessionMidi(doc)).toThrow(/Invalid tempo marker/)
  doc.tempoMarkers=[]
  doc.tempo=137.3
  const {tick}=conductorClock(doc)
  expect(tick(FRAME_LIMIT)).toBe(Math.round(1800*137.3*960/60))
})

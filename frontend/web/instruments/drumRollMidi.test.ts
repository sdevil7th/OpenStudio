import { expect, it } from 'vitest'
import { blank, PROJECT_LIMIT } from '../session'
import { arrangeSong, type ArrangementContext } from './arrange'
import { excerptFor, midiPattern, readMidi, writeMidi, type EventNote, type MidiSong } from './midi'
import { emptyPattern, type Pattern } from './pattern'
import { MidiTake } from './take'

const context:ArrangementContext={
  frame:0, state:{doc:blank(),media:new Map()}, budget:PROJECT_LIMIT,
  commit:async()=>{throw Error('Planning must not modify the project')}
}
const hit=(start:number,pitch=38,velocity=77):EventNote=>({start,end:start+1,pitch,velocity})
const song=(notes:EventNote[],ppq=480,bars=1):MidiSong=>({
  ppq,bars,tempos:[{tick:0,micros:500000}],
  parts:[{name:'',channel:10,track:1,voice:'drums',notes}],
})
const loose={index:0,voice:'drums',quantize:false} as const
const excerpt={...loose,first:1,bars:1} as const

it('round-trips 480-PPQ strikes once each, including simultaneous pads, last ticks and pedal data',async()=>{
  const pattern:Pattern={...emptyPattern(),voice:'drums',starter:'Acoustic kit',notes:[
    {pitch:22,step:0,length:1,velocity:98,delay:5,roll:[{tick:40,velocity:32},{tick:119,velocity:127}]},
    {pitch:38,step:0,length:1,velocity:79,delay:40,roll:[{tick:49,velocity:43}]},
    {pitch:22,step:1,length:1,velocity:78},
    {pitch:81,step:15,length:1,velocity:1,delay:118,roll:[{tick:119,velocity:64}]},
  ],controls:[{lane:'hat',step:1,value:77}]}
  const file=await readMidi(writeMidi(pattern))
  expect(file.parts[0].notes.map(n=>[n.pitch,n.start,n.end,n.velocity])).toEqual([
    [22,5,40,98],[22,40,119,32],[38,40,49,79],[38,49,120,43],[22,119,120,127],
    [22,120,240,78],[81,1918,1919,1],[81,1919,1920,64],
  ])
  const back=midiPattern(file,excerpt)
  expect(back.pattern).toEqual(pattern)
  expect(back.adjusted).toBe(0)
  expect(arrangeSong(context,file,[loose]).lanes[0].segments[0].pattern).toEqual(pattern)
})

it('snaps only roll leads and measures sub-hits from the same onset as recorded takes',()=>{
  const hits=[hit(16),hit(18,36),hit(19),hit(23)]
  const file=song(hits,96)
  const source=structuredClone(file)
  const strict=midiPattern(file,excerptFor(file,0))
  const roll=[{tick:95,velocity:77},{tick:115,velocity:77}]
  expect(strict.pattern.notes).toEqual([
    {pitch:36,step:1,length:1,velocity:77},
    {pitch:38,step:1,length:1,velocity:77,roll:[{tick:15,velocity:77},{tick:35,velocity:77}]},
  ])
  expect(midiPattern(file,excerpt).pattern.notes).toEqual([
    {pitch:36,step:0,length:1,velocity:77,delay:90},
    {pitch:38,step:0,length:1,velocity:77,delay:80,roll},
  ])
  const take=new MidiTake({...emptyPattern(),voice:'drums'})
  take.align(0)
  for (const h of hits) take.receive(Uint8Array.of(153,h.pitch,h.velocity),500*h.start/file.ppq)
  expect(take.finish(500)).toEqual(strict.pattern)
  expect(file).toEqual(source)
})

it('keeps adjacent cells separate and ignores preceding drum gates in both timing modes',()=>{
  const file=song([{...hit(1919),end:1924},hit(1926),hit(1950),hit(2039),hit(2040)],480,2)
  expect(midiPattern(file,{...excerpt,first:2}).pattern.notes).toEqual([
    {pitch:38,step:0,length:1,velocity:77,delay:6,roll:[{tick:30,velocity:77},{tick:119,velocity:77}]},
    {pitch:38,step:1,length:1,velocity:77},
  ])
  expect(midiPattern(file,{...excerpt,first:2,quantize:true}).pattern.notes).toEqual([
    {pitch:38,step:0,length:1,velocity:77,roll:[{tick:24,velocity:77},{tick:113,velocity:77}]},
    {pitch:38,step:1,length:1,velocity:77},
  ])
  const collision=song([hit(119),hit(120)])
  expect(midiPattern(collision,excerptFor(collision,0)).pattern.notes).toEqual([
    {pitch:38,step:1,length:1,velocity:77,roll:[{tick:1,velocity:77}]},
  ])
  expect(midiPattern(collision,excerpt).pattern.notes).toHaveLength(2)
})

it('rejects indistinguishable ticks and more than eight strikes explicitly',()=>{
  for (const file of [song([hit(0),hit(0)]),song([hit(0),hit(1)],1920)]) {
    expect(()=>midiPattern(file,excerpt)).toThrow(/share a 480-PPQ tick/)
    expect(()=>arrangeSong(context,file,[loose])).toThrow(/share a 480-PPQ tick/)
  }
  expect(()=>midiPattern(song(Array.from({length:9},(_,i)=>hit(i))),excerpt)).toThrow(/8 strikes/)
})

it('serializes the last eight ticks of a swung roll with distinct releases and no lost velocities',async()=>{
  const hits=Array.from({length:8},(_,i)=>hit(232+i,38,97-i))
  const crowded=midiPattern(song(hits),excerpt).pattern
  const back=await readMidi(writeMidi({...crowded,rhythm:{swing:100,seed:1}}))
  expect(back.parts[0].notes).toEqual(hits)
  expect(midiPattern(back,excerpt).pattern).toEqual(crowded)
})

it('retains the full editable roll behind both trimmed sides of a tempo split',()=>{
  const file=song([hit(10,81),hit(80,81)])
  file.tempos.push({tick:60,micros:600000})
  const segments=arrangeSong(context,file,[loose]).lanes[0].segments
  expect(segments).toHaveLength(2)
  expect(segments[0].start+segments[0].length).toBe(segments[1].start)
  expect(segments[1].offset).toBeGreaterThan(0)
  for (const s of segments) expect(s.pattern.notes).toEqual([
    {pitch:81,velocity:77,length:1,step:0,delay:10,roll:[{tick:80,velocity:77}]},
  ])
})

it('counts strokes against import limits and subdivides dense bars without losing hits',()=>{
  const file=song(Array.from({length:129},(_,i)=>hit(Math.floor(i/8)*120+i%8)),480,2)
  expect(()=>midiPattern(file,{...excerpt,bars:2})).toThrow(/more than 128/)
  const plan=arrangeSong(context,file,[loose])
  const clips=plan.lanes[0].segments.map(s=>s.pattern)
  expect(clips.map(p=>p.notes.length)).toEqual([16,1])
  expect(clips[0].notes.every(n=>n.roll?.length===7)).toBe(true)
  expect(clips[1].notes[0]).toEqual({step:0,pitch:38,velocity:77,length:1})
})

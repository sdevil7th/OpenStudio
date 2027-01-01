import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { defaults, setMeter } from '../metronome/preferences'
import { QUARTER, frameAt, tempoMap } from '../metronome/tempoMap'
import { addTake, blank, end, FRAME_LIMIT, PROJECT_LIMIT, RATE } from '../session'
import { archiveAsync, unpack } from '../archive'
import { arrangeSong, materializeSequence, sessionMidi, type ArrangementContext } from './arrange'
import { readMidi, type MidiSong } from './midi'
import { emptyPattern, localStep, patternFrames } from './pattern'
import { VoiceBank } from './render'
import { songClock } from './songClock'

const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
const parts=[{index:0,voice:'organ' as const}]
function context():ArrangementContext {
  return {state:{doc:blank(),media:new Map()},frame:0,budget:PROJECT_LIMIT,commit:async()=>{}}
}

function source() {
  const doc=addTake(blank(),'seed','Local',0,90000)
  doc.tempo=120
  doc.metronome=setMeter(defaults,7,8)
  doc.tempoMarkers=[{id:'one',frame:24000,tempo:60},{id:'two',frame:72000,tempo:240}]
  doc.tracks[0].clips[0].pattern={...emptyPattern(),
    notes:[{pitch:60,velocity:90,step:0,length:16}],
    controls:[{step:0,lane:'expression',value:80},{step:8,lane:'bend',value:32}]}
  return doc
}

it('imports 7/8 with two tempo changes and exact clipped holds and controller chase, then reopens ZIP and MIDI',async()=>{
  const c=context()
  const song=await readMidi(sessionMidi(source()))
  expect(song).toMatchObject({meter:{numerator:7,denominator:8},bars:1,endTick:3360})
  const plan=arrangeSong(c,song,parts,true)
  expect(plan).toMatchObject({divided:2,clips:3,clock:{frames:90000,adopt:true}})
  const {snapshot}=await materializeSequence(c,plan,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  expect(c.state.doc.tempo).toBeUndefined()
  const {doc,media}=await unpack(await archiveAsync(snapshot.doc,snapshot.media))
  expect(media.size).toBe(3)
  expect(end(doc)).toBe(90000)
  expect(doc).toMatchObject({tempo:120,metronome:{numerator:7,denominator:8}})
  expect(doc.tempoMarkers?.map(m=>[m.frame,m.tempo])).toEqual([[24000,60],[72000,240]])
  expect(doc.tracks[0].clips.map(c=>[c.start,c.length,c.pattern?.tempo,c.pattern?.notes[0].length]))
    .toEqual([[0,24000,120,4],[24000,48000,60,4],[72000,18000,240,6]])
  expect(doc.tracks[0].clips[2].pattern?.controls).toEqual([
    {lane:'bend',step:0,value:32},{lane:'expression',step:0,value:80},
  ])
  const round=await readMidi(sessionMidi(doc))
  expect(round.tempos).toEqual(song.tempos)
  expect(round.meter).toEqual(song.meter)
  expect(round.parts[0].notes.map(n=>[n.start,n.end])).toEqual([[0,960],[960,1920],[1920,3360]])
})

it('leaves populated, configured and stale project clocks untouched and positions clips relative to the playhead',async()=>{
  const song=await readMidi(sessionMidi(source()))
  const render=async (p:ReturnType<typeof emptyPattern>)=>new Float32Array(patternFrames(p))
  const c=context()
  const original=arrangeSong(c,song,parts,true)
  c.frame=10001
  c.state.doc.metronome=setMeter(defaults,3,4)
  c.state.doc.tempoMarkers=[{id:'keep',frame:0,tempo:98}]
  const configured=structuredClone(c.state.doc)
  await expect(materializeSequence(c,original,render,new AbortController().signal,()=>{})).rejects.toThrow(/timing changed/)
  const plan=arrangeSong(c,song,parts,true)
  expect(plan.clock?.adopt).toBe(false)
  const {snapshot:{doc}}=await materializeSequence(c,plan,render,new AbortController().signal,()=>{})
  expect({...doc,tracks:[]}).toEqual(configured)
  expect(doc.tracks[0].clips.map(c=>c.start)).toEqual([10001,34001,82001])
  expect(c.state.doc).toEqual(configured)
  c.state.doc=addTake(blank(),'backing','Backing',0,10)
  c.state.media.set('backing',[new Float32Array(10)])
  song.tempos[0].micros=400000
  const kept=await materializeSequence(c,arrangeSong(c,song,parts,true),render,new AbortController().signal,()=>{})
  expect(kept.snapshot.doc.tempo).toBeUndefined()
  expect(kept.snapshot.doc.tempoMarkers).toBeUndefined()
  expect(kept.snapshot.doc.metronome).toBeUndefined()
  expect((await readMidi(sessionMidi(kept.snapshot.doc))).tempos).toEqual([{tick:0,micros:500000}])
})

it('keeps fractional grid phase through off-step changes and a long dense conductor',()=>{
  const c=context()
  const tempos=Array.from({length:257},(_,i)=>({tick:i*5003,micros:Math.round(60000000/[137.3,102.7,61.1,152.5][i%4])}))
  const endTick=tempos.at(-1)!.tick+2007
  const song:MidiSong={bars:Math.ceil(endTick/3840),ppq:960,endTick,tempos,
    parts:[{track:1,channel:1,name:'',voice:'organ',notes:[{start:0,end:endTick,pitch:60,velocity:100}]}]}
  const plan=arrangeSong(c,song,parts,true)
  const clock=plan.clock!, map=tempoMap(clock.tempo,clock.markers)
  expect(clock.markers).toHaveLength(256)
  let cursor=0
  for(const [i,s] of plan.lanes[0].segments.entries()){
    expect(s.start).toBe(cursor)
    expect(s.offset+s.length).toBeLessThanOrEqual(patternFrames(s.pattern))
    const w=clock.windows[i]
    for (let n=w.first+1;n<w.stop;n++) {
      const local=localStep(s.pattern,n-w.first)
      expect(s.start+local-s.offset).toBe(frameAt(map,n*QUARTER/4))
    }
    cursor+=s.length
  }
  expect(cursor).toBe(clock.frames)
  expect(cursor).toBeLessThan(FRAME_LIMIT)
  song.tempos.push({tick:endTick-1,micros:500000})
  expect(()=>arrangeSong(c,song,parts,true)).toThrow(/256 tempo changes/)
})

it('allows a fractional final sixteenth, a full silent tail, and a marker exactly at the end',async()=>{
  const c=context()
  const song=await readMidi(sessionMidi(source()))
  song.tempos=[]
  song.meter={numerator:5,denominator:32}
  song.bars=1
  song.endTick=600
  song.parts[0].notes[0].end=600
  const plan=arrangeSong(c,song,parts,true)
  expect(plan.clock?.frames).toBe(15000)
  expect(plan.lanes[0].segments[0].length).toBe(15000)
  song.bars=150
  song.endTick=90000
  song.tempos=[{tick:90000,micros:750000}]
  const tail=arrangeSong(c,song,parts,true)
  expect(tail.trailingRest).toBe(true)
  expect(tail.lanes[0].segments.at(-1)?.pattern.notes).toEqual([])
  const {snapshot}=await materializeSequence(c,tail,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  expect(end(snapshot.doc)).toBe(tail.clock?.frames)
  expect(snapshot.doc.tempoMarkers![0].frame).toBe(end(snapshot.doc))
})

it('validates actual mapped duration, tempo and conflicting simultaneous meter changes before rendering',async()=>{
  const c=context()
  const song=await readMidi(sessionMidi(source()))
  song.tempos=[{tick:0,micros:6000000}]
  expect(()=>arrangeSong(c,song,parts,true)).toThrow(/tick 0.*20–300 BPM/)
  song.tempos=[{tick:1,micros:3000000}]
  c.frame=FRAME_LIMIT-5*RATE
  expect(()=>arrangeSong(c,song,parts,true)).toThrow(/30 minutes/)
  song.tempos=[{tick:1,micros:300000}]
  expect(songClock(song,c.state.doc,c.frame).tempo).toBe(120)
  const bytes=new Uint8Array(await sessionMidi(source()).arrayBuffer())
  // Replace the first tempo with a second, conflicting time signature.
  const bad=new Uint8Array(bytes.length+1)
  bad.set(bytes.subarray(0,30))
  bad.set([0,255,88,4,3,2,24,8],30)
  bad.set(bytes.subarray(37),38)
  bad[21]++
  await expect(readMidi(new Blob([bad]))).rejects.toThrow(/Meter changes/)
})

it('preserves simultaneous meter and tempo changes and a mid-bar reset through MIDI, materialization and ZIP',async()=>{
  const doc=source()
  doc.meterMarkers=[
    {id:'one',frame:24000,numerator:3,denominator:4,accents:[true,false,false]},
    {id:'two',frame:72000,numerator:5,denominator:8,accents:[true,false,true,false,false]},
  ]
  const song=await readMidi(sessionMidi(doc))
  expect(song.bars).toBe(3)
  expect(song.meters).toEqual([{tick:960,numerator:3,denominator:4},{tick:1920,numerator:5,denominator:8}])
  const c=context(), plan=arrangeSong(c,song,parts,true)
  const {snapshot}=await materializeSequence(c,plan,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  const restored=await unpack(await archiveAsync(snapshot.doc,snapshot.media))
  expect(restored.doc.meterMarkers?.map(m=>m.frame)).toEqual([24000,72000])
  expect((await readMidi(sessionMidi(restored.doc))).meters).toEqual(song.meters)
  c.state.doc.meterMarkers=doc.meterMarkers
  expect(songClock(song,c.state.doc,0).adopt).toBe(false)
  doc.meterMarkers[0].frame=1
  expect(()=>sessionMidi(doc)).toThrow(/share a MIDI tick/)
})

it('keeps layered identical pitches and expression values on separate MIDI channels',async()=>{
  const doc=source(), track=doc.tracks[0], clip=track.clips[0]
  track.layers=true
  track.clips.push({...clip,id:'copy',pattern:{...clip.pattern!,controls:[{step:0,lane:'expression',value:49}]}})
  const song=await readMidi(sessionMidi(doc))
  expect(song.parts.map(p=>[p.channel,p.notes[0].pitch,p.notes[0].end])).toEqual([[1,60,3360],[2,60,3360]])
  expect(song.performance?.[0][0].value).toBe(80)
  expect(song.performance?.[1][0].value).toBe(49)
})

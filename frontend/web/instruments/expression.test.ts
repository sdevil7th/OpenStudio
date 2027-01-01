import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { blank, PROJECT_LIMIT } from '../session'
import { archiveAsync, unpack as openZip } from '../archive'
import { emptyPattern, localStep, patternFrames, validatePattern, type Pattern, type Control } from './pattern'
import { MidiTake } from './take'
import { pack, unpack } from './recipe'
import { sessionMidi } from './sessionMidi'
import { arrangeSong, repeatPattern, materializeSequence, type ArrangementContext } from './arrange'
import { VoiceBank } from './render'
import { compact, sliceControls } from './expression'
import { writeMidi, readMidi, midiPattern, excerptFor } from './midi'

const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
const bend=(step:number,value:number):Control=>({step,lane:'bend',value})
const expression=(step:number,value:number):Control=>({step,lane:'expression',value})
const long:Pattern={...emptyPattern(),voice:'organ',tempo:137.3,bars:8,notes:[
  {step:2,pitch:69,velocity:98,length:126},
],controls:[bend(0,-8192),expression(1,100),bend(3,8191),expression(4,0),expression(6,127),bend(96,0)]}
const context=():ArrangementContext=>({frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,async commit(){}})

it('chases each controller independently and resolves same-step updates in arrival order',()=>{
  const points=compact([expression(5,80),bend(6,700),bend(1,0),expression(5,98),bend(7,0)])
  expect(points).toEqual([bend(1,0),expression(5,98),bend(6,700),bend(7,0)])
  expect(sliceControls(points,6,1)).toEqual([bend(0,700),expression(0,98)])
  expect(sliceControls(points,7,2)).toEqual([bend(0,0),expression(0,98)])
  expect(sliceControls(points,8,16)).toEqual([expression(0,98)])
})

it('retains exact 14-bit bends, tenths of a BPM, eight bars and long holds through pattern and song import',async()=>{
  for (const tempo of [20,137.3,299.9,300]) {
    const input={...long,tempo}
    const file=await readMidi(writeMidi(input))
    expect(midiPattern(file,excerptFor(file,0)).pattern).toEqual(input)
    const dry=midiPattern({...file,useControls:false},excerptFor(file,0)).pattern
    expect(dry.controls).toBeUndefined()
    const plan=arrangeSong(context(),file,[{index:0,voice:'organ'}],true)
    expect(plan.divided).toBe(0)
    expect(plan.lanes[0].segments[0].pattern).toEqual(input)
  }
})

it('round trips an external controller track, running status and CC121 resets by channel',async()=>{
  const lane=[0,0xb2,11,42, 1,11,49, 23,0xe2,1,64, 24,0xb2,121,0, 0,255,47,0]
  const notes=[0,0x92,69,88,0,0x91,67,90,96,0x82,69,0,0,0x81,67,0,0,255,47,0]
  const file=new Blob([Uint8Array.from([77,84,104,100,0,0,0,6,0,1,0,2,0,96,
    ...[lane,notes].flatMap(t=>[77,84,114,107,0,0,0,t.length,...t])])])
  const song=await readMidi(file)
  expect(midiPattern(song,excerptFor(song,0)).pattern.controls).toEqual([
    expression(0,49),bend(1,1),bend(2,0),expression(2,127)])
  expect(midiPattern(song,excerptFor(song,1)).pattern.controls).toBeUndefined()
})

it('keeps note boundaries fixed with a bent and silenced passage and restores the unmodified bank',()=>{
  const before=bank.audition('organ',69,98)
  const pcm=bank.renderPattern(long)
  expect(pcm.length).toBe(patternFrames(long))
  expect(pcm.subarray(0,localStep(long,2)).some(Boolean)).toBe(false)
  expect(pcm.subarray(localStep(long,4)+96,localStep(long,6)).some(Boolean)).toBe(false)
  expect(pcm.subarray(localStep(long,7),localStep(long,8)).some(Boolean)).toBe(true)
  const slow={...long,tempo:20,notes:[{...long.notes[0],step:0,length:128}],controls:[bend(0,8191)]}
  const held=bank.renderPattern(slow)
  expect(held.length).toBe(96*48000)
  expect(held.subarray(-48000).some(Boolean)).toBe(true)
  expect(held.every(Number.isFinite)).toBe(true)
  expect(Buffer.from(bank.audition('organ',69,98).buffer)).toEqual(Buffer.from(before.buffer))
})

it('uses a fixed two-semitone range on sustained stock voices and expression affects amplitude',()=>{
  const note={pitch:69,step:0,length:16,velocity:109}
  const pattern={...emptyPattern(),voice:'organ' as const,notes:[note]}
  const original=bank.renderPattern(pattern)
  const quiet=bank.renderPattern({...pattern,controls:[expression(0,32)]})
  for (let i=0;i<quiet.length;i+=400) expect(quiet[i]).toBeCloseTo(original[i]*32/127,6)
  const cycles=(data:Float32Array)=>{
    let n=0
    for(let i=4800;i<52800;i++) if (data[i-1]<0 && data[i]>=0) ++n
    return n
  }
  expect(cycles(original)).toBeCloseTo(440,-1)
  expect(cycles(bank.renderPattern({...pattern,controls:[bend(0,8191)]}))).toBeCloseTo(494,-1)
  expect(cycles(bank.renderPattern({...pattern,controls:[bend(0,-8192)]}))).toBeCloseTo(392,-1)
})

it('survives a ZIP and an accurate arrangement trim, chasing and then resetting controls',async()=>{
  const c=context()
  const plan=repeatPattern(c,long,3)
  expect(plan.lanes[0].segments[2].start).toBe(Math.round(48000*150*256/1373))
  const {snapshot}=await materializeSequence(c,plan,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  const {doc}=await openZip(await archiveAsync(snapshot.doc,snapshot.media))
  const clips=doc.tracks[0].clips
  expect(clips[0].pattern).toEqual(long)
  const offset=localStep(long,3)
  clips[0].offset=offset
  clips[0].length=localStep(long,5)-offset
  delete clips[1].pattern!.controls
  clips.pop()
  const reread=await readMidi(sessionMidi(doc))
  expect(reread.performance?.[0]).toEqual([bend(0,8191),expression(0,100),expression(1,0),
    bend(128,0),expression(128,127)])
  expect(reread.parts[0].notes[0]).toMatchObject({start:0,end:480})
})

it('keeps legacy 24-bit recipes and rejects corrupt extended recipes before rendering',()=>{
  const legacy={...emptyPattern(),notes:[{pitch:60,step:1,length:2,velocity:96}]}
  expect(pack(legacy)).toEqual({...legacy,notes:[(60<<17)+(1<<11)+(1<<7)+96]})
  const controls=Array.from({length:128},(_,step)=>[bend(step,step),expression(step,step)]).flat()
  const dense={...long,controls,notes:Array.from({length:256},(_,i)=>({
    pitch:60+i%2,step:i>>1,length:1,velocity:91,
  }))}
  expect(unpack(pack(dense))).toEqual(dense)
  const full=pack(long)
  for (const change of [{events:'A'.repeat(2393)},{events:'!'},{count:NaN},{count:257},
      {controls:[]},{notes:[]},{extra:true},{events:btoa(String.fromCharCode(60,0,0,96,1,0,128))}])
    expect(()=>unpack({...full,...change})).toThrow()
  for (const change of [{voice:'drums'}, {controls:[]}, {controls:[bend(128,0)]},
      {controls:[expression(0,128)]}, {controls:[bend(0,8192)]}, {controls:[bend(0,-8193)]},
      {controls:[expression(2,1),bend(1,1)]},{controls:[bend(0,0),bend(0,0)]},
      {tempo:20,notes:Array.from({length:8},(_,i)=>({...long.notes[0],pitch:56+i}))}])
    expect(()=>validatePattern({...long,...change})).toThrow()
})

it('records held chords from the first attack, pedal release, repeated pitch, bend and expression',()=>{
  const take=new MidiTake(emptyPattern())
  const send=(step:number,...data:number[])=>take.receive(Uint8Array.from(data),10000+step*125)
  send(-10,224,0,64)
  send(-5,176,11,71)
  expect(take.started).toBe(false)
  send(0,144,60,82)
  send(.1,144,64,91)
  send(.2,176,64,127)
  send(1,128,60,0)
  send(1.1,144,64,0)
  send(1.9,144,60,101)
  send(2,224,0,70)
  send(2.1,224,127,127)
  send(3,176,64,0)
  expect(take.held).toEqual([60])
  const result=take.finish(10000+125*4)
  expect(result.notes.map(n=>[n.pitch,n.step,n.length,n.velocity])).toEqual([
    [60,0,2,82],[64,0,3,91],[60,2,2,101],
  ])
  expect(result.controls).toEqual([bend(0,0),expression(0,71),bend(2,8191)])
  expect(()=>take.finish(12000)).toThrow()
})

it('combines same-cell retriggers and clips held notes at the pattern end without mutating the original',()=>{
  const source=emptyPattern()
  const invalid=new MidiTake(source)
  const press=Uint8Array.of(144,60,99)
  invalid.receive(press,0)
  invalid.receive(Uint8Array.of(144,60,111),1)
  expect(invalid.joined).toBe(1)
  expect(invalid.finish(500).notes).toEqual([{pitch:60,step:0,length:4,velocity:111}])
  expect(source.notes).toEqual([])
  const valid=new MidiTake(source)
  valid.receive(press,0)
  valid.receive(Uint8Array.of(176,11,127),2500)
  expect(valid.finish(4000)).toEqual({...source,notes:[{pitch:60,step:0,length:16,velocity:99}]})
})

it('grows the single WASM arena by exact pages, reuses it and rejects an oversized voice',()=>{
  const module=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
  const {memory,_initialize,render}=new WebAssembly.Instance(module).exports as unknown as {
    memory:WebAssembly.Memory; _initialize():void
    render(voice:number,pitch:number,size:number,velocity:number):number
  }
  _initialize()
  const start=memory.buffer.byteLength
  const page=65536
  expect(start).toBeLessThanOrEqual(4*page)
  const request=(n:number)=>render(4,69,n,112)
  for (const n of [1,2399,24000,48000,96000,230400,5184000]) {
    expect(request(n)).toBe(start)
    expect(memory.buffer.byteLength).toBe(start+Math.ceil(n*4/page)*page)
  }
  const total=memory.buffer.byteLength
  expect(request(1)).toBe(start)
  expect(request(5184001)).toBe(0)
  expect(memory.buffer.byteLength).toBe(total)
})

it('keeps sub-step key-up and delayed MPE attacks on the sample clock under controllers',()=>{
  const neutral=[expression(0,127),bend(1,0)]
  for(const length of [1,16])for(const delay of [0,11]){
    const releaseTrim=length===1?6:96
    const note={pitch:60,velocity:82,length,step:0,releaseTrim,...(delay?{delay,
      mpe:[{at:1,slide:64,bend:500,pressure:40}]}:{})}
    const pattern={...emptyPattern(),tempo:123.7,notes:[note]}
    const dry=bank.renderPattern(pattern)
    const controlled=bank.renderPattern({...pattern,controls:neutral})
    expect(controlled.some(x=>x!==0)).toBe(true)
    expect(Buffer.from(controlled.buffer).equals(Buffer.from(dry.buffer))).toBe(true)
    expect(controlled.subarray(localStep(pattern,length-releaseTrim/120)).some(x=>x!==0)).toBe(false)
  }
})

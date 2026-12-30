import { expect, it, vi } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { atStep } from '../instruments/pattern'
import { addTake, blank, FRAME_LIMIT, PROJECT_LIMIT, RATE, validate } from '../session'
import { restoreSettings } from '../settings'
import { bars, divisions, gridFrame, nextGridFrame, type Grid } from '../shell/grid'
import { importCode, newCode, seal, unseal } from '../sync/private'
import { shortLimit, checkSource, quantize } from '../transcribe/analysis'
import { songNotes } from '../transcribe/song'
import { mixClicks } from './clock'
import { defaults, setMeter } from './preferences'
import { printed, printClick } from './print'
import { prepareClick } from './sounds'
import { validTempo, tapTempo } from './tempo'

it('accepts desktop tenths and rejects malformed input before partially restoring a session', () => {
  const doc = blank()
  for (const bpm of [undefined, null, true, '120', 19.9, 300.1, 142.33, NaN, Infinity]) {
    expect(validTempo(bpm)).toBe(false)
    expect(() => restoreSettings(doc, { version: 2, bank: [], tracks: [], tempo: bpm, click: true })).toThrow()
    expect(doc.click).toBeUndefined()
    if (typeof bpm === 'number') {
      expect(() => prepareClick(bpm)).toThrow(/tempo/)
      expect(() => validate({ ...doc, tempo: bpm }, new Map())).toThrow(/master/)
    }
  }
  for (let i=200; i<=3000; ++i) expect(validTempo(i / 10)).toBe(true)
})

it('taps with the desktop range including a zero clock origin, double taps and idle gaps', () => {
  const taps: number[] = []
  expect(tapTempo(taps,0)).toBeUndefined()
  expect(tapTempo(taps,100)).toBeUndefined()
  expect(tapTempo(taps,200)).toBe(300)
  expect(tapTempo(taps,4000)).toBeUndefined()
  expect(tapTempo(taps,7000)).toBe(20)
  expect(tapTempo(taps,11000)).toBeUndefined()
  for (let i=1; i<=10; i++) expect(tapTempo(taps,11000+i*437)).toBe(137.3)
  expect(taps).toHaveLength(7)
})

it('aligns beats, snap, bar labels, MIDI and monitor through half-sample ties at late seeks', () => {
  for (const [tempo,denominator] of [[20,1],[25.6,32],[49.9,2],[137.3,8],[281.6,32],[300,32]]) {
    const meter = { numerator:7, denominator }
    const grid:Grid={tempo,meter,snap:true,musical:true,division:'beat'}
    const plan = {...prepareClick(tempo,setMeter(defaults,7,denominator)),
      regular:Float32Array.of(.5), accent:Float32Array.of(1)}
    const beat = (k:number) => Math.round(k * RATE * 2400 / (Math.round(10 * tempo) * denominator))
    const last = Math.floor(FRAME_LIMIT / RATE * tempo * denominator / 240)
    for (let k=last-100; k<last; ++k) {
      const pos=beat(k)
      const block=new Float32Array(3)
      mixClicks(plan,pos-1,3,block)
      expect([...block]).toEqual([0,k%7===0 ? .5 : .25,0])
      expect(gridFrame(pos+2,grid)).toBe(pos)
      expect(nextGridFrame(pos-1,grid,1,false)).toBe(pos)
      expect(nextGridFrame(pos+1,grid,-1,false)).toBe(pos)
      expect(bars(pos,grid)).toBe([Math.floor(k/7)+1,k%7+1,'00'].join('.'))
      expect(bars(pos-1,grid).endsWith('.99')).toBe(true)
      if ((k*16)%denominator===0) expect(atStep(tempo,k*16/denominator)).toBe(pos)
    }
    for (const division of divisions) {
      const v={...grid,division}
      const p=gridFrame(45*RATE,v)
      expect(nextGridFrame(nextGridFrame(p,v,-1,false),v,1,false)).toBe(p)
    }
  }
})

it('round trips 7/8 tenth BPM through a sealed portable archive and protects clip edits on new prints', async () => {
  const samples=new Float32Array(24000)
  const state={doc:{...addTake(blank(),'a','Backing',0,samples.length),tempo:212.3,
    metronome:setMeter(defaults,7,8)},media:new Map([['a',[samples]]])}
  const signal=new AbortController().signal
  const first=await printClick(state,PROJECT_LIMIT,signal)
  const code=await importCode(newCode())
  const saved=await seal(await archiveAsync(first.doc,first.media),code)
  const restored=await unpack(await unseal(saved,code))
  expect(restored.doc.tempo).toBe(212.3)
  expect(restored.doc.metronome).toEqual(first.doc.metronome)
  const clip=printed(restored)!.clips[0]
  clip.groupId='retained'
  expect(printed(restored)).toBeUndefined()
  delete clip.groupId
  clip.locked=true
  expect(printed(restored)).toBeUndefined()
  const next=await printClick(restored,PROJECT_LIMIT,signal)
  expect(next.doc.tracks).toHaveLength(3)
  expect(next.doc.tracks[1].clips[0]).toEqual(clip)
  validate(next.doc,next.media)
})

it('keeps the original phone analysis budget and quantizes short and streamed transcriptions at tenths', () => {
  const note={pitch:63,start:0,end:.25,velocity:104,confidence:.9}
  expect(shortLimit(20)).toBe(921600)
  expect(()=>checkSource([new Float32Array(921601)],20)).toThrow(/19.2/)
  expect(quantize([note],RATE,218.7).pattern.tempo).toBe(218.7)
  const song=songNotes([note],FRAME_LIMIT,300).song
  expect(song.bars).toBe(2250)
  expect(song.tempos).toEqual([{tick:0,micros:200000}])
})

it('keeps the standalone worklet silent during handoff and continues at the returned frame', async () => {
  interface Node {
    port:{onmessage(e:{data:unknown}):void}
    process(i:never[],o:Float32Array[][]):boolean
  }
  let node!:Node
  const plan={...prepareClick(137.3),regular:Float32Array.of(.5),accent:Float32Array.of(1)}
  vi.stubGlobal('AudioWorkletProcessor',class{port={postMessage:vi.fn()}})
  vi.stubGlobal('registerProcessor',(_:string,ctor:new (options:object)=>Node)=>{
    node=new ctor({processorOptions:{plan,frames:0,timed:false}})
  })
  try {
    await import('./practice.worklet')
    const render=()=>{
      const result=new Float32Array(128)
      expect(node.process([],[[result]])).toBe(true)
      return result
    }
    expect(render()[0]).toBe(.5)
    node.port.onmessage({data:{type:'transport',follow:true}})
    for(let i=0;i<200;++i) expect(render().some(Boolean)).toBe(false)
    node.port.onmessage({data:{type:'transport',follow:false,frame:atStep(137.3,4)-10}})
    expect(render()[10]).toBe(.25)
  } finally {vi.unstubAllGlobals()}
})

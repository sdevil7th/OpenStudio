import { readFileSync } from 'node:fs'
import { expect,it } from 'vitest'
import { addTake,blank,diskCopy,edit,end,type Media } from '../session'
import { mixdown } from '../mix'
import { groups } from '../groups'
import { ChannelPages } from './channelPages'
import { levels,LiveMix } from './liveMix'
import { PAGE_FRAMES,PageReader } from './reader'
import { projectFrame } from './range'

const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
function setup() {
  const size=PAGE_FRAMES*2+40
  const pcm=[Float32Array.from({length:size},(_,i)=>i%23/31-.25),new Float32Array(size).fill(-.125)]
  const memory:Media=new Map([['sound',pcm]])
  const media:Media=new Map([['sound',diskCopy(pcm)]])
  let doc=addTake(blank(),'sound','Dry',0,size)
  doc=edit(doc,doc.tracks[0].clips[0].id,'split',2321)
  doc=addTake(doc,'sound','FX',133,size-160)
  doc.tracks[1].clips[0].offset=9
  doc.tracks[0].volume=.63
  doc.tracks[0].pan=.13
  doc.tracks[0].automation=[{frame:0,gain:.25},{frame:10070,gain:.8}]
  doc.tracks[0].panLine=[{frame:0,gain:.81},{frame:30910,gain:-.5}]
  doc.tracks[1].bus=0
  doc.tracks[1].phase=true
  doc.tracks[1].pan=-.32
  doc.tracks[1].clips[0].level={span:size-160,fadeIn:60,fadeOut:133,skip:0,gain:1.5,muted:false}
  doc.buses=groups(doc)
  doc.buses[0].pan=.22
  doc.buses[0].gain=.76
  doc.master=.84
  return {doc,media,memory}
}

it.each(['stereo','mono','zero','solo','loop'])('matches offline stereo across disk pages, frame offsets and static %s routing',async mode=>{
  const state=setup(),{doc,memory}=state
  if (mode==='mono') doc.masterMono=true
  if (mode==='zero') doc.master=0
  if (mode==='solo') doc.tracks[0].soloed=true
  const loop=mode==='loop'?{from:95,to:13793}:undefined
  const start=loop?13200:79
  const stop=start+PAGE_FRAMES+111
  const expected=mixdown(wasm,doc,memory)
  const mixer=new ChannelPages(wasm,state)
  const live=new LiveMix(levels(doc),loop)
  const sent=[await mixer.page(start,stop,loop)]
  sent.push(await mixer.page(start+PAGE_FRAMES,stop,loop))
  const pages=structuredClone(sent,{transfer:sent.flatMap(p=>[p.left.buffer,p.right.buffer])})
  const reader=new PageReader(pages,{postMessage(){}},live)
  let error=0
  const left=new Float32Array(131),right=new Float32Array(131)
  for (let at=start;at<stop;at+=131) {
    const n=Math.min(stop-at,131)
    expect(reader.render(at,left,right,n)).toBe(true)
    for (let i=0;i<n;i++) {
      const index=projectFrame(loop,at+i)
      error=Math.max(error,Math.abs(left[i]-expected[0][index]),Math.abs(right[i]-expected[1][index]))
    }
    if (n<131) expect(left.slice(n).every(x=>x===0)).toBe(true)
  }
  expect(error).toBeLessThan(0.000001)
})
it('responds to new controls on already prefetched silent pages and reports pre-limiter peaks',async()=>{
  const state=setup(),{doc}=state
  doc.masterMuted=true
  doc.tracks[0].muted=true
  doc.buses![0].muted=true
  const page=await new ChannelPages(wasm,state).page(0,end(doc))
  const live=new LiveMix(levels(doc))
  const reader=new PageReader([page],{postMessage(){}},live)
  const left=new Float32Array(256),right=new Float32Array(256)
  expect(reader.render(0,left,right,256)).toBe(true)
  expect(live.peaks.every(x=>x===0)).toBe(true)
  doc.masterMuted=false
  doc.buses![0].muted=false
  expect(live.change(levels(doc).gains)).toBe(true)
  expect(live.change(new Float32Array(8).fill(NaN))).toBe(false)
  expect(live.change(new Float32Array(5))).toBe(false)
  expect(reader.render(256,left,right,256)).toBe(true)
  expect(live.peaks[0]).toBe(0)
  expect(live.peaks[1]).toBeGreaterThan(0)
  expect(live.peaks[1]).toEqual(live.peaks[2])
  expect(live.peaks[1]).toEqual(live.peaks[6])
  expect(left[255]).toBeCloseTo(mixdown(wasm,doc,state.memory)[0][511],6)
})
it('admits up to 32 strips with two transferable stores and rejects a missing channel',async()=>{
  const state=setup()
  for(let i=2;i<32;i++) state.doc=addTake(state.doc,'sound','Cloned',0,1200)
  const page=await new ChannelPages(wasm,state).page(0,1200)
  expect(page.channels!.left.length).toBe(32*1200)
  const live=new LiveMix(levels(state.doc))
  const control={postMessage(){}}
  const reader=new PageReader([page],control,live)
  const left=new Float32Array(512),right=new Float32Array(512)
  expect(reader.render(0,left,right,512)).toBe(true)
  expect(live.peaks.at(-1)).toBeGreaterThan(1)
  expect(Math.max(...left)).toBe(1)
  expect(()=>new PageReader([{...page,channels:undefined}],control,live)).toThrow(/prefill/)
  expect(()=>new PageReader([page],control)).toThrow(/prefill/)
})

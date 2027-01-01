import { readFileSync } from 'node:fs'
import { expect,it } from 'vitest'
import { archiveAsync,unpack } from './archive'
import { addTake,blank,diskCopy,validate, type Media, type Session } from './session'
import { groupMix,groups,routeTrack } from './groups'
import { captureMix,checkSnapshots,recallMix } from './mixSnapshots'
import { channelSample,clean, type Send } from './channels'
import { LiveMix,levels } from './stream/liveMix'
import { ChannelPages } from './stream/channelPages'
import { MasterMeter,extraReadings } from './stream/masterMeter'
import { PageMixer } from './stream/render'
import { PAGE_FRAMES } from './stream/reader'
import { mixdown } from './mix'
import { extras,restoreSettings } from './settings'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const frames=PAGE_FRAMES+2500
const audio=[new Float32Array(frames).fill(.375), new Float32Array(frames).fill(-.125)]
const resident:Media=new Map([['fixture',audio]])
const media:Media=new Map([['fixture',diskCopy(audio)]])
const send:Send={bus:1,pre:false,muted:false,gain:.5}
function song() {
  const doc=addTake(blank(),'fixture','Take',0,frames)
  doc.buses=groups(doc)
  doc.buses[1].gain=.5
  doc.tracks[0].sends=[{...send}]
  return doc
}
it('keeps the main and each group export separate with pre and post taps, solo and mute',()=>{
  const doc=song(), t=doc.tracks[0]
  const left=(d:Session)=>mixdown(wasm,d,resident)[0][106]
  expect(left(doc)).toBe(.375*1.25)
  expect(left(groupMix(doc,1))).toBe(.375*.25)
  expect(()=>routeTrack(doc,t,1)).toThrow(/send/)
  t.volume=.5
  t.automation=[{frame:0,gain:.5}]
  expect(left(groupMix(doc,1))).toBe(.375/16)
  t.sends![0].pre=true
  t.pan=1
  t.volume=0
  expect(left(doc)).toBe(.375*.25)
  expect(left(groupMix(doc,1))).toBe(left(doc))
  const other=addTake(doc,'fixture','Solo',1200,200)
  other.tracks[1].soloed=true
  expect(left(other)).toBe(0)
  t.muted=true
  expect(left(doc)).toBe(0)
  t.muted=false
  doc.buses![1].muted=true
  expect(left(doc)).toBe(0)
})
it('the stereo matrix collapses mono and retains a dry path with no delay',()=>{
  expect(channelSample(.6,-.2,0,0,1)).toBeCloseTo(.2)
  expect(channelSample(.6,-.2,2,0,1)).toBe(1)
  expect(channelSample(.6,-.2,1,1,0)).toBe(.6)
  expect(channelSample(.2,.2,1,1,1)).toBeGreaterThan(.2)
  expect(channelSample(.2,.2,1,1,1)).toBe(-channelSample(-.2,-.2,1,1,1))
})
it.each([true,false])('live and export paths agree across page and clip boundaries including mono=%s',async masterMono=>{
  const doc=song()
  doc.masterMono=masterMono
  const t=doc.tracks[0]
  t.phase=true
  t.volume=.33
  t.pan=.2
  t.bus=3
  t.sends=[send,{...send,bus:2,pre:true,gain:.2},{...send,bus:0,muted:true}]
  t.inserts={...clean,width:1.8,drive:.6,mix:.85}
  t.automation=[{frame:0,gain:.2},{frame:frames-1,gain:.55}]
  t.panLine=[{frame:0,gain:-.22},{frame:frames-1,gain:.16}]
  t.clips[0].level={gain:.87,muted:false,skip:0,span:frames,fadeIn:frames-200,fadeOut:100,fadeInShape:2}
  const stream=new ChannelPages(wasm,{doc,media})
  const live=new LiveMix(levels(doc))
  const disk=new PageMixer(wasm,{doc,media})
  const expected=mixdown(wasm,doc,resident)
  let max=0
  for(let at=0;at<frames;at+=PAGE_FRAMES) {
    const src=await stream.page(at,frames)
    const size=src.left.length
    const l=new Float32Array(size),r=new Float32Array(size)
    live.render(src.channels!,size,0,l,r,0,size,at)
    const page=await disk.page(at,frames)
    for(let i=0;i<size;i++) max=Math.max(max,
      Math.abs(l[i]-expected[0][at+i]),Math.abs(r[i]-expected[1][at+i]),
      Math.abs(page.left[i]-l[i]),Math.abs(page.right[i]-r[i]))
  }
  expect(max).toBeLessThan(2e-6)
  expect(live.peaks[1]).toBe(0)
  expect(live.peaks[2]).toBeGreaterThan(0)
  expect(live.peaks[3]).toBeGreaterThan(0)
  t.inserts.bypass=true
  t.sends[0]={...send,muted:true}
  expect(live.change(levels(doc).gains)).toBe(true)
  const first=await stream.page(0,frames)
  const l=new Float32Array(512), r=new Float32Array(512)
  live.render(first.channels!,first.left.length,0,l,r,0,512,0)
  expect(l[511]).toBeCloseTo(mixdown(wasm,doc,resident)[0][511],6)
})
it('recovers inserts and sends from snapshots and ZIP, rejecting duplicate routes and corrupt controls',async()=>{
  const doc=song(), t=doc.tracks[0]
  t.inserts={...clean,drive:.4}
  const saved=captureMix(doc,'Dirt')
  const restored=await unpack(await archiveAsync(saved,media))
  const mixed=restored.doc
  expect(mixed.tracks[0].inserts).toEqual(t.inserts)
  expect(mixed.tracks[0].sends).toEqual(t.sends)
  mixed.tracks[0].sends=undefined
  mixed.tracks[0].inserts=undefined
  const recalled=recallMix(mixed,mixed.snapshots![0])
  expect(recalled.tracks[0].inserts).toEqual(t.inserts)
  expect(recalled.tracks[0].sends).toEqual(t.sends)
  for(const bad of [{sends:[send,send]},{sends:[{...send,bus:4}]},{sends:[{...send,pre:null}]},
    {inserts:{...clean,width:2.1}},{inserts:{...clean,bypass:1}},{inserts:{...clean,drive:NaN}}]){
    const next=structuredClone(doc)
    Object.assign(next.tracks[0],bad)
    expect(()=>validate(next,media)).toThrow()
    const data=structuredClone(extras(doc)!)
    Object.assign(data.tracks[0],bad)
    expect(()=>restoreSettings(structuredClone(mixed),data)).toThrow()
    const snapshots=structuredClone(saved.snapshots!)
    Object.assign(snapshots[0].tracks[0],bad)
    expect(()=>checkSnapshots(snapshots)).toThrow()
  }
})
it('captures L/R RMS, phase correlation, and counts overs once per frame over a rolling 300 ms',()=>{
  const meter=new MasterMeter(), packet=new Float32Array(extraReadings)
  for(let i=0;i<960*15;i++) meter.read(.25,-.5)
  meter.publish(packet)
  expect([...packet]).toEqual([.25,.5,.25,.5,-1,.5,0])
  meter.read(-2,1.5)
  meter.publish(packet)
  expect([...packet]).toEqual([2,1.5,.25,.5,-1,2,1])
  for(let i=0;i<960*16;i++) meter.read(0,0)
  meter.publish(packet)
  expect([...packet]).toEqual([0,0,0,0,0,2,1])
})

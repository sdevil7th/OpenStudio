import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveAsync, unpack } from './archive'
import { captureMix, checkSnapshots, recallMix } from './mixSnapshots'
import { extras, restoreSettings } from './settings'
import { groupMix, groupPath, mainOutput, routeGroup, routeTrack, signalPath } from './groups'
import { addTake, blank, diskCopy, validate, type Media, type Session } from './session'
import { mixdown } from './mix'
import { LiveMix, levels } from './stream/liveMix'
import { PageMixer } from './stream/render'
import { ChannelPages } from './stream/channelPages'
import { PAGE_FRAMES } from './stream/reader'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const n=PAGE_FRAMES+513
const stereo=[new Float32Array(n).fill(.5),new Float32Array(n).fill(-.25)]
const memory:Media=new Map([['src',stereo]])
const media:Media=new Map([['src',diskCopy(stereo)]])
const sample=(doc:Session)=>mixdown(wasm,doc,memory).map(p=>p[10])

function song() {
  const initial=addTake(blank(),'src','Take',0,n)
  const doc=routeGroup(routeGroup(routeTrack(initial,initial.tracks[0],3),3,0),0,2)
  doc.buses![3].gain=.5
  doc.buses![0].pan=.25
  doc.buses![2].gain=.5
  doc.buses![2].pan=-.5
  doc.tracks[0].volume=.5
  doc.tracks[0].sends=[{bus:0,pre:true,gain:.25,pan:-.5,phase:true,muted:false}]
  return doc
}

it('adds converging paths just once through arbitrary group order and isolates each subtree',()=>{
  const doc=song()
  expect(groupPath(doc,3).mask).toBe(13)
  expect(sample(groupMix(doc,3))).toEqual([.046875,-.015625])
  expect(sample(doc)).toEqual([0,-.0078125])
  for(const i of [0,2]) expect(sample(groupMix(doc,i))).toEqual(sample(doc))
  doc.buses![3].soloed=true
  expect(sample(doc)).toEqual([.046875,-.015625])
  doc.buses![2].soloed=true
  expect(sample(doc)).toEqual([0,-.0078125])
  doc.tracks[0].mainOff=true
  expect(sample(doc)).toEqual([-.046875,.0078125])
  doc.buses![0].muted=true
  expect(sample(doc)).toEqual([0,0])
})

it('guards feedback even in unused groups and hidden snapshots, and validates optional send data',()=>{
  const doc=song()
  expect(()=>routeGroup(doc,2,3)).toThrow(/feedback/)
  expect(()=>routeGroup(doc,1,1)).toThrow(/feedback/)
  const corrupt=structuredClone(doc)
  corrupt.buses![2].output=0
  expect(()=>validate(corrupt,media)).toThrow(/feedback/)
  const settings=extras(doc)!
  expect(()=>restoreSettings(doc,{...settings,buses:corrupt.buses})).toThrow(/feedback/)
  const snap=captureMix(doc,'Mix').snapshots![0]
  expect(()=>checkSnapshots([{...snap,buses:corrupt.buses}])).toThrow(/feedback/)
  for(const patch of [{pan:NaN},{pan:-1.01},{pan:null},{phase:0},{dummy:1}]){
    const bad=structuredClone(doc)
    Object.assign(bad.tracks[0].sends![0],patch)
    expect(()=>validate(bad,media)).toThrow(/send/)
    const next=structuredClone(snap)
    Object.assign(next.tracks[0].sends![0],patch)
    expect(()=>checkSnapshots([next])).toThrow(/send/)
  }
})

it('round-trips main-off and group solo for direct and ungrouped channels and retains the independent snapshot',async()=>{
  const doc=addTake(song(),'src','Direct',0,n)
  doc.buses![0].soloed=true
  doc.tracks[0].mainOff=true
  expect(mainOutput(doc,doc.tracks[0])).toEqual({volume:.125,muted:true})
  expect(mainOutput(doc,doc.tracks[1])).toEqual({volume:1,muted:true})
  const restored=(await unpack(await archiveAsync(captureMix(doc,'Submix'),media))).doc
  expect(restored.buses).toEqual(doc.buses)
  expect(restored.tracks).toEqual(doc.tracks)
  const changed=routeGroup(restored,3,1)
  changed.tracks[0]={...changed.tracks[0],sends:undefined,mainOff:false}
  expect(sample(recallMix(changed,restored.snapshots![0]))).toEqual(sample(doc))
  const direct=addTake(blank(),'src','Mute main',0,n)
  direct.tracks[0].mainOff=true
  const saved=(await unpack(await archiveAsync(direct,media))).doc.tracks[0]
  expect(saved.mainOff).toBe(true)
  expect(saved.muted).toBe(false)
})

it.each([true,false])('live, streamed and RAM rendering agree after a mid-page seek with pre=%s',async pre=>{
  const doc=song()
  const track=doc.tracks[0]
  track.sends![0].pre=pre
  track.inserts={width:1.22,drive:.18,bypass:false,mix:.65}
  track.pan=.25
  track.automation=[{frame:23,gain:.5},{frame:n,gain:.88}]
  track.panLine=[{frame:12,gain:-.5},{frame:n,gain:.98}]
  const live=new LiveMix(levels(doc))
  const stream=new ChannelPages(wasm,{doc,media})
  const disk=new PageMixer(wasm,{doc,media})
  const start=PAGE_FRAMES-131
  const src=await stream.page(start,n)
  const total=n-start
  const l=new Float32Array(total),r=new Float32Array(total)
  live.render(src.channels!,total,0,l,r,0,total,start)
  const expected=mixdown(wasm,doc,memory)
  const page=await disk.page(start,n)
  for(const [i,plane] of [l,r].entries()) {
    expect(i?page.right:page.left).toEqual(expected[i].slice(start))
    expect(plane.every((v,k)=>Math.abs(expected[i][start+k]-v)<1e-6)).toBe(true)
  }
  expect(live.peaks[1]).toEqual(live.peaks[3])
  expect(live.peaks[2]).toEqual(0)
  expect(live.peaks[4]).toBeGreaterThan(0)
  doc.buses![3].soloed=true
  expect(live.change(levels(doc).gains)).toBe(true)
  live.render(src.channels!,total,0,l,r,0,total,start)
  expect(l[total-1]).toBeCloseTo(sampleAtEnd(doc),6)
  expect(signalPath(doc,track,false,track.sends![0]).gain).toBe(0)
})
function sampleAtEnd(doc:Session){ return mixdown(wasm,doc,memory)[0][n-1] }

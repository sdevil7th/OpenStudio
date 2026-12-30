import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {addTake,blank,diskCopy,validate,type Media} from './session'
import {groups,groupMix} from './groups'
import {archiveAsync,unpack} from './archive'
import {extras,restoreSettings} from './settings'
import {captureMix,recallMix} from './mixSnapshots'
import {editTime} from './shell/timeSelection'
import {mixdown,valueAt} from './mix'
import {ChannelPages} from './stream/channelPages'
import {levels, LiveMix} from './stream/liveMix'
import {PageMixer} from './stream/render'
import {destinations,editLane,laneData} from './sendAutomation'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const n=24001,pcm=[new Float32Array(n).fill(.5)]
const memory:Media=new Map([['x',pcm]])
const media:Media=new Map([['x',diskCopy(pcm)]])
function example(pre=true) {
  const doc=addTake(blank(),'x','Keys',0,n)
  doc.buses=groups(doc)
  const t=doc.tracks[0]
  t.sends=[{bus:2,pre,gain:.5,muted:false},{bus:0,pre:false,gain:1,muted:false}]
  t.mainOff=true
  t.volume=.5
  t.automation=[{frame:10,gain:.5}]
  Object.assign(t,editLane(t,'automation',[{frame:0,gain:0},{frame:n-1,gain:1}],2))
  Object.assign(t,editLane(t,'panLine',[{frame:0,gain:-1},{frame:n-1,gain:1}],2))
  return doc
}

it.each([true,false])('send points multiply the chosen tap independently across a seek, pre=%s',async pre=>{
  const doc=example(pre)
  const isolated=groupMix(doc,2)
  const [l,r]=mixdown(wasm,isolated,memory)
  const full=pre?.25:.0625
  expect(l[6000]).toBeCloseTo(full/4)
  expect(r[6000]).toBeCloseTo(full/8)
  expect(l[n-1]).toBe(0)
  expect(r[n-1]).toBeCloseTo(full)
  const audible=mixdown(wasm,doc,memory)
  const live=new LiveMix(levels(doc))
  const src=await new ChannelPages(wasm,{doc,media}).page(6789,12222)
  const page=await new PageMixer(wasm,{doc,media}).page(6789,12222)
  const count=src.left.length
  const left=new Float32Array(count),right=new Float32Array(count)
  live.render(src.channels!,count,0,left,right,0,count,6789)
  for(const [i,samples] of [left,right].entries()){
    expect(samples.every((v,k)=>Math.abs(v-audible[i][6789+k])<1e-6)).toBe(true)
    expect(i===0?page.left:page.right).toEqual(audible[i].slice(6789,12222))
  }
  expect(live.touch({track:0,bus:3,lane:'automation',value:0})).toBe(false)
  expect(live.touch({track:0,bus:2,lane:'automation',value:0})).toBe(true)
  live.render(src.channels!,count,0,left,right,0,count,6789)
  expect(left[count-1]).toBe(.125)
  doc.tracks[0].bypassAutomation=true
  expect(mixdown(wasm,groupMix(doc,2),memory)[0][0]).toBe(pre?.25:.125)
})

it('binds curves to the destination across snapshot changes, disconnection, ZIP recall and ripple edits',async()=>{
  const original=example()
  const snapshot=captureMix(original,'Routed')
  const track=snapshot.tracks[0]
  const edited=editLane(track,'panLine',[{frame:44,gain:.7}],2)
  const changed={...snapshot,tracks:[{...track,...edited,sends:undefined}]}
  expect(destinations(changed.tracks[0],true)[0].label).toContain('inactive')
  const restored=(await unpack(await archiveAsync(changed,media))).doc
  const routed=recallMix(restored,restored.snapshots![0])
  const t=routed.tracks[0]
  expect(laneData(t,'panLine',2)).toEqual([{frame:44,gain:.7}])
  expect(laneData(t,'panLine',0)).toBeUndefined()
  const shifted=editTime({doc:routed,media},{from:120,to:5100},'remove').next.doc.tracks[0]
  expect(valueAt(laneData(shifted,'automation',2)!,120)).toBeCloseTo(5100/(n-1))
  expect(valueAt(laneData(shifted,'automation',2)!,119)).toBeCloseTo(119/(n-1))
  const clearPan={...t,...editLane(t,'panLine',[],2)}
  expect(editLane(clearPan,'automation',[],2).sendLines).toBeUndefined()
})
it('refuses damaged points, unknown fields, duplicate and out-of-range banks at load time',()=>{
  const doc=example(), data=extras(doc)!
  const good=doc.tracks[0].sendLines![0]
  for(const bad of [[],[good,good],[{bus:0}],[{...good,bus:4}],[{...good,panLine:null}],
    [{...good,automation:[{frame:2,gain:-1}]}],[{...good,panLine:[{frame:-1,gain:0}]}],
    [{...good,extra:1}],[{...good,automation:Array(129).fill({frame:0,gain:1})}]]) {
    const corrupt=structuredClone(doc)
    Object.assign(corrupt.tracks[0],{sendLines:bad})
    expect(()=>validate(corrupt,media)).toThrow(/send automation/)
    const settings=structuredClone(data)
    Object.assign(settings.tracks[0],{sendLines:bad})
    expect(()=>restoreSettings(doc,settings)).toThrow(/send automation/)
  }
})

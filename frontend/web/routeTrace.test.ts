import { readFileSync } from 'node:fs'
import { expect,it } from 'vitest'
import { addTake,blank,type Session } from './session'
import { routeGroup,routeTrack } from './groups'
import { routeBatch } from './groupBatch'
import { levels,LiveMix } from './stream/liveMix'
import { mixdown } from './mix'
import { traceRoute } from './routeTrace'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const size=1024

function fixture(){
  const initial=addTake(blank(),'impulse','Test',0,size)
  const doc=routeGroup(routeGroup(routeTrack(initial,initial.tracks[0],3),3,1),1,2)
  const [track]=doc.tracks
  doc.master=.75
  doc.buses![1].pan=.5
  doc.buses![2].gain=.5
  track.volume=.7
  track.pan=-.45
  track.phase=true
  track.sends=[{bus:0,gain:.25,pre:true,pan:-.35,phase:true,muted:false}]
  track.automation=[{frame:0,gain:0},{frame:size,gain:.75}]
  track.panLine=[{frame:0,gain:-1},{frame:size,gain:.75}]
  track.sendLines=[{bus:0,automation:[{frame:0,gain:1},{frame:700,gain:0}],panLine:[{frame:0,gain:.5}]}]
  return doc
}

function contribution(doc:Session,frame:number){
  const [track]=doc.tracks
  const main=traceRoute(doc,track,frame)
  const send=traceRoute(doc,track,frame,track.sends![0])
  expect(main.via).toEqual([3,1,2])
  expect(send.via).toEqual([0])
  expect(main.automated).toBe(!track.bypassAutomation)
  expect(send.automated).toBe(!track.bypassAutomation)
  return [main.left+send.left,main.right+send.right]
}

it.each(['pre','post','bypass','mono'])('traces %s lane gains at cursor against live and offline asymmetric impulses',mode=>{
  const doc=fixture()
  const [track]=doc.tracks
  track.sends![0].pre=mode!=='post'
  track.bypassAutomation=mode==='bypass'
  doc.masterMono=mode==='mono'
  const left=new Float32Array(size),right=new Float32Array(size)
  const targets=[0,221,512,700,900]
  for(const frame of targets){left[frame]=.75;right[frame]=-.375}
  const mix=mixdown(wasm,doc,new Map([['impulse',[left,right]]]))
  const live=new LiveMix(levels(doc))
  const output=[new Float32Array(size),new Float32Array(size)]
  live.render({left,right},size,0,output[0],output[1],0,size,0)
  for(const frame of targets){
    const [l,r]=contribution(doc,frame)
    const expected=[left[frame]*l,right[frame]*r]
    for(const i of [0,1]){
      const value=doc.masterMono?(expected[0]+expected[1])/2:expected[i]
      expect(mix[i][frame]).toBeCloseTo(value,6)
      expect(output[i][frame]).toBeCloseTo(value,6)
    }
  }
})

it('accounts for hidden main, pre-fader bypass, nested mute/solo and opposed balances',()=>{
  const doc=fixture()
  const [track]=doc.tracks
  const send=track.sends![0]
  const main=()=>traceRoute(doc,track,0)
  const aux=()=>traceRoute(doc,track,0,send)
  expect(main().blocks).toEqual(['Track automation at zero'])
  track.mainOff=true
  track.volume=0
  doc.buses![2].soloed=true
  doc.buses![1].muted=true
  expect(main().blocks).toEqual(['Main output off','Track level at zero','Track automation at zero','Group 2 muted'])
  expect(aux().blocks).toEqual(['Outside soloed groups'])
  doc.buses![0].soloed=true
  expect(aux().blocks).toEqual([])
  expect(aux().left).toBeGreaterThan(0)
  expect(traceRoute(doc,track,900,send).blocks).toEqual(['Send automation at zero'])
  send.pan=1
  doc.buses![0].pan=-1
  expect(aux().blocks).toEqual(['Opposing balances cut both sides'])
  send.muted=true
  track.muted=true
  doc.masterMuted=true
  expect(aux().blocks).toEqual(['Send muted','Track muted','Master muted'])
})

it('rejects stale route objects and feedback and retains dormant send lanes through removal',()=>{
  const doc=fixture()
  const [track]=doc.tracks
  const selection=new Set([track.id])
  const removed=routeBatch(doc,selection,0,'remove')
  expect(()=>traceRoute(removed,track,512)).toThrow(/current/)
  expect(()=>traceRoute(removed,removed.tracks[0],512,track.sends![0])).toThrow(/current/)
  const restored=routeBatch(removed,selection,0,'post')
  const [channel]=restored.tracks
  expect(traceRoute(restored,channel,700,channel.sends![0]).blocks).toEqual(['Send automation at zero'])
  doc.buses![2].output=3
  expect(()=>traceRoute(doc,track,512)).toThrow(/feedback/)
})

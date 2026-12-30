import {expect,it} from 'vitest'
import {blank,addTake} from '../session'
import {groups,routeGroup,routeTrack} from '../groups'
import {levels,LiveMix} from '../stream/liveMix'
import {configure,outputs,pairCount,type PatchBay} from './routing'
import {ClockRecorder,importClock,meanTempo} from './capture'

const patch:PatchBay={tracks:new Map(),groups:[0,0,0,0],click:0,sink:''}
function fixture(){
  const doc=addTake(addTake(blank(),'a','A',0,1000),'b','B',0,1000)
  doc.buses=groups(doc)
  return routeGroup(routeTrack(doc,doc.tracks[0],1),1,0)
}
function render(audio:PatchBay){
  const doc=fixture()
  const split=outputs(doc,{audio:{...audio,tracks:new Map([[doc.tracks[1].id,audio.tracks.get('B')??0]])}},4)
  const mix=new LiveMix({...levels(doc),split})
  const output=Array.from({length:split.count},()=>new Float32Array(5))
  const left=Float32Array.of(.5,.25,.125,.125,.125,.25)
  const right=left.map(v=>-v)
  mix.render({left,right},3,0,output[0],output[1],1,3,0,output)
  return output.map(c=>Array.from(c))
}

it('uses the nearest routed bus and sends a second track to a separate stereo pair without bleed',()=>{
  const planes=render({...patch,groups:[1,2,0,0],tracks:new Map([['B',1]])})
  expect(planes[0]).toEqual([0,0,0,0,0])
  expect(planes[2]).toEqual([0,.125,.125,.25,0])
  expect(planes[5].slice(1,4)).toEqual([-.5,-.25,-.125])
})

it('sums independent cue copies while keeping only the requested track on main',()=>{
  const planes=render({...patch,groups:[-1,0,0,0],tracks:new Map([['B',1]])})
  expect(planes[0]).toEqual([0,.5,.25,.125,0])
  expect(planes[2]).toEqual([0,.625,.375,.375,0])
})

it('rejects unavailable pairs and mixed audio on an external-only instrument channel',()=>{
  const doc=fixture()
  expect(()=>outputs(doc,{audio:{...patch,click:-2}},2)).toThrow(/pair/)
  expect(()=>outputs(doc,{audio:{...patch,sink:'old'}},2)).toThrow(/device changed/)
  const midi={clock:'off' as const,offset:0,port:{name:'Test',send(){},close(){},clear(){}},
    tracks:new Map([[doc.tracks[0].id,{channel:1,program:0,transpose:0,externalOnly:true}]])}
  expect(()=>outputs(doc,{midi},1)).toThrow(/audio clips/)
})

it('configures discrete destination channels and restores the original layout',()=>{
  const destination={maxChannelCount:9,channelCount:2,channelInterpretation:'speakers'}
  const ctx={destination} as unknown as AudioContext
  expect(pairCount(ctx)).toBe(4)
  expect(()=>configure(ctx,10)).toThrow(/Output channels/)
  const restore=configure(ctx,6)
  expect(destination).toMatchObject({channelCount:6,channelInterpretation:'discrete'})
  restore()
  expect(destination).toMatchObject({channelCount:2,channelInterpretation:'speakers'})
})

it('captures complete clock intervals, maps a tempo change and restores the existing tempo at the end',()=>{
  const input=new ClockRecorder(1)
  expect(input.receive(144,5)).toBeUndefined()
  input.receive(250,10)
  for(let i=0;i<=48;i++) input.receive(248,10+Math.min(24,i)*25+Math.max(0,i-24)*20)
  const {take,done}=input.receive(252,1100)!
  expect(done).toBe(true)
  expect(take).toEqual({beats:2,ms:[600,1080]})
  expect(meanTempo(take)).toBe(111.1)
  const session=blank()
  const plan=importClock(session,100,take,'map')
  expect(plan.doc.tempoMarkers?.map(m=>[m.frame,m.tempo])).toEqual([[100,100],[28900,125],[51940,120]])
  expect(session.tempoMarkers).toBeUndefined()
  expect(()=>importClock(plan.doc,0,take,'map')).toThrow(/marker already/)
  expect(importClock(session,0,take,'mean').doc.tempoMarkers?.[0].tempo).toBe(111.1)
})

it('rejects broken timing and keeps partial intervals out of the map',()=>{
  const input=new ClockRecorder(4)
  for(let i=0;i<96;i++) input.receive(248,20*i)
  expect(input.receive(252,1920)?.take.ms).toEqual([])
  input.receive(251,2200)
  input.receive(248,2220)
  expect(()=>input.receive(248,2800)).toThrow(/interrupted/)
  expect(()=>importClock(blank(),0,{beats:1,ms:[0]},'map')).toThrow()
})

it('routes nonadjacent pins, folds mono, retains main level and rejects missing outputs',()=>{
  const doc=fixture()
  const a={left:6,right:3,main:true,db:-6}
  const b={left:4,right:4,main:false,db:0}
  const pins=new Map([['group:1',a],['track:'+doc.tracks[1].id,b]])
  const split=outputs(doc,{audio:{...patch,pins}},3)
  const mix=new LiveMix({...levels(doc),split})
  const output=Array.from({length:split.count},()=>new Float32Array(1))
  mix.render({left:Float32Array.of(.5,.25),right:Float32Array.of(-.25,.75)},1,0,output[0],output[1],0,1,0,output)
  const values=output.map(v=>v[0])
  expect(values.slice(0,2)).toEqual([.5,-.25])
  expect(values[2]).toBeCloseTo(-.25*10**(-6/20))
  expect(values[3]).toBe(.5)
  expect(values[4]).toBe(0)
  expect(values[5]).toBeCloseTo(.5*10**(-6/20))
  expect(()=>outputs(doc,{audio:{...patch,pins}},2)).toThrow(/channels/)
  for(const bad of [{left:1},{left:0,right:0},{db:1},{db:NaN},{right:-1}]) {
    pins.set('group:1',{...a,...bad})
    expect(()=>outputs(doc,{audio:{...patch,pins}},3)).toThrow()
  }
})

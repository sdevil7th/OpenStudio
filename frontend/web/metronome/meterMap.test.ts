import { expect,it } from 'vitest'
import { archiveAsync,desktopArrangement,unpack } from '../archive'
import { blank,addTake,validate,FRAME_LIMIT,PROJECT_LIMIT,readFrames } from '../session'
import { extras,restoreSettings } from '../settings'
import { editTime } from '../shell/timeSelection'
import { bars,divisions,gridFrame,mappedLines,nextGridFrame,type Grid } from '../shell/grid'
import { barStart,barCount,meterMap,meterAt,resizeMeter } from './meterMap'
import { tempoMap,frameAt } from './tempoMap'
import { defaults } from './preferences'
import { prepareClick } from './sounds'
import { mixClicks } from './clock'
import { printClick } from './print'

const changes=[
  {frame:36000,id:'odd',numerator:7,denominator:8,accents:[true,false,true,false,true,false,false]},
  {frame:120000,id:'waltz',numerator:3,denominator:4,accents:[true,false,false]},
]
function clock(tempo=120,signatures=changes,tempos:{id:string;frame:number;tempo:number}[]=[]) {
  const map=tempoMap(tempo,tempos)
  const grid:Grid={tempo,map,meters:meterMap(map,defaults,signatures),meter:defaults,division:'beat',snap:true,musical:true}
  return grid
}
it('starts a fresh downbeat at a partial bar and reaches the next exact bar without skipping a number',()=>{
  const g=clock()
  expect([0,35999,36000,48000,108000,120000,192000].map(f=>bars(f,g))).toEqual([
    '1.1.00','1.2.49','2.1.00','2.2.00','2.7.00','3.1.00','4.1.00'])
  expect(nextGridFrame(36000,g,-1,false)).toBe(24000)
  expect(nextGridFrame(36000,g,-1,true)).toBe(0)
  expect(nextGridFrame(24000,g,1,false)).toBe(36000)
  expect(nextGridFrame(36000,g,1,true)).toBe(120000)
  expect(nextGridFrame(120000,g,-1,true)).toBe(36000)
  expect(gridFrame(30000,g)).toBe(36000)
  expect(gridFrame(29999,g)).toBe(24000)
  expect(gridFrame(20000,{...g,division:'bar'})).toBe(36000)
  const lines=mappedLines(g.map!,'beat',defaults,160,0,800,g.meters)
  expect(lines.labels.slice(0,4)).toEqual([{bar:1,x:0},{bar:2,x:120},{bar:3,x:400},{bar:4,x:640}])
})

it('matches mixed tempo and meter boundaries at late fractional tempos and all snap divisions',()=>{
  for(const denominator of [1,2,4,8,16,32]) {
    const point=FRAME_LIMIT-500000
    const g=clock(131.7,[{...changes[0],denominator,frame:point}],
      [{id:'double',frame:point,tempo:183.1},{id:'slow',frame:point+23731,tempo:71.3}])
    const m=meterAt(g.meters!,point)
    expect(bars(point,g)).toBe(m.bar+'.1.00')
    expect(barCount(g.map!,g.meters!,point)).toBe(m.bar-1)
    for(const division of divisions) {
      const view={...g,division}
      expect(gridFrame(point,view)).toBe(point)
      const before=nextGridFrame(point,view,-1,false)
      expect(before).toBeLessThan(point)
      expect(nextGridFrame(before,view,1,false)).toBe(point)
      const after=nextGridFrame(point,view,1,false)
      if(after<FRAME_LIMIT) {
        expect(nextGridFrame(after,view,-1,false)).toBe(point)
        expect(gridFrame(after,view)).toBe(after)
      }
    }
    const beat=frameAt(g.map!,m.units+m.beat)
    expect(nextGridFrame(point,g,1,false)).toBe(beat)
    expect(bars(beat,g)).toBe(m.bar+'.2.00')
    const exact=clock(131.7,[{...changes[0],frame:barStart(g.map!,g.meters!,3)}])
    expect(exact.meters![1].bar).toBe(3)
  }
})

it('cuts the previous click on a downbeat, then observes the new accents after arbitrary seeks and loop wraps',()=>{
  const p={...prepareClick(120,defaults,[],changes),volume:1,regular:Float32Array.of(.25),accent:Float32Array.of(1)}
  const plane=new Float32Array(120004)
  mixClicks(p,0,plane.length,plane)
  expect([0,24000,36000,48000,60000,72000,84000,96000,108000,120000].map(i=>plane[i]))
    .toEqual([1,.25,1,.25,1,.25,1,.25,.25,1])
  expect(plane.reduce((a,b)=>a+Number(!!b),0)).toBe(10)
  const loop={from:35998,to:36003}
  const out=new Float32Array(12)
  mixClicks(p,36001,out.length,out,undefined,loop)
  expect([...out]).toEqual([0,0,0,0,1,0,0,0,0,1,0,0])
  const near=prepareClick(120,defaults,[],[{...changes[0],frame:24001}])
  const two=new Float32Array(3)
  mixClicks({...near,volume:1,regular:Float32Array.of(.25,.1,.1),accent:Float32Array.of(1)},24000,3,two)
  expect([...two]).toEqual([.25,1,0])
})

it('prints four mapped bars on an empty timeline and matches the monitor click at each splice',async()=>{
  const doc={...blank(),meterMarkers:changes}
  const printed=await printClick({doc,media:new Map()},PROJECT_LIMIT,new AbortController().signal)
  const c=printed.doc.tracks[0].clips[0]
  expect(c.length).toBe(264000)
  const plan=prepareClick(120,defaults,undefined,changes)
  for(const start of [0,35996,60000,119996,192000]) {
    const out=new Float32Array(512)
    mixClicks(plan,start,out.length,out)
    const [plane]=await readFrames(printed.media.get(c.asset)!,start,out.length)
    expect(plane).toEqual(out)
  }
})

it('round trips accents and frames, keeps desktop starting meter, and validates imported settings',async()=>{
  const doc={...addTake(blank(),'asset','Music',0,500),meterMarkers:changes}
  const media=new Map([['asset',[new Float32Array(500)]]])
  const result=await unpack(await archiveAsync(doc,media))
  expect(result.doc.meterMarkers).toEqual(changes)
  const data=Buffer.from(await (await desktopArrangement(doc,media)).arrayBuffer())
  const start=30+data.readUInt16LE(26)+data.readUInt16LE(28)
  const project=JSON.parse(data.toString('utf8',start,start+data.readUInt32LE(18)))
  expect(project.timeSignature).toEqual({numerator:4,denominator:4})
  const settings=extras(doc)
  for(const invalid of [null,{},[...changes].reverse(),Array(257).fill(changes[0]),
    ...[{id:'odd'},{frame:36000},{frame:0},{frame:FRAME_LIMIT},{denominator:3},{numerator:33},
      {accents:[false,false,false]},{accents:[true,false,1]},{accents:[true]},{extra:true}]
        .map(patch=>[changes[0],{...changes[1],...patch}])]) {
    expect(()=>restoreSettings(doc,{...settings,meterMarkers:invalid})).toThrow(/signature/)
    expect(()=>validate({...doc,meterMarkers:invalid as typeof changes},media)).toThrow(/signature/)
  }
  expect(resizeMeter(changes[0],3,8).accents).toEqual([true,false,true])
})

it('keeps the prevailing signature and accents after rippling across changes or deleting the opening',()=>{
  const doc={...addTake(blank(),'asset','Song',0,144000),meterMarkers:changes}
  const media=new Map([['asset',[new Float32Array(144000)]]])
  const edit=(from:number,to:number,insert=false)=>editTime({doc,media},{from,to},insert?'insert':'remove').next.doc
  expect(edit(0,48000).metronome).toMatchObject({numerator:7,denominator:8,accents:changes[0].accents})
  expect(edit(0,48000).meterMarkers).toEqual([{...changes[1],frame:72000}])
  expect(edit(1000,120000).meterMarkers).toEqual([{...changes[1],frame:1000}])
  expect(edit(36000,60000,true).meterMarkers?.map(m=>m.frame)).toEqual([60000,144000])
})

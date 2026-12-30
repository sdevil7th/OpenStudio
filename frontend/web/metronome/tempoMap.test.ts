import { expect, it } from 'vitest'
import { mixClicks } from './clock'
import { defaults, setMeter } from './preferences'
import { prepareClick } from './sounds'
import { printClick } from './print'
import { PROJECT_LIMIT, readFrames } from '../session'
import { editTime } from '../shell/timeSelection'
import { bars, divisions, gridFrame, mappedLines, nextGridFrame, type Grid } from '../shell/grid'
import { desktopArrangement, archiveAsync, unpack } from '../archive'
import { blank, addTake, FRAME_LIMIT, RATE, validate } from '../session'
import { extras, restoreSettings } from '../settings'
import { frameAt, QUARTER, tempoMap, tempoAt, unitsAt } from './tempoMap'

const markers=[{frame:RATE*.75,id:'slower',tempo:60},{frame:RATE*2.25,id:'quicker',tempo:137.3}]

it('keeps fractional beats through mid-beat changes and reverses the conversion without drift',()=>{
  const map=tempoMap(120,markers)
  expect(tempoAt(map,35999)).toBe(120)
  expect(tempoAt(map,36000)).toBe(60)
  expect(unitsAt(map,36000)).toBe(1.5*QUARTER)
  expect(frameAt(map,2*QUARTER)).toBe(60000)
  expect(frameAt(map,3*QUARTER)).toBe(108000)
  for(const frame of [0,36000,59999,108001,FRAME_LIMIT]) expect(frameAt(map,unitsAt(map,frame))).toBe(frame)
})
it('preserves the settings extension in an editable ZIP and rejects malformed maps before opening',async()=>{
  const doc={...addTake(blank(),'src','Source',0,200),tempoMarkers:markers}
  const media=new Map([['src',[new Float32Array(200)]]])
  const result=await unpack(await archiveAsync(doc,media))
  expect(result.doc.tempoMarkers).toEqual(markers)
  const settings=extras(doc)
  for(const bad of [null,{},[markers[1],markers[0]],Array(257).fill(markers[0]),
    ...[{id:'slower'},{frame:36000},{frame:.5},{frame:FRAME_LIMIT},{tempo:9},{tempo:120.05},
      {tempo:Infinity},{tempo:'120'},{tempo:null},{extra:true}].map(patch=>[markers[0],{...markers[1],...patch}])]) {
    expect(()=>restoreSettings(doc,{...settings,tempoMarkers:bad})).toThrow(/tempo/)
    expect(()=>validate({...doc,tempoMarkers:bad as typeof markers},media)).toThrow(/tempo/)
  }
  expect(()=>restoreSettings(doc,{version:1,tracks:[],tempoMarkers:markers})).toThrow()
})

it('aligns clicks, keyboard moves, bars and sub-grid snapping across odd meters and half-sample ties',()=>{
  for(const denominator of [1,2,4,8,16,32]) {
    const changes=[...markers,{id:'half',frame:910127,tempo:25.6},{id:'last',frame:45201200,tempo:281.6}]
    const meter=setMeter(defaults,7,denominator)
    const map=tempoMap(120,changes)
    const grid:Grid={map,meter,tempo:120,division:'beat',snap:true,musical:true}
    const click={...prepareClick(120,meter,changes),accent:Float32Array.of(1),regular:Float32Array.of(.5)}
    const interval=4*QUARTER/denominator
    for(const m of [...changes,{frame:FRAME_LIMIT-RATE*50}]) {
      const first=Math.ceil(unitsAt(map,m.frame)/interval)
      for(let i=first;i<first+4;i++) {
        const at=frameAt(map,interval*i)
        const output=new Float32Array(3)
        mixClicks(click,at-1,3,output)
        expect([...output]).toEqual([0,i%7===0?.5:.25,0])
        expect(gridFrame(at-3,grid)).toBe(at)
        expect(nextGridFrame(at-1,grid,1,false)).toBe(at)
        expect(nextGridFrame(at+1,grid,-1,false)).toBe(at)
        expect(bars(at-1,grid).endsWith('.99')).toBe(true)
        expect(bars(at,grid)).toBe([Math.floor(i/7)+1,i%7+1,'00'].join('.'))
      }
      for (const division of divisions) {
        const g={...grid,division}
        const n=nextGridFrame(m.frame,g,1,false)
        if(n<FRAME_LIMIT) expect(gridFrame(n,g)).toBe(n)
      }
    }
    for(const scale of [.04,1,80,640]) {
      const lines=mappedLines(map,'beat',meter,scale,0,1400)
      expect(lines.labels.length).toBeLessThan(30)
      for (const label of lines.labels)
        expect(frameAt(map,(label.bar-1)*interval*7)).toBe(Math.round(label.x*RATE/scale))
    }
  }
})
it('preserves tails through mid-hit changes, block edges, loop wraps and printing from zero',async()=>{
  const changes=[{id:'start',frame:0,tempo:120},{id:'tiny',frame:1,tempo:60},...markers]
  const doc={...blank(),tempoMarkers:changes}
  const rendered=await printClick({doc,media:new Map()},PROJECT_LIMIT,new AbortController().signal)
  const track=rendered.doc.tracks[0].clips[0]
  expect(track.length).toBe(frameAt(tempoMap(120,changes),16*QUARTER))
  const [pcm]=await readFrames(rendered.media.get(track.asset)!,0,track.length)
  const plan=prepareClick(120,defaults,changes)
  const out=new Float32Array(137)
  for(let i=0;i<track.length;i+=65537) {
    const n=Math.min(out.length,track.length-i)
    out.fill(0)
    mixClicks(plan,i,n,out)
    expect(out.slice(0,n)).toEqual(pcm.slice(i,i+n))
  }
  const loop={from:1,to:48002}
  out.fill(0)
  mixClicks(plan,loop.to-10,out.length,out,undefined,loop)
  expect(out.slice(10)).toEqual(pcm.slice(1,128))
  expect(out.slice(10).some(Boolean)).toBe(true)
})
it('ripples the active BPM and exports the desktop marker fields in seconds',async()=>{
  const doc={...addTake(blank(),'clip','Song',0,4*RATE),tempoMarkers:markers}
  const media=new Map([['clip',[new Float32Array(4*RATE)]]])
  const span={from:RATE/2,to:2*RATE}
  const removed=editTime({doc,media},span,'remove').next.doc
  expect(removed.tempoMarkers?.map(m=>[m.frame,m.tempo])).toEqual([[RATE/2,60],[RATE*.75,137.3]])
  const inserted=editTime({doc,media},span,'insert').next.doc
  expect(inserted.tempoMarkers?.map(m=>m.frame)).toEqual([RATE*2.25,RATE*3.75])
  const bytes=Buffer.from(await (await desktopArrangement(doc,media)).arrayBuffer())
  const start=30+bytes.readUInt16LE(26)+bytes.readUInt16LE(28)
  const project=JSON.parse(bytes.toString('utf8',start,start+bytes.readUInt32LE(18)))
  expect(project.tempoMarkers).toEqual(markers.map(({id,frame,tempo})=>({id,time:frame/RATE,tempo})))
})

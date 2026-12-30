import { expect, it } from 'vitest'
import { addTake, blank, type Media, RATE } from '../session'
import { emptyBank } from '../instruments/padSchema'
import { initial, resolveKeys, loadKeys } from './shortcuts'
import { applyClipTool, toolFrame } from './clipTool'
import type { Grid } from './grid'

const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},division:'beat',snap:true,musical:false}
function fixture() {
  const media:Media=new Map([['dry',[new Float32Array(1000)]]])
  let doc=blank()
  for(const name of ['A','B','C'])doc=addTake(doc,'dry',name,0,1000)
  const clips=doc.tracks.map(t=>t.clips[0])
  return {state:{doc,media},clips,ids:new Set(clips.slice(0,2).map(c=>c.id)),rows:doc.tracks.map(t=>t.id)}
}
const counts=(s:ReturnType<typeof fixture>['state'])=>s.doc.tracks.map(t=>t.clips.length)

it('uses real desktop profile identities for the V B X and Cubase tools',()=>{
  const ids=['tools.selectTool','tools.splitTool','tools.muteTool']
  const normal=resolveKeys(ids,initial,'macos')
  const cubase=resolveKeys(ids,{...initial,profile:'cubase'},'windows')
  expect(['v','b','x'].map(key=>normal.match({key}))).toEqual(ids)
  expect(['1','3','7'].map(key=>cubase.match({key}))).toEqual(ids)
  expect(cubase.match({key:'b'})).toBeUndefined()
})

it('leaves a saved user binding ahead of newly introduced tool defaults',()=>{
  const saved=loadKeys({getItem:()=>JSON.stringify({profile:'openstudio',changes:{openstudio:{'transport.metronome':'B'}}})})
  const keys=resolveKeys(['tools.splitTool','transport.metronome'],saved,'windows')
  expect(keys.match({key:'b'})).toBe('transport.metronome')
  expect(keys.display('tools.splitTool')).toBe('')
  expect(keys.warnings).toContainEqual({id:'tools.splitTool',key:'B',owner:'transport.metronome'})
})

it('uses the same rounded pointer frame for the guide and the cut with or without grid bypass',()=>{
  expect(toolFrame(33,80,grid,false)).toBe(RATE/2)
  expect(toolFrame(33,80,grid,true)).toBe(19800)
  expect(toolFrame(33,80,{...grid,snap:false},false)).toBe(19800)
})

it('splits only intersecting targets and gives explicit track focus precedence over earlier selected clips',()=>{
  const {state,clips,ids,rows}=fixture()
  const click=(index:number,tracks?:string[])=>applyClipTool(state,'split',clips[index],251,grid,ids,tracks)
  expect(counts(click(0))).toEqual([2,2,1])
  expect(counts(click(2))).toEqual([1,1,2])
  expect(counts(click(1,[rows[1],rows[2]]))).toEqual([1,2,2])
  expect(counts(click(0,[rows[1],rows[2]]))).toEqual([2,1,1])
  expect(click(1,[rows[1]]).doc.tracks[1].clips[1]).toMatchObject({start:251,length:749,offset:251})
  clips[1].start=251
  expect(counts(click(0))).toEqual([2,1,1])
  expect(()=>click(1)).toThrow(/inside/)
  expect(counts(state)).toEqual([1,1,1])
})

it('toggles only the directly hit clip even with linked and multiple selections',()=>{
  const {state,clips,ids}=fixture()
  clips[0].groupId=clips[1].groupId='pair'
  const muted=applyClipTool(state,'mute',clips[1],0,grid,ids)
  expect(muted.doc.tracks.map(t=>!!t.clips[0].level?.muted)).toEqual([false,true,false])
  expect(applyClipTool(muted,'mute',muted.doc.tracks[1].clips[0],0,grid,ids).doc.tracks[1].clips[0].level?.muted).toBe(false)
  expect(()=>applyClipTool(muted,'mute',clips[1],0,grid,ids)).toThrow(/changed/)
  expect(clips[1].level?.muted).toBeFalsy()
})

it('refuses locked or protected hits, preserves unrelated protected rows and fails pinned splits atomically',()=>{
  const {state,clips,ids,rows}=fixture()
  clips[1].locked=true
  clips[0].asset='print'
  state.media.set('print',[new Float32Array(1000)])
  state.doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:rows[0]}
  for(const tool of ['split','mute'] as const) {
    expect(()=>applyClipTool(state,tool,clips[0],120,grid,ids)).toThrow(/locked/)
    expect(()=>applyClipTool(state,tool,clips[1],120,grid,ids)).toThrow(/Unlock/)
  }
  expect(counts(applyClipTool(state,'split',clips[2],120,grid,ids,rows))).toEqual([1,1,2])
  delete clips[1].locked
  state.doc.pads=emptyBank()
  state.doc.pads[0]={id:clips[1].id,shift:0,gain:1,loop:false}
  expect(()=>applyClipTool(state,'split',clips[2],120,grid,ids,rows)).toThrow(/reassign pad/)
  expect(counts(state)).toEqual([1,1,1])
})

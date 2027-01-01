import { expect, it } from 'vitest'
import { CUSTOM_ACTION_STEP_IDS } from '../../src/utils/customActions'
import { addTake, blank, RATE } from '../session'
import { labels, problem, readTools, sequence, steps } from './actions'
import type { Grid } from './grid'

const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},division:'beat',snap:false,musical:false}
function fixture() {
  const doc=addTake(addTake(blank(),'pcm','Top',100,RATE),'pcm','Bottom',900,RATE)
  const state={doc,media:new Map([['pcm',[new Float32Array(RATE)]]])}
  const [a,b]=doc.tracks.map(t=>t.clips[0].id)
  const act=(...commands:string[])=>sequence(state,new Set([a]),{id:'abc',name:'Test',steps:commands},1000,grid,{from:500,to:2400})
  return {state,act,a,b}
}

it('shares the desktop sequence boundary and never runs arbitrary or nested actions',()=>{
  expect(new Set(steps)).toEqual(CUSTOM_ACTION_STEP_IDS)
  expect(Object.keys(labels)).toHaveLength(steps.length)
  for (const id of ['custom.other','file.open','transport.record','edit.delete','__proto__',''])
    expect(problem({name:'Test',steps:[id]})).toBeTruthy()
  expect(problem({name:'Test',steps:Array(33).fill('edit.duplicateClips')})).toBeTruthy()
  const tools=readTools({getItem:()=>JSON.stringify({actions:[{id:'one',name:'Older',steps:['unknown']}],toolbar:['view.help','view.help',1]})})
  expect(tools.toolbar).toEqual(['view.help'])
  expect(problem(tools.actions[0])).toBeTruthy()
})
it('keeps the original and clipboard intact on a middle-step failure',()=>{
  const {state,act}=fixture()
  const before=structuredClone(state)
  expect(()=>act('edit.duplicateClips','edit.nudgeLeftFine')).toThrow(/Step 2.*overlap/)
  expect(()=>act('edit.duplicateClips','edit.splitAtCursor')).toThrow(/Step 2/)
  expect(state).toEqual(before)
  const result=act('edit.duplicateClips','edit.muteClips','edit.nudgeRightFine')
  const copy=result.state.doc.tracks[0].clips[1]
  expect(copy.start).toBe(100+RATE+480)
  expect(copy.level?.muted).toBe(true)
  expect(result.ids).toEqual([copy.id])
})
it('limits selection splits to the intended track, preserves source offsets and rejects locked selections',()=>{
  const {state,act}=fixture()
  const result=act('edit.splitAtSelection','edit.muteSelectedClips')
  expect(result.state.doc.tracks[1].clips).toEqual(state.doc.tracks[1].clips)
  expect(result.state.doc.tracks[0].clips[1]).toMatchObject({offset:400,start:500,length:1900,level:{muted:true}})
  state.doc.tracks[0].clips[0].locked=true
  expect(()=>act('edit.quantizeToGrid')).toThrow(/Unlock/)
})

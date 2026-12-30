import { expect, it } from 'vitest'
import { MOUSE_BEHAVIOR_PROFILE_OPTIONS } from '../../src/utils/mouseBehaviorProfiles'
import { addTake, blank, type Media } from '../session'
import { dragSelection, gestureGuide, pointerProfile, readMouse } from './pointer'
import type { Grid } from './grid'

it('loads each desktop map independently and ignores unknown or inaccessible preferences',()=>{
  expect(MOUSE_BEHAVIOR_PROFILE_OPTIONS).toHaveLength(19)
  for(const {value} of MOUSE_BEHAVIOR_PROFILE_OPTIONS) {
    expect(readMouse({getItem:()=>value})).toEqual({id:value,bindings:{}})
    for(const device of ['macos','windows','linux'] as const) {
      expect(gestureGuide(pointerProfile(value,device)).length).toBeGreaterThan(0)
    }
  }
  expect(readMouse({getItem:()=> 'unknown'}).id).toBe('openstudio')
  expect(readMouse({getItem:()=>{throw Error('blocked')}}).id).toBe('openstudio')
})

it('uses physical modifiers, recognises AltGraph, and switches copy and wheel actions',()=>{
  const pc=pointerProfile('openstudio','windows')
  const mac=pointerProfile('openstudio','macos')
  expect(pc.drag({ctrlKey:true})).toBe('copy')
  expect(pc.drag({ctrlKey:true,shiftKey:true})).toBe('slip')
  expect(mac.drag({metaKey:true,shiftKey:true})).toBe('slip')
  expect(gestureGuide(pc)).toContainEqual(['Ctrl + Shift + drag','Slip audio inside fixed clip edges'])
  expect(mac.drag({metaKey:true})).toBe('copy')
  expect(pc.drag({altKey:true})).toBe('bypass_snap')
  expect(pc.trim({ctrlKey:true})).toBe('fine')
  expect(pc.extend({shiftKey:true})).toBe(true)
  expect(pc.extend({ctrlKey:true,getModifierState:m=>m==='AltGraph'})).toBe(false)
  expect(pc.wheel({ctrlKey:true,deltaY:100})).toMatchObject({target:'timeline',operation:'zoom'})
  expect(mac.wheel({metaKey:true,deltaY:100})).toMatchObject({target:'timeline',operation:'zoom'})
  expect(pc.wheel({altKey:true,deltaY:100})).toMatchObject({target:'track-height',operation:'resize'})
  const pt=pointerProfile('pro_tools','windows')
  expect(pt.drag({altKey:true})).toBe('copy')
  expect(pt.wheel({altKey:true,deltaY:100})).toMatchObject({target:'timeline',operation:'zoom'})
})

it('drags linked clips on their own channels and preserves the original on invalid drops',()=>{
  const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},snap:false,musical:false,division:'beat'}
  const doc=addTake(addTake(blank(),'a','One',0,100),'b','Two',50,100)
  const media:Media=new Map(['a','b'].map(key=>[key,[new Float32Array(100)]]))
  const [first,second]=doc.tracks.map(t=>t.clips[0])
  first.groupId=second.groupId='pair'
  function drag(delta:number,copy=false,linked=true) {
    return dragSelection({doc,media},new Set([second.id]),second.id,delta,copy,linked,grid)
  }
  expect(drag(300).state.doc.tracks.map(t=>t.clips[0].start)).toEqual([300,350])
  expect(drag(300,false,false).state.doc.tracks.map(t=>t.clips[0].start)).toEqual([0,350])
  const clips=drag(300,true).state.doc.tracks.map(t=>t.clips[1])
  expect(clips.map(c=>c.start)).toEqual([300,350])
  expect(clips[0].groupId).toBe(clips[1].groupId)
  expect(clips[0].groupId).not.toBe('pair')
  expect(()=>drag(10,true)).toThrow(/overlap/i)
  expect(()=>drag(-10)).toThrow()
  first.locked=true
  expect(()=>drag(90)).toThrow(/unlock/i)
  expect(()=>drag(300,true)).toThrow(/unlock/i)
  expect([first.start,second.start]).toEqual([0,50])
})

it('round trips exact wheel overrides without taking over pinch, the sidebar or horizontal pan',async()=>{
  const {parseMouse,mouseValue}=await import('./wheelBindings')
  const choice=parseMouse(mouseValue({id:'pro_tools',bindings:{plain:'zoom',primaryShift:'height',alt:'waveform'}}))
  for(const platform of ['macos','windows','linux'] as const){
    const profile=pointerProfile(choice.id,platform,choice.bindings)
    expect(profile.wheel({deltaY:100}).ruleId).toBe('custom.plain')
    expect(profile.wheel({deltaX:40,deltaY:12}).ruleId).toBe('trackpad.pan')
    expect(profile.wheel({openStudioPinch:true,ctrlKey:true,deltaY:7}).ruleId).toBe('trackpad.pinch')
    expect(profile.wheel({deltaY:100},'sidebar')).toEqual(pointerProfile(choice.id,platform).wheel({deltaY:100},'sidebar'))
    expect(profile.wheel({deltaY:100,altKey:true}).target).toBe('waveform-amplitude')
    expect(profile.wheel({deltaY:100,altKey:true},'ruler').ruleId).not.toBe('custom.alt')
    const primary=platform==='macos'?{metaKey:true}:{ctrlKey:true}
    expect(profile.wheel({...primary,shiftKey:true,deltaY:100}).target).toBe('track-height')
    expect(profile.wheel({...primary,shiftKey:true,altKey:true,deltaY:100}).ruleId).not.toBe('custom.primaryShift')
  }
  expect(parseMouse('{"version":1,"id":"pro_tools","bindings":{"alt":"constructor","__proto__":"zoom","shift":"horizontal"}}'))
    .toEqual({id:'pro_tools',bindings:{shift:'horizontal'}})
  expect(parseMouse('{"version":2,"id":"pro_tools","bindings":{}}')).toEqual({id:'openstudio',bindings:{}})
  expect(mouseValue({id:'pro_tools',bindings:{}})).toBe('pro_tools')
})

it('moves or copies a vertical block with exact timing, unique copy groups and all-or-nothing destinations',()=>{
  const media:Media=new Map([['a',[new Float32Array(100)]],['b',[new Float32Array(100)]]])
  const doc=addTake(addTake(blank(),'a','A',31,100),'b','B',43,100)
  const [a,b]=doc.tracks
  const track={...b,id:'third',clips:[]}
  doc.tracks.push(track)
  const c=a.clips[0], d=b.clips[0]
  c.groupId=d.groupId='together'
  const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},division:'beat',snap:true,musical:true}
  const drag=(delta:number,rows:number,copy=false)=>dragSelection({doc,media},new Set([d.id]),d.id,delta,copy,true,grid,rows)
  const moved=drag(0,1)
  expect(moved.state.doc.tracks.map(t=>t.clips)).toEqual([[],[c],[d]])
  expect(moved.state.doc.tracks[0].id).toBe(a.id)
  expect(drag(96,1).state.doc.tracks[2].clips[0]).toMatchObject({id:d.id,start:139})
  expect(()=>drag(0,1,true)).toThrow(/overlaps/)
  expect(()=>drag(0,2)).toThrow(/every selected/)
  expect(()=>drag(0,-1)).toThrow(/every selected/)
  expect(()=>drag(-50,1)).toThrow(/timeline/)
  const copy=drag(150,1,true)
  const x=copy.state.doc.tracks[1].clips[1],y=copy.state.doc.tracks[2].clips[0]
  expect(x.groupId).toBeTruthy()
  expect(x.groupId).toBe(y.groupId)
  expect(x.groupId).not.toBe(c.groupId)
  expect(x.id).not.toBe(c.id)
  expect(y.start-x.start).toBe(12)
  expect(doc.tracks.map(t=>t.clips.length)).toEqual([1,1,0])
  c.locked=true
  expect(()=>drag(0,1)).toThrow(/Unlock/)
})

it('creates one fresh track per selected source only on an explicit new-track drop',()=>{
  const media:Media=new Map([['a',[new Float32Array(100)]],['b',[new Float32Array(100)]]])
  const doc=addTake(addTake(blank(),'a','A',31,100),'b','B',43,100)
  const [a,b]=doc.tracks
  const c=a.clips[0],d=b.clips[0]
  const other={...c,id:'stay',start:300}
  a.clips.push(other)
  a.pan=.25
  c.groupId=d.groupId='pair'
  doc.tracks.splice(1,0,{...b,id:'empty',clips:[]})
  const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},division:'beat',snap:true,musical:true}
  const drop=(copy=false,delta=0)=>dragSelection({doc,media},new Set([d.id]),d.id,delta,copy,true,grid,'new')
  const moved=drop()
  for(const [id,source] of media) expect(moved.state.media.get(id)).toBe(source)
  expect(moved.state.doc.tracks.map(t=>t.clips)).toEqual([[other],[],[],[c],[d]])
  expect(moved.state.doc.tracks[3]).toMatchObject({pan:.25,clips:[{start:31,id:c.id}]})
  expect(moved.state.doc.tracks[3].id).not.toBe(a.id)
  expect(moved.ids).toEqual([c.id,d.id])
  const copied=drop(true,75)
  expect(copied.state.doc.tracks.map(t=>t.clips.length)).toEqual([2,0,1,1,1])
  const [first,last]=copied.state.doc.tracks.slice(-2).map(t=>t.clips[0])
  expect([first.start,last.start]).toEqual([106,118])
  expect(first.id).not.toBe(c.id)
  expect(first.groupId).toBe(last.groupId)
  expect(first.groupId).not.toBe('pair')
  expect(copied.state.media.get('b')).toBe(media.get('b'))
  expect(()=>drop(false,-32)).toThrow(/timeline/)
  c.locked=true
  expect(()=>drop()).toThrow(/Unlock/)
  delete c.locked
  while(doc.tracks.length<31) doc.tracks.push({...a,id:'track'+doc.tracks.length,clips:[]})
  for(const copy of [true,false]) expect(()=>drop(copy)).toThrow(/32-track/)
  expect(doc.tracks[0].clips).toEqual([c,other])
  expect(doc.tracks[2].clips).toEqual([d])
})

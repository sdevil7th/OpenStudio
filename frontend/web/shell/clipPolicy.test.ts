import { expect, it } from 'vitest'
import { archive, unpack } from '../archive'
import { extras, restoreSettings } from '../settings'
import { addTake, blank, edit, validate, type Media } from '../session'
import { reverseAudio } from '../clipAudio'
import { levelFor, partners, setLevel } from '../clipLevel'
import { editTime } from './timeSelection'
import { copyClips, editClips, pasteClips } from './selection'
import { members, pickMembers, protectLocked, setClipOption } from './clipPolicy'
import type { Grid } from './grid'

const grid:Grid={tempo:120,meter:{numerator:4,denominator:4},division:'beat',snap:false,musical:false}
function fixture() {
  const media:Media = new Map([['source',[new Float32Array(1000)]]])
  const a=addTake(blank(),'source','Rain',100,900)
  const doc=addTake(addTake(a,'source','Roof',700,800),'source','Field',2000,200)
  const [one,two,three]=doc.tracks.map(t=>t.clips[0].id)
  const ids=new Set([one,two])
  const group=setClipOption(doc,ids,'group')
  const frozen=setClipOption(group,ids,'lock')
  return {doc,group,frozen,ids,media,one,two,three}
}
it('selects a group as a unit without stealing the active member or unrelated tracks',()=>{
  const {one,two,three,group}=fixture()
  expect(pickMembers(group,[],two,false,true)).toEqual([two,one])
  expect(pickMembers(group,[three],two,true,true)).toEqual([two,one,three])
  expect(pickMembers(group,[three,two],one,true,true)).toEqual([three])
  expect(members(group,[one],false).map(c=>c.id)).toEqual([one])
  expect(pickMembers(group,[],one,true,false)).toEqual([one])
})
it('retains locks and edit groups across a real archive and validates slot identity before restore',async()=>{
  const {doc,group,frozen,media,ids}=fixture()
  const round=await unpack(archive(frozen,media))
  expect(round.doc.tracks).toEqual(frozen.tracks)
  const data=structuredClone(extras(frozen)!)
  data.tracks[0].edits![0]!.id='wrong'
  const before=structuredClone(doc)
  expect(()=>restoreSettings(doc,data)).toThrow()
  expect(doc).toEqual(before)
  const unlocked=setClipOption(frozen,ids,'unlock')
  expect(unlocked).toEqual(group)
  expect(setClipOption(unlocked,ids,'ungroup')).toEqual(doc)
  expect(extras(doc)).toBeUndefined()
})
it('checks locks at the command boundary without preventing independent mix changes or additions',()=>{
  const {frozen,group,media,one,two,three,ids}=fixture()
  const state={doc:frozen,media}
  expect(()=>protectLocked(frozen,group)).toThrow(/Unlock/)
  expect(()=>protectLocked(frozen,group,ids)).not.toThrow()
  expect(()=>protectLocked(frozen,{...frozen,tracks:group.tracks.slice(1)},ids)).toThrow(/Unlock/)
  expect(()=>protectLocked(frozen,edit(group,two,'move',20),ids)).toThrow(/Unlock/)
  const next=editClips(state,new Set([three]),'later',0,grid)
  expect(()=>protectLocked(frozen,next.state.doc)).not.toThrow()
  expect(()=>protectLocked(frozen,{...frozen,tracks:frozen.tracks.map(t=>({...t,volume:.4})).reverse()})).not.toThrow()
  expect(()=>editClips(state,new Set([one,three]),'delete',0,grid)).toThrow(/Unlock/)
  expect(()=>edit(frozen,one,'trim-start',200)).toThrow(/Unlock/)
  expect(()=>setClipOption(frozen,ids,'ungroup')).toThrow(/Unlock/)
})
it('rejects protected time edits atomically while permitting copies and independent ranges',()=>{
  const {frozen,media}=fixture()
  const state={doc:frozen,media}
  for(const action of ['cut','split','clear','remove','insert'] as const)
    expect(()=>editTime(state,{from:150,to:400},action)).toThrow(/Unlock/)
  expect(editTime(state,{from:0,to:500},'copy').clipboard?.rows.length).toBe(1)
  expect(editTime(state,{from:2000,to:2100},'clear').next.doc.tracks[2].clips[0].start).toBe(2100)
})
it('gives partial copies independent unlocked identities and each complete paste a fresh group',()=>{
  const {frozen,media,ids,one}=fixture()
  const state={doc:frozen,media}
  const source=copyClips(state,ids)
  const first=pasteClips(state,source,3000,false)
  const second=pasteClips(first.state,source,5000,false)
  const [original,a,b]=second.state.doc.tracks[0].clips
  expect(new Set([original.groupId,a.groupId,b.groupId]).size).toBe(3)
  expect(a.groupId).toBeTruthy()
  expect(a.locked).toBeUndefined()
  expect(members(second.state.doc,[b.id],true).length).toBe(2)
  const single=pasteClips(state,copyClips(state,new Set([one])),0,true)
  expect(single.state.doc.tracks.at(-1)!.clips[0].groupId).toBeUndefined()
})
it('protects crossfade partners, isolated prints and desktop references',async()=>{
  const {doc,frozen,media,ids}=fixture()
  const [a,b]=frozen.tracks.map(t=>t.clips[0])
  expect(partners(frozen,a)).toEqual([])
  expect(()=>setLevel(frozen,a,'rename',levelFor(a))).toThrow(/Unlock/)
  await expect(reverseAudio({doc:frozen,media},b.id,100000)).rejects.toThrow(/Unlock/)
  const desktop={...doc,desktop:{version:1 as const,trackId:doc.tracks[0].id,projectHash:'a'.repeat(64)}}
  expect(()=>setClipOption(desktop,ids,'lock')).toThrow(/desktop print/)
  for (const malformed of [{locked:1},{groupId:''},{groupId:'bad key'}]) {
    const bad=structuredClone(doc)
    Object.assign(bad.tracks[0].clips[0],malformed)
    expect(()=>validate(bad,media)).toThrow(/group or lock/)
  }
})

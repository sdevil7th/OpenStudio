import { expect, it } from 'vitest'
import { archive, unpack } from '../archive'
import { rampAt } from '../clipLevel'
import { valueAt } from '../mix'
import { addTake, blank, validate, type Media } from '../session'
import { extras, restoreSettings } from '../settings'
import { makeMarker, regionSpan, saveEditRange } from './markers'
import { pasteClips } from './selection'
import { editTime, requiredRippleTracks } from './timeSelection'

function fixture() {
  const doc=addTake(blank(),'a','Voice',0,100)
  const media:Media=new Map([['a',[new Float32Array(100).fill(.2)]]])
  const t=doc.tracks[0]
  t.automation=[{frame:2,gain:0},{frame:20,gain:.4},{frame:99,gain:1}]
  t.panLine=[{frame:0,gain:-1},{frame:100,gain:1}]
  t.clips[0].level={gain:1,fadeIn:45,fadeOut:50,skip:0,span:100,muted:false}
  doc.markers=[[1,18],[5,70],[15],[19,30],[32],[36,65]].map(([a,b])=>makeMarker(doc,a,b))
  validate(doc,media)
  return {doc,media}
}
const s={from:18,to:32}
it.each(['insert','remove','clear','split'] as const)('%s preserves source samples, ramps, automation and marker boundaries',async action=>{
  const initial=fixture()
  const original=initial.doc.tracks[0]
  const {next}=editTime(initial,s,action)
  const t=next.doc.tracks[0]
  const offset=action==='remove'?-14:action==='insert'?14:0
  expect(new Set(t.clips.map(c=>c.id)).size).toBe(t.clips.length)
  for(let source=0;source<100;source++) {
    const frame=source+(source>=18?offset:0)
    if ((action==='remove'||action==='clear') && source>=18 && source<32) continue
    const c=t.clips.find(c=>c.start<=frame && c.start+c.length>frame)!
    expect(frame-c.start+c.offset).toBe(source)
    expect(rampAt(c.level!,frame-c.start)).toBe(rampAt(original.clips[0].level!,source))
    for(const k of ['automation','panLine'] as const)
      expect(valueAt(t[k]!,frame)).toBeCloseTo(valueAt(original[k]!,source),10)
  }
  if (action==='insert' || action==='clear') expect(t.clips.map(c=>c.start)).toEqual([0,32])
  expect(original.clips[0].length).toBe(100)
  if (action==='remove') expect(next.doc.markers!.map(m=>[m.from,m.to])).toEqual([[1,18],[5,56],[15,undefined],[18,undefined],[22,51]])
  if (action==='insert') expect(next.doc.markers!.map(m=>m.to??m.from)).toEqual([18,84,15,44,46,79])
  const restored=await unpack(archive(next.doc,next.media))
  expect(restored.doc).toEqual(next.doc)
})
it('cuts once and can paste into the vacated space or recover a removed channel',()=>{
  const state=fixture()
  const {next,clipboard}=editTime(state,s,'cut')
  const put=pasteClips(next,clipboard!,18,false)
  expect(put.state.doc.tracks[0].clips.map(c=>c.offset)).toEqual([0,18,32])
  const all=editTime(state,{from:0,to:100},'cut')
  expect(all.next.media.size).toBe(0)
  expect(pasteClips(all.next,all.clipboard!,0,false).state.doc.tracks[0].id).toBe(state.doc.tracks[0].id)
})
it('preserves silence before the first copied clip, respects the reference, and never publishes over-limit edits',()=>{
  const state=fixture()
  state.doc.tracks[0].clips[0].start=21
  const {next,clipboard}=editTime(state,s,'copy')
  expect(next).toBe(state)
  expect(pasteClips(state,clipboard!,100,true).state.doc.tracks[1].clips[0].start).toBe(103)
  state.doc.tracks[0].automation=Array.from({length:128},(_,i)=>({frame:i*2,gain:.5}))
  expect(()=>editTime(state,s,'insert')).toThrow(/automation/)
  state.doc.desktop={version:1,trackId:state.doc.tracks[0].id,projectHash:'0'.repeat(64)}
  expect(()=>editTime(state,s,'remove')).toThrow(/locked/)
  expect(()=>editTime(state,s,'cut')).toThrow(/editable/)
})
it('keeps bounded project notes in backup metadata without changing the desktop document',async()=>{
  const {doc,media}=fixture()
  doc.notes='Verse 2\nसेकंड टेक 🎙️'
  expect((await unpack(archive(doc,media))).doc.notes).toBe(doc.notes)
  const fields=extras(doc)!
  for (const notes of [false,'x'.repeat(4097),'\0']) {
    expect(()=>restoreSettings(doc,{...fields,notes})).toThrow()
    expect(doc.notes).toMatch(/Verse/)
  }
})

it('razor mute edits exactly a single row and keeps the timing, media and ramp anchors',()=>{
  const initial=fixture()
  const doc=addTake(initial.doc,'b','Other',0,100)
  const state={doc,media:new Map(initial.media).set('b',[new Float32Array(100)])}
  doc.tracks[1].clips[0].locked=true
  const row=doc.tracks[0]
  const picked=new Set([row.clips[0].id])
  const result=editTime(state,s,'mute',picked)
  const [target,untouched]=result.next.doc.tracks
  expect(untouched).toBe(doc.tracks[1])
  expect(target.automation).toBe(row.automation)
  expect(result.next.doc.markers).toBe(doc.markers)
  expect(target.clips.map(c=>[c.offset,c.length,c.level?.skip,c.level?.muted])).toEqual([
    [0,18,0,false],[18,14,18,true],[32,68,32,false]
  ])
  expect(target.clips[1].id).toBe(result.ids[0])
  expect(row.clips[0].length).toBe(100)
  const back=editTime(result.next,s,'unmute',new Set(result.ids))
  expect(back.next.doc.tracks[0].clips[1].level?.muted).toBe(false)
  expect(()=>editTime(state,s,'cut',new Set([untouched.clips[0].id]))).toThrow(/Unlock/)
  expect(()=>editTime(state,s,'insert',picked)).toThrow(/Ripple/)
  expect(()=>editTime(state,s,'clear',new Set(['gone']))).toThrow(/current/)
  for(const mode of ['cut','copy'] as const) {
    const {clipboard,next}=editTime(state,s,mode,picked)
    expect(clipboard!.rows).toHaveLength(1)
    expect(clipboard!.rows[0].track.clips[0].offset).toBe(18)
    if(mode==='cut') expect(pasteClips(next,clipboard!,s.from,false).state.doc.tracks[0].clips).toHaveLength(3)
  }
})

it.each(['insert','remove'] as const)('scoped %s moves later clips and automation even across a silent gap',action=>{
  const state=fixture()
  state.doc=addTake(state.doc,'a','Unselected',0,100)
  const [a,b]=state.doc.tracks
  a.clips[0].start=40
  b.clips[0].locked=true
  const {doc}=editTime(state,s,action,undefined,new Set([a.id])).next
  expect(doc.tracks[0].clips[0].start).toBe(action==='insert'?54:26)
  expect(doc.tracks[0].automation!.at(-1)!.frame).toBe(action==='insert'?113:85)
  expect(doc.tracks[1]).toBe(b)
  expect(doc.markers).toEqual(state.doc.markers)
  expect(()=>editTime(state,s,action,undefined,new Set([b.id]))).toThrow(/lock/i)
  a.takeGroup=b.takeGroup='alternates'
  expect(()=>editTime(state,s,action,undefined,new Set([a.id]))).toThrow(/alternate/)
})

it.each(['insert','remove'] as const)('scoped %s cannot separate linked clips across tracks',action=>{
  const state=fixture()
  state.doc=addTake(state.doc,'a','Partner',0,100)
  const [a,b]=state.doc.tracks
  a.clips[0].groupId=b.clips[0].groupId='pair'
  const rows=new Set([a.id])
  expect(()=>editTime(state,s,action,undefined,rows)).toThrow(/grouped tracks/)
  const both=editTime(state,s,action,undefined,new Set([a.id,b.id])).next
  expect(both.doc.tracks.map(t=>t.clips.map(c=>[c.start,c.length,c.groupId]))[0])
    .toEqual(both.doc.tracks[1].clips.map(c=>[c.start,c.length,c.groupId]))
  const independent=editTime(state,s,action,undefined,rows,false).next
  expect(independent.doc.tracks[1]).toBe(b)
  expect(independent.doc.markers).toBe(state.doc.markers)
  b.clips[0].length=s.from
  expect(()=>editTime(state,s,action,undefined,rows)).toThrow(/grouped tracks/)
  const included=editTime(state,s,action,undefined,new Set([a.id,b.id])).next
  expect(included.doc.tracks[1].clips[0]).toBe(b.clips[0])
})

it('requests the whole linked chain once, including alternate takes and later groups',()=>{
  const base=fixture().doc.tracks[0]
  const row=(id:string,groupId:string,takeGroup?:string)=>({...base,id,takeGroup,clips:[{...base.clips[0],id,groupId}]})
  const tracks=[row('D','later'),row('C','later','takes'),row('B','early','takes'),row('A','early'),row('E','other')]
  const selected=new Set(['A'])
  expect(requiredRippleTracks(tracks,selected,99,true).map(t=>t.id)).toEqual(['D','C','B'])
  expect(requiredRippleTracks(tracks,selected,100,true)).toEqual([])
  expect(requiredRippleTracks(tracks,selected,99,false)).toEqual([])
  expect(requiredRippleTracks(tracks,new Set(['C']),99,false).map(t=>t.id)).toEqual(['B'])
  expect([...selected]).toEqual(['A'])
})

it.each(['insert','remove'] as const)('retains exact saved ranges for track ripple and shifts them with global %s',async action=>{
  const initial=fixture()
  const stamp=saveEditRange(initial.doc,{from:44,to:45},'Sync tick')
  const doc=addTake(stamp.doc,'a','Click',0,100)
  const [t,other]=doc.tracks
  t.layers=true
  t.clips.push({...t.clips[0],id:'overlay',start:20,length:58,offset:7,level:undefined})
  t.sendLines=[{bus:2,automation:t.automation,panLine:t.panLine}]
  t.folderPath=['Band','Choir']
  const state={doc,media:initial.media}
  const delta=action==='remove'?-14:14
  other.clips[0].locked=true
  expect(()=>editTime(state,s,action)).toThrow(/lock/i)
  const scoped=editTime(state,s,action,undefined,new Set([t.id])).next
  expect(scoped.doc.tracks[1]).toBe(other)
  expect(scoped.doc.markers).toBe(doc.markers)
  expect(scoped.doc.tracks[0].folderPath).toEqual(t.folderPath)
  const refreshed=await unpack(archive(scoped.doc,scoped.media))
  const row=refreshed.doc.tracks[0]
  expect(row.clips.find(c=>c.id==='overlay')).toMatchObject(action==='insert'?
    {offset:7,start:34,length:58}:{offset:19,start:18,length:46})
  for(const k of ['automation','panLine'] as const)
    for(const frame of [0,17,32,61,99])
      expect(valueAt(row.sendLines![0][k]!,frame+(frame<18?0:delta))).toBeCloseTo(valueAt(t[k]!,frame),10)
  delete other.clips[0].locked
  const shifted=editTime(state,s,action).next
  const reopened=await unpack(archive(shifted.doc,shifted.media))
  const region=reopened.doc.markers!.find(m=>m.id===stamp.id)!
  expect(regionSpan(region,100+delta)).toEqual({from:44+delta,to:45+delta})
  expect(doc.markers!.find(m=>m.id===stamp.id)!.from).toBe(44)
})

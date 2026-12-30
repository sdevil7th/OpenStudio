import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {levelFor} from '../clipLevel'
import {groups} from '../groups'
import {emptyBank} from '../instruments/padSchema'
import {addTake,blank,BYTE_LIMIT,diskCopy,PROJECT_LIMIT,readFrames,storageBytes,type Clip,type Source} from '../session'
import {protectLocked} from '../shell/clipPolicy'
import {reviewTake} from '../shell/cues'
import {PAGE_FRAMES} from '../stream/reader'
import {PageMixer} from '../stream/render'
import {renderTrackPrint} from './freeze'
import {installGlue,planGlue} from './glue'
import {defaultTone} from './tone'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
const limit=PROJECT_LIMIT
function fixture() {
  const doc=addTake(blank(),'A','Kit',200,18000)
  const track=doc.tracks[0]
  const a=track.clips[0]
  a.offset=7
  a.level={...levelFor(a),fadeIn:140,fadeOut:500,fadeInShape:1,gain:1.5,skip:31,span:18031}
  const b:Clip={id:'b',asset:'B',name:'B',start:16000,length:4600,offset:37}
  b.level={...levelFor(b),fadeOut:365,fadeOutShape:2,gain:.5}
  const c:Clip={id:'c',asset:'B',name:'C',start:24000,length:2000,offset:300}
  const other:Clip={...c,id:'other',start:26000,locked:true}
  track.clips.push(b,c,other)
  track.layers=true
  track.volume=.4
  track.pan=.21
  track.inserts={width:1.2,drive:.2,bypass:false,mix:.7}
  track.automation=[{frame:0,gain:.9},{frame:19500,gain:.6}]
  track.sends=[{bus:0,muted:false,pre:true,gain:.22,pan:.2}]
  doc.buses=groups(doc)
  doc.master=.54
  doc.tone=defaultTone
  const mono=Float32Array.from({length:18200},(_,i)=>i%2?.875:.75)
  const left=Float32Array.from({length:4800},(_,i)=>i%2?.5:.25)
  const media=new Map<string,Source>([['A',[mono]],['B',diskCopy([left,left.map(x=>-x)])]])
  const ids=new Set([c.id,b.id,a.id])
  return {doc,media,track,a,b,c,other,ids}
}

it('prints selected dry layers above unity, retains exact offsets, fades and gaps and processes the channel once after ZIP recall',async()=>{
  const state=fixture()
  const {doc,media,track,other,ids}=state
  const before=structuredClone(doc)
  const plan=planGlue(state,ids,limit)
  expect(plan).toMatchObject({tracks:1,clips:3,from:200,to:26000,gap:3400,overlap:2200})
  expect(plan.isolated.doc.tracks[0].inserts).toBeUndefined()
  expect(plan.isolated.doc.tone).toBeUndefined()
  expect(plan.isolated.doc.tracks[0].clips).toEqual(track.clips.slice(0,3))
  const pcm=await renderTrackPrint(wasm,plan,()=>{})
  const [l,r]=await readFrames(pcm,0,pcm.frames)
  expect(l[16000-200]).toBe(1.5625)
  for(const i of [PAGE_FRAMES-1,PAGE_FRAMES])expect(l[i]).toBeGreaterThan(1)
  expect(r[16000-200]).toBe(1.0625)
  expect(l.slice(20600-200,24000-200).every(x=>x===0)).toBe(true)
  expect(l[24000-200]).toBe(.25)
  expect(r[24000-200]).toBe(-.25)
  const joined=installGlue(state,ids,limit,pcm)
  expect(doc).toEqual(before)
  expect(media.size).toBe(2)
  const row=joined.doc.tracks[0]
  expect(row.clips[0]).toMatchObject({id:joined.id,start:200,length:25800,offset:0})
  expect(row.clips[0].level).toBeUndefined()
  expect(row.clips[1]).toBe(other)
  expect(row.inserts).toBe(track.inserts)
  expect(row.automation).toBe(track.automation)
  expect(row.sends).toBe(track.sends)
  expect(joined.media.get('B')).toBe(media.get('B'))
  expect(joined.media.has('A')).toBe(false)
  protectLocked(doc,joined.doc)
  const restored=await unpack(await archiveAsync(joined.doc,joined.media))
  const original=new PageMixer(wasm,state),after=new PageMixer(wasm,restored)
  let max=0
  for(let frame=0;frame<28000;){
    const x=await original.page(frame,28000),y=await after.page(frame,28000)
    for(const channel of ['left','right'] as const)
      for(let i=0;i<x[channel].length;i++)max=Math.max(max,Math.abs(x[channel][i]-y[channel][i]))
    frame+=x.left.length
  }
  expect(max).toBeLessThan(1e-6)
})

it('puts a cross-row dry sum on a new channel and retains all original rows and unrelated layers',async()=>{
  const state=fixture()
  const {doc,track,b,c,other,ids}=state
  track.clips=[state.a,other]
  const second={...track,id:'second',clips:[b,c],recordSafe:true as const}
  const rest={...track,id:'rest',clips:[]}
  doc.tracks.push(second,rest)
  const plan=planGlue(state,ids,limit)
  expect(plan.tracks).toBe(2)
  const pcm=await renderTrackPrint(wasm,plan,()=>{})
  const next=installGlue(state,ids,limit,pcm)
  expect(next.doc.tracks).toHaveLength(4)
  expect(next.doc.tracks[0]).toEqual({...track,clips:[other]})
  expect(next.doc.tracks[1]).toEqual({...second,clips:[]})
  expect(next.doc.tracks[2]).toBe(rest)
  const created=next.doc.tracks[3]
  expect(created).toMatchObject({muted:false,soloed:false,volume:1,clips:[{id:next.id}]})
  expect(created.sends??created.inserts??created.automation).toBeUndefined()
  expect((await readFrames(pcm,15800,1))[0][0]).toBe(1.5625)
  second.muted=true
  expect(()=>planGlue(state,ids,limit)).toThrow(/signal path/)
  second.muted=false
  doc.buses![1].soloed=true
  expect(()=>planGlue(state,ids,limit)).toThrow(/solos/)
  doc.buses![1].soloed=false
  while(doc.tracks.length<32)doc.tracks.push({...rest,id:'empty'+doc.tracks.length})
  expect(()=>planGlue(state,ids,limit)).toThrow(/Free one track/)
})

it('counts triple overlap once and refuses an unselected clip inside a same-track gap',()=>{
  const state=fixture()
  state.c.start=16100
  expect(planGlue(state,state.ids,limit)).toMatchObject({gap:0,overlap:2200})
  state.ids.delete(state.b.id)
  expect(()=>planGlue(state,state.ids,limit)).toThrow(/unselected/)
  state.ids.add(state.b.id)
  state.other.start=20100
  expect(()=>planGlue(state,state.ids,limit)).toThrow(/unselected/)
})

it('refuses stale, protected, linked or editable source selections without replacing them',()=>{
  const {doc,media,track,a,b,ids}=fixture()
  const plan=()=>planGlue({doc,media},ids,limit)
  ids.add('missing')
  expect(plan).toThrow(/selection changed/)
  ids.delete('missing')
  for(const [flag,error] of [
    [{locked:true},/Unlock/],[{groupId:'band'},/Ungroup/],[{pattern:{}},/MIDI/],
    [{processing:{}},/editable/],[{warpSource:{}},/warp/],
    [{level:{...a.level,muted:true}},/Unmute/],[{level:{...a.level,gain:0}},/zero/],
  ] as const) {
    track.clips[0]={...a,...flag} as Clip
    expect(plan).toThrow(error)
  }
  track.clips[0]=a
  doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:track.id}
  expect(plan).toThrow(/desktop print/)
  delete doc.desktop
  track.takeGroup='takes'
  expect(plan).toThrow(/Unlink/)
  delete track.takeGroup
  doc.pads=emptyBank()
  doc.pads[0]={id:a.id,shift:0,gain:1,loop:false}
  expect(plan).toThrow(/sample pads/)
  delete doc.pads
  const line={id:'line',text:'Private',from:0,to:26000}
  doc.cues=[{...line,take:reviewTake(line,b),alternates:[reviewTake(line,a)]}]
  ids.delete(b.id)
  expect(plan).toThrow(/alternates/)
  expect(track.clips[0]).toBe(a)
})

it('reserves storage before rendering and rejects incomplete stereo, malformed samples and excess RAM',async()=>{
  const state=fixture()
  const {media,ids}=state
  expect(()=>planGlue(state,ids,storageBytes(media)+25800*8-1)).toThrow(/storage/)
  const good=diskCopy([new Float32Array(25800),new Float32Array(25800)])
  for(const bad of [{...good,frames:25799},{...good,planes:good.planes.slice(0,1)},
    {...good,planes:[good.planes[0],new Blob()]}])
    expect(()=>installGlue(state,ids,limit,bad)).toThrow(/Incomplete/)
  const fail=new Float32Array(18200)
  fail[500]=NaN
  media.set('A',[fail])
  await expect(renderTrackPrint(wasm,planGlue(state,ids,limit),()=>{})).rejects.toThrow(/samples/)
  media.set('too-large',[new Float32Array(BYTE_LIMIT/4)])
  expect(()=>planGlue(state,ids,limit)).toThrow(/in-memory/)
})

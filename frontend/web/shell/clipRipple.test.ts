import {expect,it} from 'vitest'
import {archive,unpack} from '../archive'
import {emptyBank} from '../instruments/padSchema'
import {addTake,blank,FRAME_LIMIT,validate,type Media} from '../session'
import {reviewTake} from './cues'
import {makeMarker} from './markers'
import {clipRipple} from './clipRipple'
import {pasteClips} from './selection'

function fixture(...rows:number[][][]) {
  const media:Media=new Map([['sound',[new Float32Array(200).fill(.2)]]])
  let doc=blank()
  for(const [i,row] of rows.entries()) {
    doc=addTake(doc,'sound','Track '+i,0,200)
    const track=doc.tracks[i]
    track.clips=row.map(([start,length],j)=>({...track.clips[0],id:i+'_'+j,start,length,offset:10}))
  }
  validate(doc,media)
  return {doc,media}
}
const ids=(...list:string[])=>new Set(list)
const removal={action:'delete'} as const
const move=(delta:number)=>({action:'move',delta} as const)

it('merges only overlapping windows on the original timeline and retains each boundary and gap',()=>{
  const state=fixture([[10,20],[70,10],[120,10]],[[10,10],[90,20]],[[15,25],[80,10]],[[30,5]],[[40,5],[80,5]],[[90,5]])
  const before=structuredClone(state)
  const selected=ids('2_1','0_1','2_0','1_0','0_0')
  // 10..40, 70..80 and 80..90. Starting inside a removal is not a cut.
  const all=clipRipple(state,selected,'all_tracks',removal,true)
  expect(all.next.doc.tracks.map(t=>t.clips.map(c=>c.start))).toEqual([[70],[40],[],[30],[10,40],[40]])
  expect(all.removed).toBe(5)
  expect(state).toEqual(before)
})

it('cuts once per row with independent timings, keeps empty channel settings and offers a usable clipboard',()=>{
  const state=fixture([[10,20],[90,10]],[[15,10],[90,10]],[[0,4]],[[90,10]])
  const [a,b,c,d]=state.doc.tracks
  c.pan=.4
  const result=clipRipple(state,ids('0_0','1_0','2_0'),'per_track',{action:'cut'},true)
  expect(result.next.doc.tracks.map(t=>t.clips.map(c=>c.start))).toEqual([[70],[80],[],[90]])
  expect(result.next.doc.tracks[2]).toEqual({...c,clips:[]})
  expect(result.next.doc.tracks[3]).toBe(d)
  expect(result.rows.map(r=>r.items.length)).toEqual([2,2,1])
  expect(result).toMatchObject({removed:3,shifted:2,ids:[]})
  const pasted=pasteClips(result.next,result.cut!,130,false)
  expect(pasted.state.doc.tracks.slice(0,3).map(t=>t.clips.at(-1)?.start)).toEqual([140,145,130])
  expect([a,b].map(t=>t.clips[1].start)).toEqual([90,90])
})

it('moves from the first selected start in each row or all tracks and preserves exact source frames',async()=>{
  const state=fixture([[0,10],[45,10],[90,10]],[[21,5],[62,10]],[[39,8],[56,11]])
  const selected=ids('0_1','1_0')
  const per=clipRipple(state,selected,'per_track',move(7),true)
  expect(per.next.doc.tracks.map(t=>t.clips.map(c=>c.start))).toEqual([[0,52,97],[28,69],[39,56]])
  expect(per.ids).toEqual([...selected])
  const all=clipRipple(state,selected,'all_tracks',move(-7),true)
  expect(all.next.doc.tracks.map(t=>t.clips.map(c=>c.start))).toEqual([[0,38,83],[14,55],[32,49]])
  expect(all).toMatchObject({shifted:6,removed:0,anchors:[]})
  const restored=await unpack(archive(all.next.doc,all.next.media))
  expect(restored.doc.tracks.map(t=>t.clips.map(c=>[c.start,c.offset]))).toEqual([[[0,10],[38,10],[83,10]],[[14,10],[55,10]],[[32,10],[49,10]]])
})

it('keeps every timeline anchor and mixer lane fixed and reports these for review',()=>{
  const state=fixture([[0,20],[40,90]])
  const {doc}=state,t=doc.tracks[0]
  t.automation=[{frame:0,gain:1},{frame:50,gain:.5}]
  t.panLine=[{frame:0,gain:-1}]
  t.sendLines=[{bus:1,automation:t.automation}]
  doc.tempoMarkers=[{id:'a',frame:10,tempo:90.5}]
  doc.meterMarkers=[{id:'b',frame:60,numerator:3,denominator:4,accents:[true,false,false]}]
  doc.markers=[makeMarker(doc,10,80)]
  doc.cues=[{id:'c',from:0,to:60,text:'Line'}]
  const before=structuredClone(state)
  const {next,anchors}=clipRipple(state,ids('0_0'),'all_tracks',removal,true)
  expect(anchors).toEqual(['mixer automation on 1 track','markers and regions','tempo changes','meter changes','lyrics and dialogue'])
  expect(next.doc).toEqual({...doc,tracks:[{...t,clips:[{...t.clips[1],start:20}]}]})
  expect(state).toEqual(before)
})

it('blocks a locked, assigned or protected follower as well as the selected source',()=>{
  const state=fixture([[0,15],[20,40]],[[5,8]])
  const {doc}=state,c=doc.tracks[0].clips[1]
  const run=()=>clipRipple(state,ids('0_0'),'per_track',removal,true)
  c.locked=true
  expect(run).toThrow(/locked/)
  delete c.locked
  doc.pads=emptyBank()
  doc.pads[0]={id:c.id,loop:false,gain:1,shift:0}
  expect(run).toThrow(/pad/)
  expect(()=>clipRipple(state,ids(c.id),'per_track',removal,true)).toThrow(/reassign pad 1/)
  delete doc.pads
  const cue={id:'c',from:0,to:60,text:'Line'}
  doc.cues=[{...cue,take:reviewTake(cue,c)}]
  expect(run).toThrow(/dialogue/)
  delete doc.cues
  doc.desktop={version:1,trackId:doc.tracks[0].id,projectHash:'a'.repeat(64)}
  expect(run).toThrow(/locked/)
  expect(()=>clipRipple(state,ids('1_0'),'all_tracks',move(4),true)).toThrow(/desktop reference/)
})

it('requires uniform movement of linked clips and matching maps across alternative takes',()=>{
  const state=fixture([[0,15],[35,40]],[[0,15],[35,40]])
  const [a,b]=state.doc.tracks
  a.clips[1].groupId=b.clips[1].groupId='g'
  expect(()=>clipRipple(state,ids('0_0'),'per_track',removal,true)).toThrow(/move apart/)
  expect(clipRipple(state,ids('0_0'),'per_track',removal,false).independent).toBe(true)
  expect(clipRipple(state,ids('0_0'),'all_tracks',removal,true).shifted).toBe(2)
  a.takeGroup=b.takeGroup='takes'
  expect(()=>clipRipple(state,ids('0_0'),'all_tracks',removal,true)).toThrow(/alternate takes/)
  expect(clipRipple(state,ids('0_0','1_0'),'per_track',removal,true).shifted).toBe(2)
  expect(()=>clipRipple(state,ids('0_0'),'per_track',move(10),true)).toThrow(/alternate takes/)
})

it('does not create new overlaps on layered tracks, overrun the project or accept stale commands',()=>{
  const collision=fixture([[10,20],[70,10],[120,10]],[[10,10],[90,20]],[[15,25],[80,10]],[[30,5],[40,5],[80,5],[90,5]])
  expect(()=>clipRipple(collision,ids('2_1','0_1','2_0','1_0','0_0'),'all_tracks',removal,true)).toThrow(/overlap/)
  const state=fixture([[0,10],[20,20]])
  const track=state.doc.tracks[0]
  track.layers=true
  const run=(by:number)=>clipRipple(state,ids('0_1'),'per_track',move(by),true)
  expect(()=>run(-11)).toThrow(/overlap/)
  expect(()=>run(-10)).not.toThrow()
  expect(()=>run(-21)).toThrow(/30-minute/)
  expect(()=>run(FRAME_LIMIT)).toThrow(/30-minute/)
  for(const by of [0,NaN,.5])expect(()=>run(by)).toThrow(/different position/)
  expect(()=>clipRipple(state,ids('missing'),'per_track',removal,true)).toThrow(/Select/)
  expect(()=>clipRipple(state,ids('0_1'),'off',removal,true)).toThrow(/choose/i)
  track.clips[1].start=5
  expect(()=>run(10)).toThrow(/overlap/)
  expect(clipRipple(state,ids('0_0'),'per_track',move(5),true).shifted).toBe(2)
})

it('moves only selected clips between tracks and ripples time on the original rows',async()=>{
  const state=fixture([[0,8],[20,10],[70,10]],[[10,10],[65,10]],[[30,5]])
  const [source,target]=state.doc.tracks
  target.panLine=[{frame:35,gain:.3}]
  target.muted=true
  const old=structuredClone(state)
  for(const scope of ['per_track','all_tracks'] as const) {
    const plan=clipRipple(state,ids('0_1'),scope,{...move(15),targets:[target.id]},true)
    const rows=plan.next.doc.tracks
    expect(rows.map(t=>t.clips.map(c=>c.start))).toEqual(scope==='per_track'?
      [[0,85],[10,35,65],[30]]:[[0,85],[10,35,80],[45]])
    expect(rows[1].clips[1]).toEqual({...source.clips[1],start:35})
    expect(rows[1].panLine).toEqual(target.panLine)
    expect(plan).toMatchObject({focus:[target.id],anchors:['mixer automation on 1 track'],
      affected:scope==='per_track'?2:3,shifted:scope==='per_track'?2:4,removed:0,
      moves:[{from:1,to:2,count:1,name:target.name,created:false,muted:true}]})
    const reopened=await unpack(archive(plan.next.doc,plan.next.media))
    expect(reopened.doc.tracks.map(t=>t.clips.map(c=>[c.start,c.offset]))).toEqual(
      rows.map(t=>t.clips.map(c=>[c.start,c.offset])))
    expect(state).toEqual(old)
  }
})

it('keeps vertical timing exact and moves linked source rows into new tracks or a swap in one plan',()=>{
  const state=fixture([[12,10],[70,9]],[[12,10],[80,9]],[[0,20]])
  const [one,two,other]=state.doc.tracks
  one.clips[0].groupId=two.clips[0].groupId='pair'
  one.pan=-.3
  const selected=ids('1_0','0_0')
  const create=clipRipple(state,selected,'all_tracks',{...move(0),targets:[null,null]},true)
  expect(create.affected).toBe(4)
  expect(create.shifted).toBe(2)
  expect(create.moves).toMatchObject([{from:1,to:4,created:true},{from:2,to:5,created:true}])
  expect(create.focus).toEqual(create.next.doc.tracks.slice(3).map(t=>t.id))
  expect(create.next.doc.tracks.map(t=>t.clips.map(c=>c.start))).toEqual([[70],[80],[0],[12],[12]])
  expect(create.next.doc.tracks[3].pan).toBe(one.pan)
  expect(create.next.doc.tracks[2]).toBe(other)
  const swap=clipRipple(state,selected,'per_track',{...move(-1),targets:[two.id,one.id]},true)
  expect(swap.next.doc.tracks.map(t=>t.clips.map(c=>[c.id,c.start]))).toEqual(
    [[['1_0',11],['0_1',69]],[['0_0',11],['1_1',79]],[['2_0',0]]])
  expect(swap.next.doc.tracks[1].pan).toBe(two.pan)
  expect(swap.focus).toEqual([two.id,one.id])
  expect(swap.affected).toBe(2)
  expect(()=>clipRipple(state,ids('1_0'),'per_track',{...move(0),targets:[null]},true)).toThrow(/linked/)
  const partial=clipRipple(state,ids('1_0'),'per_track',{...move(0),targets:[null]},false)
  expect(partial.independent).toBe(true)
  expect(partial.next.doc.tracks[0]).toBe(one)
  expect(()=>clipRipple(state,selected,'all_tracks',{...move(0),targets:[null]},true)).toThrow(/each track/)
  expect(()=>clipRipple(state,selected,'all_tracks',{...move(1),targets:[other.id,other.id]},true)).toThrow()
})

it('tests final gaps and rejects layered collisions, split stacks, locked, pinned and alternate take transfers',()=>{
  const state=fixture([[0,10],[20,10]],[[14,10]])
  const [one,two]=state.doc.tracks
  const run=(delta=0,all=false,target:string|null=two.id)=>
    clipRipple(state,ids('0_0'),all?'all_tracks':'per_track',{...move(delta),targets:[target]},true)
  expect(()=>run(0,false,'missing')).toThrow(/missing/)
  expect(()=>run(0,false,one.id)).toThrow(/different position/)
  expect(()=>run(10)).toThrow(/overlap/)
  expect(run(10,true).next.doc.tracks[1].clips.map(c=>c.start)).toEqual([10,24])
  two.clips[0].locked=true
  expect(()=>run(10,true)).toThrow(/locked/)
  delete two.clips[0].locked
  two.layers=true
  expect(()=>run(10)).toThrow(/overlap/)
  one.layers=true
  one.clips[1].start=5
  expect(()=>run()).toThrow(/whole stack/)
  one.clips[1].start=20
  one.clips[0].locked=true
  expect(()=>run()).toThrow(/locked/)
  delete one.clips[0].locked
  state.doc.pads=emptyBank()
  state.doc.pads[0]={id:'0_0',loop:false,gain:1,shift:0}
  expect(()=>run()).toThrow(/pad/)
  delete state.doc.pads
  two.takeGroup='takes'
  expect(()=>run()).toThrow(/alternate takes/)
  delete two.takeGroup
  one.takeGroup='takes'
  expect(()=>run()).toThrow(/alternate takes/)
  delete one.takeGroup
  state.doc.desktop={version:1,trackId:two.id,projectHash:'a'.repeat(64)}
  expect(()=>run()).toThrow(/desktop print/)
  expect(one.clips.map(c=>c.start)).toEqual([0,20])
})

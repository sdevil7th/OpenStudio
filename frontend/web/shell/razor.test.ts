import {expect,it} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {rampAt} from '../clipLevel'
import {groups} from '../groups'
import {emptyBank} from '../instruments/padSchema'
import {rackDefaults} from '../process/rack'
import {addTake,blank,validate,type Clip,type Media} from '../session'
import {reviewTake} from './cues'
import {editTime} from './timeSelection'
import {editAreas,laneArea,subtractArea,razorIntervals,type RazorArea} from './razor'
import {pasteClips} from './selection'

function fixture() {
  const media:Media=new Map(['A','B','layer','tail','dry'].map(key=>[key,[new Float32Array(200).fill(.2)]]))
  const doc=addTake(addTake(addTake(blank(),'A','Voice',10,100),'B','Guitar',25,80),'tail','Tail',140,10)
  const [first,second,third]=doc.tracks
  first.layers=true
  const a=first.clips[0],b=second.clips[0]
  a.offset=13
  b.offset=17
  a.level={gain:.75,muted:false,fadeIn:61,fadeOut:42,fadeOutShape:1,skip:4,span:110}
  a.processing={dry:'dry',offset:0,name:'Dry',preset:{version:1,rack:rackDefaults}}
  const layer:Clip={id:'other',name:'Hidden layer',asset:'layer',offset:7,start:20,length:40,locked:true}
  first.clips.push(layer)
  first.takeGroup=second.takeGroup='takes'
  first.bus=1
  first.recordSafe=true
  first.automation=[{frame:0,gain:.7},{frame:120,gain:1}]
  doc.buses=groups(doc)
  validate(doc,media)
  const areas:RazorArea[]=[
    {from:80,to:100,ids:[a.id,b.id]},
    {from:15,to:28,ids:[a.id]},
    {from:50,to:60,ids:[a.id]},
    {from:60,to:90,ids:[b.id]},
    {from:90,to:137,ids:[a.id]},
    {from:0,to:25,ids:[a.id]},
    {from:28,to:30,ids:[a.id]},
  ]
  return {state:{doc,media},areas,first,second,third,a,b,layer}
}
const spans=(clips:Clip[])=>clips.map(c=>[c.start,c.start+c.length,c.offset])
const accepted=(clips:Clip[],ids:string[])=>clips.filter(c=>ids.includes(c.id))

it.each(['copy','cut'] as const)('%s preserves leading silence, disjoint gaps, lane exclusions, source offsets and ramps through paste',action=>{
  const {state,areas,first,second,third,a,layer}=fixture()
  const unchanged=structuredClone({doc:state.doc,areas})
  const {next,ids,clipboard}=editAreas(state,areas,action)
  expect({doc:state.doc,areas}).toEqual(unchanged)
  expect(ids).toEqual([])
  expect(clipboard).toMatchObject({project:state.doc.id,start:0,end:137})
  expect(clipboard!.rows.map(r=>r.index)).toEqual([0,1])
  expect(spans(clipboard!.rows[0].track.clips)).toEqual([[10,30,13],[50,60,53],[80,110,83]])
  expect(spans(clipboard!.rows[1].track.clips)).toEqual([[60,100,52]])
  expect([...clipboard!.media.keys()].sort()).toEqual(['A','B','dry'])
  expect(clipboard!.media.get('A')).toBe(state.media.get('A'))
  if(action==='copy')expect(next).toBe(state)
  else {
    expect(next.doc.tracks[2]).toBe(third)
    expect(next.doc.tracks[0].clips[0]).toBe(layer)
    expect(spans(next.doc.tracks[0].clips.slice(1))).toEqual([[30,50,33],[60,80,63]])
    expect(spans(next.doc.tracks[1].clips)).toEqual([[25,60,17],[100,105,92]])
    expect(next.doc.tracks[0].clips[1].id).toBe(a.id)
    expect(next.doc.tracks[0].automation).toBe(first.automation)
    expect(next.doc.tracks[1].takeGroup).toBe(second.takeGroup)
    const restored=pasteClips(next,clipboard!,0,false)
    expect(restored.ids).toHaveLength(4)
    expect(restored.state.doc.tracks[0].clips.find(c=>c.id===layer.id)).toBe(layer)
  }
  const pasted=pasteClips(next,clipboard!,200,true)
  const [p,q]=pasted.state.doc.tracks.slice(-2)
  expect(spans(p.clips)).toEqual([[210,230,13],[250,260,53],[280,310,83]])
  expect(spans(q.clips)).toEqual([[260,300,52]])
  for(const c of p.clips) {
    expect(c.processing).toEqual(a.processing)
    for(let n=0;n<c.length;n++)
      expect(rampAt(c.level!,n)).toEqual(rampAt(a.level!,c.start-200-a.start+n))
  }
})

it('cuts an entire channel without retiring the take, routing, independent automation or clipboard audio',async()=>{
  const {state,first,second,b}=fixture()
  const result=editAreas(state,[{ids:[b.id],from:20,to:120}],'cut')
  expect(result.next.doc.tracks).toHaveLength(3)
  expect(result.next.doc.tracks[0]).toBe(first)
  expect(result.next.doc.tracks[1]).toEqual({...second,clips:[]})
  expect(result.next.doc.buses).toBe(state.doc.buses)
  expect(result.next.media.has('B')).toBe(false)
  expect(result.clipboard!.media.get('B')).toBe(state.media.get('B'))
  const reopened=await unpack(await archiveAsync(result.next.doc,result.next.media))
  expect(reopened.doc).toEqual(result.next.doc)
  const restored=pasteClips(result.next,result.clipboard!,20,false)
  expect(restored.state.doc.tracks[1]).toMatchObject({id:second.id,takeGroup:'takes',clips:[{start:25,length:80}]})
})

it.each(['split','mute','unmute'] as const)('%s computes one union per original ID and never changes a different layer',action=>{
  const {state,areas,a,b,layer}=fixture()
  if(action==='unmute') {
    a.level!.muted=true
    b.level={...a.level!,muted:true}
  }
  const {next,ids,clipboard}=editAreas(state,areas,action)
  expect(clipboard).toBeUndefined()
  const [one,two]=next.doc.tracks
  expect(one.clips.find(c=>c.id===layer.id)).toBe(layer)
  expect(new Set(ids).size).toBe(4)
  expect(spans(accepted(one.clips,ids))).toEqual([[10,30,13],[50,60,53],[80,110,83]])
  expect(spans(accepted(two.clips,ids))).toEqual([[60,100,52]])
  for(const c of one.clips.filter(c=>c!==layer)){
    expect(c.level!.skip).toBe(4+c.start-10)
    expect(c.level!.muted).toBe(ids.includes(c.id)?action==='mute':action==='unmute')
  }
  expect(state.doc.tracks[0].clips).toHaveLength(2)
})

it('merges adjacent areas, splits at a single frame and refuses no-op boundaries',()=>{
  const {state,a}=fixture()
  const span={from:10,to:110,ids:[a.id]}
  const adjacent=[{...span,to:50},{...span,from:50}]
  expect(razorIntervals(state.doc,[]).size).toBe(0)
  expect(razorIntervals(state.doc,adjacent).get(a.id)).toEqual([{from:10,to:110}])
  expect(()=>editAreas(state,adjacent,'split')).toThrow(/boundary/)
  expect(()=>editAreas(state,[span],'unmute')).toThrow(/already/)
  const {next,clipboard}=editAreas(state,[{...span,from:109}],'clear')
  expect(clipboard).toBeUndefined()
  expect(next.doc.tracks[0].clips[0].length).toBe(99)
})

it('permits copying a lock but refuses stale scopes, protected references and partial destructive changes',()=>{
  const {state,a,b,layer,areas}=fixture()
  const held={ids:[layer.id],from:25,to:29}
  const copy=editAreas(state,[held],'copy')
  expect(pasteClips(state,copy.clipboard!,100,true).state.doc.tracks.at(-1)!.clips[0].locked).toBeUndefined()
  expect(()=>editAreas(state,[...areas,held],'cut')).toThrow(/Unlock/)
  for(const area of [{...held,ids:[]},{...held,ids:[a.id,'missing']},{...held,ids:[a.id,a.id]},
    {...held,to:160},{...held,from:30},{...held,from:.5},{...held,from:-1},{...held,from:60,to:61}])
    expect(()=>editAreas(state,[...areas,area],'clear')).toThrow()
  b.groupId='linked'
  expect(()=>editAreas(state,areas,'cut')).toThrow(/Ungroup/)
  delete b.groupId
  state.doc.pads=emptyBank()
  state.doc.pads[0]={id:a.id,shift:0,gain:1,loop:false}
  expect(()=>editAreas(state,areas,'mute')).toThrow(/sample pads/)
  delete state.doc.pads
  const line={from:0,to:150,id:'review',text:'Voice'}
  state.doc.cues=[{...line,take:reviewTake(line,layer),alternates:[reviewTake(line,a)]}]
  expect(()=>editAreas(state,areas,'cut')).toThrow(/dialogue/)
  expect(a.length).toBe(100)
  expect(state.media.size).toBe(5)
})

it('excludes the protected desktop print even when copying',()=>{
  const doc=addTake(blank(),'print','Reference',0,100)
  doc.desktop={version:1,trackId:doc.tracks[0].id,projectHash:'0'.repeat(64)}
  const state={doc,media:new Map([['print',[new Float32Array(100)]]])}
  expect(()=>editAreas(state,[{from:0,to:100,ids:[doc.tracks[0].clips[0].id]}],'copy')).toThrow(/editable/)
  const overdub=addTake(doc,'source','Voice',0,100)
  const media=new Map(state.media).set('source',[new Float32Array(100)])
  const {next}=editAreas({doc:overdub,media},[{from:12,to:42,ids:[overdub.tracks[1].clips[0].id]}],'cut')
  expect(next.doc.tracks[0]).toBe(doc.tracks[0])
  expect(next.doc.desktop).toBe(doc.desktop)
  expect(next.media.get('print')).toBe(media.get('print'))
})

it('enforces the area, result and clipboard limits before publication',()=>{
  let doc=blank()
  for(let i=0;i<17;i++)doc=addTake(doc,'source','Voice',0,100)
  const state={doc,media:new Map([['source',[new Float32Array(100)]]])}
  const ids=doc.tracks.flatMap(t=>t.clips.map(c=>c.id))
  const many=Array.from({length:32},(_,i)=>({from:i*2+1,to:i*2+2,ids}))
  expect(()=>editAreas(state,[],'cut')).toThrow(/32/)
  expect(()=>editAreas(state,[...many,many[0]],'copy')).toThrow(/32/)
  for(const mode of ['cut','copy','clear','split','mute'] as const)
    expect(()=>editAreas(state,many,mode)).toThrow(/512/)
  const result=editAreas(state,many.map(a=>({...a,ids:ids.slice(1)})),'copy')
  expect(result.clipboard!.rows.flatMap(r=>r.track.clips)).toHaveLength(512)
  expect(state.doc.tracks.every(t=>t.clips.length===1)).toBe(true)
})

it('painting resolves the visible lane and every following clip in the same lane before edits',()=>{
  const {first,a,layer,state}=fixture()
  const extra={...layer,id:'last',start:60,length:40}
  first.clips.push(extra)
  const area={from:37,to:78}
  expect(laneArea(state.doc,first,0,area).ids).toEqual([a.id])
  expect(laneArea(state.doc,first,1,area).ids).toEqual([layer.id,extra.id])
  expect(()=>laneArea(state.doc,first,1,{from:102,to:129})).toThrow(/across audio/)
  expect(()=>laneArea(state.doc,{...first},1,area)).toThrow(/editable lane/)
  expect(()=>laneArea(state.doc,first,1,{from:120,to:154})).toThrow(/within the song/)
  state.doc.desktop={version:1,trackId:first.id,projectHash:'0'.repeat(64)}
  expect(()=>laneArea(state.doc,first,0,area)).toThrow(/editable lane/)
})

it('subtracts exact intersections in all duplicate marks, retaining parallel voices and clipboard bounds',()=>{
  const {a,b,layer,state,first}=fixture()
  const original=[{from:0,to:120,ids:[a.id,b.id,layer.id]},{from:30,to:76,ids:[a.id]}]
  const copy=structuredClone(original)
  const area=laneArea(state.doc,first,0,{from:23,to:54})
  const result=subtractArea(state.doc.tracks,original,area)
  expect(original).toEqual(copy)
  expect(result).toEqual([{from:0,to:120,ids:[b.id,layer.id]},{from:0,to:23,ids:[a.id]},
    {from:54,to:120,ids:[a.id]},{from:54,to:76,ids:[a.id]}])
  const clipped=editAreas(state,result,'copy')
  expect(clipped.clipboard).toMatchObject({start:0,end:120})
  expect(spans(clipped.clipboard!.rows[0].track.clips)).toEqual([[10,23,13],[20,60,7],[54,110,57]])
  expect(subtractArea(state.doc.tracks,result,{from:0,to:130,ids:[a.id,b.id,layer.id]})).toEqual([])
  expect(()=>subtractArea(state.doc.tracks,result,area)).toThrow(/marked part/)
  expect(()=>subtractArea(state.doc.tracks,Array(32).fill(original[0]),area)).toThrow(/more than 32/)
})

it('single, scoped and ripple time edits may not discard sample-pad or approved speech source windows',()=>{
  const {a,b,layer,state}=fixture()
  state.doc.pads=emptyBank()
  state.doc.pads[0]={id:a.id,shift:0,gain:1,loop:false}
  const span={from:45,to:70}
  const selection=new Set([a.id])
  const before=structuredClone(state.doc)
  for(const action of ['split','cut','mute','clear'] as const)
    expect(()=>editTime(state,span,action,selection)).toThrow(/sample pads/)
  for(const action of ['insert','remove'] as const)
    expect(()=>editTime(state,span,action)).toThrow(/sample pads/)
  expect(editTime(state,span,'copy',selection).next).toBe(state)
  expect(editTime(state,span,'split',new Set([b.id])).next.doc.tracks[0]).toBe(state.doc.tracks[0])
  expect(state.doc).toEqual(before)
  delete state.doc.pads
  const line={from:0,to:150,id:'review',text:'Voice'}
  state.doc.cues=[{...line,take:reviewTake(line,layer),alternates:[reviewTake(line,a)]}]
  expect(()=>editTime(state,span,'clear',selection)).toThrow(/dialogue/)
})

import {readFileSync} from 'node:fs'
import {it,expect} from 'vitest'
import {archiveAsync,desktopArrangement,unpack} from './archive'
import {parseValidatedProject} from '../src/utils/projectValidation'
import {splitAtTransients} from './clipAudio'
import {clipLanes} from './clipLanes'
import {levelFor,partners,setLevel} from './clipLevel'
import {editTiming} from './clipTiming'
import {emptyBank} from './instruments/padSchema'
import {reviewTake,reviewedClip} from './shell/cues'
import {protectLocked} from './shell/clipPolicy'
import {editLane,placeLayer,setLayers,trackLanes} from './layers'
import {mixdown} from './mix'
import {channelSample} from './channels'
import {groups} from './groups'
import {addTake,blank,diskCopy,edit,FRAME_LIMIT,RATE,uid,validate,type Media,type Track} from './session'
import {extras,restoreSettings} from './settings'
import {allPieces,replacePhrase,savePlaylist} from './shell/playlist'
import {editTime} from './shell/timeSelection'
import {ChannelPages} from './stream/channelPages'
import {LiveMix,levels} from './stream/liveMix'
import {PAGE_FRAMES,PageReader} from './stream/reader'
import {PageMixer} from './stream/render'
import {newCode} from './sync/private'
import {compose,readPackage} from './collaboration/transfer'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
function source(frames=800) {
  const media:Media=new Map([['voice',[new Float32Array(frames).fill(.25)]]])
  const doc=addTake(blank(),'voice','Layer',0,frames)
  const track=doc.tracks[0],clip=track.clips[0]
  return {doc,track,clip,media}
}
function example(at=400) {
  const {doc,track,clip,media}=source()
  const copy=placeLayer(doc,clip,'copy',track.id,at)
  return {doc:copy.doc,media,track:copy.doc.tracks[0],clip}
}

it('keeps overlap protection until the track opts in, then permits placement and disabling after separation',()=>{
  const {doc,media,track,clip}=source()
  const before=edit(doc,clip.id,'duplicate',0)
  const second=before.tracks[0].clips[1]
  expect(()=>validate(edit(before,second.id,'move',199),media)).toThrow(/overlaps/)
  const allowed=setLayers(before,before.tracks[0],true)
  const overlap=editTiming({doc:allowed,media},second,{start:199,length:730,offset:20}).doc
  expect(clipLanes(overlap.tracks[0].clips)).toEqual({count:2,lanes:[0,1]})
  expect(()=>setLayers(overlap,overlap.tracks[0],false)).toThrow(/Move or trim/)
  const separate=placeLayer(overlap,overlap.tracks[0].clips[1],'extract','',0)
  expect(separate.doc.tracks.map(t=>t.clips.length)).toEqual([1,1])
  expect(separate.doc.tracks[1].clips[0]).toMatchObject({id:second.id,start:199,length:730,offset:20})
  expect(setLayers(separate.doc,separate.doc.tracks[0],false).tracks[0]).toEqual(track)
  validate(separate.doc,media)
  expect(doc.tracks[0].clips).toEqual([clip])
})

it('packs nested ranges with shared ends and rejects excess depth, bad timing, unsafe moves and protected tracks',()=>{
  const {doc,track,clip,media}=source()
  const slots=[[0,10],[0,2],[0,3],[0,1],[1,4],[3,1],[5,7],[10,1]]
  expect(clipLanes(slots.map(([start,length])=>({start,length}))).lanes).toEqual([0,1,2,3,3,1,1,0])
  let next=doc
  for(let i=0;i<3;i++) next=placeLayer(next,clip,'copy',track.id,0).doc
  validate(next,media)
  expect(()=>placeLayer(next,clip,'copy',track.id,1)).toThrow(/four/)
  expect(()=>placeLayer(next,clip,'copy',track.id,FRAME_LIMIT)).toThrow(/30-minute/)
  expect(()=>validate({...doc,tracks:[{...track,layers:false} as unknown as Track]},media)).toThrow(/layering/)
  const extrasData=extras(next)!
  expect(()=>restoreSettings(doc,{...extrasData,tracks:[{...extrasData.tracks[0],layers:'yes'}]})).toThrow()
  const ref={...doc,desktop:{version:1 as const,projectHash:'a'.repeat(64),trackId:track.id}}
  expect(()=>setLayers(ref,track,true)).toThrow(/editable/)
  expect(()=>placeLayer(ref,clip,'copy',track.id,0)).toThrow(/editable/)
  clip.groupId='part'
  expect(()=>placeLayer(doc,clip,'move',track.id,100)).toThrow(/Ungroup/)
  expect(placeLayer(doc,clip,'copy',track.id,10).doc.tracks[0].clips[1].groupId).toBeUndefined()
  clip.locked=true
  expect(()=>placeLayer(doc,clip,'copy',track.id,600)).toThrow(/Unlock/)
})

it('moves by stable ID, keeps the destination controls and separates the new channel from its old take group',()=>{
  const {doc,clip,media}=source()
  const two=addTake(doc,'voice','Destination',0,680)
  two.tracks[1].takeGroup='bank'
  two.tracks[1].volume=.56
  const combined=placeLayer(two,clip,'move',two.tracks[1].id,80)
  validate(combined.doc,media)
  expect(combined.doc.tracks).toHaveLength(1)
  expect(combined.doc.tracks[0]).toMatchObject({volume:.56,layers:true})
  const next=placeLayer(combined.doc,combined.doc.tracks[0].clips[1],'extract','',0)
  expect(next.doc.tracks[1].volume).toBe(.56)
  expect(next.doc.tracks[1].takeGroup).toBeUndefined()
  expect(next.selected).toBe(clip.id)
})

it('crossfades in place, preserves both clips on ZIP recall and emits two desktop clips with exact offsets and fades',async()=>{
  const {doc,clip,media,track}=example()
  const second=track.clips[1]
  expect(partners(doc,clip)).toMatchObject([{overlap:400,clip:second}])
  const next=setLevel(doc,clip,clip.name,levelFor(clip),second.id)
  const audio=mixdown(wasm,next,media)[0]
  expect(audio.every(n=>Math.abs(n-.25)<1e-6)).toBe(true)
  const reopened=await unpack(await archiveAsync(next,media))
  expect(reopened.doc).toEqual(next)
  expect(reopened.media.size).toBe(1)
  const b=Buffer.from(await (await desktopArrangement(next,media)).arrayBuffer())
  const from=30+b.readUInt16LE(26)+b.readUInt16LE(28)
  const project=parseValidatedProject(b.subarray(from,from+b.readUInt32LE(18)).toString())
  expect(project.tracks[0].clips).toMatchObject([
    {startTime:0,offset:0,fadeOut:399/RATE},{startTime:400/RATE,offset:0,fadeIn:399/RATE},
  ])
  second.locked=true
  expect(partners(doc,clip)).toEqual([])
})

it('keeps every layered slice in order across multitrim, transient slicing and ripple edits',()=>{
  const {doc,media,clip}=example(125)
  const state=splitAtTransients({doc,media},clip.id,[200,600])
  expect(state.doc.tracks[0].clips.map(c=>c.start)).toEqual([0,125,200,600])
  validate(state.doc,media)
  const original=mixdown(wasm,doc,media)[0]
  const span={from:175,to:530}
  const split=editTime(state,span,'split').next
  const insertion=editTime(state,span,'insert').next
  const removed=editTime(insertion,span,'remove').next
  for(const test of [split,removed]) expect(mixdown(wasm,test.doc,test.media)[0]).toEqual(original)
  expect(mixdown(wasm,insertion.doc,insertion.media)[0].slice(span.from,span.to).every(n=>n===0)).toBe(true)
})

it('preserves layered phrases through comping and rejects a gap hidden by overlapping durations',()=>{
  const {doc,media,track}=example(400)
  const two=addTake(doc,'voice','Anchor',0,800)
  const anchor=two.tracks[1],draft=allPieces(anchor)
  const phrase=replacePhrase(draft,track,{from:0,to:800})
  const {doc:saved,track:result}=savePlaylist(two,anchor,new Set([anchor.id,track.id]),phrase,'Layered take')
  validate(saved,media)
  expect(result.layers).toBe(true)
  expect(mixdown(wasm,saved,media)[0][440]).toBe(.5)
  const hole={...track,clips:track.clips.map(c=>({...c,start:0,length:400}))}
  expect(()=>replacePhrase(draft,hole,{from:0,to:800})).toThrow(/covered/)
})

it('copies overlapping excerpts privately with fresh IDs and the minimum settings to re-open them',async()=>{
  const {doc,media,track}=example()
  const code=newCode()
  const file=await compose({doc,media},[track.id],{from:'A',to:'B',note:''},code)
  const {snapshot}=await readPackage(file,code)
  validate(snapshot.doc,snapshot.media)
  expect(snapshot.doc.tracks[0].layers).toBe(true)
  expect(snapshot.doc.tracks[0].clips).toHaveLength(2)
  expect(snapshot.doc.tracks[0].id).not.toBe(track.id)
  expect(mixdown(wasm,snapshot.doc,snapshot.media)[0]).toEqual(mixdown(wasm,doc,media)[0])
})

it('sums dry layers before nonlinear inserts in live playback, streamed exports and selected-clip renders',async()=>{
  const n=PAGE_FRAMES*2+200
  const {doc,media,track,clip}=source(n)
  const dry=media.get('voice')! as Float32Array[]
  dry.push(new Float32Array(n).fill(-.125))
  track.layers=true
  track.clips=[{...clip,id:uid(),level:{...levelFor(clip),muted:true}},clip,
    {...clip,id:uid(),start:500,length:n-700,offset:100,level:{...levelFor(clip),fadeIn:600,skip:100,gain:1.2}}]
  track.inserts={width:1.1,drive:.25,mix:.63,bypass:false}
  track.automation=[{frame:0,gain:.52},{frame:6000,gain:.64}]
  track.volume=.5
  doc.buses=groups(doc)
  track.sends=[{pre:true,muted:false,gain:.25,bus:1}]
  const expected=mixdown(wasm,doc,media)
  expect(expected[0][6000]).toBeCloseTo(channelSample(.55,-.275,1.1,.25,.63)*(.64*.5+.25),6)
  const disk={doc,media:new Map([['voice',diskCopy(dry)]])}
  const mixer=new PageMixer(wasm,disk)
  const page=await mixer.page(401,n)
  const channels=new ChannelPages(wasm,disk)
  const live=new PageReader([await channels.page(401,n)],{postMessage(){}},new LiveMix(levels(doc)))
  const left=new Float32Array(131),right=new Float32Array(131)
  let error=0
  for(let at=401;at<401+PAGE_FRAMES;at+=131){
    const count=Math.min(131,401+PAGE_FRAMES-at)
    expect(live.render(at,left,right,count)).toBe(true)
    for(let i=0;i<count;i++) error=Math.max(error,
      Math.abs(left[i]-expected[0][at+i]), Math.abs(right[i]-expected[1][at+i]),
      Math.abs(page.left[at+i-401]-expected[0][at+i]), Math.abs(page.right[at+i-401]-expected[1][at+i]))
  }
  expect(error).toBeLessThan(1e-6)
  const solo=await mixer.page(7000,7600,{from:7000,to:7600,name:'Selection',bytes:0,ids:new Set([clip.id])})
  expect(solo.left[0]).toBeCloseTo(channelSample(.25,-.125,1.1,.25,.63)*(.64*.5+.25),6)
})

it.each(['earlier','later'])('adds a paired crossfade as one placement when copying an %s layer',direction=>{
  const {doc,media,track,clip}=source()
  const first=direction==='earlier'
  if(first) clip.start=400
  const result=placeLayer(doc,clip,'copy',track.id,first?0:400,{id:clip.id,shape:1})
  validate(result.doc,media)
  const [a,b]=result.doc.tracks[0].clips
  expect(a.level).toMatchObject({fadeOutShape:1,fadeOut:399})
  expect(b.level).toMatchObject({fadeInShape:1,fadeIn:399})
  expect(clip.level).toBeUndefined()
  expect(track.clips).toHaveLength(1)
  expect(()=>placeLayer(doc,clip,'copy',track.id,clip.start,{id:clip.id,shape:1})).toThrow(/clear/)
  expect(()=>placeLayer(doc,clip,'copy',track.id,first?0:400,{id:clip.id,shape:9})).toThrow(/level/)
})

function nested(){
  const {doc,track,clip,media}=source()
  track.layers=true
  const row=(id:string,start:number,length:number,offset:number)=>({...clip,id,start,length,offset})
  track.clips=[clip,row('second',8,280,13),row('third',20,36,55),row('later',288,400,91)]
  return {doc,track,clip,media}
}

it('addresses the actual half-open lane and changes only clip mute, retaining partial fades and neighboring audio',()=>{
  const {doc,track,media}=nested()
  const [a,b,c,d]=track.clips
  b.level={...levelFor(b),gain:.8,fadeIn:100,span:340,skip:12}
  d.level={...levelFor(d),muted:true}
  expect(trackLanes(track)).toEqual([[a],[b,d],[c]])
  const next=editLane(doc,track,1,'mute')
  expect(next.tracks[0].muted).toBe(false)
  expect(next.tracks[0].clips[0]).toBe(a)
  expect(next.tracks[0].clips[1]).toEqual({...b,level:{...b.level,muted:true}})
  expect(next.tracks[0].clips[2]).toBe(c)
  expect(next.tracks[0].clips[3]).toBe(d)
  expect(b.level.muted).toBe(false)
  expect(mixdown(wasm,next,media)[0][20]).toBeCloseTo(.5)
  expect(()=>editLane(next,next.tracks[0],1,'mute')).toThrow(/already muted/)
  const unmuted=editLane(next,next.tracks[0],1,'unmute')
  expect(unmuted.tracks[0].clips[1]).toEqual(b)
  expect(unmuted.tracks[0].clips[3].level?.muted).toBe(false)
  validate(unmuted,media)
})

it('moves a whole lane without changing clips, neighbors, mix controls, approved dialogue or sampler references',async()=>{
  const {doc,track,media}=nested()
  const [a,b,c,d]=track.clips
  track.automation=[{frame:0,gain:.52},{frame:600,gain:.64}]
  track.volume=.5
  track.pan=-.25
  track.recordSafe=true
  track.folderPath=['Band','Bass']
  track.spacer=true
  doc.buses=groups(doc)
  track.sends=[{pre:true,muted:false,gain:.25,bus:1}]
  track.bus=2
  doc.pads=emptyBank()
  doc.pads[1]={id:b.id,gain:1,shift:0,loop:false}
  const cue={id:'review',text:'Approved',from:300,to:420}
  doc.cues=[{...cue,take:reviewTake(cue,d)}]
  const two=addTake(doc,'voice','Neighbor',0,100)
  validate(two,media)
  const one=editLane(two,track,1,'separate')
  expect(one.tracks[0].id).toBe(track.id)
  expect(one.tracks[0].clips).toEqual([a,c])
  expect(one.tracks[1]).toMatchObject({name:'Layer · Lane 2',folderPath:track.folderPath,clips:[b,d],recordSafe:true,
    bus:2,sends:track.sends,automation:track.automation,volume:.5,pan:-.25})
  expect(one.tracks[1].spacer).toBeUndefined()
  expect(one.tracks[1].layers).toBeUndefined()
  expect(one.tracks[2]).toBe(two.tracks[1])
  expect(one.tracks[1].clips[0]).toBe(b)
  expect(track.clips).toEqual([a,b,c,d])
  expect(reviewedClip(one.cues![0],one)).toBe(d)
  const restored=await unpack(await archiveAsync(one,media))
  expect(restored.doc.tracks[1]).toMatchObject(one.tracks[1])
  expect(restored.doc.pads![1]?.id).toBe(b.id)
  expect(reviewedClip(restored.doc.cues![0],restored.doc)?.id).toBe(d.id)
})

it('separates each lane once and retains immutable channel snapshots, including nonlinear settings',()=>{
  const {doc,track,media}=nested()
  track.inserts={width:1.1,drive:.25,mix:.63,bypass:false}
  track.name='a'.repeat(99)
  const next=editLane(doc,track,0,'all')
  expect(next.tracks.map(t=>t.clips)).toEqual(trackLanes(track))
  expect(next.tracks[0].id).toBe(track.id)
  expect(new Set(next.tracks.map(t=>t.id)).size).toBe(3)
  for(const t of next.tracks){
    expect(t.inserts).toEqual(track.inserts)
    expect(t.name.length).toBeLessThanOrEqual(100)
  }
  validate(next,media)
  expect(mixdown(wasm,next,media)[0][29]).not.toBeCloseTo(mixdown(wasm,doc,media)[0][29],5)
})

it('fails closed on stale membership, grouped and locked clips, protected prints, takes, sidechain sources and capacity',()=>{
  const {doc,track}=nested()
  expect(()=>editLane(doc,{...track},1,'all')).toThrow(/current/)
  for(const i of [-1,.5,3])expect(()=>editLane(doc,track,i,'mute')).toThrow(/lane changed/)
  const print={...doc,desktop:{version:1 as const,projectHash:'a'.repeat(64),trackId:track.id}}
  expect(()=>editLane(print,track,1,'mute')).toThrow(/reference/)
  const grouped=track.clips[1]
  grouped.groupId='group'
  for(const action of ['mute','unmute','all','separate'] as const)expect(()=>editLane(doc,track,1,action)).toThrow(/Ungroup/)
  delete grouped.groupId
  grouped.locked=true
  expect(()=>editLane(doc,track,1,'separate')).toThrow(/Unlock/)
  expect(()=>editLane(doc,track,1,'mute')).toThrow(/Unlock/)
  expect(()=>editLane(doc,track,0,'all')).toThrow(/Unlock/)
  protectLocked(doc,editLane(doc,track,2,'separate'))
  delete grouped.locked
  track.takeGroup='takes'
  expect(()=>editLane(doc,track,1,'separate')).toThrow(/takes/)
  delete track.takeGroup
  const other={...track,id:'target',clips:[],duck:{key:track.id,depth:12,threshold:-10,release:400}}
  expect(()=>editLane({...doc,tracks:[track,other]},track,1,'separate')).toThrow(/sidechain/)
  const full={...doc,tracks:[track,...Array.from({length:30},(_,i)=>({...track,id:'t'+i,clips:[]}))]}
  expect(()=>editLane(full,track,1,'all')).toThrow(/32-track limit/)
  expect(editLane(full,track,1,'separate').tracks).toHaveLength(32)
})

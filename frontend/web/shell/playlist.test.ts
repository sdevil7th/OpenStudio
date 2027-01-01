import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveAsync, unpack } from '../archive'
import { rackDefaults } from '../process/rack'
import { addTake, blank, diskCopy, edit, uid, validate, type Media, type Track } from '../session'
import { PageMixer } from '../stream/render'
import { protectLocked } from './clipPolicy'
import { allPieces, handoffRanges, phraseView, swipeRange, playlistPreview, replacePhrase, savePlaylist } from './playlist'
import { chooseTake, takePeers } from './takes'

const wasm = new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
const set=(...tracks:Track[])=>new Set(tracks.map(t=>t.id))
function fixture() {
  let doc=blank()
  const media:Media=new Map()
  for (const [i,id] of ['base','singer','harmony','keys'].entries()) {
    doc=addTake(doc,id,id,0,48000)
    media.set(id,[Float32Array.from({length:48080},(_,k)=>((i+1)*48080+k)/524288)])
  }
  const [a,b,c,d]=doc.tracks
  a.volume=.625
  b.clips[0].offset=80
  b.clips[0].locked=true
  b.clips[0].groupId='source'
  b.clips[0].level={gain:.9,muted:false,fadeIn:12800,fadeOut:2560,span:48000,skip:0}
  b.soloed=true
  c.muted=true
  return {doc,media,a,b,c,d}
}

it('punches exact source slices, preserves fades and locks and recalls the named track after ZIP',async()=>{
  const {doc,media,a,b,c,d}=fixture()
  const original=structuredClone(doc)
  const lead=replacePhrase(allPieces(a),b,{from:6000,to:40000})
  const draft=replacePhrase(lead,c,{from:12000,to:24000})
  const saved=savePlaylist(doc,a,set(a,b,c),draft,'  Chorus  ')
  expect(doc).toEqual(original)
  protectLocked(doc,saved.doc)
  validate(saved.doc,media)
  expect(saved.doc.tracks[3]).toBe(d)
  for (const [i,t] of [a,b,c].entries()) {
    expect(saved.doc.tracks[i]).toMatchObject({muted:true,soloed:false,takeGroup:saved.track.takeGroup})
    expect(saved.doc.tracks[i].clips).toBe(t.clips)
  }
  expect(saved.track).toMatchObject({name:'Chorus',volume:.625,muted:false,soloed:true})
  expect(saved.track.clips.map(p=>[p.asset,p.offset,p.start,p.length])).toEqual([
    ['base',0,0,6000],['singer',6080,6000,6000],['harmony',12000,12000,12000],
    ['singer',24080,24000,16000],['base',40000,40000,8000],
  ])
  expect(saved.track.clips[1].level).toMatchObject({skip:6000,span:48000})
  expect(saved.track.clips[3].level).toMatchObject({skip:24000,span:48000})
  expect(saved.track.clips.every(c=>!c.locked && !c.groupId)).toBe(true)
  expect(replacePhrase(draft,b,{from:12000,to:24000})).toEqual(lead)
  const round=await unpack(await archiveAsync(saved.doc,media))
  expect(round.media.size).toBe(media.size)
  const active=round.doc.tracks.at(-1)!
  expect(active).toEqual(saved.track)
  const peers=takePeers(round.doc,active)
  const recalled=chooseTake(round.doc,active,set(...peers),peers[1])
  expect(recalled.tracks[1]).toMatchObject({muted:false,soloed:true})
  expect(recalled.tracks.at(-1)).toMatchObject({muted:true,soloed:false})
  const recallBase=recalled.tracks[1]
  const second=savePlaylist(recalled,recallBase,set(recallBase,peers[0]),allPieces(recallBase),'Double')
  expect(takePeers(second.doc,second.track)).toHaveLength(5)
  expect(second.doc.tracks[4].clips).toBe(active.clips)
  expect(second.doc.tracks.filter(t=>!t.muted)).toEqual([d,second.track])
})

it('matches the isolated saved playback for a seek inside a trimmed disk-backed fade and processed source',async()=>{
  const {doc,media,a,b,c}=fixture()
  c.clips[0].processing={dry:'dry',offset:4,name:'Dry',preset:{version:1,rack:rackDefaults}}
  media.set('dry',[new Float32Array(48004)])
  media.set('singer',diskCopy(media.get('singer') as Float32Array[]))
  const draft=replacePhrase(replacePhrase(allPieces(a),b,{from:6000,to:10000}),c,{from:10000,to:12400})
  const {track}=savePlaylist(doc,a,set(a,b,c),draft,'Tune')
  const preview=playlistPreview(doc,media,a,draft,{from:6500,to:13400})
  expect(preview.media.has('dry')).toBe(true)
  expect(preview.media.has('keys')).toBe(false)
  expect(preview.doc.tracks[0].clips[0].offset).toBe(6580)
  expect(preview.doc.tracks[0].clips[0].level!.skip).toBe(6500)
  const saved=new PageMixer(wasm,{doc:{...doc,tracks:[track]},media})
  const output=await new PageMixer(wasm,preview).page(6500,13400)
  const expected=await saved.page(6500,13400)
  expect(output.left.some(x=>x>.1)).toBe(true)
  expect(output.left.every((v,i)=>v===expected.left[i] && output.right[i]===expected.right[i])).toBe(true)
  expect(()=>playlistPreview({...doc,masterMuted:true},media,a,draft,{from:0,to:1})).toThrow(/master/)
})

it('covers adjacent pieces and refuses source gaps, reversed or fractional frames and stale banks',()=>{
  const {doc,a,b,c}=fixture()
  const changed=edit(doc,c.clips[0].id,'split',20000)
  const other=changed.tracks[2]
  const full=replacePhrase(allPieces(a),other,{from:500,to:40500})
  expect(full.map(p=>p.from)).toEqual([0,500,20000,40500])
  const gap={...other,clips:[other.clips[0],{...other.clips[1],start:20001}]}
  expect(()=>replacePhrase(full,gap,{from:500,to:40500})).toThrow(/covered/)
  for(const from of [-1,1.5,2,3,Infinity]) expect(()=>replacePhrase(full,b,{from,to:2})).toThrow()
  expect(()=>savePlaylist(doc,a,set(a,c),full,'Old')).toThrow(/source selection/)
  expect(()=>savePlaylist(changed,a,set(a,b),full,'Foreign')).toThrow(/source selection/)
  expect(()=>savePlaylist(changed,a,set(a,other),full,'BASE')).toThrow(/different name/)
  expect(()=>savePlaylist(changed,a,set(a,other),full,' ')).toThrow(/Name/)
})

it('protects the desktop print, excludes unrelated groups and enforces track and clip limits',()=>{
  const {doc,a,b,c,d}=fixture()
  const draft=allPieces(a)
  doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:a.id}
  expect(()=>savePlaylist(doc,b,set(a,b),draft,'Comp')).toThrow()
  expect(()=>playlistPreview(doc,new Map(),a,draft,{from:0,to:1})).toThrow(/editable/)
  delete doc.desktop
  c.takeGroup='other'
  expect(()=>savePlaylist(doc,a,set(a,c),draft,'Comp')).toThrow()
  const tracks=Array.from({length:28},()=>({...d,id:uid(),clips:[]}))
  expect(()=>savePlaylist({...doc,tracks:doc.tracks.concat(tracks)},a,set(a,b),draft,'Max')).toThrow(/track/)
  d.clips=Array.from({length:509},(_,i)=>({...a.clips[0],id:uid(),start:i,length:1}))
  expect(()=>savePlaylist(doc,a,set(a,b),draft,'Max')).toThrow(/512/)
})

it('keeps the original offsets and both ramp phases through range audition, editable save and reload',async()=>{
  const {doc,a,b,media}=fixture()
  a.clips[0].level={gain:1,muted:false,fadeIn:200,fadeInShape:2,fadeOut:200,fadeOutShape:3,skip:0,span:48000}
  const previous=structuredClone(doc)
  const draft=replacePhrase(allPieces(a),b,{from:16000,to:32000})
  const saved=savePlaylist(doc,a,set(a,b),draft,'Smooth',5)
  expect(doc).toEqual(previous)
  expect(saved.track.layers).toBe(true)
  const clips=saved.track.clips
  expect(clips.map(c=>[c.start,c.length,c.offset])).toEqual([[0,16120,0],[15880,16240,15960],[31880,16120,31880]])
  expect(clips[0].level).toMatchObject({fadeIn:200,fadeInShape:2,fadeOut:239})
  expect(clips[1].level).toMatchObject({gain:.9,fadeIn:239,fadeOut:239})
  expect(clips[2].level).toMatchObject({fadeIn:239,fadeOut:200,fadeOutShape:3})
  validate(saved.doc,media)
  const opened=await unpack(await archiveAsync(saved.doc,media))
  expect(opened.doc.tracks.at(-1)).toEqual(saved.track)
  const mixer=new PageMixer(wasm,{doc:{...saved.doc,tracks:[saved.track]},media})
  for(const [from,to] of [[15901,16007],[16000,20000],[31990,32003],[32040,32200]]){
    const state=playlistPreview(doc,media,a,draft,{from,to},5)
    const preview=await new PageMixer(wasm,state).page(from,to)
    const rendered=await mixer.page(from,to)
    expect(preview.left.some(v=>v!==0)).toBe(true)
    expect(preview.left.every((v,i)=>v===rendered.left[i] && preview.right[i]===rendered.right[i])).toBe(true)
  }
})

it('limits a short phrase, refuses an active fade and never borrows hidden handles',()=>{
  const {doc,a,b}=fixture()
  const make=(from:number,to:number)=>replacePhrase(allPieces(a),b,{from,to})
  const save=(draft:ReturnType<typeof make>,ms:number)=>savePlaylist(doc,a,set(a,b),draft,'Smooth',ms)
  expect(()=>save(make(2100,20000),5)).toThrow(/intersects a source fade/)
  expect(()=>save(make(15000,21000),51)).toThrow(/0 to 50/)
  const short=save(make(18000,18024),50)
  expect(short.track.clips[0].start+short.track.clips[0].length).toBe(18012)
  expect(short.track.clips[2].start).toBe(18012)
  a.clips[0].length=18000
  b.clips[0].start=18000
  b.clips[0].length=30000
  const joined=make(18000,48000)
  expect(()=>save(joined,5)).toThrow(/more source audio/)
  expect(save(joined,0).track.clips).toHaveLength(2)
})

it('fades every layer at both cuts, keeping cropped source offsets, originals and ZIP replay intact',async()=>{
  const {doc,a,b,media}=fixture()
  a.layers=b.layers=true
  a.clips.push({...a.clips[0],id:uid(),offset:40})
  b.clips.push({...b.clips[0],id:uid(),offset:0})
  // A third, short layer ends before the cut and must not suppress the
  // handoff on the two longer voices in the base take.
  a.clips.push({...a.clips[0],id:uid(),start:15910,length:50})
  const collision=replacePhrase(allPieces(a),b,{from:16000,to:32000})
  expect(()=>savePlaylist(doc,a,set(a,b),collision,'Unsafe',5)).toThrow(/four clips/)
  a.clips[2].start=15700
  const original=structuredClone(doc)
  const draft=replacePhrase(allPieces(a),b,{from:16000,to:32000})
  const saved=savePlaylist(doc,a,set(a,b),draft,'Double layers',5)
  expect(doc).toEqual(original)
  expect(saved.track.clips.map(c=>[c.start,c.length,c.offset,c.level?.fadeIn??0,c.level?.fadeOut??0])).toEqual([
    [0,16120,0,0,239],[0,16120,40,0,239],
    [15700,50,0,0,0],
    [15880,16240,15960,239,239],[15880,16240,15880,239,239],
    [31880,16120,31880,239,0],[31880,16120,31920,239,0],
  ])
  validate(saved.doc,media)
  const opened=await unpack(await archiveAsync(saved.doc,media))
  expect(opened.doc.tracks.at(-1)).toEqual(saved.track)
  const mixer=new PageMixer(wasm,{doc:{...saved.doc,tracks:[saved.track]},media})
  for(const [from,to] of [[15901,16007],[31990,32003]]) {
    const state=playlistPreview(doc,media,a,draft,{from,to},5)
    const preview=await new PageMixer(wasm,state).page(from,to)
    const rendered=await mixer.page(from,to)
    expect(preview.left.some(v=>v!==0)).toBe(true)
    expect(preview.left).toEqual(rendered.left)
    expect(preview.right).toEqual(rendered.right)
  }
})

it('swipes either way in the zoomed timeline and clamps snapped or free swipes to the visible take bank',()=>{
  const grid={tempo:120,meter:{numerator:4,denominator:4},snap:false,musical:false,division:'beat' as const}
  expect(phraseView({from:9,to:10},30)).toEqual({from:0,to:30})
  expect(phraseView({from:23997,to:24000},24000)).toEqual({from:12000,to:24000})
  const view=phraseView({from:11000,to:13000},24000)
  expect(view).toEqual({from:6000,to:18000})
  expect(swipeRange(view,grid,-.01,1.0001)).toEqual(view)
  expect(swipeRange(view,grid,.75,.25)).toEqual({from:9000,to:15000})
  expect(swipeRange(view,{...grid,snap:true},.4,.8)).toEqual(view)
  expect(swipeRange(view,{...grid,snap:true},.75,.8)).toEqual({from:18000,to:18000})
  expect(()=>phraseView({from:0,to:24002},24000)).toThrow(/range/)
})

it('reports the actual hard cuts and bounded overlap in a layered bank, including one-sided source handles',()=>{
  const {a,b,doc}=fixture()
  a.layers=true
  a.clips.push({...a.clips[0],offset:12,id:uid()})
  b.clips[0].start=15980
  b.clips[0].length=32020
  delete b.clips[0].level
  const draft=replacePhrase(allPieces(a),b,{from:16000,to:32000})
  const hard=handoffRanges(draft,0)
  expect(hard).toMatchObject([{at:16000,from:16000,to:16000},{at:32000,from:32000,to:32000}])
  const cuts=handoffRanges(draft,5)
  expect(cuts).toEqual([
    {at:16000,from:15980,to:16120,leaving:a.name,entering:b.name},
    {at:32000,from:31880,to:32120,leaving:b.name,entering:a.name},
  ])
  const {track}=savePlaylist(doc,a,set(a,b),draft,'Checked',5)
  expect(track.clips.filter(c=>c.start===cuts[0].from)).toHaveLength(1)
  expect(track.clips.filter(c=>c.start+c.length===cuts[0].to)).toHaveLength(2)
  expect(track.clips.filter(c=>c.start===cuts[1].from)).toHaveLength(2)
  expect(()=>handoffRanges(draft,51)).toThrow(/0 to 50/)
})

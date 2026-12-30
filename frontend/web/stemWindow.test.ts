import { expect, it } from 'vitest'
import { addTake, blank, diskCopy, edit, RATE, validate, readFrames, TRACK_LIMIT } from './session'
import { printRack, drySound } from './process/editable'
import { rackDefaults } from './process/rack'
import { levelFor } from './clipLevel'
import { addSelection, excerpt, roomForSelection, stemWindow, type StemReview } from './stems'
import { archiveAsync,unpack } from './archive'
import { wav } from './wav'

function fixture() {
  const dry = Float32Array.from({length:10000},(_,index)=>index/10000)
  const doc = addTake(blank(),'dry','Take',311,6000)
  const clip=doc.tracks[0].clips[0]
  clip.offset=1248
  clip.level={...levelFor(clip),fadeIn:3200,fadeOut:1400,gain:.7}
  const state=printRack({doc,media:new Map([['dry',diskCopy([dry])]])},clip,[new Float32Array(6000).fill(-.5)],
    {version:1,rack:rackDefaults})
  const printed=edit(state.doc,clip.id,'trim-start',511)
  const original=printed.tracks[0].clips[0]
  const current={...state,doc:printed}
  const window=stemWindow(current,original,1000,3100,true)
  const result:StemReview={source:window.clip, original,dry:true,model:'deformer-s',
    parts:[{name:'vocals',audio:diskCopy([new Float32Array(2100).fill(.3)])}]}
  return {dry,current,original,window,result}
}

it('sends only the requested dry interval using the rack, trim and range offsets',async()=>{
  const {dry,current,original,window}=fixture()
  expect(window.clip.start).toBe(1511)
  expect(window.clip.offset).toBe(1248+200+1000)
  const raw=await excerpt(window.current,window.clip)
  expect(new Uint8Array(await raw.arrayBuffer())).toEqual(new Uint8Array(wav([dry.slice(2448,4548)])))
  const wet=stemWindow(current,original,1000,3100)
  const rendered=await excerpt(wet.current,wet.clip)
  expect(new Uint8Array(await rendered.arrayBuffer())).toEqual(new Uint8Array(wav([new Float32Array(2100).fill(-.5)])))
  expect(original.processing?.offset).toBe(1248)
  expect(original.offset).toBe(200)
  await expect(excerpt(window.current,window.clip,{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'})
})

it('commits aligned stems and mutes just the selection without altering neighbours, gains, fades or dry rack',async()=>{
  const {dry,current,result}=fixture()
  const next=await addSelection(current,result,['vocals'],true)
  const [source,stem]=next.doc.tracks
  expect(source.muted).toBe(false)
  expect(source.clips.map(c=>[c.start,c.offset,c.length,c.level?.muted,c.level?.skip])).toEqual([
    [511,200,1000,false,200],[1511,1200,2100,true,1200],[3611,3300,2700,false,3300],
  ])
  const clip=stem.clips[0]
  expect(clip).toMatchObject({start:1511,offset:0,length:2100,level:{skip:1200,gain:.7,muted:false,fadeIn:3200}})
  expect((await readFrames(next.media.get(clip.asset)!,0,1))[0][0]).toBeCloseTo(.3)
  validate(next.doc,next.media)
  const loaded=await unpack(await archiveAsync(next.doc,next.media))
  expect((await drySound(loaded,loaded.doc.tracks[0].clips[1]))[0]).toEqual(dry.slice(2448,4548))
  expect(loaded.doc.tracks[1].clips[0].start).toBe(1511)
  expect(current.doc.tracks[0].clips).toHaveLength(1)
  const keep=await addSelection(current,result,['vocals'],false)
  expect(keep.doc.tracks[0]).toBe(current.doc.tracks[0])
})

it('refuses stale clips, invalid or mismatched slices and desktop references before insert',async()=>{
  const {current,original,result}=fixture()
  for(const [start,end] of [[0,0],[1.2,55],[-4,20],[42,22],[7,5801]]) {
    expect(()=>stemWindow(current,original,start,end)).toThrow('inside')
  }
  expect(()=>stemWindow(current,{...original},0,100)).toThrow('editable')
  const stale={...result,source:{...result.source,offset:3004}}
  await expect(addSelection(current,stale,['vocals'],false)).rejects.toThrow('selection changed')
  current.doc.desktop={trackId:current.doc.tracks[0].id,version:1,projectHash:'0'.repeat(64)}
  expect(()=>stemWindow(current,original,0,100)).toThrow('editable')
  await expect(addSelection(current,result,['vocals'],true)).rejects.toThrow('selection changed')
})

it('accounts for the two extra cuts and one new track before allocating the selected parts',async()=>{
  const {current,result}=fixture()
  const track=current.doc.tracks[0]
  const tiny={...track.clips[0],length:1}
  const many={...current, doc:{...current.doc,tracks:[track,{...track,id:'many',clips:Array.from({length:509},()=>tiny)}]}}
  expect(roomForSelection(many,result,['vocals'],true).reason).toMatch(/tracks and clips/)
  expect(roomForSelection(many,result,['vocals'],false).reason).toBe('')
  const full={...current, doc:{...current.doc,tracks:Array.from({length:TRACK_LIMIT},()=>track)}}
  expect(roomForSelection(full,result,['vocals'],false).reason).toMatch(/tracks/)
})

it('allows a bounded excerpt of a longer source without copying unrelated data',async()=>{
  const count=181*RATE
  const doc=addTake(blank(),'long','Long',0,count)
  const pcm=new Blob([new Float32Array(count)])
  const media=new Map([['long',{kind:'pcm-f32' as const,frames:count,planes:[pcm]}]])
  const clip=doc.tracks[0].clips[0]
  await expect(excerpt({doc,media},clip)).rejects.toThrow('Shorten')
  const window=stemWindow({doc,media},clip,count-1024,count)
  expect((await excerpt(window.current,window.clip)).size).toBe(44+2048)
})

it('keeps layered selections ordered for stem export and mutes just the chosen layer across a meter change',async()=>{
  const {dry,current,original,result}=fixture()
  const track=current.doc.tracks[0]
  const other={...original,id:'overlap',start:1000}
  track.layers=true
  track.clips.push(other)
  current.doc.meterMarkers=[{id:'waltz',frame:2000,numerator:3,denominator:4,accents:[true,false,false]}]
  validate(current.doc,current.media)

  const selected=stemWindow(current,original,1000,3100,true)
  const raw=await excerpt(selected.current,selected.clip)
  expect(selected.current.doc.tracks[0].clips).toEqual([other,selected.clip])
  expect(new Uint8Array(await raw.arrayBuffer())).toEqual(new Uint8Array(wav([dry.slice(2448,4548)])))
  const next=await addSelection(current,{...result,source:selected.clip,model:'Basic Pitch'},['vocals'],true)
  const [source,part]=next.doc.tracks
  expect(source.clips.map(c=>[c.start,c.level?.muted])).toEqual([
    [511,false],[1000,false],[1511,true],[3611,false],
  ])
  expect(source.clips[1]).toBe(other)
  expect(part.clips[0]).toMatchObject({start:1511,length:2100})
  expect(next.doc.meterMarkers).toEqual(current.doc.meterMarkers)
  expect(track.clips).toEqual([original,other])
})

it('keeps a locked original intact during analysis and insertion, rejecting mute or split',async()=>{
  const {current,original,result}=fixture()
  original.locked=true
  await expect(addSelection(current,result,['vocals'],true)).rejects.toThrow(/Unlock the source/)
  expect(roomForSelection(current,result,['vocals'],true).reason).toMatch(/Unlock the source/)
  const next=await addSelection(current,result,['vocals'],false)
  expect(next.doc.tracks[0]).toBe(current.doc.tracks[0])
  expect(next.doc.tracks[0].clips).toEqual([original])
  expect(next.doc.tracks[1].clips[0].locked).toBeUndefined()
  expect(original.locked).toBe(true)
})

it('never assigns a truncated source to an existing pad or reviewed dialogue take when muting a stem interval',async()=>{
  const {emptyBank}=await import('./instruments/padSchema')
  const {reviewTake,reviewedClip}=await import('./shell/cues')
  const {current,result,original}=fixture()
  const {doc}=current
  doc.pads=emptyBank()
  doc.pads[0]={id:original.id,shift:0,gain:1,loop:false}
  validate(doc,current.media)
  expect(roomForSelection(current,result,['vocals'],true).reason).toMatch(/sample pad/)
  await expect(addSelection(current,result,['vocals'],true)).rejects.toThrow(/sample pad/)
  const kept=await addSelection(current,result,['vocals'],false)
  expect(kept.doc.tracks[0].clips).toEqual([original])
  expect(kept.doc.pads?.[0]?.id).toBe(original.id)
  const complete={...result,source:original,dry:false,
    parts:[{name:'vocals',audio:diskCopy([new Float32Array(original.length)])}]}
  const muted=await addSelection(current,complete,['vocals'],true)
  expect(muted.doc.tracks[0].muted).toBe(true)
  expect(muted.doc.tracks[0].clips).toEqual([original])
  delete doc.pads
  const cue={id:'dialogue',text:'Test',from:original.start,to:original.start+original.length}
  const take=reviewTake(cue,original)
  doc.cues=[{...cue,take}]
  validate(doc,current.media)
  await expect(addSelection(current,result,['vocals'],true)).rejects.toThrow(/reviewed dialogue/)
  expect(reviewedClip(doc.cues[0],(await addSelection(current,result,['vocals'],false)).doc)).toBe(original)
  doc.cues=[{...cue,take:{...take,clip:'other'},alternates:[take]}]
  validate(doc,current.media)
  await expect(addSelection(current,result,['vocals'],true)).rejects.toThrow(/reviewed dialogue/)
})

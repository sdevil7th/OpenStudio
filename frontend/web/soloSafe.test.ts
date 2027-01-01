import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {archiveAsync,desktopArrangement,desktopOverdub,desktopReference,desktopReturn,editableArchive,inspectTemplate,openSession,unpack} from './archive'
import {audibleTrack,groupMix,groups} from './groups'
import {audibleIds} from './hardware/score'
import {mixdown} from './mix'
import {exportMixPreset,importMixPreset,mapMixPreset} from './mixExchange'
import {captureMix,checkSnapshots,recallMix} from './mixSnapshots'
import {defaults,plan} from './render/plan'
import {traceRoute} from './routeTrace'
import {addTake,blank,validate,type Media,type Session} from './session'
import {extras,restoreSettings} from './settings'
import {levels,LiveMix} from './stream/liveMix'
import {PageMixer,renderWav} from './stream/render'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const size=512
function song(){
  const doc=addTake(addTake(addTake(blank(),'a','Lead',0,size),'b','Cue',0,size),'c','Other',0,size)
  const media:Media=new Map()
  const pcm=new Float32Array(size*3)
  doc.tracks.forEach((t,i)=>{
    const mono=new Float32Array(size).fill(.125*2**i)
    pcm.set(mono,i*size)
    media.set(t.clips[0].asset,[mono])
  })
  function hear(){
    const live=new LiveMix(levels(doc))
    const left=new Float32Array(size),right=new Float32Array(size)
    live.render({left:pcm,right:pcm},size,0,left,right,0,size,0)
    const offline=mixdown(wasm,doc,media)
    expect(left).toEqual(offline[0])
    expect(right).toEqual(offline[1])
    return left[0]
  }
  return {doc,media,hear}
}

it('matches desktop track isolation for live, offline and MIDI routing without soloing other tracks',()=>{
  const {doc,media,hear}=song()
  const [lead,cue,other]=doc.tracks
  const tracks=new Map(doc.tracks.map((t,i)=>[t.id,{channel:i+1,program:0,transpose:0,externalOnly:false}] as const))
  const routed=()=>audibleIds(doc,{offset:0,clock:'off',tracks})
  cue.soloSafe=true
  expect(hear()).toBe(.875)
  expect(routed()).toEqual([lead.id,cue.id,other.id])
  lead.soloed=true
  expect(hear()).toBe(.375)
  expect(routed()).toEqual([lead.id,cue.id])
  expect(traceRoute(doc,cue,0).blocks).toEqual([])
  expect(traceRoute(doc,other,0).blocks).toEqual(['Another track is soloed'])
  cue.muted=true
  expect(hear()).toBe(.125)
  expect(traceRoute(doc,cue,0).blocks).toEqual(['Track muted'])
  expect(routed()).toEqual([lead.id])
  cue.muted=false
  doc.masterMuted=true
  expect(hear()).toBe(0)
  expect(routed()).toEqual([])
  validate(doc,media)
})

it('keeps send and group isolation, level, automation and mute independent of Solo Safe',()=>{
  const {doc,media,hear}=song()
  const [lead,cue]=doc.tracks
  lead.soloed=true
  cue.soloSafe=true
  cue.bus=1
  doc.buses=groups(doc)
  cue.sends=[{bus:0,gain:.5,pre:true,muted:false}]
  expect(hear()).toBe(.5)
  cue.automation=[{frame:0,gain:0}]
  expect(hear()).toBe(.25)
  cue.automation=undefined
  cue.volume=0
  expect(hear()).toBe(.25)
  expect(audibleTrack(doc,cue,true)).toBe(true)
  cue.sends[0].muted=true
  expect(hear()).toBe(.125)
  cue.sends[0].muted=false
  cue.volume=1
  doc.buses[0].soloed=true
  expect(hear()).toBe(.125)
  expect(traceRoute(doc,cue,0).blocks).toEqual(['Outside soloed groups'])
  expect(mixdown(wasm,groupMix(doc,0),media)[0][0]).toBe(.125)
  doc.buses[0].muted=true
  expect(hear()).toBe(0)
  doc.buses[0].muted=false
  cue.muted=true
  expect(hear()).toBe(0)
  validate(doc,media)
})

it('includes safe stems independently without leaking them into other renders',async()=>{
  const {doc,media}=song()
  const [lead,cue]=doc.tracks
  lead.soloed=true
  cue.soloSafe=true
  const {items}=plan(doc,undefined,{...defaults,source:'tracks'})
  expect(items.map(i=>[...i.ids!])).toEqual([[lead.clips[0].id],[cue.clips[0].id]])
  for(const [i,item] of items.entries()){
    const page=await new PageMixer(wasm,{doc,media}).page(0,size,item)
    expect(page.left[0]).toBe([.125,.25][i])
  }
  const selected=plan(doc,undefined,{...defaults,source:'selected',selected:[lead.clips[0].id]})
  expect((await new PageMixer(wasm,{doc,media}).page(0,size,selected.items[0])).left[0]).toBe(.125)
})

it('round trips an opt-in setting through backups, snapshots and mixer presets, restoring earlier isolation by ID',async()=>{
  const {doc,media}=song()
  expect(extras(doc)).toBeUndefined()
  const [lead,cue,other]=doc.tracks
  lead.soloed=true
  const before=captureMix(doc,'Only lead')
  expect(before.snapshots![0].tracks[1]).not.toHaveProperty('soloSafe')
  cue.soloSafe=true
  const after=captureMix(before,'With cue')
  const preset=await importMixPreset(exportMixPreset(after.snapshots![1]))
  const mapped=mapMixPreset(doc,preset,[lead.id,other.id,cue.id])
  expect(mapped.tracks.map(t=>!!t.soloSafe)).toEqual([false,false,true])
  for(const zip of [await archiveAsync(after,media),await editableArchive(after,media)]){
    const {doc:copy,media:pcm}=await unpack(zip)
    expect(copy.tracks.map(t=>t.soloSafe)).toEqual([undefined,true,undefined])
    const [off,on]=copy.snapshots!
    const isolated=recallMix(copy,off)
    expect(mixdown(wasm,isolated,pcm)[0][0]).toBe(.125)
    expect(mixdown(wasm,recallMix(isolated,on),pcm)[0][0]).toBe(.375)
    expect(copy.tracks[1].soloSafe).toBe(true)
  }
})

async function descriptor(zip:Blob){
  const bytes=Buffer.from(await zip.arrayBuffer())
  const at=30+bytes.readUInt16LE(26)
  return JSON.parse(bytes.toString('utf8',at,at+bytes.readUInt32LE(18)))
}

it('transfers the flag only on opted-in native tracks, retaining each template and muted reference',async()=>{
  const {doc,media}=song()
  doc.tracks[0].soloed=true
  doc.tracks[1].soloSafe=true
  const zip=await desktopArrangement(doc,media)
  const data=await descriptor(zip)
  expect(data.tracks[1].soloSafe).toBe(true)
  expect(data.tracks[0]).not.toHaveProperty('soloSafe')
  const copy=await openSession(zip)
  expect(copy.doc.tracks[1].soloSafe).toBe(true)
  expect(mixdown(wasm,copy.doc,copy.media)[0][0]).toBe(.375)
  const reference=await descriptor(await desktopReference(doc,media,{
    render:(state,_signal,progress,range,options)=>renderWav(wasm,state,progress,range,options),
  }))
  expect(reference.tracks[2]).toMatchObject({muted:true,soloed:false,soloSafe:true})
  const template=(soloSafe:unknown)=>new File([JSON.stringify({...data,tracks:[
    {...data.tracks[0],clips:[],soloed:false,soloSafe},
  ]})],'copy.osproj')
  const original=template(true)
  const target=(await inspectTemplate(doc,original)).targets[0]
  expect(target.warning).toMatch(/Solo Safe/)
  expect(target.plain).toBe(false)
  await expect(inspectTemplate(doc,template('false'))).rejects.toThrow(/Solo Safe/)
  const overdub=await desktopOverdub(original,[new Float32Array(size)])
  const next=addTake(overdub.doc,'b','New',0,size)
  next.tracks[1].soloSafe=true
  const returned=await descriptor(await desktopReturn(next,new Map([...overdub.media,['b',media.get('b')!]]),original))
  expect(returned.tracks).toMatchObject([{soloSafe:true},{soloSafe:true}])
})

it('refuses malformed, legacy and protected print settings including preset and snapshot injection',()=>{
  const {doc,media}=song()
  const track=doc.tracks[0]
  const snapshot=captureMix(doc,'Saved').snapshots![0]
  for(const value of [false,0,'true',null]){
    const malformed={...doc,tracks:[{...track,soloSafe:value},...doc.tracks.slice(1)]} as unknown as Session
    expect(()=>validate(malformed,media)).toThrow(/solo-safe/)
    expect(()=>restoreSettings(doc,{version:2,bank:[],tracks:[{id:track.id,soloSafe:value,patterns:[null]}]})).toThrow()
    expect(()=>checkSnapshots([{...snapshot,tracks:[{...snapshot.tracks[0],soloSafe:value}]}])).toThrow()
  }
  expect(()=>restoreSettings(doc,{version:1,tracks:[{id:track.id,soloSafe:true,patterns:[]}]})).toThrow()
  expect(track.soloSafe).toBeUndefined()
  const locked={...doc,desktop:{version:1 as const,projectHash:'a'.repeat(64),trackId:track.id}}
  validate(locked,media)
  expect(()=>restoreSettings(locked,{version:2,bank:[],tracks:[{id:track.id,soloSafe:true,patterns:[null]}]})).toThrow()
  snapshot.tracks[0].soloSafe=true
  expect(()=>recallMix(locked,snapshot)).toThrow()
  expect(()=>validate({...locked,snapshots:[snapshot]},media)).toThrow()
  expect(()=>restoreSettings(locked,{version:2,bank:[],tracks:[],snapshots:[snapshot]})).toThrow()
  track.soloSafe=true
  expect(()=>validate(locked,media)).toThrow(/solo-safe/)
})

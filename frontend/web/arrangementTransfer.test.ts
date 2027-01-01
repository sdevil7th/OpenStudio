import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {preset,styles,type FinishStyle} from '../src/utils/masterFinish'
import {type AssistedMix} from '../src/utils/assistedStrip'
import {archiveAsync,desktopArrangement,desktopOverdub,desktopReturn,openSession,unpack} from './archive'
import {captureMix,recallMix} from './mixSnapshots'
import {defaults,setMeter} from './metronome/preferences'
import {allPieces,replacePhrase,savePlaylist} from './shell/playlist'
import {takePeers} from './shell/takes'
import {mixdown} from './mix'
import {crc32,storedZip} from './stream/containers'
import {addTake,blank,edit,RATE,type Session,type Media} from './session'
import {defaultTone,masters,type MasterStyle} from './render/tone'

const mixer=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const assisted:AssistedMix={version:1,role:'Lead',originalDb:0,appliedDb:-3,originalPan:0,appliedPan:.1,
  strip:{low:-1.5,high:2,compression:.25}}
function fixture(){
  const doc=addTake(blank(true),'one','Voice',0,1600)
  const media:Media=new Map([['one',[Float32Array.from({length:1600},(_,i)=>.3*Math.sin(i*.31))]]])
  doc.tempo=105.5
  doc.tempoIntent='detected'
  doc.tempoMarkers=[{id:'m',tempo:124.3,frame:125}]
  doc.metronome=setMeter(defaults,7,8)
  doc.meterMarkers=[{id:'s',frame:200,numerator:3,denominator:4,accents:[true,false,false]}]
  doc.master=.7
  doc.notes='Private notes'
  doc.tracks[0].pan=.1
  doc.tracks[0].volume=10**(-3/20)
  doc.tracks[0].assistedMix=structuredClone(assisted)
  doc.tone={...defaultTone,style:'Neutral',finish:preset('Clarity')}
  return {doc,media}
}
const bundle=async(doc:Session,media:Media)=>desktopArrangement(doc,media)
interface Descriptor {
  tracks:Array<{armed:boolean;trackFXPaths?:string[];volumeDB:number;assistedMix:{strip:{high:number}};
    clips:Array<{filePath:string;volumeDB:number}>}>
  masterFinish:{version:number;bypass:boolean}
  studioMix:{notes?:string;tone:{finish:{style:string}}}
  tempoIntent:string
  timeSignature:{numerator:number}
}
async function rewrite(file:Blob,edit:(obj:Descriptor)=>void) {
  const bytes=Buffer.from(await file.arrayBuffer())
  const zip=storedZip()
  let first=0
  while(bytes.readUInt32LE(first)===0x04034b50){
    const start=first+30+bytes.readUInt16LE(first+26),stop=start+bytes.readUInt32LE(first+18)
    const path=bytes.toString('utf8',first+30,start)
    let body=bytes.slice(start,stop)
    if(!first) {
      const obj=JSON.parse(body.toString())
      edit(obj)
      body=Buffer.from(JSON.stringify(obj))
    }
    zip.append(path,new Blob([body]),crc32(body))
    first=stop
  }
  return zip.finish()
}

it('explicitly opens all nine desktop finishes with marker precision and no duplicated processing',async()=>{
  const {doc,media}=fixture()
  for(const style of Object.keys(styles) as FinishStyle[]){
    doc.tone!.finish=preset(style)
    const file=await bundle(doc,media)
    const original=Buffer.from(await file.arrayBuffer())
    expect(original.includes('Private notes')).toBe(false)
    await expect(unpack(file)).rejects.toThrow(/unsupported/i)
    const opened=await openSession(file)
    expect(opened.doc).toMatchObject({tempo:105.5,tempoIntent:'detected',tempoMarkers:doc.tempoMarkers,
      meterMarkers:doc.meterMarkers,metronome:{numerator:7,denominator:8},tone:doc.tone,master:.7})
    expect(opened.doc.tracks[0].assistedMix).toEqual(assisted)
    expect(mixdown(mixer,opened.doc,opened.media)).toEqual(mixdown(mixer,doc,media))
    const reopened=await openSession(await archiveAsync(opened.doc,opened.media))
    expect(reopened.doc.tone).toEqual(doc.tone)
  }
})

it('keeps active legacy tone, buses, automation and sliced curves in an original desktop ZIP',async()=>{
  const {doc,media}=fixture()
  doc.tracks[0].clips[0].level={gain:1.3,muted:false,skip:0,span:1600,fadeIn:800,fadeOut:0,fadeInShape:1}
  doc.tracks[0].automation=[{frame:0,gain:.7},{frame:570,gain:.3}]
  doc.buses=Array.from({length:4},()=>({name:'Group',gain:.5,pan:.2,muted:false}))
  doc.tracks[0].bus=1
  const split=edit(doc,doc.tracks[0].clips[0].id,'split',313)
  for(const style of Object.keys(masters) as MasterStyle[]){
    split.tone={...defaultTone,style}
    const opened=await openSession(await bundle(split,media))
    expect(opened.doc.tone).toEqual(split.tone)
    expect(opened.doc.tracks[0].volume).toBe(split.tracks[0].volume)
    expect(opened.doc.tracks[0].clips[1].level).toEqual(split.tracks[0].clips[1].level)
    expect(mixdown(mixer,opened.doc,opened.media)).toEqual(mixdown(mixer,split,media))
  }
})

it('normalizes inactive fade defaults and tolerates only rounding noise in derived dB',async()=>{
  const {doc,media}=fixture()
  doc.tracks[0].clips[0].level={gain:.7,muted:false,skip:0,span:1600,fadeIn:80,fadeOut:0,
    fadeInShape:0,fadeOutShape:1}
  const archive=await bundle(doc,media)
  const change=(amount:number)=>rewrite(archive,d=>{d.tracks[0].clips[0].volumeDB+=amount})
  const opened=await openSession(await change(1e-14))
  expect(opened.doc.tracks[0].clips[0].level).toEqual({gain:.7,muted:false,skip:0,span:1600,fadeIn:80,fadeOut:0})
  await expect(openSession(await change(.01))).rejects.toThrow(/Incompatible/)
})

it('blocks future settings, unknown native fields and inconsistent projections even with valid CRCs',async()=>{
  const {doc,media}=fixture()
  const file=await bundle(doc,media)
  for(const change of [
    d=>{d.tracks[0].armed=true},
    d=>{Object.assign(d.tracks[0].clips[0],{locked:1})},
    d=>{Object.assign(d.tracks[0].clips[0],{groupId:'../lock'})},
    d=>{d.tracks[0].trackFXPaths=['plugin']},
    d=>{d.tracks[0].volumeDB=0},
    d=>{d.tracks[0].assistedMix.strip.high=100},
    d=>{d.studioMix.notes='no'},
    d=>{d.masterFinish.version=12},
    d=>{d.studioMix.tone.finish.style='Fire'},
    d=>{d.masterFinish.bypass=true},
    d=>{d.tempoIntent='new'},
    d=>{d.timeSignature.numerator=2**32},
    d=>{d.tracks[0].clips[0].filePath='../source.wav'},
  ] as Array<(data:Descriptor)=>void>) await expect(openSession(await rewrite(file,change))).rejects.toThrow()
  const cancel=new AbortController()
  cancel.abort()
  await expect(openSession(file,cancel.signal)).rejects.toMatchObject({name:'AbortError'})
})

it('restores only timing on a rendered desktop mix and transfers newly assisted channels independently',async()=>{
  const {doc,media}=fixture()
  const bytes=Buffer.from(await (await bundle(doc,media)).arrayBuffer())
  const from=30+bytes.readUInt16LE(26)
  const text=bytes.toString('utf8',from,from+bytes.readUInt32LE(18))
  const descriptor=new Blob([text])
  const print=await desktopOverdub(descriptor,[new Float32Array(RATE)])
  expect(print.doc).toMatchObject({tempo:105.5,tempoIntent:'inherited',tempoMarkers:doc.tempoMarkers,metronome:{numerator:7,denominator:8}})
  expect(print.doc.tone).toBeUndefined()
  expect(print.doc.tracks[0].assistedMix).toBeUndefined()
  const imported=captureMix(print.doc,'Imported').snapshots![0]
  imported.tracks[0].assistedMix=assisted
  expect(()=>recallMix(print.doc,imported)).toThrow(/locked/)
  const takes=addTake(print.doc,'add','New',0,128)
  Object.assign(takes.tracks[1],{pan:.1,phase:true,recordSafe:true,assistedMix:assisted})
  const result=await desktopReturn(takes,print.media.set('add',[new Float32Array(128)]),descriptor)
  const b=Buffer.from(await result.arrayBuffer()),at=30+b.readUInt16LE(26)
  const data=JSON.parse(b.toString('utf8',at,at+b.readUInt32LE(18)))
  expect(data.masterFinish).toEqual(doc.tone!.finish)
  expect(data.tracks[0]).toEqual(JSON.parse(text).tracks[0])
  expect(data.tracks[1]).toMatchObject({assistedMix:assisted,pan:.1,recordSafe:true,phaseInverted:true})
})

it('distinguishes a legacy mixer snapshot from explicit dry recall after a backup',async()=>{
  const {doc,media}=fixture()
  const saved=captureMix(doc,'Voice')
  delete saved.tracks[0].assistedMix
  const dry=captureMix(saved,'No processing')
  const restored=await unpack(await archiveAsync(dry,media))
  const [wetSnapshot,drySnapshot]=restored.doc.snapshots!
  const wet=recallMix(restored.doc,wetSnapshot)
  expect(wet.tracks[0].assistedMix).toEqual(assisted)
  expect(recallMix(wet,drySnapshot).tracks[0].assistedMix).toBeUndefined()
  delete drySnapshot.tracks[0].assistedMix
  expect(recallMix(wet,drySnapshot).tracks[0].assistedMix).toEqual(assisted)
})

it('offers an explicit print-only fallback and keeps unsupported desktop timing intact on return',async()=>{
  const original={version:'1.2.0',mediaPathMode:'project-relative-v1',
    tracks:[{id:'original',clips:[{id:'track',startTime:0,duration:1}]}]}
  for(const timing of [{tempo:123.45},{tempo:320},{timeSignature:{numerator:36,denominator:8}},
    {tempo:137,tempoMarkers:[{id:'a',time:.5,tempo:123},{id:'b',time:.5,tempo:110}]}]){
    const descriptor=new Blob([JSON.stringify({...original,...timing})])
    const printed=await desktopOverdub(descriptor,[new Float32Array(RATE)])
    expect(printed.timingWarning).toMatch(/120 BPM, 4\/4/)
    expect(printed.doc.tempo).toBeUndefined()
    expect(printed.doc.tempoMarkers).toBeUndefined()
    const takes=addTake(printed.doc,'new','Overdub',0,128)
    const zip=await desktopReturn(takes,printed.media.set('new',[new Float32Array(128)]),descriptor)
    const bytes=Buffer.from(await zip.arrayBuffer()),start=30+bytes.readUInt16LE(26)
    expect(JSON.parse(bytes.toString('utf8',start,start+bytes.readUInt32LE(18)))).toMatchObject(timing)
  }
})

it('keeps clip locks, linked cuts and aligned playlist alternates in an original desktop ZIP',async()=>{
  const base=addTake(blank(true),'base','Take one',0,RATE)
  const doc=addTake(base,'alt','Take two',0,RATE)
  const [a,b]=doc.tracks
  const media:Media=new Map([
    ['base',[new Float32Array(RATE).fill(.12)]],
    ['alt',[new Float32Array(RATE+100).fill(.09)]]
  ])
  Object.assign(b.clips[0],{offset:100,locked:true,groupId:'pair'})
  a.clips[0].groupId='pair'
  const draft=replacePhrase(allPieces(a),b,{from:12000,to:36000})
  const saved=savePlaylist(doc,a,new Set([a.id,b.id]),draft,'Comp',10)
  const file=await bundle(saved.doc,media)
  const bytes=Buffer.from(await file.arrayBuffer()), at=30+bytes.readUInt16LE(26)
  const descriptor=JSON.parse(bytes.toString('utf8',at,at+bytes.readUInt32LE(18)))
  expect(descriptor.tracks[1].clips[0]).toMatchObject({locked:true,groupId:'pair'})
  const opened=await openSession(file)
  const [baseAgain,second,comp]=opened.doc.tracks
  expect(baseAgain.clips[0].groupId).toBe('pair')
  expect(second.clips[0]).toMatchObject({locked:true,groupId:'pair',offset:100})
  expect(()=>edit(opened.doc,second.clips[0].id,'delete',0)).toThrow(/unlock/i)
  expect(comp.layers).toBe(true)
  expect(comp.clips).toEqual(saved.track.clips)
  expect(takePeers(opened.doc,comp).map(t=>t.id)).toEqual(takePeers(saved.doc,saved.track).map(t=>t.id))
  expect(mixdown(mixer,opened.doc,opened.media)).toEqual(mixdown(mixer,saved.doc,media))
})

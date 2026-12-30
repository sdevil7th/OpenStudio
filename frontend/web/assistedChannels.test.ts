import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {addTake,blank,diskCopy,end,validate,type Media} from './session'
import {mixdown} from './mix'
import {planBalance} from './mixBalance'
import {archiveAsync,unpack} from './archive'
import {groups} from './groups'
import {levels,LiveMix} from './stream/liveMix'
import {ChannelPages} from './stream/channelPages'
import {PAGE_FRAMES} from './stream/reader'
import {PageMixer} from './stream/render'
import {AssistedStrip,checkAssistedMix,type AssistedMix} from '../src/utils/assistedStrip'
import {proposal,suggest,channelAdvice} from '../src/utils/mixProposal'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const settings={low:-1.5,high:1,compression:.45}
const mix:AssistedMix={version:1,originalDb:0,originalPan:0,appliedDb:-3,appliedPan:.15,role:'Backing',strip:settings}
const frames=PAGE_FRAMES
function fixture(){
  const source=[Float32Array.from({length:frames},(_,i)=>.55*Math.sin(.26*i)),
    Float32Array.from({length:frames},(_,i)=>.32*Math.cos(.013*i))]
  const media:Media=new Map([['sound',diskCopy(source)]])
  const doc=addTake(blank(),'sound','Lead',0,frames)
  return {doc,media,source}
}

it('binds repeat proposals to the original fader, detects manual changes and rejects forged settings',()=>{
  const base={name:'Backing',id:'id',db:0,pan:0,rms:.42,peak:.95,ceiling:0}
  const row={...suggest(base),allowPan:true,eq:true,compress:true}
  const result=proposal(row,false,1)
  expect(result.db).toBe(-3)
  expect(result.pan).toBe(.15)
  expect(result.strip?.compression).toBeGreaterThan(0)
  const again=suggest({...base,db:20*Math.log10(10**(result.db/20)),pan:result.pan,previous:result.assistedMix})
  expect(proposal({...again,allowPan:true},false,1).changed).toBe(false)
  const manual=suggest({...again,db:-8})
  expect(manual.pin).toBe(true)
  expect(proposal(manual,true,0).changed).toBe(false)
  expect(proposal({...manual,pin:false},true,0).assistedMix?.originalDb).toBe(-8)
  expect(()=>checkAssistedMix({...mix,strip:{...settings,compression:Infinity}})).toThrow()
  expect(()=>checkAssistedMix({...mix,appliedPan:.3})).toThrow()
  expect(()=>checkAssistedMix({...mix,originalDb:-11})).toThrow()
  expect(()=>checkAssistedMix({...mix,strip:{...settings,low:-3.1}})).toThrow()
})

it('samples actual spectral balance without modifying source audio or processing protected channels',async()=>{
  const {doc,media,source}=fixture()
  const before=source[0].slice()
  const control=new AbortController()
  const measure=()=>planBalance({doc,media},control.signal,true)
  const [stats]=await measure()
  expect(stats.spectrum?.low).toBeGreaterThan(0)
  expect(stats.spectrum?.high).toBeGreaterThan(0)
  expect(source[0]).toEqual(before)
  const row=suggest({...stats,pan:0,db:0,ceiling:0})
  expect(channelAdvice({...row,spectrum:{low:.9,high:.01}}).low).toBeLessThan(
    channelAdvice({...row,spectrum:{low:.1,high:.01}}).low)
  doc.tracks[0].recordSafe=true
  expect(await measure()).toHaveLength(0)
  delete doc.tracks[0].recordSafe
  doc.tracks[0].panLine=[{frame:50,gain:.25}]
  expect(await measure()).toHaveLength(0)
})

it('retains one strip in editable ZIP and matches stereo, gaps, layers, send and insert processing in all paths',async()=>{
  const {doc,media,source}=fixture()
  const t=doc.tracks[0]
  t.assistedMix=mix
  t.volume=10**(-3/20); t.pan=.15
  t.layers=true
  t.clips.push({...t.clips[0],id:'layer',start:202,length:1000,level:{gain:.5,muted:false,skip:0,span:1000,fadeIn:123,fadeOut:44}},
    {...t.clips[0],id:'last',start:2*frames})
  t.inserts={bypass:false,width:.85,drive:.1,mix:.4}
  t.sends=[{bus:1,gain:.12,pre:true,muted:false}]
  doc.buses=groups(doc)
  validate(doc,media)
  const opened=await unpack(await archiveAsync(doc,media))
  expect(opened.doc.tracks[0].assistedMix).toEqual(mix)
  // Editable archives may encode PCM. Use the same raw samples for all paths.
  const memory:Media=new Map([['sound',source]])
  const expected=mixdown(wasm,doc,memory)
  const channels=new ChannelPages(wasm,{doc,media})
  const live=new LiveMix(levels(doc))
  const mixer=new PageMixer(wasm,{doc,media})
  let error=0
  for(let start=0;start<end(doc);start+=frames){
    const page=await mixer.page(start,end(doc))
    const raw=await channels.page(start,end(doc))
    const l=new Float32Array(frames),r=l.slice()
    for(let i=0;i<frames;i+=131)live.render(raw.channels!,frames,i,l,r,i,Math.min(131,frames-i),start+i)
    for(let i=0;i<frames;i++){
      error=Math.max(error,Math.abs(l[i]-page.left[i]),Math.abs(r[i]-page.right[i]),
        Math.abs(l[i]-expected[0][start+i]),Math.abs(r[i]-expected[1][start+i]))
    }
  }
  expect(error).toBeLessThan(2e-6)
  expect(Math.abs(expected[0][frames])).toBeGreaterThan(1e-5)
  const seek=await mixer.page(0,frames)
  expect([...seek.left]).toEqual([...expected[0].slice(0,frames)])
})

it('preserves linked stereo ratios and clears dynamics and EQ on seek',()=>{
  const stage=new AssistedStrip(settings)
  for(let i=0;i<20000;i++)stage.sample(.96,-.48)
  expect(stage.left).toBeLessThan(.96)
  expect(stage.right).toBeCloseTo(stage.left*-.5,8)
  stage.reset();stage.sample(0,0)
  expect(stage.left).toBe(0);expect(stage.right).toBe(0)
})

it('starts each export with a clean strip even if its range abuts the previous output',async()=>{
  const {doc,media}=fixture()
  doc.tracks[0].assistedMix=mix
  const mixer=new PageMixer(wasm,{doc,media})
  await mixer.page(0,1234,{from:0,to:1234,name:'first',bytes:0})
  const part={from:1234,to:4096,name:'second',bytes:0}
  const page=await mixer.page(1234,4096,part)
  const clean=await new PageMixer(wasm,{doc,media}).page(1234,4096,part)
  expect(page.left).toEqual(clean.left)
  expect(page.right).toEqual(clean.right)
})

it('saves an explicit role edit at the fader cap and leaves pinned roles alone',()=>{
  const previous:AssistedMix={version:1,role:'Lead',originalDb:0,appliedDb:-3,originalPan:0,appliedPan:0}
  const row=suggest({name:'Voice',id:'1',rms:.4,peak:.9,ceiling:0,pan:0,db:-3,previous})
  const changed=proposal({...row,role:'Backing'},false,0)
  expect(changed.changed).toBe(true)
  expect(changed.assistedMix?.role).toBe('Backing')
  expect(changed.db).toBe(-3)
  expect(proposal({...row,pin:true,role:'Backing'},false,0).changed).toBe(false)
})

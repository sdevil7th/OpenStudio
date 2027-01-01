import { readFileSync } from 'node:fs'
import { it,expect } from 'vitest'
import { addTake,blank,diskCopy,edit,validate,type Media } from './session'
import { editClips } from './shell/selection'
import { levelFor,setLevel } from './clipLevel'
import { mixdown } from './mix'
import { PageMixer,renderWav } from './stream/render'
import { extras,restoreSettings } from './settings'
import { archive,unpack } from './archive'
import { wav } from './wav'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
const audio=[new Float32Array(64).fill(.5)]
const media=new Map([['a',audio]])
const disk:Media=new Map([['a',diskCopy(audio)]])
const doc=addTake(blank(),'a','Take',0,64)
const clip=doc.tracks[0].clips[0]
const level={ ...levelFor(clip),gain:.5,fadeIn:16,fadeOut:8 }
const adjusted=setLevel(doc,clip,'Lead',level)

it('respects non-destructive gain and mute, and preserves both ramps at split and seek boundaries',async()=>{
  const expected=mixdown(wasm,adjusted,media)
  expect([0,4,16,55,59,63].map(i=>expected[0][i])).toEqual([0,.0625,.25,.25,.125,0])
  const single=edit(adjusted,clip.id,'split',4)
  const grouped=editClips({doc:single,media},new Set([single.tracks[0].clips[1].id]),'split',59,
    {snap:false,division:'beat',tempo:120,meter:{numerator:4,denominator:4},musical:true}).state.doc
  expect(mixdown(wasm,grouped,media)).toEqual(expected)
  const seek=await new PageMixer(wasm,{doc:grouped,media:disk}).page(7,63)
  expect(seek.left).toEqual(expected[0].slice(7,63))
  expect(new Uint8Array(await (await renderWav(wasm,{doc:grouped,media:disk})).arrayBuffer())).toEqual(new Uint8Array(wav(expected)))
  const trimmed=edit(adjusted,clip.id,'trim-start',11)
  expect(mixdown(wasm,trimmed,media)[0].slice(11)).toEqual(expected[0].slice(11))
  expect(mixdown(wasm,setLevel(doc,clip,'Quiet',{...level,muted:true}),media)[0]).toEqual(new Float32Array(64))
  expect(clip.level).toBeUndefined()
})

it('crossfades two overlapping clips in a single change and recovers clip levels and take groups from ZIP',async()=>{
  const two=addTake(doc,'a','Second',47,64)
  const target=two.tracks[1].clips[0]
  const next=setLevel(two,clip,'First',levelFor(clip),target.id)
  next.tracks[0].takeGroup='set-1'
  next.tracks[1].takeGroup='set-1'
  expect(next.tracks[0].clips[0].level?.fadeOut).toBe(16)
  expect(next.tracks[1].clips[0].level?.fadeIn).toBe(16)
  expect(mixdown(wasm,next,media)[0]).toEqual(new Float32Array(111).fill(.5))
  const opened=await unpack(archive(next,media))
  expect(opened.doc.tracks.map(t=>t.takeGroup)).toEqual(['set-1','set-1'])
  expect(opened.doc.tracks.map(t=>t.clips[0].level)).toEqual(next.tracks.map(t=>t.clips[0].level))
  expect(mixdown(wasm,opened.doc,opened.media)).toEqual(mixdown(wasm,next,media))
})
it('rejects invalid levels, timing, partners, group IDs and protected desktop edits',()=>{
  const locked={...doc,desktop:{version:1 as const,projectHash:'a'.repeat(64),trackId:doc.tracks[0].id}}
  expect(()=>setLevel(locked,clip,'Locked',level)).toThrow('locked')
  expect(()=>setLevel(doc,clip,'Invalid',level,'missing')).toThrow('overlapping')
  for(const bad of [{gain:2.1},{muted:1},{span:1},{skip:-1},{fadeIn:60},{fadeOut:.5},{unknown:true}]) {
    const settings=extras(adjusted)!
    Object.assign(settings.tracks[0].levels![0]!,bad)
    expect(()=>restoreSettings(structuredClone(doc),settings)).toThrow()
  }
  const invalid=structuredClone(doc)
  invalid.tracks[0].takeGroup='bad/group'
  expect(()=>validate(invalid,media)).toThrow()
  expect(()=>restoreSettings(structuredClone(locked),extras(adjusted))).toThrow()
})

it('exports an exact interval across disk pages with fades, absolute automation and bounded progress',async()=>{
  const count=192000
  const doc=addTake(blank(),'a','Recording',0,count)
  const samples=[new Float32Array(count).fill(.25)]
  const clip=doc.tracks[0].clips[0]
  clip.level={...levelFor(clip),fadeIn:24000,fadeOut:24000}
  doc.tracks[0].automation=[{frame:48000,gain:.3},{frame:165000,gain:.8}]
  const state={doc,media:new Map([['a',diskCopy(samples)]])}
  const expected=mixdown(wasm,doc,new Map([['a',samples]]))
  const range={from:639,to:count-113}
  const fractions:number[]=[]
  const result=await renderWav(wasm,state,n=>fractions.push(n),range)
  const reference=wav(expected.map(plane=>plane.slice(range.from,range.to)))
  expect(Buffer.compare(Buffer.from(await result.arrayBuffer()),Buffer.from(reference))).toBe(0)
  expect(fractions.length).toBeGreaterThan(1)
  expect(fractions.at(-1)).toBe(1)
  for (const bad of [{from:-1,to:0},{from:3,to:3},{from:2,to:count+1},{from:1.2,to:33}])
    await expect(renderWav(wasm,state,undefined,bad)).rejects.toThrow('range')
})

it('keeps the desktop fade functions sample-aligned after cuts, normalization and stretched-edge rebase',async()=>{
  const {fadeCurve}=await import('../src/utils/fadeUtils')
  const {resizeLevel,rampAt}=await import('./clipLevel')
  const {normalizeAudio}=await import('./clipAudio')
  for(const shape of [0,1,2,3,4]) {
    const config={...level,fadeInShape:shape,fadeOutShape:shape}
    const next=setLevel(doc,clip,'Take',config)
    for(let n=0;n<64;n++) {
      const t=n<16?n/16:n>55?(63-n)/8:1
      expect(rampAt(config,n)).toBe(fadeCurve(t,shape))
    }
    const divided=edit(next,clip.id,'split',9)
    const output=mixdown(wasm,next,media)
    expect(mixdown(wasm,divided,media)).toEqual(output)
    expect((await new PageMixer(wasm,{doc:divided,media:disk}).page(5,63)).left).toEqual(output[0].slice(5,63))
    const restored=await unpack(archive(divided,media))
    expect(mixdown(wasm,restored.doc,restored.media)).toEqual(output)
    const short=resizeLevel(next.tracks[0].clips[0],14)!
    expect(short.fadeInShape??0).toBe(shape)
    expect(short.fadeOutShape).toBeUndefined()
    const click=new Float32Array(64)
    click[8]=1
    const normalized=await normalizeAudio({doc:next,media:new Map([['a',[click]]])},clip.id,-18,1<<20)
    expect(mixdown(wasm,normalized.doc,normalized.media)[0][8]).toBeCloseTo(10**(-18/20),6)
  }
})
it('paired equal-power overlap has constant summed power, permits different slopes and protects partner locks',()=>{
  const two=addTake(doc,'a','Second',47,64)
  const target=two.tracks[1].clips[0]
  const options={...levelFor(clip),fadeOutShape:1}
  const cross=setLevel(two,clip,'First',options,target.id)
  const render=(i:number)=>mixdown(wasm,{...cross,tracks:[cross.tracks[i]]},media)[0]
  const a=render(0),b=render(1)
  for(let frame=47;frame<64;frame++) expect(a[frame]**2+b[frame]**2).toBeCloseTo(.25,7)
  const asym=setLevel(two,clip,'First',options,target.id,4)
  expect(asym.tracks[1].clips[0].level?.fadeInShape).toBe(4)
  expect(()=>setLevel(two,clip,'First',options,target.id,-1)).toThrow()
  target.locked=true
  expect(()=>setLevel(two,clip,'First',options,target.id)).toThrow()
  expect(clip.level).toBeUndefined()
})
it('does not accept malformed curve identifiers in project settings',()=>{
  for(const fadeInShape of [-1,5,.25,'2',true,null,NaN]) {
    const settings=structuredClone(extras(adjusted)!)
    Object.assign(settings.tracks[0].levels![0]!,{fadeInShape})
    expect(()=>restoreSettings(structuredClone(doc),settings)).toThrow()
  }
})

import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { validatePattern, emptyPattern } from './pattern'
import {factoryKit,kitPresets} from './kit'
import { starters } from './starters'
import {factorySynth,synthPresets} from './synth'
import {factoryAcoustic,acousticPresets} from './acoustic'
import { VoiceBank } from './render'
import { repeatPattern } from './arrange'
import { addTake, blank } from '../session'
import { archive, unpack } from '../archive'
import { transform } from './transform'

const native = readFileSync(new URL('../../../Source/BuiltInInstrumentFactoryPresets.h',import.meta.url),'utf8')
const wasm = new WebAssembly.Module(readFileSync(new URL('./voices.wasm', import.meta.url)))
const bank = new VoiceBank(wasm)
const context = {frame:0,commit:async()=>{},state:{doc:blank(),media:new Map()},budget:67108864}
it('keeps all original and Studio preset names and controls aligned with the approved desktop header',()=>{
  const entries=[...native.matchAll(/\{ "OpenStudio ([^"]+)", "Factory - Starter ([^"]+)", "[^"]+", "[^"]+", \{ ([^}]+) \}(?:, true)? \}/g)]
  expect(entries.length).toBe(30)
  expect(Object.keys(starters)).toEqual(entries.map(m=>m[2]))
  for (const [,family,key,values] of entries) {
    expect(starters[key].family).toBe(family)
    expect(starters[key].controls).toEqual(values.split(',').map(v=>parseFloat(v)))
  }
})
it.each(Object.keys(starters))('plays, repeats and reopens the portable %s voice',async starter=>{
  const voice=starters[starter].voice
  const pitch=voice==='drums'?36:60
  const pattern=validatePattern({...emptyPattern(),voice,starter,
    notes:[{pitch,velocity:100,step:0,length:1}]})
  const pcm=bank.renderPattern(pattern)
  expect(pcm.every(Number.isFinite) && pcm.some(Boolean)).toBe(true)
  expect(bank.audition(voice,pitch,100,starter)).not.toEqual(bank.audition(voice,pitch,100))
  const plan=repeatPattern(context,pattern,2)
  expect(plan.lanes[0].segments.every(s=>s.pattern.starter===starter)).toBe(true)
  const doc=addTake(blank(),'a',starter,0,pcm.length)
  doc.tracks[0].clips[0].pattern=pattern
  const opened=await unpack(archive(doc,new Map([['a',[pcm]]])))
  expect(opened.doc.tracks[0].clips[0].pattern).toEqual(pattern)
})
it('guards factory state and performs bounded selection transforms without mutating notes',()=>{
  expect(()=>validatePattern({...emptyPattern(),starter:'Round bass'})).toThrow()
  expect(()=>validatePattern({...emptyPattern(),starter:'constructor'})).toThrow()
  const pattern={...emptyPattern(),notes:[{pitch:60,step:1,length:2,velocity:90},{pitch:72,step:5,length:1,velocity:125}]}
  const selection={first:0,last:7,steps:0,semitones:0,velocity:0,copy:false}
  const apply=(operation:Parameters<typeof transform>[1]['operation'])=>
    transform(pattern,{...selection,operation,length:3}).next.notes
  expect(apply('minor').map(n=>n.pitch)).toEqual([60,63,67,72,75,79])
  expect(apply('legato').map(n=>n.length)).toEqual([4,11])
  expect(apply('invert').map(n=>n.pitch)).toEqual([72,60])
  expect(apply('reverse').map(n=>n.step)).toEqual([2,5])
  expect(apply('length').map(n=>n.length)).toEqual([3,3])
  expect(pattern.notes[0].length).toBe(2)
})
it.each([...synthPresets,...acousticPresets])('keeps %s identical when applying untouched factory settings',starter=>{
  const voice=starters[starter].voice
  const preset={...emptyPattern(),voice,starter,notes:[{pitch:55,step:0,length:5,velocity:110}]}
  const synth=synthPresets.includes(starter)?factorySynth(starter):undefined
  const acoustic=synth?undefined:factoryAcoustic(starter)
  const explicit={...preset,...(synth?{synth}:{acoustic})}
  expect(bank.audition(voice,55,110,starter)).toEqual(bank.audition(voice,55,110,starter,synth,undefined,acoustic))
  const original=bank.renderPattern(preset)
  expect(Buffer.from(original.buffer)).toEqual(Buffer.from(bank.renderPattern(explicit).buffer))
  const limit=5*6000
  expect(original.subarray(limit).some(x=>x!==0)).toBe(true)
})
it('matches the native factory output trims without changing custom settings',()=>{
  for(const [starter,patch,id] of [
    ...synthPresets.map(name=>[name,factorySynth(name),'Synth'] as const),
    ...kitPresets.map(name=>[name,factoryKit(name),'Kit'] as const),
    ...acousticPresets.map(name=>[name,factoryAcoustic(name),starters[name].family==='Piano'?'Piano':'Guitar'] as const)
  ]){
    expect(native,starter).toContain('float classic'+id+'Db = '+patch.outputGain+'.f;')
    expect(native,starter).toContain('p->outputGain = classic'+id+'Db;')
  }
})

it('lets the classic pad crest and ring in Browse, with a smooth, bounded response on live fallback',()=>{
  const name='Soft pad'
  const synth=factorySynth(name)
  const long=bank.audition('pad',60,100,name)
  expect(long.length).toBe((450+synth.attackMs+synth.releaseMs)*48)
  expect(long.subarray(21600,43200).some(x=>Math.abs(x)>.01)).toBe(true)
  expect(long.subarray(48000).some(x=>Math.abs(x)>.002)).toBe(true)
  const short=bank.audition('pad',60,100,name,synth,undefined,undefined,undefined,true)
  expect(short.length).toBe(24000)
  for(const data of [short,long]){
    expect(Math.abs(data.at(-1)!)).toBe(0)
    expect(data.every(Number.isFinite)).toBe(true)
  }
})

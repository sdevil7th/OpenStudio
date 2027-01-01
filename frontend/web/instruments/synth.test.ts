import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { archiveAsync, unpack as open } from '../archive'
import { blank, PROJECT_LIMIT } from '../session'
import { materializeSequence, repeatPattern } from './arrange'
import { emptyPattern, localStep, validatePattern, type Pattern } from './pattern'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
import { starters } from './starters'
import { factorySynth, ids, loadPreset, parameters, presetFile, readSynth, synthPresets, type Synth } from './synth'

const module=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank=new VoiceBank(module)
const name='Clear lead'
const base=factorySynth(name)
const note={step:0,length:4,pitch:69,velocity:96}
const fixture:Pattern={...emptyPattern(),voice:'lead',starter:name,synth:base,notes:[note]}
const bytes=(audio:Float32Array)=>Buffer.from(audio.buffer,audio.byteOffset,audio.byteLength)

it('binds desktop parameter ranges, enum choices, defaults and all factory values',()=>{
  const header=readFileSync(new URL('../../../Source/BuiltInEffects2.h',import.meta.url),'utf8')
  const engine=readFileSync(new URL('../../../Source/AudioEngine.cpp',import.meta.url),'utf8')
  const descriptor=header.slice(header.indexOf('class OpenStudioBasicSynthInstrument')).split('\n')
  const lines=engine.split('\n')
  expect(ids.length).toBe(27)
  for (const id of ids) {
    const line=lines.find(s=>s.includes('"'+id+'"') && s.includes('synth->'+id+'.load()'))
      ?? descriptor.find(s=>s.includes('&OpenStudioBasicSynthInstrument::'+id+' }'))
    const values=line?.split(',').map(text=>parseFloat(text.trim()))
    const {min,max,label}=parameters[id]
    expect(line).toContain('"'+label+'"')
    expect(values?.slice(line?.includes('addContinuousParam')?4:3,line?.includes('addContinuousParam')?6:5)).toEqual([min,max])
  }
  expect(synthPresets).toEqual(['Round bass','Soft pad','Glass pluck','Clear lead'])
  // Inherited modulation defaults live in field 6 of each desktop descriptor.
  const defaults=Object.fromEntries(ids.slice(ids.indexOf('filterMode')).map(id=>{
    const control=descriptor.find(line=>line.includes('&OpenStudioBasicSynthInstrument::'+id+' }'))
    expect(control,id).toBeDefined()
    return [id,parseFloat(control?.split(',')[5] ?? '')]
  }))
  for (const key of synthPresets) {
    const patch=readSynth(factorySynth(key))
    expect(ids.slice(0,8).map(id=>patch[id])).toEqual(starters[key].controls)
    expect(patch).toMatchObject({oscillatorAShape:0,oscillatorBShape:1,detuneCents:7,noiseLevel:0,outputGain:-15})
    expect(patch).toMatchObject(defaults)
  }
})

it.each(synthPresets)('uses desktop Legacy brightness for %s and preserves explicit low-pass patches',async starter=>{
  const synth=factorySynth(starter)
  const p={...fixture,voice:starters[starter].voice,starter,synth}
  const run=(settings:Synth)=>bytes(bank.renderPattern({...p,synth:settings}))
  const legacy=run(synth)
  expect(synth.filterMode).toBe(0)
  expect(run({...synth,filterCutoff:100}).equals(legacy)).toBe(true)
  expect(run({...synth,brightness:0}).equals(legacy)).toBe(false)
  const lowPass={...synth,filterMode:1}
  const saved=await loadPreset(presetFile({starter,synth:lowPass}))
  expect(saved.synth).toEqual(lowPass)
  expect(run(saved.synth).equals(legacy)).toBe(false)
  expect(unpack(pack({...p,synth:lowPass})).synth).toEqual(lowPass)
})

it('validates every control and the associated starter before loading any external values',async()=>{
  expect(()=>factorySynth('Studio kit')).toThrow()
  for (const id of ids) {
    const {min,max,choices}=parameters[id]
    for (const value of [min-1,max+1,NaN,Infinity,null,'0',...(choices?[.25]:[])])
      expect(()=>validatePattern({...fixture,synth:{...base,[id]:value}})).toThrow(/Synth/)
  }
  for (const update of [{synth:{...base,injected:true}},{synth:undefined},{synth:null},{starter:undefined},
    {starter:'Studio kit',voice:'drums'},{starter:'Studio keys',voice:'keys'}]) {
    expect(()=>validatePattern({...fixture,...update})).toThrow()
    expect(()=>unpack({...pack(fixture),...update})).toThrow()
  }
  const patch={starter:name,synth:base}
  expect(await loadPreset(presetFile(patch))).toEqual(patch)
  for (const change of [{version:2},{format:'zip'},{starter:'constructor'},{synth:[]},{extra:true}]) {
    const blob=new Blob([JSON.stringify({format:'openstudio-basic-synth',version:1,...patch,...change})])
    await expect(loadPreset(blob)).rejects.toThrow(/valid/)
  }
  await expect(loadPreset(new Blob([' '.repeat(8193)]))).rejects.toThrow(/8 KiB/)
})

it('observes distinct rendered samples from each of the 27 controls when routed, with no leakage into the next voice',()=>{
  const active:Synth={...base,filterMode:1,filterEnvelope:2,filterEnvelopeSource:1,filterVelocity:.5,
    filterReleaseMs:70,filterDecayMs:130,lfoDestination:1,lfoDepth:.2}
  const run=(synth:Synth)=>bytes(bank.renderPattern({...fixture,synth}))
  const original=run(active)
  for (const id of ids) {
    const {min,max}=parameters[id]
    const output=run({...active,[id]:active[id]===max?min:max})
    expect(output.equals(original),id).toBe(false)
  }
  expect(run(active).equals(original)).toBe(true)
})

it.each(synthPresets)('matches the key preview to the rendered attack and keeps exact release timing for %s',starter=>{
  const voice=starters[starter].voice
  const synth=factorySynth(starter)
  const p={...fixture,starter,voice,synth}
  const pcm=bank.renderPattern(p)
  const strike=bank.audition(voice,69,96,starter,synth)
  expect(bytes(pcm.subarray(0,16000)).equals(bytes(strike.subarray(0,16000)))).toBe(true)
  const gate=localStep(p,4)
  const end=gate+synth.releaseMs*48
  expect(pcm.subarray(gate,end-1).some(Boolean)).toBe(true)
  expect(pcm.subarray(end-1).some(Boolean)).toBe(false)
  expect(pcm.every(Number.isFinite)).toBe(true)
  const repeat=bank.renderPattern({...p,notes:[note,{...note,step:4}]})
  expect(repeat[gate-1]).toEqual(0)
  expect(bytes(repeat.subarray(gate,gate+1000)).equals(bytes(pcm.subarray(0,1000)))).toBe(true)
})

it('chases CC11 and bends on individual steps during a held note and its release, without rescaling the envelope',()=>{
  const synth={...base,oscillatorAShape:3,oscillatorBlend:0,subLevel:0,detuneCents:0,releaseMs:400}
  const p:Pattern={...fixture,synth,controls:[
    {lane:'bend',step:1,value:8191},{lane:'expression',step:3,value:0},
    {lane:'expression',step:5,value:127}]}
  const frames=bank.renderPattern(p)
  const cycles=(step:number)=>{
    let count=0
    for (let i=localStep(p,step)+1;i<localStep(p,step+1);i++) if (frames[i-1]<0 && frames[i]>=0) count++
    return count
  }
  expect(Math.abs(cycles(0)-55)).toBeLessThanOrEqual(1)
  expect(Math.abs(cycles(1)-62)).toBeLessThanOrEqual(1)
  expect(frames.subarray(localStep(p,3)+96,localStep(p,5)).some(Boolean)).toBe(false)
  expect(frames.subarray(localStep(p,5),localStep(p,6)).some(Boolean)).toBe(true)
  expect(frames.subarray(localStep(p,4)+400*48).some(Boolean)).toBe(false)
})

it('bounds release work, keeps peak below the preview ceiling and supports 128 controller runs',()=>{
  const long:Pattern={...fixture,bars:8,tempo:300,synth:{...base,filterMode:1,filterQ:12,outputGain:0,releaseMs:5000},
    notes:[{...note,length:128,velocity:127}],controls:[{lane:'bend',step:0,value:8191}]}
  const result=bank.renderPattern(long)
  expect(result.at(-1)).toEqual(0)
  expect(result.every(x=>Number.isFinite(x)&&Math.abs(x)<.941)).toBe(true)
  const notes=Array.from({length:256},(_,i)=>({...note,step:i>>1,pitch:60+i%2,length:1}))
  expect(()=>validatePattern({...long,notes})).toThrow(/sustained/)
  const {memory,_initialize,synthData,synthNote}=new WebAssembly.Instance(module).exports as unknown as {
    memory:WebAssembly.Memory; _initialize():void; synthData(n:number):number
    synthNote(note:number,velocity:number,gate:number,count:number):number
  }
  _initialize()
  expect(synthData(ids.length+1)).toBe(0)
  const data=new Float32Array(memory.buffer,synthData(ids.length),ids.length+4)
  data.set(ids.map(id=>base[id]))
  for (const n of [NaN,0,.5,5184001,Infinity,-1]) {
    data.set([n,1,1,1],ids.length)
    expect(synthNote(69,96,1,1)).toBe(0)
  }
  data.set([100,1,1,1],ids.length)
  expect(synthNote(69,96,101,1)).toBe(0)
  expect(synthNote(69,96,100,129)).toBe(0)
})

it('preserves the editable patch through both ZIP note encodings and repeated fractional-tempo patterns',async()=>{
  const context={frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,async commit(){}}
  expect(unpack(pack(fixture))).toEqual(fixture)
  const input:Pattern={...fixture,tempo:137.3,controls:[{step:0,lane:'expression',value:92}]}
  const plan=repeatPattern(context,input,3)
  const {snapshot}=await materializeSequence(context,plan,async p=>bank.renderPattern(p),new AbortController().signal,()=>{})
  const {doc}=await open(await archiveAsync(snapshot.doc,snapshot.media))
  for (const clip of doc.tracks[0].clips) {
    expect(clip.pattern?.synth).toEqual(base)
    expect(clip.pattern?.controls).toEqual(input.controls)
  }
  const reread=doc.tracks[0].clips[0].pattern!
  expect(bytes(bank.renderPattern(reread)).equals(bytes(bank.renderPattern(input)))).toBe(true)
})

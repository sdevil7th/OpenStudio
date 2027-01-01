import { expect,it } from 'vitest'
import { readFileSync } from 'node:fs'
import { matrixTargets, sourceSlots, readMatrix, releaseFrames, type Matrix, type Route } from './matrix'
import { emptyPattern, validatePattern, localStep, type Pattern } from './pattern'
import { factorySynth, loadPreset, presetFile, readSynth, type Synth } from './synth'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
import { bankLimit, modifyBank, named, readBank, type InstrumentPatch } from './patchLibrary'
import { factoryKit } from './kit'
import { factoryAcoustic } from './acoustic'
import { starters } from './starters'

const mod=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank=new VoiceBank(mod)
const starter='Clear lead'
const note={pitch:69,velocity:84,length:4,step:0}
const base:Synth={...factorySynth(starter),releaseMs:100,filterMode:1,filterEnvelope:2,filterEnvelopeSource:1,filterCutoff:900,
  filterVelocity:.25,lfoDepth:.14,lfoDestination:1,oscillatorAShape:1,oscillatorBShape:1,filterReleaseMs:20}
const pattern:Pattern={...emptyPattern(),starter,voice:'lead',notes:[note],synth:base,
  controls:[{step:1,lane:'bend',value:-6124},{step:3,lane:'expression',value:87}]}
const route=(target:number,source=1,amount=.35):Route=>({target,source,amount,enabled:true})
const matrix=(...routes:Route[]):Matrix=>({routes,macros:[.5,.2,.4,.8]})
const patch=(...routes:Route[])=>({...base,matrix:matrix(...routes)})
const bytes=(pcm:Float32Array)=>Buffer.from(pcm.buffer,pcm.byteOffset,pcm.byteLength)
const render=(synth:Synth)=>bytes(bank.renderPattern({...pattern,synth}))

it('renders every mono target and every available source with bounded WASM audio',()=>{
  const dry=render(base)
  expect(render(patch()).equals(dry)).toBe(true)
  for (const [target,label] of matrixTargets.entries()) {
    if (!label) continue
    const voice=patch(route(target))
    const signal=bank.renderPattern({...pattern,synth:voice})
    expect(signal.every(Number.isFinite),label).toBe(true)
    expect(bytes(signal).equals(dry),label).toBe(false)
    expect(render(patch({...route(target),enabled:false})).equals(dry),label).toBe(true)
  }
  for (const source of sourceSlots) expect(render(patch(route(2,source))).equals(dry),String(source)).toBe(false)
  expect(render(base).equals(dry)).toBe(true)
})

it('sums routed controls, clamps one destination and keeps no state between voices',()=>{
  const full=render(patch(route(3,12,1),route(3,12,1)))
  const double=render(patch(...Array.from({length:8},()=>route(3,12,1))))
  expect(full.equals(double)).toBe(true)
  expect(render(patch(route(1,1,.5),route(1,1,-.5))).equals(render(base))).toBe(true)
  const sound=patch(route(0,9),route(23,10),route(27,11),route(25,7))
  const strike=bank.audition('lead',69,84,starter,sound)
  const first=localStep(pattern,1)
  expect(bytes(strike.subarray(0,first)).equals(render(sound).subarray(0,4*first))).toBe(true)
})

it('keeps long releases bounded by the next strike, loop and render budget',()=>{
  const synth=patch(route(13,9,1))
  const gate=localStep(pattern,4), next=localStep(pattern,5)
  const ringing=bank.renderPattern({...pattern,synth})
  expect(releaseFrames(synth)).toBeGreaterThan(16*4800)
  expect(ringing[gate+5000]).not.toBe(0)
  const second=bank.renderPattern({...pattern,synth,notes:[note,{...note,step:5}]})
  expect(second[next-1]).toEqual(0)
  expect(second[second.length-1]).toEqual(0)
  expect(()=>validatePattern({...pattern,synth:{...synth,releaseMs:5000},
    notes:Array.from({length:10},(_,pitch)=>({...note,pitch:pitch+50}))})).toThrow(/sustained/)
})

it('validates matrix features, ZIP and preset file versions before loading external controls',async()=>{
  const sound={starter,synth:patch(route(13),route(16,11),route(23,4,-1))}
  const file=presetFile(sound)
  expect(JSON.parse(await file.text()).version).toBe(2)
  expect(await loadPreset(file)).toEqual(sound)
  expect(JSON.parse(await presetFile({starter,synth:base}).text()).version).toBe(1)
  await expect(loadPreset(new Blob([JSON.stringify({...JSON.parse(await file.text()),version:1})]))).rejects.toThrow()
  const p={...pattern,...sound}
  expect(unpack(pack(p))).toEqual(p)
  for (const bad of [null,[],{...matrix(),extra:1},{macros:[0,0,0,4],routes:[]},
    {macros:[0,0,0],routes:[]},matrix(...Array(9).fill(route(2))),
    ...[{target:8},{source:0},{source:8},{source:2.5},{amount:1.1},{amount:NaN},
      {unknown:1},{enabled:0}].map(change=>({...matrix(),routes:[{...route(0),...change}]}))]) {
    expect(()=>readMatrix(bad)).toThrow()
    expect(()=>readSynth({...base,matrix:bad})).toThrow()
    expect(()=>unpack({...pack(p),synth:{...base,matrix:bad}})).toThrow()
  }
})

it('refuses invalid WASM matrix selectors before indexing desktop route arrays',()=>{
  const {memory,_initialize,synthData,matrixNote}=new WebAssembly.Instance(mod).exports as {
    memory:WebAssembly.Memory;_initialize():void;synthData(n:number):number;matrixNote(...args:number[]):number
  }
  _initialize()
  const data=new Float32Array(memory.buffer,synthData(27),27+4*128+28)
  data.set(Object.values(base) as number[])
  data.set([200,1,1,1],27)
  const at=27+4*128
  for (const [slot,value] of [[0,-1],[0,Infinity],[4,13],[4,1.1],[5,28],[5,NaN],[6,-2]]) {
    data.fill(0,at)
    data[at+slot]=value
    expect(matrixNote(60,96,100,1)).toBe(0)
  }
})

it('recalls all four local families and rejects stale changes, duplicates and malformed banks',()=>{
  const choices:InstrumentPatch[]=[{starter,synth:patch(route(0))},
    {starter:'Studio kit',kit:factoryKit('Studio kit')},
    ...['Felt sketch','Clean pick'].map(name=>({starter:name,acoustic:factoryAcoustic(name)}))]
  for (const item of choices) {
    const family=starters[item.starter].family
    const empty=readBank(family,undefined)
    const op={name:'  Favourite  ',action:'save' as const,expected:0,patch:item}
    const bank=modifyBank(empty,op)
    expect(named(readBank(family,structuredClone(bank)),'favourite')?.patch).toEqual(item)
    expect(()=>modifyBank(bank,{...op,action:'delete'})).toThrow(/another window/)
    expect(()=>modifyBank(bank,{...op,expected:1,name:'fAVOURITE'})).toThrow(/already/)
    expect(()=>readBank(family,{...bank,entries:[...bank.entries,...bank.entries]})).toThrow(/untouched/)
    const replaced=modifyBank(bank,{...op,action:'replace',expected:1})
    const removed=modifyBank(replaced,{...op,action:'delete',expected:2})
    expect(removed.entries).toHaveLength(0)
    expect(bank.entries).toHaveLength(1)
    const entries=Array.from({length:bankLimit},(_,i)=>({name:String(i),patch:item}))
    expect(()=>modifyBank({...bank,entries},{...op,expected:1})).toThrow(/64/)
    expect(()=>modifyBank(empty,{...op,name:'\u0000'})).toThrow()
  }
})

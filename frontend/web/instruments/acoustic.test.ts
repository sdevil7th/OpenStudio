import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { acousticFile, acousticPresets, factoryAcoustic, guitarFields, loadAcoustic, pianoFields, readAcoustic } from './acoustic'
import { emptyPattern, localStep, validatePattern, type Pattern } from './pattern'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
import { ids as synthIds } from './synth'
import { starters } from './starters'
import { repeatPattern } from './arrange'
import { blank, PROJECT_LIMIT } from '../session'

const module=new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url)))
const bank=new VoiceBank(module)
const hit={step:0,length:4,pitch:57,velocity:108}
const fixture=(starter:string):Pattern=>({...emptyPattern(),starter,voice:starters[starter].voice,
  acoustic:factoryAcoustic(starter),notes:[hit]})
const bytes=(a:Float32Array)=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)
const context={frame:0,state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,async commit(){}}

it.each(acousticPresets)('matches the %s factory values, numeric key attack, exact recipe and preset recall',async starter=>{
  const p=fixture(starter)
  const {voice,acoustic}=p
  const {controls}=starters[starter]
  if (!acoustic) throw Error()
  if ('hammer' in acoustic) expect(acoustic).toMatchObject({tone:controls[0],body:controls[1],hammer:controls[2],
    releaseMs:controls[3],resonance:controls[4],model:controls[6],outputGain:-15})
  else expect(acoustic).toMatchObject({model:controls[0],tone:controls[1],body:controls[2],releaseMs:controls[3],
    stringDecay:controls[5],palmMute:controls[6],chorusMix:controls[7],outputGain:-9})
  const current=bank.renderPattern(p)
  const strike=bank.audition(voice,57,108,starter,undefined,undefined,acoustic)
  expect(current.subarray(0,16000).findIndex((value,i)=>value!==strike[i])).toBe(-1)
  expect(current.subarray(0,16000).some(Boolean)).toBe(true)
  const end=localStep(p,4)+acoustic.releaseMs*48
  expect(current.subarray(end-1).some(Boolean)).toBe(false)
  expect(current.every(v=>Number.isFinite(v)&&Math.abs(v)<.941)).toBe(true)
  const patch={starter,acoustic}
  expect(await loadAcoustic(acousticFile(patch))).toEqual(patch)
  const reverse=Object.fromEntries(Object.entries(acoustic).reverse())
  const restored=unpack({...pack(p),acoustic:reverse})
  expect(restored).toEqual(p)
  expect(bytes(bank.renderPattern(restored)).equals(bytes(current))).toBe(true)
  expect(repeatPattern(context,p,2).lanes[0].segments[1].pattern).toEqual(p)
})

it('checks every raw guitar control and keeps extreme MPE bends inside the desktop delay range',()=>{
  const wasm=new WebAssembly.Instance(module).exports as unknown as {
    memory:WebAssembly.Memory; _initialize():void; synthData(count:number):number
    acousticNote(note:number,velocity:number,gate:number,runs:number,guitar:number):number
    perNote(count:number):number
  }
  wasm._initialize()
  const params=Object.values(factoryAcoustic('Clean pick'))
  const frames=4096
  function play(controls:number[],bend=1) {
    const ptr=wasm.synthData(synthIds.length)
    const data=new Float32Array(wasm.memory.buffer,ptr,synthIds.length+4)
    data.set(controls)
    data.set([frames,1,1,1],synthIds.length)
    const gesture=wasm.perNote(1)
    new Float32Array(wasm.memory.buffer,gesture,4).set([0,bend,0,0])
    return wasm.acousticNote(95,112,frames,1,1)
  }
  for(const [i,field] of Object.values(guitarFields).entries()){
    for(const value of [field.min-1,field.max+1,NaN,...(field.choices?[.5]:[])]){
      const bad=params.slice()
      bad[i]=value
      expect(play(bad),field.label).toBe(0)
    }
    for(const value of [field.min,field.max]){
      const good=params.slice()
      good[i]=value
      expect(play(good),field.label).toBeGreaterThan(0)
    }
  }
  const bent=(ratio:number)=>{
    const ptr=play(params,ratio)
    expect(ptr).toBeGreaterThan(0)
    const x=new Float32Array(wasm.memory.buffer,ptr,frames).slice()
    expect(x.every(Number.isFinite) && x.some(Boolean)).toBe(true)
    return bytes(x)
  }
  // MIDI 95 at 8× still fits. At 9× and 16× both paths cap at 16 kHz.
  const ceiling=bent(9)
  expect(bent(16).equals(ceiling)).toBe(true)
  expect(bent(8).equals(ceiling)).toBe(false)
})

it('rejects malformed fields and incompatible voices, families and starter files',async()=>{
  const piano=fixture('Felt sketch')
  const guitar=fixture('Wide chorus')
  for (const update of [{voice:'bass'},{starter:'Soft pad'},{acoustic:guitar.acoustic},{acoustic:{}},
    {acoustic:{...piano.acoustic,extra:true}},{acoustic:{...piano.acoustic,releaseMs:30}},
    {acoustic:{...piano.acoustic,model:.1}},{acoustic:{...piano.acoustic,velocityCurve:NaN}}])
    expect(()=>validatePattern({...piano,...update})).toThrow()
  expect(()=>readAcoustic('Clean pick',{...guitar.acoustic,chorusDepth:6.2})).toThrow()
  for (const blob of [new Blob([' '.repeat(8193)]),new Blob(['{}']),new Blob([JSON.stringify(guitar)])])
    await expect(loadAcoustic(blob)).rejects.toThrow()
})

it.each(['Bright keys','Wide chorus'])('routes every %s control and isolates notes between renders',starter=>{
  const p=fixture(starter)
  const original=bytes(bank.renderPattern(p))
  const guitar=starter==='Wide chorus'
  for (const [id,field] of Object.entries(guitar?guitarFields:pianoFields)) {
    const level=(p.acoustic as Record<string,number>)[id]
    const value=level===field.min?field.max:field.min
    const edited={...p.acoustic!,[id]:value}
    const change=bytes(bank.renderPattern({...p,acoustic:edited}))
    expect(change.equals(original),id).toBe(false)
  }
  expect(bytes(bank.renderPattern(p)).equals(original)).toBe(true)
})

it('handles repeated and sustained notes with bend and expression extending past release',()=>{
  for (const starter of ['Studio keys','Wide chorus']) for (const pitch of [24,95]) {
    const p=fixture(starter)
    const notes=[{...hit,pitch},{...hit,pitch,step:4}]
    const pcm=bank.renderPattern({...p,notes,controls:[
      {lane:'bend',step:0,value:-8192},{lane:'bend',step:3,value:8191},{lane:'expression',step:7,value:0},
    ]})
    expect(pcm[localStep(p,4)-1]).toEqual(0)
    expect(pcm.subarray(localStep(p,7)+1500).some(Boolean)).toBe(false)
    expect(pcm.every(Number.isFinite)).toBe(true)
  }
})

it('keeps the three expressive piano strikes distinct after normalizing out the output level',()=>{
  const upper=(starter:string,velocity:number)=>{
    const data=bank.renderPattern({...fixture(starter),notes:[{...hit,pitch:60,velocity}]})
    // Project onto the stretched sixth after initial contact. Compare to
    // the fundamental so a simple gain change cannot satisfy the check.
    const at=(ratio:number)=>{
      let real=0,imag=0
      const step=2*Math.PI*261.625565*ratio/48000
      const start=28*48, count=72*48
      for(let i=0;i<count;i++){
        const x=data[start+i]*(1-Math.cos(2*Math.PI*i/count))
        real+=x*Math.cos(i*step)
        imag+=x*Math.sin(i*step)
      }
      return Math.hypot(real,imag)
    }
    return at(6.009)/at(1)
  }
  const middle=upper('Studio keys',100)
  expect(middle).toBeGreaterThan(.02)
  expect(upper('Bright keys',100)).toBeGreaterThan(middle)
  expect(upper('Felt sketch',100)).toBeLessThan(middle)
  expect(upper('Studio keys',48)).toBeLessThan(middle)
})

it('rejects malformed direct piano parameters before synthesis and recovers for the next key',()=>{
  const {memory,_initialize,synthData,acousticNote}=new WebAssembly.Instance(module).exports as unknown as {
    memory:WebAssembly.Memory; _initialize():void; synthData(n:number):number
    acousticNote(note:number,velocity:number,gate:number,runs:number,guitar:number):number
  }
  _initialize()
  const piano=Object.values(factoryAcoustic('Bright keys'))
  const run=(values:number[])=>{
    const data=new Float32Array(memory.buffer,synthData(synthIds.length),synthIds.length+4)
    data.set(values)
    data.set([128,1,1,1],synthIds.length)
    return acousticNote(60,100,64,1,0)
  }
  expect(run(piano)).toBeGreaterThan(0)
  for (const [index,field] of Object.values(pianoFields).entries()) {
    for (const value of [field.min-.1,field.max+.1,NaN,...(field.choices?[.5]:[])]) {
      const invalid=piano.slice()
      invalid[index]=value
      expect(run(invalid),field.label).toBe(0)
    }
  }
  expect(run(piano)).toBeGreaterThan(0)
})

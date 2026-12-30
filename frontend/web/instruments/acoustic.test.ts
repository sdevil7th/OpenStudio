import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { acousticFile, acousticPresets, factoryAcoustic, guitarFields, loadAcoustic, pianoFields, readAcoustic } from './acoustic'
import { emptyPattern, localStep, validatePattern, type Pattern } from './pattern'
import { pack, unpack } from './recipe'
import { VoiceBank } from './render'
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
    releaseMs:controls[3],resonance:controls[4],model:controls[6],outputGain:-20})
  else expect(acoustic).toMatchObject({model:controls[0],tone:controls[1],body:controls[2],releaseMs:controls[3],
    stringDecay:controls[5],palmMute:controls[6],chorusMix:controls[7],outputGain:-20})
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

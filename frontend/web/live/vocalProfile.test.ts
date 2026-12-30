import { expect,it,vi } from 'vitest'
import { isNoteInScale, SCALE_DEFINITIONS } from '../../src/utils/pianoRollPitch'
import { nearestPitch, scaleMask } from '../pitchClasses'
import { renderMonitor } from './audition'
import { detector } from './tuning'
import { VocalMonitor, vocalDelay, type Tuning } from './vocal'
import { defaultTuning, parseTuning, recallTuning, rememberTuning } from './vocalProfile'

const custom:Tuning={scale:'major',root:0,amount:1,responseMs:5,mix:.6,mask:1<<9}

it('maps every desktop scale, a single note across octave boundaries, and sparse-mask ties',()=>{
  for(const scale of Object.keys(SCALE_DEFINITIONS)) for(let root=0;root<12;root++){
    const mask=scaleMask(root,scale)
    for(let pitch=48;pitch<=60;pitch++)
      expect(!!(mask & (1<<(pitch%12)))).toBe(isNoteInScale(pitch,root,scale))
  }
  expect(nearestPitch(59.9,1)).toBe(60)
  expect(nearestPitch(66,1)).toBe(60)
  expect(nearestPitch(66.1,1)).toBe(72)
  expect(nearestPitch(61.5,0xfff)).toBe(62)
})

it('changes retune response and blends only the aligned dry read',()=>{
  const config={...custom,mix:1}
  const corrected=new VocalMonitor(config)
  const mix=new VocalMonitor(custom)
  const slow=new VocalMonitor({...config,responseMs:200})
  const dry=new VocalMonitor({...config,mix:0})
  const input=Float32Array.from({length:32000},(_,i)=>.3*Math.sin(i*2*Math.PI*463/48000))
  const out=new Float32Array(input.length)
  let motion=0,error=0
  for(let i=0;i<input.length;i++){
    const x=input[i], wet=corrected.tick(x)
    const original=input[i-vocalDelay]??0
    out[i]=wet
    error=Math.max(error,Math.abs(mix.tick(x)-(.4*original+.6*wet)),Math.abs(dry.tick(x)-original))
    if(i<4800) motion+=Math.abs(slow.tick(x)-wet)
  }
  expect(error).toBeLessThan(1e-6)
  expect(motion).toBeGreaterThan(1)
  expect(Math.abs(detector(48000)(out.subarray(-4096))!-440)).toBeLessThan(1)
})

it('auditions the same dry source without mutating samples or changing the delay',async()=>{
  const input=Float32Array.from({length:4800},(_,i)=>i===50?.3:0)
  const original=input.slice()
  const [out]=await renderMonitor([input],{tuning:custom,db:-10,lowCut:false,compress:false},new AbortController().signal)
  expect(input).toEqual(original)
  expect(out.findIndex(Boolean)).toBe(50+vocalDelay)
})

it('rejects malformed or unrepresentable settings and persists only explicit musical controls',()=>{
  for(const change of [{version:2},{mask:0},{mask:4096},{mask:2.5},{scale:'constructor'},{mix:2},
    {mix:-.3},{responseMs:0},{responseMs:10},{amount:.987},{headphones:true},{device:'mic'}])
    expect(()=>parseTuning(JSON.stringify({version:1,...custom,...change}))).toThrow()
  for(const mask of [NaN,0,-1,4096]) expect(()=>new VocalMonitor({...custom,mask})).toThrow()
  let data:string|null=null
  vi.stubGlobal('localStorage',{
    getItem:()=>data,setItem:(_:string,payload:string)=>{data=payload}, removeItem:()=>{data=null},
  })
  try {
    rememberTuning(custom)
    expect(recallTuning().tuning).toEqual(custom)
    expect(()=>rememberTuning({...custom,consent:true} as Tuning)).toThrow()
    data='broken'
    expect(recallTuning().tuning).toEqual(defaultTuning)
    rememberTuning()
    expect(data).toBeNull()
  } finally {vi.unstubAllGlobals()}
})

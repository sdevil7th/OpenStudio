import { expect, it } from 'vitest'
import { calibrationRoute, reusableCalibration, DelayProfiles, delayFrames, verifyRate, type Calibration } from './delays'
import { withShift, type InputRoute } from './input'
import { measure, offsets, burst, duration } from './measure'
import { punchWindow } from '../stream/range'
import { placeTake } from '../library'
import { blank } from '../session'

const route:InputRoute={mode:'stereo',device:'interface',separate:true,patch:{width:4,left:3,right:1,extra:[4]}}
const pulses=(median:number)=>[median,median-12,median+7].map(samples=>({samples,match:.98,alternative:.18}))
const reading:Calibration={samples:1221,residual:12,pulses:pulses(1221),route:calibrationRoute(route),channels:4,measuredAt:Date.now(),rate:48000,inputRate:44100,device:'interface',resolvedDevice:'interface',output:'wired'}

it('applies the exact median sample, reports maximum absolute residual, and survives a route round trip',()=>{
  const signal=new Float32Array(duration)
  offsets.forEach((at,i)=>signal.set(burst,at+[1221,1209,1228][i]))
  const result=measure(signal)
  expect(result).toMatchObject({samples:1221,residual:12})
  expect(result.pulses.map(p=>p.samples)).toEqual([1221,1209,1228])
  expect(result.pulses.every(p=>p.match>.999 && p.alternative<.4)).toBe(true)
  const profiles=new DelayProfiles()
  const measured=profiles.apply(route,reading,'wired')
  expect(punchWindow({from:5000,to:8000},delayFrames(measured,'wired')).first).toBe(6221)
  for(const other of [{...route,device:'other'},{...route,safe:true as const},{...route,mode:'mono' as const},
    {...route,patch:{...route.patch!,extra:[2]}},{...route,patch:{...route.patch!,width:6}}])
    expect(delayFrames(profiles.restore(other,'wired'),'wired')).toBe(0)
  expect(delayFrames(profiles.restore(route,'other'),'other')).toBe(0)
  expect(delayFrames(profiles.restore(route,'wired'),'wired')).toBe(1221)
  expect(()=>delayFrames(measured,'other')).toThrow(/route changed/)
  const track=(deviceId:string,sampleRate:number)=>({getSettings:()=>({deviceId,sampleRate,channelCount:4})}) as MediaStreamTrack
  verifyRate(measured,track('interface',44100))
  expect(()=>verifyRate(measured,track('interface',48000))).toThrow(/changed/)
  expect(()=>verifyRate(measured,track('other',44100))).toThrow(/changed/)
  profiles.clear()
  expect(delayFrames(profiles.restore(route,'wired'),'wired')).toBe(0)
})

it('does not remember system defaults, manual shifts, unknown rates or unverified devices',()=>{
  const profiles=new DelayProfiles()
  profiles.apply(route,{...reading,inputRate:undefined},'wired')
  expect(delayFrames(profiles.restore(route,'wired'),'wired')).toBe(0)
  const system={...route,device:undefined}
  const current=profiles.apply(system,{...reading,device:undefined,output:undefined})
  expect(delayFrames(current)).toBe(1221)
  expect(delayFrames(profiles.restore(system))).toBe(0)
  expect(delayFrames(withShift(route,27),'wired')).toBe(1296)
  for(const bad of [{samples:24001},{samples:.3},{residual:97},{rate:44100},{inputRate:NaN},{device:'other'},{resolvedDevice:'wrong'}])
    expect(()=>profiles.apply(route,{...reading,...bad},'wired')).toThrow()
  const short=profiles.apply(route,{...reading,samples:21,pulses:pulses(21)},'wired')
  expect(delayFrames(short,'wired')).toBe(21)
  expect(()=>delayFrames({...short,safe:true},'wired')).toThrow()
  profiles.forget(route,'wired')
  expect(delayFrames(profiles.restore(route,'wired'),'wired')).toBe(0)
})

it('binds each result to its exact pin order, buffer mode and reported hardware identity',()=>{
  const profiles=new DelayProfiles()
  expect(reusableCalibration(reading,route)).toBe(true)
  expect(reusableCalibration({...reading,inputRate:undefined},route)).toBe(false)
  expect(reusableCalibration({...reading,output:'default'},route)).toBe(false)
  for(const changed of [{...route,safe:true as const},{...route,patch:{...route.patch!,left:2}},
    {...route,patch:{...route.patch!,extra:[2]}}])
    expect(()=>profiles.apply(changed,reading,'wired')).toThrow(/changed/)
  const measured=profiles.apply(route,{...reading,inputGroup:'original'},'wired')
  for(const [groupId,channelCount] of [['other',4],['original',2]] as const)
    expect(()=>verifyRate(measured,{getSettings:()=>({sampleRate:44100,deviceId:'interface',groupId,channelCount})} as MediaStreamTrack)).toThrow(/changed/)
  const same={getSettings:()=>({sampleRate:44100,deviceId:'interface',groupId:'original',channelCount:4})}
  expect(()=>verifyRate(measured,same as MediaStreamTrack)).not.toThrow()
})

it('rejects stale metadata and inconsistent evidence before replacing an existing route profile',()=>{
  const profiles=new DelayProfiles()
  profiles.apply(route,reading,'wired')
  for(const invalid of [
    {samples:1222},{residual:7},{channels:1},{measuredAt:0},{measuredAt:Date.now()+60_000},{route:'other'},
    {pulses:reading.pulses.slice(1)},
    {pulses:reading.pulses.map(p=>({...p,alternative:.95}))},
    {pulses:reading.pulses.map(p=>({...p,match:NaN}))},
    {pulses:reading.pulses.map(p=>({...p,samples:p.samples+.5}))},
  ])expect(()=>profiles.apply(route,{...reading,...invalid},'wired')).toThrow()
  expect(delayFrames(profiles.restore(route,'wired'),'wired')).toBe(reading.samples)
})

it('retains exact sample compensation at the project start and both punch bounds across buffer modes',()=>{
  const profiles=new DelayProfiles()
  for(const safe of [true,undefined] as const) {
    const input={...route,safe}
    for(const samples of [1221,1223,1227]) {
      const measured=profiles.apply(input,{...reading,samples,pulses:pulses(samples),route:calibrationRoute(input)},'wired')
      const correction=delayFrames(measured,'wired')
      const clip=placeTake(blank(),{correction,name:'test',asset:'sample',start:7},48000).tracks[0].clips[0]
      expect(clip).toMatchObject({start:0,offset:samples-7,length:48000-samples+7})
      const punch=punchWindow({from:48000,to:144000},correction)
      expect(punch.first-correction).toBe(48000)
      expect(punch.stop-correction).toBe(144000)
      expect(punch.stop-punch.first).toBe(96000)
    }
  }
})

it('binds correction to the requested processing policy, reported bit depth and routed browser base delay',()=>{
  const profiles=new DelayProfiles()
  const format={autoGainControl:false,noiseSuppression:false,echoCancellation:false,sampleSize:24}
  const current={...reading,format,baseSamples:128}
  const measured=profiles.apply(route,current,'wired')
  const settings:MediaTrackSettings={...format,sampleRate:44100,deviceId:'interface',channelCount:4}
  const track={getSettings:()=>settings} as MediaStreamTrack
  const ctx={sampleRate:48000,baseLatency:128/48000}
  expect(()=>verifyRate(measured,track,ctx)).not.toThrow()
  expect(()=>verifyRate(measured,track)).not.toThrow()
  expect(()=>verifyRate(measured,track,{...ctx,baseLatency:129/48000})).toThrow(/latency changed/)
  settings.sampleSize=16
  expect(()=>verifyRate(measured,track)).toThrow(/bit depth changed/)
  settings.sampleSize=24
  settings.noiseSuppression=true
  expect(()=>verifyRate(measured,track,ctx)).toThrow(/processing/)
  const strict={...route,requireUnprocessed:true as const}
  expect(profiles.restore(strict,'wired').correction).toBeUndefined()
  expect(()=>profiles.apply(strict,current,'wired')).toThrow()
  for(const invalid of [{baseSamples:NaN},{baseSamples:-1},{baseSamples:1.2},{format:undefined},
      {format:{...format,echoCancellation:true}}])
    expect(()=>profiles.apply(strict,{...current,route:calibrationRoute(strict),...invalid},'wired')).toThrow()
  const confirmed=profiles.apply(strict,{...current,route:calibrationRoute(strict)},'wired')
  expect(()=>verifyRate(confirmed,track,ctx)).toThrow(/processing/)
  expect(delayFrames(profiles.restore(strict,'wired'),'wired')).toBe(1221)
})

it('invalidates a measured default input if the label changes even without device IDs',()=>{
  const input:InputRoute={mode:'mono'}
  const current=new DelayProfiles().apply(input,{...reading,channels:1,device:undefined,resolvedDevice:undefined,
    route:calibrationRoute(input),output:undefined,inputLabel:'Line'})
  const track=(label:string)=>({label,getSettings:()=>({channelCount:1,sampleRate:44100})}) as MediaStreamTrack
  expect(()=>verifyRate(current,track('Line'))).not.toThrow()
  expect(()=>verifyRate(current,track('Mic'))).toThrow(/rate or device changed/)
  expect(()=>verifyRate(current,track(''))).toThrow(/rate or device changed/)
})

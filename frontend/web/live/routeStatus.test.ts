import {expect,it,vi} from 'vitest'
import {InputUnavailable,microphone} from './input'
import {observeInput,routeStatus,watchInputStream} from './routeStatus'
import {outputs} from '../hardware/routing'
import {blank,addTake} from '../session'

it('discloses selected channels and custom output pins without exposing device identifiers',()=>{
  const doc=addTake(blank(),'take','Guitar',0,100)
  const audio={tracks:new Map(),groups:[],click:-2,sink:'',pins:new Map([['track:'+doc.tracks[0].id,
    {left:7,right:3,main:true,db:-18}]])}
  const patch=outputs(doc,{audio},4)
  const input={mode:'stereo' as const,separate:true as const,patch:{width:8,left:5,right:1,extra:[7]}}
  const track={label:'Line',getSettings:()=>({channelCount:8,sampleRate:44100,deviceId:'secret'})} as MediaStreamTrack
  expect(routeStatus(48000,{label:'Out',id:'private'},patch,input,track)).toEqual({
    input:'Line · 5 + 1 + 7 · Separate · 8 channels · 44100 Hz',output:'Out · Main 1 + 2 · Assigned 3, 5, 6, 7',rate:48000,
  })
  expect(routeStatus(48000).output).toContain('device unknown')
})
it('rejects an unannounced browser fallback or changed width on the same track',()=>{
  const settings={channelCount:4,sampleRate:48000,deviceId:'test'}
  const track={muted:false,enabled:true,readyState:'live',getSettings:()=>settings} as MediaStreamTrack
  const valid=observeInput(track)
  expect(valid()).toBe(true)
  settings.channelCount=2
  expect(valid()).toBe(false)
  settings.channelCount=4
  settings.deviceId='other'
  expect(valid()).toBe(false)
  settings.deviceId='test'
  settings.sampleRate=44100
  expect(valid()).toBe(false)
})

it('rejects a silently replaced track even if its settings and enabled state are identical',()=>{
  let stopped=0,changes=0
  const make=()=>Object.assign(new EventTarget(),{
    enabled:true,muted:false,readyState:'live',getSettings:()=>({channelCount:1,deviceId:'initial'}),
    stop:()=>{stopped++},
  }) as unknown as MediaStreamTrack
  const original=make(),replacement=make()
  let current=original
  const stream=Object.assign(new EventTarget(),{
    active:true,getAudioTracks:()=>[current],
  }) as unknown as MediaStream
  const lease=watchInputStream(stream,original,()=>changes++)
  expect(lease.valid()).toBe(true)
  current=replacement
  expect(lease.valid()).toBe(false)
  stream.dispatchEvent(new Event('removetrack'))
  expect(changes).toBe(1)
  lease.close()
  lease.close()
  original.dispatchEvent(new Event('mute'))
  stream.dispatchEvent(new Event('addtrack'))
  expect([changes,stopped]).toEqual([1,1])
})

it('reports browser format and latency without exposing device IDs or inventing unsupported details',()=>{
  const settings:MediaTrackSettings={channelCount:2,sampleRate:44100,sampleSize:24,deviceId:'secret',
    groupId:'do-not-display',autoGainControl:false,noiseSuppression:true}
  const track={label:'Interface',getSettings:()=>settings} as MediaStreamTrack
  const context={baseLatency:128/48000,get outputLatency(){throw Error('Do not probe a blocking driver property.')}}
  const status=routeStatus(48000,undefined,undefined,{mode:'left'},track,context)
  expect(status.input).toContain('2 channels · 44100 Hz')
  expect(status.format).toBe('24-bit input · Auto gain off · Echo cancellation unreported · Noise suppression on')
  expect(status.timing).toBe('Browser base latency 2.7 ms')
  expect(JSON.stringify(status)).not.toMatch(/secret|do-not-display/)
})

it('detects capture processing or bit depth changes while a track stays live',()=>{
  for(const difference of [{sampleSize:24},{autoGainControl:true},{echoCancellation:true},{noiseSuppression:undefined}]) {
    const settings={sampleSize:16,autoGainControl:false,echoCancellation:false,noiseSuppression:false}
    const track={muted:false,enabled:true,readyState:'live',getSettings:()=>settings} as MediaStreamTrack
    const valid=observeInput(track)
    expect(valid()).toBe(true)
    Object.assign(settings,difference)
    expect(valid()).toBe(false)
  }
})

it('keeps permission-time identity even when a stream or settings change before observation starts',async()=>{
  const settings={deviceId:'explicit',channelCount:4,sampleRate:48000}
  const make=()=>Object.assign(new EventTarget(),{readyState:'live',enabled:true,muted:false,label:'Interface',
    getSettings:()=>settings,stop:vi.fn()})
  const origin=make(),other=make()
  let current=origin
  const stream=Object.assign(new EventTarget(),{getAudioTracks:()=>[current],getTracks:()=>[current]})
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>stream}})
  try {
    const accepted=await microphone(new AbortController().signal,{device:'explicit',mode:'stereo',patch:{width:4,left:4,right:1}})
    settings.deviceId='fallback'
    const lease=watchInputStream(accepted,accepted.getAudioTracks()[0],vi.fn())
    expect(lease.valid()).toBe(false)
    expect(lease.settings.deviceId).toBe('explicit')
    lease.close()
    settings.deviceId='explicit'
    const source=await microphone(new AbortController().signal)
    current=other
    expect(()=>watchInputStream(source,source.getAudioTracks()[0],vi.fn())).toThrow(InputUnavailable)
    expect(origin.stop).toHaveBeenCalledTimes(2)
  } finally {vi.unstubAllGlobals()}
})

it('rejects a label-only fallback, clock change or 1-sample latency drift on a calibrated stream',()=>{
  const input=Object.assign(new EventTarget(),{readyState:'live',enabled:true,muted:false,label:'Line',
    getSettings:()=>({channelCount:1}),stop:vi.fn()})
  const stream=Object.assign(new EventTarget(),{getAudioTracks:()=>[input]}) as unknown as MediaStream
  const clock={baseLatency:128/48000,sampleRate:48000}
  const changed=vi.fn()
  const lease=watchInputStream(stream,stream.getAudioTracks()[0],changed,clock)
  expect(lease.valid()).toBe(true)
  clock.baseLatency=128.3/48000
  expect(lease.valid()).toBe(true)
  clock.baseLatency=129/48000
  expect(lease.valid()).toBe(false)
  clock.sampleRate=44100
  clock.baseLatency=128/44100
  expect(lease.valid()).toBe(false)
  clock.sampleRate=48000
  clock.baseLatency=128/48000
  input.label='Phone'
  expect(lease.valid()).toBe(false)
  input.label='Line'
  input.dispatchEvent(new Event('mute'))
  stream.dispatchEvent(new Event('inactive'))
  expect(lease.valid()).toBe(false)
  expect(changed).toHaveBeenCalledOnce()
  lease.close()
})

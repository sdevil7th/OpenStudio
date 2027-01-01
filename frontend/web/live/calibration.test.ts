import {afterEach,expect,it,vi} from 'vitest'
import {calibrate,CalibrationRouteChanged} from './calibration'
import type {InputRoute} from './input'
import {burst,duration,offsets} from './measure'

afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function fixture(input:InputRoute={mode:'mono'}){
  vi.useFakeTimers()
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setInterval,setTimeout}))
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false}))
  vi.stubGlobal('location',{origin:'https://unused.invalid'})
  const settings={deviceId:'mic',channelCount:input.patch?.width??1,sampleRate:48000}
  const track=Object.assign(new EventTarget(),{
    label:'Synthetic line',getSettings:()=>({...settings}),readyState:'live',enabled:true,muted:false,stop:vi.fn(),
  })
  const stream=Object.assign(new EventTarget(),{active:true,getAudioTracks:()=>[track],getTracks:()=>[track]})
  vi.stubGlobal('navigator',{mediaDevices:Object.assign(new EventTarget(),{getUserMedia:async()=>stream})})
  const state={sinkId:'',latency:.005}
  const close=vi.fn(async()=>{}),disconnect=vi.fn(),connect=vi.fn()
  const port={close:vi.fn(),onmessage:(_:{data:unknown})=>{}}
  const setup=vi.fn(), analysis=vi.fn()
  vi.stubGlobal('Worker',analysis)
  vi.stubGlobal('AudioWorkletNode',class {
    constructor(_ctx:unknown,_name:string,options:AudioWorkletNodeOptions){setup(options)}
    port=port
    connect=connect
    disconnect=disconnect
  })
  vi.stubGlobal('AudioContext',class extends EventTarget {
    state='running'
    get baseLatency(){return state.latency}
    get sinkId(){return state.sinkId}
    sampleRate=48000
    audioWorklet={addModule:async()=>{}}
    close=close
    createMediaStreamSource(){return {connect:(to:unknown)=>to}}
  })
  const ctrl=new AbortController()
  const result=calibrate(ctrl.signal,input).catch((e:unknown)=>e)
  await vi.advanceTimersByTimeAsync(0)
  expect(connect).toHaveBeenCalledOnce()
  function released(){
    expect(track.stop).toHaveBeenCalledOnce()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalledOnce()
    expect(analysis).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }
  return {settings,state,result,port,released,ctrl,setup}
}

it('retires a silent input substitution, sink fallback or latency change before another pulse',async()=>{
  for(const fault of ['input','output','latency']){
    const {settings,state,result,released}=await fixture()
    await vi.advanceTimersByTimeAsync(450)
    if(fault==='input')settings.deviceId='other'
    if(fault==='output')state.sinkId='other'
    if(fault==='latency')state.latency=.02
    await vi.advanceTimersByTimeAsync(101)
    settings.deviceId='mic'
    state.sinkId=''
    state.latency=.005
    expect(await result).toBeInstanceOf(CalibrationRouteChanged)
    released()
  }
})
it('distinguishes lost channels from a clipped or incomplete signal and manual Stop',async()=>{
  for(const mode of ['input-lost','clipped',null,'stop']){
    const {result,port,released,ctrl}=await fixture()
    if(mode==='stop')ctrl.abort()
    else port.onmessage({data:mode})
    const failure=await result
    if(mode==='input-lost')expect(failure).toBeInstanceOf(CalibrationRouteChanged)
    else{
      expect(failure).not.toBeInstanceOf(CalibrationRouteChanged)
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toMatch(mode==='clipped'?/clipped/:mode==='stop'?/stopped/:/Incomplete/)
    }
    released()
  }
})

it('preserves the full patch up to the worklet and tests the selected return pin, including a remapped right input',async()=>{
  for(const mode of ['mono','left','right','stereo'] as const){
    const patch=mode==='mono'?undefined:{width:4,left:3,right:4}
    const {setup,port,result,released}=await fixture({mode,patch})
    const width=patch?.width??1
    expect(setup).toHaveBeenCalledWith(expect.objectContaining({
      channelCount:width,channelCountMode:mode==='mono'?'explicit':'max',outputChannelCount:[1],
      processorOptions:{width,pin:mode==='mono'?1:mode==='right'?4:3},
    }))
    port.onmessage({data:'input-lost'})
    expect(await result).toBeInstanceOf(CalibrationRouteChanged)
    released()
  }
})

it('silences an invalid quantum before its burst and never resumes after a terminal worklet reply',async()=>{
  const send=vi.fn()
  type Probe={port:{onmessage:(e:{data:number})=>void};process(inputs:Float32Array[][],outputs:Float32Array[][]):boolean}
  let Probe!:new(options?:AudioWorkletNodeOptions)=>Probe
  vi.stubGlobal('AudioWorkletProcessor',class{port={postMessage:send}})
  vi.stubGlobal('registerProcessor',(_:string,ctor:typeof Probe)=>{Probe=ctor})
  await import('./probe')
  const silence=new Float32Array(128)
  // First pulse is scheduled exactly at the initial Android deadline.
  // Renew once halfway through the gap. No later pulse can play if the
  // control thread stalls, even if the next lease message arrives late.
  vi.stubGlobal('currentFrame',0)
  const guarded=new Probe({processorOptions:{validThrough:19200}})
  const render=(at:number,output:Float32Array)=>{
    vi.stubGlobal('currentFrame',at)
    return guarded.process([[silence]],[[output]])
  }
  for(let at=0;at<19200;at+=128){
    if(at===9600)guarded.port.onmessage({data:28800})
    expect(render(at,silence.slice())).toBe(true)
  }
  const burstOut=silence.slice()
  expect(render(19200,burstOut)).toBe(true)
  expect(burstOut).toEqual(burst.slice(0,128))
  expect(render(28800,burstOut)).toBe(false)
  expect(burstOut).toEqual(silence)
  expect(send).toHaveBeenCalledWith('expired')
  guarded.port.onmessage({data:48000})
  expect(render(28928,burstOut)).toBe(false)
  expect(send).toHaveBeenCalledOnce()

  for(const fault of ['lost','short','nan','clip','healthy']){
    send.mockClear()
    const probe=new Probe()
    const process=(input:Float32Array[],out:Float32Array)=>probe.process([input],[[out]])
    expect(process([],silence.slice())).toBe(true)
    for(let start=0;start<offsets[0];start+=128)process([silence],silence.slice())
    const first=silence.slice()
    if(fault==='healthy'){
      expect(process([silence],first)).toBe(true)
      expect(first).toEqual(burst.slice(0,128))
      for(let start=offsets[0]+128;start<duration;start+=128)process([silence],silence.slice())
      expect(send.mock.calls[0][0]).toEqual(new Float32Array(duration))
    }else{
      const bad=silence.slice(0,fault==='short'?127:128)
      if(fault==='clip')bad[127]=-1
      if(fault==='nan')bad[127]=NaN
      expect(process(fault==='lost'?[]:[bad],first)).toBe(false)
      expect(first).toEqual(silence)
      expect(send).toHaveBeenCalledWith(fault==='lost'?'input-lost':fault==='clip'?'clipped':null)
    }
    expect(process([silence],first.fill(1))).toBe(false)
    expect(first).toEqual(silence)
    expect(send).toHaveBeenCalledOnce()
  }

  // A splitter would always present a single channel to the probe, even
  // if the source lost a different pin while still reporting four channels.
  const inputs=Array.from({length:4},(_,i)=>silence.slice().fill((i+1)/8))
  for(const width of [1,3,4,5]){
    send.mockClear()
    const probe=new Probe({processorOptions:{width:4,pin:3}})
    const process=(channels:Float32Array[],out=silence.slice())=>probe.process([channels],[[out]])
    expect(process([])).toBe(true)
    for(let start=0;start<offsets[0];start+=128)process(inputs)
    const first=silence.slice().fill(1)
    if(width===4){
      expect(process(inputs,first)).toBe(true)
      expect(first).toEqual(burst.slice(0,128))
      for(let start=offsets[0]+128;start<duration;start+=128)process(inputs)
      const data=send.mock.calls[0][0]
      expect(data).toHaveLength(duration)
      expect(data.every((value:number)=>value===3/8)).toBe(true)
    }else{
      expect(process([...inputs,silence].slice(0,width),first)).toBe(false)
      expect(first).toEqual(silence)
      expect(send).toHaveBeenCalledWith('input-lost')
      expect(process(inputs,first.fill(1))).toBe(false)
      expect(first).toEqual(silence)
    }
    expect(send).toHaveBeenCalledOnce()
  }
})

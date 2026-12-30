import {afterEach, expect, it, vi} from 'vitest'
import {checkPins,InputRouteChanged} from './checkPins'

afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function harness() {
  vi.useFakeTimers()
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setTimeout,setInterval}))
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false}))
  vi.stubGlobal('location',{origin:'https://unused.invalid'})
  const track=()=>Object.assign(new EventTarget(),{
    readyState:'live',enabled:true,muted:false,label:'Interface',
    getSettings:()=>({sampleRate:44100,channelCount:4,sampleSize:16,deviceId:'private'}),
    stop:vi.fn(),
  })
  const requested=track(),other=track()
  let current=requested
  const stream=Object.assign(new EventTarget(),{
    active:true,getAudioTracks:()=>[current],getTracks:()=>[current],
  })
  vi.stubGlobal('navigator',{mediaDevices:Object.assign(new EventTarget(),{getUserMedia:async()=>stream})})
  const close=vi.fn(async()=>{}),disconnect=vi.fn(),options=vi.fn()
  const port={close:vi.fn(),onmessage:(_event:{data:Float32Array|string})=>{},onmessageerror:()=>{}}
  vi.stubGlobal('AudioWorkletNode',class {
    port=port
    constructor(_ctx:unknown,_name:string,setup:unknown){options(setup)}
  })
  vi.stubGlobal('AudioContext',class extends EventTarget {
    state='running'
    baseLatency=.005
    sampleRate=48000
    audioWorklet={addModule:async()=>{}}
    close=close
    async resume(){}
    createMediaStreamSource(){return {disconnect,connect:()=>{}}}
  })
  const report=vi.fn()
  const result=checkPins({mode:'stereo',separate:true,patch:{width:4,left:4,right:1,extra:[2]}},
    new AbortController().signal,report)
  return {options,requested,other,stream,close,disconnect,port,report,result,replace:()=>{current=other}}
}

it('stops a silent level check on stream substitution even with the same settings and no event',async()=>{
  const {requested,other,close,disconnect,options,port,report,result,replace}=harness()
  await vi.advanceTimersByTimeAsync(0)
  expect(options).toHaveBeenCalledWith(expect.objectContaining({numberOfOutputs:0,processorOptions:{pins:[4,1,2],width:4}}))
  const event={data:Float32Array.of(.5,.1,.3)}
  port.onmessage(event)
  expect(report).toHaveBeenCalledWith(expect.objectContaining({pins:[4,1,2],format:expect.stringContaining('16-bit input')}))
  expect(JSON.stringify(report.mock.calls)).not.toContain('private')
  replace()
  port.onmessage(event)
  await expect(result).rejects.toBeInstanceOf(InputRouteChanged)
  expect(report).toHaveBeenCalledOnce()
  for(const cleanup of [requested.stop,other.stop,close,disconnect,port.close]) expect(cleanup).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('distinguishes an interrupted stream from a stalled meter and releases both',async()=>{
  const disconnected=harness()
  await vi.advanceTimersByTimeAsync(0)
  disconnected.stream.dispatchEvent(new Event('inactive'))
  await expect(disconnected.result).rejects.toBeInstanceOf(InputRouteChanged)
  expect(disconnected.close).toHaveBeenCalledOnce()
  const stalled=harness()
  const outcome=stalled.result.catch(error=>error)
  await vi.advanceTimersByTimeAsync(3000)
  const error=await outcome
  expect(error).toBeInstanceOf(Error)
  expect(error).not.toBeInstanceOf(InputRouteChanged)
  expect(error.message).toMatch(/stopped responding/)
  expect(stalled.close).toHaveBeenCalledOnce()
  expect(stalled.report).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects a malformed meter reply without invalidating the good route or its calibration',async()=>{
  const {port,report,result,disconnect,close,requested}=harness()
  await vi.advanceTimersByTimeAsync(0)
  port.onmessage({data:Float32Array.of(.4,NaN,.5)})
  const error=await result.catch(reason=>reason)
  expect(error).not.toBeInstanceOf(InputRouteChanged)
  expect(error.message).toMatch(/Invalid meter reading/)
  expect(report).not.toHaveBeenCalled()
  expect(requested.stop).toHaveBeenCalled()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('distinguishes missing or changed graph width from a malformed peak without a device event',async()=>{
  type Probe={process(channels:Float32Array[][]):boolean}
  let Probe!:new(options:{processorOptions:{width:number;pins:number[]}})=>Probe
  const postMessage=vi.fn()
  vi.stubGlobal('AudioWorkletProcessor',class{port={postMessage}})
  vi.stubGlobal('registerProcessor',(_:string,ctor:typeof Probe)=>{Probe=ctor})
  await import('./pinProbe')
  const channels=Array.from({length:4},()=>new Float32Array(128))
  for(const incoming of [[],channels.slice(0,2),[...channels,channels[0]]]){
    postMessage.mockClear()
    const meter=new Probe({processorOptions:{width:4,pins:[4,1,2]}})
    expect(meter.process([[]])).toBe(true)
    expect(meter.process([channels])).toBe(true)
    expect(meter.process([incoming])).toBe(false)
    expect(meter.process([channels])).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()
    expect(postMessage).toHaveBeenCalledWith('input-lost')
  }
  const {port,result,close,requested,report}=harness()
  await vi.advanceTimersByTimeAsync(0)
  port.onmessage({data:postMessage.mock.calls[0][0]})
  await expect(result).rejects.toBeInstanceOf(InputRouteChanged)
  expect(close).toHaveBeenCalledOnce()
  expect(requested.stop).toHaveBeenCalledOnce()
  expect(report).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

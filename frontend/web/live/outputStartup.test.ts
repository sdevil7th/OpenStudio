import {afterEach,expect,it,vi} from 'vitest'
import {BrowserHost} from '../host'
import type {Library} from '../library'
import {blank} from '../session'
import {CalibrationRouteChanged,calibrate} from './calibration'
import {selectedOutput,selectOutput} from './output'

// No worklet, network or permission prompt. The real host must stop before
// opening the microphone or journal when an already selected sink is lost.
vi.mock('./mixerLoader',()=>({mixerLoader:()=>async()=>({})}))
afterEach(async()=>{
  await selectOutput(undefined,new AbortController().signal)
  vi.unstubAllGlobals()
})

function browser(){
  const getUserMedia=vi.fn().mockRejectedValue(Error('simulated denial'))
  vi.stubGlobal('navigator',{mediaDevices:Object.assign(new EventTarget(),{getUserMedia})})
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setTimeout,setInterval}))
  vi.stubGlobal('location',{origin:'https://unused.invalid'})
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false}))
  vi.stubGlobal('Worker',vi.fn())
  vi.stubGlobal('AudioWorkletNode',vi.fn())
  const cb={inputChanged:vi.fn(),peak:vi.fn(),position:vi.fn(),started:vi.fn()}
  const begin=vi.fn()
  const host=new BrowserHost({begin} as unknown as Library)
  return {getUserMedia,host,cb,begin}
}

it.each(['ignored','removed','fallback','blocked resume'])('handles %s during monitor and loopback startup',async fault=>{
  const {getUserMedia,host,cb,begin}=browser()
  const close=vi.fn(async()=>{})
  let starting=false
  vi.stubGlobal('AudioContext',class extends EventTarget {
    sampleRate=48000
    audioWorklet={addModule:async()=>{}}
    state='suspended'
    sinkId=starting&&fault==='fallback'?'unexpected':''
    close=close
    async setSinkId(id:string) {
      if(starting&&fault==='removed')throw Error('device error')
      if(!starting||fault!=='ignored')this.sinkId=id
    }
    async resume(){
      if(fault==='blocked resume')throw Error('start denied')
      this.state='running'
    }
  })
  const target=fault==='fallback'?undefined:{id:'phones',label:'Wired'}
  const ctrl=new AbortController()
  await selectOutput(target,ctrl.signal)
  close.mockClear()
  starting=true
  const attempt=host.capture({doc:blank(),media:new Map()},0,cb,{lowCut:false,compress:false,db:-20})
  const denied=fault==='blocked resume'
  await expect(attempt).rejects.toThrow(denied?/start denied/:/output unavailable/)
  expect(cb.inputChanged).toHaveBeenCalledTimes(denied?0:1)
  const failure=await calibrate(ctrl.signal).catch(e=>e)
  if(denied){
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(CalibrationRouteChanged)
    expect(failure.message).toMatch(/start denied/)
  }else expect(failure).toBeInstanceOf(CalibrationRouteChanged)
  expect(selectedOutput()).toEqual(target)
  expect(close).toHaveBeenCalledTimes(2)
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(cb.started).not.toHaveBeenCalled()
  expect(begin).not.toHaveBeenCalled()
})

it.each(['default change','silent fallback','dry input','deliberate switch'])('handles %s on an idle cached output before a second take',async fault=>{
  const {getUserMedia,host,cb,begin}=browser()
  class Context extends EventTarget {
    sampleRate=48000
    audioWorklet={addModule:async()=>{}}
    destination={maxChannelCount:2}
    state='suspended'
    sinkId=''
    constructor(){super();contexts.push(this)}
    async setSinkId(id:string){this.sinkId=id}
    async resume(){this.state='running'}
    async suspend(){this.state='suspended'}
    async close(){this.state='closed'}
  }
  const contexts:Context[]=[]
  vi.stubGlobal('AudioContext',Context)
  const capture=()=>host.capture({doc:blank(),media:new Map()},0,cb,
    fault==='dry input'?undefined:{lowCut:false,compress:false,db:-20},
    undefined,fault==='dry input'?{mode:'mono'}:{mode:'mono',correction:{mode:'mono',ms:22}})
  const select=()=>selectOutput({id:'phones',label:'Wired'},new AbortController().signal)
  if(fault==='silent fallback')await select()
  await expect(capture()).rejects.toThrow(/simulated denial/)
  const cached=contexts.at(-1)!
  expect(cached.state).toBe('suspended')
  expect(cb.inputChanged).not.toHaveBeenCalled()
  if(fault==='silent fallback')cached.sinkId=''
  else cached.dispatchEvent(new Event('sinkchange'))
  if(fault==='deliberate switch'){
    await select()
    await expect(capture()).rejects.toThrow(/simulated denial/)
    expect(cb.inputChanged).not.toHaveBeenCalled()
  }else{
    await expect(capture()).rejects.toThrow(/output changed/i)
    expect(cb.inputChanged).toHaveBeenCalledOnce()
    expect(getUserMedia).toHaveBeenCalledOnce()
    // Following an explicit recheck the old context cannot keep blocking startup.
    await expect(capture()).rejects.toThrow(/simulated denial/)
    expect(cb.inputChanged).toHaveBeenCalledOnce()
  }
  expect(cached.state).toBe('closed')
  expect(getUserMedia).toHaveBeenCalledTimes(2)
  expect(begin).not.toHaveBeenCalled()
  expect(cb.started).not.toHaveBeenCalled()
})

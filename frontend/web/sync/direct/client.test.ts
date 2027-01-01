import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {request,type CloudTask} from './client'

let taskWorker:Probe
class Probe {
  constructor(){taskWorker=this}
  postMessage=vi.fn()
  terminate=vi.fn()
  onmessage!:(event:{data:object})=>void
  send(data:object){this.onmessage({data})}
}
beforeEach(()=>{
  vi.useFakeTimers()
  vi.stubGlobal('window',globalThis)
  vi.stubGlobal('Worker',Probe)
})
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

type Manual=Extract<CloudTask,{mode:'join'|'open'|'resolve'}>
it.each(['join','open','resolve'] as const)('renews the idle deadline on completed downloads for %s',async mode=>{
  const result=request({mode} as Manual)
  for(let i=0;i<5;i++){
    await vi.advanceTimersByTimeAsync(240000)
    taskWorker.send({activity:true})
    expect(taskWorker.terminate).not.toHaveBeenCalled()
  }
  taskWorker.send({link:'complete'})
  await expect(result).resolves.toEqual({link:'complete'})
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
it('still stops a stalled manual restore after one idle window',async()=>{
  const result=expect(request({mode:'open'} as Manual)).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(599999)
  taskWorker.send({activity:true})
  await vi.advanceTimersByTimeAsync(599999)
  expect(taskWorker.terminate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
})
it('keeps the startup fallback deadline fixed even if a worker reports activity',async()=>{
  const result=expect(request({mode:'advance'} as Extract<CloudTask,{mode:'advance'}>,120000)).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(119999)
  taskWorker.send({activity:true})
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
})
it('honors cancellation after progress without leaving a delayed retry',async()=>{
  const controller=new AbortController()
  const result=expect(request({mode:'open'} as Manual,600000,controller.signal)).rejects.toMatchObject({name:'AbortError'})
  taskWorker.send({activity:true})
  controller.abort()
  await result
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

type Startup=Extract<CloudTask,{mode:'advance'}>
it('keeps a skippable large project opening as long as newly verified parts arrive',async()=>{
  const progress=vi.fn()
  const result=request({mode:'advance'} as Startup,120000,new AbortController().signal,progress)
  for(let checked=1;checked<=5;checked++){
    await vi.advanceTimersByTimeAsync(90000)
    taskWorker.send({verifiedParts:{checked,total:5}})
    expect(progress).toHaveBeenLastCalledWith(checked,5)
  }
  expect(taskWorker.terminate).not.toHaveBeenCalled()
  taskWorker.send({id:'newest'})
  await expect(result).resolves.toEqual({id:'newest'})
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
it('does not renew launch for retries, malformed parts, metadata activity or a changed total',async()=>{
  const progress=vi.fn()
  const result=expect(request({mode:'advance'} as Startup,120000,new AbortController().signal,progress)).rejects.toThrow(/timed out/)
  taskWorker.send({verifiedParts:{checked:2,total:5}})
  await vi.advanceTimersByTimeAsync(119999)
  for(const verifiedParts of [null,{checked:2,total:5},{checked:1,total:5},{checked:3,total:7},
    {checked:6,total:5},{checked:3.5,total:5}])taskWorker.send({verifiedParts})
  taskWorker.send({activity:true})
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(progress).toHaveBeenCalledTimes(1)
})
it('caps a progressing startup at thirty minutes and ignores late results after suspension',async()=>{
  const progress=vi.fn()
  const result=expect(request({mode:'advance'} as Startup,120000,new AbortController().signal,progress)).rejects.toThrow(/timed out/)
  for(let checked=1;checked<30;checked++){
    await vi.advanceTimersByTimeAsync(60000)
    taskWorker.send({verifiedParts:{checked,total:500}})
  }
  vi.setSystemTime(Date.now()+60001)
  taskWorker.send({id:'late'})
  await result
  expect(progress).toHaveBeenCalledTimes(29)
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
it('opens local immediately even after multiple verified cloud parts',async()=>{
  const ctl=new AbortController(),progress=vi.fn()
  const result=expect(request({mode:'advance'} as Startup,120000,ctl.signal,progress)).rejects.toMatchObject({name:'AbortError'})
  taskWorker.send({verifiedParts:{checked:1,total:3}})
  taskWorker.send({verifiedParts:{checked:2,total:3}})
  ctl.abort()
  taskWorker.send({verifiedParts:{checked:3,total:3}})
  await result
  expect(progress).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
})

it('keeps the startup limit fixed without a visible progress callback',async()=>{
  const result=expect(request({mode:'advance'} as Startup,120000,new AbortController().signal)).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(119999)
  taskWorker.send({verifiedParts:{checked:1,total:10}})
  await vi.advanceTimersByTimeAsync(1)
  await result
  expect(taskWorker.terminate).toHaveBeenCalledOnce()
})

it('rejects an already cancelled read without loading the worker script',async()=>{
  const worker=vi.fn(function(){return new Probe()})
  vi.stubGlobal('Worker',worker)
  const signal=AbortSignal.abort()
  await expect(request({mode:'open'} as Manual,500,signal)).rejects.toBe(signal.reason)
  expect(worker).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

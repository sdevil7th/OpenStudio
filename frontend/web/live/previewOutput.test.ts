import { afterEach, expect, it, vi } from 'vitest'
import { selectOutput } from './output'
import { PreviewOutput } from './previewOutput'

class Context extends EventTarget {
  sinkId=''
  state='suspended'
  resume=vi.fn(async()=>{this.state='running'})
  close=vi.fn(async()=>{this.state='closed'})
  setSinkId=vi.fn(async(id:string)=>{this.sinkId=id})
}

afterEach(async()=>{
  await selectOutput(undefined,new AbortController().signal)
  vi.unstubAllGlobals()
})

it('notifies the preview owner once on sink loss without an ended event',async()=>{
  vi.stubGlobal('AudioContext',Context)
  await selectOutput({id:'phones',label:'Headphones'},new AbortController().signal)
  const release=vi.fn()
  const preview=new PreviewOutput(release)
  const context=await preview.resume() as unknown as Context
  expect(preview.active()).toBe(true)
  expect(context.sinkId).toBe('phones')
  context.sinkId=''
  context.dispatchEvent(new Event('sinkchange'))
  context.dispatchEvent(new Event('statechange'))
  expect(preview.active()).toBe(false)
  expect(release).toHaveBeenCalledTimes(1)
  expect(context.close).toHaveBeenCalledTimes(1)
})

it('rejects an interrupted route after a read even when the state event is late',async()=>{
  vi.stubGlobal('AudioContext',Context)
  const release=vi.fn()
  const preview=new PreviewOutput(release)
  const context=await preview.resume() as unknown as Context
  context.state='interrupted'
  expect(preview.active()).toBe(false)
  context.dispatchEvent(new Event('statechange'))
  expect(release).toHaveBeenCalledTimes(1)
  expect(context.close).toHaveBeenCalledTimes(1)
})

it('reports state-only interruptions but ignores events after dismissal',async()=>{
  vi.stubGlobal('AudioContext',Context)
  const release=vi.fn()
  for(const dismiss of [true,false]) {
    const preview=new PreviewOutput(release)
    const context=await preview.resume() as unknown as Context
    if(dismiss) preview.close()
    context.state='suspended'
    context.dispatchEvent(new Event('statechange'))
    expect(release).toHaveBeenCalledTimes(dismiss?0:1)
    expect(context.close).toHaveBeenCalledTimes(1)
  }
})

it('ignores a late resume after stop',async()=>{
  vi.stubGlobal('AudioContext',Context)
  const release=vi.fn()
  const preview=new PreviewOutput(release)
  const ready=preview.resume()
  preview.close()
  await expect(ready).resolves.toBeUndefined()
  expect(preview.active()).toBe(false)
  expect(release).not.toHaveBeenCalled()
})

it.each(['resolved','rejected','threw','timeout'])('retires a stopped source once if suspension %s',async outcome=>{
  vi.stubGlobal('AudioContext',Context)
  const preview=new PreviewOutput(vi.fn())
  const ctx=await preview.resume() as unknown as Context
  let done:()=>void=()=>{}
  const pending=new Promise<void>(resolve=>{done=resolve})
  const suspend=vi.fn(()=>{
    if(outcome==='threw')throw Error()
    if(outcome==='timeout')return pending
    if(outcome==='rejected')return Promise.reject(Error())
    return Promise.resolve()
  })
  Object.assign(ctx,{suspend})
  vi.useFakeTimers()
  try{
    preview.close(true)
    expect(preview.active()).toBe(false)
    preview.close()
    await vi.advanceTimersByTimeAsync(outcome==='timeout'?150:0)
    expect(ctx.close).toHaveBeenCalledTimes(1)
    done()
    await vi.advanceTimersByTimeAsync(500)
    expect(ctx.close).toHaveBeenCalledTimes(1)
    expect(suspend).toHaveBeenCalledTimes(1)
  }finally{vi.useRealTimers()}
})

it('retires a silent fallback to default while an explicit output is active',async()=>{
  vi.stubGlobal('AudioContext',Context)
  await selectOutput({id:'phones',label:'Headphones'},new AbortController().signal)
  vi.useFakeTimers()
  try{
    const release=vi.fn()
    for(const dismiss of [true,false]){
      const preview=new PreviewOutput(release)
      const context=await preview.resume() as unknown as Context
      if(dismiss) preview.close()
      context.sinkId=''
      vi.advanceTimersByTime(200)
      expect(release).toHaveBeenCalledTimes(dismiss?0:1)
      expect(context.close).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    }
  }finally{vi.useRealTimers()}
})

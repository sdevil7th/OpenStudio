import { afterEach, expect, it, vi } from 'vitest'
import { protectCapture,monitoringOutputWarning } from './guard'
import { selectOutput } from '../live/output'

function setup(origin = 'https://appassets.androidplatform.net') {
  const calls: string[] = []
  const port = {
    onmessage: null as ((message: {data: string}) => void) | null,
    postMessage(data: string) { calls.push(data) },
    answer(value: string, index = 0) { port.onmessage?.({data:calls[index].slice(0,37)+value}) },
  }
  vi.stubGlobal('location', {origin})
  vi.stubGlobal('window', { OpenStudioInput: port, setTimeout, clearTimeout })
  const abort = new AbortController()
  const interrupt = vi.fn()
  return { calls, port, abort, interrupt, open: (monitor = true) => protectCapture(monitor, abort.signal, interrupt) }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
it('never calls the Android channel from the public web app', async () => {
  const { calls, open } = setup('https://studio.openstudio.org.in')
  const release = await open()
  release()
  expect(calls).toEqual([])
})
it('rejects unsafe headphone routes before granting and ignores stale responses', async () => {
  const { calls, port, open, interrupt } = setup()
  const first = open()
  expect(calls[0]).toMatch(/:monitor$/)
  port.answer('headphones')
  await expect(first).rejects.toThrow(/wired headphones/)
  expect(calls[1]).toMatch(/:done$/)
  const second = open(false)
  expect(calls[2]).toMatch(/:dry$/)
  port.answer('route')
  port.answer('ok', 2)
  const release = await second
  expect(interrupt).not.toHaveBeenCalled()
  port.answer('memory', 2)
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/low memory/),expect.objectContaining({reason:'memory'}))
  release()
  port.answer('hot', 2)
  expect(calls).toHaveLength(4)
  expect(interrupt).toHaveBeenCalledOnce()
})
it('aborts a pending guard and releases a live grant exactly once', async () => {
  const {calls, abort, open, interrupt} = setup()
  const first = open()
  abort.abort()
  await expect(first).rejects.toMatchObject({ name:'AbortError' })
  expect(calls).toHaveLength(2)
  expect(interrupt).not.toHaveBeenCalled()
  const second = setup()
  const pending = second.open()
  second.port.answer('ok')
  const release = await pending
  second.abort.abort()
  release()
  expect(second.calls).toHaveLength(2)
  expect(second.interrupt).not.toHaveBeenCalled()
})
it('expires an unresponsive startup and does not let a second request steal an active channel', async () => {
  vi.useFakeTimers()
  const {open, calls} = setup()
  const first = open()
  await expect(open()).rejects.toThrow(/readiness/)
  vi.advanceTimersByTime(5000)
  await expect(first).rejects.toThrow(/stopped responding/)
  expect(calls).toHaveLength(2)
})

it.each([true,false])('renews only a matching lease and interrupts when native checks disappear (monitor=%s)',async monitor=>{
  vi.useFakeTimers()
  const {open,port,interrupt,calls}=setup()
  const pending=open(monitor)
  port.answer('ok')
  const release=await pending
  vi.advanceTimersByTime(6000)
  port.answer('ok')
  vi.advanceTimersByTime(6000)
  expect(interrupt).not.toHaveBeenCalled()
  port.onmessage?.({data:crypto.randomUUID()+':ok'})
  vi.advanceTimersByTime(2000)
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/stopped responding/),expect.objectContaining({reason:'timeout'}))
  expect(port.onmessage).toBeNull()
  release()
  vi.advanceTimersByTime(20000)
  expect(calls).toHaveLength(2)
  expect(interrupt).toHaveBeenCalledOnce()
})

it('distinguishes unknown space and cannot leave the lease busy if WebView closes',async()=>{
  const {open,port}=setup()
  const first=open(false)
  port.answer('unknown')
  await expect(first).rejects.toThrow(/could not check available storage/)
  Object.defineProperty(port,'onmessage',{set(){throw Error('retired')}})
  await expect(open()).rejects.toThrow(/readiness/)
  const next=setup()
  const pending=next.open()
  next.port.answer('ok')
  const release=await pending
  release()
})

it('reports route loss separately from resource checks before and after admission',async()=>{
  const {port,interrupt,open}=setup()
  const first=open(false)
  port.answer('route')
  await expect(first).rejects.toMatchObject({reason:'route'})
  const second=open(false)
  port.answer('ok',2)
  await second
  port.answer('route',2)
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/route changed/),expect.objectContaining({reason:'route'}))
})

it('requires a dedicated loopback grant, rechecks that grant and times out before the next pulse',async()=>{
  vi.useFakeTimers()
  const {calls,port,abort,interrupt}=setup()
  const loopback=vi.fn()
  const begin=()=>protectCapture({loopback},abort.signal,interrupt)
  const older=begin()
  expect(calls[0]).toMatch(/:loopback$/)
  port.answer('loopback-older')
  await expect(older).rejects.toThrow(/Android 13/)
  const wrong=begin()
  port.answer('loopback-unavailable',2)
  await expect(wrong).rejects.toThrow(/single wired or USB/)
  expect(loopback).not.toHaveBeenCalled()
  const grant=begin()
  port.answer('ok',4)
  const release=await grant
  expect(loopback).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(200)
  port.answer('ok',4)
  expect(loopback).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(300)
  port.answer('ok',2)
  expect(loopback).toHaveBeenCalledTimes(2)
  expect(interrupt).not.toHaveBeenCalled()
  vi.advanceTimersByTime(200)
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(expect.any(String),expect.objectContaining({reason:'timeout'}))
  release()
  expect(calls).toHaveLength(6)
  expect(vi.getTimerCount()).toBe(0)
})

it('never inherits a predicted headphone grant for an explicit APK sink, even during admission',async()=>{
  vi.stubGlobal('AudioContext',class{
    sinkId=''
    async setSinkId(id:string){this.sinkId=id}
    async close(){}
  })
  const {open,calls,port}=setup()
  const choice={id:'opaque-id',label:'Headphones'}
  const select=(output?:typeof choice)=>selectOutput(output,new AbortController().signal)
  try{
    const pending=open()
    await select(choice)
    port.answer('ok')
    await expect(pending).rejects.toThrow(/System default/)
    expect(monitoringOutputWarning()).toMatch(/record without monitoring/)
    await expect(open()).rejects.toThrow(/System default/)
    expect(calls).toHaveLength(2)
    const dry=open(false)
    port.answer('ok',2)
    const release=await dry
    release()
    expect(calls[2]).toMatch(/:dry$/)
    const browser=setup('https://studio.openstudio.org.in')
    expect(monitoringOutputWarning()).toBeUndefined()
    const close=await browser.open()
    close()
    expect(browser.calls).toEqual([])
  }finally{
    await select()
  }
})

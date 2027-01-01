import {afterEach,expect,it,vi} from 'vitest'
import {mixerLoader} from './mixerLoader'

const moduleBytes=()=>new Response(new Uint8Array([0,97,115,109,1,0,0,0]))
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

it('aborts a stuck download after Stop and disregards late errors on the next load',async()=>{
  let rejectFirst!:(error:Error)=>void
  const request=vi.fn().mockImplementationOnce(()=>new Promise<Response>((_,reject)=>{rejectFirst=reject}))
    .mockResolvedValueOnce(moduleBytes())
  vi.stubGlobal('fetch',request)
  const load=mixerLoader('mixer.wasm')
  const stop=new AbortController()
  const waiting=load(stop.signal)
  stop.abort()
  await expect(waiting).rejects.toMatchObject({name:'AbortError'})
  expect(request.mock.calls[0][1].signal.aborted).toBe(true)
  const next=await load()
  rejectFirst(Error('Stale request'))
  expect(await load()).toBe(next)
  expect(request).toHaveBeenCalledTimes(2)
})
it('preserves the render when playback cancels a shared load',async()=>{
  const request=vi.fn().mockResolvedValue(moduleBytes())
  vi.stubGlobal('fetch',request)
  const load=mixerLoader('mixer.wasm')
  const stop=new AbortController()
  const [playing,rendering]=[load(stop.signal),load()]
  stop.abort()
  await expect(playing).rejects.toMatchObject({name:'AbortError'})
  expect(request.mock.calls[0][1].signal.aborted).toBe(false)
  expect(await rendering).toBe(await load())
  expect(request).toHaveBeenCalledTimes(1)
})
it('expires unresponsive loads even without an abortable browser fetch',async()=>{
  vi.useFakeTimers()
  const request=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValueOnce(moduleBytes())
  vi.stubGlobal('fetch',request)
  const load=mixerLoader('mixer.wasm',500)
  const expected=expect(load()).rejects.toThrow('too long')
  await vi.advanceTimersByTimeAsync(500)
  await expected
  expect(vi.getTimerCount()).toBe(0)
  expect(await load()).toBeInstanceOf(WebAssembly.Module)
})

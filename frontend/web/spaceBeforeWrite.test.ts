import {afterEach,expect,it,vi} from 'vitest'
import {spaceBeforeWrite} from './spaceBeforeWrite'

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

it('cancels a held estimate immediately, ignores a late result and frees its timer',async()=>{
  vi.useFakeTimers()
  let release!:(s:StorageEstimate)=>void
  const estimate=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}))
    .mockResolvedValue({quota:1000,usage:500})
  vi.stubGlobal('navigator',{storage:{estimate}})
  const c=new AbortController()
  const first=spaceBeforeWrite('Retry.',c.signal)
  c.abort()
  await expect(first).rejects.toMatchObject({name:'AbortError'})
  expect(vi.getTimerCount()).toBe(0)
  const retry=spaceBeforeWrite('Retry.')
  release({quota:0,usage:0})
  expect(await retry).toEqual({quota:1000,usage:500})
  await expect(spaceBeforeWrite('Retry.',c.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(estimate).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects stale replies even when suspension delays the timeout callback',async()=>{
  vi.useFakeTimers()
  vi.stubGlobal('navigator',{storage:{estimate:async()=>({quota:1e9,usage:0})}})
  const reading=spaceBeforeWrite('No recording started.')
  vi.setSystemTime(Date.now()+6000)
  await expect(reading).rejects.toThrow('Storage check timed out. No recording started.')
  expect(vi.getTimerCount()).toBe(0)
})

it('allows unsupported estimates and preserves explicit zero space',async()=>{
  vi.stubGlobal('navigator',{})
  expect(await spaceBeforeWrite('Retry.')).toBeUndefined()
  vi.stubGlobal('navigator',{storage:{estimate:vi.fn().mockRejectedValueOnce(Error('Unavailable')).mockResolvedValue({quota:0,usage:0})}})
  expect(await spaceBeforeWrite('Retry.')).toBeUndefined()
  expect(await spaceBeforeWrite('Retry.')).toEqual({quota:0,usage:0})
})

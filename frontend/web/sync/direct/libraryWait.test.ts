import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {libraryRead,libraryWait,ProviderRetry} from './libraryWait'
import {Retry,Reconnect} from './transport'

const stored=new Map<string,string>()
beforeEach(()=>{
  vi.useFakeTimers()
  vi.stubGlobal('sessionStorage',{getItem:(key:string)=>stored.get(key),
    setItem:(key:string,value:string)=>stored.set(key,value)})
})
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();stored.clear()})
const account=()=>({id:crypto.randomUUID(),provider:'google'} as const)
it('guards delayed joins and open requests through a clock jump without leaking to other logins',async()=>{
  const auth=account()
  const refresh=vi.fn(),fetch=vi.fn(async()=>7)
  await expect(libraryRead(auth,async()=>{throw new ProviderRetry('private project',92000)},refresh))
    .rejects.toThrow(/pause ends/)
  expect(refresh).toHaveBeenCalledOnce()
  expect([...stored.values()].join('')).not.toMatch(/private project/)
  expect(libraryWait({...auth,provider:'huggingface'})).toBe(0)
  expect(libraryWait(account())).toBe(0)
  vi.setSystemTime(Date.now()+86400000)
  vi.advanceTimersByTime(91999)
  await expect(libraryRead(auth,fetch,refresh)).rejects.toThrow(/pause/)
  expect(fetch).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(await libraryRead(auth,fetch,refresh)).toBe(7)
})
it('recalls only the remaining time on a page reload, including after competing replies',async()=>{
  const auth=account(),refresh=vi.fn()
  let reject!:(reason:unknown)=>void
  const late=libraryRead(auth,()=>new Promise((_,fail)=>{reject=fail}),refresh)
  await expect(libraryRead(auth,async()=>{throw new ProviderRetry('wait',92000)},refresh)).rejects.toThrow()
  vi.advanceTimersByTime(31000)
  reject(new ProviderRetry('shorter',4000))
  await expect(late).rejects.toThrow()
  vi.resetModules()
  const reloaded=await import('./libraryWait')
  expect(reloaded.libraryWait(auth)).toBe(61000)
  vi.advanceTimersByTime(61000)
  expect(reloaded.libraryWait(auth)).toBe(0)
})
it('does not impose storage delays for invalid codes, cancellation or expired credentials',async()=>{
  const auth=account(),refresh=vi.fn()
  for(const error of [new Retry('wrong code'),new DOMException('Cancelled','AbortError'),new Reconnect('expired')]){
    await expect(libraryRead(auth,async()=>{throw error},refresh)).rejects.toBe(error)
    expect(libraryWait(auth)).toBe(0)
  }
  expect(refresh).not.toHaveBeenCalled()
})

it('ignores a late rate limit from a previous login after a new account has been throttled',async()=>{
  const old=account(),current=account(),refresh=vi.fn()
  let reject!:(reason:unknown)=>void
  const late=libraryRead(old,()=>new Promise((_,fail)=>{reject=fail}),refresh)
  await expect(libraryRead(current,async()=>{throw new ProviderRetry('wait',92000)},refresh)).rejects.toThrow()
  reject(new ProviderRetry('old account',4000))
  await expect(late).rejects.toThrow()
  expect(libraryWait(current)).toBe(92000)
  vi.resetModules()
  const reloaded=await import('./libraryWait')
  expect(reloaded.libraryWait(current)).toBe(92000)
})

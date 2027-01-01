import {afterEach,expect,it,vi} from 'vitest'
import {copyOnClick,limited,remaining} from './roomLease'

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})

it('bounds displays from request start, allowing neither a suspended clock nor a wall rollback to renew the view',()=>{
  const now=vi.spyOn(Date,'now').mockReturnValue(1000)
  const ticks=vi.spyOn(performance,'now').mockReturnValue(250)
  const deadline=limited(900,150,86400000)
  expect(remaining(deadline)).toBe(299900)
  expect(remaining(limited(900,150,86400000,30000))).toBe(29900)
  for(const n of [0,-1,NaN,Infinity,500.5,100])expect(()=>limited(900,150,n)).toThrow(/expired/)
  now.mockReturnValue(300901)
  expect(remaining(deadline)).toBeLessThan(0)
  now.mockReturnValue(0)
  ticks.mockReturnValue(300150)
  expect(remaining(deadline)).toBe(0)
})

it('starts the clipboard API in the user gesture but delivers no bytes until verification',async()=>{
  class Item {constructor(public data:Record<string,Promise<Blob>>){}}
  let accept!:(text:string)=>void
  const link=new Promise<string>(resolve=>{accept=resolve})
  const writes:string[]=[]
  const write=vi.fn(async([item]:Item[])=>{
    writes.push(await (await item.data['text/plain']).text())
  })
  vi.stubGlobal('ClipboardItem',Item)
  vi.stubGlobal('navigator',{clipboard:{write}})
  const task=copyOnClick(link)
  expect(write).toHaveBeenCalledTimes(1)
  expect(writes).toEqual([])
  accept('approved')
  expect(await task).toBe(true)
  expect(writes).toEqual(['approved'])
  expect(await copyOnClick(Promise.reject(Error('expired')))).toBe(false)
  expect(writes).toEqual(['approved'])
})

it('never retries a rejected, disabled or missing clipboard outside the gesture',async()=>{
  const write=vi.fn(async()=>{throw Error('Denied')})
  const writeText=vi.fn()
  vi.stubGlobal('ClipboardItem',class {})
  vi.stubGlobal('navigator',{clipboard:{write,writeText}})
  expect(await copyOnClick(Promise.resolve('approved'))).toBe(false)
  vi.stubGlobal('ClipboardItem',undefined)
  expect(await copyOnClick(Promise.resolve('approved'))).toBe(false)
  expect(write).toHaveBeenCalledTimes(1)
  expect(writeText).not.toHaveBeenCalled()
})

import {afterEach,expect,it,vi} from 'vitest'
import {currentOutput,outputSupported,pickOutput,resumeOutput,selectedOutput,selectOutput} from './output'

class Context extends EventTarget {
  sinkId=''
  state='suspended'
  resume=vi.fn(async()=>{this.state='running'})
  close=vi.fn(async()=>{this.state='closed'})
  setSinkId=vi.fn(async(id:string)=>{this.sinkId=id})
}
const input=(ctx:Context)=>ctx as unknown as AudioContext
const choice={id:'interface',label:'USB Out'}
const set=(id=choice)=>selectOutput(id,new AbortController().signal)

afterEach(async()=>{
  await selectOutput(undefined,new AbortController().signal)
  vi.unstubAllGlobals()
})

it('keeps existing default contexts unchanged, requires every named route to match and retires old contexts',async()=>{
  vi.stubGlobal('AudioContext',Context)
  const ctx=new Context()
  await resumeOutput(input(ctx))
  expect(ctx.setSinkId).not.toHaveBeenCalled()
  await set()
  expect(currentOutput(input(ctx))).toBe(false)
  const second=new Context()
  await resumeOutput(input(second))
  await resumeOutput(input(second))
  expect(second.setSinkId).toHaveBeenCalledExactlyOnceWith(choice.id)
  expect(currentOutput(input(second))).toBe(true)
  second.sinkId=''
  second.dispatchEvent(new Event('sinkchange'))
  expect(second.state).toBe('closed')
  expect(currentOutput(input(second))).toBe(false)
  expect(selectedOutput()).toEqual(choice)
})

it('never accepts an ignored or rejected sink and retains the previous route',async()=>{
  vi.stubGlobal('AudioContext',Context)
  await set()
  const ignored=new Context()
  ignored.setSinkId.mockImplementation(async()=>{})
  await expect(resumeOutput(input(ignored))).rejects.toThrow(/unavailable/)
  class Blocked extends Context { constructor(){super();this.setSinkId.mockRejectedValue(new Error('device'))} }
  vi.stubGlobal('AudioContext',Blocked)
  await expect(set({id:'next',label:'Other'})).rejects.toThrow(/unavailable/)
  expect(selectedOutput()).toEqual(choice)
})

it('keeps a late setup from rearming an aborted route',async()=>{
  let resolve!:()=>void
  class Slow extends Context {
    constructor(){
      super()
      this.setSinkId.mockImplementation(id=>new Promise<void>(done=>{resolve=()=>{this.sinkId=id;done()}}))
    }
  }
  vi.stubGlobal('AudioContext',Slow)
  const ctrl=new AbortController()
  const pending=selectOutput(choice,ctrl.signal)
  ctrl.abort()
  await expect(pending).rejects.toThrow()
  resolve()
  expect(selectedOutput()).toBeUndefined()
})

it('declines unsupported browsers and filters the system chooser result',async()=>{
  vi.stubGlobal('AudioContext',undefined)
  expect(outputSupported()).toBe(false)
  const selectAudioOutput=vi.fn().mockResolvedValueOnce({kind:'audioinput',deviceId:'mic'})
    .mockResolvedValueOnce({kind:'audiooutput',deviceId:'default'})
    .mockResolvedValueOnce({kind:'audiooutput',deviceId:'interface',label:'USB Out'})
  vi.stubGlobal('navigator',{mediaDevices:{selectAudioOutput}})
  await expect(pickOutput()).rejects.toThrow(/selectable/)
  expect(await pickOutput()).toBeUndefined()
  expect(await pickOutput()).toEqual(choice)
})

it('retires a default route once on sink change even when the browser keeps an empty sink ID',async()=>{
  const ctx=new Context()
  await resumeOutput(input(ctx))
  await resumeOutput(input(ctx))
  expect(currentOutput(input(ctx))).toBe(true)
  ctx.sinkId='speaker'
  expect(currentOutput(input(ctx))).toBe(false)
  ctx.sinkId=''
  ctx.dispatchEvent(new Event('sinkchange'))
  ctx.dispatchEvent(new Event('sinkchange'))
  expect(ctx.close).toHaveBeenCalledOnce()
  expect(currentOutput(input(ctx))).toBe(false)
  const retry=new Context()
  await resumeOutput(input(retry))
  expect(currentOutput(input(retry))).toBe(true)
  expect(selectedOutput()).toBeUndefined()
})

it('refuses to start on an unexpected route and handles loss during default context resume',async()=>{
  const wrong=new Context()
  wrong.sinkId='unexpected-output'
  await expect(resumeOutput(input(wrong))).rejects.toThrow(/output unavailable/)
  const early=new Context()
  early.resume.mockImplementation(async()=>{early.dispatchEvent(new Event('sinkchange'))})
  await expect(resumeOutput(input(early))).rejects.toThrow(/output unavailable/)
  expect(early.close).toHaveBeenCalledOnce()
})

it('retires a lost named output while close is pending even if the device reports the same ID again',async()=>{
  vi.stubGlobal('AudioContext',Context)
  await set()
  const ctx=new Context()
  let closed!:()=>void
  ctx.close.mockImplementation(()=>new Promise<void>(done=>{closed=done}))
  await resumeOutput(input(ctx))
  ctx.dispatchEvent(new Event('sinkchange')) // The initial selection may acknowledge asynchronously.
  expect(currentOutput(input(ctx))).toBe(true)
  ctx.sinkId=''
  ctx.dispatchEvent(new Event('sinkchange'))
  ctx.dispatchEvent(new Event('sinkchange'))
  ctx.sinkId=choice.id
  expect(currentOutput(input(ctx))).toBe(false)
  await expect(resumeOutput(input(ctx))).rejects.toThrow(/output unavailable/)
  expect(ctx.close).toHaveBeenCalledOnce()
  closed()
})

it('times out a silent output check, closes it and ignores a late switch after retry',async()=>{
  vi.useFakeTimers()
  try {
    vi.stubGlobal('AudioContext',Context)
    await set()
    const slow=new Context()
    let finish!:()=>void
    slow.setSinkId.mockImplementation(id=>new Promise<void>(resolve=>{
      finish=()=>{ slow.sinkId=id; resolve() }
    }))
    vi.stubGlobal('AudioContext',class extends Context { constructor(){super();return slow} })
    const pending=expect(set({id:'lost',label:'Unresponsive'})).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(5000)
    expect(slow.close).toHaveBeenCalledOnce()
    await pending
    expect(selectedOutput()).toEqual(choice)
    vi.stubGlobal('AudioContext',Context)
    const replacement={id:'other',label:'Other'}
    await set(replacement)
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(selectedOutput()).toEqual(replacement)
    expect(slow.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

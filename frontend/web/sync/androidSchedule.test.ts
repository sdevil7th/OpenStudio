import { afterEach, expect, it, vi } from 'vitest'
import { requestSchedule } from '../androidSync'
import { blank } from '../session'
import { Backups, type Grant } from './folder'

vi.mock('../android',()=>({android:true}))
vi.mock('./direct/files',()=>({bookmark:vi.fn()}))

function harness() {
  vi.useFakeTimers()
  const port={onmessage:null,postMessage:vi.fn()} as NonNullable<Window['OpenStudioCloudSchedule']>
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setTimeout,clearTimeout,OpenStudioCloudSchedule:port}))
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false}))
  vi.stubGlobal('navigator',{onLine:false})
  const doc=blank()
  const grant:Grant={
    project:doc.id,mirror:{space:'space',base:'initial'},latest:1,directory:null,
    key:{} as CryptoKey,provider:'google',copies:[],audit:[],
    direct:{auth:{provider:'google',id:'account'},destination:{id:'private',label:'Personal',owner:'self'},pins:new Map()},
  }
  const snapshot={doc,media:new Map()}
  const persist=vi.fn(async()=>{})
  const backups=new Backups(persist)
  return {port,grant,snapshot,backups,persist}
}
function send(message:string) {
  return new MessageEvent<string>('message',{data:message})
}
afterEach(()=>{
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('correlates scheduling replies without disclosing project details or claiming a provider upload',async()=>{
  const {port,grant,snapshot,backups,persist}=harness()
  backups.resume(grant,snapshot,2)
  expect(backups.getStatus()).toMatch(/Offline/)
  expect(backups.directInfo()).toMatchObject({scheduled:'requested',pending:true,uploaded:undefined})
  const [request]=vi.mocked(port.postMessage).mock.calls[0]
  expect(request).toMatch(/^enable:[a-f0-9-]{36}$/)
  const id=request.slice(7)
  const reply=port.onmessage!
  reply(send(crypto.randomUUID()+':scheduled'))
  reply(send(id+':done'))
  expect(backups.directInfo()?.scheduled).toBe('requested')
  reply(send(id+':scheduled'))
  expect(port.onmessage).toBeNull()
  expect(backups.directInfo()).toMatchObject({scheduled:'scheduled',pending:true,uploaded:undefined})
  expect(backups.getStatus()).toMatch(/Offline/)
  expect(persist).not.toHaveBeenCalled()
  await backups.disconnect()
  expect(port.postMessage).toHaveBeenLastCalledWith('disable')
  reply(send(id+':scheduled'))
  expect(backups.directInfo()).toBeUndefined()
})

it('retries lost or refused registrations on foreground and explicit retry but retires pending callbacks on disconnect',async()=>{
  const {port,grant,snapshot,backups}=harness()
  backups.resume(grant,snapshot,1)
  const first=port.onmessage!
  const old=vi.mocked(port.postMessage).mock.calls[0][0].slice(7)
  await vi.advanceTimersByTimeAsync(5000)
  expect(backups.directInfo()?.scheduled).toBe('deferred')
  document.dispatchEvent(new Event('visibilitychange'))
  first(send(old+':scheduled'))
  expect(backups.directInfo()?.scheduled).toBe('requested')
  const id=vi.mocked(port.postMessage).mock.calls[1][0].slice(7)
  port.onmessage!(send(id+':deferred'))
  expect(backups.directInfo()?.scheduled).toBe('deferred')
  backups.retry()
  expect(backups.directInfo()?.scheduled).toBe('requested')
  const late=port.onmessage!
  const pending=vi.mocked(port.postMessage).mock.calls[2][0].slice(7)
  await backups.disconnect()
  const count=backups.getChange()
  late(send(pending+':scheduled'))
  await vi.advanceTimersByTimeAsync(6000)
  expect(port.onmessage).toBeNull()
  expect(backups.getChange()).toBe(count)
  expect(backups.getStatus()).toBe('')
})

it('survives unavailable or closing WebViews and keeps the background worker out of scheduling',()=>{
  const {port,grant,snapshot,backups}=harness()
  const report=vi.fn()
  requestSchedule(undefined,report)
  expect(report).toHaveBeenCalledWith('deferred')
  vi.mocked(port.postMessage).mockImplementation(()=>{throw Error('closed')})
  backups.resume(grant,snapshot,2)
  expect(backups.directInfo()?.scheduled).toBe('deferred')
  expect(port.onmessage).toBeNull()
  window.OpenStudioCloudJob={postMessage:vi.fn()}
  const job=new Backups(async()=>{})
  job.resume(grant,snapshot,2)
  expect(job.directInfo()?.scheduled).toBeUndefined()
  expect(port.postMessage).toHaveBeenCalledTimes(1)
})

it('only shows a durable receipt for the same verified base and current revision without a hold',()=>{
  const {grant,snapshot}=harness()
  const at=Date.now()-100
  const uploaded={at,revision:1,base:'initial'}
  const read=(patch:Partial<Grant>,rev=1)=>{
    const backups=new Backups(async()=>{})
    backups.resume({...grant,uploaded,...patch},snapshot,rev)
    return backups.directInfo()?.uploaded
  }
  expect(read({})).toBe(at)
  expect(read({},2)).toBeUndefined()
  expect(read({uploaded:{...uploaded,revision:99}})).toBeUndefined()
  expect(read({uploaded:{...uploaded,at:Infinity}})).toBeUndefined()
  expect(read({uploaded:{...uploaded,base:'other'}})).toBeUndefined()
  expect(read({hold:{kind:'access'}})).toBeUndefined()
  expect(read({mirror:{...grant.mirror!,pending:{revision:1,manifest:{} as never}}})).toBeUndefined()
})

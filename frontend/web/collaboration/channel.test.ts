import { afterEach, expect, it, vi } from 'vitest'
import { newCode, importCode, seal } from '../sync/private'
import { Delivery, TransferRetry, type Progress } from './channel'
import { packageLimit } from './transfer'

class Pipe extends EventTarget {
  readyState='open'
  bufferedAmount=0
  closed=false
  writes:(string|ArrayBuffer)[]=[]
  onmessage?: (event:{data:unknown})=>void
  send(data:string|ArrayBuffer) { this.writes.push(data) }
  read(data:unknown) { this.onmessage?.({data}) }
  close() { this.closed=true }
}
const live:Delivery[]=[]
afterEach(()=>{for (const instance of live.splice(0)) instance.close();vi.useRealTimers()})
function create(file?:Blob,retry?:TransferRetry) {
  const pipe=new Pipe()
  const messages:Progress[]=[]
  const job=new Delivery(pipe as unknown as RTCDataChannel,state=>messages.push(state),file,retry)
  live.push(job)
  return {pipe,job,current:()=>messages.at(-1)}
}
const ready=async(file:Blob,retry?:TransferRetry)=>{
  const sender=create(file),receiver=create(undefined,retry)
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('waiting'))
  receiver.pipe.read(sender.pipe.writes[0])
  expect(receiver.current()?.phase).toBe('accept')
  return {sender,receiver}
}
async function encrypted(bytes=128) {
  return seal(new Blob([new Uint8Array(bytes)]),await importCode(newCode()))
}

it('requires both approvals, waits for buffer drain and acknowledges only the digest-checked copy',async()=>{
  const file=await encrypted(400000)
  const {sender,receiver}=await ready(file)
  sender.job.send()
  expect(sender.pipe.writes).toHaveLength(1)
  const info=JSON.parse(String(sender.pipe.writes[0]))
  expect(Object.keys(info)).toEqual(['type','bytes','hash'])
  expect(info.bytes).toBe(file.size)
  receiver.job.accept()
  sender.pipe.read(receiver.pipe.writes[0])
  expect(sender.current()?.phase).toBe('ready')
  expect(sender.pipe.writes).toHaveLength(1)
  sender.pipe.bufferedAmount=512*1024
  sender.job.send()
  await new Promise(resolve=>setTimeout(resolve,15))
  expect(sender.pipe.writes).toHaveLength(1)
  sender.pipe.bufferedAmount=0
  sender.pipe.dispatchEvent(new Event('bufferedamountlow'))
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('verifying'))
  for(const bytes of sender.pipe.writes.slice(1)) {
    expect((bytes as ArrayBuffer).byteLength).toBeLessThanOrEqual(16384)
    receiver.pipe.read(bytes)
  }
  await vi.waitFor(()=>expect(receiver.current()?.phase).toBe('received'))
  const result=receiver.current()
  if (result?.phase!=='received') throw Error('Missing file')
  expect(Buffer.compare(Buffer.from(await result.file.arrayBuffer()),Buffer.from(await file.arrayBuffer()))).toBe(0)
  expect(sender.current()?.phase).toBe('verifying')
  sender.pipe.read(receiver.pipe.writes.at(-1))
  expect(sender.current()?.phase).toBe('sent')
  expect(sender.pipe.closed && receiver.pipe.closed).toBe(true)
})

it('declines without releasing ciphertext',async()=>{
  const {sender,receiver}=await ready(await encrypted())
  receiver.job.decline()
  sender.pipe.read(receiver.pipe.writes[0])
  expect(sender.current()).toEqual({phase:'declined'})
  expect(sender.pipe.writes).toHaveLength(1)
  expect(sender.pipe.closed && receiver.pipe.closed).toBe(true)
})

it('cancels a blocked writer and ignores a late drain event',async()=>{
  const {sender,receiver}=await ready(await encrypted(50000))
  receiver.job.accept()
  sender.pipe.read('ready')
  sender.pipe.bufferedAmount=300000
  sender.job.send()
  sender.job.close()
  sender.pipe.dispatchEvent(new Event('bufferedamountlow'))
  await Promise.resolve()
  expect(sender.pipe.closed).toBe(true)
  expect(sender.pipe.writes).toHaveLength(1)
})

it.each(['corrupt','early','short','duplicate'])('drops %s package data without acknowledgement',async fault=>{
  const file=await encrypted()
  const {receiver}=await ready(file)
  const data=new Uint8Array(await file.arrayBuffer())
  if (fault!=='early') receiver.job.accept()
  if (fault==='corrupt') data[31]^=1
  receiver.pipe.read(fault==='short'?data.buffer.slice(1):data.buffer)
  if (fault==='duplicate') receiver.pipe.read(data.buffer)
  await vi.waitFor(()=>expect(receiver.current()?.phase).toBe('error'))
  expect(receiver.pipe.closed).toBe(true)
  expect(receiver.pipe.writes).not.toContain('checked')
})

it('rejects malformed headers and over-limit or unsealed files before starting',async()=>{
  const sender=create(new Blob(['x'.repeat(128)]))
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('error'))
  expect(sender.pipe.writes).toHaveLength(0)
  for(const bytes of [-1,1,48,packageLimit+1,100.5,'2000']) {
    const receiver=create()
    receiver.pipe.read(JSON.stringify({type:'OpenStudio encrypted exchange 1',hash:'a'.repeat(64),bytes}))
    expect(receiver.current()?.phase).toBe('error')
    expect(receiver.pipe.closed).toBe(true)
  }
})

it('expires a silent peer and ignores late messages',async()=>{
  vi.useFakeTimers()
  const receiver=create()
  await vi.advanceTimersByTimeAsync(180000)
  expect(receiver.current()?.phase).toBe('error')
  expect(receiver.pipe.closed).toBe(true)
  receiver.pipe.read('ready')
  expect(receiver.pipe.writes).toHaveLength(0)
})

async function interrupted(file:Blob,retry:TransferRetry) {
  const {receiver}=await ready(file,retry)
  receiver.job.accept()
  receiver.pipe.read(await file.slice(0,16384).arrayBuffer())
  receiver.job.interrupt()
  expect(receiver.current()).toMatchObject({phase:'error',message:expect.stringContaining('held here')})
  expect(receiver.pipe.writes).not.toContain('checked')
}

it('binds a retry to the sealed bytes and checks the entire file after both fresh approvals',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  await interrupted(file,retry)
  const {sender,receiver}=await ready(file,retry)
  expect(receiver.current()).toMatchObject({phase:'accept',at:16384})
  expect(receiver.pipe.writes).toHaveLength(0)
  receiver.job.accept(true)
  expect(receiver.pipe.writes[0]).toBe('resume 16384')
  sender.pipe.read(receiver.pipe.writes[0])
  expect(sender.current()).toMatchObject({phase:'ready',at:16384})
  expect(sender.pipe.writes).toHaveLength(1)
  sender.job.send()
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('verifying'))
  let sent=0
  for(const part of sender.pipe.writes.slice(1)){
    sent+=(part as ArrayBuffer).byteLength
    receiver.pipe.read(part)
  }
  expect(sent).toBe(file.size-16384)
  await vi.waitFor(()=>expect(receiver.current()?.phase).toBe('received'))
  const result=receiver.current()
  if(result?.phase!=='received') throw Error('Missing result')
  expect(await result.file.arrayBuffer()).toEqual(await file.arrayBuffer())
  sender.pipe.read(receiver.pipe.writes.at(-1))
  expect(sender.current()?.phase).toBe('sent')
  expect((await ready(file,retry)).receiver.current()).toMatchObject({at:0})
})

it('a different file of the same size discards a partial copy without revealing an offset',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  await interrupted(file,retry)
  const other=await ready(await encrypted(50000),retry)
  expect(other.receiver.current()).toMatchObject({at:0})
  expect((await ready(file,retry)).receiver.current()).toMatchObject({at:0})
})

it('allows a full restart and rejects an expired retry even if its timer was suspended',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  await interrupted(file,retry)
  const {receiver}=await ready(file,retry)
  receiver.job.accept()
  expect(receiver.pipe.writes).toEqual(['ready'])
  expect((await ready(file,retry)).receiver.current()).toMatchObject({at:0})
  await interrupted(file,retry)
  const expired=await ready(file,retry)
  vi.useFakeTimers()
  vi.setSystemTime(Date.now()+180001)
  expired.receiver.job.accept(true)
  expect(expired.receiver.current()).toMatchObject({phase:'error'})
  expect(expired.receiver.pipe.writes).toEqual([])
})

it('rejects corrupt retained bytes even when the rest arrives intact',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  const {sender}=await ready(file)
  const {hash}=JSON.parse(String(sender.pipe.writes[0]))
  retry.save(hash,file.size,new Blob(['OSPRIV02',new Uint8Array(16384-8)]))
  const {receiver}=await ready(file,retry)
  receiver.job.accept(true)
  for(let i=16384;i<file.size;i+=16384) receiver.pipe.read(await file.slice(i,i+16384).arrayBuffer())
  await vi.waitFor(()=>expect(receiver.current()).toMatchObject({phase:'error'}))
  expect(receiver.pipe.writes).not.toContain('checked')
})

it.each(['0','-16384','00016384','200','32768','16384.0','16384 extra'])('rejects an invalid resume offset %s',async offset=>{
  const {sender}=await ready(await encrypted(17000))
  sender.pipe.read('resume '+offset)
  expect(sender.current()?.phase).toBe('error')
  expect(sender.pipe.writes).toHaveLength(1)
})

it('does not write if the channel starts closing before its close event',async()=>{
  const {sender}=await ready(await encrypted(50000))
  sender.pipe.read('ready')
  sender.job.send()
  sender.pipe.readyState='closing'
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('error'))
  expect(sender.pipe.writes).toHaveLength(1)
})

it('rejects approvals that outlive pairing while browser timers are suspended',async()=>{
  const file=await encrypted(50000)
  vi.useFakeTimers({toFake:['Date']})
  const first=await ready(file)
  vi.setSystemTime(Date.now()+180001)
  first.receiver.job.accept()
  expect(first.receiver.current()?.phase).toBe('error')
  expect(first.receiver.pipe.writes).toHaveLength(0)
  const {sender,receiver}=await ready(file)
  receiver.job.accept()
  sender.pipe.read('ready')
  vi.setSystemTime(Date.now()+180001)
  sender.job.send()
  expect(sender.current()?.phase).toBe('error')
  expect(sender.pipe.writes).toHaveLength(1)
})

it('does not revive a partial copy after both the idle and retry deadlines elapsed',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  vi.useFakeTimers({toFake:['Date']})
  const {receiver}=await ready(file,retry)
  receiver.job.accept()
  receiver.pipe.read(await file.slice(0,16384).arrayBuffer())
  vi.setSystemTime(Date.now()+30000+180001)
  receiver.pipe.read(await file.slice(16384,32768).arrayBuffer())
  expect(receiver.current()?.phase).toBe('error')
  expect(receiver.pipe.writes).toEqual(['ready'])
  const reconnect=await ready(file,retry)
  expect(reconnect.receiver.current()).toMatchObject({phase:'accept',at:0})
})

it('expires an approved sender during a stalled read without releasing a late chunk',async()=>{
  const file=await encrypted(50000)
  vi.useFakeTimers({toFake:['Date']})
  const {sender}=await ready(file)
  sender.pipe.read('ready')
  sender.job.send()
  vi.setSystemTime(Date.now()+30001)
  await vi.waitFor(()=>expect(sender.current()?.phase).toBe('error'))
  expect(sender.pipe.writes).toHaveLength(1)
})

it('expires the held bytes on wake without auto-accepting the full file on the new connection',async()=>{
  const file=await encrypted(50000)
  const retry=new TransferRetry()
  vi.useFakeTimers({toFake:['Date']})
  const updates:number[]=[]
  const remove=retry.subscribe(()=>updates.push(retry.deadline()))
  await interrupted(file,retry)
  const until=retry.deadline()
  vi.setSystemTime(until-2000)
  const {receiver}=await ready(file,retry)
  expect(receiver.current()).toMatchObject({phase:'accept',at:16384})
  vi.setSystemTime(until+1)
  retry.checkDeadline()
  expect(updates).toEqual([until,0])
  receiver.job.accept(true)
  expect(receiver.pipe.writes).toEqual([])
  expect(receiver.current()).toMatchObject({phase:'accept',at:0})
  receiver.job.accept()
  expect(receiver.pipe.writes).toEqual(['ready'])
  remove()
})

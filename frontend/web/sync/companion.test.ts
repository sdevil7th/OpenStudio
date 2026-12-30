import { expect, it, vi } from 'vitest'
import { addTake, blank } from '../session'
import { readReceipt, deliveryStatus, revisionsChanged, type Connection, type Receipt } from './companion'
import { Backups } from './folder'
import { importCode, newCode, seal } from './private'
import type { MirrorIndex } from './mirror'

const space = crypto.randomUUID()
const base = crypto.randomUUID(), other = crypto.randomUUID()
const now = Date.now()
const record:Receipt = { version:1, space, provider:'google', state:'verified', time:now, bytes:2048, files:3, heads:[base] }
const row = { id:base, head:true, saved:now, bytes:2048, title:'Local' }
const index:MirrorIndex = { space, project:'test', used:2048, incomplete:0, rows:[row] }
const connection:Connection = { provider:'google', base, pending:false, index, delivery:record }

it('bounds and authenticates the local companion receipt before showing any information',async()=>{
  const key = await importCode(newCode())
  const read = async (blob:Blob) => {
    const directory = {getFileHandle:async(name:string)=>{
      expect(name).toBe('OpenStudio.oscloud')
      return {getFile:async()=>blob}
    }} as unknown as FileSystemDirectoryHandle
    return readReceipt({directory,key},space)
  }
  const protect = (value:unknown)=> seal(new Blob([JSON.stringify(value)]),key)
  expect(await read(await protect({...record, message:'do not display'}))).toEqual(record)
  expect(await read(await protect({...record, provider:'huggingface', state:'stopped'}))).toMatchObject({state:'stopped'})
  for (const change of [{version:2},{provider:'unknown'},{time:-1},{time:8640000000000001},{files:1.1},
    {space:other},{heads:[base,base]},{heads:[{}]},{bytes:-1},{state:'arbitrary'}])
    expect(await read(await protect({...record,...change}))).toBe('invalid')
  const data = new Uint8Array(await (await protect(record)).arrayBuffer())
  data[data.length-1] ^= 8
  expect(await read(new Blob([data]))).toBe('invalid')
  expect(await read(new Blob([new Uint8Array(65537)]))).toBe('invalid')
  const directory = {getFileHandle:async()=>{throw new DOMException('gone','NotFoundError')}} as unknown as FileSystemDirectoryHandle
  expect(await readReceipt({directory,key},space)).toBeUndefined()
})

it('requires a fresh confirmation for precisely the active version, space and provider',()=>{
  const confirmed = 'Google Drive · current version verified'
  expect(deliveryStatus(connection,now)).toBe(confirmed)
  for (const overrides of [
    {base:other},{pending:true},{provider:'huggingface' as const},{delivery:'invalid' as const},{delivery:undefined},
    {index:{...index,space:other}},{index:{...index,incomplete:1}},{index:{...index,rows:[]}},
    {index:{...index,rows:[row,{...row,id:other}]}},
  ]) expect(deliveryStatus({...connection,...overrides},now)).not.toContain('verified')
  for (const change of [{state:'checking'},{state:'retry'},{state:'paused'},{state:'stopped'},{state:'disconnected'},
    {heads:[other]},{heads:[base,other]},{files:0},{bytes:0},{time:now+1},{time:now-300001}])
    expect(deliveryStatus({...connection,delivery:{...record,...change} as Receipt},now)).not.toContain('verified')
})

it('observes new and removed manifests without opening audio or following unrelated names',async()=>{
  const change = (...names:string[])=>revisionsChanged({
    async *keys(){ yield* names },
  } as unknown as FileSystemDirectoryHandle,[base])
  const active = base+'.osrevision'
  expect(await change(active, other+'.oschunk','OpenStudio.oscloud','other.osrevision')).toBe(false)
  expect(await change(active,other+'.osrevision')).toBe(true)
  expect(await change('unrelated')).toBe(true)
  await expect(change(...Array(16385).fill('unrelated'))).rejects.toThrow('Too many')
})

it('suspends observation on capture and cancels in-flight checks before saving or disconnecting',async()=>{
  const doc = addTake(blank(),'A','One',0,16)
  const snapshot = {doc,media:new Map([['A',[new Float32Array(16)]]])}
  const directory = {} as FileSystemDirectoryHandle
  const key = await importCode(newCode())
  const commands:unknown[] = []
  let reply:(result:unknown)=>void
  const stopped = vi.fn()
  class WorkerDouble {
    terminate = stopped
    onmessage?: (e:{data:unknown})=>void
    postMessage(task:unknown) {
      commands.push(task)
      reply = data => this.onmessage?.({data})
    }
  }
  vi.useFakeTimers()
  try {
    const events = {addEventListener:vi.fn(),removeEventListener:vi.fn()}
    vi.stubGlobal('document',{hidden:false,...events})
    vi.stubGlobal('window',{setTimeout,clearTimeout,...events})
    vi.stubGlobal('Worker',WorkerDouble)
    const backups = new Backups(async()=>{})
    backups.resume({project:doc.id,directory,key,provider:'google',latest:1,copies:[],audit:[],mirror:{space,base}},snapshot,1)
    vi.advanceTimersByTime(501)
    reply!({done:true,index,delivery:record})
    expect(backups.getStatus()).toContain('current version verified')
    vi.advanceTimersByTime(30001)
    expect(commands[1]).toEqual({mode:'check',where:{directory,key},space,ids:[base]})
    const stale = reply!
    backups.pause(true)
    expect(stopped).toHaveBeenCalledTimes(2)
    stale({delivery:'invalid'})
    vi.advanceTimersByTime(65000)
    expect(commands).toHaveLength(2)
    backups.pause(false)
    vi.advanceTimersByTime(30001)
    const replyAfterSave = reply!
    backups.schedule(snapshot,2)
    replyAfterSave({delivery:'invalid'})
    expect(backups.getStatus()).toBe('Folder pending')
    vi.advanceTimersByTime(2501)
    expect(commands.at(-1)).toMatchObject({mode:'save',revision:2})
    await backups.disconnect()
    reply!({done:true,index,delivery:record})
    vi.advanceTimersByTime(60000)
    expect(backups.getStatus()).toBe('')
    expect(commands).toHaveLength(4)
  } finally { vi.unstubAllGlobals(); vi.useRealTimers() }
})

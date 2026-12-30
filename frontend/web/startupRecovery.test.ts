import { expect, test, vi } from 'vitest'
import type { Version } from './library'
import { blank } from './session'
import { recoveryArchive, scanRecovery, type RecoveryChoice, type RecoverySource } from './startupRecovery'

const row=():Version=>({id:crypto.randomUUID(),name:'Untrusted name',size:12,saved:Date.now()})
const snapshot=()=>({doc:blank(),media:new Map()})
const abort=()=>new AbortController().signal

test('skip duplicate and malformed keys, templates and retired records before reading any media',async()=>{
  const duplicate=row(),saved=row()
  const index=[duplicate,{...duplicate,trashed:1},{...row(),id:'../head'},{...row(),template:true as const},
    {...row(),trashed:0},{...row(),saved:Infinity},saved]
  const source:RecoverySource={
    previous:async()=>{throw Error('private detail')},
    recoveryVersions:async()=>index,
    version:vi.fn(async()=>snapshot()),
  }
  const choices:RecoveryChoice[]=[]
  await scanRecovery(source,abort(),vi.fn(),item=>choices.push(item))
  expect(source.version).toHaveBeenCalledTimes(1)
  expect(source.version).toHaveBeenCalledWith(saved.id)
  expect(choices).toEqual([{id:saved.id,name:'Untitled session',project:expect.any(String),saved:saved.saved,tracks:0,bytes:0}])
})

test('keep the previous copy when the saved version index is inaccessible and recheck its project identity',async()=>{
  const source:RecoverySource={
    previous:async()=>snapshot(),
    recoveryVersions:async()=>{throw Error('private data')},
    version:vi.fn(),
  }
  const found=vi.fn()
  const status=await scanRecovery(source,abort(),vi.fn(),found)
  expect(status).toBe('The saved version list is unavailable.')
  expect(found).toHaveBeenCalledTimes(1)
  await expect(recoveryArchive(source,found.mock.calls[0][0],abort(),vi.fn())).rejects.toThrow('selected copy changed')
})

test('cancellation while reading a copy discards its result and prevents later reads and export',async()=>{
  const task=new AbortController()
  const source:RecoverySource={
    previous:async()=>{throw Error('not available')},
    recoveryVersions:vi.fn(async()=>[row(),row()]),
    version:vi.fn(async()=>{task.abort();return snapshot()}),
  }
  const found=vi.fn()
  await expect(scanRecovery(source,task.signal,vi.fn(),found)).rejects.toMatchObject({name:'AbortError'})
  expect(found).not.toHaveBeenCalled()
  expect(source.version).toHaveBeenCalledTimes(1)
  await expect(recoveryArchive(source,{...row(),project:'id',tracks:0,bytes:0},task.signal,vi.fn()))
    .rejects.toMatchObject({name:'AbortError'})
  expect(source.recoveryVersions).toHaveBeenCalledTimes(1)
})

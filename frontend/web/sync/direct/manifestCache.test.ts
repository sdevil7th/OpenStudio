import {beforeEach,describe,expect,it,vi} from 'vitest'
import {CloudFiles,type Link} from './files'
import {seal,newCode,importCode} from '../private'
import {managedFormat} from './retention'
import {cachedMetadata} from './manifestCache'
import type {Provider} from '../companion'
import {Retry,type Entry} from './transport'

const cache=vi.hoisted(()=>new Map<string,unknown>())
vi.mock('./auth',()=>({
  local:async (store:string,name:string,value?:unknown)=>{
    if (store!=='cache') throw Error('Unexpected access')
    if (value===undefined) return structuredClone(cache.get(name))
    cache.set(name,structuredClone(value))
  },
}))
beforeEach(()=>cache.clear())

const marker='OpenStudio.osmirror'
const revision='12345678-1234-1234-abcd-123456789012.osrevision'
const chunk='12345678-1234-1234-abcd-123456789012.oschunk'
const key=(name:string)=>'auth/["owner","bucket"]/'+name

async function fixture(provider:Provider) {
  const bytes=new Uint8Array(80).fill(8)
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')
  // Exercise the maximum-length Drive fields and a deliberately distinct
  // Xet object identity. Only the listed content SHA covers the stored bytes.
  const version=provider==='google'?'_-'+ 'A'.repeat(188)+':18446744073709551615:'+digest:digest+':'+'d'.repeat(64)
  const entry:Entry={size:bytes.byteLength,version}
  const catalog=new Map([marker,revision,chunk].map(name=>[name,entry] as const))
  const link:Link={auth:{provider,id:'auth'},destination:{id:'bucket',label:'test',owner:'owner'},pins:new Map(catalog)}
  const read=vi.fn(async()=>new Blob([bytes]))
  const progress=vi.fn()
  const directory=new CloudFiles({
    inspect:async()=>{},list:async()=>catalog,read,create:async()=>{throw Error('Unexpected remote write')},
  },link,progress)
  await directory.refresh()
  return {directory,entry,bytes,read,progress,link}
}

describe.each(['google','huggingface'] as const)('%s metadata cache recovery',provider=>{
  it('replaces damaged metadata from one verified read, then reuses the repaired bytes',async()=>{
    const {directory,entry,bytes,read,progress}=await fixture(provider)
    const damaged=bytes.slice()
    damaged[damaged.length-1]^=1
    for(const name of [marker,revision]) {
      cache.set(key(name),{version:entry.version,bytes:damaged.buffer})
      expect(await (await directory.read(name))!.arrayBuffer()).toEqual(bytes.buffer)
      expect(cache.get(key(name))).toMatchObject({version:entry.version,bytes:bytes.buffer})
      expect(await (await directory.read(name))!.arrayBuffer()).toEqual(bytes.buffer)
    }
    expect(read).toHaveBeenCalledTimes(2)
    expect(progress).toHaveBeenCalledTimes(2)
  })
  it('treats malformed, stale or ambiguous entries as misses without trusting a stale fallback on provider failure',async()=>{
    const {directory,entry,bytes,read,link}=await fixture(provider)
    const version=entry.version
    for(const value of [{version},{version,bytes},{version,bytes:bytes.buffer.slice(1)},{version:'old',bytes:bytes.buffer}]) {
      cache.set(key(marker),value)
      await directory.read(marker)
    }
    expect(read).toHaveBeenCalledTimes(4)
    const unknown={...entry,version:'unsupported'}
    expect(await cachedMetadata(provider,unknown,{version:unknown.version,bytes:bytes.buffer})).toBeUndefined()
    cache.set(key(revision),{version,bytes:new ArrayBuffer(entry.size)})
    read.mockRejectedValueOnce(new Retry('Offline'))
    await expect(directory.read(revision)).rejects.toThrow('Offline')
    expect(link.pins.get(revision)).toEqual(entry)
    await directory.read(revision)
    expect(read).toHaveBeenCalledTimes(6)
  })
  it('never substitutes metadata cache contents for an audio read',async()=>{
    const {directory,entry,bytes,read}=await fixture(provider)
    cache.set(key(chunk),{version:entry.version,bytes:bytes.buffer})
    await directory.read(chunk)
    expect(read).toHaveBeenCalledTimes(1)
  })
})

it('recovers a damaged cached Drive receipt before rebuilding managed history without modifying the provider',async()=>{
  const secret=await importCode(newCode())
  const space=crypto.randomUUID(),id=crypto.randomUUID(),parent=crypto.randomUUID()
  const receipt=id+'.oscompact'
  const files=new Map<string,Blob>()
  const catalog=new Map<string,Entry>()
  async function store(name:string,value:object){
    const bytes=await seal(new Blob([JSON.stringify(value)]),secret)
    const digest=Buffer.from(await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer())).toString('hex')
    files.set(name,bytes)
    catalog.set(name,{size:bytes.size,version:'file_'+files.size+':1:'+digest})
  }
  await store(marker,{format:managedFormat,space,project:'studio'})
  await store(receipt,{format:'OpenStudio retire 1',space,project:'studio',writer:crypto.randomUUID(),id,saved:1,
    revisions:[{id,parent,size:1024,version:'former:1:'+'5'.repeat(64)}],pages:[]})
  const {size,version}=catalog.get(receipt)!
  cache.set(key(receipt),{version,bytes:new ArrayBuffer(size)})
  const read=vi.fn(async(name:string)=>files.get(name)!)
  const mutate=vi.fn(async()=>{throw Error('No changes allowed')})
  const directory=new CloudFiles({
    inspect:async()=>{},list:async()=>catalog,read,create:mutate,trash:mutate,
  },{auth:{id:'auth',provider:'google'},destination:{id:'bucket',label:'test',owner:'owner'},pins:new Map(catalog)})
  await directory.refresh(secret)
  expect(directory.managed?.history.parents.get(id)).toBe(parent)
  await directory.refresh(secret)
  expect(read.mock.calls.map(([name])=>name)).toEqual([marker,receipt])
  expect(mutate).not.toHaveBeenCalled()
})

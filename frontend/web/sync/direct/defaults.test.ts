import { beforeEach, expect, it, vi } from 'vitest'
import { importCode, newCode, seal, unseal } from '../private'
import { configureDefault, libraryKey, newLibraryCode, projectKey, queueProject, readDefault, recoveryKey, recoveryKind } from './defaults'
import { bookmark } from './files'
import { provision } from './provision'
import type { Grant } from '../folder'
import type { Destination, ProviderAPI, Remote } from './transport'

const state = vi.hoisted(() => ({ cache: new Map<string,unknown>(), login:'first' }))
vi.mock('./auth', () => ({
  account: async (provider:string) => ({ auth:{ provider,id:state.login } }),
  local: async (store:string,name:string,value?:unknown) => {
    const id = store + '/' + name
    if (value === undefined) return state.cache.get(id)
    if (value === null) state.cache.delete(id)
    else state.cache.set(id,structuredClone(value))
  },
}))
const auth = { provider:'google', id:'first' } as const
const destination:Destination = { id:'folder', owner:'owner', label:'Private' }
beforeEach(() => { state.cache.clear(); state.login='first' })
const settings = async () => ({ auth, key:await libraryKey(newLibraryCode()), cleanup:false, follow:true })

it('recovers each automatic project with its library code, isolated by provider, owner and stable destination', async () => {
  const code = newLibraryCode()
  const root = await libraryKey(code)
  const key = await projectKey(root, 'google', destination)
  expect(root.extractable || key.extractable).toBe(false)
  const data = await seal(new Blob(['private']), key)
  const correct = await recoveryKey(code, 'google', { ...destination, label:'renamed' })
  expect(await (await unseal(data,correct)).text()).toBe('private')
  for (const bad of [
    await recoveryKey(code,'google',{ ...destination,id:'elsewhere' }),
    await recoveryKey(code,'google',{ ...destination,owner:'someone' }),
    await recoveryKey(code,'huggingface',destination),
  ]) await expect(unseal(data,bad)).rejects.toThrow()
  const old = newCode()
  const legacy = await seal(new Blob(['old']), await importCode(old))
  expect(await (await unseal(legacy,await recoveryKey(old,'google',destination))).text()).toBe('old')
  await expect(libraryKey(code.slice(0,-1))).rejects.toThrow()
})

it('never inherits consent across logins, disabled defaults, or paid-provider changes', async () => {
  expect(await readDefault()).toBeUndefined()
  const choice = await settings()
  await configureDefault(auth,choice)
  expect((await readDefault())?.auth).toEqual(auth)
  state.login = 'different'
  expect(await readDefault()).toBeUndefined()
  await expect(configureDefault(auth,choice)).rejects.toThrow()
  state.login = auth.id
  await configureDefault(auth)
  expect(await readDefault()).toBeUndefined()
  const hf = queueProject('p',{ ...choice,auth:{...auth,provider:'huggingface'},cleanup:true })
  expect(hf.enroll?.cleanup).toBe(false)
})

function providerFixture() {
  const files = new Map<string,Blob>()
  const remote:Remote = {
    inspect:async()=>{},
    list:async()=>new Map([...files].map(([name,data]) => [name,{version:'1',size:data.size}])),
    read:async name=>files.get(name)!,
    create:async (name,data)=>{ if (files.has(name)) throw Error('overwritten'); files.set(name,data) },
  }
  const reserve = vi.fn(async()=>destination)
  const create = vi.fn(async(reserved?:Destination)=>{expect(reserved).toEqual(destination);return destination})
  const provider:ProviderAPI = { discover:async()=>[],reserve,create,open:()=>remote }
  return { files, reserve, create, provider }
}
it.each([1,2,3])('reuses a manual project key and reservation after interruption %i',async cut=>{
  const {files,reserve,provider}=providerFixture()
  const key=await importCode(newCode())
  let durable:Grant={...queueProject('p',await settings()),recoveryKind:'project',key,
    enroll:{auth,owner:'owner',cleanup:false}}
  let write=0
  const persist=async (patch:Partial<Grant>)=>{
    if (++write===cut) throw Error('stopped')
    durable=structuredClone({...durable,...patch})
  }
  await expect(provision(durable,provider,persist)).rejects.toThrow('stopped')
  const final=await provision(durable,provider,persist)
  expect(final.recoveryKind).toBe('project')
  expect(!!final.mirror?.cleanup).toBe(false)
  expect(await (await unseal(await seal(new Blob(['test']),key),final.key)).text()).toBe('test')
  expect(reserve).toHaveBeenCalledTimes(cut===1?2:1)
  expect([...files.keys()]).toEqual(['OpenStudio.osmirror'])
})
it('pins owner before requesting creation for both new and previously reserved destinations',async()=>{
  const {provider,create}=providerFixture()
  for(const reserved of [undefined,destination]){
    const grant=queueProject('p',await settings())
    grant.enroll={auth,owner:'other',cleanup:false,reserved}
    await expect(provision(grant,provider,async()=>{})).rejects.toThrow(/original storage account/)
  }
  expect(create).not.toHaveBeenCalled()
})
it.each([1,2,3])('resumes after interruption at setup checkpoint %i without changing the destination', async cut => {
  const {files,reserve,create,provider} = providerFixture()
  let durable = queueProject('p',await settings())
  let write = 0
  const save = async (change:Partial<Grant>) => {
    if (++write === cut) throw Error('crash')
    durable = structuredClone({ ...durable, ...change })
  }
  await expect(provision(durable,provider,save)).rejects.toThrow('crash')
  if (cut === 1) expect(create).not.toHaveBeenCalled()
  if (cut <= 2) expect(files.size).toBe(0)
  const final = await provision(durable,provider,save)
  expect(final.enroll).toBeUndefined()
  expect(final.recoveryKind).toBe('library')
  expect(durable.recoveryKind).toBe('library')
  expect(final.key.algorithm.name).toEqual('AES-GCM')
  expect(final.mirror?.space).toBeTruthy()
  expect(final.direct?.destination).toEqual(destination)
  expect(reserve).toHaveBeenCalledTimes(cut===1?2:1)
  expect([...files.keys()]).toEqual(['OpenStudio.osmirror'])
})
it('refuses an existing foreign marker and a changed destination owner', async () => {
  const {provider,files} = providerFixture()
  const defaults = await settings()
  await provision(queueProject('a',defaults),provider,async()=>{})
  await expect(provision(queueProject('b',defaults),provider,async()=>{})).rejects.toThrow(/changed/)
  await expect(provision(queueProject('a',await settings()),provider,async()=>{})).rejects.toThrow()
  await expect(provision(queueProject('p',defaults),{ ...provider,
    create:async()=>({ ...destination,owner:'other' }) },async()=>{})).rejects.toThrow(/account/)
  expect(files.size).toBe(1)
})

it('retains only the recovery kind through bookmarks, including unlabelled legacy keys',async()=>{
  const {key}=await settings()
  expect(queueProject('p',await settings()).recoveryKind).toBe('library')
  for(const code of [newLibraryCode(),newCode(),undefined]){
    const kind=code?recoveryKind(code):undefined
    const entry={key,space:'space',pins:new Map(),follow:true}
    await bookmark(auth,destination,kind?{...entry,recoveryKind:kind}:entry)
    const saved=await bookmark(auth,destination)
    expect(saved?.recoveryKind).toBe(code===undefined?undefined:code.startsWith('oslib1-')?'library':'project')
    if(code)expect(JSON.stringify(saved)).not.toContain(code)
  }
})

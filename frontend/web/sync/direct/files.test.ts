import { describe,expect,it } from 'vitest'
import { createMirror, listMirror, openSuccessor, successorFrom, restoreMirror, saveMirror, type Mirror } from '../mirror'
import { addTake, blank } from '../../session'
import { importCode, newCode } from '../private'
import { CloudFiles, type Link } from './files'
import type { Remote } from './transport'

class Storage implements Remote {
  items=new Map<string,{bytes:Blob;version:string}>()
  uploads:string[]=[]
  reads:string[]=[]
  bad=false
  fail=false
  async inspect(){}
  async list(){return new Map([...this.items].map(([name,item])=>[name,{size:item.bytes.size,version:item.version}]))}
  async read(name:string){
    this.reads.push(name)
    const row=this.items.get(name)!
    return this.bad && name.endsWith('.oschunk')?new Blob([new Uint8Array(row.bytes.size)]):row.bytes
  }
  async create(name:string,bytes:Blob) {
    if(this.items.has(name))throw Error('Unexpected overwrite')
    this.uploads.push(name)
    this.items.set(name,{bytes,version:crypto.randomUUID()})
    if(this.fail && name.endsWith('.osrevision'))throw Error('Uncertain acknowledgement')
  }
}
function connect():Link {
  return {auth:{provider:'google',id:crypto.randomUUID()},destination:{id:'project',owner:'test',label:'Studio'},pins:new Map()}
}
async function setup() {
  const remote=new Storage(), link=connect(),key=await importCode(newCode())
  const where=()=>({directory:new CloudFiles(remote,link),key})
  const snapshot={doc:addTake(blank(),'sound','Take',0,128),media:new Map([['sound',[new Float32Array(128).fill(.125)]]])}
  const init=where()
  await init.directory.refresh()
  let mirror:Mirror=await createMirror(init,snapshot.doc.id)
  let latest:number|undefined
  const save=(revision:number)=>saveMirror(where(),mirror,snapshot,revision,latest,async (m,r)=>{
    mirror=structuredClone(m)
    if(r!==undefined)latest=r
  })
  return {save,remote,link,key,snapshot,where,active:()=>mirror}
}
describe('direct personal workspace',()=>{
  it('signals progress once per verified upload and never on a corrupt readback',async()=>{
    const remote=new Storage()
    let progress=0
    const files=new CloudFiles(remote,connect(),()=>progress++,'command')
    const bytes=new Blob([new Uint8Array(64).fill(3)])
    for(let i=1;i<=3;i++) {
      const name=crypto.randomUUID()+'.oschunk'
      await files.create(name,bytes)
      expect(progress).toBe(i)
      expect(await files.read(name)).toBe(bytes)
      expect(progress).toBe(i)
    }
    remote.bad=true
    await expect(files.create(crypto.randomUUID()+'.oschunk',bytes)).rejects.toThrow(/readback/)
    expect(progress).toBe(3)
  })
  it('discovers an encrypted project in a new worker without a folder picker or provider keys in the file',async()=>{
    const {remote,key,save,snapshot,active}=await setup()
    await save(1)
    const first=active().base!
    const space=active().space
    const join=()=>({directory:new CloudFiles(remote,connect()),key})
    expect((await listMirror(join())).rows[0].id).toBe(first)
    const copy=await restoreMirror(join(),space,first)
    expect(copy.doc).toEqual(snapshot.doc)
    for(const {bytes} of remote.items.values())expect(await bytes.slice(0,8).text()).toBe('OSPRIV01')
    snapshot.doc={...snapshot.doc,name:'Edited on phone'}
    const count=remote.uploads.length
    await save(2)
    expect(remote.uploads.length-count).toBeLessThan(count)
    expect((await openSuccessor(join(),space,first,active().base!))?.doc.name).toBe('Edited on phone')
  })
  it('uses one discovery and one final confirmation, discarding a stale download',async()=>{
    const {remote,key,save,snapshot,active}=await setup()
    await save(1)
    const base=active().base!,space=active().space
    snapshot.doc={...snapshot.doc,name:'Second'}
    await save(2)
    const id=active().base!
    const where=()=>({directory:new CloudFiles(remote,connect()),key})
    const project=snapshot.doc.id
    let lists=0
    const list=remote.list.bind(remote)
    remote.list=async()=>{lists++;return list()}
    expect(await successorFrom(where(),space,base,{project:'other'})).toBeUndefined()
    expect(lists).toBe(1)
    lists=0
    const checked:number[][]=[]
    const result=await successorFrom(where(),space,base,{project},(part,total)=>checked.push([part,total]))
    expect(checked.length).toBeGreaterThan(0)
    expect(checked).toEqual(Array.from({length:checked.length},(_,i)=>[i+1,checked.length]))
    expect(result?.id).toBe(id)
    expect(result?.snapshot.doc.name).toBe('Second')
    expect(lists).toBe(2)
    // A third revision appears between fetching the WAV and verification.
    const read=remote.read.bind(remote)
    let changed=false
    remote.read=async name=>{
      if(!changed && name.endsWith('.oschunk')) {
        changed=true
        snapshot.doc={...snapshot.doc,name:'Third'}
        await save(3)
      }
      return read(name)
    }
    expect(await successorFrom(where(),space,base,{project})).toBeUndefined()
    expect(changed).toBe(true)
    expect((await successorFrom(where(),space,base,{project}))?.snapshot.doc.name).toBe('Third')
  })
  it('reconciles a lost acknowledgement without uploading another revision',async()=>{
    const {save,remote,active}=await setup()
    remote.fail=true
    await expect(save(1)).rejects.toThrow('acknowledgement')
    const old=active().pending!.manifest.id
    const writes=remote.uploads.length
    await save(1)
    expect(active().base).toBe(old)
    expect(remote.uploads).toHaveLength(writes)
  })
  it('refuses to publish a manifest after a damaged provider readback',async()=>{
    const {save,remote}=await setup()
    remote.bad=true
    await expect(save(1)).rejects.toThrow('readback')
    expect(remote.uploads.some(n=>n.endsWith('.osrevision'))).toBe(false)
  })
  it('pauses when remote files disappear or change, retaining the original pins',async()=>{
    const {save,remote,link}=await setup()
    await save(1)
    const name=remote.uploads.find(n=>n.endsWith('.oschunk'))!
    const original=remote.items.get(name)!
    const count=remote.uploads.length
    remote.items.delete(name)
    await expect(save(2)).rejects.toThrow(/disappeared/)
    remote.items.set(name,{...original,version:'different'})
    await expect(save(2)).rejects.toThrow(/changed/)
    expect(link.pins.get(name)?.version).toBe(original.version)
    expect(remote.uploads).toHaveLength(count)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blank, addTake, type Sound } from '../../session'
import { importCode, newCode, seal, unseal } from '../private'
import { createMirror, listMirror, maintainMirror, openSuccessor, resolveMirror, restoreMirror, saveMirror,
  MirrorFull, mirrorLimits, type Mirror } from '../mirror'
import { checkpointLink, CloudFiles, type Link } from './files'
import { disposable } from './manifestCache'
import { CleanupDeferred } from './retention'
import { type Remote, type Entry } from './transport'

const day=86400000
const now=Date.UTC(2026,11,14,13,5)
const marker='OpenStudio.osmirror'
class Drive implements Remote {
  files=new Map<string,Entry & {bytes:Blob}>()
  trashBin=new Map<string,Entry & {bytes:Blob}>()
  fail=''
  failOnce(phase:string) {
    if (this.fail===phase) {
      this.fail=''
      throw Error('Interrupted '+phase)
    }
  }
  async inspect() {}
  async list() {return new Map([...this.files].map(([n,e])=>[n,{size:e.size,version:e.version}]))}
  async create(name:string,bytes:Blob) {
    if (this.files.has(name) || this.trashBin.has(name)) throw Error('Overwrite')
    if (name.endsWith('.oscompact')) this.failOnce('before receipt')
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer())).toString('hex')
    this.files.set(name,{bytes,size:bytes.size,version:crypto.randomUUID()+':1:'+hash})
    if (name.endsWith('.oscompact')) this.failOnce('receipt acknowledgement')
  }
  async read(name:string,expected:Entry) {
    const item=this.files.get(name)!
    if (item.version!==expected.version) throw Error('Stale read')
    if (name.endsWith('.oscompact')) this.failOnce('receipt readback')
    return item.bytes
  }
  async trash(name:string,expected:Entry) {
    this.failOnce('before trash')
    const item=this.files.get(name)!
    expect(item.version).toBe(expected.version)
    expect(name.endsWith('.osrevision') || name.endsWith('.oschunk')).toBe(true)
    this.files.delete(name)
    this.trashBin.set(name,item)
    this.failOnce('trash acknowledgement')
  }
  restore(name:string) {
    const entry=this.trashBin.get(name)!
    this.files.set(name,{...entry,version:entry.version.replace(':1:',':2:')})
    this.trashBin.delete(name)
  }
}

function connect():Link {
  return {auth:{provider:'google',id:crypto.randomUUID()},destination:{owner:'artist',id:'root',label:'Studio'},pins:new Map()}
}
async function project(cleanup=true,count=29) {
  const storage=new Drive(), link=connect(), key=await importCode(newCode())
  const session=(device=link)=>({directory:new CloudFiles(storage,device),key})
  const doc=addTake(blank(),'id','Drums',0,80)
  const snapshot=(name:string)=>({doc:{...doc,name},media:new Map([['id',[new Float32Array(80).fill(.25)]]])})
  const start=session()
  await start.directory.refresh()
  let mirror:Mirror=await createMirror(start,doc.id,cleanup)
  const ids:string[]=[]
  let stale:Link=connect()
  async function save(name:string) {
    const revision=ids.length+1
    const current=await saveMirror(session(),mirror,snapshot(name),revision,revision-1,async value=>{mirror=value})
    if (revision===3) {stale=structuredClone(link); stale.auth.id=crypto.randomUUID()}
    ids.push(mirror.base!)
    return current
  }
  async function clean(time=now,m=mirror) {
    const current=session()
    const index=await listMirror(current)
    return maintainMirror(current,m,index,time)
  }
  for (let i=1;i<=count;i++) await save('Version '+i)
  return {session,save,clean,storage,snapshot,ids,key,link,stale,get mirror(){return mirror}}
}
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now)})
afterEach(()=>vi.useRealTimers())

describe('managed Drive history',()=>{
  it.each(['versions','metadata'] as const)('bounds extra %s to read-only recovery',async budget=>{
    const p=await project(false,0)
    const size=budget==='metadata'?262144:100
    const limit=budget==='metadata'?mirrorLimits.metadata/size:mirrorLimits.versions
    // Exercise listing bounds without allocating or parsing 32 MiB of blobs.
    const catalog=await p.storage.list()
    const add=()=>catalog.set(crypto.randomUUID()+'.osrevision',{size,version:'test'})
    vi.spyOn(p.storage,'list').mockResolvedValue(catalog)
    const writes=vi.spyOn(p.storage,'create')
    for (let n=0;n<2*limit;n++) add()
    const {directory}=p.session(connect())
    await directory.refresh()
    await expect(directory.create(crypto.randomUUID()+'.oschunk',new Blob([new Uint8Array(80)]))).rejects.toThrow(/limit/)
    expect(writes).not.toHaveBeenCalled()
    add()
    await expect(directory.refresh()).rejects.toThrow(/limit/)
  })

  it.each(['objects','bytes'] as const)('restores the saved mix beyond the %s write limit without publishing',async dimension=>{
    const p=await project(false,1)
    const rows=await p.storage.list()
    const entrySize=dimension==='objects'?64:4*1048576
    const fill=(n:number)=>{for(let i=0;i<n;i++)rows.set(crypto.randomUUID()+'.oschunk',{size:entrySize,version:'page'})}
    const limit=dimension==='objects'?mirrorLimits.objects:mirrorLimits.bytes/entrySize
    fill(dimension==='objects'?limit+1-rows.size:limit)
    vi.spyOn(p.storage,'list').mockResolvedValue(rows)
    const writes=vi.spyOn(p.storage,'create')
    const recovery=p.session(connect())
    expect((await restoreMirror(recovery,p.mirror.space,p.ids[0])).doc.name).toBe('Version 1')
    await expect(p.save('Do not publish')).rejects.toBeInstanceOf(MirrorFull)
    expect(writes).not.toHaveBeenCalled()
    // One more page crosses even the separate 4 KiB marker allowance.
    fill(limit+1)
    await expect(listMirror(recovery)).rejects.toThrow(/limit/)
  })

  it('recovers both racing tips beyond the write limit without orphaning resolution pages',async()=>{
    const p=await project(true,2)
    const {space}=p.mirror
    const [root,tip]=p.ids
    const file=p.storage.files.get(root+'.osrevision')!
    const original=JSON.parse(await (await unseal(file.bytes,p.key)).text())
    // Grow a second branch sharing the first mix's pages. Only its last
    // publisher raced the first writer to the final available version.
    let parent=root
    async function append() {
      const id=crypto.randomUUID()
      const data=new Blob([JSON.stringify({...original,parent,id})])
      await p.storage.create(id+'.osrevision',await seal(data,p.key))
      parent=id
    }
    for (let n=2;n<mirrorLimits.versions;n++) await append()
    const fresh=p.session(connect())
    const writes=vi.spyOn(p.storage,'create')
    await expect(resolveMirror(fresh,space,tip,[tip,parent])).rejects.toBeInstanceOf(MirrorFull)
    expect(writes).not.toHaveBeenCalled()
    await append()
    writes.mockClear()
    const recovery=p.session(connect())
    const index=await listMirror(recovery)
    expect(index.rows).toHaveLength(mirrorLimits.versions+1)
    expect(new Set(index.rows.filter(r=>r.head).map(r=>r.id))).toEqual(new Set([tip,parent]))
    expect((await restoreMirror(recovery,space,tip)).doc.name).toBe('Version 2')
    expect((await restoreMirror(recovery,space,parent)).doc.name).toBe('Version 1')
    await expect(resolveMirror(recovery,space,tip,[tip,parent])).rejects.toBeInstanceOf(MirrorFull)
    await expect(p.save('Do not publish')).rejects.toBeInstanceOf(MirrorFull)
    expect(writes).not.toHaveBeenCalled()
    expect(p.storage.trashBin.size).toBe(0)
  })

  it('does not issue a retirement receipt when a second writer publishes during verification',async()=>{
    const p=await project()
    // Hold back a real encrypted successor from the first listing.
    await p.save('Arrived during verification')
    const latest=p.mirror.base!+'.osrevision'
    const file=p.storage.files.get(latest)!
    p.storage.files.delete(latest)
    const current=p.session(connect()),mirror={...p.mirror,base:p.ids.at(-2)!}
    const index=await listMirror(current)
    const read=p.storage.read.bind(p.storage)
    let inserted=false
    p.storage.read=async(name,entry)=>{
      const blob=await read(name,entry)
      if(name.endsWith('.oschunk')&&!inserted){
        inserted=true
        p.storage.files.set(latest,file)
      }
      return blob
    }
    const result=await maintainMirror(current,mirror,index,now)
    expect(inserted).toBe(true)
    expect(result.cleanupDeferred).toMatch(/paused/)
    expect(result.rows[0].id).toBe(p.mirror.base)
    expect([...p.storage.files.keys()].some(key=>key.endsWith('.oscompact'))).toBe(false)
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('keeps the first version and 20 latest, preserving full audio, hourly and daily points across gaps',async()=>{
    const p=await project(true,0)
    vi.setSystemTime(now-3*day)
    await p.save('Root')
    await p.save('Earlier day')
    vi.setSystemTime(now-3600000)
    await p.save('Earlier hour')
    vi.setSystemTime(now)
    for(let i=1;i<=28;i++) await p.save('Recent '+i)
    const index=await p.clean()
    expect(index.cleanup).toBe(true)
    expect(index.rows).toHaveLength(23)
    expect(index.rows.map(r=>r.title)).toEqual(expect.arrayContaining(['Root','Earlier day','Earlier hour','Recent 9','Recent 28']))
    expect(index.rows.filter(r=>r.head).map(r=>r.id)).toEqual([p.mirror.base])
    expect(p.storage.trashBin.size).toBe(8)
    expect([...p.storage.trashBin].every(([name])=>name.endsWith('.osrevision'))).toBe(true)
    const fresh=p.session(connect())
    for(const {id,title} of index.rows) {
      const restored=await restoreMirror(fresh,p.mirror.space,id)
      expect(restored.doc.name).toBe(title)
      expect((restored.media.get('id') as Sound)[0][12]).toBe(.25)
    }
    await p.clean(now+30*day-1)
    expect(p.storage.trashBin.size).toBe(8)
    await p.clean(now+30*day)
    expect([...p.storage.trashBin].some(([name])=>name.endsWith('.oschunk'))).toBe(true)
    expect((await restoreMirror(p.session(connect()),p.mirror.space,p.ids[0])).doc.name).toBe('Root')
    expect((await openSuccessor(p.session(),p.mirror.space,p.ids[0],p.mirror.base!))?.doc.name).toBe('Recent 28')
  })
  it('restarts an interrupted offline branch after 35 simulated days of saves and managed cleanup',async()=>{
    const p=await project()
    const {space}=p.mirror, base=p.ids[2], name=base+'.osrevision'
    const original=p.stale.pins.get(name)!
    p.storage.fail='trash acknowledgement'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    await p.clean()
    for (let d=1;d<=35;d++) {
      vi.setSystemTime(now+d*day)
      await p.save('Day '+d)
      await p.clean(Date.now())
    }
    expect(p.storage.trashBin.has(name)).toBe(true)
    expect([...p.storage.trashBin.keys()].some(n=>n.endsWith('.oschunk'))).toBe(true)
    expect((await restoreMirror(p.session(connect()),space,p.ids[0])).doc.name).toBe('Version 1')
    const checkpoint=checkpointLink(p.stale,base)
    let durable!: {link:Link;mirror:Mirror}
    const local=p.snapshot('Offline edits')
    await expect(saveMirror(p.session(p.stale),{space,base,cleanup:true},local,4,3,async value=>{
      durable=structuredClone({link:checkpoint(value.base),mirror:value})
      throw Error('Simulated process death')
    })).rejects.toThrow('Simulated process death')
    expect(durable.mirror.pending?.revision).toBe(4)
    expect(durable.link.pins.get(name)).toEqual(original)
    expect(p.stale.pins.has(name)).toBe(false)
    const resume=checkpointLink(durable.link,base)
    const reserved=durable.mirror.pending!.manifest.id
    const result=await saveMirror(p.session(durable.link),durable.mirror,local,4,3,async value=>{
      durable={link:resume(value.base),mirror:value}
    })
    expect(durable.mirror.base).toBe(reserved)
    expect(durable.link.pins.has(name)).toBe(false)
    const heads=result.rows.filter(r=>r.head).map(r=>r.id)
    expect(new Set(heads)).toEqual(new Set([reserved,p.mirror.base]))
    const fresh=p.session(connect())
    for (const [id,title] of [[reserved,'Offline edits'],[p.mirror.base!,'Day 35']]) {
      const restored=await restoreMirror(fresh,space,id)
      expect(restored.doc.name).toBe(title)
      expect((restored.media.get('id') as Sound)[0][12]).toBe(.25)
    }
    const choice=await resolveMirror(fresh,space,reserved,heads)
    expect(choice.index.rows.filter(r=>r.head)).toHaveLength(1)
    expect((await restoreMirror(p.session(connect()),space,choice.id)).doc.name).toBe('Offline edits')
  })
  it('bridges expired parents for stale readers and accepts an offline edit without losing either branch',async()=>{
    const p=await project()
    await p.clean()
    await p.clean(now+31*day)
    const stale=p.session(p.stale)
    const {space}=p.mirror
    expect((await openSuccessor(stale,space,p.ids[2],p.mirror.base!))?.doc.name).toBe('Version 29')
    const next=await saveMirror(stale,{space,base:p.ids[2],cleanup:true},p.snapshot('Offline take'),4,3,async()=>{})
    const heads=next.rows.filter(r=>r.head).map(r=>r.id)
    expect(heads).toHaveLength(2)
    expect(heads).toContain(p.mirror.base)
    expect((await restoreMirror(stale,space,heads.find(id=>id!==p.mirror.base)!)).doc.name).toBe('Offline take')
    const resolution=await resolveMirror(stale,space,p.mirror.base!,heads)
    expect(resolution.index.rows.filter(r=>r.head)).toHaveLength(1)
    expect((await restoreMirror(p.session(connect()),space,resolution.id)).doc.name).toBe('Version 29')
  })
  it.each(['before receipt','receipt acknowledgement','receipt readback','before trash','trash acknowledgement'])(
    'resumes interrupted cleanup at %s without losing a current revision',async phase=>{
      const p=await project()
      p.storage.fail=phase
      await expect(p.clean()).rejects.toThrow('Interrupted')
      expect((await restoreMirror(p.session(connect()),p.mirror.space,p.mirror.base!)).doc.name).toBe('Version 29')
      expect((await p.clean()).rows).toHaveLength(21)
      expect(p.storage.trashBin.size).toBe(8)
      expect([...p.storage.files.keys()].filter(n=>n.endsWith('.oscompact'))).toHaveLength(1)
    })
  it('defers an interrupted retirement while the listing needs recovery space',async()=>{
    const p=await project()
    p.storage.fail='before trash'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    const rows=await p.storage.list()
    while(rows.size<=mirrorLimits.objects)rows.set(crypto.randomUUID()+'.oschunk',{size:64,version:'page'})
    const listing=vi.spyOn(p.storage,'list').mockResolvedValue(rows)
    const trash=vi.spyOn(p.storage,'trash')
    const writes=vi.spyOn(p.storage,'create')
    expect((await p.clean()).cleanupDeferred).toBeTruthy()
    expect(trash).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
    expect((await restoreMirror(p.session(connect()),p.mirror.space,p.mirror.base!)).doc.name).toBe('Version 29')
    // Disappearing pages without receipts are still a pin violation.
    listing.mockRestore()
    await expect(p.clean()).rejects.toThrow(/disappeared/)
    expect(trash).not.toHaveBeenCalled()
  })

  it('leaves restored Drive objects alone and refuses missing pins without a matching receipt',async()=>{
    const p=await project()
    await p.clean()
    const old=[...p.storage.trashBin.keys()][0]
    p.storage.restore(old)
    await p.clean()
    expect(p.storage.files.has(old)).toBe(true)
    p.storage.files.delete(p.mirror.base+'.osrevision')
    await expect(p.clean()).rejects.toThrow(/disappeared/)
  })
  it('rejects corrupted receipts during restart and retains every remaining object',async()=>{
    const p=await project()
    p.storage.fail='before trash'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    const receipt=[...p.storage.files.keys()].find(n=>n.endsWith('.oscompact'))!
    const item=p.storage.files.get(receipt)!
    item.bytes=new Blob([new Uint8Array(item.size)])
    await expect(p.clean()).rejects.toThrow()
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('refuses a receipt targeting a shared audio page even when sealed with the correct key',async()=>{
    const p=await project()
    p.storage.fail='before trash'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    const receipt=[...p.storage.files.keys()].find(n=>n.endsWith('.oscompact'))!
    const source=JSON.parse(await (await unseal(p.storage.files.get(receipt)!.bytes,p.key)).text())
    const root=JSON.parse(await (await unseal(p.storage.files.get(p.ids[0]+'.osrevision')!.bytes,p.key)).text())
    const id=root.parts[0].id
    const {size,version}=p.storage.files.get(id+'.oschunk')!
    source.pages.push({id,size,version})
    p.storage.files.delete(receipt)
    await p.storage.create(receipt,await seal(new Blob([JSON.stringify(source)]),p.key))
    await expect(listMirror(p.session(connect()))).rejects.toThrow(/retired file/)
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('retains legacy projects, competing heads, other writers and pending publication plans',async()=>{
    const legacy=await project(false)
    expect((await legacy.clean()).rows).toHaveLength(29)
    expect(legacy.storage.trashBin.size).toBe(0)
    const p=await project()
    await p.clean(now,{...p.mirror,writer:crypto.randomUUID()})
    await p.clean(now,{...p.mirror,pending:{} as Mirror['pending']})
    expect(p.storage.trashBin.size).toBe(0)
    await saveMirror(p.session(connect()),{space:p.mirror.space,base:p.ids[0]},p.snapshot('Another take'),2,1,async()=>{})
    expect((await p.clean()).rows).toHaveLength(30)
    expect(p.storage.trashBin.size).toBe(0)
  })
  it.each(['writer','parent'])('rejects an authenticated receipt that changes the original %s',async field=>{
    const p=await project()
    p.storage.fail='before trash'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    const name=[...p.storage.files.keys()].find(n=>n.endsWith('.oscompact'))!
    const receipt=JSON.parse(await (await unseal(p.storage.files.get(name)!.bytes,p.key)).text())
    if(field==='writer') receipt.writer=crypto.randomUUID()
    else receipt.revisions[1].parent=p.ids[0]
    p.storage.files.delete(name)
    await p.storage.create(name,await seal(new Blob([JSON.stringify(receipt)]),p.key))
    await expect(listMirror(p.session(connect()))).rejects.toThrow(/managed history/)
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('protects a recovered original and the audio covered by its receipt after thirty days',async()=>{
    const p=await project()
    await p.clean()
    const first=[...p.storage.trashBin.keys()][0]
    p.storage.restore(first)
    await p.clean(now+31*day)
    expect(p.storage.files.has(first)).toBe(true)
    expect([...p.storage.trashBin.keys()].some(name=>name.endsWith('.oschunk'))).toBe(false)
  })
  it('does not resume an interrupted receipt under a rolled-back head clock or a concurrent branch',async()=>{
    const p=await project()
    p.storage.fail='before trash'
    await expect(p.clean()).rejects.toThrow('Interrupted')
    vi.setSystemTime(now+day)
    await p.save('Future head')
    await p.clean(now)
    expect(p.storage.trashBin.size).toBe(0)
    await saveMirror(p.session(connect()),{space:p.mirror.space,base:p.ids[0]},p.snapshot('Other branch'),2,1,async()=>{})
    const index=await p.clean(now+31*day)
    expect(index.rows.filter(r=>r.head)).toHaveLength(2)
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('leaves history readable and saves further edits when the provider cannot guard a receipt',async()=>{
    const p=await project()
    const original=p.storage.create.bind(p.storage)
    p.storage.create=async(name,data)=>{
      if (name.endsWith('.oscompact')) throw new CleanupDeferred()
      await original(name,data)
    }
    const index=await p.clean()
    expect(index.cleanupDeferred).toMatch(/cleanup paused/)
    expect(index.rows).toHaveLength(29)
    await p.save('Still editable')
    expect((await p.clean()).rows).toHaveLength(30)
    expect((await restoreMirror(p.session(connect()),p.mirror.space,p.ids[2])).doc.name).toBe('Version 3')
    expect(p.storage.trashBin.size).toBe(0)
  })
  it('does not opt an unsupported provider into managed history',async()=>{
    const remote=new Drive(),key=await importCode(newCode()),link=connect()
    link.auth.provider='huggingface'
    await expect(createMirror({directory:new CloudFiles(remote,link),key},'project',true)).rejects.toThrow(/compatible/)
    expect(remote.files.size).toBe(0)
  })
})

it('expires only disposable local cache entries, never grants, keys or bookmarks',()=>{
  const row={version:'v1',bytes:new ArrayBuffer(70),cached:now}
  const path='session/["artist","user/bucket:abc"]/'
  for (const file of [marker,crypto.randomUUID()+'.osrevision',crypto.randomUUID()+'.oscompact']) {
    expect(disposable('session',path+file,row,now+day-1)).toBe(false)
    expect(disposable('session',path+file,row,now+day)).toBe(true)
    expect(disposable('other',path+file,row,now+day)).toBe(false)
  }
  for (const name of [path+'bookmark','session/new-sessions','session/pending',path+crypto.randomUUID()+'.oschunk'])
    expect(disposable('session',name,row,now+day)).toBe(false)
  expect(disposable('session',path+marker,{key:'grant'},now+day)).toBe(false)
})

// A background editor can be terminated between any two provider calls.
// Reconstruct each attempt from only the acknowledged local checkpoint.
it.each(['scheduled','interactive'] as const)('resumes interrupted %s uploads without reading the same pages again',async checkpoint=>{
  const p=await project(false,0)
  let durable=structuredClone({link:p.link,mirror:p.mirror})
  const snapshot=p.snapshot('Queued take')
  let clock=0,reads=0
  const seen:string[]=[]
  const monotonic=vi.spyOn(performance,'now').mockImplementation(()=>clock)
  const read=p.storage.read.bind(p.storage)
  p.storage.read=async(name,entry)=>{
    if(name.endsWith('.oschunk')){
      if(++reads>1)throw Error('Job interrupted')
      clock+=checkpoint==='scheduled'?5000:20000
      seen.push(name)
    }
    return read(name,entry)
  }
  let latest:number|undefined
  const attempt=()=>{
    reads=0
    const {link,mirror}=structuredClone(durable)
    return saveMirror(p.session(link),mirror,snapshot,1,latest,async(value,revision)=>{
      if(revision!==undefined)latest=revision
      durable=structuredClone({link,mirror:value})
    },undefined,undefined,checkpoint)
  }
  try{
    await expect(attempt()).rejects.toThrow('Job interrupted')
    const pending=durable.mirror.pending!.manifest
    const count=new Set(pending.parts.map(part=>part.id)).size
    expect(count).toBeGreaterThan(1)
    for(let i=1;i<count;i++){
      expect(latest).toBeUndefined()
      expect(durable.mirror.base).toBeNull()
      expect(durable.mirror.pending!.manifest.id).toBe(pending.id)
      expect([...p.storage.files.keys()].some(name=>name.endsWith('.osrevision'))).toBe(false)
      if(i+1===count)await attempt()
      else await expect(attempt()).rejects.toThrow('Job interrupted')
    }
    expect(latest).toBe(1)
    expect(durable.mirror.base).toBe(pending.id)
    expect(durable.mirror.pending).toBeUndefined()
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(count)
  }finally{monotonic.mockRestore()}
})

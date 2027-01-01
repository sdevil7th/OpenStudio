import { describe, expect, it, vi } from 'vitest'
import { addTake, blank, type Sound, uid } from '../session'
import { rackDefaults } from '../process/rack'
import type { Snapshot } from '../library'
import { importCode, newCode, seal, unseal } from './private'
import { resolveMirror, createMirror, listMirror, openSuccessor, restoreMirror, saveMirror, MIRROR_CAP, MirrorFull,
  type Mirror, type MirrorLocation } from './mirror'

class TestFolder {
  readonly files = new Map<string,Blob>()
  writes:string[] = []
  stopAfter = Infinity
  async *keys() { yield* this.files.keys() }
  async getFileHandle(name:string, options?: {create:boolean}) {
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException('Missing','NotFoundError')
      this.files.set(name,new Blob())
    }
    return {
      getFile: async () => this.files.get(name),
      createWritable: async () => {
        if (this.files.get(name)?.size) throw Error('Unexpected overwrite')
        let saved!:Blob
        return {
          write: async (value:Blob) => { saved = value },
          abort: () => Promise.resolve(),
          close: async () => {
            if (this.writes.length === this.stopAfter) throw Error('Drive disconnected')
            this.writes.push(name)
            this.files.set(name,saved)
          },
        }
      },
    }
  }
}
const make = (source:Sound):Snapshot => ({
  doc:addTake(blank(),'seed','Source',0,source[0].length),media:new Map([['seed',source]]),
})
async function setup(samples = 4096) {
  const dir = new TestFolder()
  const where:MirrorLocation = {directory:dir as unknown as FileSystemDirectoryHandle,key:await importCode(newCode())}
  const source = new Float32Array(samples).fill(.25)
  const state = make([source])
  const mirror = await createMirror(where,state.doc.id)
  return { dir,where,state,mirror,source }
}
it('reports only verified unique parts before confirming the revision',async()=>{
  const {dir,where,state,mirror}=await setup()
  const calls:number[][]=[]
  const report=(checked:number,total:number)=>calls.push([checked,total])
  // Permit the marker and one verified part, then interrupt the second.
  dir.stopAfter=2
  let pending:Mirror=mirror
  const commit=async(value:Mirror,latest?:number)=>{
    if(latest!==undefined)expect(calls.at(-1)).toEqual([total,total])
    pending=value
  }
  let total=0
  await expect(saveMirror(where,mirror,state,1,undefined,commit,undefined,report)).rejects.toThrow('Drive disconnected')
  total=new Set(pending.pending!.manifest.parts.map(part=>part.id)).size
  expect(total).toBeGreaterThan(1)
  expect(calls).toEqual([[1,total]])
  calls.length=0
  dir.stopAfter=Infinity
  await saveMirror(where,pending,state,1,undefined,commit,undefined,report)
  expect(calls).toEqual(Array.from({length:total},(_,i)=>[i+1,total]))
})

class Device {
  latest?: number
  constructor(public mirror:Mirror, private where:MirrorLocation) {}
  save(snapshot:Snapshot,revision:number,abortCommit = false) {
    return saveMirror(this.where,this.mirror,snapshot,revision,this.latest,async (value,latest) => {
      if (abortCommit && latest !== undefined) throw Error('Lost acknowledgement')
      this.mirror = structuredClone(value)
      if (latest !== undefined) this.latest = latest
    })
  }
}
describe('encrypted project folders', () => {
  it('authenticates a repeated silent audio page once per restore and rejects conflicting page descriptors',async()=>{
    const {dir,where,state,mirror,source}=await setup()
    source.fill(0)
    state.doc=addTake(state.doc,'other','Also silent',0,source.length)
    state.media.set('other',[source.slice()])
    const device=new Device(mirror,where)
    await device.save(state,1)
    const id=device.mirror.base!, name=id+'.osrevision'
    const manifest=JSON.parse(await (await unseal(dir.files.get(name)!,where.key)).text())
    const parts:{id:string;hash:string;bytes:number}[]=manifest.parts
    const repeated=parts.find((p,i)=>parts.some((q,j)=>p.id===q.id && j<i))!
    expect(repeated).toBeDefined()
    // The folder inventory also opens handles to read sizes. Only a
    // read of the sealed envelope header begins page authentication.
    const reads=vi.spyOn(dir.files.get(repeated.id+'.oschunk')!,'slice')
    const count=()=>reads.mock.calls.filter(([offset])=>offset===0).length
    const restored=await restoreMirror(where,mirror.space,id)
    expect(count()).toBe(1)
    expect(restored.media.size).toBe(2)
    expect((restored.media.get('other') as Sound)[0][32]).toBe(0)
    await restoreMirror(where,mirror.space,id)
    expect(count()).toBe(2)
    for(const change of [{hash:'pages:'+'0'.repeat(64)},{bytes:repeated.bytes+1}]) {
      const changed=parts.map(p=>p===repeated ? {...p,...change}:p)
      dir.files.set(name,await seal(new Blob([JSON.stringify({...manifest,parts:changed})]),where.key))
      await expect(restoreMirror(where,mirror.space,id)).rejects.toThrow(/unavailable/)
      expect(count()).toBe(2)
    }
  })
  it('rechecks a reviewed head after media download while preserving deliberate history reads',async()=>{
    const {dir,where,state,mirror}=await setup()
    const writer=new Device(mirror,where)
    await writer.save(state,1)
    const id=writer.mirror.base!
    const reviewed={project:state.doc.id,heads:[id]}
    expect((await restoreMirror(where,mirror.space,id,reviewed)).doc.id).toBe(state.doc.id)
    await expect(restoreMirror(where,mirror.space,id,{...reviewed,heads:[id,uid()]})).rejects.toThrow(/changed/)
    const enumerate=dir.keys.bind(dir)
    let passes=0
    dir.keys=async function*() {
      if (++passes===2) await writer.save({...state,doc:{...state.doc,name:'Newer'}},2)
      yield* enumerate()
    }
    await expect(restoreMirror(where,mirror.space,id,reviewed)).rejects.toThrow(/changed/)
    await expect(restoreMirror(where,mirror.space,id,reviewed)).rejects.toThrow(/changed/)
    expect((await restoreMirror(where,mirror.space,id)).doc.name).toBe(state.doc.name)
  })
  it('advances only along a single complete verified branch and never supersedes a simultaneous edit',async()=>{
    const {dir,where,state,mirror}=await setup()
    const a=new Device(mirror,where)
    await a.save(state,1)
    const base=a.mirror.base!
    const b=new Device({...a.mirror},where)
    await a.save({...state,doc:{...state.doc,name:'Second'}},2)
    const middle=a.mirror.base!
    await a.save({...state,doc:{...state.doc,name:'Third'}},3)
    const tip=a.mirror.base!
    expect((await openSuccessor(where,mirror.space,base,tip))?.doc.name).toBe('Third')
    expect(await openSuccessor(where,mirror.space,base,middle)).toBeUndefined()
    expect(await openSuccessor(where,mirror.space,tip,base)).toBeUndefined()
    expect(await openSuccessor(where,uid(),base,tip)).toBeUndefined()
    const dangling=uid()+'.osrevision'
    dir.files.set(dangling,new Blob(['bad']))
    expect(await openSuccessor(where,mirror.space,base,tip)).toBeUndefined()
    dir.files.delete(dangling)
    await b.save({...state,doc:{...state.doc,name:'Other'}},2)
    expect(await openSuccessor(where,mirror.space,base,tip)).toBeUndefined()
    expect(await openSuccessor(where,mirror.space,base,b.mirror.base!)).toBeUndefined()
  })
  it('reuses unchanged WAV data across renames, exposes no names or keys and reopens exact samples', async () => {
    const {dir,where,state,mirror,source} = await setup(1048700)
    const a = new Device(mirror,where)
    await a.save(state,1)
    const original = dir.writes.slice()
    const title = 'Long private title shifted all following bytes'
    const index = await a.save({...state,doc:{...state.doc,name:title}},2)
    expect(index.rows.filter(row=>row.head)).toHaveLength(1)
    expect(index.rows).toHaveLength(2)
    expect(dir.writes.slice(original.length).every(name=>dir.files.get(name)!.size<10000)).toBe(true)
    expect(Array.from(dir.files.keys()).join(' ')).not.toContain(title)
    for (const file of dir.files.values()) {
      expect(await file.slice(0,8).text()).toBe('OSPRIV01')
      expect(await file.slice(0,2000).text()).not.toContain(title)
    }
    const restored = await restoreMirror(where,mirror.space,a.mirror.base!)
    expect(restored.doc.name).toBe(title)
    const sound = restored.media.get('seed') as Sound
    expect(sound[0].length).toBe(source.length)
    expect(sound[0].every((s,i)=>s===source[i])).toBe(true)
    await expect(listMirror({...where,key:await importCode(newCode())})).rejects.toThrow(/code/)
  })
  it('resumes 512 printed clips with distinct wet and dry sources and reuses packed audio after a rename', async () => {
    const {dir,where,state,mirror,source} = await setup(1048700)
    const track = state.doc.tracks[0], original = track.clips[0]
    track.clips = Array.from({length:512}, (_,i) => {
      const asset = i ? 'wet'+i : original.asset, dry = 'dry'+i
      if (i) state.media.set(asset,[Float32Array.of(i/512)])
      state.media.set(dry,[Float32Array.of(-(i+1)/512)])
      return { ...original, id:uid(), start:i, length:1, asset,
        processing:{ dry, offset:0, name:'Dry', preset:{version:1, rack:rackDefaults} } }
    })
    // The local journal can cancel publication before the first data write.
    await expect(saveMirror(where,mirror,state,1,undefined,async()=>{
      throw new DOMException('Cancelled','AbortError')
    })).rejects.toMatchObject({name:'AbortError'})
    expect(dir.writes).toEqual(['OpenStudio.osmirror'])
    const first = new Device(mirror,where)
    dir.stopAfter = 2
    await expect(first.save(state,1)).rejects.toThrow('Drive disconnected')
    const parts = first.mirror.pending!.manifest.parts
    // Descriptor, one full WAV page, remaining fragments, central directory.
    expect(parts).toHaveLength(4)
    expect(parts[1].bytes).toBe(4*1024*1024)
    expect((await listMirror(where)).rows).toEqual([])
    dir.stopAfter = Infinity
    const device = new Device(first.mirror,where)
    await device.save(state,1)
    const before = dir.writes.length
    await device.save({...state,doc:{...state.doc,name:'New title'}},2)
    const changed = dir.writes.slice(before)
    expect(changed).toHaveLength(3)
    expect(changed).not.toContain(parts[2].id+'.oschunk')
    for (const file of dir.files.values()) expect(await file.slice(0,8).text()).toBe('OSPRIV01')
    const copy = await restoreMirror(where,mirror.space,device.mirror.base!)
    expect(copy.doc.name).toBe('New title')
    expect(copy.media.size).toBe(1024)
    const seed = (copy.media.get(original.asset) as Sound)[0]
    expect(seed.length).toBe(source.length)
    expect(seed.every(value=>value===.25)).toBe(true)
    for (const [i,clip] of copy.doc.tracks[0].clips.entries()) {
      if (i) expect((copy.media.get(clip.asset) as Sound)[0][0]).toBe(i/512)
      expect((copy.media.get(clip.processing!.dry) as Sound)[0][0]).toBe(-(i+1)/512)
    }
  }, 20000)
  it('resumes after a failed page write and after a lost manifest acknowledgement without rewriting pages', async () => {
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    dir.stopAfter = 2
    await expect(a.save(state,1)).rejects.toThrow('Drive disconnected')
    expect((await listMirror(where)).rows).toEqual([])
    expect(a.mirror.pending).toBeDefined()
    dir.stopAfter = Infinity
    const restarted = new Device(a.mirror,where)
    await expect(restarted.save(state,1,true)).rejects.toThrow('Lost acknowledgement')
    expect((await listMirror(where)).rows).toHaveLength(1)
    const saved = dir.writes.slice()
    await restarted.save(state,1)
    expect(dir.writes).toEqual(saved)
    expect(new Set(saved).size).toBe(saved.length)
    expect(restarted.latest).toBe(1)
    expect(restarted.mirror.pending).toBeUndefined()
  })
  it('resolves reviewed heads with a single manifest, preserves both mixes and only advances the chosen line',async()=>{
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    await a.save(state,1)
    const b = new Device({...a.mirror},where)
    await a.save({...state,doc:{...state.doc,name:'Chosen mix'}},2)
    await b.save({...state,doc:{...state.doc,name:'Other mix'}},2)
    const preferred=a.mirror.base!, other=b.mirror.base!
    const before = new Map(dir.files)
    const {index,id} = await resolveMirror(where,mirror.space,preferred,[other,preferred])
    expect(index.rows.filter(r=>r.head).map(r=>r.id)).toEqual([id])
    expect(dir.files.size).toBe(before.size+1)
    for (const [name,file] of before) expect(dir.files.get(name)).toBe(file)
    expect((await restoreMirror(where,mirror.space,other)).doc.name).toBe('Other mix')
    expect((await openSuccessor(where,mirror.space,preferred,id))?.doc.name).toBe('Chosen mix')
    expect(await openSuccessor(where,mirror.space,other,id)).toBeUndefined()
    const current=new Device({base:id,space:mirror.space},where)
    const edited=await current.save(state,3)
    expect(edited.rows.filter(r=>r.head)).toHaveLength(1)
    const delayed=await b.save(state,4)
    expect(delayed.rows.filter(r=>r.head)).toHaveLength(2)
  })
  it('rejects stale approvals and incomplete or damaged alternatives before publishing a decision',async()=>{
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    await a.save(state,1)
    const b = new Device({...a.mirror},where)
    await a.save(state,2)
    await b.save(state,2)
    const primary=a.mirror.base!, old=b.mirror.base!
    const other={...state,doc:{...state.doc,name:'Changed'}}
    const count=dir.writes.length
    await b.save(other,3)
    const second=b.mirror.base!, writes=dir.writes.length
    await expect(resolveMirror(where,mirror.space,primary,[primary,old])).rejects.toThrow(/changed/)
    await expect(resolveMirror(where,mirror.space,primary,[primary,primary])).rejects.toThrow(/changed/)
    const page=dir.writes[count], data=dir.files.get(page)!
    dir.files.delete(page)
    await expect(resolveMirror(where,mirror.space,primary,[primary,second])).rejects.toThrow(/changed/)
    dir.files.set(page,new Blob([new Uint8Array(data.size)]))
    await expect(resolveMirror(where,mirror.space,primary,[primary,second])).rejects.toThrow()
    expect(dir.writes).toHaveLength(writes)
  })
  it('retains both divergent children and advances only the chosen branch, independent of file ordering', async () => {
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    await a.save(state,1)
    const b = new Device(structuredClone(a.mirror),where)
    const change = (name:string) => ({...state,doc:{...state.doc,name}})
    await a.save(change('A'),2)
    const split = await b.save(change('B'),2)
    expect(split.rows.filter(v=>v.head).map(v=>v.title).sort()).toEqual(['A','B'])
    const keep = Array.from(dir.files.keys())
    const index = await a.save(change('A2'),3)
    expect(index.rows.filter(v=>v.head).map(v=>v.title).sort()).toEqual(['A2','B'])
    expect(keep.every(name=>dir.files.has(name))).toBe(true)
    const fromB = await restoreMirror(where,mirror.space,b.mirror.base!)
    expect(fromB.doc.name).toBe('B')
  })
  it('hides an out-of-order revision until complete, rejects corrupt pages and keeps the prior project', async () => {
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    await a.save(state,1)
    const first = a.mirror.base!
    const count = dir.writes.length
    await a.save({...state,doc:{...state.doc,name:'changed'}},2)
    const page = dir.writes[count]
    expect(page).toMatch(/oschunk$/)
    const value = dir.files.get(page)!
    dir.files.delete(page)
    const missing = await listMirror(where)
    expect(missing.incomplete).toBe(1)
    expect(missing.rows.map(v=>v.id)).toEqual([first])
    await expect(restoreMirror(where,mirror.space,a.mirror.base!)).rejects.toThrow(/unavailable/)
    dir.files.set(page,new Blob([value.slice(0,-1),new Uint8Array([(new Uint8Array(await value.slice(-1).arrayBuffer()))[0]^128])]))
    await expect(restoreMirror(where,mirror.space,a.mirror.base!)).rejects.toThrow(/damaged/)
    expect((await restoreMirror(where,mirror.space,first)).doc.name).toBe(state.doc.name)
    dir.files.set(page,value)
    expect((await listMirror(where)).incomplete).toBe(0)
  })
  it('leaves room to read existing versions after concurrent delivery exceeds the write limit', async () => {
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    await a.save(state,1)
    const before = dir.writes.slice()
    for (let i=0; i<8192; i++) dir.files.set('extra-'+i,new Blob())
    await expect(a.save(state,2)).rejects.toThrow(MirrorFull)
    expect(dir.writes).toEqual(before)
    expect((await restoreMirror(where,mirror.space,a.mirror.base!)).doc.name).toBe(state.doc.name)
  })
  it('blocks a switched directory, refuses over-budget writes and never trims unrelated files', async () => {
    const {dir,where,state,mirror} = await setup()
    const a = new Device(mirror,where)
    const wrong = new Device({...mirror,space:uid()},where)
    await expect(wrong.save(state,1)).rejects.toThrow(/identity/)
    const unrelated = new Blob(['private'])
    dir.files.set('unrelated.txt',unrelated)
    const full = new Blob(['x'])
    Object.defineProperty(full,'size',{value:MIRROR_CAP})
    dir.files.set(uid()+'.oschunk',full)
    const before = dir.writes.slice()
    await expect(a.save(state,1)).rejects.toThrow(MirrorFull)
    expect(dir.writes).toEqual(before)
    expect(dir.files.get('unrelated.txt')).toBe(unrelated)
  })
})

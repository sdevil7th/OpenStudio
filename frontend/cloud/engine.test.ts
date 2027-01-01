import {createHash,randomUUID} from 'node:crypto'
import {mkdir,mkdtemp,readFile,readdir,rm,stat,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {waveHeader} from '../web/stream/containers'
import {addTake} from '../web/session'
import {newCode,seal,unseal} from '../web/sync/private'
import {CloudFiles} from '../web/sync/direct/files'
import {newLibraryCode,recoveryKey} from '../web/sync/direct/defaults'
import {Reconnect,Retry,type Destination,type Entry,type ProviderAPI,type Remote} from '../web/sync/direct/transport'
import {listMirror,restoreMirror,saveMirror,resolveMirror,openSuccessor} from '../web/sync/mirror'
import {dispatch} from './engine'
import {vault,type Provider} from './vault'

// Exercise the actual mobile mirror, encrypted files and reference renderer.
// Only the provider boundary and pre-approved account are local stand-ins.
class Store implements Remote {
  readonly files=new Map<string,{bytes:Blob;version:string}>()
  loseAck=''
  async inspect(){}
  async list(){
    const entries=new Map<string,Entry>()
    for(const [name,{bytes,version}] of this.files)entries.set(name,{size:bytes.size,version})
    return entries
  }
  async read(name:string,entry:Entry){
    const file=this.files.get(name)
    if(!file||file.version!==entry.version)throw Error('Changed version')
    return file.bytes
  }
  async create(name:string,bytes:Blob){
    if(this.files.has(name))throw Error('Overwriting a remote object')
    const sha=createHash('sha256').update(new Uint8Array(await bytes.arrayBuffer())).digest('hex')
    this.files.set(name,{bytes,version:randomUUID()+':1:'+sha})
    if(this.loseAck&&name.endsWith(this.loseAck)){
      this.loseAck=''
      throw new Retry('Lost upload acknowledgement')
    }
  }
  allowTrash=false
  async trash(name:string,entry:Entry){
    if(!this.allowTrash)throw Error('Unexpected trash')
    const file=this.files.get(name)
    expect(file?.version).toBe(entry.version)
    expect(file?.bytes.size).toBe(entry.size)
    this.files.delete(name)
  }
}

let root:string
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'studio-sync-test-'))
  vi.stubGlobal('fetch',vi.fn(()=>{throw Error('Unexpected live connection')}))
})
afterEach(async()=>{
  vi.unstubAllGlobals()
  await rm(root,{recursive:true,force:true})
})

// Distinct stereo channels, asymmetric values and a partial final block.
const frames=65545
const pcm=new Float32Array(frames*2)
for(let i=0;i<frames;i++){
  pcm[i*2]=(i%100-50)/128
  pcm[i*2+1]=(i%63-31)/128
}
const wav=Buffer.concat([waveHeader(2,frames),Buffer.from(pcm.buffer)])

type Command=Parameters<typeof dispatch>[1]
async function setup(provider:Provider='google',manageHistory=false,extra:Record<string,unknown>={}){
  const project=randomUUID()
  const path=join(root,'Desktop.osproj')
  const native=JSON.stringify({projectPersistentId:project,tempo:131.5,timeSignature:{numerator:4,denominator:4},savedAt:7,pluginState:'Local only',...extra})
  await writeFile(path,native)
  const store=new Store()
  const destination:Destination={owner:'tester',id:randomUUID(),label:'Private song'}
  const api:ProviderAPI={
    identity:async()=>destination.owner,discover:async()=>[destination],reserve:async()=>destination,
    create:async reserved=>{expect(reserved).toEqual(destination);return destination},
    open:dest=>{expect(dest).toEqual(destination);return store},
  }
  const key=newCode()
  const login={id:randomUUID(),session:newCode()}
  const privateDir=join(root,'private')
  async function device(dir:string){
    const v=await vault(dir,key)
    if(!v.state.accounts[provider]){
      v.state.accounts[provider]=login
      await v.commit()
    }
    const run=(op:string,fields:Partial<Command>={})=>dispatch(v,{
      op,path,provider,project,frames,parent:root,title:'Studio test',id:'',code:'',...fields,
    },()=>api)
    return {run,v}
  }
  const restart=()=>device(privateDir)
  const {run}=await restart()
  const setup=await run('setup')
  const code=String(setup.code)
  expect(code).toMatch(/^oslib1-/)
  const owner=await restart()
  expect(await owner.run('setup')).toEqual(setup)
  await expect(owner.run('create',{id:randomUUID()})).rejects.toThrow(/recovery code/)
  expect(store.files.size).toBe(0)
  await owner.run('create',{id:String(setup.id),manageHistory})
  async function render(){
    const result=await owner.run('prepare')
    const file=String(result.path)
    await writeFile(file,wav,{flag:'wx'})
    return {file,send:()=>owner.run('send',{id:String(result.id)})}
  }
  async function phone(){
    const directory=new CloudFiles(store,{auth:{id:randomUUID(),provider},destination,pins:new Map()})
    const where={directory,key:await recoveryKey(code,provider,destination)}
    const index=await listMirror(where)
    const base=index.rows.find(row=>row.head)!.id
    const snapshot=await restoreMirror(where,index.space,base)
    const save=(name:string)=>saveMirror(where,{space:index.space,base,cleanup:index.cleanup},
      {...snapshot,doc:{...snapshot.doc,name}},1,undefined,async()=>{})
    return {snapshot,index,save,where}
  }
  return {...owner,api,store,project,path,native,key,privateDir,login,destination,code,render,restart,phone,
    other:()=>device(join(root,'other-private'))}
}

// Build real, immutable encrypted manifests that share one print. A cold open
// needs three fresh listings, but only one download per unchanged version.
it.each([150,512])('opens %i Hugging Face revisions without downloading the history three times',async size=>{
  const t=await setup('huggingface')
  await (await t.render()).send()
  const key=await recoveryKey(t.code,'huggingface',t.destination)
  const files=t.store.files
  const original=[...files.entries()].find(([name])=>name.endsWith('.osrevision'))![1]
  const head=JSON.parse(await (await unseal(original.bytes,key)).text())
  const append=async()=>{
    head.parent=head.id
    head.id=randomUUID()
    head.saved++
    const bytes=await seal(new Blob([JSON.stringify(head)]),key)
    await t.store.create(head.id+'.osrevision',bytes)
  }
  for(let i=1;i<size;i++) await append()
  for(const file of files.values()){
    const digest=file.version.split(':').at(-1)!
    file.version=digest+':'+'a'.repeat(64)
  }
  const listed=vi.spyOn(t.store,'list')
  const downloads=vi.spyOn(t.store,'read')
  const other=await t.other()
  const args={id:t.destination.id,code:t.code,separate:true}
  // Charge simulated time for each downloaded file. A hosted read does an
  // inspection on each side of the payload request. Three calls at 2/s.
  let elapsed=0
  const time=vi.spyOn(performance,'now').mockImplementation(()=>elapsed)
  const pulses:number[]=[]
  const stdout=vi.spyOn(process.stdout,'write').mockImplementation(chunk=>{
    expect(chunk).toBe(' ')
    pulses.push(elapsed)
    return true
  })
  try{
    downloads.mockImplementation(async(name,entry)=>{
      elapsed+=1500
      return Store.prototype.read.call(t.store,name,entry)
    })
    await other.run('open',args)
  }finally{
    time.mockRestore()
    stdout.mockRestore()
  }
  expect(pulses.length).toBe(Math.floor(elapsed/30000))
  expect(pulses.every((at,i)=>at===(i+1)*30000)).toBe(true)
  if(size===512)expect(pulses.at(-1)).toBeGreaterThan(600000)
  expect(listed).toHaveBeenCalledTimes(3)
  expect(downloads.mock.calls.filter(([name])=>name.endsWith('.osrevision'))).toHaveLength(size)
  expect(downloads.mock.calls.filter(([name])=>name==='OpenStudio.osmirror')).toHaveLength(1)
  // Another pass must start fresh. A new immutable child on the final
  // listing must still block checkout even if all older files were cached.
  if(size===150){
    const before=await readdir(root)
    let scans=0
    listed.mockImplementation(async()=>{
      if(++scans===3)await append()
      return Store.prototype.list.call(t.store)
    })
    downloads.mockClear()
    await expect(other.run('open',args)).rejects.toThrow(/Another device changed/)
    expect(downloads.mock.calls.filter(([name])=>name.endsWith('.osrevision'))).toHaveLength(size+1)
    expect(await readdir(root)).toEqual(before)
  }
})

it('keeps the vault private and refuses a different secret without replacing the settings',async()=>{
  const {privateDir,login,path,code,key}=await setup()
  const file=join(privateDir,'connections.bin')
  const before=await readFile(file)
  for(const secret of [login.session,code,path,key])expect(before.includes(secret)).toBe(false)
  expect((await stat(file)).mode&0o077).toBe(0)
  await expect(vault(privateDir,newCode())).rejects.toThrow(/Cannot open saved/)
  expect((await readFile(file)).equals(before)).toBe(true)
  expect((await vault(privateDir,key)).state.links[0].code).toBe(code)
})

it.each(['google','huggingface'] as const)('round trips %s through the phone reader and exact stereo checkout',async provider=>{
  const t=await setup(provider)
  const {file,send}=await t.render()
  await send()
  await expect(stat(file)).rejects.toMatchObject({code:'ENOENT'})
  for(const {bytes} of t.store.files.values())expect(await bytes.slice(0,8).text()).toBe('OSPRIV01')
  const {snapshot,index}=await t.phone()
  expect(!!index.cleanup).toBe(false)
  expect(snapshot.doc).toMatchObject({id:t.project,name:'Studio test',tempo:131.5,
    desktop:{version:1,trackId:snapshot.doc.tracks[0].id,projectHash:t.v.state.links[0].stamp}})
  expect(snapshot.doc.tracks).toHaveLength(1)
  expect(snapshot.media.size).toBe(1)
  expect(JSON.stringify(snapshot.doc)).not.toContain('Local only')
  const other=await t.other()
  const args={id:t.destination.id,code:t.code}
  const before=await readdir(root)
  await expect(other.run('open',{...args,code:newLibraryCode()})).rejects.toThrow()
  expect(await readdir(root)).toEqual(before)
  expect(other.v.state.links).toHaveLength(0)
  const copy=String((await other.run('open',args)).path)
  expect(copy).not.toBe(t.path)
  const doc=JSON.parse(await readFile(copy,'utf8'))
  expect(doc.projectPersistentId).toBe(t.project)
  expect(doc.tracks).toMatchObject([{muted:false,recordSafe:true},{muted:true}])
  const reference=await readFile(join(dirname(copy),'media/studio-reference.wav'))
  expect(reference.equals(wav)).toBe(true)
  expect(await readFile(t.path,'utf8')).toBe(t.native)
  expect((await other.run('open',args)).path).toBe(copy)
})

it.each(['.oschunk','.osrevision'])('recovers a lost %s acknowledgement after restart without duplicate writes',async extension=>{
  const t=await setup()
  t.store.loseAck=extension
  const {file,send}=await t.render()
  await expect(send()).rejects.toThrow(Retry)
  const {run,v}=await t.restart()
  const pending=v.state.links[0].mirror.pending!.manifest
  // The DAW can already have saved a newer version by the time the network
  // returns. A retry still belongs to the earlier frozen render.
  const edited=t.native.replace('131.5','97.3')
  await writeFile(t.path,edited)
  expect(v.state.links[0].next?.digest).toBeTruthy()
  expect((await readFile(file)).equals(wav)).toBe(true)
  await run('retry')
  await expect(stat(file)).rejects.toMatchObject({code:'ENOENT'})
  expect((await t.restart()).v.state.links[0].next).toBeUndefined()
  const {snapshot,index}=await t.phone()
  expect(index.rows).toMatchObject([{id:pending.id,head:true}])
  expect(snapshot.doc.tempo).toBe(131.5)
  expect(await readFile(t.path,'utf8')).toBe(edited)
  const expected=new Set(['OpenStudio.osmirror',pending.id+'.osrevision',...pending.parts.map(p=>p.id+'.oschunk')])
  expect(new Set(t.store.files.keys())).toEqual(expected)
})

it('rejects a local project edited during rendering without writing remote audio',async()=>{
  const t=await setup()
  const {send}=await t.render()
  const edited=t.native+' '
  await writeFile(t.path,edited)
  await expect(send()).rejects.toThrow(/desktop file changed/)
  expect(await readFile(t.path,'utf8')).toBe(edited)
  expect([...t.store.files.keys()]).toEqual(['OpenStudio.osmirror'])
  expect((await t.restart()).v.state.links[0].next).toBeUndefined()
})

it('refuses a replaced staged file after interruption',async()=>{
  const t=await setup()
  t.store.loseAck='.oschunk'
  const {file,send}=await t.render()
  await expect(send()).rejects.toThrow(Retry)
  const before=await t.store.list()
  await writeFile(file,Buffer.alloc(wav.length))
  await expect((await t.restart()).run('retry')).rejects.toThrow(/render changed/)
  expect(await t.store.list()).toEqual(before)
})

it('rejects a stale upload after a phone edit without replacing either copy',async()=>{
  const t=await setup()
  await (await t.render()).send()
  const {send}=await t.render()
  await (await t.phone()).save('From phone')
  const before=await t.store.list()
  await expect(send()).rejects.toThrow(/Another device/)
  const {run,v}=await t.restart()
  expect(v.state.links[0].next).toBeUndefined()
  await expect(run('check')).resolves.toMatchObject({link:{update:true}})
  expect(await t.store.list()).toEqual(before)
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it('checks for updates in a separate folder and refuses adoption after local edits',async()=>{
  const t=await setup('huggingface')
  await (await t.render()).send()
  await (await t.phone()).save('From phone')
  expect(await t.run('check')).toMatchObject({link:{update:true}})
  const {v,run}=await t.restart()
  const pending=v.state.links[0].incoming!
  expect(pending.path).not.toBe(t.path)
  await expect(run('prepare')).rejects.toThrow(/Another device/)
  const edited=(await readFile(pending.path,'utf8'))+' '
  await writeFile(pending.path,edited)
  await expect(run('adopt',{reviewedHead:pending.head})).rejects.toThrow(/edited/)
  expect(await readFile(pending.path,'utf8')).toBe(edited)
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it('does not silently choose a winner between branches',async()=>{
  const t=await setup('huggingface')
  await (await t.render()).send()
  const phone=await t.phone()
  await phone.save('Branch A')
  await phone.save('Branch B')
  await expect(t.run('check')).rejects.toThrow(/need review/)
  expect(t.v.state.links[0].incoming).toBeUndefined()
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it('keeps both native folders when opening a phone edit and links only the chosen one',async()=>{
  const t=await setup()
  await (await t.render()).send()
  const phone=await t.phone()
  // Overdub crosses the final block boundary. A real checkout must mix it at
  // the right offset, with independent channels, and retain both source takes.
  const id=randomUUID(), length=150, start=frames-length
  phone.snapshot.doc=addTake(phone.snapshot.doc,id,'Phone take',start,length)
  phone.snapshot.media.set(id,[new Float32Array(length).fill(.0625),new Float32Array(length).fill(-.125)])
  const expected=pcm.slice()
  for(let i=start;i<frames;i++){
    expected[i*2]+=.0625
    expected[i*2+1]-=.125
  }
  await phone.save('Phone edit')
  await t.run('check')
  const pending=t.v.state.links[0].incoming!
  const {run}=await t.restart()
  expect(await run('adopt',{reviewedHead:pending.head})).toMatchObject({path:pending.path,link:{synced:true,update:false}})
  expect((await run('status')).link).toBeUndefined()
  expect(await run('status',{path:pending.path})).toMatchObject({link:{synced:true,update:false}})
  expect(await readFile(t.path,'utf8')).toBe(t.native)
  const reference=await readFile(join(dirname(pending.path),'media/studio-reference.wav'))
  expect(reference.equals(Buffer.concat([waveHeader(2,frames),Buffer.from(expected.buffer)]))).toBe(true)
  const doc=JSON.parse(await readFile(pending.path,'utf8'))
  expect(doc.tracks).toMatchObject([{muted:false},{muted:true},{muted:true}])
  const current=(await t.restart()).v.state.links[0]
  expect(current.path).toBe(pending.path)
  expect(current.mirror.base).toBe(pending.head)
})

it('rejects invalid durations and ignores an obsolete cancellation while a newer mix is rendering',async()=>{
  const t=await setup()
  await expect(t.run('prepare',{frames:0})).rejects.toThrow()
  await expect(t.run('prepare',{frames:1800*48000+1})).rejects.toThrow()
  const {file}=await t.render()
  const id=t.v.state.links[0].draft!.id
  const {run}=await t.restart()
  await expect(run('prepare')).rejects.toThrow(/render is still pending/)
  await run('cancel',{id:randomUUID()})
  expect((await readFile(file)).equals(wav)).toBe(true)
  await run('cancel',{id})
  expect((await readFile(file)).equals(wav)).toBe(true)
  expect((await t.restart()).v.state.links[0].draft).toBeUndefined()
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it('requeues a matching local save after relaunch and protects active renders from switching or disconnect',async()=>{
  const t=await setup()
  await (await t.render()).send()
  const newer=JSON.stringify({...JSON.parse(t.native),savedAt:8})
  await writeFile(t.path,newer)
  await t.run('mark')
  const resume=await t.restart()
  expect(await resume.run('status')).toMatchObject({link:{queued:true}})
  const draft=await resume.run('prepare')
  for(const op of ['adopt','disconnect','check','unlink'])await expect(resume.run(op)).rejects.toThrow(/render/)
  await writeFile(String(draft.path),wav)
  await resume.run('send',{id:String(draft.id)})
  expect(await (await t.restart()).run('status')).toMatchObject({link:{queued:false,pending:false,synced:true}})
  expect((await t.phone()).index.rows).toHaveLength(2)
})

it('never sends a changed-on-disk native project for the previous save intent',async()=>{
  const t=await setup()
  await t.run('mark')
  await writeFile(t.path,t.native+' ')
  await expect((await t.restart()).run('prepare')).rejects.toThrow(/saved file has changed/)
  expect([...t.store.files.keys()]).toEqual(['OpenStudio.osmirror'])
})

it('requires fresh approval for local changes before moving a link between sibling copies',async()=>{
  const t=await setup()
  await (await t.render()).send()
  await (await t.phone()).save('From phone')
  await t.run('check')
  await writeFile(t.path,t.native+' ')
  const reviewedHead=t.v.state.links[0].incoming!.head
  await expect(t.run('adopt',{reviewedHead})).rejects.toThrow(/local save/)
  const prior=t.v.state.links[0].queued!
  await writeFile(t.path,t.native+'  ')
  await t.run('mark')
  await expect(t.run('adopt',{keepLocal:prior,reviewedHead})).rejects.toThrow(/local save/)
  const link=t.v.state.links[0]
  const adopted=await t.run('adopt',{keepLocal:link.queued,reviewedHead})
  expect(await readFile(t.path,'utf8')).toBe(t.native+'  ')
  await (await t.phone()).save('Second phone edit')
  await t.run('check',{path:String(adopted.path)})
  expect(dirname(dirname(link.incoming!.path))).toBe(dirname(t.path))
})

it.each(['google','huggingface'] as const)('pauses %s after revocation and resumes the queued mix only under its owner',async provider=>{
  const t=await setup(provider)
  const {send,file}=await t.render()
  const inspect=vi.spyOn(t.store,'inspect').mockRejectedValueOnce(new Reconnect('Expired'))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.endsWith('/disconnect'))return new Response(null,{status:204})
    if(url.endsWith('/start'))return Response.json({url:'https://auth.openstudio.org.in/connect/'+'z'.repeat(43),code:'12345678'})
    throw Error('Unexpected request')
  }))
  await expect(send()).rejects.toThrow('Expired')
  const held=await t.restart()
  expect(await held.run('status')).toMatchObject({[provider]:'expired',link:{pending:true}})
  await expect(held.run('retry')).rejects.toThrow(/original account/)
  expect(inspect).toHaveBeenCalledTimes(1)
  const fresh=await held.run('start')
  expect((await held.run('start')).ticket).toEqual(fresh.ticket)
  expect(held.v.state.accounts[provider]!.id).toBe(t.login.id)
  const pending=await t.restart()
  const identity=vi.spyOn(t.api,'identity').mockResolvedValueOnce('another-account')
  await expect(pending.run('discover')).rejects.toThrow(/original account/)
  expect((await readFile(file)).equals(wav)).toBe(true)
  expect(t.store.files.size).toBe(1)
  await pending.run('start')
  await expect(pending.run('retry')).rejects.toThrow(/original account/)
  await pending.run('discover')
  expect(identity).toHaveBeenCalledTimes(2)
  const ready=await t.restart()
  expect(await ready.run('retry')).toMatchObject({link:{pending:false,synced:true}})
  expect((await t.phone()).index.rows).toHaveLength(1)
})

it.each([401,403,503])('handles grant response %i without forgetting linked songs',async status=>{
  const t=await setup()
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status})))
  const command={provider:'google',op:'discover',project:t.project,path:t.path} as Command
  await expect(dispatch(t.v,command)).rejects.toThrow(status===503?Retry:Reconnect)
  const restarted=await t.restart()
  expect(await restarted.run('status')).toMatchObject({google:status===503?'signed':'expired',link:{queued:true}})
  expect(restarted.v.state.links[0].code).toBe(t.code)
  await expect(restarted.run('disconnect')).rejects.toThrow(/Disconnected here/)
  expect((await vault(t.privateDir,t.key)).state.accounts.google).toBeUndefined()
})

it('renews an expired ticket, retaining its local account key',async()=>{
  const t=await setup()
  t.v.state.accounts.google!.pending={url:'',code:'',until:Date.now()-1}
  expect(await t.run('status')).toMatchObject({google:'expired'})
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({url:'https://auth.openstudio.org.in/connect/'+'a'.repeat(43),code:'12345678'})))
  expect((await t.run('start')).ticket).toMatchObject({code:'12345678'})
  expect((await t.restart()).v.state.accounts.google!.id).toBe(t.login.id)
})

it.each(['unlink','disconnect'])('removes only an intact pending render on %s',async op=>{
  const t=await setup()
  t.store.loseAck='.oschunk'
  const {send,file}=await t.render()
  await expect(send()).rejects.toThrow(Retry)
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status:204})))
  await (await t.restart()).run(op)
  await expect(stat(file)).rejects.toMatchObject({code:'ENOENT'})
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it('preserves a foreign replacement during unlink',async()=>{
  const t=await setup()
  const {send,file}=await t.render()
  t.store.loseAck='.oschunk'
  await expect(send()).rejects.toThrow(Retry)
  await writeFile(file,'changed outside Studio')
  await expect(t.run('unlink')).rejects.toThrow(/unverified staging/)
  expect(await readFile(file,'utf8')).toBe('changed outside Studio')
})

it('verifies every download on adoption and rescues a missing linked file without moving the queue',async()=>{
  const t=await setup()
  await (await t.render()).send()
  await (await t.phone()).save('From phone')
  await t.run('check')
  const link=t.v.state.links[0]
  const changed=join(dirname(link.incoming!.path),'media/studio-reference.wav')
  await writeFile(changed,Buffer.alloc(wav.length))
  await expect(t.run('adopt',{reviewedHead:t.v.state.links[0].incoming!.head})).rejects.toThrow(/audio changed/)
  await t.run('mark')
  const args={id:t.destination.id,code:t.code}
  await rm(t.path)
  await expect(t.run('open',args)).rejects.toThrow(/missing/)
  await expect(t.run('open',{...args,separate:true,code:newLibraryCode()})).rejects.toThrow()
  const {path}=await t.run('open',{...args,separate:true})
  expect((await readFile(join(dirname(String(path)),'media/studio-reference.wav'))).equals(wav)).toBe(true)
  expect((await readFile(changed)).equals(Buffer.alloc(wav.length))).toBe(true)
  expect((await t.restart()).v.state.links).toMatchObject([{path:t.path,queued:link.queued}])
})

it('keeps the downloaded copy if a pinned revision disappears unexpectedly',async()=>{
  const t=await setup()
  await (await t.render()).send()
  const base=new Map(t.store.files)
  await (await t.phone()).save('From phone')
  await t.run('check')
  const pending=t.v.state.links[0].incoming!
  t.store.files.clear()
  for(const [name,file] of base)t.store.files.set(name,file)
  await expect(t.run('check')).rejects.toThrow(/verified cloud file disappeared/)
  expect(t.v.state.links[0].incoming).toEqual(pending)
  expect((await stat(pending.path)).isFile()).toBe(true)
})

it('only retires eligible Drive versions after a durable upload and explicit consent',async()=>{
  const t=await setup('google',true)
  const trash=vi.spyOn(t.store,'trash')
  await t.run('history',{manageHistory:false})
  // One hour bucket. Avoid hitting the boundary when the test runs near the hour.
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(Date.UTC(2026,10,1,12,15))
  try {
    for(let i=1;i<=31;i++){
      vi.setSystemTime(Date.UTC(2026,10,1,12,15,i))
      if(i===30){
        expect(trash).not.toHaveBeenCalled()
        expect((await t.restart()).v.state.links[0].manageHistory).toBe(false)
        await t.run('history',{manageHistory:true})
        trash.mockRejectedValueOnce(new Retry('Drive limited cleanup',120000))
      }
      if(i===31){
        t.store.allowTrash=true
        const restored=await t.restart()
        const create=vi.spyOn(t.store,'create')
        const now=Date.now()
        vi.setSystemTime(now-86400000)
        await expect(restored.run('retryHistory')).rejects.toThrow(/clock/)
        expect((await t.restart()).v.state.links[0].historyDeferred).toBe(true)
        vi.setSystemTime(now)
        expect(await restored.run('retryHistory')).toMatchObject({link:{historyDeferred:false}})
        expect(create).not.toHaveBeenCalled()
        await expect(restored.run('retryHistory')).rejects.toThrow(/Finish syncing/)
        t.v.state.links[0]=restored.v.state.links[0]
      }
      await writeFile(t.path,JSON.stringify({...JSON.parse(t.native),savedAt:i+10}))
      await t.run('mark')
      const {send}=await t.render()
      const receipt=await send()
      if(i===30)expect(receipt).toMatchObject({retry:120000})
      const durable=(await t.restart()).v.state.links[0]
      expect(durable.next).toBeUndefined()
      expect(durable.uploaded).toBeTruthy()
      if(i>=30)expect(durable.historyDeferred).toBe(i===30)
    }
    expect(trash).toHaveBeenCalledTimes(9)
    const {index}=await t.phone()
    expect(index.rows).toHaveLength(23)
    expect(index.cleanup).toBe(true)
    expect(index.incomplete).toBeFalsy()
    expect((await t.restart()).v.state.links[0].pins.length).toBe(t.store.files.size)
  } finally {vi.useRealTimers()}
})

it.each(['google','huggingface'] as const)('keeps ordinary %s permanent after setup and refuses in-place history conversion',async provider=>{
  const t=await setup(provider,provider==='huggingface')
  expect(t.v.state.links[0].manageHistory).toBe(false)
  await expect(t.run('history',{manageHistory:true})).rejects.toThrow(/managed Google Drive/)
})

const collected={
  version:'1.2.0',mediaPathMode:'project-relative-v1',
  tracks:[{id:'keys',type:'instrument',name:'Piano',instrumentPlugin:'/private/keys.vst3',instrumentState:'private-state',
    midiClips:[]},{id:'vocal',type:'audio',name:'Mic',clips:[]}],
}
async function addPhoneTake(t:Awaited<ReturnType<typeof setup>>,title:string) {
  const phone=await t.phone()
  const id=randomUUID()
  const sample=new Float32Array(150).fill(.0625)
  phone.snapshot.doc=addTake(phone.snapshot.doc,id,title,frames-150,150)
  phone.snapshot.media.set(id,[sample])
  await phone.save(title)
  return id
}

it.each(['google','huggingface'] as const)('preserves the native instrument across two %s phone overdub returns',async provider=>{
  const t=await setup(provider,false,collected)
  let path=t.path
  const before=[t.native]
  for(let i=1;i<=2;i++){
    const {run,v}=await t.restart()
    const title='New mic '+i
    const prepared=await run('prepare',{path})
    await writeFile(String(prepared.path),wav,{flag:'wx'})
    await run('send',{id:String(prepared.id),path})
    const id=await addPhoneTake(t,title)
    const checked=await run('check',{path})
    const reviewedHead=v.state.links[0].incoming!.head
    expect(checked.link).toMatchObject({update:true,additions:1,reviewedHead})
    const old=path
    const transfer=await t.restart()
    const opened=await transfer.run('adopt',{path,reviewedHead,keepTracks:true})
    path=String(opened.path)
    expect(dirname(path)).toBe(dirname(t.path))
    expect(path).not.toBe(old)
    expect(await readFile(old,'utf8')).toBe(before[i-1])
    const text=await readFile(path,'utf8')
    before.push(text)
    const doc=JSON.parse(text)
    expect(doc.projectPersistentId).toBe(t.project)
    expect(doc.tracks.slice(0,-1)).toEqual(JSON.parse(before[i-1]).tracks)
    expect(doc.tracks).toHaveLength(collected.tracks.length+i)
    const added=doc.tracks.at(-1)
    expect(added).toMatchObject({muted:true,soloed:false,armed:false,monitorEnabled:false})
    const clip=added.clips[0]
    expect(clip.startTime).toBeCloseTo((frames-150)/48000,9)
    expect(clip.filePath).toMatch(new RegExp('^overdub-[0-9a-f-]+/take-'+id+'\\.wav$'))
    const audio=await readFile(join(dirname(path),clip.filePath))
    expect(audio.equals(Buffer.concat([waveHeader(1,150),Buffer.from(new Float32Array(150).fill(.0625).buffer)]))).toBe(true)
    expect((await t.restart()).v.state.links[0].path).toBe(path)
    const phone=await t.phone()
    expect(JSON.stringify(phone.snapshot.doc)).not.toContain('private-state')
    expect(await readFile(t.path,'utf8')).toBe(t.native)
  }
})
it('refuses an unreviewed phone head and a changed native file before returning tracks',async()=>{
  const t=await setup('google',false,collected)
  await (await t.render()).send()
  await addPhoneTake(t,'First')
  await t.run('check')
  const reviewedHead=t.v.state.links[0].incoming!.head
  const before=await readdir(root)
  await addPhoneTake(t,'Second')
  await expect(t.run('adopt',{reviewedHead,keepTracks:true})).rejects.toThrow(/phone version changed/)
  await expect(t.run('adopt',{reviewedHead})).rejects.toThrow(/phone version changed/)
  expect(await readdir(root)).toEqual(before)
  await t.run('check')
  const current=t.v.state.links[0].incoming!.head
  expect(current).not.toBe(reviewedHead)
  const edited=t.native.replace('private-state','changed-state')
  await writeFile(t.path,edited)
  await expect(t.run('adopt',{reviewedHead:current,keepTracks:true})).rejects.toThrow(/local save/)
  expect(await readFile(t.path,'utf8')).toBe(edited)
  expect((await t.restart()).v.state.links[0].path).toBe(t.path)
})

it.each(['google','huggingface'] as const)('keeps the %s binding and review when a later phone save arrives during media checks',async provider=>{
  const t=await setup(provider)
  await (await t.render()).send()
  await (await t.phone()).save('Reviewed edit')
  await t.run('check')
  const {incoming,mirror}=t.v.state.links[0]
  const reviewedHead=incoming!.head,base=mirror.base
  const phone=await t.phone()
  const list=t.store.list.bind(t.store)
  vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
    await phone.save('Newer edit')
    return list()
  })
  await expect(t.run('adopt',{reviewedHead})).rejects.toThrow(/cloud version changed/)
  const fresh=await t.restart()
  expect(fresh.v.state.links[0]).toMatchObject({path:t.path,mirror:{base},incoming:{path:incoming!.path,head:reviewedHead}})
  expect(await readFile(t.path,'utf8')).toBe(t.native)
  const remote=await list()
  await fresh.run('check')
  const next=fresh.v.state.links[0].incoming!.head
  expect(next).not.toBe(reviewedHead)
  await expect(fresh.run('adopt',{reviewedHead})).rejects.toThrow(/phone version changed/)
  const result=await fresh.run('adopt',{reviewedHead:next})
  expect(result.path).not.toBe(incoming!.path)
  expect((await t.restart()).v.state.links[0].mirror.base).toBe(next)
  expect(await list()).toEqual(remote)
})

it('checks local audio again after the final provider wait in ordinary phone adoption',async()=>{
  const t=await setup()
  await (await t.render()).send()
  await (await t.phone()).save('Reviewed edit')
  await t.run('check')
  const pending=t.v.state.links[0].incoming!
  const file=join(dirname(pending.path),pending.media![0].name)
  const list=t.store.list.bind(t.store)
  vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
    const bytes=await readFile(file)
    bytes[bytes.length-1]^=1
    await writeFile(file,bytes)
    return list()
  })
  await expect(t.run('adopt',{reviewedHead:pending.head})).rejects.toThrow(/audio changed/)
  expect((await t.restart()).v.state.links[0].path).toBe(t.path)
})

it('keeps the original linked if collected media was removed or redirected after review',async()=>{
  const t=await setup('google',false,{...collected,metronomeClickPath:'samples/click.wav'})
  const folder=join(root,'samples'),file=join(folder,'click.wav')
  await mkdir(folder)
  await writeFile(file,wav)
  await (await t.render()).send()
  await addPhoneTake(t,'Added voice')
  await t.run('check')
  const reviewedHead=t.v.state.links[0].incoming!.head
  const args={reviewedHead,keepTracks:true}
  await expect(t.run('adopt')).rejects.toThrow(/phone version changed/)
  await rm(file)
  const before=await readdir(root)
  await expect(t.run('adopt',args)).rejects.toThrow(/collected source/)
  await symlink(t.path,file)
  await expect(t.run('adopt',args)).rejects.toThrow(/collected source/)
  expect(await readdir(root)).toEqual(before)
  expect((await t.restart()).v.state.links[0].path).toBe(t.path)
  // The pre-existing phone mix action still works without desktop media.
  const full=await t.run('adopt',{reviewedHead})
  expect(full.path).not.toBe(t.path)
  expect(await readFile(t.path,'utf8')).toBe(t.native)
})

it.each(['google','huggingface'] as const)('unblocks a %s phone update after a lost desktop confirmation',async provider=>{
  const t=await setup(provider,provider==='google')
  t.store.loseAck='.osrevision'
  const {file,send}=await t.render()
  await expect(send()).rejects.toThrow(Retry)
  const committed=t.v.state.links[0].mirror.pending!.manifest.id
  const phone=await t.phone()
  await phone.save('Phone after desktop')
  const before=await t.store.list()
  // A newer desktop save must remain queued, even after the earlier mix is
  // verified. The user can check the phone update and review both versions.
  const edited=t.native.replace('131.5','92.5')
  await writeFile(t.path,edited)
  await t.run('mark')
  const retry=await t.restart()
  await expect(retry.run('retry')).rejects.toThrow(/Check for updates/)
  const fresh=await t.restart()
  const link=fresh.v.state.links[0]
  expect(link.mirror.base).toBe(committed)
  expect(link.mirror.pending).toBeUndefined()
  expect(link.next).toBeUndefined()
  await expect(stat(file)).rejects.toMatchObject({code:'ENOENT'})
  expect(await fresh.run('status')).toMatchObject({link:{synced:true,pending:false,queued:true}})
  expect(await fresh.run('check')).toMatchObject({link:{update:true,queued:true,review:link.queued}})
  expect(await readFile(t.path,'utf8')).toBe(edited)
  expect(await t.store.list()).toEqual(before)
})

it('confirms only the already published mix while two phone branches still require review',async()=>{
  const t=await setup('google',true)
  t.store.loseAck='.osrevision'
  await expect((await t.render()).send()).rejects.toThrow(Retry)
  const a=await t.phone(),b=await t.phone()
  await Promise.all([a.save('One'),b.save('Two')])
  const before=await t.store.list()
  await expect((await t.restart()).run('retry')).rejects.toThrow(/need review/)
  const fresh=await t.restart()
  expect(await fresh.run('status')).toMatchObject({link:{synced:true,pending:false,queued:false}})
  await expect(fresh.run('check')).rejects.toThrow(/need review/)
  expect(fresh.v.state.links[0].incoming).toBeUndefined()
  expect(await readFile(t.path,'utf8')).toBe(t.native)
  expect(await t.store.list()).toEqual(before)
})

it.each(['withdrawn','damaged audio','changed journal','wrong sequence'])(
  'keeps the staged mix and avoids republishing if confirmation fails (%s)',async fault=>{
    const t=await setup()
    t.store.loseAck='.osrevision'
    const {file,send}=await t.render()
    await expect(send()).rejects.toThrow(Retry)
    const {run,v}=await t.restart()
    const link=v.state.links[0]
    const pending=link.mirror.pending!
    const revision=pending.manifest.id+'.osrevision'
    const chunk=pending.manifest.parts[0].id+'.oschunk'
    if(fault==='withdrawn'){
      const list=t.store.list.bind(t.store)
      vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
        const result=await list()
        result.delete(revision)
        return result
      })
    }else if(fault==='damaged audio'){
      const blob=t.store.files.get(chunk)!.bytes
      const damaged=new Uint8Array(await blob.arrayBuffer())
      damaged[damaged.length-1]^=1
      t.store.files.set(chunk,{bytes:new Blob([damaged]),version:randomUUID()})
    }else if(fault==='changed journal')pending.manifest.title='Different title'
    else pending.revision++
    const create=vi.spyOn(t.store,'create')
    const trash=vi.spyOn(t.store,'trash')
    await expect(run('retry')).rejects.toThrow()
    expect(create).not.toHaveBeenCalled()
    expect(trash).not.toHaveBeenCalled()
    const fresh=await t.restart()
    expect(await fresh.run('status')).toMatchObject({link:{synced:false,pending:true,queued:true}})
    expect(fresh.v.state.links[0].mirror.pending?.manifest.id).toBe(pending.manifest.id)
    expect((await readFile(file)).equals(wav)).toBe(true)
    expect(await readFile(t.path,'utf8')).toBe(t.native)
  })

async function interruptedMix(provider:Provider){
  const t=await setup(provider,provider==='google')
  await (await t.render()).send()
  const phone=await t.phone()
  const updated=t.native.replace('131.5','122.5')
  await writeFile(t.path,updated)
  await t.run('mark')
  t.store.loseAck='.oschunk'
  const {file,send}=await t.render()
  await expect(send()).rejects.toThrow(Retry)
  expect(await t.run('check')).toMatchObject({link:{update:false,checkPending:true,pending:true}})
  await phone.save('Phone during desktop interruption')
  const user=await t.restart()
  await expect(user.run('retry')).rejects.toThrow(/Another device/)
  const original=await t.store.list()
  const before=user.v.state.links[0]
  const reviewedMix=before.next!.id
  const keepLocal=before.queued!
  expect(await user.run('check')).toMatchObject({link:{pending:true,checkPending:true,
    update:true,review:keepLocal,reviewMix:reviewedMix}})
  const reviewedHead=before.incoming!.head
  expect(before.incoming!.additions).toBeUndefined()
  return {t,file,original,updated,approval:{reviewedHead,reviewedMix,keepLocal}}
}

it.each(['google','huggingface'] as const)('recovers a %s phone edit after partial upload only with consent for the exact stopped mix',async provider=>{
  const {t,file,original,updated,approval}=await interruptedMix(provider)
  const {run}=await t.restart()
  await expect(run('retry')).rejects.toThrow(/Review the phone update/)
  await expect(run('adopt',{...approval,reviewedMix:undefined})).rejects.toThrow(/interrupted mix/)
  await expect(run('adopt',{...approval,reviewedMix:randomUUID()})).rejects.toThrow(/interrupted mix/)
  await expect(run('adopt',{...approval,keepTracks:true})).rejects.toThrow(/interrupted mix/)
  await expect(run('adopt',{...approval,keepLocal:undefined})).rejects.toThrow(/local save/)
  const result=await run('adopt',approval)
  expect(result.path).not.toBe(t.path)
  const restarted=await t.restart()
  expect(await restarted.run('status',{path:String(result.path)})).toMatchObject({
    link:{synced:true,update:false,pending:false,queued:false}})
  expect(restarted.v.state.links[0].mirror.base).toBe(approval.reviewedHead)
  expect(restarted.v.state.links[0].mirror.pending).toBeUndefined()
  expect((await readFile(file)).equals(wav)).toBe(true)
  expect(await readFile(t.path,'utf8')).toBe(updated)
  expect(await t.store.list()).toEqual(original)
})

it.each(['staged replacement','local save','phone save during adoption'])(
  'stops a reviewed interrupted transfer from switching on %s',async fault=>{
    const {t,file,updated,approval}=await interruptedMix('google')
    const {run}=await t.restart()
    const newer=updated+' '
    const replacement=Buffer.alloc(wav.length)
    if(fault==='staged replacement')await writeFile(file,replacement)
    if(fault==='local save')await writeFile(t.path,newer)
    if(fault==='phone save during adoption'){
      const phone=await t.phone()
      const list=t.store.list.bind(t.store)
      vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
        await phone.save('A later edit')
        return list()
      })
    }
    await expect(run('adopt',approval)).rejects.toThrow(/changed|local save/)
    const fresh=await t.restart()
    expect(await fresh.run('status')).toMatchObject({link:{pending:true,queued:true,update:true}})
    expect(fresh.v.state.links[0].path).toBe(t.path)
    expect((await readFile(file)).equals(fault==='staged replacement'?replacement:wav)).toBe(true)
    expect(await readFile(t.path,'utf8')).toBe(fault==='local save'?newer:updated)
  })

it('routes a visible interrupted publication back to verification instead of offering to stop it',async()=>{
  const t=await setup()
  await (await t.render()).send()
  t.store.loseAck='.osrevision'
  await expect((await t.render()).send()).rejects.toThrow(Retry)
  await (await t.phone()).save('Phone after publication')
  const {run}=await t.restart()
  await expect(run('check')).rejects.toThrow(/Retry queued mix/)
  expect(await run('status')).toMatchObject({link:{update:false,pending:true}})
  await expect(run('retry')).rejects.toThrow(/Check for updates/)
  expect(await run('check')).toMatchObject({link:{update:true,pending:false}})
})

it.each(['staged WAV','downloaded descriptor','downloaded WAV'])(
  'revalidates the %s after the last provider wait',async fault=>{
    const {t,file,original,approval}=await interruptedMix('huggingface')
    const {run,v}=await t.restart()
    const pending=v.state.links[0].incoming!
    const list=t.store.list.bind(t.store)
    vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
      if(fault==='downloaded descriptor'){
        await writeFile(pending.path,(await readFile(pending.path,'utf8'))+' ')
      }else{
        const audio=fault==='staged WAV'?file:join(dirname(pending.path),pending.media![0].name)
        const bytes=await readFile(audio)
        bytes[bytes.length-1]^=1
        await writeFile(audio,bytes)
      }
      return list()
    })
    await expect(run('adopt',approval)).rejects.toThrow(/changed|edited/)
    const fresh=await t.restart()
    expect(await fresh.run('status')).toMatchObject({link:{pending:true,queued:true,update:true}})
    expect(fresh.v.state.links[0].path).toBe(t.path)
    expect(await t.store.list()).toEqual(original)
  })

it('refuses an interrupted review before making another copy if the native project is missing',async()=>{
  const t=await setup()
  await (await t.render()).send()
  t.store.loseAck='.oschunk'
  await expect((await t.render()).send()).rejects.toThrow(Retry)
  await (await t.phone()).save('New phone version')
  await rm(t.path)
  const before=await readdir(root)
  await expect(t.run('check')).rejects.toThrow()
  expect(await readdir(root)).toEqual(before)
  expect(t.v.state.links[0].incoming).toBeUndefined()
})

it.each(['google','huggingface'] as const)('recovers the losing %s desktop writer after an explicit phone resolution',async provider=>{
  const t=await setup(provider,provider==='google')
  await (await t.render()).send()
  const phone=await t.phone()
  // Phone was offline when desktop committed, so both publications share a parent.
  await (await t.render()).send()
  const local=t.v.state.links[0].mirror.base!
  await phone.save('Keep phone branch')
  await expect(t.run('check')).rejects.toThrow(/need review/)
  const competing=await listMirror(phone.where)
  const ids=competing.rows.filter(row=>row.head).map(row=>row.id)
  expect(ids).toHaveLength(2)
  const chosen=ids.find(id=>id!==local)!
  const resolution=await resolveMirror(phone.where,competing.space,chosen,ids)
  await (await t.phone()).save('Later phone edit')
  const latest=(await t.phone()).index.rows.find(row=>row.head)!.id
  expect(await openSuccessor(phone.where,competing.space,local,latest)).toBeUndefined()
  const before=await t.store.list()
  const review=await t.run('check')
  const stamp=t.v.state.links[0].stamp
  expect(review).toMatchObject({link:{resolvedElsewhere:true,reviewedHead:latest,review:stamp,queued:false}})
  const fresh=await t.restart()
  const approval={keepLocal:stamp,reviewedHead:latest,acceptResolution:true}
  await expect(fresh.run('adopt',{...approval,acceptResolution:false})).rejects.toThrow(/chosen version/)
  await expect(fresh.run('adopt',{...approval,reviewedHead:resolution.id})).rejects.toThrow(/changed/)
  await expect(fresh.run('adopt',{...approval,keepTracks:true})).rejects.toThrow(/chosen version/)
  const result=await fresh.run('adopt',approval)
  expect(result.path).not.toBe(t.path)
  expect(await readFile(t.path,'utf8')).toBe(t.native)
  expect(await t.store.list()).toEqual(before)
  expect((await t.restart()).v.state.links[0].mirror.base).toBe(latest)
})

it.each(['google','huggingface'] as const)('aborts a %s desktop reservation if a phone saved during preflight',async provider=>{
  const t=await setup(provider,provider==='google')
  await (await t.render()).send()
  const phone=await t.phone()
  await writeFile(t.path,t.native+' ')
  await t.run('mark')
  const mix=await t.render()
  const list=t.store.list.bind(t.store)
  const create=vi.spyOn(t.store,'create')
  vi.spyOn(t.store,'list').mockImplementationOnce(list).mockImplementationOnce(async()=>{
    await phone.save('Earlier phone edit')
    create.mockClear()
    return list()
  })
  await expect(mix.send()).rejects.toThrow(/Another device/)
  expect(create).not.toHaveBeenCalled()
  const fresh=await t.restart()
  expect(await fresh.run('check')).toMatchObject({link:{queued:true,pending:false,update:true}})
})

it.each(['google','huggingface'] as const)('repairs a damaged %s review after restart without discarding local files',async provider=>{
  const t=await setup(provider)
  await (await t.render()).send()
  await (await t.phone()).save('Incoming')
  await t.run('check')
  await t.run('mark')
  const link=t.v.state.links[0]
  const {head:reviewedHead,path}=link.incoming!
  const changed=join(dirname(path),'media/studio-reference.wav')
  await writeFile(changed,'original changed by user')
  const restarted=await t.restart()
  await expect(restarted.run('adopt',{reviewedHead,keepLocal:link.queued})).rejects.toThrow(/audio changed/)
  const result=await restarted.run('check',{repair:true,reviewedHead})
  const repaired=(await t.restart()).v.state.links[0]
  const downloadId=repaired.incoming?.downloadId
  expect(downloadId).toBeTruthy()
  expect(repaired.incoming?.path).not.toBe(path)
  expect(result).toMatchObject({link:{downloadId,reviewedHead,queued:true,update:true}})
  expect(repaired.queued).toEqual(link.queued)
  expect(repaired.path).toBe(link.path)
  expect(await readFile(changed,'utf8')).toBe('original changed by user')
  await expect(restarted.run('adopt',{reviewedHead,keepLocal:link.queued})).rejects.toThrow(/downloaded copy changed/)
  await expect(restarted.run('check',{repair:true,reviewedHead})).rejects.toThrow(/downloaded copy changed/)
  const opened=await (await t.restart()).run('adopt',{reviewedHead,downloadId,keepLocal:link.queued})
  expect(opened).toMatchObject({path:repaired.incoming?.path})
})

it('retains the cached review after download failure or a newer phone save',async()=>{
  const t=await setup()
  await (await t.render()).send()
  const phone=await t.phone()
  await phone.save('First update')
  await t.run('check')
  const old=t.v.state.links[0].incoming!
  const repair={repair:true,reviewedHead:old.head}
  const read=vi.spyOn(t.store,'read').mockRejectedValueOnce(new Retry('Connection interrupted'))
  await expect(t.run('check',repair)).rejects.toThrow()
  read.mockRestore()
  expect((await t.restart()).v.state.links[0].incoming).toEqual(old)
  await (await t.phone()).save('Second update')
  await expect(t.run('check',repair)).rejects.toThrow(/phone version changed/)
  expect((await t.restart()).v.state.links[0].incoming).toEqual(old)
})

it('rechecks the reviewed head after rendering the replacement on disk',async()=>{
  const t=await setup()
  await (await t.render()).send()
  await (await t.phone()).save('Update')
  await t.run('check')
  const old=t.v.state.links[0].incoming!
  const phone=await t.phone(), list=t.store.list.bind(t.store)
  const entries=await readdir(root)
  let changed=false
  const mock=vi.spyOn(t.store,'list').mockImplementation(async()=>{
    if(!changed&&(await readdir(root)).some(n=>!entries.includes(n)&&n.startsWith('OpenStudio-'))){
      changed=true
      await phone.save('Newer')
    }
    return list()
  })
  await expect(t.run('check',{repair:true,reviewedHead:old.head})).rejects.toThrow(/newer cloud version/)
  mock.mockRestore()
  expect(changed).toBe(true)
  expect((await t.restart()).v.state.links[0].incoming).toEqual(old)
})

it.each(['resetDraft','cancel','prepare'])('does not remove unverified files after restart on %s',async op=>{
  const t=await setup()
  const draft=await t.run('prepare')
  await writeFile(String(draft.path),'not a Studio render',{flag:'wx'})
  t.v.state.links[0].draft!.started=Date.now()-3600001
  await t.v.commit()
  const {run}=await t.restart()
  await run(op,{id:String(draft.id)})
  expect(await readFile(String(draft.path),'utf8')).toBe('not a Studio render')
  expect((await t.restart()).v.state.links[0].draft?.id).not.toBe(draft.id)
})

it.each(['digest','timing'])('refuses to publish an unverified legacy transfer missing %s after a crash',async missing=>{
  const t=await setup('huggingface')
  const {file}=await t.render()
  const link=t.v.state.links[0]
  link.next=link.draft
  delete link.draft
  link.sequence++
  await t.v.commit()
  const other=Buffer.from(wav)
  other.writeFloatLE(.25,44)
  await writeFile(file,other)
  if(missing==='timing'){
    link.next!.digest=createHash('sha256').update(other).digest('hex')
    await t.v.commit()
  }
  const before=t.store.files.size
  const {run}=await t.restart()
  await expect(run('retry')).rejects.toThrow(/unverified/i)
  expect(t.store.files.size).toBe(before)
  expect((await readFile(file)).equals(other)).toBe(true)
  expect((await t.restart()).v.state.links[0].next).toBeUndefined()
})

it('commits the mix identity and timing in the first durable handoff',async()=>{
  const t=await setup()
  const {send}=await t.render()
  const commit=t.v.commit.bind(t.v)
  const handoffs:boolean[]=[]
  t.v.commit=async()=>{
    const next=t.v.state.links[0].next
    if(next)handoffs.push(!!next.digest&&!!next.timing)
    await commit()
  }
  await send()
  expect(handoffs.length).toBeGreaterThan(0)
  expect(handoffs.every(Boolean)).toBe(true)
})

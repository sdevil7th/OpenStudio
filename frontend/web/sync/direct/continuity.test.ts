import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addTake, blank } from '../../session'
import { Library, type Snapshot } from '../../library'
import { journalKeys } from '../../recordingSeal'
import { Backups, type Grant } from '../folder'
import { Retry } from './transport'
import { cloudHold, cloudWait } from './retry'
import type { MirrorIndex } from '../mirror'
import type { CloudTask } from './client'

const day=86400000
const jobs:WorkerProbe[]=[]
class WorkerProbe {
  terminated=false
  request?:Extract<CloudTask,{mode:'save'}>
  commits=0
  onerror!:()=>void
  onmessageerror!:()=>void
  onmessage!:(event:{data:unknown})=>Promise<void>
  constructor() { jobs.push(this) }
  postMessage(message:WorkerProbe['request']|'committed') {
    if (message==='committed') this.commits++
    else this.request=message
  }
  terminate() { this.terminated=true }
  send(data:unknown) { return this.onmessage({data}) }
}

const auth={provider:'google',id:'test-account'} as const
function fixture() {
  const doc=addTake(blank(),'id','Part',0,16)
  const grant:Grant={project:doc.id,mirror:{base:'initial',space:'test'},latest:1,directory:null,
    key:{} as CryptoKey,direct:{auth,destination:{id:'folder',label:'Studio',owner:'self'},pins:new Map()},
    provider:'google',copies:[],audit:[]}
  const snapshot:Snapshot={doc,media:new Map([['id',[new Float32Array(16)]]])}
  return {grant,snapshot}
}
function gate() {
  let release!:()=>void
  const waiting=new Promise<void>(resolve=>{release=resolve})
  return {release,waiting}
}
function harness() {
  const {grant,snapshot}=fixture()
  const writes:(Grant|undefined)[]=[]
  const persist=vi.fn(async(next?:Grant)=>{writes.push(next)})
  const backups=new Backups(persist)
  return {grant,snapshot,writes,persist,backups}
}
const clock=async (ms=0)=>vi.advanceTimersByTimeAsync(ms)
let doc:EventTarget & {hidden:boolean}
beforeEach(()=>{
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026,10,1))
  jobs.length=0
  doc=Object.assign(new EventTarget(),{hidden:false})
  vi.stubGlobal('window',Object.assign(new EventTarget(),{setTimeout,clearTimeout}))
  vi.stubGlobal('document',doc)
  vi.stubGlobal('navigator',{onLine:true})
  vi.stubGlobal('Worker',WorkerProbe)
})
afterEach(()=>{
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('sends the latest eligible commit during continuous editing and never overlaps workers',async()=>{
  const {grant,snapshot,backups}=harness()
  backups.resume(grant,snapshot,2)
  for (let n=2;n<52;n++) {
    backups.schedule(snapshot,n)
    await clock(1000)
  }
  expect(jobs).toHaveLength(1)
  expect(jobs[0].request?.revision).toBe(31)
  await jobs[0].send({persist:{latest:31}})
  await jobs[0].send({done:true})
  await clock(2500)
  expect(jobs[1].request?.revision).toBe(51)
})

it('reports verified project parts without committing a revision or extending the stall deadline',async()=>{
  const {grant,snapshot,backups,writes}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  const worker=jobs[0]
  const progress=(checked:number,total:number)=>worker.send({activity:true,verifiedParts:{checked,total}})
  await clock(580000)
  await progress(3,27)
  expect(backups.getStatus()).toBe('Syncing 3/27 · verified parts')
  for(const [n,total] of [[2,27],[4,44],[3.5,27],[28,27],[NaN,27]])await progress(n,total)
  expect(backups.getStatus()).toBe('Syncing 3/27 · verified parts')
  await progress(27,27)
  expect(backups.getStatus()).toBe('Syncing · final checks')
  expect(writes).toEqual([])
  expect(worker.commits).toBe(0)
  await clock(20000)
  expect(worker.terminated).toBe(true)
  const queued=backups.getStatus()
  expect(queued).toContain('sync queued')
  await progress(7,27)
  expect(backups.getStatus()).toBe(queued)
})

it('honors Retry-After through edits, pause, visibility, explicit retry, native nudges and restart',async()=>{
  const {grant,snapshot,writes,persist,backups}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  await jobs[0].send({error:'sensitive detail',delay:3600000})
  await clock()
  expect(JSON.stringify(writes)).not.toContain('sensitive detail')
  expect(backups.getStatus()).toBe('sensitive detail')
  const saved=writes[0]!
  expect(cloudWait(saved.hold)).toBe(3600000)
  expect(backups.directInfo()?.retryMs).toBe(3600000)
  const read=vi.fn()
  await expect(backups.readDirect(grant.direct!,read)).rejects.toThrow(/pause/)
  expect(read).not.toHaveBeenCalled()
  backups.schedule(snapshot,3)
  backups.pause(true)
  backups.pause(false)
  backups.retry()
  window.dispatchEvent(new Event('online'))
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(backups.requestSync()).toBe('retry')
  await clock(60000)
  expect(jobs).toHaveLength(1)
  backups.pause(true)
  const reopened=new Backups(persist)
  reopened.resume(saved,snapshot,3)
  await clock(3539999)
  expect(jobs).toHaveLength(1)
  await clock(2) // timeout expiry queues a separate zero-delay worker launch
  expect(jobs).toHaveLength(2)
  expect(jobs[1].request?.revision).toBe(3)
  expect(jobs[1].request?.snapshot).toBe(snapshot)
})

it('holds a revoked account through a simulated week and resumes on a new grant',async()=>{
  const {grant,snapshot,writes,persist,backups}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  await jobs[0].send({error:'Rejected',blocked:true,reconnect:true})
  await clock()
  backups.pause(true)
  const current=new Backups(persist)
  current.resume(writes[0],snapshot,2)
  current.schedule(snapshot,3)
  expect(current.directInfo()?.reconnect).toBe(true)
  expect(current.requestSync()).toBe('done')
  await current.updateDirect({follow:false})
  await clock(7*day)
  expect(jobs).toHaveLength(1)
  const login={...auth,id:'new-login'}
  await current.updateDirect({auth:login})
  await clock()
  expect(jobs[1].request?.grant.direct?.auth).toEqual(login)
  expect(jobs[1].request?.revision).toBe(3)
})

it('waits for a slow pointer transaction on blur, advances the same parent and ignores the retired worker',async()=>{
  const {grant,snapshot,persist,backups}=harness()
  const write=gate()
  persist.mockImplementationOnce(()=>write.waiting)
  backups.resume(grant,snapshot,2)
  await clock(500)
  const saving=jobs[0].send({persist:{latest:2,mirror:{space:'test',base:'next'}}})
  backups.pause(true)
  backups.schedule(snapshot,3)
  backups.pause(false)
  await clock(10000)
  expect(jobs).toHaveLength(1)
  expect(backups.requestSync()).toBe('retry')
  write.release()
  await saving
  await clock()
  expect(jobs[0].commits).toBe(0)
  expect(jobs[1].request?.grant.mirror?.base).toBe('next')
  expect(jobs[1].request?.revision).toBe(3)
  await jobs[0].send({error:'late reply',blocked:true})
  expect(jobs[1].terminated).toBe(false)
  await jobs[1].send({persist:{latest:3}})
  expect(jobs[1].commits).toBe(1)
  await jobs[1].send({done:true})
  expect(backups.requestSync()).toBe('done')
})

it('holds uploads during conflict resolution and keeps a concurrent local edit on its original branch',async()=>{
  const {grant,snapshot,backups,persist}=harness()
  backups.resume(grant,snapshot,1)
  const remote=gate()
  const resolution=backups.resolveBranches('test','initial',async()=>{
    await remote.waiting
    return {id:'winner',index:{space:'test',rows:[{id:'winner'}]} as MirrorIndex}
  })
  backups.schedule(snapshot,2)
  expect(backups.requestSync()).toBe('retry')
  await clock(6000)
  expect(jobs).toHaveLength(0)
  remote.release()
  await expect(resolution).rejects.toThrow('The folder changed')
  await clock()
  expect(persist).not.toHaveBeenCalled()
  expect(jobs[0].request?.grant.mirror?.base).toBe('initial')
  expect(jobs[0].request?.revision).toBe(2)
})

it('a hidden editor runs a single delegated upload only when idle, online and still on the same project',async()=>{
  const {grant,snapshot,backups}=harness()
  expect(backups.requestSync()).toBe('inactive')
  doc.hidden=true
  backups.resume(grant,snapshot,2)
  backups.pause(true)
  expect(backups.requestSync()).toBe('retry')
  await clock(6000)
  backups.pause(false)
  vi.stubGlobal('navigator',{onLine:false})
  expect(backups.requestSync()).toBe('retry')
  await clock(6000)
  expect(jobs).toHaveLength(0)
  vi.stubGlobal('navigator',{onLine:true})
  expect(backups.requestSync()).toBe('retry')
  await clock()
  expect(jobs).toHaveLength(1)
  expect(jobs[0].request?.scheduled).toBe(true)
  await jobs[0].send({persist:{latest:2}})
  await jobs[0].send({done:true})
  await clock(day)
  expect(jobs).toHaveLength(1)
  backups.schedule({doc:blank(),media:new Map()},3)
  expect(backups.requestSync()).toBe('inactive')
  await clock(day)
  expect(jobs).toHaveLength(1)
})

it('never commits a pending upload after a failed pointer write or retries in a tight loop',async()=>{
  const {grant,snapshot,persist,backups}=harness()
  persist.mockRejectedValueOnce(Error('Full'))
  backups.resume(grant,snapshot,2)
  await clock(500)
  await jobs[0].send({persist:{latest:2}})
  await clock(30000)
  expect(jobs[0].commits).toBe(0)
  expect(jobs).toHaveLength(1)
  expect(backups.directInfo()?.pending).toBe(true)
})

it('rechecks after suspension without resurrecting a disconnected enrollment',async()=>{
  const {grant,snapshot,backups,persist}=harness()
  grant.enroll={auth,cleanup:false}
  delete grant.direct
  delete grant.mirror
  const delayed=gate()
  persist.mockImplementationOnce(()=>delayed.waiting)
  backups.resume(grant,snapshot,2)
  await clock(500)
  const saving=jobs[0].send({persist:{enroll:{...grant.enroll,reserved:{id:'reserved'}}}})
  const disconnected=backups.disconnect()
  await clock()
  expect(persist).toHaveBeenCalledTimes(1)
  delayed.release()
  await Promise.all([saving,disconnected])
  await clock(2*day)
  expect(persist.mock.calls.map(([item])=>item?.enroll?.reserved?.id)).toEqual(['reserved',undefined])
  expect(backups.queued()).toBeUndefined()
  expect(backups.requestSync()).toBe('inactive')
  expect(jobs).toHaveLength(1)
})

it('bounds wait metadata and rejects a clock rollback exceeding the retry budget',()=>{
  const now=Date.now()
  expect(cloudWait(cloudHold({delay:1}))).toBe(3000)
  expect(cloudWait(cloudHold({delay:NaN}))).toBe(60000)
  expect(cloudWait(cloudHold({delay:Infinity}))).toBe(60000)
  expect(cloudWait(cloudHold({delay:3*day}))).toBe(day)
  expect(cloudWait(cloudHold({delay:60000}),now-day)).toBe(Infinity)
  expect(cloudWait(cloudHold({delay:60000}),now+day)).toBe(0)
})

// Model strict IndexedDB transaction completion without any API credentials.
// The library's real scheduling, audio validation and worker protocol run here.
function background() {
  const {grant,snapshot}=fixture()
  const values=new Map<string,unknown>([['head',{doc:snapshot.doc,revision:2}],['folder',grant]])
  const deferred=gate()
  let hold=false
  function result(value:unknown) {
    const req={result:value,onsuccess:()=>{}}
    queueMicrotask(()=>req.onsuccess())
    return req
  }
  const close=vi.fn()
  const transaction=vi.fn(()=>{
    const tx={oncomplete:()=>{},objectStore:()=>({
      get:(key:string)=>result(values.get(key)),count:()=>result(0),
      getKey:(key:string)=>result(values.has(key)?key:undefined),
      getAllKeys:()=>result([...snapshot.media.keys()]),
      getAll:(key?:string)=>result(key===undefined?[...snapshot.media.values()]:values.has(key)?[values.get(key)]:[]),
      put:async(data:unknown,key:string)=>{
        if (hold) await deferred.waiting
        values.set(key,data)
        queueMicrotask(()=>tx.oncomplete())
      },
    })}
    return tx
  })
  const lib=Reflect.construct(Library,[{transaction,close},true]) as Library
  return {values,lib,close,grant,snapshot,delay:()=>{hold=true},release:deferred.release}
}

it.each(['offline','throttled','revoked'])('opens the local workspace during %s startup and honors the next retry boundary',async reason=>{
  const {lib,grant,values,snapshot}=background()
  vi.spyOn(lib,'versions').mockResolvedValue([])
  grant.follow=true
  grant.latest=2
  const disconnected=reason==='offline'
  if (disconnected) vi.stubGlobal('navigator',{onLine:false})
  const load=lib.load()
  await clock()
  if (!disconnected) {
    expect(jobs[0].request?.mode).toBe('advance')
    const revoked=reason==='revoked'
    await jobs[0].send({error:'No access',blocked:revoked,reconnect:revoked,delay:3600000})
  }
  expect((await load).doc.id).toBe(snapshot.doc.id)
  await clock(3599999)
  expect(jobs).toHaveLength(disconnected ? 0 : 1)
  if (disconnected) {
    vi.stubGlobal('navigator',{onLine:true})
    window.dispatchEvent(new Event('online'))
    await clock(500)
    expect(jobs[0].request?.mode).toBe('save')
  } else {
    expect((values.get('folder') as Grant).hold?.kind).toBe(reason==='revoked'?'access':'wait')
    await clock(2)
    expect(jobs).toHaveLength(reason==='revoked'?1:2)
  }
})

it.each(journalKeys)('a present empty %s blocks scheduled sync without posting the project',async key=>{
  const {values,lib,close}=background()
  values.set(key,undefined)
  expect(await lib.flushCloud(new AbortController().signal)).toBe('retry')
  expect(values.has(key)).toBe(true)
  expect(close).toHaveBeenCalledOnce()
  expect(jobs).toHaveLength(0)
})

it.each(['no grant','empty enrollment','active draft','wrong project','cooldown','revoked','aborted'])(
  'closes the background workspace on %s and never opens a network worker',async reason=>{
    const {values,lib,close,grant,snapshot}=background()
    const abort=new AbortController()
    if (reason==='no grant') values.delete('folder')
    if (reason==='wrong project') grant.project='other'
    if (reason==='empty enrollment') {
      grant.enroll={auth,cleanup:false}
      delete grant.direct
      snapshot.doc.tracks=[]
    }
    if (reason==='active draft') values.set('draft',{})
    if (reason==='cooldown') grant.hold=cloudHold({delay:120000})
    if (reason==='revoked') grant.hold=cloudHold({blocked:true,reconnect:true})
    if (reason==='aborted') abort.abort()
    expect(await lib.flushCloud(abort.signal)).toBe(
      reason==='no grant' || reason==='wrong project' ? 'inactive' :
      reason==='empty enrollment' || reason==='revoked' ? 'done' : 'retry')
    expect(jobs).toHaveLength(0)
    expect(close).toHaveBeenCalledTimes(1)
  })

it('ignores verified save progress in a scheduled job until explicit completion',async()=>{
  const {lib,close}=background()
  const task=lib.flushCloud(new AbortController().signal)
  await clock()
  expect(jobs[0].request?.scheduled).toBe(true)
  await jobs[0].send({activity:true,verifiedParts:{checked:2,total:3}})
  expect(jobs[0].commits).toBe(0)
  expect(close).not.toHaveBeenCalled()
  await jobs[0].send({done:true})
  expect(await task).toBe('done')
  expect(close).toHaveBeenCalledTimes(1)
})

it('saves provider delay from an interrupted schedule for the next foreground launch',async()=>{
  const {lib,values,close}=background()
  const task=lib.flushCloud(new AbortController().signal)
  await clock()
  await jobs[0].send({error:'throttle',delay:30000})
  expect(await task).toBe('retry')
  expect(cloudWait((values.get('folder') as Grant).hold)).toBe(30000)
  expect(close).toHaveBeenCalledTimes(1)
  expect(jobs[0].terminated).toBe(true)
})

it('lets a scheduled pointer write finish before relinquishing the workspace on foreground launch',async()=>{
  const {lib,delay,release,values,close}=background()
  const abort=new AbortController()
  delay()
  const task=lib.flushCloud(abort.signal)
  await clock()
  const pending=jobs[0].send({persist:{latest:2}})
  abort.abort()
  await clock()
  expect(close).not.toHaveBeenCalled()
  release()
  await pending
  expect(await task).toBe('retry')
  expect((values.get('folder') as Grant).latest).toBe(2)
  expect(jobs[0].commits).toBe(0)
  expect(close).toHaveBeenCalledTimes(1)
})

it.each(['onerror','onmessageerror'] as const)('keeps a worker %s cooldown across edits, visibility and restart',async failure=>{
  const {grant,snapshot,writes,persist,backups}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  jobs[0][failure]()
  await clock()
  expect(jobs[0].terminated).toBe(true)
  expect(writes[0]?.hold).toEqual({kind:'wait',until:Date.now()+60000})
  backups.schedule(snapshot,3)
  backups.retry()
  window.dispatchEvent(new Event('online'))
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  await jobs[0].send({persist:{latest:999}})
  await clock(59999)
  expect(jobs).toHaveLength(1)
  await clock(2)
  expect(jobs[1].request).toMatchObject({revision:3,grant:{latest:1}})
  jobs[1][failure]()
  await clock()
  expect(writes[1]?.hold).toEqual({kind:'wait',until:Date.now()+60000})
  backups.pause(true)
  const reopened=new Backups(persist)
  reopened.resume(writes[1],snapshot,4)
  reopened.retry()
  await clock(59999)
  expect(jobs).toHaveLength(2)
  await clock(2)
  expect(jobs[2].request).toMatchObject({revision:4,grant:{latest:1}})
})

it.each(['create','post'] as const)('persists the wait when a direct worker cannot %s',async failure=>{
  const {grant,snapshot,writes,backups}=harness()
  const reject=()=>{throw Error('private worker details')}
  if (failure==='create') vi.stubGlobal('Worker',class { constructor(){reject()} })
  else vi.stubGlobal('Worker',class extends WorkerProbe { postMessage=reject })
  backups.resume(grant,snapshot,2)
  await clock(500)
  expect(writes[0]?.hold).toEqual({kind:'wait',until:Date.now()+60000})
  expect(JSON.stringify(writes)).not.toContain('private worker details')
  expect(backups.requestSync()).toBe('retry')
  vi.stubGlobal('Worker',WorkerProbe)
  backups.retry()
  await clock(59999)
  expect(jobs.some(j=>!j.terminated)).toBe(false)
  await clock(2)
  expect(jobs.at(-1)?.request?.revision).toBe(2)
})

it('retires a stalled save and retries the newest durable revision without accepting late replies',async()=>{
  const {grant,snapshot,backups,writes}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  await jobs[0].send({persist:{mirror:{space:'test',base:'durable'}}})
  await clock(590000)
  await jobs[0].send({activity:true})
  await clock(590000)
  backups.schedule(snapshot,3)
  expect(jobs[0].terminated).toBe(false)
  expect(writes).toHaveLength(1)
  await clock(10000)
  expect(jobs[0].terminated).toBe(true)
  expect(writes[1]?.hold).toEqual({kind:'wait',until:Date.now()+60000})
  await jobs[0].send({persist:{latest:999}})
  await jobs[0].send({done:true})
  backups.retry()
  await clock(59999)
  expect(jobs).toHaveLength(1)
  await clock(2)
  expect(jobs[1].request).toMatchObject({revision:3,grant:{latest:1,mirror:{base:'durable'}}})
  backups.pause(true)
  await clock(day)
  expect(writes).toHaveLength(2)
})

it('serializes a timeout behind a slow journal checkpoint before reopening the worker',async()=>{
  const {grant,snapshot,persist,backups,writes}=harness()
  const blocked=gate()
  persist.mockImplementationOnce(async()=>blocked.waiting)
  backups.resume(grant,snapshot,2)
  await clock(500)
  const pending=jobs[0].send({persist:{latest:2}})
  await clock(610000)
  backups.schedule(snapshot,3)
  expect(jobs[0].terminated).toBe(true)
  expect(writes).toHaveLength(0)
  blocked.release()
  await pending
  await clock(0)
  expect(jobs[0].commits).toBe(0)
  expect(writes[0]).toMatchObject({latest:2,hold:{kind:'wait'}})
  await clock(50001)
  expect(jobs[1].request).toMatchObject({revision:3,grant:{latest:2}})
})

it.each(['google','huggingface'] as const)('gates an incoming desktop mix on a single verified %s head', async provider=>{
  const {grant,snapshot,backups}=harness()
  const project=snapshot.doc.id
  grant.provider=provider
  grant.direct!.auth={...auth,provider}
  expect(backups.desktopDestination(project)).toBeUndefined()
  backups.resume(grant,snapshot,2)
  expect(()=>backups.desktopDestination(project)).toThrow()
  await clock(500)
  await jobs[0].send({persist:{latest:2,mirror:{space:'test',base:'new'}}})
  const index:MirrorIndex={space:'test',project,incomplete:0,used:100,
    rows:[{id:'new',saved:1,title:'Mixed',bytes:4,head:true}]}
  await jobs[0].send({done:true,index})
  expect(backups.desktopDestination(project)).toContain('new')
  expect(()=>backups.desktopDestination('other')).toThrow()
  index.rows[0].id='newer'
  expect(()=>backups.desktopDestination(project)).toThrow(/versions/)
  index.rows.push({...index.rows[0],id:'new'})
  expect(()=>backups.desktopDestination(project)).toThrow(/versions/)
  index.rows[0].head=false
  backups.schedule(snapshot,3)
  expect(()=>backups.desktopDestination(project)).toThrow()
})

it('does not replace an offline song with an unsent revision or interrupt its retry path',async()=>{
  const {grant,snapshot,backups,persist}=harness()
  backups.resume(grant,snapshot,2)
  const write=vi.fn(async()=>{})
  await expect(backups.replaceWorkspace({doc:blank(true),media:new Map()},3,{},write)).rejects.toThrow(/waiting for backup/)
  expect(write).not.toHaveBeenCalled()
  expect(persist).not.toHaveBeenCalled()
  expect(backups.directInfo()?.pending).toBe(true)
  await clock(500)
  expect(jobs.at(-1)?.request?.revision).toBe(2)
})

it('applies the incoming revision only after a durable switch and rejects wrong project grants',async()=>{
  const {grant,snapshot,backups}=harness()
  const write=vi.fn(async()=>{})
  await expect(backups.replaceWorkspace({doc:blank(true),media:new Map()},8,{connection:grant},write))
    .rejects.toThrow(/does not match/)
  expect(write).not.toHaveBeenCalled()
  const checkpoint=gate()
  const commit=vi.fn(async()=>checkpoint.waiting)
  const switching=backups.replaceWorkspace(snapshot,8,{connection:grant},commit)
  await clock()
  expect(backups.directInfo()).toBeUndefined()
  expect(backups.requestSync()).toBe('retry')
  expect(commit).toHaveBeenCalledWith({...grant,latest:8})
  checkpoint.release()
  await switching
  expect(backups.directInfo()?.pending).toBe(false)
  expect(backups.directInfo()?.mirror.base).toBe(grant.mirror?.base)
  expect(backups.requestSync()).toBe('done')
})

it('keeps an existing folder connected when saving the replacement fails',async()=>{
  const {grant,snapshot,backups,persist}=harness()
  const directory={name:'Fixture'} as FileSystemDirectoryHandle
  backups.resume({...grant,direct:undefined,directory},snapshot,1)
  const failure=new DOMException('No space','QuotaExceededError')
  await expect(backups.replaceWorkspace({doc:blank(),media:new Map()},2,{},async()=>{throw failure})).rejects.toBe(failure)
  expect(persist).not.toHaveBeenCalled()
  expect(backups.mirrorInfo()?.where.directory).toBe(directory)
  expect(backups.mirrorInfo()?.base).toBe(grant.mirror?.base)
  expect(backups.mirrorInfo()?.pending).toBe(false)
})

it('shows only the matching upload receipt and never treats an index check as an upload',async()=>{
  const {grant,snapshot,backups}=harness()
  const project=grant.project
  const at=Date.now()-500
  grant.uploaded={base:'initial',revision:1,at}
  backups.resume(grant,snapshot,1)
  expect(backups.disclosure('other')).toBeUndefined()
  expect(backups.disclosure(project)).toMatchObject({uploaded:at,checked:undefined,recovery:expect.stringMatching(/unknown/)})
  await clock(500)
  const row={id:'other-version',head:true,bytes:1,title:'private name',saved:at}
  const index:MirrorIndex={space:'test',project,rows:[row],incomplete:0,used:1}
  await jobs[0].send({done:true,index})
  expect(backups.disclosure(project)).toMatchObject({uploaded:at,checked:Date.now(),remote:'New remote version available',remoteSaved:at})
  expect(JSON.stringify(backups.disclosure(project))).not.toMatch(/private name|other-version|test-account|initial|self/)
  backups.schedule(snapshot,2)
  expect(backups.disclosure(project)).toMatchObject({uploaded:undefined,state:'Waiting for upload'})
  await clock(2500)
  await jobs[1].send({done:true,index:{...index,rows:[row,{...row,id:'initial'}]}})
  expect(backups.disclosure(project)?.remote).toMatch(/Choose between/)
  backups.schedule({doc:blank(),media:new Map()},3)
  expect(backups.disclosure(project)).toBeUndefined()
})

it('explains first upload, folder exclusivity and retry deadlines without revealing credentials',()=>{
  const {grant,snapshot}=fixture()
  const show=(extra:Partial<Grant>)=>{
    const {backups}=harness()
    backups.resume({...grant,...extra},snapshot,2)
    return backups.disclosure(grant.project)!
  }
  const queued=show({direct:undefined,mirror:undefined,enroll:{auth,cleanup:false}})
  expect(queued).toMatchObject({connection:'Google Drive',recovery:'Library recovery code',action:expect.stringMatching(/first upload/)})
  expect(queued.switchHelp).toMatch(/stop syncing/)
  const folder=show({direct:undefined,mirror:undefined,directory:'secret-folder-id'})
  expect(folder.switchHelp).toMatch(/disconnect the folder/)
  expect(JSON.stringify(folder)).not.toContain('secret-folder-id')
  const deadline=Date.now()+45000
  const linked=show({recoveryKind:'project',direct:{...grant.direct!,auth:{provider:'huggingface',id:'hidden'}},hold:{kind:'wait',until:deadline}})
  expect(linked).toMatchObject({connection:'Hugging Face',recovery:'Project recovery code',retryAt:deadline})
  expect(show({hold:{kind:'access'}}).action).toMatch(/reconnect the original account/)
  expect(show({hold:{kind:'review'}}).action).toMatch(/Retry/)
})

it('retires the previous scan when an upload commits but the final index check fails',async()=>{
  const {grant,snapshot,backups}=harness()
  const project=grant.project
  backups.resume(grant,snapshot,1)
  await clock(500)
  const row={id:'initial',head:true,bytes:1,title:'older',saved:Date.now()}
  await jobs[0].send({done:true,index:{space:'test',project,rows:[row],incomplete:0,used:1}})
  expect(backups.directInfo()?.index?.rows[0].id).toBe('initial')
  backups.schedule(snapshot,2)
  await clock(2500)
  await jobs[1].send({persist:{latest:2,mirror:{space:'test',base:'next'},uploaded:{base:'next',revision:2,at:Date.now()}}})
  expect(backups.disclosure(project)).toMatchObject({uploaded:Date.now(),remote:undefined})
  await jobs[1].send({error:'Interrupted',delay:60000})
  expect(backups.disclosure(project)?.remote).toBeUndefined()
  expect(backups.directInfo()?.index).toBeUndefined()
})

it('keeps the manual recovery key and destination across first upload access loss and rejects stale renewals',async()=>{
  const authStore=await import('./auth')
  const login={auth,owner:'self',generation:'one',ticket:undefined}
  const lookup=vi.spyOn(authStore,'account').mockResolvedValue(login)
  try {
    const {backups,snapshot,writes,grant,persist}=harness()
    backups.resume(undefined,snapshot,1)
    const saving=gate()
    persist.mockImplementationOnce(async value=>{writes.push(value);await saving.waiting})
    const starting=backups.beginDirect(snapshot,auth,grant.key,true,true)
    await clock()
    const edited={...snapshot,doc:{...snapshot.doc,name:'Edited during setup'}}
    backups.schedule(edited,2)
    saving.release()
    await starting
    expect(writes[0]?.enroll?.owner).toBe('self')
    expect(backups.disclosure(snapshot.doc.id)?.recovery).toBe('Project recovery code')
    await clock(1)
    expect(jobs[0].request?.snapshot).toBe(edited)
    expect(jobs[0].request?.revision).toBe(2)
    const reserved=grant.direct!.destination
    await jobs[0].send({persist:{enroll:{...writes[0]?.enroll,reserved}}})
    await jobs[0].send({error:'Expired',blocked:true,reconnect:true})
    await clock(1)
    backups.pause(true)
    const reopened=new Backups(persist)
    reopened.resume(writes.at(-1),edited,2)
    const setup=reopened.pendingSetup()!
    expect(setup.reconnect).toBe(true)
    expect(reopened.disclosure(snapshot.doc.id)?.action).toMatch(/reconnect the original/)
    const next={...auth,id:'next'}
    lookup.mockResolvedValue({...login,auth:next,owner:'other'})
    await expect(reopened.renewSetup(setup.step,next,'one')).rejects.toThrow(/original/)
    lookup.mockResolvedValue({...login,auth:next,generation:'two'})
    await expect(reopened.renewSetup(setup.step,next,'one')).rejects.toThrow(/original/)
    await expect(reopened.renewSetup({...setup.step},next,'two')).rejects.toThrow(/changed/)
    await clock(1)
    expect(jobs).toHaveLength(1)
    await reopened.renewSetup(setup.step,next,'two')
    await clock(1)
    const saved=jobs[1].request?.grant
    expect(saved?.key).toBe(grant.key)
    expect(saved?.enroll).toEqual({...setup.step,auth:next,reserved})
    expect(saved?.hold).toBeUndefined()
  } finally { lookup.mockRestore() }
})

it.each([2, -2, -48])('keeps the running provider delay through a %i hour clock jump',async hours=>{
  const {grant,snapshot,backups}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  await jobs[0].send({error:'Retry later',delay:60000})
  await clock()
  vi.setSystemTime(Date.now()+hours*60*60*1000)
  backups.schedule(snapshot,3)
  backups.retry()
  doc.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('online'))
  expect(backups.requestSync()).toBe('retry')
  expect(backups.disclosure(grant.project)?.retryAt).toBe(Date.now()+60000)
  expect(backups.getStatus()).toContain('sync queued')
  await clock(59999)
  expect(jobs).toHaveLength(1)
  await clock(3)
  expect(jobs).toHaveLength(2)
  expect(jobs[1].request?.revision).toBe(3)
})

it('persists a manual history pause without replaying the read or sending it to another link',async()=>{
  const {grant,snapshot,writes,backups}=harness()
  backups.resume(grant,snapshot,2)
  const read=vi.fn(async()=>{
    await clock(92000)
    expect(jobs).toHaveLength(0)
    throw new Retry('sensitive detail',9000)
  })
  await expect(backups.readDirect(grant.direct!,read)).rejects.toThrow('sensitive detail')
  expect(cloudWait(writes[0]?.hold)).toBe(9000)
  expect(JSON.stringify(writes)).not.toContain('sensitive detail')
  await expect(backups.readDirect(grant.direct!,read)).rejects.toThrow(/pause/)
  backups.pause(true)
  await clock(9001)
  expect(read).toHaveBeenCalledTimes(1)
  await expect(backups.readDirect({...grant.direct!},read)).rejects.toThrow(/changed/)
  expect(await backups.readDirect(grant.direct!,async()=>42)).toBe(42)
})

it('rejects comparison during a background transfer',async()=>{
  const {grant,snapshot,backups}=harness()
  backups.resume(grant,snapshot,2)
  await clock(500)
  expect(jobs).toHaveLength(1)
  const read=vi.fn()
  await expect(backups.readDirect(grant.direct!,read)).rejects.toThrow(/changed/)
  expect(read).not.toHaveBeenCalled()
})

it('holds a failed branch publication without replaying the choice',async()=>{
  const {grant,snapshot,writes,backups}=harness()
  backups.resume(grant,snapshot,1)
  const publish=vi.fn(async()=>{throw new Retry('busy',30000)})
  await expect(backups.resolveBranches('test','initial',publish)).rejects.toThrow('busy')
  expect(cloudWait(writes[0]?.hold)).toBe(30000)
  await clock(29000)
  expect(jobs).toHaveLength(0)
  expect(publish).toHaveBeenCalledTimes(1)
})

it.each(['startup','edit','delegated'] as const)('keeps %s local if connectivity drops after scheduling',async phase=>{
  const {grant,snapshot,writes,backups}=harness()
  doc.hidden=phase==='delegated'
  backups.resume(grant,snapshot,2)
  if(phase==='delegated')expect(backups.requestSync()).toBe('retry')
  if(phase==='edit')backups.schedule(snapshot,3)
  vi.stubGlobal('navigator',{onLine:false})
  await clock(3000)
  expect(jobs).toHaveLength(0)
  expect(writes).toHaveLength(0)
  backups.schedule(snapshot,4)
  vi.stubGlobal('navigator',{onLine:true})
  window.dispatchEvent(new Event('online'))
  if(doc.hidden){
    await clock(500)
    expect(jobs).toHaveLength(0)
    expect(backups.requestSync()).toBe('retry')
  }
  await clock(500)
  expect(jobs).toHaveLength(1)
  expect(jobs[0].request?.revision).toBe(4)
})

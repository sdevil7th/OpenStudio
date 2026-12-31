import type {Snapshot} from '../library'
import {PROJECT_LIMIT,storageBytes,uid,validate} from '../session'
import type {Span} from '../stream/range'
import {plan,renderName,type RenderOptions} from '../render/plan'
import {crc32,storedZip} from '../stream/containers'

const stores=['jobs','sources','files']
const margin=32*1024*1024
// Bump before changing sample math or file boundaries. Never splice audio
// prepared under two incompatible engines into the same ZIP.
export const revision=2
export interface Job {
  id:string; name:string; created:number; format:RenderOptions; range?:Span
  revision:number; names:string[]; bytes:number; input:number; completed:number; written:number
  damaged?:boolean; damagedKey?:IDBValidKey; batch:boolean; gain?:number; writer?:string; updated?:number
}
interface Print {size:number;crc:number;gain:number;planCheck:number}

// Detect accidental changes to a job even when two render plans have the same
// byte count (for example, moving the range or toggling dither). The input
// record and every completed file have their own copy of the original check.
function planCheck(job:Job) {
  const fields=[job.revision,job.id,job.name,job.range,job.format,job.batch,job.names,job.bytes]
  return crc32(new TextEncoder().encode(JSON.stringify(fields)))
}
const block=1024*1024

function request<T>(r:IDBRequest<T>) {
  return new Promise<T>((resolve,reject)=>{
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
}
export async function openQueue() {
  const r=indexedDB.open('openstudio-local-renders',1)
  r.onupgradeneeded=()=>{for(const name of stores) r.result.createObjectStore(name)}
  const db=await request(r)
  db.onversionchange=()=>db.close()
  return db
}
async function transaction<T>(db:IDBDatabase,run:(tx:IDBTransaction)=>Promise<T>) {
  const tx=db.transaction(stores,'readwrite')
  const finish=new Promise<void>((resolve,reject)=>{
    tx.oncomplete=()=>resolve()
    tx.onabort=()=>reject(tx.error??Error('Queue write interrupted.'))
  })
  // All awaits inside run are IndexedDB operations on this transaction.
  try {
    const value=await run(tx)
    await finish
    return value
  } catch(error){
    try{tx.abort()}catch{ /* transaction already closed */ }
    await finish.catch(()=>{})
    throw error
  }
}
export async function jobs(db:IDBDatabase):Promise<Job[]> {
  return headersFrom(db.transaction('jobs').objectStore('jobs'))
}

async function headersFrom(store:IDBObjectStore):Promise<Job[]> {
  const [items,keys]:[Job[],IDBValidKey[]]=await Promise.all([request(store.getAll()),request(store.getAllKeys())])
  return items.map((job,index)=>{
    const codec=job?.format?.codec
    const suffix=codec==='flac'?'.flac':codec==='aiff'?'.aiff':'.wav'
    if(job && job.id===keys[index] && typeof job.id==='string' && job.id.length>0 && job.format &&
      job.damaged===undefined && job.damagedKey===undefined &&
      [undefined,'wav','flac','aiff'].includes(job.format.codec) && Array.isArray(job.names) &&
      job.names.length && job.names.length<=512 && new Set(job.names).size===job.names.length &&
      Array.from(job.names).every(name=>typeof name==='string' && name.endsWith(suffix) && /^[a-zA-Z0-9 _-]+\.(wav|flac|aiff)$/.test(name)) &&
      typeof job.name==='string' && job.name.endsWith(job.batch?'.zip':suffix) && Number.isSafeInteger(job.created) &&
      typeof job.batch==='boolean' && (job.batch || job.names.length===1) &&
      Number.isSafeInteger(job.completed) && job.completed>=0 && job.completed<=job.names.length &&
      Number.isSafeInteger(job.written) && job.written>=0 && Number.isSafeInteger(job.bytes) &&
      job.written<=job.bytes && job.bytes<=PROJECT_LIMIT && Number.isSafeInteger(job.input) && job.input>=0 && job.input<=PROJECT_LIMIT)
      return job
    return {id:'',damaged:true,damagedKey:keys[index],name:'Damaged render entry',created:0,format:{source:'master',depth:16,channels:2},
      revision:0,names:[],bytes:0,written:0,input:0,batch:false,completed:0} satisfies Job
  }).sort((a,b)=>a.created-b.created)
}

export function reservedBytes(job:Job) {
  return job.completed===job.names.length?job.written:job.input+job.bytes
}

export function checkCapacity(items:Job[],next:Job,space?:StorageEstimate) {
  const reserved=items.reduce((bytes,j)=>bytes+reservedBytes(j),0)
  const remaining=items.reduce((bytes,j)=>bytes+(j.completed===j.names.length?0:j.bytes-j.written),0)
  if(items.length>=4 || reserved+next.input+next.bytes>PROJECT_LIMIT)
    throw Error('The local queue holds four jobs and 1 GiB including project copies. Save and remove a job or shorten the render.')
  if(space?.quota!==undefined && space.usage!==undefined &&
    space.quota-space.usage<margin+remaining+next.input+next.bytes)
    throw Error('Too little local space for this render. Save and remove a job or free storage.')
}

// Do not open a write transaction until this advisory check has settled.
// A late estimate after the timeout cannot enqueue a duplicate on retry.
async function queueSpace() {
  if (!navigator.storage?.estimate) return
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    return await Promise.race([
      navigator.storage.estimate().catch(()=>undefined),
      new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Storage check timed out. Nothing was queued. Try again or save this mix directly.')),5000)
      }),
    ])
  } finally {clearTimeout(timer)}
}

export async function enqueue(db:IDBDatabase,state:Snapshot,range:Span|undefined,format:RenderOptions) {
  const {doc,media}=state
  validate(doc,media)
  const {items,bytes,batch}=plan(doc,range,format)
  const job:Job={id:uid(),revision,created:Date.now(),name:renderName(doc,format,range),
    batch,names:items.map(i=>i.name),bytes,input:storageBytes(media),completed:0,written:0,range,format}
  const space=await queueSpace()
  await transaction(db,async tx=>{
    const headers=tx.objectStore('jobs')
    const list=await headersFrom(headers)
    if(list.some(j=>j.damaged)) throw Error('Remove damaged jobs before adding more.')
    checkCapacity(list,job,space)
    headers.add(job,job.id)
    tx.objectStore('sources').add({doc,media,planCheck:planCheck(job)},job.id)
  })
  return job
}

// Reclaim pages that never reached a checkpoint. Other tabs may have taken
// ownership since cancellation, so cleanup must recheck the current owner.
export async function reclaim(db:IDBDatabase,writer?:string) {
  await transaction(db,async tx=>{
    const headers=tx.objectStore('jobs')
    const items=await headersFrom(headers)
    for(const job of items) {
      if(job.damaged || job.completed>=job.names.length || typeof job.writer!=='string' || (writer===undefined ? (job.updated??0)>Date.now()-180000 : job.writer!==writer)) continue
      const prefix=[job.id,job.completed]
      tx.objectStore('files').delete(IDBKeyRange.bound([...prefix,0],[...prefix,Number.MAX_SAFE_INTEGER]))
      delete job.writer
      delete job.updated
      headers.put(job,job.id)
    }
  })
}

export async function discard(db:IDBDatabase,job:Job) {
  await transaction(db,async tx=>{
    // IndexedDB distinguishes "x" from ["x"]. Never stringify a malformed
    // record's key or use its untrusted value as another job's file prefix.
    const store=tx.objectStore('jobs')
    const id=job.damaged ? job.damagedKey : job.id
    if(id===undefined) throw Error('Unknown render entry.')
    if(job.damaged && !(await headersFrom(store)).some(row=>
      row.damagedKey!==undefined && indexedDB.cmp(row.damagedKey,id)===0))
      throw Error('Queue changed. Reopen the queue and try again.')
    store.delete(id)
    if(typeof id!=='string') return
    tx.objectStore('sources').delete(id)
    tx.objectStore('files').delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]))
  })
}

export async function loadSource(db:IDBDatabase,job:Job):Promise<Snapshot> {
  if(job.revision!==revision) throw Error('This job uses a different renderer. Queue a new copy.')
  const state:(Snapshot & {planCheck:number})|undefined=await request(db.transaction('sources').objectStore('sources').get(job.id))
  if(!state) throw Error('The local project copy is missing. Queue a new render.')
  validate(state.doc,state.media)
  const expected=plan(state.doc,job.range,job.format)
  if(state.planCheck!==planCheck(job) || (!job.completed && job.gain!==undefined) ||
    (job.completed && job.format.normalizeDb===undefined && job.gain!==1) ||
    expected.bytes!==job.bytes || expected.batch!==job.batch || expected.items.length!==job.names.length ||
    expected.items.some((item,i)=>item.name!==job.names[i]) || job.completed<0 || job.completed>=job.names.length ||
    !Number.isSafeInteger(job.completed) || (job.completed>0 && (!Number.isFinite(job.gain) || (job.gain??0)<=0)))
    throw Error('The saved render plan changed. Queue a new copy.')
  return state
}

// Some WebKit profiles cannot put a Blob in IndexedDB. Stage 1 MiB
// ArrayBuffers out of view. Only the final transaction publishes the file
// and advances the prefix. A retry first clears any abandoned pages.
export async function checkpoint(db:IDBDatabase,job:Job,index:number,blob:Blob,crc:number,gain:number,
                                 writer:string,heartbeat:()=>void) {
  if(!blob.size || blob.size>job.bytes || !Number.isFinite(gain) || gain<=0)
    throw Error('Invalid encoded file.')
  for(let at=0;at<blob.size;at+=block) {
    const data=await blob.slice(at,at+block).arrayBuffer()
    await transaction(db,async tx=>{
      const row:Job|undefined=await request(tx.objectStore('jobs').get(job.id))
      if(!row || row.completed!==index || row.revision!==revision || row.written+blob.size>row.bytes ||
         (!at && planCheck(row)!==planCheck(job)) ||
         (at>0 && row.writer!==writer))
        throw Error('Queue changed while writing a file.')
      const files=tx.objectStore('files')
      if(!at) {
        // Claim this index and clear its old staging in the same transaction.
        // A retiring worker can never publish pages written by its successor.
        files.delete(IDBKeyRange.bound([row.id,index,0],[row.id,index,Number.MAX_SAFE_INTEGER]))
      }
      tx.objectStore('jobs').put({...row,writer,updated:Date.now()},row.id)
      files.add(data,[row.id,index,at])
    })
    heartbeat()
  }
  const next=await transaction(db,async tx=>{
    const headers=tx.objectStore('jobs')
    const row:Job|undefined=await request(headers.get(job.id))
    if(!row || row.writer!==writer || row.completed!==index || index>=row.names.length || row.revision!==revision ||
       planCheck(row)!==planCheck(job) ||
       (index>0 && row.gain!==gain) || !Number.isFinite(gain) || gain<=0 ||
       !blob.size || row.written+blob.size>row.bytes) throw Error('The render queue changed. Reopen it and try again.')
    const next={...row,completed:index+1,written:row.written+blob.size,gain}
    delete next.writer
    delete next.updated
    tx.objectStore('files').add({size:blob.size,crc,gain,planCheck:planCheck(job)},[row.id,index])
    if(next.completed===next.names.length) {
      tx.objectStore('sources').delete(row.id)
      next.input=0
    }
    headers.put(next,row.id)
    return next
  })
  return next
}

export async function readFile(db:IDBDatabase,job:Job,index:number,heartbeat:()=>void) {
  const part:Print|undefined=await request(db.transaction('files').objectStore('files').get([job.id,index]))
  const error='A saved render is missing or damaged. Remove this job and queue a new copy.'
  if(!part || ((job.revision!==1 || part.planCheck!==undefined) &&
      (job.revision!==revision || part.planCheck!==planCheck(job) || part.gain!==job.gain)) ||
    !Number.isSafeInteger(part.size) || part.size<1 || part.size>job.bytes) throw Error(error)
  let crc=0
  const parts:Blob[]=[]
  for(let at=0;at<part.size;at+=block) {
    const data=await request(db.transaction('files').objectStore('files').get([job.id,index,at]))
    if(!(data instanceof ArrayBuffer) || data.byteLength!==Math.min(block,part.size-at)) throw Error(error)
    crc=crc32(new Uint8Array(data),crc)
    parts.push(new Blob([data]))
    heartbeat()
  }
  if(crc!==part.crc) throw Error(error)
  return {crc,blob:new Blob(parts,{type:'audio/'+(job.format.codec??'wav')})}
}

export async function collect(db:IDBDatabase,job:Job,progress:(amount:number)=>void,heartbeat:()=>void) {
  if(!job.completed || job.completed!==job.names.length) throw Error('Finish rendering before saving.')
  const zip=storedZip()
  let size=0
  for(const [i,name] of job.names.entries()){
    if(!/^[a-zA-Z0-9 _-]+\.(wav|flac|aiff)$/.test(name)) throw Error('Invalid output name.')
    const {blob,crc}=await readFile(db,job,i,heartbeat)
    if(!job.batch) {
      if(blob.size!==job.written || job.names.length!==1) throw Error('Incomplete audio file.')
      return blob
    }
    zip.append(name,blob,crc)
    size+=blob.size
    progress(size/job.written)
  }
  const result=zip.finish()
  if(result.size>job.bytes || size!==job.written) throw Error('Incomplete batch.')
  return result
}

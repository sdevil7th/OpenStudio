import {readWithDeadline} from './readWithDeadline'
import {spaceBeforeWrite} from './spaceBeforeWrite'
import {modelName,type Brief,type JobKind} from './textJob'

export interface Entry {
  id:string; project:string; created:number; size:number
  kind:JobKind; model:string; start:number; seconds:number; tempo:number; seed?:number
  stage:'request'|'candidate'|'accepted'|'rejected'; reference?:string
}
export interface Envelope {file:Blob; brief:Brief; entry?:Entry; stage:'request'|'candidate'}
const MiB=1024*1024
export function capacity(rows:Entry[],size:number,space?:StorageEstimate){
  if(rows.length>=32 || rows.reduce((n,row)=>n+row.size,size)>64*MiB)
    throw Error('History holds 32 copies or 64 MiB across projects. Remove a local copy first.')
  if(space?.usage!==undefined && space.quota!==undefined && space.quota-space.usage<size+32*MiB)
    throw Error('Too little local space for a history copy.')
}

function request<T>(r:IDBRequest<T>) {
  return new Promise<T>((resolve,reject)=>{
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
  })
}
async function transact<T>(mode:IDBTransactionMode,task:(rows:IDBObjectStore,files:IDBObjectStore)=>Promise<T>){
  const r=indexedDB.open('openstudio-private-job-history',1)
  r.onupgradeneeded=()=>{
    r.result.createObjectStore('rows',{keyPath:'id'})
    r.result.createObjectStore('files')
  }
  const db=await request(r)
  try {
    const tx=db.transaction(['rows','files'],mode)
    const done=new Promise<void>((resolve,reject)=>{
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(tx.error??Error('Local history write interrupted.'))
    })
    try {
      const value=await task(tx.objectStore('rows'),tx.objectStore('files'))
      await done
      return value
    }catch(error){
      try{tx.abort()}catch{ /* Already closed. */ }
      await done.catch(()=>{})
      throw error
    }
  }finally{db.close()}
}
export async function listHistory():Promise<Entry[]>{
  const items:Entry[]=await transact('readonly',rows=>request(rows.getAll()))
  return items.sort((a,b)=>b.created-a.created)
}
export function metadata({stage,file,brief}:Envelope):Entry{
  // Never persist a code, prompt, reply text, file name, or decoded audio.
  const {project,kind,seconds,tempo,seed,start}=brief
  const model=modelName(brief)
  return {project,kind,seconds,tempo,seed,start,model,stage,id:crypto.randomUUID(),created:Date.now(),size:file.size}
}
export async function retain(envelope:Envelope,signal?:AbortSignal){
  const row=metadata(envelope)
  if(row.size>32*MiB+9216 || row.size===0)throw Error('Empty or oversized encrypted job.')
  const space=await spaceBeforeWrite('No history copy was added. Try again.',signal)
  // Bound only reads. Never report cancellation while a transaction may
  // still commit a history row in the background.
  const bytes=await readWithDeadline(()=>envelope.file.arrayBuffer(),20000,
    ()=>Error('Reading the encrypted file timed out. No history copy was added. Try again.'),signal)
  if(bytes.byteLength!==row.size)throw Error('The encrypted copy is incomplete. Reopen the original file.')
  return transact('readwrite',async(rows,files)=>{
    const entries=await request(rows.getAll())
    signal?.throwIfAborted()
    capacity(entries,bytes.byteLength,space)
    await request(rows.add(row))
    await request(files.add(bytes,row.id))
    return row
  })
}
async function check(rows:IDBObjectStore,item:Entry){
  const saved:Entry=await request(rows.get(item.id))
  if(!saved||saved.project!==item.project||saved.stage!==item.stage||saved.reference!==item.reference)
    throw Error('History changed in another tab. Refresh this list.')
  return saved
}
export async function readHistory(item:Entry,project:string):Promise<Blob>{
  if(item.project!==project) throw Error('Open the corresponding project first.')
  return transact('readonly',async(rows,files)=>{
    const row=await check(rows,item)
    const file=await request(files.get(row.id))
    if(!(file instanceof ArrayBuffer)||file.byteLength!==row.size)throw Error('This encrypted copy is damaged.')
    return new Blob([file])
  })
}
// Recheck the reviewed row before changing the project. Another tab may
// have removed it, rejected it, or already accepted a different insertion.
export function assertReviewCurrent(item:Entry){
  return transact('readonly',async rows=>{
    const row=await check(rows,item)
    if(row.stage!=='candidate'&&row.stage!=='accepted')throw Error('Open a candidate or accepted reply first.')
  })
}
export function reviseHistory(item:Entry,stage:'rejected'|'candidate'|'accepted',reference?:string){
  return transact('readwrite',async rows=>{
    const row=await check(rows,item)
    if(row.stage==='request'||(stage==='accepted')!==!!reference)throw Error('Invalid job review.')
    const next={...row,stage,reference}
    await request(rows.put(next))
    return next
  })
}
export function removeHistory(item:Entry){
  return transact('readwrite',async(rows,files)=>{
    const row=await check(rows,item)
    await request(files.delete(row.id))
    await request(rows.delete(row.id))
  })
}

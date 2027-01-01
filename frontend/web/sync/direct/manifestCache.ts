import type { Provider } from '../companion'
import type { Entry } from './transport'

const hour=3600000
const metadata=/\/(?:OpenStudio\.osmirror|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:osrevision|oscompact))$/

// Use the provider's listing as the authority, never a digest from the
// local cache. Drive stores ID:version:SHA-256 and HF stores SHA-256:Xet.
const listingHash:Record<Provider,RegExp>={
  google:/^[A-Za-z0-9_-]{1,190}:\d{1,20}:([0-9a-f]{64})$/,
  huggingface:/^([0-9a-f]{64}):[0-9a-f]{64}$/,
}

export async function cachedMetadata(provider:Provider,entry:Entry,value:unknown) {
  if (!value || typeof value!=='object') return
  const {version,bytes}=value as Record<string,unknown>
  if (version!==entry.version || !(bytes instanceof ArrayBuffer) || bytes.byteLength!==entry.size) return
  const expected=listingHash[provider]?.exec(entry.version)?.[1]
  if (!expected) return
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  if (digest.every((byte,i)=>byte===parseInt(expected.slice(2*i,2*i+2),16))) return new Blob([bytes])
}

export function disposable(auth:string,name:string,value:unknown,now:number) {
  // Never sweep a bookmark, library key, reservation, upload or local edit.
  if (!name.startsWith(auth+'/[') || !metadata.test(name) || !value || typeof value!=='object') return false
  const row=value as Record<string,unknown>
  if (typeof row.version!=='string' || !(row.bytes instanceof ArrayBuffer)) return false
  return row.cached===undefined || typeof row.cached==='number' && now-row.cached>=24*hour
}

// Keep maintenance bounded across projects, worker instances and app starts.
// Reads of these immutable manifests fall back to the remote copy on any miss.
export async function sweepCachedVersions(auth:string,now=Date.now()) {
  if (typeof indexedDB==='undefined' || !auth || auth.includes('/')) return
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('openstudio-personal-sync',1)
    req.onupgradeneeded=()=>req.transaction?.abort() // only auth initializes this DB
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('cache','readwrite')
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(tx.error)
      const store=tx.objectStore('cache')
      const key=auth+'/cache-maintenance'
      const saved=store.get(key)
      saved.onsuccess=()=>{
        const prior=saved.result
        if (prior?.time<=now && now-prior.time<hour) return
        const prefix=auth+'/['
        const start=typeof prior?.last==='string' && prior.last.startsWith(prefix)?prior.last:prefix
        let count=0
        const cursor=store.openCursor(IDBKeyRange.bound(start,prefix+'\uffff',true))
        cursor.onsuccess=()=>{
          const row=cursor.result
          if (!row) {store.put({time:now},key);return}
          if (typeof row.key==='string' && disposable(auth,row.key,row.value,now)) row.delete()
          if (++count<128) row.continue()
          else store.put({time:now,last:row.key},key)
        }
      }
    })
  } finally {db.close()}
}

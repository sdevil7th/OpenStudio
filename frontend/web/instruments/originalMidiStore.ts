// Separate, explicit, device-only preservation. Never put raw MIDI (potentially
// including private text and device setup) into the project or a live output.
import {readMidi} from './midi'

interface Identity {hash:string; revision:string}
export interface Original extends Identity {name:string; bytes:number}
interface Record extends Identity {name:string; data:ArrayBuffer}
type Action={store:Record}|{remove:Identity}|{retrieve:Identity}
const limit=4
const maxBytes=1024*1024

async function digest(data:ArrayBuffer){
  const hash=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

async function transact(action?:Action){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('openstudio-original-midi',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('files',{keyPath:'hash'})
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(Error('Local MIDI storage unavailable. Keep the source file separately.'))
  })
  try{
    return await new Promise<{list:Original[];data?:ArrayBuffer}>((resolve,reject)=>{
      const tx=db.transaction('files',action&&!('retrieve' in action)?'readwrite':'readonly')
      const files=tx.objectStore('files')
      let list:Original[]=[],data:ArrayBuffer|undefined
      tx.onabort=()=>reject(Error('Local MIDI storage failed. Keep the source file separately.'))
      tx.oncomplete=()=>resolve({list,data})
      // Only read on explicit request, with the limit enforced in this same
      // transaction. Re-saving rotates the revision to protect stale tabs.
      const request=files.getAll(undefined,limit+1)
      request.onsuccess=()=>{
        try{
          const rows:Record[]=request.result
          const seen=new Set<string>()
          for(const row of rows){
            if(rows.length>limit||typeof row?.hash!=='string'||!/^[0-9a-f]{64}$/.test(row.hash)||
               typeof row.revision!=='string'||!/^[0-9a-f-]{36}$/.test(row.revision)||seen.has(row.revision)||
               typeof row.name!=='string'||!row.name||row.name.length>64||/[\p{C}/\\]/u.test(row.name)||
               !(row.data instanceof ArrayBuffer)||row.data.byteLength<1||row.data.byteLength>maxBytes)
              throw Error('Cannot read local MIDI storage. Keep the original files separately.')
            seen.add(row.revision)
          }
          const item=action&&('store'in action?action.store:'remove'in action?action.remove:action.retrieve)
          const index=rows.findIndex(row=>row.hash===item?.hash)
          if(action&&'store'in action){
            if(index===-1&&rows.length>=limit)throw Error('Four originals are saved. Remove one before keeping another.')
            files.put(action.store)
            rows[index===-1?rows.length:index]=action.store
          }else if(action&&item){
            if(index<0||rows[index].revision!==item.revision)throw Error('This copy changed. Refresh the list first.')
            if('remove'in action){files.delete(item.hash);rows.splice(index,1)}
            else data=rows[index].data
          }
          list=rows.map(row=>({name:row.name,bytes:row.data.byteLength,hash:row.hash,revision:row.revision}))
        }catch(error){tx.abort();reject(error)}
      }
    })
  }finally{db.close()}
}

export async function keepOriginal(file:File){
  if(file.size<1||file.size>maxBytes)throw Error('Choose a MIDI file up to 1 MiB.')
  const data=await file.arrayBuffer()
  const hash=await digest(data)
  const name=file.name.slice(0,64).replace(/[\p{C}/\\]/gu,'')||'Original MIDI'
  return (await transact({store:{hash,name,revision:crypto.randomUUID(),data}})).list
}
export async function originals(){return (await transact()).list}
export async function forgetOriginal(remove:Original){return (await transact({remove})).list}
export async function originalFile(retrieve:Original){
  const {data}=await transact({retrieve})
  if(!(data instanceof ArrayBuffer)||data.byteLength!==retrieve.bytes||data.byteLength>maxBytes||
     await digest(data)!==retrieve.hash)throw Error('Original changed. Use the original file instead.')
  const blob=new Blob([data],{type:'audio/midi'})
  await readMidi(blob,'standard')
  return blob
}

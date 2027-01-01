import {checkCapture,type NamProfile} from './nam'
import {fileHash} from './preset'

export interface LocalAmp { name:string; hash:string; profile:NamProfile; favorite:boolean; size:number }
export interface LibraryState {amps:LocalAmp[];damaged:number}
type Mutation={forgetDamaged:true}|{add:LocalAmp & {data:ArrayBuffer}}|{hash:string;favorite:boolean}|{remove:string}
export const ampLimit=24
const store='amps'
const valid=(item:LocalAmp)=>item && typeof item.hash==='string' && /^[0-9a-f]{64}$/.test(item.hash) &&
  (item.profile==='A1'||item.profile==='LSTM3') && typeof item.name==='string' &&
  item.name.length<=200 && !/[\x00-\x1f/\\\u202a-\u202e]/.test(item.name) && /\.nam$/i.test(item.name) &&
  typeof item.favorite==='boolean' && Number.isSafeInteger(item.size) && item.size>0 && item.size<=1048576

// The user explicitly saves a copy after the worker accepted the file. A
// changed original or an expired read permission must not replace that copy.
export async function localAmp(file:File,hash:string,profile:NamProfile) {
  checkCapture(file)
  const bytes=await file.arrayBuffer()
  if(await fileHash(bytes)!==hash)throw Error('Capture changed. Load the original .nam file again.')
  const item={name:file.name,hash,profile,favorite:false,size:bytes.byteLength,data:bytes}
  if(!valid(item))throw Error('Choose a .nam file with a shorter, plain filename.')
  return item
}

async function open(){
  const request=indexedDB.open('openstudio-local-amps',1)
  request.onupgradeneeded=()=>{
    request.result.createObjectStore(store,{keyPath:'hash'})
    request.result.createObjectStore('files')
  }
  return new Promise<IDBDatabase>((resolve,reject)=>{
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}

export class SavedAmpMismatch extends Error {}

// The stored name and length are hints, not proof of the chosen capture.
// Verify the bytes before either the monitor or offline path can use them.
export async function verifiedAmp(amp:LocalAmp,data:unknown) {
  if(!valid(amp) || !(data instanceof ArrayBuffer) || data.byteLength!==amp.size)
    throw Error('The saved amp is missing or incomplete. Forget the copy and load the original .nam again.')
  // Snapshot before awaiting the digest so the returned file and the
  // fingerprint always describe the same bytes, even if the buffer is reused.
  const hash=amp.hash
  const file=new File([data],amp.name)
  if(await fileHash(data)!==hash)
    throw new SavedAmpMismatch('The saved amp does not match its fingerprint. Forget the copy and load the original .nam again.')
  return file
}

// Keep bodies separate. Browsing and stars only touch metadata. Some WebKit
// environments refuse IndexedDB Blob writes, so persist byte buffers instead.
export async function savedFile(amp:LocalAmp) {
  const db=await open()
  try{
    const read=db.transaction('files').objectStore('files').get(amp.hash)
    const data=await new Promise<ArrayBuffer>((resolve,reject)=>{
      read.onsuccess=()=>resolve(read.result)
      read.onerror=()=>reject(read.error)
    })
    return verifiedAmp(amp,data)
  }finally{db.close()}
}

export async function ampLibrary(change?:Mutation):Promise<LibraryState> {
  const db=await open()
  try {
    // A single read/write transaction enforces capacity even across tabs.
    return await new Promise<LibraryState>((resolve,reject)=>{
      const tx=db.transaction([store,'files'],change?'readwrite':'readonly')
      const entries=tx.objectStore(store),files=tx.objectStore('files')
      const read=entries.getAll(undefined,ampLimit+1)
      let list:LocalAmp[]=[],damaged=0
      tx.onabort=()=>reject(tx.error??Error('Cannot update saved amps.'))
      tx.oncomplete=()=>resolve({amps:list.sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.name.localeCompare(b.name)),damaged})
      read.onsuccess=()=>{
        try {
          const rows:LocalAmp[]=read.result
          if(rows.length>ampLimit)throw Error('Device library exceeds its size limit.')
          list=rows.filter(valid)
          damaged=rows.length-list.length
          if(!change)return
          if('forgetDamaged' in change){
            for(const row of rows)if(!valid(row)){entries.delete(row.hash);files.delete(row.hash)}
            damaged=0
            return
          }
          if('add' in change) {
            if(!valid(change.add))throw Error('Invalid capture.')
            if(list.some(a=>a.hash===change.add.hash))return
            if(damaged && rows.some(a=>a.hash===change.add.hash))throw Error('Forget the damaged copy first.')
            if(rows.length===ampLimit)throw Error('Remove an amp from this device library first.')
            const {data,...amp}=change.add
            if(data.byteLength!==amp.size)throw Error('Incomplete capture.')
            files.add(data,amp.hash)
            entries.add(amp)
            list.push(amp)
          }else if('remove' in change){
            entries.delete(change.remove)
            files.delete(change.remove)
            list=list.filter(a=>a.hash!==change.remove)
          }else{
            const item=list.find(a=>a.hash===change.hash)
            if(!item)throw Error('Saved amp was removed. Reopen the list.')
            item.favorite=change.favorite
            entries.put(item)
          }
        } catch(error){reject(error);tx.abort()}
      }
    })
  } finally {db.close()}
}

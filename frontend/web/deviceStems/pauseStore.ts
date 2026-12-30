import {changed,readSlot,type Slot,type encodePause} from './pause'

// Dedicated database. No playlist, original recording, project or undo store
// is in scope. Keep a new empty ticket on discard to defeat late writers.
type WindowPage=Awaited<ReturnType<typeof encodePause>>
const unavailable='Local pause storage is unavailable. Keep Studio open or try again.'
const failure='Could not save this pause. Previous completed windows are unchanged. Check device space.'
function transact<T>(mode:IDBTransactionMode,signal:AbortSignal|undefined,
  action:(store:IDBObjectStore,slot:Slot,done:(value:T)=>void)=>void):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    signal?.throwIfAborted()
    const request=indexedDB.open('openstudio-stem-pause',1)
    let db:IDBDatabase|undefined,tx:IDBTransaction|undefined,finished=false
    const cancel=()=>fail(signal?.reason)
    const timeout=setTimeout(()=>fail(Error(unavailable)),15000)
    function close(){
      finished=true
      clearTimeout(timeout)
      signal?.removeEventListener('abort',cancel)
      db?.close()
    }
    function fail(error:unknown){
      if(finished)return
      try{tx?.abort()}catch{/* Already closed. */}
      close()
      reject(error)
    }
    signal?.addEventListener('abort',cancel,{once:true})
    request.onupgradeneeded=()=>request.result.createObjectStore('windows')
    request.onblocked=request.onerror=()=>fail(Error(unavailable))
    request.onsuccess=()=>{
      db=request.result
      if(finished){db.close();return}
      try{
        tx=db.transaction('windows',mode)
        const store=tx.objectStore('windows')
        let value:T
        tx.onabort=()=>fail(Error(mode==='readwrite'?failure:unavailable))
        tx.oncomplete=()=>{if(!finished){close();resolve(value)}}
        const head=store.get('head')
        const rows=store.count()
        rows.onsuccess=()=>{
          try{
            const slot=readSlot(head.result)
            // A lost head with orphaned pages isn't an unused slot. Permit
            // removal only while it remains damaged in the same transaction.
            const expected=slot.pause?slot.pause.pages.length+2:slot.ticket?1:0
            const current=rows.result===expected?slot:{ticket:slot.ticket,damaged:true}
            action(store,current,v=>{value=v})
          }catch(error){fail(error)}
        }
      }catch{fail(Error(unavailable))}
    }
  })
}
export function inspectPause(signal?:AbortSignal){
  return transact<Slot>('readonly',signal,(_,slot,done)=>done(slot))
}
export function pausePage(expected:Slot,index:number|'tail',signal:AbortSignal){
  return transact<unknown>('readonly',signal,(store,slot,done)=>{
    if(!slot.pause||slot.ticket!==expected.ticket)throw Error(changed)
    const data=store.get(index)
    data.onsuccess=()=>done(data.result)
  })
}
export function commitPause(expected:Slot,page:WindowPage,signal:AbortSignal){
  return transact<Slot>('readwrite',signal,(store,slot,done)=>{
    if(slot.damaged||slot.ticket!==expected.ticket||page.index!==(slot.pause?.pages.length??0)||
      slot.pause&&slot.pause.signature!==page.slot.pause.signature)throw Error(changed)
    store.add(page.page,page.index)
    store.put(page.tail,'tail')
    store.put(page.slot,'head')
    done(page.slot)
  })
}
export function discardPause(expected:Slot,signal:AbortSignal){
  return transact<Slot>('readwrite',signal,(store,slot,done)=>{
    if((!slot.pause&&!slot.damaged)||!!slot.damaged!==!!expected.damaged||slot.ticket!==expected.ticket)throw Error(changed)
    const next={ticket:crypto.randomUUID()}
    store.clear()
    store.put(next,'head')
    done(next)
  })
}

import {ProviderRetry} from './libraryWait'
import type { Snapshot } from '../../library'
import type { Grant } from '../folder'
import type { MirrorIndex } from '../mirror'
import type { Authorization } from './auth'
import type { Link } from './files'
import { Pause, Reconnect, Retry, type Destination } from './transport'

export type CloudTask =
  | { mode:'discover'; auth:Authorization }
  | { mode:'join'; auth:Authorization; destination:Destination; key:CryptoKey; pins?:Link['pins'] }
  | { mode:'open'; link:Link; key:CryptoKey; space:string; id:string; reviewed?:import('../mirror').ReviewedHeads }
  | { mode:'resolve'; link:Link; key:CryptoKey; space:string; base:string; heads:string[] }
  | { mode:'advance'; grant:Grant }
  | { mode:'save'; grant:Grant; snapshot?:Snapshot; revision:number; scheduled?:boolean }
type Output = {
  discover: { projects:Destination[] }
  join: { index:MirrorIndex; link:Link }
  open: { snapshot:Snapshot; link:Link }
  resolve: { id:string; index:MirrorIndex; link:Link }
  advance: { snapshot?:Snapshot; id?:string; link?:Link }
}
export function cloudWorker() { return new Worker(new URL('./cloud.worker.ts',import.meta.url),{type:'module'}) }
export function request<T extends Exclude<CloudTask,{mode:'save'}>>(task:T,
  timeout=600000, signal?:AbortSignal, progress?:(checked:number,total:number)=>void): Promise<Output[T['mode']]> {
  if(signal?.aborted)return Promise.reject(signal.reason)
  const worker=cloudWorker()
  let timer:number|undefined
  const abort=()=>worker.terminate()
  let cancel:()=>void
  return new Promise<Output[T['mode']]>((resolve,reject)=>{
    cancel=()=>reject(new DOMException('Canceled','AbortError'))
    signal?.throwIfAborted()
    signal?.addEventListener('abort',cancel,{once:true})
    worker.onerror=worker.onmessageerror=()=>reject(Error('Sync stopped. Your local project is safe.'))
    // Only a visible, cancellable launch may continue a large download.
    // Metadata probes and repeated messages never extend its idle budget.
    const opening=task.mode==='advance' && signal && progress
    const cap=30*60*1000
    const started=Date.now(),startTick=performance.now()
    let previous=0,expected=0,deadline=timeout
    const elapsed=()=>Math.max(Date.now()-started,performance.now()-startTick)
    const expired=()=>reject(Error('Sync timed out. Reopen or retry when online.'))
    function watch(){
      clearTimeout(timer)
      deadline=opening?Math.min(cap,elapsed()+timeout):timeout
      timer=window.setTimeout(expired,opening?Math.max(0,deadline-elapsed()):timeout)
    }
    worker.onmessage=({data})=>{
      if (signal?.aborted) return
      if (opening && elapsed()>=deadline) {expired();return}
      if (data.verifiedParts!==undefined) {
        const {checked,total}=data.verifiedParts??{}
        if (opening && Number.isSafeInteger(checked) && Number.isSafeInteger(total) &&
            checked>previous && checked<=total && (!expected || expected===total)) {
          previous=checked
          expected=total
          watch()
          opening(checked,total)
        }
        return
      }
      if (data.activity===true) {
        if (task.mode==='open' || task.mode==='join' || task.mode==='resolve') watch()
        return
      }
      if (!data.error) { resolve(data); return }
      reject(data.reconnect ? new Reconnect(data.error) : data.blocked ? new Pause(data.error) :
        data.providerRetry ? new ProviderRetry(data.error,data.delay) : new Retry(data.error,data.delay))
    }
    watch()
    worker.postMessage(task)
  }).finally(()=>{ clearTimeout(timer); signal?.removeEventListener('abort',cancel); abort() })
}

import {reclaim,type Job} from './storage'

export async function execute(db:IDBDatabase,job:Job,save:boolean,signal:AbortSignal,available:number|undefined,
                              report:(fraction:number)=>void,commit:(job:Job)=>void) {
  signal.throwIfAborted()
  const writer=crypto.randomUUID()
  const worker=new Worker(new URL('./queue.worker.ts',import.meta.url),{type:'module'})
  let timer:ReturnType<typeof setTimeout>|undefined
  let stop:()=>void
  try {
    return await new Promise<Blob|undefined>((resolve,reject)=>{
      const reset=()=>{
        clearTimeout(timer)
        timer=setTimeout(()=>reject(Error('Local renderer stopped responding. Reopen the queue to resume.')),120000)
      }
      reset()
      stop=()=>reject(signal.reason)
      signal.addEventListener('abort',stop,{once:true})
      worker.onerror=worker.onmessageerror=()=>reject(Error('Local render interrupted. Finished files stay in the queue.'))
      worker.onmessage=({data})=>{
        reset()
        if(data?.type==='heartbeat') return
        if(data?.type==='progress') report(data.fraction)
        else if(data?.type==='checkpoint' && data.job?.id===job.id) commit(data.job)
        else if(data?.type==='done' && (!save || data.blob instanceof Blob)) resolve(data.blob)
        else reject(Error(data?.message || 'Unexpected reply from the render worker.'))
      }
      worker.postMessage({id:job.id,save,writer,available})
    })
  } finally {
    worker.terminate()
    signal.removeEventListener('abort',stop!)
    clearTimeout(timer)
    if(!save) await reclaim(db,writer)
  }
}

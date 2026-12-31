import {useEffect,useRef,useState} from 'react'
import {Download,Pause,Play,Trash2} from 'lucide-react'
import type {Snapshot} from '../library'
import type {RenderOptions} from '../render/plan'
import type {Span} from '../stream/range'
import {storageBytes} from '../session'
import {execute} from './execute'
import {spaceBeforeWrite} from '../spaceBeforeWrite'
import {discard,enqueue,jobs,openQueue,reclaim,reservedBytes,type Job} from './storage'

const size=(n:number)=>(n/1048576).toFixed(2)+' MiB'
const done=(j:Job)=>j.completed===j.names.length
const failure=(error:unknown)=>error instanceof Error && error.name!=='QuotaExceededError'?
  error.message:'Could not write to device storage. Free space and retry.'

export function Queue({state,draft,download,recovery}:{
  state:Snapshot;recovery:boolean;draft?:{range?:Span;options:RenderOptions}
  download(file:Blob,name:string):void|Promise<void>
}) {
  const [list,setList]=useState<Job[]>([])
  const [message,report]=useState('')
  const [error,warn]=useState('')
  const [busy,lock]=useState(true)
  const [progress,show]=useState<number>()
  const [adding,add]=useState(!!draft)
  const current=useRef<AbortController|null>(null)
  useEffect(()=>{
    void action(db=>reclaim(db))
    return ()=>current.current?.abort()
  },[])
  async function action(run:(db:IDBDatabase,signal:AbortSignal)=>Promise<void>) {
    if(current.current) return
    const owner=current.current=new AbortController()
    let db:IDBDatabase|undefined
    lock(true)
    warn('')
    report('')
    try {
      db=await openQueue()
      owner.signal.throwIfAborted()
      await run(db,owner.signal)
    } catch(e) {
      if(owner.signal.aborted) report('Paused. Resume starts at the first unfinished file.')
      else {
        report('')
        warn(failure(e))
      }
    } finally {
      if(db) {
        try {setList(await jobs(db))}
        catch(e){warn(failure(e))}
        db.close()
      }
      current.current=null
      show(undefined)
      lock(false)
    }
  }
  const waiting=recovery?[]:list.filter(j=>!done(j) && !j.damaged)
  function run(queue:Job[],save=false) {
    void action(async(db,signal)=>{
      for(const [i,job] of queue.entries()){
        signal.throwIfAborted()
        show(0)
        let available:number|undefined
        if(!save){
          report('Checking storage for '+job.name)
          const space=await spaceBeforeWrite('Your job is still in the queue. Try again.',signal)
          signal.throwIfAborted()
          if(space?.quota!==undefined && space.usage!==undefined)available=space.quota-space.usage
        }
        report((save?'Verifying ':('Rendering '+(i+1)+' of '+queue.length+' · '))+job.name)
        const blob=await execute(db,job,save,signal,available,show,saved=>setList(items=>items.map(j=>j.id===saved.id?saved:j)))
        if(blob) {
          signal.throwIfAborted()
          show(undefined)
          try {
            await download(blob,job.name)
          } catch(error) {
            if(!(error instanceof DOMException && error.name==='AbortError')) throw error
            report('Save cancelled. Your file is still in the queue.')
            return
          }
        }
      }
      report(save?'Save requested. Verify your copy before removing this job.':'Render complete. Save the files below.')
    })
  }
  return <div className="grid min-w-0 gap-3 text-sm" data-saving={busy}>
    <p className="leading-5 text-zinc-300">Local to this device. Keep the queue open while rendering. Finished files survive a pause or restart. The unfinished file starts over.</p>
    {recovery && <p>Recovery pending. Save or remove existing results to free space.</p>}
    {!recovery && adding && draft && <div className="grid gap-2 rounded border border-sky-800 bg-sky-950/40 p-3">
      <span className="break-words">{state.doc.name} · {draft.options.source} · {draft.options.depth}-bit {(draft.options.codec??'wav').toUpperCase()}</span>
      <p className="text-zinc-300">Keep a separate copy of the current mix and {size(storageBytes(state.media))} of source audio until this job finishes. Later edits won’t change this render.</p>
      <div className="flex flex-wrap gap-2">
        <button className="action primary" disabled={busy} onClick={()=>void action(async db=>{
          await enqueue(db,state,draft.range,draft.options)
          add(false)
          report('Added to the local queue.')
        })}>Queue this mix</button>
        <button className="action secondary" disabled={busy} onClick={()=>add(false)}>Cancel</button>
      </div>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-zinc-400">{list.length} / 4 jobs · {size(list.reduce((n,j)=>n+reservedBytes(j),0))} reserved</span>
      {!!waiting.length && !busy && <button className="action primary" onClick={()=>run(waiting)}>
        <Play size={15}/>Run queue</button>}
      {progress!==undefined && <button className="action secondary" onClick={()=>current.current?.abort()}>
        <Pause size={15}/>Pause</button>}
    </div>
    {message && <p role="status" className="[overflow-wrap:anywhere] text-sky-200">{message}</p>}
    {error && <p role="alert" className="break-words text-amber-300">{error}</p>}
    {progress!==undefined && <progress className="w-full" max={1} value={progress} aria-label="Render progress"/>}
    {!busy && !list.length && !adding && <p>Add a job from Export → Render settings.</p>}
    {list.map((job,index)=><article className="grid min-w-0 gap-2 rounded border border-zinc-700 bg-[#18191b] p-3" key={job.damaged?'damaged:'+index:'job:'+job.id}>
      <div className="[overflow-wrap:anywhere] font-medium">{job.name}</div>
      {job.damaged?<p role="alert">Remove this entry and queue a fresh copy.</p>:
        <p className="text-xs text-zinc-400">{new Date(job.created).toLocaleString()} · {job.completed} / {job.names.length} files · {size(job.written)}</p>}
      <div className="flex flex-wrap gap-2">
        {!job.damaged && <button className="action secondary" disabled={busy || (recovery && !done(job))} onClick={()=>run([job],done(job))}>
          {done(job)?<><Download size={15}/>Save result</>:<><Play size={15}/>{job.completed?'Resume':'Render job'}</>}</button>}
        <button className="action secondary" disabled={busy} onClick={()=>{
          if(confirm('Remove '+job.name+' and its local render files? Your active project and saved downloads stay intact.'))
            void action(db=>discard(db,job))
        }}><Trash2 size={15}/>Remove job</button>
      </div>
    </article>)}
    <p className="text-xs leading-5 text-zinc-400">Queue limit 1 GiB. Saving a result keeps the local copy. Remove finished jobs to reclaim space. Clearing app or browser storage deletes this queue.</p>
  </div>
}

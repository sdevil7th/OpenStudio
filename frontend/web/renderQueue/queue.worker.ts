import {plan} from '../render/plan'
import kernel from '../mixer.wasm?url'
import {PageMixer} from '../stream/render'
import {renderFiles} from '../render/write'
import {checkResumeCapacity,checkpoint,collect,jobs,loadSource,openQueue,readFile} from './storage'

async function processJob(id:string,save:boolean,writer:string,available?:number) {
  const db=await openQueue()
  let last=0
  function heartbeat(){
    if(performance.now()-last<1000) return
    last=performance.now()
    self.postMessage({type:'heartbeat'})
  }
  const progress=(fraction:number)=>self.postMessage({type:'progress',fraction})
  try {
    const job=(await jobs(db)).find(j=>j.id===id)
    if(!job) throw Error('That job is no longer in the queue.')
    if(save) return await collect(db,job,progress,heartbeat)
    if(!job.completed)checkResumeCapacity(available,job.bytes)
    const snapshot=await loadSource(db,job)
    // Refuse to resume a damaged prefix before reading or deleting its source.
    const {items}=plan(snapshot.doc,job.range,job.format)
    // Finished FLACs may be much smaller than their encoded bounds. Reserve
    // only the unfinished items from the validated plan, even on older jobs.
    if(job.completed)checkResumeCapacity(available,items.slice(job.completed).reduce((n,item)=>n+item.bytes,0))
    let written=0
    for(let i=0;i<job.completed;i++) {
      const {blob}=await readFile(db,job,i,heartbeat)
      if(blob.size>items[i].bytes || (job.format.codec!=='flac' && blob.size!==items[i].bytes))
        throw Error('Invalid file size in the saved batch.')
      written+=blob.size
    }
    if(written!==job.written) throw Error('Incomplete render checkpoint.')
    const response=await fetch(kernel)
    if(!response.ok) throw Error('The local audio engine is unavailable.')
    const wasm=await WebAssembly.compile(await response.arrayBuffer())
    const mixer=new PageMixer(wasm,snapshot)
    await renderFiles(snapshot.doc,mixer,progress,job.range,job.format,{
      completed:job.completed,written:job.written,gain:job.gain,checksum:true,
      async append(index,blob,crc,gain) {
        const saved=await checkpoint(db,job,index,blob,crc,gain,writer,heartbeat)
        self.postMessage({type:'checkpoint',job:saved})
      },
    })
  } finally {db.close()}
}

self.onmessage=({data})=>{
  self.onmessage=null
  void processJob(data.id,data.save,data.writer,data.available).then(blob=>self.postMessage({type:'done',blob}))
    .catch(e=>self.postMessage({type:'error',message:e?.name==='QuotaExceededError'?
      'Device storage full. Free space and resume the queue.':e?.message||'Local render failed.'}))
}

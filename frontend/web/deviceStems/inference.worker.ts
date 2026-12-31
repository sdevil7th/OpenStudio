import bs from './bs.json'
import small from './small.json'
import medium from './medium.json'
import kernel from './bs.wasm?url'
import { confirm, type Choice } from './catalog'
import { roformer } from './roformer'
import { deformer } from './deformer'
import { failure, GPU, unavailable } from './gpu'
import { Weights } from './weights'
import { render } from './render'
import type { Overlap } from './checkpoint'

const dictionary={'bs-roformer-sw':bs,'deformer-s':small,'deformer-m':medium}
type Job=Choice & {size:number} & ({verifyOnly:true}|{verifyOnly?:false;frames:number;resume?:Overlap;thermal?:boolean})
// One read in flight. Some WebKit versions do not preserve a file's ranges
// when passed to a worker. The UI supplies bounded transferable pages.
function request<T>(message:object,transfer:Transferable[]=[]) {
  return new Promise<T>(resolve=>{
    self.onmessage=({data}:MessageEvent<T>)=>{self.onmessage=null;resolve(data)}
    self.postMessage(message,{transfer})
  })
}
const progress=(value:number,stage:string)=>self.postMessage({value,stage})
self.onmessage=async ({data:job}:MessageEvent<Job|'probe'>)=>{
  self.onmessage=null
  if(job==='probe') {
    try {
      const gpu=await GPU.open()
      gpu.close()
      self.postMessage({supported:true})
    } catch {self.postMessage({supported:false})}
    return
  }
  try {
    confirm(job,job.size)
    const w=new Weights({size:job.size,read:(start,end)=>request({page:{start,end}})},dictionary[job.model])
    if(job.verifyOnly){
      await w.verify(progress)
      self.postMessage({verified:true})
      return
    }
    const isBS=job.model==='bs-roformer-sw'
    if(!isBS) {
      const gpu=await GPU.open()
      gpu.close()
    }
    // Compile the small bundled kernel before spending time on a large
    // checkpoint. File bytes are never passed to the module compiler.
    const module=isBS?await WebAssembly.compile(await (await fetch(kernel)).arrayBuffer()):undefined
    await w.verify((n,stage)=>progress(.05*n,stage))
    const infer=module?await roformer(module,w)
      :await deformer(w,job,job.thermal?()=>request<void>({thermal:true}):undefined)
    await render({
      frames:job.frames,choice:job,infer,resume:job.resume,
      progress:(n,stage)=>progress(.05+.95*n,stage),
      read:(start,count)=>request({audio:{start,count}}),
      // Transfer finished PCM and clone the one overlap still needed here.
      // Wait for host acceptance before asking for another source window.
      emit:(start,parts,tail)=>request<void>({start,parts,tail},parts.flat().map(a=>a.buffer)),
    })
    self.postMessage({done:true})
  } catch(error) {
    const msg=error instanceof Error?error.message:''
    const safe=msg===unavailable || /^(Checkpoint verification|Invalid audio|Choose the original)/.test(msg)
    self.postMessage({error:safe?msg:job.verifyOnly?'Could not verify this model file. Choose it again.':job.model==='bs-roformer-sw'
      ? 'BS-RoFormer requires WebAssembly SIMD and enough memory. Keep the original file available and retry.' :failure})
  }
}

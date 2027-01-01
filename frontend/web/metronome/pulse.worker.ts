import { type Source, type Sound, readFrames } from '../session'
import { measurePulse, weak } from './pulse'

// measurePulse awaits one read at a time. Terminating this worker also
// retires the pending reader, without detaching any project audio.
let pending:((data:{planes?:Sound})=>void)|undefined
function request(start:number,count:number){
  return new Promise<Sound>((resolve,reject)=>{
    pending=({planes})=>{
      pending=undefined
      if(planes)resolve(planes)
      else reject(Error('Cannot read this clip.'))
    }
    self.postMessage({read:start,count})
  })
}
self.onmessage=async({data})=>{
  if(pending){pending(data);return}
  const source:Source|undefined=data.source
  try {
    const result=await measurePulse(source,data.offset,data.frames,progress=>self.postMessage({progress}),
      source?(start,count)=>readFrames(source,start,count):request)
    self.postMessage({result})
  } catch(e) {
    self.postMessage({abstained:e instanceof Error&&e.message===weak,error:e instanceof Error?e.message:'Cannot read this clip.'})
  }
}

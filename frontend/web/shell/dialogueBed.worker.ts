import {renderBacking,type BackingJob} from './dialogueBed'
self.onmessage=async({data}:MessageEvent<BackingJob>)=>{
  try{
    const pair=await renderBacking(data)
    self.postMessage(pair,{transfer:[...pair.sound,...pair.other].map(p=>p.buffer as ArrayBuffer)})
  }catch(e){self.postMessage({error:e instanceof Error?e.message:'Unable to render the backing.'})}
}

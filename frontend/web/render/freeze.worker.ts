import {renderTrackPrint} from './freeze'
self.onmessage=async({data})=>{
  try {
    const pcm=await renderTrackPrint(data.wasm,data.plan,progress=>self.postMessage({progress}))
    self.postMessage({pcm})
  } catch(e) {self.postMessage({error:e instanceof Error?e.message:'Cannot render this track.'})}
}

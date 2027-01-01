import {measure} from './measure'

self.onmessage=({data}:MessageEvent<Float32Array>)=>{
  try { self.postMessage(measure(data)) }
  catch(error) { self.postMessage({error:error instanceof Error?error.message:'Invalid loopback signal.'}) }
}

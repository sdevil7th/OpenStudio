import { voiceBatches } from './vocalBench'
self.onmessage=()=>{
  try { self.postMessage(voiceBatches()) }
  catch { self.postMessage(null) }
}

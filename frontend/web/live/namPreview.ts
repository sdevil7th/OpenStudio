import { amplify, type OfflineCapture } from '../process/nam'
import { RATE } from '../session'
import { LiveCabinet } from './cabinet'
import { QUANTUM } from './nam'

// Dedicated worker only. Prime the same silent quantum as the live chain.
// This path cannot return a processor to a recording worklet.
export function offlinePassage(module:WebAssembly.Module, capture:OfflineCapture,
  cabinet:Float32Array|undefined, dry:Float32Array) {
  if (!dry.length || dry.length>4*RATE || !dry.every(Number.isFinite)) throw Error('Invalid preview signal.')
  // Match the worklet's zero-padded final block. The WASM reactor can
  // select a different vectorized tail for a shorter frame count.
  const pcm=new Float32Array(QUANTUM*(1+Math.ceil(dry.length/QUANTUM)))
  const ir=cabinet && new LiveCabinet(cabinet)
  pcm.set(dry,QUANTUM)
  amplify(module,[pcm],capture.weights,0,0,()=>{},capture.profile)
  for(let i=0;i<pcm.length;i++) {
    const sample=pcm[i]
    const wet=ir?ir.tick(sample):sample
    if(!Number.isFinite(sample) || Math.abs(sample)>16 || !Number.isFinite(wet) || Math.abs(wet)>16)
      throw Error('Unsafe amp or cabinet output. Preview stopped.')
    if(i>=QUANTUM && i<QUANTUM+dry.length) dry[i-QUANTUM]=wet
  }
  return dry
}

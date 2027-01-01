import { InputMonitor } from './monitor'
import { QUANTUM } from './nam'

// Batch quanta to tolerate reduced timer precision on mobile. This screens
// for obvious overload. It cannot predict individual worklet deadlines.
const batches=32, quanta=64
const budget=quanta*QUANTUM/48

export interface VocalTiming { allowed:boolean; average:number; worst:number }

export function assessVoice(times:Float64Array):VocalTiming {
  if(!(times instanceof Float64Array) || times.length!==batches || !times.every(t=>Number.isFinite(t) && t>=0))
    throw Error('Incomplete tuning check.')
  const average=times.reduce((a,b)=>a+b,0)/(budget*batches)
  const worst=Math.max(...times)/budget
  return {average,worst,allowed:times.every(t=>t>0) && average<.45 && worst<.85}
}

export function voiceBatches(){
  const monitor=new InputMonitor({db:-12,lowCut:true,compress:true,tuning:{scale:'major',root:0,amount:1}})
  // Two cycles per quantum. Preallocate a continuous periodic source and
  // exercise both output channels without opening an input or audio device.
  const signal=Float32Array.from({length:QUANTUM},(_,i)=>.4*Math.sin(i*4*Math.PI/QUANTUM))
  const left=new Float32Array(QUANTUM),right=new Float32Array(QUANTUM)
  const times=new Float64Array(batches)
  for(let batch=-3;batch<batches;batch++){
    const before=performance.now()
    for(let i=0;i<quanta;i++) {
      left.fill(0)
      right.fill(0)
      if(!monitor.mix(signal,left,right,QUANTUM)) throw Error('Unsafe monitor signal.')
    }
    if(batch>=0) times[batch]=performance.now()-before
    if(!left.some(v=>Math.abs(v)>1e-5) ||
        !left.every((v,i)=>Math.abs(v)<=1 && right[i]===v)) throw Error('Invalid monitor output.')
  }
  return times
}

export function checkVoice(){
  return assessVoice(voiceBatches())
}

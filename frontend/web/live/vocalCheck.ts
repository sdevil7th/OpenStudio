import { assessVoice,type VocalTiming } from './vocalBench'
import { delayFrames } from './delays'
import type { InputRoute } from './input'
import { vocalDelay } from './vocal'

export function tuningLatency(route:InputRoute,output?:string) {
  const reading=route.correction?.calibration
  const nominal='Tuning adds '+vocalDelay+' samples ('+vocalDelay/48+' ms at 48 kHz).'
  if(!reading) return {allowed:true,label:nominal+' Input and output delay unmeasured. Use Measure recording delay to estimate the total.'}
  try {
    const samples=delayFrames(route,output)
    const base=reading.baseSamples===undefined?'':' Browser base latency '+(reading.baseSamples/48).toFixed(2)+' ms is already included.'
    return {allowed:true,label:nominal+' Measured loopback '+(samples/48).toFixed(2)+' ms. Estimated total '+((samples+vocalDelay)/48).toFixed(2)+' ms.'+base}
  } catch {
    return {allowed:false,label:'Recording route changed. Clear or remeasure delay before monitoring.'}
  }
}

export function probeVoice(done:(value:VocalTiming|null)=>void){
  const wall=Date.now(),start=performance.now()
  const limit=10000
  let worker:Worker|undefined
  let timer:ReturnType<typeof setTimeout>|undefined
  let disposed=false
  function dispose(){
    disposed=true
    clearTimeout(timer)
    worker?.terminate()
    window.removeEventListener('pagehide',retire)
    document.removeEventListener('visibilitychange',retire)
    navigator.mediaDevices?.removeEventListener('devicechange',retire)
  }
  function retire(){finish(null)}
  function finish(data:VocalTiming|null) {
    if(disposed) return
    dispose()
    done(data)
  }
  try {
    worker=new Worker(new URL('./vocal.worker.ts',import.meta.url),{type:'module'})
    worker.onerror=worker.onmessageerror=()=>finish(null)
    worker.onmessage=({data}:MessageEvent<unknown>)=>{
      // A stale worker or incomplete reply cannot grant live monitoring.
      // A suspended tab may deliver queued messages before the overdue timer.
      if (document.hidden || Date.now()-wall>=limit || performance.now()-start>=limit) return retire()
      try { finish(data instanceof Float64Array?assessVoice(data):null) }
      catch {finish(null)}
    }
    window.addEventListener('pagehide',retire)
    document.addEventListener('visibilitychange',retire)
    navigator.mediaDevices?.addEventListener('devicechange',retire)
    timer=setTimeout(retire,limit)
    worker.postMessage('check')
  } catch {finish(null)}
  return dispose
}

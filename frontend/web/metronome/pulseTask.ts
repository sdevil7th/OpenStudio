import {isDisk, readFrames, RATE, type Source} from '../session'

// Blob-backed planes are cheap to clone. For a resident take the worker asks
// for the same bounded windows as the decoder. Only transfer *copies*.
export function beginPulse(worker:Worker, source:Source, offset:number, frames:number) {
  if (!source) throw Error('Missing tempo source.')
  worker.postMessage({source:isDisk(source)?source:undefined,offset,frames})
}

export function answerPulseRead(worker:Worker, source:Source, data:{read?:number; count?:number}) {
  if(data.read===undefined) return false
  const {read,count}=data
  if(!count || count>20*RATE) {
    worker.postMessage({readError:true})
    return true
  }
  void readFrames(source,read,count).then(planes=>{
    worker.postMessage({planes},planes.map(p=>p.buffer as ArrayBuffer))
  }).catch(()=>worker.postMessage({readError:true}))
  return true
}

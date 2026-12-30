import { materializeSequence, type ArrangementContext, type Sequence } from './arrange'
import type { Pattern } from './pattern'

function renderOne(worker: Worker, pattern: Pattern, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<Float32Array>((resolve,reject) => {
    const abort = () => fail(signal.reason)
    const timer = setTimeout(() => fail(Error('Instrument render timed out. Try fewer parts.')),30000)
    function cleanup() {
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
    function fail(error: unknown) { cleanup(); reject(error) }
    signal.addEventListener('abort',abort,{once:true})
    worker.onerror = worker.onmessageerror = () => fail(Error('Instrument render failed. No track added.'))
    worker.onmessage = ({data}) => {
      cleanup()
      if (data instanceof Float32Array) resolve(data)
      else reject(Error(String(data)))
    }
    try { worker.postMessage(pattern) }
    catch (error) { fail(error) }
  })
}

export async function renderSequence(context:ArrangementContext, sequence:Sequence, signal:AbortSignal,
  progress:(done:number, total:number)=>void) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./render.worker.ts',import.meta.url), {type:'module'})
  try {
    return await materializeSequence(context,sequence,pattern => renderOne(worker,pattern,signal),signal,progress)
  } finally { worker.terminate() }
}

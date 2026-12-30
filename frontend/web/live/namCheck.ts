import { checkCapture, validLiveWeights } from '../process/nam'
import { checkCabinetFile, validCabinet } from './cabinet'
import type { NamSetup } from './nam'
import { timingMessage, verifiedTiming, type benchmark } from './namBench'
import { RATE } from '../session'

export type NamReport = (ReturnType<typeof benchmark> & { name:string; setup?: NamSetup }) |
  { name:string; offline:true; message:string; allowed:false; setup?:never }
type ClipReply={preview:Float32Array}
export type CheckReply = NamReport | ClipReply | { error: string }

/** Invoke only from an explicit local file selection. The benchmark never
 * requests microphone access, starts playback or writes a persistent copy. */
export async function checkNam(file: File, signal?: AbortSignal, cabinet?: File,sustained=false): Promise<NamReport> {
  const data=await run(file,signal,cabinet,undefined,sustained)
  const failed='Live NAM could not verify this signal chain. Retest the files.'
  if('preview' in data || data.name!==file.name || typeof data.message!=='string' ||
      !data.message || !!data.setup!==data.allowed)throw Error(failed)
  if('offline' in data) {
    if(data.offline!==true || data.allowed!==false || 'blocks' in data)throw Error(failed)
    return data
  }
  if(!verifiedTiming(data,sustained))throw Error(failed)
  if(data.setup) {
    const {module,weights,cabinet:ir}=data.setup
    if(!(module instanceof WebAssembly.Module) || !validLiveWeights(weights) ||
        (ir!==undefined)!==!!cabinet || ir!==undefined && !validCabinet(ir))throw Error(failed)
  }
  return {...data,message:timingMessage(data)}
}

export interface PreviewFiles {amp:File;cabinet?:File}
// Never transfer the caller's buffer. It may be a subarray of the dry source.
export async function previewNam({amp,cabinet}:PreviewFiles,source:Float32Array,signal:AbortSignal) {
  if (!source.length || source.length>4*RATE) throw Error('Choose up to four seconds for a NAM preview.')
  const result=await run(amp,signal,cabinet,source.slice())
  if (!('preview' in result) || !(result.preview instanceof Float32Array) || result.preview.length!==source.length ||
      !result.preview.every(value=>Number.isFinite(value)&&Math.abs(value)<=16))
    throw Error('Could not verify the NAM preview.')
  return result.preview
}

async function run(file: File, signal?: AbortSignal, cabinet?: File, preview?:Float32Array,sustained=false) {
  signal?.throwIfAborted()
  checkCapture(file)
  if (cabinet) checkCabinetFile(cabinet)
  // A frozen tab can run an already-queued success before its timeout.
  // Recheck both clocks before dispatch and again before accepting output.
  const wall=Date.now(),start=performance.now()
  const expired=()=>Date.now()-wall>=30000||performance.now()-start>=30000
  const timeout=()=>Error('NAM check or preview took too long. Try a shorter clip or use the offline effects panel.')
  const worker = new Worker(new URL('./nam.worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: () => void
  try {
    const result=await new Promise<NamReport|ClipReply>((resolve, reject) => {
      abort = () => reject(new DOMException('NAM check cancelled.', 'AbortError'))
      signal?.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => reject(timeout()), 30000)
      worker.onerror = worker.onmessageerror = () => reject(Error('Live NAM is unavailable. Use offline NAM.'))
      worker.onmessage = ({ data }: MessageEvent<CheckReply>) => {
        if (!data || typeof data!=='object') reject(Error('Could not verify the NAM check. Retest the files.'))
        else if ('error' in data) reject(Error(data.error))
        else resolve(data)
      }
      // Reading first avoids browser restrictions on cloning File into a worker.
      Promise.all([file.arrayBuffer(), cabinet?.arrayBuffer()]).then(([bytes, wav]) => {
        if (timer === undefined || signal?.aborted) return
        if(expired())return reject(timeout())
        if(bytes.byteLength!==file.size||wav?.byteLength!==cabinet?.size)
          return reject(Error('The amp or cabinet file changed. Select the files again.'))
        const ir = cabinet && wav ? { name: cabinet.name, bytes: wav } : undefined
        const transfer:Transferable[]=[bytes]
        if(ir) transfer.push(ir.bytes)
        if(preview) transfer.push(preview.buffer)
        worker.postMessage({ name: file.name, bytes, ir, preview, sustained }, transfer)
      }).catch(reject)
    })
    signal?.throwIfAborted()
    if(expired())throw timeout()
    return result
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    signal?.removeEventListener('abort', abort!)
    worker.terminate()
  }
}

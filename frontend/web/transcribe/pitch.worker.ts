import model from '../../../resources/models/basic_pitch_nmp.onnx?url'
import wasm from './pitch.wasm?url'
import type { Passage } from '../instruments/passage'
import { analyze } from './analysis'
import { analyzeSong,detectTimedNotes } from './song'
import { initialize } from './model'

async function local(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw Error('The local transcription assets are unavailable.')
  return response.arrayBuffer()
}

// One job per worker. A single outstanding read provides backpressure.
function read(offset:number, count:number) {
  return new Promise<Float32Array[]>(resolve => {
    self.onmessage = ({data}:MessageEvent<Float32Array[]>) => {
      self.onmessage = null
      resolve(data)
    }
    self.postMessage({ read:{offset,count} })
  })
}

type Job = {tempo:number; samples:Float32Array[]} | {tempo:number; length:number; passage?:Passage; raw?:boolean}
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  self.onmessage = null
  try {
    const [module, bytes] = await Promise.all([local(wasm).then(WebAssembly.compile), local(model)])
    const heads = await initialize(module, bytes)
    const report = (progress:number) => self.postMessage({ progress })
    if('length' in data && data.raw) {
      self.postMessage({result:await detectTimedNotes(heads,data.length,read,report)})
      return
    }
    const result = 'length' in data ? await analyzeSong(heads,data.length,data.tempo,read,report,data.passage)
      : analyze(heads,data.samples,data.tempo,report)
    self.postMessage({ result })
  } catch (error) {
    const reason = error instanceof WebAssembly.CompileError ? 'Transcription needs a browser with WebAssembly SIMD.'
      : error instanceof Error ? error.message : 'Could not transcribe this clip.'
    self.postMessage({ error: reason })
  }
}

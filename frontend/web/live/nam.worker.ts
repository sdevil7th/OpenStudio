import moduleUrl from '../process/nam-a1.wasm?url'
import lstmUrl from '../process/nam-lstm3.wasm?url'
import { readOfflineCapture } from '../process/nam'
import { offlinePassage } from './namPreview'
import { benchmark } from './namBench'
import { readCabinet } from './readCabinet'
import type { CheckReply } from './namCheck'

function reply(data: CheckReply) {
  const transfer: Transferable[] = []
  if ('preview' in data) transfer.push(data.preview.buffer)
  if ('setup' in data && data.setup) {
    transfer.push(data.setup.weights.buffer)
    if (data.setup.cabinet) transfer.push(data.setup.cabinet.buffer)
  }
  self.postMessage(data, { transfer })
}

self.onmessage = async ({ data }: MessageEvent<{
  name: string; bytes: ArrayBuffer; sustained?:boolean; preview?:Float32Array; ir?: { name: string; bytes: ArrayBuffer }
}>) => {
  try {
    const { name, bytes, ir, preview } = data
    const capture = readOfflineCapture(name,bytes)
    const cabinet = ir ? await readCabinet(ir.name, ir.bytes) : undefined
    if(!preview && capture.profile==='LSTM3') {
      reply({name,offline:true,allowed:false,message:'LSTM 1×3 is available for offline preview and rendering only.'})
      return
    }
    const asset = await fetch(capture.profile==='LSTM3'?lstmUrl:moduleUrl)
    if (!asset.ok) throw Error('NAM is unavailable. Reopen Studio to refresh its offline files.')
    const module=await WebAssembly.compile(await asset.arrayBuffer())
    if(preview) {
      reply({preview:offlinePassage(module,capture,cabinet,preview)})
      return
    }
    const setup = { module, weights:capture.weights, cabinet }
    const report = benchmark(setup,data.sustained===true)
    reply(report.allowed ? { ...report, name, setup } : { ...report, name })
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : 'NAM check failed. Use offline NAM.' })
  }
}

import { loadVoices } from './render'
import type { Pattern } from './pattern'

type Job=Pattern|{pattern:Pattern; channels:true}
const worker = self as unknown as {
  onmessage: (event: MessageEvent<Job>) => void
  postMessage(samples: Float32Array | Float32Array[] | string, transfer?: Transferable[]): void
}
let voices: ReturnType<typeof loadVoices> | undefined
worker.onmessage = async ({ data }) => {
  try {
    const bank=await (voices ??= loadVoices())
    if('channels' in data){
      const planes=bank.renderChannels(data.pattern)
      worker.postMessage(planes,planes.map(p=>p.buffer))
    }else{
      const samples=bank.renderPattern(data)
      worker.postMessage(samples,[samples.buffer])
    }
  } catch (error) {
    worker.postMessage(error instanceof Error ? error.message : 'Could not render the instrument.')
  }
}

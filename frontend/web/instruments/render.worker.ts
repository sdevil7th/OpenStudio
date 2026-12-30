import { loadVoices } from './render'
import type { Pattern } from './pattern'

const worker = self as unknown as {
  onmessage: (event: MessageEvent<Pattern>) => void
  postMessage(samples: Float32Array | string, transfer?: Transferable[]): void
}
let voices: ReturnType<typeof loadVoices> | undefined
worker.onmessage = async ({ data }) => {
  try {
    const samples = (await (voices ??= loadVoices())).renderPattern(data)
    worker.postMessage(samples, [samples.buffer])
  } catch (error) {
    worker.postMessage(error instanceof Error ? error.message : 'Could not render the instrument.')
  }
}

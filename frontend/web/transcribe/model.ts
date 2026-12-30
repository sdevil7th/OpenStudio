// The kernel needs the exact graph layout. A newer model with the same file
// name or shape must be validated against a new kernel before it can be used.
import { windowSamples, type Heads } from './analysis'

const pinned = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'
interface Kernel {
  memory: WebAssembly.Memory
  _initialize(): void
  modelData(): number
  prepare(): void
  waveform(): number
  infer(): void
  notes(): number
  onsets(): number
}

export async function initialize(module: WebAssembly.Module, model: ArrayBuffer): Promise<Heads> {
  if (model.byteLength !== 230444) throw Error('Unsupported Basic Pitch model.')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', model))
  if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== pinned)
    throw Error('The local Basic Pitch model did not pass verification.')
  const kernel = new WebAssembly.Instance(module).exports as unknown as Kernel
  kernel._initialize()
  const memory = kernel.memory.buffer
  new Uint8Array(memory, kernel.modelData(), model.byteLength).set(new Uint8Array(model))
  kernel.prepare()
  return {
    input: new Float32Array(memory, kernel.waveform(), windowSamples),
    notes: new Float32Array(memory, kernel.notes(), 172 * 88),
    onsets: new Float32Array(memory, kernel.onsets(), 172 * 88),
    infer: () => kernel.infer(),
  }
}

// Test-only signal sink. Keep the AudioContext output silent and compare
// every processed sample against an independently rendered offline buffer.
import { LiveNam, QUANTUM, type NamSetup } from './nam'
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof TestProcessor): void
interface Options { setup: NamSetup; expected: Float32Array; input: Float32Array }

class TestProcessor extends AudioWorkletProcessor {
  private amplifier: LiveNam
  private signal: Float32Array
  private rendered: Float32Array
  private wet = new Float32Array(QUANTUM)
  private readonly tolerance: number
  private maxError = 0
  private at = QUANTUM // LiveNam primes one silent block at preparation.

  constructor({ processorOptions }: { processorOptions: Options }) {
    super()
    const { setup, input, expected } = processorOptions
    this.amplifier = new LiveNam(setup)
    this.tolerance = setup.cabinet ? 1e-6 : 0 // Direct FIR versus offline FFT.
    this.signal = input
    this.rendered = expected
  }

  process(_: Float32Array[][], outputs: Float32Array[][]) {
    if (!this.amplifier.process(this.signal, this.wet, outputs[0][0].length)) {
      this.port.postMessage('failed')
      return false
    }
    for (let i = 0; i < QUANTUM; ++i) {
      const error = Math.abs(this.wet[i] - this.rendered[this.at++])
      if (!Number.isFinite(error) || error > this.tolerance) {
        this.port.postMessage('mismatch')
        return false
      }
      this.maxError = Math.max(this.maxError, error)
    }
    if (this.at < this.rendered.length) return true
    this.port.postMessage(this.maxError)
    return false
  }
}
registerProcessor('nam-probe', TestProcessor)

import { prepare } from '../process/nam'
import { LiveCabinet } from './cabinet'

// Local, ephemeral and structured-cloneable. Never include these fields in
// the saved project, recording journal, sync payload or diagnostic report.
export interface NamSetup { module: WebAssembly.Module; weights: Float32Array; cabinet?: Float32Array }

export const QUANTUM = 128

/** A single 48 kHz mono monitor. Reset by constructing a fresh instance for
 * each transport, before connecting the node. No model changes while live. */
export class LiveNam {
  private readonly api: ReturnType<typeof prepare>
  private readonly input: Float32Array
  private readonly result: Float32Array
  private readonly address: number
  private readonly cabinet?: LiveCabinet
  private failed = false

  constructor({ module, weights, cabinet }: NamSetup) {
    const api = this.api = prepare(module, weights)
    this.input = new Float32Array(api.memory.buffer, api.inputData(), QUANTUM)
    this.input.fill(0)
    this.address = api.process(QUANTUM)
    if (this.input.buffer !== api.memory.buffer) throw Error('NAM memory changed during setup.')
    this.result = new Float32Array(api.memory.buffer, this.address, QUANTUM)
    if (cabinet !== undefined) {
      this.cabinet = new LiveCabinet(cabinet)
      // The amplifier can have a slight DC offset even on silent input.
      // Advance both stages through the same priming block.
      for (let i = 0; i < QUANTUM; ++i) {
        const value = this.result[i], wet = this.cabinet.tick(value)
        if (!Number.isFinite(value) || Math.abs(value) > 16 || !Number.isFinite(wet) || Math.abs(wet) > 16)
          throw Error('The amp and cabinet produced unsafe output during setup.')
      }
    }
  }

  // The actual linear memory committed for the prepared reactor. Excludes
  // arrays owned by JS, the optional cabinet and the rest of the editor.
  get reactorBytes() { return this.api.memory.buffer.byteLength }

  // A failure latches until reset. The caller must mute this monitor, keep
  // recording the original dry input and notify the user outside the callback.
  process(input: Float32Array, output: Float32Array, frames: number): boolean {
    if (input.buffer === output.buffer) {
      this.failed = true
      return false // Never clear an aliased dry input.
    }
    if (this.failed || frames !== QUANTUM || input.length !== QUANTUM || output.length !== QUANTUM)
      return this.mute(output)
    for (let i = 0; i < QUANTUM; ++i) {
      const value = input[i]
      if (!Number.isFinite(value)) return this.mute(output)
      this.input[i] = value
    }
    try {
      if (this.api.process(QUANTUM) !== this.address || this.api.memory.buffer !== this.result.buffer)
        return this.mute(output)
    } catch {
      return this.mute(output)
    }
    for (let i = 0; i < QUANTUM; ++i) {
      const value = this.result[i]
      if (!Number.isFinite(value) || Math.abs(value) > 16) return this.mute(output)
      const wet = this.cabinet ? this.cabinet.tick(value) : value
      if (!Number.isFinite(wet) || Math.abs(wet) > 16) return this.mute(output)
      output[i] = wet
    }
    return true
  }

  private mute(output: Float32Array) {
    this.failed = true
    // Bound even the failure path to our prepared capacity. A false return
    // invalidates the whole block, including any caller-owned excess space.
    for (let i = 0; i < QUANTUM && i < output.length; ++i) output[i] = 0
    return false
  }
}

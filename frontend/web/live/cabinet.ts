// 1,024 samples at Studio's 48 kHz rate. Keep the per-quantum cost bounded
// and include it in the same timing trial as the neural amp.
export const MAX_TAPS = 1024
export const MAX_IR_BYTES = 64 * 1024

export function checkCabinetFile(file: { name: string; size: number }) {
  if (!file.name.toLowerCase().endsWith('.wav') || file.size <= 0 || file.size > MAX_IR_BYTES)
    throw Error('Choose a mono PCM WAV cabinet up to 64 KiB. Larger files can be used offline.')
}

export function validCabinet(ir:unknown):ir is Float32Array {
  return ir instanceof Float32Array && ir.length>0 && ir.length<=MAX_TAPS &&
    ir.every(x=>Number.isFinite(x)&&Math.abs(x)<=16) && ir.some(x=>Math.abs(x)>1e-7)
}

// Direct mono FIR. A mirrored delay line keeps the inner loop contiguous.
// Each take owns both arrays. No allocation, buffering or exchange in tick().
export class LiveCabinet {
  private readonly taps: Float32Array
  private readonly history: Float32Array
  private write = 0

  constructor(ir: Float32Array) {
    if (!validCabinet(ir))
      throw Error('Choose a non-silent mono cabinet up to 1,024 samples at 48 kHz. Use offline NAM for longer IRs.')
    this.taps = ir.slice()
    this.history = new Float32Array(2 * ir.length)
  }

  tick(input: number): number {
    const taps = this.taps, history = this.history
    const at = this.write
    history[at] = history[at + taps.length] = input
    let sum = 0
    for (let i = 0; i < taps.length; i++) sum += taps[i] * history[at + i]
    this.write = at === 0 ? taps.length - 1 : at - 1
    return sum
  }
}

// Excite a physical loopback with three short low-level, deterministic
// broadband probes. Recording and output share the same 48 kHz frame clock.
export const offsets = [19200, 48000, 76800]
export const maxDelay = 24000
export const burst = new Float32Array(511)
let seed = 123
for (let i = 0; i < burst.length; ++i) {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0
  burst[i] = seed < 0 ? -.025 : .025
}
export const duration = offsets[2] + maxDelay + burst.length

export interface Pulse {samples:number;match:number;alternative:number}
export interface Measurement {samples:number;residual:number;pulses:Pulse[]}

// A normalized waveform match is evidence for the selected lag. It is not
// a probability. Keep the competing peak and the original playback order.
function summary(pulses:Pulse[]) {
  if(pulses.length!==offsets.length)throw Error('Incomplete loopback signal.')
  const delays=pulses.map(({samples,match,alternative})=>{
    if(!Number.isInteger(samples) || samples<0 || samples>maxDelay || !Number.isFinite(match) ||
      match<.42 || match>1 || !Number.isFinite(alternative) || alternative<0)
      throw Error('No clear loopback. Check the cable, input and level.')
    if(alternative>match*.8) throw Error('More than one return matched a pulse. Turn off direct monitoring and check the cable.')
    return samples
  }).sort((a,b)=>a-b)
  if (delays[2]-delays[0]>96) throw Error('Unstable latency. Recheck the route or use manual compensation.')
  const samples=delays[1]
  return {samples,residual:Math.max(samples-delays[0],delays[2]-samples),pulses}
}

export function validMeasurement(reading:Measurement) {
  try {
    const {samples,residual}=summary(reading.pulses)
    return samples===reading.samples && residual===reading.residual
  } catch {return false}
}

export function measure(input: Float32Array):Measurement {
  if (!(input instanceof Float32Array) || input.length !== duration || !input.every(Number.isFinite))
    throw Error('Incomplete loopback signal.')
  if(input.some(value=>Math.abs(value)>=1)) throw Error('Loopback clipped. Lower the input or output level and measure again.')
  const pulses = offsets.map(offset => {
    let peak = 0, next = 0, index = 0
    const scores = new Float32Array(maxDelay + 1)
    for (let lag = 0; lag <= maxDelay; ++lag) {
      let correlation = 0, power = 0
      for (let i = 0; i < burst.length; ++i) {
        const value = input[offset + lag + i]
        correlation += value * burst[i]
        power += value * value
      }
      if (power < .000001 * burst.length) continue
      const score = Math.abs(correlation) / Math.sqrt(power * burst.length * .025 ** 2)
      scores[lag] = score
      if (score > peak) { index = lag; peak = score }
    }
    // One adjacent sample may be part of the same fractional-delay peak.
    for (let i = 0; i < scores.length; ++i)
      if (Math.abs(i-index) > 1) next = Math.max(next, scores[i])
    return {samples:index,match:Math.min(1,peak),alternative:next}
  })
  return summary(pulses)
}

export function estimate(input:Float32Array) {
  return Math.round(measure(input).samples/48)
}

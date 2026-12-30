import { it, expect } from 'vitest'
import { burst, duration, offsets, estimate, maxDelay } from './measure'
import { InputMonitor } from './monitor'

function returned(delays: number[]) {
  const values = new Float32Array(duration)
  offsets.forEach((offset, j) => {
    for (let i = 0; i < burst.length; i++) values[offset + delays[j] + i] = -.35 * burst[i]
  })
  return values
}
it('uses the median stable wired delay and rejects missing or unstable loopback', () => {
  expect(estimate(returned([4780, 4800, 4838]))).toBe(100)
  expect(estimate(returned([maxDelay, maxDelay, maxDelay]))).toBe(500)
  expect(() => estimate(new Float32Array(duration))).toThrow(/clear loopback/)
  expect(() => estimate(returned([480, 490, 800]))).toThrow(/Unstable/)
})
it('limits monitor level and leaves dry input and both backing channels untouched on invalid input', () => {
  const setup = { lowCut: false, compress: false, db: -12 }
  expect(() => new InputMonitor({ ...setup, db: 0 })).toThrow()
  const monitor = new InputMonitor(setup)
  const source = new Float32Array(512).fill(.8)
  const left = new Float32Array(512).fill(.95), right = new Float32Array(512).fill(-.5)
  expect(monitor.mix(source, left, right, source.length)).toBe(true)
  expect(source[511]).toBeCloseTo(.8)
  expect(left[511]).toBe(1)
  expect(right[511]).toBeCloseTo(-.5+.8 * 10 ** (-12/20))
  const before = right.slice()
  source[400] = NaN
  expect(monitor.mix(source, left, right, source.length)).toBe(false)
  expect(right).toEqual(before)
})

it('rejects clipping, non-finite returns, a missing burst and ambiguous close or distant echoes',()=>{
  const signal=returned([1024,1024,1024])
  for(const level of [1,-1,1.2]) {
    const clipped=signal.slice()
    clipped[offsets[0]+1024]=level
    expect(()=>estimate(clipped)).toThrow(/clipped/)
  }
  const missing=signal.slice()
  missing.fill(0,offsets[2])
  expect(()=>estimate(missing)).toThrow(/clear loopback/)
  for(const distance of [8,36,1200]) {
    const echo=signal.slice()
    burst.forEach((value,i)=>{echo[offsets[1]+1024+distance+i]+=-.35*value})
    expect(()=>estimate(echo)).toThrow(/more than one return/i)
  }
  const malformed=signal.slice()
  malformed[100]=NaN
  expect(()=>estimate(malformed)).toThrow(/incomplete/i)
  expect(()=>estimate(signal.subarray(0,-1))).toThrow(/incomplete/i)
})

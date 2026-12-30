import { expect, it } from 'vitest'
import { assessVoice, checkVoice } from './vocalBench'
import { tuningLatency } from './vocalCheck'
import { calibrationRoute, DelayProfiles } from './delays'
import { withShift } from './input'
import { InputMonitor } from './monitor'
import { vocalDelay } from './vocal'

it('adds only the measured route to the nominal tuning delay and blocks stale corrections',()=>{
  const input={mode:'mono' as const,device:'input'}
  const measured=new DelayProfiles().apply(input,
    {samples:1221,baseSamples:192,residual:3,measuredAt:Date.now(),route:calibrationRoute(input),
      pulses:[1224,1218,1221].map(samples=>({samples,match:.99,alternative:.15})),
      rate:48000,inputRate:48000,device:'input',resolvedDevice:'input',output:'wire'},'wire')
  expect(tuningLatency(measured,'wire').label).toContain('Estimated total 41.44 ms')
  expect(tuningLatency(measured,'wire').label).toContain('768 samples (16 ms at 48 kHz)')
  expect(tuningLatency(measured,'wire').label).toContain('4.00 ms is already included')
  expect(tuningLatency(measured,'other').allowed).toBe(false)
  expect(tuningLatency(withShift(input,25),'wire').label).toContain('unmeasured')
})

it('leaves original dry input and impulse placement intact through vocal monitoring',()=>{
  const monitor=new InputMonitor({db:-12,lowCut:false,compress:false,tuning:{scale:'major',root:0,amount:.95}})
  const dry=new Float32Array(128*12)
  dry[100]=.8
  const original=dry.slice(),wet=new Float32Array(dry.length)
  for(let i=0;i<dry.length;i+=128)
    expect(monitor.mix(dry.subarray(i,i+128),wet.subarray(i,i+128),undefined,128)).toBe(true)
  expect(dry).toEqual(original)
  expect(wet.findIndex(Boolean)).toBe(100+vocalDelay)
})

it('checks a complete synthetic monitor chain and rejects overload or insufficient timer resolution',()=>{
  const timing=checkVoice()
  expect(timing.average).toBeGreaterThan(0)
  const times=new Float64Array(32)
  expect(assessVoice(times).allowed).toBe(false)
  expect(assessVoice(times.fill(2)).allowed).toBe(true)
  times[1]=0
  expect(assessVoice(times).allowed).toBe(false)
  expect(()=>assessVoice(times.subarray(1))).toThrow(/Incomplete/)
  times[1]=150
  expect(assessVoice(times).allowed).toBe(false)
  expect(assessVoice(times.fill(100)).allowed).toBe(false)
  expect(()=>assessVoice(times.fill(NaN))).toThrow()
})

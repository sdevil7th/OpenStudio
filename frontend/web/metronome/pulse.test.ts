import { describe, expect, it } from 'vitest'
import { RATE, diskCopy } from '../session'
import { measurePulse, pulseGrouping, pulsePhase } from './pulse'

function impulses(bpm:number,length=12,delay=.16) {
  const pcm=new Float32Array(RATE*length)
  for(let i=0; i*60/bpm+delay<length;i++) {
    const at=Math.round((i*60/bpm+delay)*RATE)
    for(let j=0;j<750 && at+j<pcm.length;j++) pcm[at+j]=Math.exp(-j/120)*.5
  }
  return pcm
}

describe('Portable tempo evidence',()=>{
  it('counts quarter clicks per bar and avoids false accents in odd eighth meters',()=>{
    expect(pulseGrouping()).toBe(4)
    expect(pulseGrouping({numerator:6,denominator:8})).toBe(3)
    expect(pulseGrouping({numerator:7,denominator:8})).toBe(1)
    expect(pulseGrouping({numerator:3,denominator:2})).toBe(6)
  })
  for(const bpm of [72,90,96,120,137.5,158,178]) it('tracks synthetic pulses at '+bpm,async()=>{
    const audio=impulses(bpm)
    const report=await measurePulse([audio],0,audio.length)
    expect(Math.abs(report.bpm-bpm)).toBeLessThan(1)
    expect(report.strength).toBeGreaterThan(.35)
    expect(report.varied).toBe(false)
    const section=report.sections[0]
    const period=60/report.bpm, time=section.start/RATE+pulsePhase(section,report.bpm)-.16
    expect(Math.abs(time-Math.round(time/period)*period)).toBeLessThan(.06)
  })
  it('reads only a trimmed section, including stereo with phase cancellation, and never changes the source',async()=>{
    const pulse=impulses(108)
    const audio=new Float32Array(50*RATE)
    audio.set(impulses(150,30),0)
    audio.set(pulse,35*RATE)
    const disk=diskCopy([audio,audio.map(v=>-v)])
    const out=await measurePulse(disk,35*RATE,pulse.length)
    expect(out.bpm).toBeCloseTo(108,0)
    expect(out.choices).toContain(Math.round(5*out.bpm)/10)
    expect(audio[35*RATE+Math.round(.16*RATE)]).toBe(.5)
    expect(out.sections.length).toBeLessThanOrEqual(3)
  })
  it('warns when sections disagree',async()=>{
    const pcm=impulses(101,36)
    pcm.set(impulses(127,18),18*RATE)
    expect((await measurePulse([pcm],0,pcm.length)).varied).toBe(true)
  })
  it('does not infer tempo from silence, sustained tones, broadband noise or too little audio',async()=>{
    const pcm=new Float32Array(RATE*10)
    await expect(measurePulse([pcm],0,RATE)).rejects.toThrow(/3 seconds/)
    await expect(measurePulse([pcm],0,pcm.length)).rejects.toThrow(/pulse/)
    const sustained=pcm.map((_,i)=>.1*Math.sin(i*2*Math.PI*433/RATE))
    await expect(measurePulse([sustained],0,pcm.length)).rejects.toThrow(/pulse/)
    let seed=545
    const noise=pcm.map(()=>((seed=Math.imul(16807,seed)>>>0)/4294967296-.5)*.2)
    await expect(measurePulse([noise],0,pcm.length)).rejects.toThrow(/pulse/)
  })
})

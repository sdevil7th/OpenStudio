import {it,expect} from 'vitest'
import {ClockTracker,FollowHead,phase} from './follow'
import {tempoMap} from '../metronome/tempoMap'

it('arms for transport, accepts Continue, measures variable clocks and rejects interruption',()=>{
  const track=new ClockTracker('transport')
  expect(track.receive(248,0)).toBeUndefined()
  track.receive(251,10)
  for(let i=0;i<6;i++) track.receive(248,20+i*25)
  expect(track.receive(248,170)).toMatchObject({bpm:100,tick:6})
  for(let i=1;i<6;i++) track.receive(248,170+i*20)
  expect(track.receive(248,290)).toMatchObject({bpm:125,tick:12})
  expect(track.receive(252,310)).toBe('stop')
  expect(()=>track.receive(248,800)).toThrow(/interrupted/)
})

it('continuously follows a speed step through non-grid loops without a sample discontinuity',()=>{
  const map=tempoMap(120),loop={from:2341,to:30488}
  const head=new FollowHead(map,30000,4,loop)
  const output=Array.from({length:4},()=>new Float32Array(128))
  let frame=30000,tick=0,next=0,previous=-1
  expect(head.speed(0,frame,128)).toBe(0)
  for(let sample=0;sample<480000;sample+=128){
    if(sample>=next){
      const period=next<240000?1250:800
      head.pulse={type:'pulse',tick:tick++,sample:next,period}
      next+=period
    }
    expect(head.speed(sample,frame,128)).toBeGreaterThan(0)
    const at=head.sourceAt(frame),n=head.need(128)
    for(let i=0;i<n;i++) head.buffers[3][i]=(at+i)/1000000
    frame+=head.write(output,n)
    for(const sample of output[3]){
      const diff=sample-previous
      if(previous>=0 && (diff<.0000004 || diff>.0000024)) throw Error('Sample discontinuity')
      previous=sample
    }
  }
  expect(Math.abs(phase(map,frame,loop)-phase(map,30000,loop)-492)).toBeLessThan(.1)
  expect(head.speed(500000,frame,128)).toBe(-1)
})
it('preserves musical phase across a tempo map seam and rejects unsafe rates',()=>{
  const map=tempoMap(120,[{id:'a',frame:12000,tempo:60}])
  const loop={from:0,to:24000}
  expect(phase(map,48000,loop)).toBe(36)
  const head=new FollowHead(map,0,2)
  head.pulse={type:'pulse',tick:1,period:400,sample:0}
  expect(head.speed(0,0,128)).toBe(-2)
})

it('keeps bounded musical phase for 30 simulated minutes with jitter and delayed pulse batches',()=>{
  const map=tempoMap(120),loop={from:373,to:28520},start=loop.from
  const head=new FollowHead(map,start,2,loop),tracker=new ClockTracker('pulse')
  const block=128,out=[new Float32Array(block),new Float32Array(block)]
  const initial=phase(map,start,loop)
  let frame=start,next=0,tick=0,last=0,worst=0
  // Device timestamps move by up to 0.75 ms. Dispatch every 32 ms so a
  // single task often has to consume two different timestamped pulses.
  for(let sample=0;sample<48000*1800;sample+=block){
    if(sample%1536===0) while(next<=sample){
      const stamp=next+36*Math.sin(1.2*tick)
      if(stamp>sample) break
      const reading=tracker.receive(248,stamp/48)
      if(reading && typeof reading==='object')
        head.pulse={type:'pulse',tick:reading.tick,sample:stamp,period:reading.period}
      last=next
      const bpm=120+30*Math.sin(next/48000*.2)
      next+=120000/bpm
      tick++
    }
    const rate=head.speed(sample,frame,block)
    if(rate===0 && sample<3072) continue
    if(!(rate>.5 && rate<2)) throw Error('Follower dropped a valid source')
    if(sample>48000){
      const expected=tick-1+(sample-last)/(next-last)
      worst=Math.max(worst,Math.abs(phase(map,frame,loop)-initial-expected))
    }
    const count=head.need(block)
    if(count<0 || count>head.buffers[0].length) throw Error('Scratch bound exceeded')
    frame+=head.write(out,count)
  }
  expect(tick).toBeGreaterThan(85000)
  expect(worst).toBeLessThan(.5)
},15000)

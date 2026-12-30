import {expect,it} from 'vitest'
import {FollowHead} from './follow'
import {tempoMap} from '../metronome/tempoMap'
import {FollowClick,type ClickPlan} from '../metronome/clock'

it.each([.5,.75,1,1.25,2])('preserves pitch and antiphase on a separate cue at %sx',rate=>{
  const head=new FollowHead(tempoMap(120),241,4,undefined,true)
  const out=Array.from({length:4},()=>new Float32Array(128))
  let frame=241,crossings=0,previous=0,maxError=0
  const tone=(i:number)=>Math.fround(Math.sin(2*Math.PI*440*i/48000)*.4)
  for(let i=0;i<96000;i+=128){
    head.pulse={sample:i,period:1000/rate,tick:i*rate/1000,type:'pulse'}
    head.speed(i,frame,128)
    const n=head.need(128),start=head.sourceAt(frame)
    for(let k=0;k<n;k++){
      head.buffers[2][k]=tone(start+k)
      head.buffers[3][k]=-head.buffers[2][k]
    }
    frame+=head.write(out,n)
    for(let k=0;k<128;k++){
      const a=out[2][k]
      if(previous<0 && a>=0) crossings++
      previous=a
      maxError=Math.max(maxError,Math.abs(a+out[3][k]),Math.abs(out[0][k]),Math.abs(out[1][k]))
      if(rate===1) maxError=Math.max(maxError,Math.abs(a-tone(241+i+k)))
    }
  }
  expect(Math.abs(crossings-880)).toBeLessThanOrEqual(2)
  expect(maxError).toBe(0)
  expect(frame).toBe(241+96000*rate)
})
it('plays each click at its original sample rate when high-speed playback skips the exact onset',()=>{
  const plan:ClickPlan={beatsPerFourMinutes:480,accents:[true,false],volume:1,
    accent:Float32Array.of(.25,.5,.25),regular:Float32Array.of(.5,.25)}
  const out=Array.from({length:4},()=>new Float32Array(13000))
  new FollowClick(plan,-1).mix(0,1.99,13000,out)
  for(const plane of out) expect([...plane.filter(n=>!!n)]).toEqual([.25,.5,.25,.5,.25])
})

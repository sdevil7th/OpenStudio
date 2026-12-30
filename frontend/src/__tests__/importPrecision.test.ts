import {expect,it} from 'vitest'
import {decideTempo,refinePulse} from '../utils/importTempo'

function windows(bpm:number){
  // Three non-contiguous windows, some eighth notes and timing jitter.
  return [0,165,364].flatMap(start=>Array.from({length:36},(_,i)=>
    .08+(start+i+(i%4===3?.5:0))*60/bpm+Math.sin(i)*.008))
}

it.each([72,105.5,139.7,189])('aligns separated windows at %f BPM without changing beat division',bpm=>{
  const attacks=windows(bpm)
  expect(refinePulse(bpm+.2,attacks)).toBe(bpm)
  expect(refinePulse(bpm-.2,attacks.reverse())).toBe(bpm)
})
it('retains the coarse estimate for sparse, corrupt, or uncorrelated observations',()=>{
  const bpm=110.5
  for(const values of [windows(108).slice(-40),[...windows(108),NaN],
    Array.from({length:100},(_,i)=>i*3+Math.sin(i*i))]){
    expect(refinePulse(bpm,values)).toBe(bpm)
  }
})
it('choosing a source changes the offered pulse without treating a disagreement as safe',()=>{
  const sources=[72,96].map((bpm,i)=>({id:String(i),name:'Beat',bpm,strength:.88,varied:false,rival:.1,sections:[bpm,bpm,bpm]}))
  expect(decideTempo(sources,'1')).toMatchObject({bpm:96,safe:false,options:[96,48,192,72]})
})

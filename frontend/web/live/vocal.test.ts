import {expect,it} from 'vitest'
import {VocalMonitor,type Tuning} from './vocal'
import {detector} from './tuning'
import {InputMonitor} from './monitor'

function measured(freq:number,scale:Tuning['scale'],root=0,amount=1){
  const m=new VocalMonitor({root,scale,amount})
  const pcm=Float32Array.from({length:24000},(_,i)=>m.tick(.3*Math.sin(i*2*Math.PI*freq/48000)))
  expect(pcm.every(v=>Math.abs(v)<.31)).toBe(true)
  return detector(48000)(pcm.subarray(-4096))!
}
it('converges above and below the input with selectable root, scale and strength',()=>{
  for(const [freq,target] of [[108,110],[224,220],[432,440],[531,523.25]]){
    expect(Math.abs(measured(freq,'chromatic')-target)).toBeLessThan(1)
  }
  expect(Math.abs(measured(312,'major')-329.63)).toBeLessThan(1)
  expect(Math.abs(measured(312,'minor')-311.13)).toBeLessThan(1)
  expect(Math.abs(measured(312,'major',3)-311.13)).toBeLessThan(1)
  expect(Math.abs(measured(432,'chromatic',0,.5)-436)).toBeLessThan(1)
})
it('leaves silence quiet and rejects an invalid setup',()=>{
  const tuning:Tuning={amount:1,root:0,scale:'major'}
  const m=new VocalMonitor(tuning)
  for(let n=0;n<10000;n++) if(m.tick(0)!==0) throw Error('Unexpected sound')
  expect(()=>new VocalMonitor({...tuning,amount:NaN})).toThrow()
  expect(()=>new InputMonitor({db:-10,lowCut:false,compress:false,tuning,nam:{} as never})).toThrow(/or NAM/)
})

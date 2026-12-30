import {expect,it} from 'vitest'
import {waveHeader} from '../stream/containers'
import {deliveryGain,MasterMeter,readMaster} from './masterMeter'

function tone(frames:number,amplitude=.1){
  const meter=new MasterMeter()
  for(let i=0;i<frames;i++){
    const v=amplitude*Math.sin(2*Math.PI*1000*i/48000)
    meter.read(v,-v)
  }
  return meter
}

it('uses complete 400 ms blocks and never invents loudness or gain for silence',()=>{
  expect(tone(19199).finish().integrated).toBeUndefined()
  expect(tone(19200).finish().integrated).toBeCloseTo(-20,1)
  expect(tone(19200,.0001).finish().integrated).toBeUndefined()
  const silent=tone(20000,0)
  expect(silent.finish()).toEqual({integrated:undefined,peakDb:undefined})
  expect(()=>deliveryGain(silent,{ceiling:-1})).toThrow(/silent/)
  expect(()=>silent.read(Infinity,0)).toThrow(/non-finite/)
  expect(()=>silent.read(0,NaN)).toThrow(/non-finite/)
})

it('flushes final intersample peaks and limits a loudness request by the reconstructed peak',()=>{
  const meter=tone(19198,.1)
  meter.read(.5,-.75)
  meter.read(.5,-.75)
  const stats=meter.finish()
  expect(stats.peakDb!).toBeGreaterThan(20*Math.log10(.75)+1)
  expect(meter.finish()).toEqual(stats)
  expect(20*Math.log10(deliveryGain(meter,{goal:-8,ceiling:-2}))+stats.peakDb!).toBeCloseTo(-2,2)
  expect(20*Math.log10(deliveryGain(meter,{goal:-24,ceiling:-2}))+stats.integrated!).toBeCloseTo(-24,6)
})

it('preserves signed PCM24, stereo and filter history across bounded reads',async()=>{
  const count=32771,body=new Uint8Array(count*6)
  const meter=new MasterMeter()
  for(let i=0;i<count;i++){
    const a=i>=32767?0:Math.round(2**21*Math.sin(2*Math.PI*i/48))
    const b=i===32767||i===32768?-(2**23):0
    body.set([a,a>>8,a>>16,b,b>>8,b>>16],6*i)
    meter.read(a/8388608,b/8388608)
  }
  const file=new Blob([waveHeader(2,count,24),body])
  const stats=await readMaster(file)
  expect(stats).toEqual(meter.finish())
  expect(stats.peakDb!).toBeGreaterThan(1)
  for(const invalid of [file.slice(0,-1),file.slice(0,-6),new Blob([waveHeader(2,count,24,44100),body]),
    new Blob([waveHeader(2,count,16),body]),new Blob([waveHeader(1,count*2,24),body]),new Blob()])
    await expect(readMaster(invalid)).rejects.toThrow(/complete stereo/)
})

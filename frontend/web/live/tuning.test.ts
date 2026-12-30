import {it,expect} from 'vitest'
import {detector,reading,tunerMeter} from './tuning'

for (const rate of [44100,48000]){
  it('measures quiet bass, guitar, voice and higher harmonics at '+rate,()=>{
    const detect=detector(rate)
    for (const hz of [32.704,41.203,82.407,110,196,293.665,440,880,1046.5]){
      const pcm=Float32Array.from({length:4096},(_,i)=>{
        const p=i*2*Math.PI*hz/rate
        return .02*Math.sin(p)+.011*Math.sin(2*p)+.04
      })
      expect(Math.abs(1200*Math.log2(detect(pcm)!/hz))).toBeLessThan(6)
    }
    expect(detect(new Float32Array(4096).fill(.3))).toBeUndefined()
    expect(detect(new Float32Array(4096))).toBeUndefined()
  })
}
it('displays signed deviations from the selected reference',()=>{
  expect(reading(442,442)).toMatchObject({note:'A4',cents:0,advice:'In tune'})
  expect(reading(438,440).advice).toBe('Tune up')
  expect(reading(444,440).advice).toBe('Tune down')
})

it('holds the last measured pitch briefly and distinguishes quiet input from irregular noise',()=>{
  const listen=tunerMeter(48000)
  const silence=new Float32Array(4096)
  const tone=Float32Array.from(silence,(_,i)=>.1*Math.sin(i*2*Math.PI*440/48000))
  let index=11
  const noise=Float32Array.from(silence,()=>((index=(index*16807)%2147483647)/2147483647-.5)*.2)
  expect(listen(silence,0)).toEqual({held:false,signal:'Quiet'})
  const result=listen(tone,100)
  expect(result.signal).toBe('Clear')
  expect(result.hz).toBeCloseTo(440,1)
  expect(listen(silence,420)).toEqual({held:true,signal:'Quiet',hz:result.hz})
  expect(listen(silence,421)).toEqual({held:false,signal:'Quiet'})
  expect(listen(noise,500)).toEqual({held:false,signal:'Unsteady'})
  expect(tunerMeter(48000)(silence,501).hz).toBeUndefined()
})

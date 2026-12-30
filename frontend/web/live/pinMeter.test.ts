import {expect,it} from 'vitest'
import {PinMeter,comparePins} from './pinMeter'

it('keeps the selected pin order, catches short peaks and resets each meter window',()=>{
  const pins=[8,3,6,1,7,5,2,4]
  const meter=new PinMeter(8,pins)
  const channels=Array.from({length:8},(_,i)=>new Float32Array(128).fill((i+1)/8))
  channels[6][91]=-1.25
  for(let i=0;i<32;i++){
    expect(meter.add(channels)).toBe(i===31?'ready':'more')
    channels[6][91]=0
  }
  expect([...meter.peaks]).toEqual([1,.375,.75,.125,1.25,.625,.25,.5])
  meter.reset()
  expect([...meter.peaks]).toEqual(Array(8).fill(0))
})

it('rejects a changed interface width, short buffers and invalid samples',()=>{
  const meter=new PinMeter(4,[4,2])
  const channels=Array.from({length:4},()=>new Float32Array(128))
  expect(meter.add(channels.slice(0,3))).toBe('invalid')
  channels[1][17]=NaN
  expect(meter.add(channels)).toBe('invalid')
  channels[1]=new Float32Array(16)
  expect(meter.add(channels)).toBe('invalid')
})

it('reports the relative peaks of selected pins without inferring channel isolation',()=>{
  const order=[4,2,8,1]
  expect(comparePins(order,[0,0,0,0])).toContain('No signal')
  expect(comparePins(order,[0,.1,0,0])).toContain('Input 2 was the only')
  expect(comparePins(order,[0,.25,.5,.125])).toBe('Input 8 peaked 6 dB above input 2.')
  expect(comparePins(order,[.8,.1,.8,.1])).toContain('Inputs 4 and 8 peaked within 1 dB')
  expect(comparePins([4],[1])).toBeUndefined()
  expect(order).toEqual([4,2,8,1])
})

it('compares a chosen input in recording order without mistaking silence, noise or clipping for a match',()=>{
  const pins=[4,2,3,1]
  expect(comparePins(pins,[0,0,0,0],4)).toMatch(/No signal/)
  expect(comparePins(pins,[.0003,0,0,0],4)).toMatch(/below/)
  expect(comparePins(pins,[1,0,0,0],4)).toMatch(/Clipping/)
  expect(comparePins(pins,[.4,.399,0,0],4)).toMatch(/within 1 dB/)
  expect(comparePins(pins,[.125,.25,.75,.5],4)).toMatch(/Expected input 4. Input 3 had the highest peak/)
  expect(comparePins(pins,[.125,.25,.75,.5],3)).toMatch(/Input 3 had the highest peak, as expected/)
})

import { expect,it } from 'vitest'
import { RATE } from '../session'
import { detectPitches } from './index'
import { checkRange,guidePages,splitNotes } from './pitchMask'
import { margin,page } from './separate'

const range={low:69,high:69,partials:4}
const length=95000
const hit={pitch:69,start:0,end:length/RATE,confidence:.9,velocity:90}
const tone=(hz:number,i:number)=>Math.sin(2*Math.PI*hz*i/RATE)
const mono=Float32Array.from({length},(_,i)=>.4*tone(440,i)+.2*tone(660,i))
const audio=[mono,mono.map(x=>-x)]

it('preserves stereo polarity, reconstructs the input and matches an uninterrupted window at a page boundary',()=>{
  const notes=[hit,{...hit,pitch:76}]
  const blocks=guidePages(notes,range,length)
  const output=new Float32Array(length)
  let error=0,phase=0
  for(let at=0;at<length;at+=page){
    const first=Math.min(margin,at), frames=Math.min(page,length-at)
    const sample=audio.map(p=>p.slice(at-first,at+frames+margin))
    const {focus,remainder}=splitNotes(sample,first,frames,{...range,notes:blocks[at/page],origin:at})
    output.set(focus[0],at)
    for(let i=0;i<frames;i++){
      phase=Math.max(phase,Math.abs(focus[0][i]+focus[1][i]))
      for(let ch=0;ch<2;ch++) error=Math.max(error,Math.abs(audio[ch][i+at]-focus[ch][i]-remainder[ch][i]))
    }
  }
  expect(error).toBeLessThan(1e-7)
  expect(phase).toBeLessThan(1e-7)
  const span=8192
  const center=splitNotes([mono.slice(page-span-margin,page+span+margin)],margin,2*span,{...range,
    // Center this window at the same absolute time as the seam. In this
    // local coordinate system the held notes began before the first frame.
    notes:notes.map(n=>({...n,start:n.start-(page-span)/RATE,end:n.end-(page-span)/RATE})),origin:0})
  expect(output.slice(page-span,page+span).every((v,i)=>v===center.focus[0][i])).toBe(true)
  const level=(hz:number)=>output.subarray(12000,60000).reduce((sum,x,i)=>sum+x*tone(hz,i+12000),0)*2/RATE
  expect(level(440)).toBeGreaterThan(.32)
  expect(Math.abs(level(660))).toBeLessThan(.001)
})

it('uses unquantized boundaries and rejects empty selections, bad windows and invalid analysis',()=>{
  const notes=[{...hit,start:.41,end:.68}]
  const {focus}=splitNotes([mono.slice(0,page)],0,page,{...range,origin:0,notes})
  expect(focus[0].slice(0,12000).every(v=>v===0)).toBe(true)
  expect(focus[0].slice(24000,27000).some(v=>v>.2)).toBe(true)
  expect(focus[0].slice(42000).every(v=>v===0)).toBe(true)
  expect(()=>guidePages([{...hit,pitch:70}],range,length)).toThrow(/No notes/)
  for(const change of [{end:0},{start:NaN},{end:3},{confidence:Infinity},{pitch:109}])
    expect(()=>guidePages([{...hit,...change}],range,length)).toThrow(/Invalid pitch/)
  for(const change of [{low:70},{high:109},{low:20},{partials:0},{partials:17},{partials:1.5}])
    expect(()=>checkRange({...range,...change})).toThrow(/harmonics/)
  expect(()=>splitNotes([new Float32Array([NaN])],0,1,{...range,origin:0,notes})).toThrow(/window/)
})

it('cancels before allocating a neural worker and bounds the source extent',async()=>{
  const abort=new AbortController()
  abort.abort()
  await expect(detectPitches(audio,{length,offset:0},{signal:abort.signal})).rejects.toMatchObject({name:'AbortError'})
  await expect(detectPitches(audio,{length:length+1,offset:0},{})).rejects.toThrow(/Invalid source/)
  expect(()=>detectPitches(audio,{length:180*RATE+1,offset:0},{})).toThrow(/three minutes/)
})

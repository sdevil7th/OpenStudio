import { RATE } from '../session'
import type { PageMixer } from '../stream/render'
import { PAGE_FRAMES } from '../stream/reader'
import type { RenderItem } from './plan'

export const outputRates=[32000,44100,48000,88200,96000] as const
export type OutputRate=typeof outputRates[number]
export const encodedFrames=(frames:number,rate:number=RATE)=>Math.max(1,Math.round(frames*rate/RATE))

// Offline only. A 128-tap Blackman-windowed sinc per distinct fractional
// sample. Index by integer time from the export boundary, never by floating
// additions. The two normalization passes visit exactly the same samples.
const radius=64
function table(rate:OutputRate) {
  const cutoff=.95*Math.min(1,rate/RATE)
  const bank=new Map<number,Float64Array>()
  for(let remainder=0;!bank.has(remainder);remainder=(remainder+RATE)%rate) {
    const taps=new Float64Array(radius*2)
    let sum=0
    for(let i=0;i<taps.length;i++) {
      const x=i-radius+1-remainder/rate, p=Math.PI*x
      const window=.42+.5*Math.cos(p/radius)+.08*Math.cos(2*p/radius)
      taps[i]=window*(x===0?cutoff:Math.sin(p*cutoff)/p)
      sum+=taps[i]
    }
    for(let i=0;i<taps.length;i++) taps[i]/=sum
    bank.set(remainder,taps)
  }
  return bank
}

export function converter(rate:OutputRate) {
  if(!outputRates.includes(rate)) throw Error('Unsupported WAV sample rate.')
  const bank=rate===RATE ? undefined : table(rate)
  return async function visit(mixer:PageMixer,item:RenderItem,
    consume:(l:Float32Array,r:Float32Array)=>void) {
    const length=item.to-item.from
    if(!bank) {
      for(let start=item.from;start<item.to;) {
        const {left,right}=await mixer.page(start,item.to,item)
        consume(left,right)
        start+=left.length
      }
      return
    }
    const frames=encodedFrames(length,rate)
    const stride=Math.floor((PAGE_FRAMES-2*radius)*rate/RATE)
    for(let first=0;first<frames;first+=stride) {
      const count=Math.min(frames-first,stride)
      const start=Math.max(0,Math.floor(first*RATE/rate)-radius+1)
      const stop=Math.min(length,Math.floor((first+count-1)*RATE/rate)+radius+1)
      // Overlap is re-read from the immutable mix. Never read through the
      // selected edges. Extend edge samples inside the interpolator only.
      const source=await mixer.page(item.from+start,item.from+stop,item)
      const l=new Float32Array(count), r=new Float32Array(count)
      const last=source.left.length-1
      for(let i=0;i<count;i++) {
        const time=(first+i)*RATE
        const origin=Math.floor(time/rate)-start-radius+1
        const taps=bank.get(time%rate)!
        let a=0,b=0
        for(let k=0;k<taps.length;k++) {
          const j=Math.min(last,Math.max(0,origin+k))
          a+=taps[k]*source.left[j]
          b+=taps[k]*source.right[j]
        }
        l[i]=a
        r[i]=b
      }
      consume(l,r)
    }
  }
}

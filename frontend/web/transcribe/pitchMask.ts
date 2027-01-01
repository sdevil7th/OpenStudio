import { transform } from '../fft'
import type { Sound } from '../session'
import type { Detection } from './analysis'
import { margin,page } from './separate'

export interface NoteRange {low:number;high:number;partials:number}
export interface Guide extends NoteRange {notes:Detection[];origin:number}
export function checkRange({low,high,partials}:NoteRange) {
  if(!Number.isInteger(low) || !Number.isInteger(high) || low<21 || high>108 || low>high ||
     !Number.isInteger(partials) || partials<1 || partials>16)
    throw Error('Choose notes from A0 to C8 and 1–16 harmonics.')
}
const rate=48000, size=4096, hop=size/4, bins=size/2+1
const hann=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/size))
const edge=.035
// Supply the same active detections to every copy of a window at a page
// boundary. Append in detection order for stable summation across pages.
export function guidePages(notes:Detection[],range:NoteRange,length:number) {
  checkRange(range)
  const blocks:Detection[][]=Array.from({length:Math.ceil(length/page)},()=>[])
  let matched=false
  for(const note of notes) {
    const {pitch,start,end,confidence}=note
    if(!Number.isInteger(pitch) || pitch<21 || pitch>108 || !Number.isFinite(start) || start<0 ||
       !Number.isFinite(end) || end<=start || end>length/rate || !Number.isFinite(confidence) || confidence<0 || confidence>1)
      throw Error('Invalid pitch analysis. Try another section.')
    if(pitch>=range.low && pitch<=range.high) matched=true
    const first=Math.max(0,Math.floor(((start-edge)*rate-size)/page))
    const last=Math.min(blocks.length-1,Math.floor(((end+edge)*rate+size)/page))
    for(let i=first;i<=last;i++) blocks[i].push(note)
  }
  if(!matched) throw Error('No notes detected in that range. Widen the range or choose a clearer passage.')
  return blocks
}

// Basic Pitch supplies note boundaries, never generated audio. Apply one
// mask to both original channels. At shared partials the other active notes
// compete for the same bins, so an overtone is not counted twice.
export function splitNotes(samples:Sound,first:number,frames:number,guide:Guide) {
  checkRange(guide)
  if(![1,2].includes(samples.length) || !Number.isSafeInteger(frames) || frames<=0 || frames>page ||
     !Number.isSafeInteger(first) || first<0 || first>margin || !Number.isSafeInteger(guide.origin) ||
     guide.origin<0 || guide.origin%page || guide.notes.length>65536 ||
     samples.some(p=>p.length!==samples[0].length || p.length<first+frames || p.length>frames+2*margin ||
      !p.every(x=>Number.isFinite(x) && Math.abs(x)<=16))) throw Error('Invalid window for note separation.')
  const target=new Float64Array(bins),other=target.slice()
  const real=new Float64Array(size),imag=real.slice()
  const focus=samples.map(()=>new Float32Array(frames))
  for(let base=hop-size;base<frames;base+=hop) {
    const t=(guide.origin+base+size/2)/rate
    target.fill(0)
    other.fill(0)
    let active=false
    for(const hit of guide.notes) {
      const envelope=Math.min(1,1+(t-hit.start)/edge,1+(hit.end-t)/edge)
      if(envelope<=0) continue
      const selected=hit.pitch>=guide.low && hit.pitch<=guide.high
      const binsForNote=selected?target:other
      active ||= selected
      const fundamental=440*2**((hit.pitch-69)/12)*size/rate
      for(let h=1;h<=guide.partials;h++) {
        const center=fundamental*h
        if(center>=bins) break
        const width=Math.hypot(1.15,center*.012)
        const amplitude=envelope*hit.confidence/Math.sqrt(h)
        for(let k=Math.max(1,Math.floor(center-3*width));k<=Math.min(bins-1,Math.ceil(center+3*width));k++){
          const dx=(k-center)/width
          binsForNote[k]+=amplitude*Math.exp(-.5*dx*dx)
        }
      }
    }
    if(!active) continue
    for(let k=0;k<bins;k++) target[k]/=target[k]+other[k]+.06
    for(let ch=0;ch<samples.length;ch++) {
      imag.fill(0)
      for(let i=0;i<size;i++) real[i]=hann[i]*(samples[ch][first+base+i]??0)
      transform(real,imag)
      for(let i=0;i<size;i++) {
        const gain=target[Math.min(i,size-i)]
        real[i]*=gain
        imag[i]*=gain
      }
      transform(real,imag,true)
      for(let i=Math.max(0,-base);i<Math.min(size,frames-base);i++)
        focus[ch][i+base]+=real[i]*hann[i]/(1.5*size)
    }
  }
  const remainder=focus.map((plane,ch)=>plane.map((v,i)=>samples[ch][first+i]-v))
  return {focus,remainder}
}

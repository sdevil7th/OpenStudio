// Portable adaptation of Source/ClipTempoAnalyzer.h. Use a 100 Hz novelty
// curve at 12 kHz so every hop is an integer number of project frames.
import {refinePulse} from '../../src/utils/importTempo'
import { transform } from '../fft'
import { readFrames, RATE, type Source, type Sound } from '../session'

const size=1024, hop=120, fps=100, bins=size/2
const weights=[.35,.15,.35,.15]
const hann=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(size-1)))
const tenth=(bpm:number)=>Math.round(bpm*10)/10
const preference=(bpm:number)=>Math.exp(-.5*(Math.log2(bpm/120)/.9)**2)
const ratios=[.5,2/3,1,1.5,2,3]
export const weak='No repeated pulse stands out. Select a steadier range or use Tap tempo.'

function novelty(samples:Float32Array) {
  const n=1+Math.floor((samples.length/4-size)/hop)
  const real=new Float64Array(size), imag=new Float64Array(size)
  const average=new Float64Array(bins), prev=new Float64Array(bins)
  const bands=weights.map(()=>new Float64Array(n))
  const energies=new Float64Array(n), onset=new Float64Array(n)
  for(let frame=0;frame<n;frame++) {
    for(let i=0,j=frame*hop*4;i<size;i++,j+=4) {
      const v=(samples[j]+samples[j+1]+samples[j+2]+samples[j+3])*.25*hann[i]
      real[i]=v
      energies[frame]+=v*v
    }
    if(!Number.isFinite(energies[frame]))throw Error('Invalid audio samples.')
    imag.fill(0)
    transform(real,imag)
    for(let k=4;k<bins;k++) {
      const hz=k*12000/size
      if(hz>5000) break
      const magnitude=Math.sqrt(real[k]**2+imag[k]**2)
      average[k]=frame ? .97*average[k]+.03*magnitude:magnitude
      const level=Math.log1p(4*magnitude/Math.max(.0001,average[k]))
      if(frame && level>prev[k]) bands[hz<180?0:hz<800?1:hz<2500?2:3][frame]+=level-prev[k]
      prev[k]=level
    }
  }
  energies.sort()
  const high=energies[Math.floor(n*.98)]
  if(high<1e-10 || high-energies[Math.floor(n*.05)]<.01*high) return
  const prefix=new Float64Array(n+1)
  bands.forEach((band,k)=>{
    for(let i=0;i<n;i++) prefix[i+1]=prefix[i]+band[i]
    for(let i=0;i<n;i++) {
      const a=Math.max(0,i-50), b=Math.min(n,i+51)
      band[i]=Math.max(0,band[i]-(prefix[b]-prefix[a])/(b-a))
    }
    const scale=Math.max(1e-8,band.slice().sort()[Math.floor(n*.95)])
    for(let i=0;i<n;i++) onset[i]+=weights[k]*Math.min(3,band[i]/scale)
  })
  const threshold=Math.max(...onset)*.15
  let attacks=0
  for(let i=1;i<n-1;i++) if(onset[i]>threshold && onset[i]>onset[i-1] && onset[i]>=onset[i+1]) attacks++
  if(attacks>=4 && threshold>1e-6) return onset
}

function correlate(onset:Float64Array) {
  const n=onset.length, mean=onset.reduce((a,b)=>a+b,0)/n
  const curve=new Float64Array(Math.min(Math.floor(n/2),404))
  for(let lag=1;lag<curve.length;lag++) {
    let sum=0,left=0,right=0
    for(let i=lag;i<n;i++) {
      const a=onset[i]-mean, b=onset[i-lag]-mean
      sum+=a*b
      left+=a*a
      right+=b*b
    }
    curve[lag]=sum/Math.sqrt(Math.max(1e-20,left*right))
  }
  if(Math.max(...curve.subarray(25))<Math.max(.2,3/Math.sqrt(n*hop/size))) return
  function at(time:number) {
    const i=Math.floor(time), t=time-i
    if(i+2>=curve.length) return 0
    // Cubic interpolation prevents the grid from favouring integer lags.
    const a=curve[i-1],b=curve[i],c=curve[i+1],d=curve[i+2]
    return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)))
  }
  return Float64Array.from({length:1951},(_,i)=>{
    const lag=60*fps/(45+i/10)
    return Math.max(0,(at(lag)+.35*at(2*lag)+.15*at(3*lag))/1.5)
  })
}

export interface PulseSection { start:number; length:number; bpm:number; onset:Float64Array }
export interface PulseResult { rival?:number; bpm:number; strength:number; varied:boolean; choices:number[]; sections:PulseSection[] }

// Preview clicks mark quarter notes. Where a bar does not contain
// a whole number of quarters, give every click equal emphasis.
export function pulseGrouping(meter?:{numerator:number;denominator:number}) {
  const quarters=meter?meter.numerator*4/meter.denominator:4
  return Number.isInteger(quarters)?quarters:1
}

// Click phase is local to an audition. It never claims to locate a downbeat
// or moves an item on the project timeline.
export function pulsePhase(section:PulseSection,bpm:number) {
  const period=60/bpm, histogram=new Float64Array(128)
  for(let i=0;i<section.onset.length;i++) {
    const time=(i*hop+size*.7)/12000
    const index=Math.round(time/period*128)%128
    for(let j=-3;j<=3;j++) histogram[(index+j+128)%128]+=section.onset[i]*(4-Math.abs(j))
  }
  return histogram.indexOf(Math.max(...histogram))*period/128
}

function energy(audio:Float32Array) {
  let sum=0
  for(const v of audio) sum+=v*v
  if(!Number.isFinite(sum)) throw Error('Invalid audio samples.')
  return sum/audio.length
}

export async function measurePulse(source:Source|undefined, offset:number, frames:number, progress?:(done:number)=>void,
    read:(start:number,count:number)=>Promise<Sound>=(start,count)=>readFrames(source!,start,count)):Promise<PulseResult> {
  if(frames<3*RATE) throw Error('Select at least 3 seconds of audio.')
  const length=Math.min(frames,20*RATE,Math.max(6*RATE,Math.floor(frames/3)))
  const probes=[]
  for(let i=0;i<9;i++) {
    const center=Math.round((i+.5)*frames/9)
    const probe=Math.max(0,Math.min(frames-2*RATE,center-RATE))
    const power=(await read(offset+probe,2*RATE)).map(energy)
    const loudest=Math.max(...power)
    if(loudest>1e-10) probes.push({
      start:Math.max(0,Math.min(frames-length,center-Math.floor(length/2))),
      power:loudest,channel:power.indexOf(loudest)
    })
    progress?.((i+1)/36)
  }
  const sections:PulseSection[]=[], curves:Float64Array[]=[]
  const attempts:number[]=[]
  for(const {start,channel} of probes.sort((a,b)=>b.power-a.power)) {
    if(attempts.some(x=>Math.abs(x-start)<=.4*length)) continue
    attempts.push(start)
    const onset=novelty((await read(offset+start,length))[channel])
    const curve=onset && correlate(onset)
    if(curve && onset) {
      curves.push(curve)
      sections.push({start,length,bpm:0,onset})
    }
    progress?.(.25+.25*attempts.length)
    if(attempts.length===3) break
  }
  if(!sections.length) throw Error(weak)
  const grid=Array.from(curves[0],(_,i)=>{
    const bpm=45+i/10, evidence=curves.reduce((sum,c)=>sum+c[i],0)/curves.length
    return {bpm,i,evidence,score:evidence*preference(bpm)}
  }).sort((a,b)=>b.score-a.score)
  // Where half-time and double-time score almost equally, favour
  // the more frequent attack. Keep the other pulse available to audition.
  const first=grid[0]
  const best=grid.find(c=>Math.abs(c.bpm/first.bpm-2)<.02 && c.score>=first.score*.85) ?? first
  const {i,evidence,score}=best
  const attacks:number[]=[]
  for(const section of sections){
    const a=section.onset,threshold=.35*Math.max(...a)
    for(let k=1;k<a.length-1;k++){
      if(a[k]>threshold&&a[k]>a[k-1]&&a[k]>=a[k+1])
        attacks.push(section.start/RATE+(k*hop+size*.7)/12000)
    }
  }
  const bpm=refinePulse(best.bpm,attacks)
  if(evidence<.07) throw Error(weak)
  const family=sections.map((section,j)=>{
    const weight=(c:typeof grid[number])=>curves[j][c.i]*preference(c.bpm)
    section.bpm=grid.reduce((best,c)=>weight(c)>weight(best)?c:best).bpm
    return ratios.map(r=>r*section.bpm).reduce((a,b)=>Math.abs(a-bpm)<Math.abs(b-bpm)?a:b)
  })
  const varied=(Math.max(...family)-Math.min(...family))/bpm>=.04
  const other=grid.find(c=>ratios.every(r=>Math.abs(c.bpm/bpm/r-1)>.035))
  const strength=Math.min(varied ? .35:.88,.88*Math.min(1,evidence/.45)*(1-.55*Math.min(1,(other?.score??0)/score)))
  const choices=[bpm,tenth(bpm/2),tenth(bpm*2)].filter(n=>n>=20&&n<=300)
  if(other && other.score>.4*score) choices.push(other.bpm)
  const strongest=curves.reduce((max,c,j)=>c[i]>curves[max][i]?j:max,0)
  sections.unshift(...sections.splice(strongest,1))
  // Compare unweighted evidence, including half-time when a slower pulse was preferred.
  const rival=grid.reduce((max,c)=>Math.abs(c.bpm/bpm-1)>.025 ? Math.max(max,c.evidence/evidence) : max,0)
  return {bpm,strength,varied,choices,sections,rival}
}

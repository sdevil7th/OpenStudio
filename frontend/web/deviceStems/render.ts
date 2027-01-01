import { checkOverlap, hop, windowCount, type Overlap } from './checkpoint'
import { filter, resample } from '../longfiles/wav'
import { channels, type Choice } from './catalog'
import type { Stereo } from './spectrum'
import type { Progress } from './weights'

const down=filter(48000/44100),up=filter(44100/48000)
export interface Render {
  frames:number
  choice:Choice
  read(start:number,count:number):Promise<Float32Array[]>
  infer(signal:Stereo,progress:Progress):Promise<(Stereo|undefined)[]>
  resume?:Overlap
  emit(start:number,parts:Stereo[],tail?:Stereo[]):void|Promise<void>
  progress:Progress
}

function valid(a:Float32Array,count:number) {
  if(!(a instanceof Float32Array) || a.length!==count || !a.every(x=>Number.isFinite(x) && Math.abs(x)<=16))
    throw Error('Invalid audio during separation. No tracks changed.')
}

// Half-overlapped windows on the project's 48 kHz clock. Both window sizes
// have integral 44.1 kHz spans and hops. Keep only the unfinished half of
// the preceding result, including for the last, partially filled window.
export async function render({frames,choice,read,infer,emit,progress,resume}:Render) {
  if (!Number.isSafeInteger(frames) || frames<1 || frames>180*48000) throw Error('Choose up to three minutes.')
  const bs=choice.model==='bs-roformer-sw'
  const step=hop(choice),span=step*2
  const windows=windowCount(choice,frames)
  const indices=channels(choice)
  if(resume) {
    checkOverlap(choice,frames,resume)
    for(const pair of resume.tail) for(const plane of pair) valid(plane,step)
  }
  let pending:Stereo[]=resume?.tail??[]
  for(let w=(resume?.start??0)/step;w<windows;w++) {
    const start=w*step, count=Math.min(span,frames-start)
    const input=await read(start,count)
    if(input.length!==1 && input.length!==2) throw Error('Choose mono or stereo audio.')
    const n=Math.ceil(count*147/160)
    const padded=bs?Math.max(2048,Math.ceil(n/512)*512):176400
    const pair=input.map(plane=>{
      valid(plane,count)
      const values=new Float32Array(padded)
      values.set(resample(plane,0,0,n,48000,down,44100))
      return values
    })
    const result=await infer([pair[0],pair[1]??pair[0]],(p,stage)=>
      progress((w+p)/windows,windows===1?stage:`Window ${w+1}/${windows} · ${stage}`))
    if(result.length!==(bs?6:12)) throw Error('Incomplete model output.')
    const parts=indices.map(sources=>{
      const track=[0,1].map(c=>{
        const mixed=new Float32Array(padded)
        for(const source of sources){
          const lane=result[source]
          if(!lane)throw Error('Incomplete model output.')
          const plane=lane[c]
          valid(plane,padded)
          for(let i=0;i<padded;i++) mixed[i]+=plane[i]
        }
        const plane=resample(mixed,0,0,count,44100,up)
        valid(plane,count)
        return plane
      })
      return [track[0],track[1]] as Stereo
    })
    if(w>0) for(let i=0;i<step;i++) {
      const r=.5-.5*Math.cos(Math.PI*i/step)
      for(let k=0;k<parts.length;k++) for(let c=0;c<2;c++)
        parts[k][c][i]=pending[k][c][i]*(1-r)+parts[k][c][i]*r
    }
    if(w===windows-1) await emit(start,parts)
    else {
      pending=parts.map(([l,r])=>[l.slice(step),r.slice(step)])
      await emit(start,parts.map(([l,r])=>[l.slice(0,step),r.slice(0,step)]),pending)
    }
  }
}

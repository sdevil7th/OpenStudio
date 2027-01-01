// Streaming waveform-similarity overlap-add at 48 kHz. Source samples always
// play at unity pitch. Only the distance between grain starts changes. Keep
// one alignment for the entire interface, including inverted stereo and cues.
const hop=768, overlap=512, radius=384
export const lookahead=hop+overlap+radius+1
const fade=Float32Array.from({length:overlap},(_,i)=>.5-.5*Math.cos(Math.PI*i/(overlap-1)))

export class PitchStream {
  private ring:Float32Array[]
  private tails:Float32Array[]
  private mask:number
  private current=0
  private cursor=hop
  private first=true
  end=0
  constructor(channels:number,capacity=8192){
    if(capacity<8192 || (capacity&(capacity-1))) throw Error('Invalid stretch window.')
    this.mask=capacity-1
    this.ring=Array.from({length:channels},()=>new Float32Array(capacity))
    this.tails=Array.from({length:channels},()=>new Float32Array(overlap))
  }
  push(input:Float32Array[],count:number){
    for(let c=0;c<this.ring.length;c++){
      const dest=this.ring[c],src=input[c]
      for(let i=0;i<count;i++) dest[(this.end+i)&this.mask]=src[i]
    }
    this.end+=count
  }
  private correlation(channel:number,start:number,stride:number){
    const src=this.ring[channel],prev=this.tails[channel]
    let dot=0,energy=0
    for(let i=0;i<overlap;i+=stride){
      const a=src[(start+i)&this.mask],b=prev[i]
      energy+=a*a+b*b
      dot+=a*b
    }
    return energy>1e-18?2*dot/energy:0
  }
  private align(ideal:number){
    const lower=Math.max(0,ideal-radius,this.end-this.mask-1)
    const upper=Math.min(this.end-overlap,ideal+radius)
    if(this.first || upper<lower) return ideal
    if(ideal===this.current+hop) return ideal
    let channel=0,peak=0
    for(let c=0;c<this.tails.length;c++){
      let energy=0
      const tail=this.tails[c]
      for(let i=0;i<overlap;i+=4) energy+=tail[i]*tail[i]
      if(energy>peak){peak=energy;channel=c}
    }
    if(peak<1e-15) return ideal
    let best=Math.min(upper,ideal)
    for(let pass=0;pass<2;pass++){
      const stride=pass?1:7,lo=pass?Math.max(lower,best-6):lower,hi=pass?Math.min(upper,best+6):upper
      let score=this.correlation(channel,best,stride)-.004*Math.abs(best-ideal)/radius
      for(let pos=lo;pos<=hi;pos+=pass?1:6){
        const value=this.correlation(channel,pos,stride)-.004*Math.abs(pos-ideal)/radius
        if(value>score){best=pos;score=value}
      }
    }
    return best
  }
  resample(output:Float32Array[],dest:number,count:number,source:number,rate:number){
    for(let c=0;c<output.length;c++){
      const src=this.ring[c]
      for(let i=0;i<count;i++){
        const at=source+rate*i,index=Math.floor(at)
        const a=src[index&this.mask],b=index+1<this.end?src[(index+1)&this.mask]:a
        output[c][dest+i]=a+(b-a)*(at-index)
      }
    }
  }
  render(output:Float32Array[],dest:number,count:number,source:number,rate:number){
    let done=0
    while(done<count){
      if(this.cursor===hop){
        this.current=this.align(Math.round(source+done*rate))
        this.cursor=0
      }
      const take=Math.min(hop-this.cursor,count-done)
      for(let c=0;c<output.length;c++){
        const src=this.ring[c],tail=this.tails[c],out=output[c]
        for(let i=0;i<take;i++){
          const k=this.cursor+i,at=this.current+k
          let value=at<this.end?src[at&this.mask]:0
          if(!this.first && k<overlap) value=tail[k]+(value-tail[k])*fade[k]
          out[dest+done+i]=value
        }
        if(this.cursor+take===hop){
          for(let i=0;i<overlap;i++){
            const at=this.current+hop+i
            tail[i]=at<this.end?src[at&this.mask]:0
          }
        }
      }
      done+=take
      this.cursor+=take
      if(this.cursor===hop) this.first=false
    }
  }
}

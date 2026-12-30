import { nearestPitch, scaleMask, validMask } from '../pitchClasses'

// Monitor only, mono 48 kHz. All arrays are allocated before processing.
// Update squared differences incrementally on an 8:1 decimated signal.
// A fixed window keeps work independent of pitch and input level.
export interface Tuning {
  amount:number
  scale:string
  root:number
  mask?:number
  responseMs?:number
  mix?:number
}

export function tuningMask(settings:Tuning) {
  const {amount,scale,root,mask,responseMs,mix}=settings
  const base=scaleMask(root,scale)
  if (!Number.isFinite(amount) || amount<0 || amount>1 ||
      (mask!==undefined && !validMask(mask)) ||
      (responseMs!==undefined && (!Number.isInteger(responseMs) || responseMs<1 || responseMs>200)) ||
      (mix!==undefined && (!Number.isFinite(mix) || mix<0 || mix>1)))
    throw Error('Invalid monitor tuning.')
  return mask??base
}
export const vocalDelay=768
const windowSize=128, longest=82, delay=vocalDelay
export class VocalMonitor {
  private readonly ring=new Float32Array(2048)
  private readonly data=new Float64Array(256)
  private readonly diff=new Float64Array(longest+1)
  private readonly scores=new Float64Array(longest+1)
  private frame=0
  private decimated=0
  private average=0
  private sum=0
  private square=0
  private ratio=1
  private target=1
  private blend=0
  private voiced=false
  private wavelength=200
  private measured=200
  private phase=0
  private readonly mask:number
  private readonly response:number
  private readonly amount:number
  private readonly mix:number
  constructor(settings:Tuning) {
    this.mask=tuningMask(settings)
    this.amount=settings.amount
    this.mix=settings.mix??1
    // Preserve the original smoothing when no response was chosen.
    this.response=settings.responseMs===undefined ? .002 : 1-Math.exp(-1/(48*settings.responseMs))
  }
  // Fit the valley against original samples. At the top of the voice
  // range an integer lag on the coarse grid can miss almost a semitone.
  private cost(lag:number){
    let total=0
    for(let j=this.frame;j>this.frame-1024;j-=8){
      const x=this.ring[j&2047]-this.ring[(j-lag)&2047]
      total+=x*x
    }
    return total
  }
  private analyze(x:number){
    const n=this.decimated++,i=n&255,out=(n-windowSize)&255
    const a=this.data,prev=a[out]
    a[i]=x
    this.sum+=x-prev
    this.square+=x*x-prev*prev
    for(let k=1;k<=longest;k++){
      const fresh=x-a[(i-k)&255],old=prev-a[(out-k)&255]
      this.diff[k]+=fresh*fresh-old*old
    }
    if(n%32) return
    this.voiced=false
    this.target=1
    if(n<windowSize+longest||this.square-this.sum*this.sum/windowSize<.0005) return
    let total=0
    for(let k=1;k<=longest;k++){
      const error=Math.max(0,this.diff[k])
      total+=error
      this.scores[k]=total?error*k/total:1
      const j=k-1
      if(j<6) continue
      const mid=this.scores[j],left=this.scores[j-1],right=this.scores[k]
      if(mid>.14||mid>left||mid>=right) continue
      let best=8*j,min=this.cost(best)
      for(let lag=8*j-8;lag<=8*j+8;lag++){
        const score=this.cost(lag)
        if(score<min){best=lag;min=score}
      }
      const a=this.cost(best-1),b=this.cost(best+1),curve=a+b-2*min
      const length=best+(curve>0?Math.max(-.5,Math.min(.5,.5*(a-b)/curve)):0)
      const hz=48000/length
      if(hz<75||hz>950) return
      const midi=69+12*Math.log2(hz/440)
      const wanted=nearestPitch(midi,this.mask)
      this.target=2**((wanted-midi)*this.amount/12)
      this.measured=length
      this.voiced=true
      return
    }
  }
  private read(delayFrames:number){
    const whole=Math.floor(delayFrames),f=delayFrames-whole,p=this.frame-whole
    return this.ring[p&2047]*(1-f)+this.ring[(p-1)&2047]*f
  }
  // The analysis already computed the dry-input period. Expose only a
  // voiced reading, independent of target strength, bypass and smoothing.
  get voicedPeriod(){return this.voiced?this.measured:0}

  // The most recent tick advanced frame. Use its exact delayed dry sample
  // for live bypass, without another ring or a second analysis pass.
  alignedDry(){ return this.ring[(this.frame-1-delay)&2047] }
  tick(x:number){
    this.ring[this.frame&2047]=x
    this.average+=x
    if((this.frame&7)===7){this.analyze(this.average/8);this.average=0}
    this.ratio+=(this.target-this.ratio)*this.response
    this.wavelength+=(this.measured-this.wavelength)*.003
    this.blend+=((this.voiced?1:0)-this.blend)*.005
    // Two interpolated reads a period apart. At the wrap the outgoing
    // tap is silent. Unvoiced sections return to a constant delay.
    this.phase+=(this.ratio-1)/this.wavelength
    this.phase-=Math.floor(this.phase)
    const a=this.read(delay-this.phase*this.wavelength)
    const b=this.read(delay+(1-this.phase)*this.wavelength)
    const dry=this.read(delay)
    const corrected=a+(b-a)*this.phase
    this.frame++
    // Blend against the delayed dry read, never the current input.
    return dry+(corrected-dry)*this.blend*this.mix
  }
}

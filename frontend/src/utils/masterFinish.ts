// Shared by the desktop bridge, portable worklet and offline writer.
// Values describe our own processing. Keep legacy Tone presets unchanged.
export const styles={
  Universal:{description:'Balanced tone and gentle glue',low:.45,mid:0,high:.55,drive:.14,comp:.38,width:.03,attack:0},
  Fire:{description:'Weight, warmth and adjustable low mids',low:2.8,mid:-.35,high:.25,drive:.7,comp:.5,width:0,attack:.08},
  Clarity:{description:'Presence and air across the whole mix',low:-1,mid:1.15,high:1.6,drive:.1,comp:.2,width:.04,attack:0},
  Tape:{description:'Rounded peaks and a softer top end',low:1.1,mid:.45,high:-2.6,drive:.95,comp:.22,width:-.08,attack:0},
  Spiral:{description:'Crossed echoes and a diffuse stereo trail',low:-.4,mid:.1,high:.55,drive:.18,comp:.22,width:.12,attack:0},
  Natural:{description:'Acoustic detail with light peak control',low:-.2,mid:0,high:.35,drive:.04,comp:.06,width:0,attack:0},
  Cinematic:{description:'Deep bass and a spacious hall',low:1.9,mid:-.35,high:.5,drive:.08,comp:.12,width:.17,attack:.04},
  Spatial:{description:'Wider upper bands with a centered low end',low:0,mid:0,high:0,drive:.08,comp:.14,width:.48,attack:0},
  Punch:{description:'More attack and rhythmic contrast',low:.95,mid:-.5,high:1,drive:.3,comp:.26,width:.04,attack:.38}
}
export type FinishStyle=keyof typeof styles
export interface Finish {
  version:2; style:FinishStyle; amount:number; input:number; low:number; mid:number; high:number
  space:number; hiss:number; haze:number; bypass:boolean
}
export function preset(style:FinishStyle='Universal'):Finish{
  return {version:2,style,amount:65,input:0,low:0,mid:0,high:0,hiss:0,haze:style==='Fire'?25:0,
    space:style==='Spiral'?65:style==='Cinematic'?42:0,bypass:false}
}
export function checkFinish(raw:unknown):asserts raw is Finish {
  const t=raw as Finish
  if(!t||t.version!==2||typeof t.style!=='string'||!Object.prototype.hasOwnProperty.call(styles,t.style)||
    typeof t.bypass!=='boolean'||Object.keys(t).length!==11||
    ![t.amount,t.space,t.hiss,t.haze].every(n=>Number.isInteger(n)&&n>=0&&n<=100)||
    ![t.low,t.mid,t.high].every(n=>Number.isInteger(n)&&Math.abs(n)<=6)||
    !Number.isInteger(t.input)||Math.abs(t.input)>12) throw Error('Invalid master settings.')
}

const gain=(db:number)=>10**(db/20)
// Keep this order in sync with Source/StudioFinish.h.
export function finishParameters(t?:Finish,tempo=120){
  if(!t||t.bypass) return []
  checkFinish(t)
  const p=styles[t.style], amount=t.amount/100
  const space=t.style==='Spiral'||t.style==='Cinematic'?t.space/100*amount:0
  const bpm=Number.isFinite(tempo)&&tempo>=20&&tempo<=400?tempo:120
  const haze=t.style==='Fire'?t.haze*.025:0
  return [gain(t.input),gain(t.low+p.low*amount),gain(t.mid+(p.mid+haze)*amount),gain(t.high+p.high*amount),
    p.drive*amount,p.comp*amount,p.width*amount,p.attack*amount,space,
    t.style==='Spiral'?Math.min(.75,45/bpm):.083,t.style==='Spiral'?.47:.66,
    t.style==='Tape'?t.hiss*amount*.000008:0]
}

// Causal linked stereo processing. No allocations in sample(). Low and high
// split filters sum with their residual to unity when unboosted.
export class StereoFinish {
  private readonly a=1-Math.exp(-2*Math.PI*220/48000)
  private readonly b=1-Math.exp(-2*Math.PI*4200/48000)
  private readonly delayL=new Float32Array(48000)
  private readonly delayR=new Float32Array(48000)
  private readonly roomL=new Float32Array(1487)
  private readonly roomR=new Float32Array(1747)
  private n=0
  private lowL=0;private lowR=0;private highL=0;private highR=0
  private fast=0;private slow=0
  private seed=17
  private readonly p:number[]
  left=0;right=0
  constructor(t:Finish,tempo:number) {this.p=finishParameters({...t,bypass:false},tempo)}
  sample(l:number,r:number,mix=1){
    const p=this.p
    const x=l*p[0],y=r*p[0]
    this.lowL+=this.a*(x-this.lowL);this.lowR+=this.a*(y-this.lowR)
    this.highL+=this.b*(x-this.highL);this.highR+=this.b*(y-this.highR)
    const side=.5*p[6]*(x-this.lowL-y+this.lowR)
    let u=this.lowL*p[1]+(this.highL-this.lowL)*p[2]+(x-this.highL)*p[3]+side
    let v=this.lowR*p[1]+(this.highR-this.lowR)*p[2]+(y-this.highR)*p[3]-side
    const peak=Math.max(Math.abs(u),Math.abs(v))
    this.fast+=(peak-this.fast)*(peak>this.fast?.06:.001)
    this.slow+=(peak-this.slow)*.00032
    const factor=(1+p[7]*Math.max(0,this.fast-this.slow))/(1+p[5]*Math.max(0,this.fast-.18))
    u*=factor;v*=factor
    if(p[4]>0){u=Math.tanh(p[4]*u)/p[4];v=Math.tanh(p[4]*v)/p[4]}
    if(p[8]){
      const i=this.n%48000,j=(i+48000-Math.round(48000*p[9]))%48000
      const a=this.n%1487,b=this.n%1747
      const dl=this.delayL[j],dr=this.delayR[j],rl=this.roomL[a],rr=this.roomR[b]
      this.delayL[i]=(x-this.lowL)+dr*p[10];this.delayR[i]=(y-this.lowR)+dl*p[10]
      this.roomL[a]=dl+.45*rl+.28*rr;this.roomR[b]=dr+.45*rr-.28*rl
      const wet=p[8]/(1+this.fast)
      u+=wet*(dr*.43+rl*.3);v+=wet*(dl*.43+rr*.3)
      this.n++
    }
    if(p[11]){
      this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0
      const noise=p[11]*(this.seed/2147483648-1)*Math.min(1,this.slow*100)
      u+=noise;v+=noise
    }
    const trim=1/Math.max(1,Math.abs(u)/.89,Math.abs(v)/.89)
    this.left=l+(u*trim-l)*mix;this.right=r+(v*trim-r)*mix
  }
}

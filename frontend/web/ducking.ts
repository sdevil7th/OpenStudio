// The key is the dry clip sum before the fader and inserts. Even reciprocal
// assignments cannot feed the detector's output back into its input.
export interface Duck {key:string; threshold:number; depth:number; release:number; highPass?:number}
export function checkDuck(value:unknown,target:string):asserts value is Duck {
  const d=value as Duck
  if(!d || typeof d.key!=='string'||d.key===target||!d.key.length||d.key.length>128||
    Object.keys(d).some(k=>!['key','threshold','depth','release','highPass'].includes(k))||
    (d.highPass!==undefined && (!Number.isInteger(d.highPass)||d.highPass<20||d.highPass>500))||
    !Number.isInteger(d.threshold)||d.threshold< -60||d.threshold> -3||
    !Number.isInteger(d.depth)||d.depth<1||d.depth>24||
    !Number.isInteger(d.release)||d.release<40||d.release>1500)
    throw Error('Invalid sidechain settings.')
}

export interface DuckRoute extends Duck {input:number}
export function duckRoutes(tracks:readonly {id:string;duck?:Duck}[]){
  return tracks.map(t=>{
    if(!t.duck)return
    const input=tracks.findIndex(k=>k.id===t.duck!.key)
    // A deleted key stays offline until the owner reassigns it or uses Undo.
    if(input>=0)return {...t.duck,input}
  })
}

// Shared by the worklet and offline renderer at Studio's fixed 48 kHz.
// Second-order Butterworth high pass. Independent histories keep opposite
// polarity channels separate. No coefficients or buffers are built in sample().
export class KeyFilter {
  private readonly b:number
  private readonly a1:number
  private readonly a2:number
  private l1=0;private l2=0;private r1=0;private r2=0
  left=0;right=0
  constructor(hz:number){
    const k=Math.tan(Math.PI*hz/48000)
    this.b=1/(1+Math.SQRT2*k+k*k)
    this.a1=2*(k*k-1)*this.b
    this.a2=(1-Math.SQRT2*k+k*k)*this.b
  }
  reset(){this.l1=this.l2=this.r1=this.r2=this.left=this.right=0}
  sample(l:number,r:number){
    const x=l*this.b,y=r*this.b
    this.left=x+this.l1;this.right=y+this.r1
    this.l1=this.l2-2*x-this.a1*this.left
    this.r1=this.r2-2*y-this.a1*this.right
    this.l2=x-this.a2*this.left
    this.r2=y-this.a2*this.right
  }
}

export class DuckFollower {
  private readonly filter?:KeyFilter
  private gain=1
  private energy=0
  private readonly floor:number
  private readonly reduced:number
  private readonly release:number
  readonly key:number
  constructor(route:DuckRoute){
    this.key=route.input
    if(route.highPass)this.filter=new KeyFilter(route.highPass)
    this.floor=10**(route.threshold/10)
    this.reduced=10**(-route.depth/20)
    this.release=1-Math.exp(-4.6/(48*route.release))
  }
  reset(){this.energy=0;this.gain=1;this.filter?.reset()}
  sample(left:number,right:number){
    if(this.filter){
      this.filter.sample(left,right)
      left=this.filter.left;right=this.filter.right
    }
    this.energy+=(Math.max(left*left,right*right)-this.energy)/240
    const down=this.energy>=this.floor
    this.gain+=((down?this.reduced:1)-this.gain)*(down?.01:this.release)
    return this.gain
  }
}

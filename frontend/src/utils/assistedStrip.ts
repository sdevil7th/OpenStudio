// State for one independently owned channel strip. Never part of a user's insert list.
export type Role='Music'|'Lead'|'Bass'|'Drums'|'Backing'
export interface ChannelStripSettings {low:number;high:number;compression:number}
export interface AssistedMix {
  version:1
  originalDb:number
  originalPan:number
  appliedDb:number
  appliedPan:number
  role:Role
  strip?:ChannelStripSettings
}

function bounded(n:unknown,lo:number,hi:number){
  return typeof n==='number'&&n>=lo&&n<=hi
}
function checkStrip(v:ChannelStripSettings){
  if(!v || typeof v!=='object' || Array.isArray(v) || Object.keys(v).length!==3 ||
    !bounded(v.low,-3,3)||!bounded(v.high,-3,3)||!bounded(v.compression,0,1))
    throw Error('Invalid assisted channel EQ or dynamics.')
}
export function checkAssistedMix(raw:unknown):asserts raw is AssistedMix {
  const t=raw as AssistedMix
  if(!t||t.version!==1||Array.isArray(t)||Object.keys(t).length!==(t.strip===undefined?6:7)||
    !['Music','Lead','Bass','Drums','Backing'].includes(t.role)||
    !bounded(t.originalDb,-60,12)||!bounded(t.appliedDb,-60,12)||
    !bounded(t.originalPan,-1,1)||!bounded(t.appliedPan,-1,1)||
    Math.abs(t.appliedDb-t.originalDb)>3.00001||Math.abs(t.appliedPan-t.originalPan)>.15001)
    throw Error('Invalid assisted track balance.')
  if(t.strip!==undefined)checkStrip(t.strip)
}
export function withoutStrip(mix:AssistedMix):AssistedMix {
  const next={...mix}
  delete next.strip
  return next
}
export function stripParameters(v?:ChannelStripSettings) {
  if(v===undefined)return []
  checkStrip(v)
  return [Math.fround(10**(v.low/20)),Math.fround(10**(v.high/20)),Math.fround(v.compression)]
}
export function sameStrip(a?:ChannelStripSettings,b?:ChannelStripSettings) {
  return a?.low===b?.low&&a?.high===b?.high&&a?.compression===b?.compression
}

export interface Spectrum {low:number;high:number}
// Store only band energy ratios. Each sample window starts from a clear history.
export class BandProfile {
  private total=0
  private bass=0
  private air=0
  private readonly lo:number
  private readonly hi:number
  constructor(rate:number) {
    this.lo=1-Math.exp(-2*Math.PI*220/rate)
    this.hi=1-Math.exp(-2*Math.PI*4200/rate)
  }
  channel(pcm:Float32Array) {
    let bass=0,treble=0
    for(let i=0;i<pcm.length;i++){
      const x=pcm[i]
      bass+=this.lo*(x-bass)
      treble+=this.hi*(x-treble)
      this.total+=x*x
      this.bass+=bass*bass
      this.air+=(x-treble)*(x-treble)
    }
  }
  read():Spectrum|undefined {
    if(this.total>0&&Number.isFinite(this.total))return {low:this.bass/this.total,high:this.air/this.total}
  }
}

// Mirror Source/AssistedStrip.h. A linked follower drives both channels.
// No added latency, block allocations, source edits or audio-thread messages.
export class AssistedStrip {
  private readonly low:number
  private readonly high:number
  private readonly amount:number
  private readonly attack:number
  private readonly release:number
  private readonly lo:number
  private readonly hi:number
  private lowL=0;private lowR=0
  private highL=0;private highR=0
  private envelope=0
  left=0;right=0
  constructor(settings:ChannelStripSettings,rate=48000){
    const [a,b,c]=stripParameters(settings)
    this.low=a-1;this.high=b-1;this.amount=c
    this.lo=1-Math.exp(-2*Math.PI*220/rate)
    this.hi=1-Math.exp(-2*Math.PI*4200/rate)
    this.attack=1-Math.exp(-1/(.003*rate))
    this.release=1-Math.exp(-1/(.08*rate))
  }
  reset(){
    this.lowL=this.lowR=this.highL=this.highR=this.envelope=this.left=this.right=0
  }
  sample(x:number,y:number){
    this.lowL+=this.lo*(x-this.lowL);this.lowR+=this.lo*(y-this.lowR)
    this.highL+=this.hi*(x-this.highL);this.highR+=this.hi*(y-this.highR)
    const l=x+this.lowL*this.low+(x-this.highL)*this.high
    const r=y+this.lowR*this.low+(y-this.highR)*this.high
    const peak=Math.max(Math.abs(l),Math.abs(r))
    this.envelope+=(peak-this.envelope)*(peak>this.envelope?this.attack:this.release)
    const gain=1/(1+this.amount*Math.max(0,this.envelope-.18))
    this.left=l*gain;this.right=r*gain
  }
}

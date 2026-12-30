import {DuckFollower,duckRoutes,type DuckRoute} from '../ducking'
import {AssistedStrip,type ChannelStripSettings} from '../../src/utils/assistedStrip'
import {StereoFinish,type Finish} from '../../src/utils/masterFinish'
import {ToneFilter,toneGains} from '../render/tone'
import { LanePlayer, type Curves, type Touch } from './lanePlayer'
import { projectFrame, type Span } from './range'
import { channelSample, type Send } from '../channels'
import { signalPath } from '../groups'
import { extraReadings, MasterMeter } from './masterMeter'
import type { Session } from '../session'

export interface Split {paths:Int8Array;silent:Uint8Array;left:Int8Array;right:Int8Array;gain:Float32Array}
export interface Levels {
  preFx?:Uint8Array
  ducks?:(DuckRoute|undefined)[]
  strips?:(ChannelStripSettings|undefined)[]
  finish?:Finish;tempo?:number
  // Stereo coefficients for L→L, R→R, L→R, R→L. Bus routing stays fixed
  // while the transport owns this particular graph.
  split?:Split
  gains:Float32Array
  routes:Int8Array
  offsets:Uint8Array
  curves:Curves[]
  sends:({bus:number} & Curves | undefined)[]
}
export interface Channels { left:Float32Array; right:Float32Array }
export function levels(doc:Session):Levels {
  const solo=doc.tracks.some(t=>t.soloed)
  // One matrix for each main and send path. A negative route taps the
  // signal after inserts, before the automation, fader and track pan.
  const n=doc.tracks.length
  const size=doc.tracks.reduce((sum,t)=>sum+1+(t.sends?.length??0),0)
  const gains=new Float32Array(size*4+3*n+3)
  gains.set(toneGains(doc.tone),gains.length-3)
  const routes=new Int8Array(size)
  const preFx=new Uint8Array(size)
  const offsets=new Uint8Array(n+1)
  const sends:Levels['sends']=[]
  let route=0
  doc.tracks.forEach((track,i)=>{
    offsets[i]=route
    const fx=track.inserts
    const j=size*4+i*3
    gains[j]=(fx?.width??1)/2
    gains[j+1]=fx?.drive??0
    gains[j+2]=fx && !fx.bypass ? fx.mix : 0
    function path(send?:Send) {
      const {mask,gain,left,right,pre}=signalPath(doc,track,solo,send)
      sends.push(send && !track.bypassAutomation?
        track.sendLines?.find(b=>b.bus===send.bus) ?? {bus:send.bus} : undefined)
      if(send?.preFx)preFx[route]=1
      routes[route]=pre?-mask:mask
      const k=4*route++
      const l=gain*left,r=gain*right
      gains[k]=doc.masterMono?l*.5:l
      gains[k+1]=doc.masterMono?r*.5:r
      if(doc.masterMono) { gains[k+2]=l*.5; gains[k+3]=r*.5 }
    }
    path()
    for(const send of track.sends??[]) path(send)
  })
  offsets[n]=route
  return {preFx,ducks:duckRoutes(doc.tracks),strips:doc.tracks.map(t=>t.assistedMix?.strip),finish:doc.tone?.finish,tempo:doc.tempo,gains,routes,offsets,sends,curves:doc.tracks.map(t=>t.bypassAutomation?{}:
    {automation:t.automation,panLine:t.panLine})}
}

const transition=240 // five milliseconds at the fixed session rate

// AudioWorklet side. No disk access, promises or growing storage in render.
// Peaks measure each contribution to the master before the final limiter.
export class LiveMix {
  readonly peaks:Float32Array
  private readonly packet:Float32Array
  readonly count:number
  private readonly current:Float32Array
  private readonly target:Float32Array
  private readonly step:Float32Array
  private readonly buses=new Float32Array(8)
  private readonly routes:Int8Array
  private readonly offsets:Uint8Array
  readonly master=new MasterMeter()
  private readonly finish?:StereoFinish
  private readonly preFx:Uint8Array
  private readonly ducks:(DuckFollower|undefined)[]
  private readonly strips:(AssistedStrip|undefined)[]
  private nextFrame=-1
  private readonly toneL=new ToneFilter()
  private readonly toneR=new ToneFilter()
  private remaining=0

  private readonly sends:({bus:number;automation:LanePlayer;panLine:LanePlayer}|undefined)[]
  private readonly volume:LanePlayer[]
  private readonly pan:LanePlayer[]
  private readonly split?:Split
  constructor(initial:Levels,private readonly loop?:Span) {
    this.ducks=initial.curves.map((_,i)=>{
      const route=initial.ducks?.[i]
      if(!route)return
      if(!Number.isInteger(route.input)||route.input<0||route.input>=initial.curves.length||route.input===i)
        throw Error('Invalid live sidechain key.')
      return new DuckFollower(route)
    })
    this.strips=initial.curves.map((_,i)=>{
      const params=initial.strips?.[i]
      return params && new AssistedStrip(params)
    })
    if(initial.finish) this.finish=new StereoFinish(initial.finish,initial.tempo??120)
    this.split=initial.split
    if(this.split && [this.split.paths,this.split.silent,this.split.left,this.split.right,this.split.gain]
      .some(a=>a.length!==initial.routes.length))
      throw Error('Invalid hardware mix.')
    this.sends=initial.sends.map(bank=>bank && ({
      bus:bank.bus,automation:new LanePlayer(bank.automation,1),panLine:new LanePlayer(bank.panLine,0),
    }))
    this.volume=initial.curves.map(c=>new LanePlayer(c.automation,1))
    this.pan=initial.curves.map(c=>new LanePlayer(c.panLine,0))
    this.count=initial.curves.length
    this.offsets=initial.offsets
    this.routes=initial.routes
    this.preFx=initial.preFx??new Uint8Array(this.routes.length)
    if(this.preFx.length!==this.routes.length||!this.preFx.every((v,i)=>!v||v===1&&this.routes[i]<0))
      throw Error('Invalid pre-FX send.')
    if (this.count<1 || this.count>32 || this.sends.length!==this.routes.length || this.offsets.length!==this.count+1 ||
      this.offsets[0]!==0 || this.offsets[this.count]!==this.routes.length ||
      !this.offsets.every((v,i,a)=>!i || (v>a[i-1] && v<=a[i-1]+5)) ||
      !this.routes.every(n=>n>=-15 && n<=15)) throw Error('Invalid mix routing.')
    this.packet=new Float32Array(this.count+5+extraReadings)
    this.peaks=this.packet.subarray(0,this.count+5)
    const length=this.routes.length*4+this.count*3+3
    this.target=new Float32Array(length)
    this.current=new Float32Array(length)
    this.step=new Float32Array(length)
    if (!this.change(initial.gains)) throw Error('Invalid initial mix.')
    this.current.set(initial.gains)
    this.remaining=0
  }
  meterPacket() {
    this.master.publish(this.packet)
    return this.packet
  }
  touch({track,lane,value,bus}:Touch) {
    if(this.loop || !Number.isInteger(track) || track<0 || track>=this.count ||
      (lane!=='panLine' && lane!=='automation') ||
      (value!==null && (!Number.isFinite(value) || value>1 || value<(lane==='panLine'?-1:0)))) return false
    if(bus!==undefined) {
      for(let i=this.offsets[track]+1;i<this.offsets[track+1];i++) {
        const bank=this.sends[i]
        if(bank && bank.bus===bus) {
          bank[lane].touch(value)
          return true
        }
      }
      return false
    }
    const line=lane==='automation'?this.volume:this.pan
    line[track].touch(value)
    return true
  }
  change(gains:Float32Array) {
    if (!(gains instanceof Float32Array) || gains.length!==this.target.length) return false
    const tone=gains.length-3
    for(let i=0;i<gains.length;i++){
      const v=gains[i]
      if(!Number.isFinite(v)) return false
      if(i===tone||i===tone+1){if(v<-.7||v>1.7) return false}
      else if(Math.abs(v)>1 || (i>=this.routes.length*4 && v<0)) return false
    }
    this.target.set(gains)
    for(let i=0;i<gains.length;i++) this.step[i]=(gains[i]-this.current[i])/transition
    this.remaining=transition
    return true
  }
  render(source:Channels, stride:number, from:number, left:Float32Array, right:Float32Array, dest:number, frames:number, start:number, outputs?:Float32Array[]) {
    const g=this.current, buses=this.buses, n=this.count, peaks=this.peaks
    for (let s=0;s<frames;s++) {
      if(this.remaining>0) {
        if (--this.remaining===0) g.set(this.target)
        else for(let k=0;k<g.length;k++) g[k]+=this.step[k]
      }
      const frame=projectFrame(this.loop,start+s)
      const seek=frame!==this.nextFrame
      this.nextFrame=frame+1
      let l=0,r=0
      buses.fill(0)
      for (let i=0;i<n;i++) {
        const offset=i*stride+from+s, j=this.routes.length*4+i*3
        const scale=this.volume[i].read(frame),pan=this.pan[i].read(frame)
        const dryL=source.left[offset],dryR=source.right[offset]
        const wet=g[j+2]
        let a=wet?channelSample(dryL,dryR,g[j]*2,g[j+1],wet):dryL
        let b=wet?channelSample(dryR,dryL,g[j]*2,g[j+1],wet):dryR
        const strip=this.strips[i]
        if(strip){
          if(seek)strip.reset()
          strip.sample(a,b)
          a=strip.left;b=strip.right
        }
        const duck=this.ducks[i]
        if(duck){
          if(seek)duck.reset()
          const index=duck.key*stride+from+s
          const factor=duck.sample(source.left[index],source.right[index])
          a*=factor;b*=factor
        }
        const postL=a*scale*(1-Math.max(0,pan)), postR=b*scale*(1+Math.min(0,pan))
        let sumL=0,sumR=0
        for(let path=this.offsets[i];path<this.offsets[i+1];path++) {
          const route=this.routes[path], k=4*path
          // The dry sum already includes item gain and fades. Send-specific
          // gain, pan, phase, automation and the destination still apply.
          const raw=this.preFx[path]
          let u=raw?dryL:route<0?a:postL, v=raw?dryR:route<0?b:postR
          const bank=this.sends[path]
          if(bank) {
            const send=bank.automation.read(frame), balance=bank.panLine.read(frame)
            u*=send*(1-Math.max(0,balance))
            v*=send*(1+Math.min(0,balance))
          }
          const x=u*g[k]+v*g[k+3],y=v*g[k+1]+u*g[k+2]
          if(this.split){
            if(this.split.silent[path]) continue
            const pair=this.split.paths[path]
            if(pair){
              const lOut=this.split.left[path], rOut=this.split.right[path], level=this.split.gain[path]
              if(lOut>=0) outputs![lOut][dest+s]+=x*level
              if(rOut>=0) outputs![rOut][dest+s]+=y*level
            }
            if(pair<=0){l+=x;r+=y}
          }
          sumL+=x
          sumR+=y
          // Walk set bits only. The master receives this path just once.
          for(let mask=Math.abs(route);mask;mask&=mask-1) {
            const bus=2*(31-Math.clz32(mask & -mask))
            buses[bus]+=x
            buses[bus+1]+=y
          }
        }
        if(!this.split){l+=sumL;r+=sumR}
        peaks[i]=Math.max(peaks[i],Math.abs(sumL),Math.abs(sumR))
      }
      if(this.finish){
        this.finish.sample(l,r,g[g.length-1])
        l=this.finish.left;r=this.finish.right
      } else {
        l=this.toneL.sample(l,g,g.length-3)
        r=this.toneR.sample(r,g,g.length-3)
      }
      this.master.read(l,r)
      for (let i=0;i<4;i++) peaks[n+i]=Math.max(peaks[n+i],Math.abs(buses[i*2]),Math.abs(buses[i*2+1]))
      peaks[n+4]=Math.max(peaks[n+4],Math.abs(l),Math.abs(r))
      left[dest+s]=Math.max(-1,Math.min(1,l))
      right[dest+s]=Math.max(-1,Math.min(1,r))
    }
  }
}

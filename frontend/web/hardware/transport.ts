import {RATE,type Session} from '../session'
import type {Span} from '../stream/range'
import type {Output} from './ports'
import {audibleIds,score,silence,type ScoreSettings} from './score'
import {ControllerState} from './controllerState'

export interface Connection extends ScoreSettings {port:Output}

// Control-thread scheduling only. The first worklet quantum supplies an
// absolute context sample, including a short silent lead-in for external I/O.
export const leadFrames=6144
const ahead=80
export function origin(ctx:AudioContext,anchor:number,now:number){
  let stamp:AudioTimestamp|undefined
  try{stamp=ctx.getOutputTimestamp?.()}catch{/* Driver timestamp unavailable. Use the base estimate below. */}
  if(stamp?.performanceTime && stamp.contextTime && stamp.performanceTime<=now+10 &&
      now-stamp.performanceTime<250 && Math.abs(stamp.contextTime-ctx.currentTime)<.5)
    return stamp.performanceTime+(anchor/RATE-stamp.contextTime)*1000
  // A stale or unsupported output timestamp permits only an estimate.
  // Firefox 153 on macOS can block synchronously reading outputLatency
  // after capture starts. Never wait for a driver query on this path.
  const base=Number.isFinite(ctx.baseLatency) && ctx.baseLatency>0 ? ctx.baseLatency : 0
  return now+1000*(anchor/RATE-ctx.currentTime+base)
}

export function cleanup(port:Output,used:number[],stop:boolean,hard=false,off:number[][]=[],expression:boolean|ReadonlySet<number>=false,
  controls=port.deliveredControls){
  let ok=true
  const clearingSince=performance.now()
  try{port.clear()}catch{ok=false}
  controls?.advance(performance.now(),clearingSince)
  const send=(bytes:number[])=>{try{port.send(bytes)}catch{ok=false}}
  if(stop) send([0xfc])
  for(const note of off) send(note)
  for(const channel of used){
    for(const bytes of silence(channel,hard)) send(bytes)
    const expressive=expression===true || expression&&expression.has(channel)
    if(expressive){ send([208|channel,0]);send([176|channel,74,64]) }
    controls?.release(channel,expressive,send)
  }
  if(ok)controls?.clear()
  return ok
}

export class Performance {
  private plan:ReturnType<typeof score>
  private next:ReturnType<ReturnType<typeof score>['events']['next']>
  private timer?:ReturnType<typeof setInterval>
  private began=false
  private closed=false
  private releaseOK=true
  private zero=0
  private last=0
  private beat=0
  private speed=1
  private chasing=false
  private baseFrame=0
  private readonly keys=new Map<number,number>()
  private readonly scheduledControls?:ControllerState
  private drained?:(ok:boolean)=>void
  constructor(private readonly route:Connection,doc:Session,private start:number,
    private readonly stop:number,private readonly loop:Span|undefined,private readonly interrupt:(error:string)=>void){
    this.baseFrame=start
    if(!route.port.heartbeat&&!route.port.deliveredControls)this.scheduledControls=new ControllerState()
    this.plan=score(doc,route,start,stop,loop)
    this.next=this.plan.events.next()
  }
  motion(ctx:AudioContext,sample:number,frame:number,speed:number){
    if(this.closed) return
    this.speed=speed
    this.chasing=true
    const projected=sample-(frame-this.baseFrame)/speed
    if(!this.began) this.arm(ctx,projected)
    else this.zero=origin(ctx,projected,performance.now())+this.route.offset
  }
  arm(ctx:AudioContext,anchor:number){
    if(this.closed || this.began) return
    const now=performance.now()
    this.zero=origin(ctx,anchor,now)+this.route.offset
    this.last=now
    this.began=true
    this.timer=setInterval(()=>this.pump(performance.now()),15)
    this.pump(now)
  }
  // A mute/solo change must also silence pending hardware notes. Rebuild
  // the remaining passage from the current position, preserving clock phase.
  update(doc:Session,now=performance.now()){
    if(this.closed) return
    const ids=audibleIds(doc,this.route)
    if(ids.join('|')===this.plan.ids.join('|')) return
    try{
      const elapsed=this.began?Math.max(0,Math.ceil((now-this.zero)*RATE*this.speed/1000)):0
      const at=this.start+elapsed
      if(at>=this.stop) return
      const pos=this.loop?this.loop.from+(at-this.loop.from)%(this.loop.to-this.loop.from):at
      const plan=score(doc,this.route,pos,this.stop,this.loop)
      if(this.began && !this.reset(false)){
        this.releaseOK=false
        throw Error('MIDI port reset failed.')
      }
      this.zero+=elapsed*1000/(RATE*this.speed)
      this.baseFrame+=elapsed
      this.start=pos
      this.plan=plan
      this.next=plan.events.next()
      if(this.began) this.pump(now)
    }catch{this.fail()}
  }
  private fail(){
    this.finish(true)
    this.interrupt('MIDI output interrupted. Check the port, route density and device speed.')
  }
  pump(now:number){
    if(this.closed || !this.began) return
    try{
      if(now-this.last>150) throw Error('Missed MIDI deadline.')
      this.last=now
      this.scheduledControls?.advance(now)
      if(now>=this.beat){
        if(this.route.port.checkConnection?.()===false){
          this.finish(true)
          return
        }
        this.route.port.heartbeat?.()
        this.beat=now+250
      }
      let count=0
      while(!this.next.done){
        const {frame,data}=this.next.value
        const target=this.zero+(frame-this.start)*1000/(RATE*this.speed)
        if(target>now+(this.chasing?28:ahead)) break
        if(target<now-45 || ++count>512) throw Error('MIDI overload.')
        this.route.port.send(data,Math.max(now,target))
        this.scheduledControls?.schedule(data,Math.max(now,target))
        // Retain pending releases until their timestamp. Stop can retract a
        // queued note-off. The native sender tracks actual wire writes itself.
        if(!this.route.port.heartbeat&&!this.route.port.heldNotes){
          const kind=data[0]>>4,key=((data[0]&15)<<7)|data[1]
          if(kind===9) this.keys.set(key,Infinity)
          else if(kind===8) this.keys.set(key,target)
        }
        this.next=this.plan.events.next()
      }
    }catch{this.fail()}
  }
  private reset(hard:boolean){
    const {port,clock}=this.route
    const now=performance.now()
    const off:number[][]=[]
    // For local timers rely on actual writes, not estimated deadlines.
    if(port.heldNotes)for(const key of port.heldNotes)off.push([128|(key>>7),key&127,0])
    for(const [key,until] of this.keys){
      if(until>=now) off.push([128|(key>>7),key&127,0])
    }
    this.keys.clear()
    return cleanup(port,this.plan.used,clock==='transport',hard,off,this.plan.expression,this.scheduledControls)
  }
  // The final worklet callback precedes the sound at the speakers. Drain
  // the scheduled tail on natural completion only. Stop and Panic preempt it.
  drain(){
    if(this.closed || !this.began || this.loop) return Promise.resolve(this.finish())
    const remaining=this.zero+(this.stop-this.start)*1000/(RATE*this.speed)-performance.now()
    if(remaining<=0) return Promise.resolve(this.finish())
    return new Promise<boolean>(resolve=>{
      const deadline=setTimeout(()=>this.finish(),Math.min(250,Math.ceil(remaining)+2))
      this.drained=ok=>{clearTimeout(deadline);resolve(ok)}
    })
  }
  finish(hard=false){
    if(this.closed) return this.releaseOK
    this.closed=true
    clearInterval(this.timer)
    const released=!this.began || this.reset(hard)
    this.releaseOK=this.releaseOK && released
    this.drained?.(this.releaseOK)
    this.drained=undefined
    return this.releaseOK
  }
}

// Validate and plan all destinations before any can send. A failure on one
// wire interrupts the shared transport and clears even the unaffected ports.
export class Ensemble {
  private players:Performance[]
  constructor(routes:Connection[],doc:Session,start:number,stop:number,loop:Span|undefined,interrupt:(why:string)=>void){
    let failed=false
    const stopAll=(reason:string)=>{
      if(failed) return
      failed=true
      // Silence every destination before notifying the host. Host teardown
      // may be deferred while audio drains. Preserve a failed reset result.
      this.finish(true)
      interrupt(reason)
    }
    this.players=routes.map(route=>new Performance(route,doc,start,stop,loop,stopAll))
  }
  update(doc:Session){for(const player of this.players) player.update(doc)}
  arm(ctx:AudioContext,sample:number){for(const player of this.players) player.arm(ctx,sample)}
  motion(ctx:AudioContext,sample:number,frame:number,rate:number){
    for(const player of this.players) player.motion(ctx,sample,frame,rate)
  }
  finish(hard=false){
    let ok=true
    for(const player of this.players) if(!player.finish(hard)) ok=false
    return ok
  }
  async drain(){return (await Promise.all(this.players.map(p=>p.drain()))).every(Boolean)}
}

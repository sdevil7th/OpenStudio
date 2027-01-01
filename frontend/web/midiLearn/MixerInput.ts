import { EncoderMove, movement, type Encoder } from './encoder'
import type { Session } from '../session'
import type { LearnProps } from './MidiLearn'
import { inspectChannel } from './inspectChannel'
import { assign, bindingName, setCurve, type Curve, decode, down, Pickup, type Binding, type Layout, type Message } from './mapping'
import { destinations, scaled, threshold, type Destination } from './targets'

interface Panel {
  disconnect(message:string):void
  arm(value:boolean):void
  probe(value?:Message):void
  preview(value:boolean):void
  save(next:Binding[]):void
  report(message:string):void
}

// A MIDI gesture may carry several simultaneous controls. Preview a single
// immutable mix at display rate, then save one history entry after a pause.
// A changed source document invalidates the entire pending gesture.
export class MixerInput {
  private channel=0
  private paused=false
  private listening?:Destination
  private targets:Map<string,Destination>
  private pickup=new Map<string,Pickup>()
  private pressed=new Set<string>()
  private start=0
  private received=0
  private waiting=new Map<string,number>()
  private turns=new Map<string,EncoderMove>()
  private checking=false
  private probing=false
  private sample?:Message
  private sampleFrame?:number
  private draft?:Session
  private submitted?:Session
  private changes=new Set<string>()
  private timer?:ReturnType<typeof setTimeout>
  private frame?:number
  private feedback=''
  private closed=false
  private lastTransport=-Infinity
  private locked=false

  constructor(private props:LearnProps,private bindings:Binding[],private panel:Panel) {
    this.targets=destinations(props.doc)
  }

  sync(next:LearnProps,targets:Map<string,Destination>,paused:boolean) {
    const changed=this.props.doc!==next.doc
    const resumed=this.paused && !paused
    this.props=next
    this.targets=targets
    this.paused=paused
    if(changed || paused || next.live?.onStop?.current || next.transport.running && this.listening) {
      // A different UI commit previews its own mix before saving. Do not
      // overwrite it with the old document in that interval.
      if(this.draft || this.listening) this.cancel(!next.live?.saving)
    }
    if(changed || resumed && this.submitted) {
      this.turns.clear()
      if(this.submitted!==next.doc) this.pickup.clear()
      this.submitted=undefined
    }
  }

  copy(layout:Layout) {
    if(this.closed || document.hidden || this.locked || this.paused || this.checking || this.listening ||
       this.draft || this.props.transport.running || this.bindings.length || !layout.controls.length)return false
    for(const binding of layout.controls) {
      const target=this.targets.get(binding.target)
      if(!target || !('read' in target) || target.kind==='switch' || binding.kind!=='cc')return false
    }
    if(!layout.copy())return false
    this.clear()
    this.pickup.clear()
    this.pressed.clear()
    this.waiting.clear()
    this.bindings=layout.controls
    const until=performance.now()+300
    for(const b of this.bindings)this.waiting.set(b.target,until)
    return true
  }

  check(active:boolean) {
    if(this.closed || active && (this.draft || this.listening || this.paused || this.props.transport.running)) return false
    this.clear()
    this.pickup.clear()
    this.checking=active
    this.panel.report(active?'Move a CC or play a note. Assignments and feedback are paused.':
      'Check ended. Match absolute controls again.')
    return true
  }

  filter(channel:number) {
    this.channel=channel
    this.pickup.clear()
    this.pressed.clear()
    this.panel.report('Channel filter changed. Match absolute controls again.')
  }
  private finishProbe() {
    if(this.sampleFrame!==undefined) cancelAnimationFrame(this.sampleFrame)
    this.sampleFrame=undefined
    if(this.probing) {
      const sample=this.sample
      if(sample && this.listening && this.bindings.some(b=>b.target===this.listening?.id &&
        b.number===sample.number && b.channel===sample.channel))
        this.waiting.set(this.listening.id,performance.now()+300)
      this.panel.probe()
    }
    this.sample=undefined
    this.probing=false
  }
  learn(target?:Destination,relative=false) {
    this.finishProbe()
    this.listening=target
    this.probing=!!(target && 'read' in target && target.kind!=='switch' && relative)
    this.panel.arm(!!target)
    this.pickup.clear()
    this.panel.report(!target?'Learning cancelled.':target.kind==='switch' || !('read' in target)?
      'Press a pad or CC switch.':this.probing?'Turn one encoder slowly in both directions.':'Move an absolute CC knob or fader.')
  }
  confirm(encoder:Encoder) {
    if(!this.probing || !this.sample || !this.listening || this.closed || this.paused || this.locked) return
    this.catchControl(this.sample,performance.now(),encoder)
  }
  curve(target:string,value:Curve) {
    if(this.closed || this.paused || this.draft || this.locked || this.listening) return
    this.bindings=setCurve(this.bindings,target,value)
    this.pickup.delete(target)
    this.panel.save(this.bindings)
    this.panel.report('Response updated. Match the new pickup value before adjusting.')
  }

  unmap(target:string) {
    this.bindings=this.bindings.filter(item=>item.target!==target)
    this.pickup.delete(target)
    this.pressed.delete(target)
    this.waiting.delete(target)
    this.turns.delete(target)
    this.panel.save(this.bindings)
    this.panel.report('Assignment removed.')
  }

  private catchControl(m:Message,time:number,encoder?:Encoder) {
    const dest=this.listening!
    const button=dest.kind==='switch' || !('read' in dest)
    if(button && !down(m) || !button && m.kind!=='cc') return
    try {
      if(this.probing && !encoder) {
        // Freeze the CC and channel once chosen. Further messages only update
        // the display until the user verifies the format and explicitly saves.
        if(this.sample && (this.sample.number!==m.number || this.sample.channel!==m.channel)) return
        if(!this.sample) {
          assign(this.bindings,dest.id,m) // Check collisions before locking the probe.
          this.panel.report('Locked to '+bindingName(m)+'. Cancel learn to choose a different knob.')
        }
        this.sample=m
        if(this.sampleFrame===undefined) this.sampleFrame=requestAnimationFrame(()=>{
          this.sampleFrame=undefined
          this.panel.probe(this.sample)
        })
        return
      }
      this.bindings=assign(this.bindings,dest.id,m,encoder)
      this.finishProbe()
      this.listening=undefined
      this.panel.arm(false)
      this.panel.save(this.bindings)
      // Learning must not also change the sound. Ignore subsequent CCs in
      // this motion until a pause, and require release of a learned switch.
      if(button) this.pressed.add(dest.id)
      else this.waiting.set(dest.id,time+300)
      this.panel.report(bindingName(m)+' → '+dest.title+' · '+dest.label)
    } catch(e) { this.panel.report((e as Error).message) }
  }

  receive(data:Uint8Array|null,time:number) {
    if(this.closed) return
    if(data?.length===1 && data[0]===0xff) {
      this.close()
      this.panel.disconnect('MIDI system reset received. Reconnect the mixer to continue.')
      return
    }
    if(document.hidden) return
    const m=decode(data,this.checking?0:this.channel)
    const extra=!m&&this.checking?inspectChannel(data,this.channel):undefined
    if(!m&&!extra) return
    const now=performance.now()
    if(now-this.start>=1000) {this.start=now;this.received=0}
    if(++this.received>2048) {
      this.close()
      this.panel.disconnect('Too many MIDI events. Check for feedback before reconnecting.')
      return
    }
    if(!m){if(extra&&now-time<=500)this.queue(extra);return}
    const b=this.bindings.find(b=>b.channel===m.channel && b.kind===m.kind && b.number===m.number)
    if(b && !down(m)) this.pressed.delete(b.target)
    if(now-time>500) return
    if(this.checking) {
      const d=b && this.targets.get(b.target)
      // Suppress a held pad or a continuing encoder move across the end of
      // a check. Test messages must never cause a transport or mixer change.
      if(b && down(m)) this.pressed.add(b.target)
      if(b && m.kind==='cc') this.waiting.set(b.target,now+300)
      let suffix=this.channel && m.channel!==this.channel ? 'Filtered channel' :
        d ? d.title+' · '+d.label : b ? 'Unavailable in current mix':'Unassigned'
      if(d && 'read' in d && d.kind!=='switch' && b && (!this.channel || m.channel===this.channel)){
        if(b.encoder){
          const delta=movement(b.encoder,m.value)
          suffix+=' · Step '+(delta>0?'+':'')+delta+'%'
        }else{
          const match=threshold(d.kind,d.read(this.props.doc),b.curve)
          suffix+=m.value===match?' · At pickup':' · Pickup '+match+' · Move '+(m.value<match?'up':'down')
        }
      }
      this.queue(bindingName(m)+' · Value '+m.value+' · '+suffix)
      return
    }
    // Stop remains available while saving or moving a fader. A completed
    // burst on Play/Pause or Stop is saved before releasing the transport.
    if(!this.listening && b?.target==='stop' && this.props.transport.playing && down(m)) {
      if(this.pressed.has(b.target)) return
      this.pressed.add(b.target)
      this.finish()
      this.props.transport.stop()
      return
    }
    if(this.paused || this.locked || this.props.live?.onStop?.current) return
    if(this.listening) {this.catchControl(m,time);return}
    if(!b) return
    const d=this.targets.get(b.target)
    if(!d) return
    const current=this.draft??this.props.doc
    let value:number
    if(d.kind==='switch' || !('read' in d)) {
      if(!down(m) || this.pressed.has(d.id)) return
      this.pressed.add(d.id)
      if(!('read' in d)) {
        const {transport}=this.props
        if(d.kind==='stop' || !transport.duration || now-this.lastTransport<200) return
        if(this.draft && !transport.playing) {this.queue('Finish or cancel this move before using transport.');return}
        this.finish()
        this.lastTransport=now
        transport.play()
        return
      }
      value=1-d.read(current)
    } else {
      if(m.kind!=='cc') return
      const until=this.waiting.get(d.id)
      if(until!==undefined) {
        if(time<until) {this.waiting.set(d.id,Math.max(until,time+300));return}
        this.waiting.delete(d.id)
      }
      if(b.encoder) {
        const delta=movement(b.encoder,m.value)
        if(!delta) return
        let turn=this.turns.get(d.id)
        if(!turn) {turn=new EncoderMove(d.read(current));this.turns.set(d.id,turn)}
        value=turn.move(d.kind,delta)
        if(!this.draft && value===d.read(current)) this.turns.delete(d.id)
      } else {
        const match=threshold(d.kind,d.read(current),b.curve)
        let pickup=this.pickup.get(d.id)
        if(!pickup) {pickup=new Pickup();this.pickup.set(d.id,pickup)}
        if(!pickup.move(m.value,match)) {
          this.queue('Pickup · '+d.title+' · '+d.label+' · '+m.value+' → '+match)
          return
        }
        value=scaled(d.kind,m.value,b.curve)
      }
    }
    const message=d.title+' · '+d.label+' · '+(d.kind==='switch'?(value?'On':'Off'):Math.round(value*1000)/10+'%')
    if(value!==d.read(current)) {
      if(!this.draft) this.panel.preview(true)
      this.draft=d.write(current,value)
      this.changes.add(d.id)
      clearTimeout(this.timer)
      this.timer=setTimeout(()=>this.finish(),350)
    }
    this.queue(message)
  }

  private queue(message:string) {
    this.feedback=message
    if(this.frame!==undefined) return
    this.frame=requestAnimationFrame(()=>{
      this.frame=undefined
      this.panel.report(this.feedback)
      if(this.draft) this.props.live?.preview(this.draft)
    })
  }
  private finish() {
    if(this.closed || !this.draft) return
    if(document.hidden || this.paused || this.locked || this.props.live?.onStop?.current) {
      this.cancel()
      return
    }
    const next=this.draft
    const {doc,live,update}=this.props
    const changed=Array.from(this.changes).filter(id=>{
      const d=this.targets.get(id)
      return d && 'read' in d && d.read(next)!==d.read(doc)
    })
    if(!changed.length) {this.cancel();return}
    const d=this.targets.get(changed[0])!
    const description='MIDI · '+(changed.length>1?'mix gesture':d.title+' · '+d.label)
    this.clear()
    this.submitted=next
    this.panel.preview(false)
    const save=live?.commit??update
    save(next,description)
  }
  private clear() {
    if(this.frame!==undefined) cancelAnimationFrame(this.frame)
    this.frame=undefined
    clearTimeout(this.timer)
    this.turns.clear()
    this.finishProbe()
    this.changes.clear()
    this.draft=undefined
    this.listening=undefined
  }
  cancel(restore=true) {
    if(restore && this.draft) this.props.live?.preview(this.props.doc)
    this.clear()
    this.pickup.clear()
    this.panel.arm(false)
    this.panel.preview(false)
    this.panel.report('Move cancelled. Match absolute controls again.')
  }
  manual(active:boolean) {
    this.locked=active
    if(active && this.draft) this.cancel()
  }
  close() {
    if(this.draft) this.props.live?.preview(this.props.doc)
    this.probing=false
    this.clear()
    this.closed=true
  }
}

import {gestureSteps,neutral,stamp,trimGesture,type Zone} from './mpe'
import { compact,level } from './expression'
import {defaults,laneForCC,pointId,pointLimit,type Lane} from './controllerLanes'
import {starters} from './starters'
import { noteOn } from './controllerInput'
import { maxRollStrokes, noteLimit, PatternWorkLimit, validatePattern, type Pattern, type Note, type Control, type Gesture } from './pattern'

// A full take is still playable. The transport offers its captured prefix.
export class TakeFull extends Error {}

// Shared by every note in the pattern, including ordinary poly pressure.
// Must fit validatePattern and the fixed Studio rendering event buffer.
const gestureLimit=1024

// A single armed take. Keep the last value per lane per step, even when
// a wheel sends many messages in rapid succession. First strike sets zero.
export class MidiTake {
  private first?:number
  private last=0
  private steps:number
  private voices=new Map<number,{note:Note;channel:number;released:boolean;latched?:boolean}>()
  private sostenuto=new Set<number>()
  private pedals=new Set<number>()
  private zoneDamper=new Uint8Array(16)
  private zoneSostenuto=new Uint8Array(16)
  private zoneSoft=new Uint8Array(16)
  private softStrikes=new Set<Note>()
  private heldEnds=new Set<number>()
  private points=new Map<number,Control>()
  private changed=new Set<Lane>()
  private checkControllers(extra:number) {
    if(this.points.size+extra>pointLimit)
      throw new TakeFull('Recording stopped at the '+pointLimit+' controller point limit.')
  }
  private point(step:number,lane:Lane,value:number) {
    const id=pointId(step,lane)
    if (!this.points.has(id)) this.checkControllers(1)
    this.changed.add(lane)
    this.points.set(id,{lane,step,value})
  }
  private notes:Note[]=[]
  private lastHit=new Map<number,{note:Note;onset:number}>()
  private extras=0
  joined=0
  private repeatDrum(note:Note,onset:number,precise:number,velocity:number) {
    const last=note.roll?.at(-1)
    const lead=note.delay??0
    const tick=Math.min(119,this.quantize
      ? lead+Math.round((precise-onset)*120)
      : Math.round((precise-note.step)*120))
    if(tick<=(last?.tick??lead)){
      const hit=last??note
      hit.velocity=Math.max(hit.velocity,velocity)
      this.joined++
      return
    }
    if(this.count>=noteLimit(this.pattern.bars))throw new TakeFull('Hit limit reached. Recording stopped.')
    if((note.roll?.length??0)>=maxRollStrokes-1)
      throw new TakeFull('Recording stopped at eight hits on one pad in a step.')
    const roll=note.roll??=[]
    roll.push({tick,velocity})
    this.extras++
  }
  private members=new Map<number,Note>()
  private values=new Map<number,typeof neutral>()
  quantize=true
  zone?:Zone
  private armed=true
  constructor(readonly pattern:Pattern) { this.steps=pattern.bars*16 }
  align(time:number){
    if(!Number.isFinite(time)||time<0||this.started||!this.armed)throw Error('Cannot align a running take.')
    this.first=time
  }
  get started() { return this.first!==undefined }
  get count() { return this.notes.length+this.extras }
  get held() { return [...this.voices.keys()] }
  position(time:number) {
    return this.first===undefined ? 0 : Math.max(0,(time-this.first)*this.pattern.tempo/15000)
  }
  // MPE points are relative to the performed start. A loose take may
  // begin up to 119 ticks after its stored grid step.
  private gestureTime(note:Note) {
    const elapsed = this.position(this.last) - note.step - (note.delay ?? 0)/120
    return Math.max(0, Math.round(elapsed*4))
  }
  private gestureCount=0
  private checkSpace(extra:number) {
    if (this.gestureCount+extra>gestureLimit)
      throw new TakeFull('Recording stopped at the 1,024 per-note expression point limit.')
  }
  private gesture(note:Note,point:Gesture) {
    // Replacing a point in the same 64th is free even at capacity.
    if (note.mpe?.at(-1)?.at!==point.at) {
      this.checkSpace(1)
      ++this.gestureCount
    }
    stamp(note,point)
  }
  private checkReset(channel:number,manager:number,step:number) {
    // A member reset has no shared lane writes. A channel or manager
    // reset writes every changed lane plus bend and expression together.
    if ((manager<0 || channel===manager) && this.points.size+this.changed.size+2>pointLimit) {
      const lanes=new Set(this.changed)
      lanes.add('bend')
      lanes.add('expression')
      let needed=0
      for (const lane of lanes) if (!this.points.has(pointId(step,lane))) ++needed
      this.checkControllers(needed)
    }
    // CC121 may reset an entire zone in one packet. Preflight all fingers
    // before lifting pedals or overwriting any of their current points.
    if (this.gestureCount+this.voices.size<=gestureLimit) return
    let extra=0
    for (const held of this.voices.values()) {
      if (held.released || (channel!==manager && held.channel!==channel)) continue
      const point=held.note.mpe?.at(-1)
      if (!point?.keyPressure && this.members.get(held.channel)!==held.note) continue
      if (point?.at!==this.gestureTime(held.note)) ++extra
    }
    this.checkSpace(extra)
  }
  private release(pitch:number,step:number,panic=false) {
    const old=this.voices.get(pitch)
    if (!old) return
    const note=old.note
    // One sixteenth contains 120 MIDI ticks. Keep the end on the same
    // absolute clock as the strike, including pedal lifts and Stop.
    const end=Math.min(this.steps,step)
    if (this.quantize) note.length=Math.max(1,Math.round(end)-note.step)
    else {
      const ticks=Math.max((note.delay??0)+1,Math.round((end-note.step)*120))
      note.length=Math.ceil(ticks/120)
      const trim=note.length*120-ticks
      if(trim) note.releaseTrim=trim
    }
    if (this.zone && (old.released || panic || !this.armed))
      this.heldEnds.add(note.step+note.length-(note.releaseTrim??0)/120)
    // A snapped release can remove points at the end of a gesture. Return
    // those slots now so a later note can still use the complete budget.
    if (note.mpe) {
      const endPoint=gestureSteps(note)
      while (note.mpe.length && note.mpe[note.mpe.length-1].at>=endPoint) {
        note.mpe.pop()
        --this.gestureCount
      }
    }
    this.voices.delete(pitch)
    if(this.members.get(old.channel)===old.note){
      this.members.delete(old.channel)
      this.values.delete(old.channel)
    }
  }
  // The manager applies pedal and channel-mode messages to every member.
  // The pedal owns the sounding duration, not the member's finger gestures:
  // key-up frees that member immediately for a new note or pre-note bend.
  private lift(ch:number,pitch:number,edge:number) {
    const old=this.voices.get(pitch)
    if (!old || old.channel!==ch || old.released) return
    if (!this.pedals.has(ch) && !old.latched) return this.release(pitch,edge)
    old.released=true
    if (this.members.get(ch)===old.note) {
      this.members.delete(ch)
      this.values.delete(ch)
    }
  }
  private resetGesture(ch:number) {
    this.values.delete(ch)
    const voice=this.members.get(ch)
    if (voice) this.gesture(voice,{...neutral,at:this.gestureTime(voice)})
    for(const held of this.voices.values()) {
      if (held.channel!==ch || held.released || !held.note.mpe?.at(-1)?.keyPressure) continue
      this.gesture(held.note,{...neutral,at:this.gestureTime(held.note),keyPressure:true})
    }
  }
  private control(ch:number,cc:number,value:number,edge:number) {
    if (cc===64 && value>=64) { this.pedals.add(ch);return }
    if (cc===66 && value>=64) {
      if (this.sostenuto.has(ch)) return
      this.sostenuto.add(ch)
      for (const item of this.voices.values())
        if (item.channel===ch && !item.released) item.latched=true
      return
    }
    if (cc!==66) this.pedals.delete(ch)
    if (cc!==64) this.sostenuto.delete(ch)
    const panic=cc===120 || cc===123
    if (panic) this.values.delete(ch)
    if (cc===121) this.resetGesture(ch)
    for (const [key,item] of this.voices) {
      if (item.channel!==ch) continue
      if (cc!==64) item.latched=false
      if (panic || (item.released && !item.latched && !this.pedals.has(ch))) this.release(key,edge,panic)
    }
  }
  private zoneControl(manager:number,ch:number,cc:number,value:number,edge:number) {
    const source=cc===64?this.zoneDamper:cc===66?this.zoneSostenuto:undefined
    if (source) {
      source[ch]=value
      for(let i=0;i<16;i++) if(i!==manager && (manager===ch || i===ch))
        this.control(i,cc,Math.max(source[manager],source[i]),edge)
      return
    }
    // A zone reset clears all sources. A local reset must leave the
    // manager's held chord and the original sostenuto edge intact.
    for(let i=0;i<16;i++) if (manager===ch || i===ch) {
      this.zoneDamper[i]=this.zoneSostenuto[i]=0
      if (cc===121) this.zoneSoft[i]=0
      if (i===manager) continue
      if (manager===ch || cc!==121) this.control(i,cc,0,edge)
      else this.resetGesture(i)
      if (manager!==ch) {
        this.control(i,64,this.zoneDamper[manager],edge)
        this.control(i,66,this.zoneSostenuto[manager],edge)
      }
    }
  }
  receive(data: Uint8Array|null,time:number) {
    if (!this.armed || (this.first!==undefined&&time<this.first) || !Number.isFinite(time) || time<0 || !data ||
        !(data.length===3 || (data.length===2 && data[0]>>4===13)) ||
        data[1]>127 || data[2]>127) return
    const kind=data[0]>>>4,channel=data[0]&15,pitch=data[1],value=data[2]
    this.last=Math.max(this.last,time)
    const manager=this.zone==='lower'?0:this.zone==='upper'?15:-1
    const member=manager>=0 && channel!==manager
    if(kind===10){
      // Poly pressure belongs to the depressed key, never a released note
      // held by the pedal or a different input playing the same pitch.
      const held=this.voices.get(pitch)
      if (!held || held.channel!==channel || held.released || !this.pattern.starter ||
          !starters[this.pattern.starter]?.studio) return
      const at=this.gestureTime(held.note)
      if(member){
        const p={...this.values.get(channel)??neutral,pressure:value}
        this.gesture(held.note,{...p,at})
        this.values.set(channel,p)
      } else if(!this.zone){
        this.gesture(held.note,{...neutral,pressure:value,at,keyPressure:true})
      }
      return
    }
    if(member && (kind===14 || kind===13 || kind===11 && pitch===74)){
      const p={...this.values.get(channel)??neutral}
      if(kind===14) p.bend=(value<<7)+pitch-8192
      if(kind===13) p.pressure=pitch
      if(kind===11) p.slide=value
      const voice=this.members.get(channel)
      if(voice) this.gesture(voice,{...p,at:this.gestureTime(voice)})
      this.values.set(channel,p)
      return
    }
    if(this.zone&&!member&&(kind===8||kind===9)) return
    const attack=noteOn(data,this.pattern.voice,0,this.pattern.starter)
    if (attack && this.first===undefined) this.first=this.last
    const precise=this.position(this.last)
    if (precise>=this.steps) return
    const edge=this.quantize?Math.round(precise):precise,step=Math.min(this.steps-1,this.quantize?edge:Math.floor(precise))
    if (attack) {
      const saved=this.lastHit.get(pitch)
      // Quantize only the lead of a flam. The quieter and louder hits can
      // lie on opposite sides of the rounding boundary inside a single cell.
      if (this.pattern.voice==='drums' && saved && (saved.note.step===step ||
          saved.note.step===Math.floor(precise) && Math.floor(saved.onset)===Math.floor(precise))) {
        this.repeatDrum(saved.note,saved.onset,precise,attack.velocity)
        return attack
      }
      if(saved?.note.step===step){
        if(member)throw new TakeFull('Recording stopped at two independent bends on the same pitch and step.')
        // Pitched grid cells have one editable gesture. Keep the original
        // attack position, stronger velocity and final key lift.
        const note=saved.note
        note.velocity=Math.max(note.velocity,attack.velocity)
        delete note.releaseTrim
        this.voices.set(pitch,{note,channel,released:false})
        this.joined++
        return attack
      }
      if (this.count>=noteLimit(this.pattern.bars)) throw new TakeFull('Note limit reached. Recording stopped.')
      // Every new MPE note owns an initial point. Admit it before the
      // replacement strike can release an existing note on this member.
      if (member) this.checkSpace(1)
      const finger=member && this.members.get(channel)
      if(finger) this.lift(channel,finger.pitch,finger.pitch===pitch?step:edge)
      const previous=this.voices.get(pitch)
      if(member && previous && !previous.released && previous.channel!==channel) throw Error('Use distinct pitches for simultaneous MPE notes.')
      if (previous) this.release(pitch,step)
      const delay=this.quantize?0:Math.min(119,Math.round((precise-step)*120))
      const note={...attack,step,length:1,...(delay&&{delay})}
      if(member){
        if (this.zoneSoft[channel]>=64) this.softStrikes.add(note)
        this.members.set(channel,note)
        this.gesture(note,{at:0,...this.values.get(channel)??neutral})
      }
      this.notes.push(note)
      this.lastHit.set(pitch,{note,onset:precise})
      if (this.pattern.voice!=='drums') this.voices.set(pitch,{note,channel,released:false})
      return attack
    }
    if (this.pattern.voice==='drums') {
      // Kit pedals can arrive on a different channel from the pads. One
      // closure lane owns the whole instrument, including a pre-hit set.
      if (this.pattern.starter==='Acoustic kit' && kind===11) {
        if (pitch===4) this.point(step,'hat',value)
        else if (pitch===121 && this.changed.has('hat')) this.point(step,'hat',0)
      }
      return
    }
    if (kind===11 && pitch===121) this.checkReset(channel,manager,step)
    // Reserve the shared lift before releasing any keys. A full controller
    // lane must leave both the held notes and the recorded pedal intact.
    if (!member && kind===11 && (pitch===120 || pitch===123) && this.changed.has('damper'))
      this.point(step,'damper',0)
    if (kind===8 || kind===9 && !value) this.lift(channel,pitch,edge)
    if (member && kind===11 && pitch===67 && this.pattern.starter && starters[this.pattern.starter]?.studio)
      this.zoneSoft[channel]=value
    if (kind===11 && ([64,120,121,123].includes(pitch) || (pitch===66 && this.pattern.starter==='Concert grand'))) {
      if (this.zone) this.zoneControl(manager,channel,pitch,value,edge)
      else if(this.pattern.starter==='Concert grand') {
        for(let ch=0;ch<16;ch++){
          if(ch===channel || pitch===64 || pitch===66) this.control(ch,pitch,value,edge)
          else {
            // Piano panic lifts the shared damper, not other channels'
            // fingers, pressure or sostenuto. Reset lifts both pedals.
            this.control(ch,64,0,edge)
            if (pitch===121) this.control(ch,66,0,edge)
          }
        }
      } else this.control(channel,pitch,value,edge)
    }
    if(member) return
    if (kind===11 && pitch===121) {
      for(const lane of this.changed) this.point(step,lane,defaults[lane])
      this.point(step,'bend',0)
      this.point(step,'expression',127)
    }
    if (kind===14) this.point(step,'bend',(value<<7)+pitch-8192)
    if (kind===11 && pitch===11) this.point(step,'expression',value)
    const studio=this.pattern.starter && starters[this.pattern.starter]?.studio
    if(studio){
      if (kind===13) this.point(step,'pressure',pitch)
      if (kind===11) {
        const lane=laneForCC(pitch)
        if (lane==='modulation' || lane==='soft' || lane==='timbre' ||
            (lane==='damper' && studio.model===12)) this.point(step,lane,value)
      }
    }
  }
  private reducedCount?:number
  get retainedAfterLimit() { return this.reducedCount }
  finish(time:number) {
    if (!this.armed || !this.notes.length) throw Error('Play a note before finishing the take.')
    this.armed=false
    const edge=this.position(Math.max(time,this.last))
    for (const pitch of this.voices.keys()) this.release(pitch,edge)
    const controls=compact([...this.points.values()])
    // Only the manager has controller lanes. A local soft strike uses the
    // same excitation scale as the bank, once even if both pedals are down.
    for (const note of this.softStrikes) if (level(controls,'soft',note.step)<64)
      note.velocity=Math.max(1,Math.round(note.velocity*.68))
    // A global full-damper run can cross a baked release after a member
    // panic, stopping mid-pedal or snapping a re-pedal to the same step.
    // Those holds are already in note lengths. Keep the other pedal runs
    // and partial depths, but do not sustain a released note a second time.
    let up=this.steps
    const ends=[...this.heldEnds]
    for(let i=controls.length-1;i>=0;i--) {
      const p=controls[i]
      if (p.lane!=='damper') continue
      if (p.value<64) up=p.step
      else if (ends.some(end=>p.step<=end && end<up)) p.value=0
    }
    const next={...this.pattern,notes:this.notes.map(trimGesture)}
    delete next.controls
    if (controls.length) next.controls=controls
    try { return validatePattern(next) }
    catch (error) {
      if (!(error instanceof PatternWorkLimit)) throw error
      // Search in strike order. Retain whole rolls, original releases and
      // all controls, including pedal lifts after the last retained attack.
      // With fixed timing and pedal lanes each extra note only adds cost.
      let low=1,high=next.notes.length-1
      let best:Pattern|undefined
      while (low<=high) {
        const count=Math.floor((low+high)/2)
        try {
          best=validatePattern({...next,notes:next.notes.slice(0,count)})
          low=count+1
        } catch (reason) {
          if (!(reason instanceof PatternWorkLimit)) throw reason
          high=count-1
        }
      }
      if (!best) throw error
      this.reducedCount=best.notes.reduce((n,note)=>n+1+(note.roll?.length??0),0)
      return best
    }
  }
}

// Preserve every earlier event. Refuse collisions before touching the draft.
export function overdub(original:Pattern,take:Pattern){
  const points=new Map<string,Control>()
  for(const p of [...original.controls??[],...take.controls??[]]) points.set(p.step+'/'+p.lane,p)
  const controls=[...points.values()].sort((a,b)=>a.step-b.step||a.lane.localeCompare(b.lane))
  return validatePattern({...original,notes:[...original.notes,...take.notes],...(controls.length&&{controls})})
}

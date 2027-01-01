import {neutral,type Zone} from './mpe'
import type {EventNote,Part} from './midi'
import type {Control,Gesture,Voice} from './pattern'

export type ImportMode='auto'|'standard'|Zone
export interface Message {
  tick:number;channel:number;command:number;key:number;value:number
  note?:EventNote;control?:Control
}

// SMF only. Declare the lower zone with RPN 6, then deselect the RPN.
// File import never forwards setup or other file messages to a device.
export const zoneSetup=[0,176,101,0,0,176,100,6,0,176,6,15,0,176,101,127,0,176,100,127]

function zones(messages:Message[],mode:ImportMode){
  const low=mode==='lower',high=mode==='upper'
  let lower=low?15:0,upper=high?15:0
  // Index the last RPN 6 declaration on each tick. A format-1 file can put
  // setup on a different track after that tick's note-ons in stream order.
  const changes=new Map<number,{lower:number;upper:number}>()
  if (low || high) changes.set(messages[0]?.tick??0,{lower,upper})
  if(mode==='auto'){
    const rpn=[16383,16383]
    for(const e of messages){
      if(e.command!==11 || e.channel!==0 && e.channel!==15) continue
      const i=e.channel?1:0
      rpn[i]=select(rpn[i],e.key,e.value)
      if(e.key!==6 || rpn[i]!==6) continue
      if(e.value>15) throw Error('Use up to 15 MPE members per manager.')
      const at=changes.get(e.tick)??{lower,upper}
      if(i) upper=at.upper=e.value
      else lower=at.lower=e.value
      changes.set(e.tick,at)
    }
  }
  // Manager controllers have fixed lanes for the whole SMF. Only member
  // channels can change owners, and only after release (checked below).
  lower=upper=0
  for(const zone of changes.values()){
    if(zone.lower && zone.upper && zone.lower+zone.upper>14)
      throw Error('The two MPE zones overlap. Choose one zone or standard channels.')
    lower=Math.max(lower,zone.lower)
    upper=Math.max(upper,zone.upper)
  }
  if(lower && upper && (lower===15 || upper===15))
    throw Error('An MPE manager channel also acts as a member. Choose one zone or standard channels.')
  return {lower,upper,changes}
}
function select(old:number,key:number,value:number){
  if(key===101) return value*128+(old&127)
  if(key===100) return (old&16256)+value
  if(key===98 || key===99 || key===121) return 16383
  return old
}

function add(note:EventNote,at:number,state:typeof neutral){
  const list=note.mpe??=[]
  const prior=list.at(-1)
  if(prior?.at===at) list.pop()
  list.push({at,...state})
}

// Resolve normal MIDI after zone decoding. Key pressure is scoped by
// logical port, channel and pitch. A type 1 file can place pressure on a
// separate track. Skip orphan or ambiguous touches on overlapping unisons.
export function decodeKeyPressure(parts:Part[],ports:Map<number,Message[]>,ppq:number){
  if(![...ports.values()].some(events=>events.some(e=>e.command===10)))return
  const ordinary=new WeakSet<EventNote>()
  for(const part of parts)if(!part.zone&&part.voice!=='drums')
    for(const note of part.notes)ordinary.add(note)
  for(const messages of ports.values()){
    if(!messages.some(e=>e.command===10))continue
    const down=new Map<number,EventNote[]>()
    const touched=Array.from({length:16},()=>new Set<EventNote>())
    function pressure(note:EventNote,tick:number,value:number){
      const at=Math.round((tick-note.start)*16/ppq)
      const points=note.mpe??=[]
      if(points.at(-1)?.at===at)points.pop()
      points.push({at,bend:0,slide:64,pressure:value,keyPressure:true})
    }
    for(const {tick,channel,key,value,note,command} of messages.sort((a,b)=>a.tick-b.tick)){
      const id=channel*128+key
      if(note&&ordinary.has(note)){
        // At most one active note of this pitch per SMF track (64 tracks).
        const active=down.get(id)?.filter(n=>n.end>tick)??[]
        active.push(note)
        down.set(id,active)
      }else if(command===10){
        const active=down.get(id)?.filter(n=>n.end>tick)
        if(active?.length!==1)continue
        pressure(active[0],tick,value)
        if(value)touched[channel].add(active[0])
        else touched[channel].delete(active[0])
      }else if(command===11&&key===121){
        for(const n of touched[channel])if(n.end>tick)pressure(n,tick,0)
        touched[channel].clear()
      }
    }
  }
}

export function decodeZones(parts:Part[],ports:Map<number,Message[]>,mode:ImportMode,ppq:number,
  voiceFor:(ch:number,program:number)=>Voice){
  if(mode==='standard') return parts
  const group=new Map<Part,Part[]>()
  const byPort=new Map<number,Part[]>()
  for(const part of parts){
    const key=part.port??0
    let list=byPort.get(key)
    if(!list) byPort.set(key,list=[])
    list.push(part)
  }
  for(const [port,local] of byPort){
    const messages=ports.get(port)!
    messages.sort((a,b)=>a.tick-b.tick)
    const {lower,upper,changes}=zones(messages,mode)
    if(!lower && !upper) continue
    const owners=new Map<number,Part>()
    const origin=new WeakMap<EventNote,Part>()
    const channels=Array.from({length:16},(_,channel)=>{
      const manager=(lower>0&&channel===0)||(upper>0&&channel===15)
      const member=!manager&&((lower>0&&channel<=lower)||(upper>0&&channel>=15-upper))
      return {owner:manager?channel:-1,member,pedalFrom:Infinity,range:manager?2:48,rpn:16383,program:undefined as number|undefined,
        state:{...neutral},active:undefined as EventNote|undefined,touch:undefined as number|undefined}
    })
    for(const part of local){
      const channel=channels[part.channel-1]
      if(channel.owner!==-1) throw Error('A manager channel contains notes. Check the selected MPE zone or use standard channels.')
      if(!channel.member)continue
      group.set(part,[])
      for(const note of part.notes)origin.set(note,part)
    }
    for(const e of messages){
      const zone=changes.get(e.tick)
      if (zone) {
        changes.delete(e.tick)
        for (let n=0;n<channels.length;n++) {
          const member=channels[n]
          if(!member.member)continue
          const next=zone.lower>0&&n<=zone.lower?0:zone.upper>0&&15-n<=zone.upper?15:-1
          if(member.owner===next)continue
          if (member.active && (member.active.end>e.tick || member.active.end>=channels[member.owner].pedalFrom))
            throw Error('Changing MPE membership during a held note or sustain is unsupported. Release the note and pedal first.')
          member.owner=next
          member.program=undefined
          member.active=undefined
          member.touch=undefined
          member.state={...neutral}
          member.range=48
          member.rpn=16383
        }
      }
      const ch=channels[e.channel],manager=ch.owner
      if(manager===-1){
        if(ch.member&&e.note) throw Error('Changing MPE membership would mix ordinary and expressive notes on one channel. Choose standard channels.')
        continue
      }
      const master=e.channel===manager
      if(master && e.command===11 && (e.key===64 || e.key===121))
        ch.pedalFrom=e.key===64 && e.value>=64?Math.min(ch.pedalFrom,e.tick):Infinity
      if(e.command===12){ch.program=e.key;continue}
      if(e.command===11){
        ch.rpn=select(ch.rpn,e.key,e.value)
        if(e.key===6 && ch.rpn===0) ch.range=e.value
        if(e.key===38 && ch.rpn===0) ch.range=Math.floor(ch.range)+e.value/100
        // A manager reset reaches only its current members. Deselect the
        // parameter without changing its established wheel sensitivity.
        if(master&&e.key===121)for(const member of channels){
          if(!member.member||member.owner!==manager)continue
          member.rpn=16383
          member.state={...neutral}
          member.touch=undefined
          const current=member.active,last=current?.mpe?.at(-1)
          // Repeated resets of a neutral zone must not multiply one input
          // event into 15 identical gestures for every sustained chord.
          if(current&&current.end>e.tick&&last&&(last.bend||last.pressure||last.slide!==64))
            add(current,Math.round((e.tick-current.start)*16/ppq),member.state)
        }
      }
      if(e.command===14){
        const value=Math.round((((e.value<<7)+e.key)-8192)*ch.range/(master?2:48))
        if(value< -8192 || value>8191) throw Error('MPE bend exceeds the supported range. Reduce bend depth before importing.')
        if(master){e.control!.value=value;continue}
        ch.state.bend=value
      }else if(master) continue
      else if(e.note){
        if(ch.active && ch.active.end>e.tick) throw Error('An MPE member plays overlapping notes. Choose standard channels.')
        // One physical source can contribute to two independent parts.
        // Keep each manager's pedal and controller lane attached to its notes.
        let part=owners.get(manager)
        if(!part){
          const source=origin.get(e.note)!
          part={...source,zone:manager?'upper':'lower',channel:manager+1,notes:[],
            voice:voiceFor(manager,channels[manager].program ?? ch.program ?? 0)}
          owners.set(manager,part)
          group.get(source)!.push(part)
        }
        part.notes.push(e.note)
        ch.active=e.note
        ch.touch=undefined
        add(e.note,0,ch.state)
        continue
      }else if(e.command===10){
        if(ch.active?.pitch!==e.key || ch.active.end<=e.tick)continue
        ch.touch=e.value
      }else if(e.command===13){ch.state.pressure=e.key;ch.touch=undefined}
      else if(e.command===11 && e.key===74) ch.state.slide=e.value
      else if(e.command===11 && e.key===121){ch.state={...neutral};ch.touch=undefined}
      else continue
      if(ch.active && ch.active.end>e.tick)
        add(ch.active,Math.round((e.tick-ch.active.start)*16/ppq),ch.touch===undefined?ch.state:{...ch.state,pressure:ch.touch})
    }
  }
  return parts.flatMap(part=>group.get(part)??part)
}

// A pattern can hold only one note of a given pitch at once. Separate
// simultaneous unisons after decoding their member gestures and manager
// sustain so a second voice never truncates a pedal-held first one. Also
// account for distinct short strikes colliding on the editable 1/16 grid.
export function expressiveLayers(parts:Part[],ppq:number,steps:number) {
  const result:Part[]=[]
  for(const part of parts){
    if(!part.zone) { result.push(part);continue }
    const layers:EventNote[][]=[]
    const ends=new Map<number,{tick:number;step:number}[]>()
    for(const note of part.notes){
      const step=Math.min(steps-1,Math.round(note.start*4/ppq))
      const occupied=ends.get(note.pitch)??[]
      let lane=occupied.findIndex(end=>end.tick<=note.start && end.step<=step)
      if(lane<0)lane=occupied.length
      if(lane>=15) throw Error('More than 15 expressive voices share a pitch on this grid. Choose standard channels or thin the repeated notes.')
      const tick=note.heldUntil??note.end
      occupied[lane]={tick,step:Math.max(step+1,Math.round(tick*4/ppq))}
      ends.set(note.pitch,occupied)
      const notes=layers[lane]??=[]
      notes.push(note)
    }
    if(layers.length<=1) result.push(part)
    else layers.forEach((notes,i)=>result.push({...part,notes,layer:i+1}))
  }
  if(result.length>1024)throw Error('Choose a file with up to 1,024 track and port parts, including MPE layers.')
  return result
}

// Seek by binary search. Chase one prior gesture when an excerpt or a
// conductor window begins inside a note. Each new pattern owns its points.
export function expressionSlice(points:Gesture[]|undefined,skip:number,length:number){
  if(!points?.length) return {}
  const first=skip*4,last=first+length*4
  let lo=0,hi=points.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(points[mid].at<=first) lo=mid+1
    else hi=mid
  }
  const mpe:Gesture[]=[]
  if(lo) mpe.push({...points[lo-1],at:0})
  for(;lo<points.length && points[lo].at<last;lo++)
    mpe.push({...points[lo],at:points[lo].at-first})
  return mpe.length?{mpe}:{}
}

export function controlsFor(part:Part){return (part.port??0)*16+part.channel-1}

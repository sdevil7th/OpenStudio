import {performed} from '../instruments/drumTiming'
import {memberMessages,neutral} from '../instruments/mpe'
import {localStep} from '../instruments/pattern'
import type {Clip} from '../session'

export const receiverRanges=[2,12,24,48,96]
export const combined=(lane:string)=>lane==='bend'||lane==='pressure'||lane==='timbre'
interface Wire {
  from:number;to:number;channel:number;transpose:number
  send(frame:number,data:number[]):void
}

// MPE member bend is ±48 semitones and pattern bend is ±2. Combine the
// physical interval before quantizing once for the receiving instrument.
const unit=(bend:number)=>bend/(bend<0?8192:8191)
function pitch(global:number,note:number,range:number){
  const semitones=2*unit(global)+48*unit(note)
  // With a centred global wheel, +12/+24 st round to 2048/4096 in the
  // positive half of a ±48 st member wheel. Accept only rounding error,
  // never an extra wheel tick or overflow from a combined expression.
  const rounding=global===0&&note>0?24/8191:0
  if(!Number.isFinite(semitones)||Math.abs(semitones)>range+rounding)
    throw Error('The combined bend exceeds ±'+range+' st. Match a wider range on the receiver and in Studio, or use MPE.')
  return Math.min(8191,Math.round(semitones*(semitones<0?8192:8191)/range))
}

// A standard receiver has one pitch wheel, pressure and CC74 per channel.
// Inspect the same clipped intervals for validation and playback. An overlap
// is unsafe even when just one of the two notes carries expression.
export function monoLayer(clip:Clip,range:number,wire?:Wire){
  const p=clip.pattern!
  if(p.voice==='drums')throw Error('Use a pitched instrument for single-voice expression.')
  const from=wire?Math.max(clip.start,wire.from):clip.start
  const to=wire?Math.min(clip.start+clip.length,wire.to):clip.start+clip.length
  const at=(step:number)=>clip.start+localStep(p,step)-clip.offset
  const controls=p.controls?.filter(c=>combined(c.lane)).map(c=>({...c,frame:at(c.step)}))??[]
  let until=from,w=0,global=0,pressure=0,colour=64,played=false
  for(const n of performed(p).slice().sort((a,b)=>a.step-b.step)){
    const start=Math.max(from,at(n.step)),end=Math.min(to,at(n.step+n.length))
    if(end<=start)continue
    if(start<until)throw Error('Two notes overlap on one channel. Split the voices into separate layers or use MPE.')
    until=end
    played=true
    const points=n.mpe??[]
    const time=(i:number)=>i<points.length?at(n.step+points[i].at/4):Infinity
    let local=neutral,index=0,frame=start
    while(frame<end){
      // Chase both streams at the actual clipped attack. Apply points
      // sharing a frame together, avoiding an intermediate out-of-range bend.
      let wheel=false,touch=false,timbre=false
      while(w<controls.length&&controls[w].frame<=frame){
        const point=controls[w++]
        if(point.lane==='bend'){global=point.value;wheel=true}
        if(point.lane==='pressure'){pressure=point.value;touch=true}
        if(point.lane==='timbre'){colour=point.value;timbre=true}
      }
      const previous=index
      while(time(index)<=frame)local=points[index++]
      const bend=pitch(global,local.bend,range)
      if(wire){
        // Channel pressure adds to finger pressure. Each colour lane is
        // centred on 64. Clip their sums once to the receiver's 7-bit range.
        const messages=memberMessages(wire.channel,{bend,
          pressure:Math.min(127,pressure+local.pressure),
          slide:Math.max(0,Math.min(127,colour+local.slide-64))})
        const gesture=frame===start||index!==previous
        if(gesture||wheel)wire.send(frame,messages[0])
        if(gesture||touch)wire.send(frame,messages[1])
        if(gesture||timbre)wire.send(frame,messages[2])
      }
      frame=Math.min(controls[w]?.frame??Infinity,time(index))
    }
    if(wire){
      const key=n.pitch+wire.transpose
      if(!Number.isInteger(key)||key<0||key>127)throw Error('Transposition is outside the MIDI range.')
      wire.send(start,[144|wire.channel,key,n.velocity])
      wire.send(end,[128|wire.channel,key,0])
    }
  }
  if(played&&wire){
    if(pressure)wire.send(to,[208|wire.channel,0])
    if(colour!==64)wire.send(to,[176|wire.channel,74,64])
  }
  return played
}

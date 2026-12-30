import {performed} from '../instruments/drumTiming'
import {memberMessages,neutral} from '../instruments/mpe'
import {localStep} from '../instruments/pattern'
import type {Clip} from '../session'

export const receiverRanges=[2,12,24,48,96]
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
  const wheel=p.controls?.filter(c=>c.lane==='bend').map(c=>({frame:at(c.step),value:c.value}))??[]
  let until=from,w=0,global=0,played=false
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
      while(w<wheel.length&&wheel[w].frame<=frame)global=wheel[w++].value
      const previous=index
      while(time(index)<=frame)local=points[index++]
      const bend=pitch(global,local.bend,range)
      if(wire){
        const messages=memberMessages(wire.channel,{...local,bend})
        wire.send(frame,messages[0])
        if(frame===start||index!==previous){
          wire.send(frame,messages[1])
          wire.send(frame,messages[2])
        }
      }
      frame=Math.min(wheel[w]?.frame??Infinity,time(index))
    }
    if(wire){
      const key=n.pitch+wire.transpose
      if(!Number.isInteger(key)||key<0||key>127)throw Error('Transposition is outside the MIDI range.')
      wire.send(start,[144|wire.channel,key,n.velocity])
      wire.send(end,[128|wire.channel,key,0])
    }
  }
  return played
}

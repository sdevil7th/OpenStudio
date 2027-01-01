import { RATE, type Clip } from '../session'
import { checkBank, sampleKey, type Pad, type PadBank } from './padBank'

// Every mapped velocity layer must fit before we listen for any MIDI input.
// The audio graph pitches the original buffer, so budget unpitched samples.
export function checkKeyboard(bank:PadBank,clips:Clip[],indexes:Set<number>) {
  checkBank(bank)
  let frames=0
  for(const index of indexes) {
    const pad=bank[index]
    const clip=clips.find(c=>c.id===pad?.id)
    if(!clip || !pad?.keys) throw Error('Reassign the missing sample on pad '+(index+1)+'.')
    if(clip.length>30*RATE) throw Error('Trim pad '+(index+1)+' to 30 seconds or less.')
    const length=pad.loop && pad.cycle ? pad.cycle.to : clip.length
    if(length>clip.length) throw Error('Reset the loop markers on pad '+(index+1)+'.')
    frames+=length
    if(frames>48*RATE) throw Error('Keep the mapped samples within 48 seconds combined.')
  }
}

export function repairPad(pad:Pad,source:Clip) {
  const next={...pad,id:source.id}
  if(next.cycle && next.cycle.to>source.length) delete next.cycle
  return next
}

type Zone=NonNullable<ReturnType<typeof sampleKey>>
type Start=(key:Zone,note:number,id:string)=>boolean

// Separate ports own their own input session. Within a session, releases
// belong to the original channel + key, never to a newly resolved velocity.
export class SampleInput {
  private readonly pedal=new Set<number>()
  private readonly active=new Map<string,{channel:number;held:boolean}>()
  constructor(private readonly bank:PadBank,private readonly start:Start,private readonly stop:(id:string)=>void){}
  private end(id:string) {
    if(this.active.delete(id)) this.stop(id)
  }
  finished(id:string) {this.active.delete(id)}
  panic(){
    this.pedal.clear()
    for(const id of this.active.keys()) this.end(id)
  }
  receive(data:Uint8Array|null) {
    if(data?.length!==3 || data[1]>127 || data[2]>127) return
    const [status,note,value]=data, op=status&240, channel=status&15
    if(op===0xb0){
      if(note===64 && value>=64) {this.pedal.add(channel);return}
      if(note!==64 && note!==120 && note!==121 && note!==123) return
      this.pedal.delete(channel)
      for(const [id,voice] of this.active) {
        if(voice.channel===channel && (!voice.held || note===120 || note===123)) this.end(id)
      }
      return
    }
    if(op!==0x90 && op!==0x80) return
    const id='m'+channel+':'+note
    if(op===0x90 && value){
      this.end(id)
      const key=sampleKey(this.bank,note,value)
      if(key && this.start(key,note,id)) this.active.set(id,{channel,held:true})
      return
    }
    const voice=this.active.get(id)
    if(voice && this.pedal.has(channel)) voice.held=false
    else this.end(id)
  }
}

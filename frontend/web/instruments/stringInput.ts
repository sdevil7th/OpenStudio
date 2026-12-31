import {usesMembers} from './mpe'
import {noteLimit,type Pattern} from './pattern'
import type {MidiTake} from './take'
import {factoryStudio} from './starters'

export type FretTechnique='bend'|'hammer'|'slide'

export function savedTechnique(pattern:Pattern):FretTechnique {
  const glide=pattern.studio?.glide
  return !glide||pattern.notes.some(usesMembers)?'bend':glide<=25?'hammer':'slide'
}

// Use the instrument's own speed when it falls in the chosen articulation.
// Keep preview changes local. Only a kept take commits the new glide.
export function fretPattern(pattern:Pattern,technique:FretTechnique):Pattern {
  if (technique==='bend' || !pattern.starter) return pattern
  const settings=pattern.studio??factoryStudio(pattern.starter)
  const glide=technique==='hammer'
    ? (settings.glide>0 && settings.glide<=25 ? settings.glide : 12)
    : (settings.glide>25 ? settings.glide : 80)
  return {...pattern,studio:{...settings,glide}}
}

export const fretHints={
  bend:'Drag along a string to change pitch. Drag up or down to bend.',
  hammer:'Drag to a higher fret to hammer on or a lower fret to pull off. Lift to pick again.',
  slide:'Drag along one string to slide to a new fret. Lift to pick again.',
}

// Free timing stores 120 ticks per sixteenth. A fret transition sends on
// before off, but the sequencer plays off first at a tie. Keep that release
// one tick past the new attack so the recorded phrase stays connected.
export class FretTiming {
  private busyUntil=new Map<number,number>()
  private held=new Set<number>()
  private lastOn=-1
  private lastOff=0
  skipped=0
  full=false
  constructor(private take:MidiTake){}

  time(data:Uint8Array,time:number){
    const pitch=data[1]
    const position=this.take.position(time)
    const step=Math.floor(position)
    const ticks=position*120
    let target:number
    if(data[0]===144 && data[2]){
      if(this.take.count>=noteLimit(this.take.pattern.bars)){this.full=true;return}
      // The editor has a single slot per pitch and grid cell, even for
      // short notes. Refuse just the duplicate, never the rest of the take.
      if(step<(this.busyUntil.get(pitch)??0)){this.skipped++;return}
      const onset=Math.min(step*120+119,Math.round(ticks))
      target=Math.max(onset,this.lastOn+1,this.lastOff)
      if(target>=this.take.pattern.bars*16*120){this.skipped++;return}
      this.held.add(pitch)
      this.lastOn=target
      if(target===onset)return time
    }else{
      if(!this.held.delete(pitch))return
      target=Math.max(this.lastOn+1,Math.round(ticks))
      this.busyUntil.set(pitch,Math.ceil(target/120))
      this.lastOff=target
    }
    // Bias exact boundaries by a hundredth of one tick to protect floor()
    // from floating point error after converting back to milliseconds.
    return time+(target-ticks+.01)*125/this.take.pattern.tempo
  }
}

// Bend keeps a single MPE note per string. The connected techniques use
// overlapping notes on one ordinary channel so they reach the legato DSP.
export class StringInput {
  private strings=new Map<number,{key:number;at:number;bend:number}>()
  constructor(private send:(...bytes:number[])=>void|false,
    private show?:(notes:number[])=>void,private conflict?:()=>void,
    private technique:FretTechnique='bend'){}
  private display(){
    this.show?.(Array.from(this.strings.values(),s=>s.at))
  }
  private wheel(channel:number) {
    const s=this.strings.get(channel)
    if(!s)return
    const semitones=s.at-s.key+2*s.bend/(s.bend<0?8192:8191)
    const delta=Math.round(semitones*(semitones<0?8192:8191)/48)
    const value=Math.max(0,Math.min(16383,8192+delta))
    this.send(224|channel,value&127,value>>7)
  }
  play=(pitch:number,ch:number,velocity:number)=>{
    const down=this.strings.get(ch)
    if(this.technique!=='bend'){
      if(!down && this.strings.size)return
      // The recorder can refuse a second strike in an occupied grid cell.
      // Track the finger's new position but leave the prior key sounding.
      // Its real note-off belongs to the next accepted move or the lift.
      if(down?.key===pitch || this.send(144,pitch,velocity)===false){
        if(down)down.at=pitch
        return
      }
      this.strings.set(ch,{key:pitch,at:pitch,bend:0})
      if(down)this.send(128,down.key,0)
    }else if(down){
      down.at=pitch
      this.wheel(ch)
    }else{
      // The current pattern format identifies a note by pitch and onset.
      // Don't let one unsupported unison erase a player's whole take.
      if(this.conflict && [...this.strings.values()].some(s=>s.key===pitch)){
        this.conflict()
        return
      }
      this.strings.set(ch,{key:pitch,at:pitch,bend:0})
      this.send(144|ch,pitch,velocity)
    }
    this.display()
  }
  release=(pitch:number,ch:number)=>{
    const down=this.strings.get(ch)
    // Fretboard sends the old fret's key-up after entering the new fret.
    if(down?.at!==pitch)return
    this.strings.delete(ch)
    this.send(this.technique==='bend'?128|ch:128,down.key,0)
    this.display()
  }
  bend=(ch:number,value:number)=>{
    if(this.technique!=='bend')return
    const down=this.strings.get(ch)
    if(!down||down.bend===value)return
    down.bend=value
    this.wheel(ch)
  }
  clear=()=>{
    for(const [ch,s] of this.strings)this.release(s.at,ch)
  }
}

// A contact owns one MPE member. A horizontal move is a pitch trajectory
// on that same note. It must not retrigger the pick or bend a second string.
export class StringInput {
  private strings=new Map<number,{key:number;at:number;bend:number}>()
  constructor(private send:(...bytes:number[])=>void,
    private show?:(notes:number[])=>void,private conflict?:()=>void){}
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
    if(down){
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
    this.send(128|ch,down.key,0)
    this.display()
  }
  bend=(ch:number,value:number)=>{
    const down=this.strings.get(ch)
    if(!down||down.bend===value)return
    down.bend=value
    this.wheel(ch)
  }
  clear=()=>{
    for(const [ch,s] of this.strings)this.release(s.at,ch)
  }
}

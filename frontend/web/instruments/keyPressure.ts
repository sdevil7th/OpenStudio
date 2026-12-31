import type {Note} from './pattern'

// Ordinary polyphonic pressure addresses an existing pitch on its channel.
// Start after note-on and never allow the outgoing pressure of a trimmed key
// to reach a same-frame replacement. No channel reset or zone setup needed.
export function keyPressure(note:Note,start:number,end:number,time:(at:number)=>number,
  send:(at:number,value:number)=>void){
  if(!note.mpe)return
  let frame=-1,value=0
  for(const point of note.mpe){
    if(!point.keyPressure)continue
    const at=Math.max(start,time(point.at))
    if(at>=end)break
    if(frame>=0 && frame!==at)send(frame,value)
    frame=at
    value=point.pressure
  }
  if(frame>=0)send(frame,value)
}

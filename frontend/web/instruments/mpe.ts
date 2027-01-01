import type {Gesture,Note} from './pattern'

export type Zone='lower'|'upper'
export const neutral={bend:0,pressure:0,slide:64}

// Ordinary polyphonic aftertouch shares the pitch-local clock but does
// not require a zone or disable legato in the Studio bank.
export function usesMembers(note:Note) {
  return note.mpe?.some(p=>!p.keyPressure)??false
}

export function memberMessages(ch:number,p=neutral){
  const v=p.bend+8192
  return [[224|ch,v&127,v>>7],[208|ch,p.pressure],[176|ch,74,p.slide]]
}

// Allocate by sounding interval, including clipped notes chased on seek.
// Reserve the manager and never steal an active member from another layer.
export interface Attack {
  start:number;end:number;heldUntil?:number;key:number;note:Note;time:(at:number)=>number
}

// The manager pedal holds each released pitch on its member. Reusing that
// channel for the next bend would retune the held string as well. Points
// and attacks must use the same clock (wire frames or exported MIDI ticks).
// A note-off precedes any CC64 change at the same instant.
export function reserveDamper(notes:Attack[],points:{at:number;value:number}[],end:number){
  if(!points.length)return
  const edges=points.filter((p,i)=>!i || (p.value>=64)!==(points[i-1].value>=64))
  for(const note of notes){
    let lo=0,hi=edges.length
    while(lo<hi){
      const mid=(lo+hi)>>1
      if(edges[mid].at<note.end)lo=mid+1
      else hi=mid
    }
    if(lo&&edges[lo-1].value>=64)note.heldUntil=edges[lo]?.at??end
  }
}

export function expressive(zone:Zone,notes:Attack[],send:(at:number,data:number[],order:number)=>void,members=15){
  if(!Number.isInteger(members) || members<1 || members>15) throw Error('Choose 1 to 15 MPE member channels.')
  const free=new Float64Array(members)
  for(const {start,end,heldUntil,key,note,time} of notes.sort((a,b)=>a.start-b.start||a.key-b.key)){
    const index=free.findIndex(t=>t<=start)
    if(index<0) throw Error('MPE needs a free member channel. Release the damper earlier or reduce simultaneous notes to '+members+'.')
    const ch=zone==='lower'?index+1:14-index
    free[index]=heldUntil??end
    let state=neutral
    for(const point of note.mpe??[]){
      const at=time(point.at)
      if(at<=start) state=point
      else if(at<end) for(const data of memberMessages(ch,point)) send(at,data,1)
    }
    for(const data of memberMessages(ch,state)) send(start,data,1)
    send(start,[144|ch,key,note.velocity],2)
    send(end,[128|ch,key,0],0)
  }
}

export function gestureSteps(note:Note) {
  return Math.ceil((note.length*120-(note.delay??0)-(note.releaseTrim??0))/30)
}

export function trimGesture(note:Note){
  if(!note.mpe) return note
  const steps=gestureSteps(note)
  const points=note.mpe.filter(p=>p.at<steps)
  const copy={...note}
  if(points.length) copy.mpe=points
  else delete copy.mpe
  return copy
}

export function stamp(note:Note,p:Gesture){
  const points=note.mpe??=[]
  if(points.length && points[points.length-1].at===p.at) points.pop()
  points.push(p)
}

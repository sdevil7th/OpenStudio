import type {Gesture,Note} from './pattern'

export type Zone='lower'|'upper'
export const neutral={bend:0,pressure:0,slide:64}

export function memberMessages(ch:number,p=neutral){
  const v=p.bend+8192
  return [[224|ch,v&127,v>>7],[208|ch,p.pressure],[176|ch,74,p.slide]]
}

// Allocate by sounding interval, including clipped notes chased on seek.
// Reserve the manager and never steal an active member from another layer.
export interface Attack {
  start:number;end:number;key:number;note:Note;time:(at:number)=>number
}
export function expressive(zone:Zone,notes:Attack[],send:(at:number,data:number[],order:number)=>void,members=15){
  if(!Number.isInteger(members) || members<1 || members>15) throw Error('Choose 1 to 15 MPE member channels.')
  const free=new Float64Array(members)
  for(const {start,end,key,note,time} of notes.sort((a,b)=>a.start-b.start||a.key-b.key)){
    const index=free.findIndex(t=>t<=start)
    if(index<0) throw Error('MPE needs a free member channel. Reduce simultaneous notes to '+members+'.')
    const ch=zone==='lower'?index+1:14-index
    free[index]=end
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

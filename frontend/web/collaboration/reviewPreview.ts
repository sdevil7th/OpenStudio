import type { ReviewRow } from './review'
import { checkSpan, type Span } from '../stream/range'

// A note can legitimately be shorter than the transport's minimum loop.
// Never widen its boundaries to make adjacent material audible.
export function previewRange(from:number,to:number|undefined,limit:number,repeat:boolean):
    {valid:true;loop?:Span}|{valid:false;reason:string} {
  if(!Number.isSafeInteger(from) || from<0 || from>=limit)
    return {valid:false,reason:'Choose a start inside the song before auditioning.'}
  if(!repeat) return {valid:true}
  if(to===undefined) return {valid:false,reason:'Choose an end to loop the review range.'}
  const loop={from,to}
  try {checkSpan(loop,limit)}
  catch {return {valid:false,reason:'Loop at least 250 ms within the song. Shorter notes can still be sent.'}}
  return {valid:true,loop}
}

// Keep delivery order in storage. Equal times are stable in arrival order,
// and incoming notes cannot shift the currently cued note onto a new ID.
export function navigate(rows:readonly ReviewRow[],id:string|undefined,from:number) {
  const ordered=rows.map(row=>row.item).sort((a,b)=>a.from-b.from)
  const index=ordered.findIndex(item=>item.id===id)
  const next=index>=0?index+1:ordered.findIndex(item=>item.from>=from)
  return {
    index,
    current:ordered[index],
    previous:ordered[index>=0?index-1:next===-1?ordered.length-1:next-1],
    next:ordered[next],
  }
}

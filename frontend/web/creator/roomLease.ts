// A display allowance is bounded by server TTL minus the entire request,
// including suspended time. Neither clock moving back extends the other.
export type Deadline={wall:number;monotonic:number}
export function remaining(limit:Deadline) {
  return Math.min(limit.wall-Date.now(),limit.monotonic-performance.now())
}
export function limited(wall:number,started:number,validFor:number,cap=300000):Deadline {
  const duration=Math.min(cap,validFor)
  const until={wall:wall+duration,monotonic:started+duration}
  if(!Number.isSafeInteger(validFor) || remaining(until)<=0)
    throw Error('Room details expired. Refresh to check access.')
  return until
}

// WebKit needs the clipboard call in the original button gesture. Supply
// a promise whose bytes are released only after fresh authorization. Denial
// or a missing API never falls back to a delayed clipboard write.
export function copyOnClick(link:Promise<string>):Promise<boolean> {
  try {
    if(!navigator.clipboard?.write || typeof ClipboardItem!=='function')return Promise.resolve(false)
    const content=link.then(text=>new Blob([text],{type:'text/plain'}))
    // Some implementations reject before consuming the promised bytes.
    void content.catch(()=>{})
    const item=new ClipboardItem({'text/plain':content})
    return navigator.clipboard.write([item]).then(()=>true,()=>false)
  }catch{return Promise.resolve(false)}
}

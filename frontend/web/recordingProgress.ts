import {clock} from './session'

// One-based block count and elapsed project audio. Count neither preroll nor
// input channels twice. There is no estimate from transport or wall time.
export interface RecordedPrefix {
  blocks:number
  frames:number
}

export function recordedSummary(prefix:RecordedPrefix){
  const {frames,blocks}=prefix
  return clock(frames)+' of local audio through block '+blocks+'.'
}

// An observer can miss a status update. It must never delay returning a
// transfer buffer, interrupt a take, or turn a successful IDB write into a
// storage error. No timers survive cancellation or carry into the next take.
export class RecordingProgress {
  private frames=0
  private count=0
  private shown=0
  private next=0
  constructor(private publish?:(prefix:RecordedPrefix)=>void){}
  get blocks(){return this.count}
  get prefix():RecordedPrefix {return {blocks:this.count,frames:this.frames}}

  committed(frames:number){
    this.count++
    this.frames+=frames
    this.report(false)
  }
  finish(){this.report(true)}
  private report(final:boolean){
    if(!this.publish||this.shown===this.count)return
    try {
      const now=performance.now()
      if(!final&&now<this.next)return
      this.shown=this.count
      this.next=now+500
      const notify=this.publish
      const prefix=this.prefix
      void Promise.resolve().then(()=>notify(prefix)).catch(()=>{})
    } catch { /* UI feedback is optional. */ }
  }
}

export function storageWarning(error:unknown){
  return error instanceof DOMException && error.name==='QuotaExceededError'
    ? 'Local storage is full.' : 'The local recording write was interrupted.'
}

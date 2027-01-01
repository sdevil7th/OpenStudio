import { currentOutput, resumeOutput, selectedOutput } from './output'

// One context per audition. A sink change can close the context without
// delivering an "ended" event to its source. Retire the preview in either
// case, including while the caller is still decoding or reading audio.
export class PreviewOutput {
  private readonly context = new AudioContext()
  private released = false
  private poll?: ReturnType<typeof setInterval>

  constructor(private readonly interrupted: () => void) {}

  async resume() {
    await resumeOutput(this.context)
    if (this.released) return
    this.context.addEventListener('statechange', this.check)
    this.context.addEventListener('sinkchange', this.check)
    if (!this.active()) return
    // An explicit sink can silently fall back mid-buffer, without sinkchange.
    if (selectedOutput() && this.poll === undefined) this.poll = setInterval(this.check, 100)
    return this.context
  }

  private check = () => { this.active() }

  active() {
    if (this.released) return false
    if (this.context.state === 'running' && currentOutput(this.context)) return true
    this.close()
    this.interrupted()
    return false
  }

  close(suspendFirst=false) {
    if (this.released) return
    this.released = true
    clearInterval(this.poll)
    this.context.removeEventListener('statechange', this.check)
    this.context.removeEventListener('sinkchange', this.check)
    const ctx=this.context
    if(ctx.state==='closed')return
    const close=()=>{void ctx.close().catch(()=>{})}
    // WebKit can report a late 'running' state after closing a just-started
    // buffer source. The owner has already disconnected it. Drain the render
    // request first, but never depend on a suspended browser settling it.
    if(!suspendFirst||ctx.state!=='running'||(typeof document!=='undefined'&&document.hidden)){
      close()
      return
    }
    let finished=false
    const finish=()=>{
      if(finished)return
      finished=true
      clearTimeout(timer)
      close()
    }
    const timer=setTimeout(finish,150)
    try{void ctx.suspend().then(finish,finish)}catch{finish()}
  }
}

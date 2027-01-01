// The Android editor can be hidden without releasing its exclusive Web Lock.
// In that case the editor, never a second copy of the project, owns the flush.
export type JobState = 'retry'|'done'|'inactive'
type Open = () => Promise<()=>void>
const channelName='studio-foreground'
const pause=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms))
function connect() {
  try { return new BroadcastChannel(channelName) } catch { return undefined }
}

export async function openEditor(acquire:Open,android:boolean) {
  if (!android) return acquire()
  const channel=connect()
  try {
    // An interrupted checkpoint can take longer than a single WebView tick.
    // Never steal the lock or race an IndexedDB commit.
    for (const wait of [0,50,100,200,400,800,1200,1800]) {
      if(wait) await pause(wait)
      channel?.postMessage('resume')
      try { return await acquire() } catch (error) {
        if(wait===1800) throw error
      }
    }
    throw Error('The previous session is still closing.')
  } finally { channel?.close() }
}

export function serveJobs(request:()=>JobState) {
  const channel=connect()
  if (!channel) return ()=>{}
  channel.onmessage=({data})=>{
    if (data?.kind!=='flush' || typeof data.id!=='string' || !/^[a-f0-9-]{36}$/.test(data.id)) return
    let status:JobState='retry'
    try { status=request() } catch { /* Let JobScheduler retry a transient failure. */ }
    // Only the exclusive offline reader can retire a schedule. The editor may
    // be moving between projects or disconnecting when a job arrives.
    channel.postMessage({kind:'ack',id:data.id,state:status==='done'?'done':'retry'})
  }
  return ()=>channel.close()
}

export async function runJob(acquire:Open, flush:(signal:AbortSignal)=>Promise<JobState>):Promise<JobState> {
  const channel=connect()
  const abort=new AbortController()
  const limit=setTimeout(()=>abort.abort(),90000)
  let release:(()=>void)|undefined
  let resolve:((state:JobState)=>void)|undefined
  const id=crypto.randomUUID()
  if (channel) channel.onmessage=({data})=>{
    if (data==='resume') {
      abort.abort()
      resolve?.('retry')
    } else if (data?.kind==='ack' && data.id===id) {
      resolve?.(data.state==='done'?'done':'retry')
    }
  }
  try {
    try { release=await acquire() }
    catch {
      if (!channel || abort.signal.aborted) return 'retry'
      const reply=new Promise<JobState>(done=>{resolve=done})
      channel.postMessage({kind:'flush',id})
      const timer=setTimeout(()=>resolve?.('retry'),2500)
      try { return await reply } finally { clearTimeout(timer) }
    }
    return abort.signal.aborted?'retry':await flush(abort.signal)
  } catch { return 'retry' }
  finally {
    release?.()
    channel?.close()
    clearTimeout(limit)
  }
}

// Acknowledges JobScheduler registration only. This is deliberately independent
// of a provider upload and of the background job's completion signal.
export type ScheduleState='requested'|'scheduled'|'deferred'
interface ScheduleChannel {
  onmessage:((reply:MessageEvent<string>)=>void)|null
  postMessage(data:string):void
}
declare global {
  interface Window {
    OpenStudioCloudSchedule?:ScheduleChannel
    OpenStudioCloudJob?:{postMessage(data:JobState):void}
  }
}

export function requestSchedule(port:ScheduleChannel|undefined, update:(state:ScheduleState)=>void) {
  let active=true
  let timeout:ReturnType<typeof setTimeout>|undefined
  let id:string
  function retire() {
    if (!active) return
    active=false
    clearTimeout(timeout)
    try { if (port?.onmessage===reply) port.onmessage=null } catch { /* activity retired */ }
  }
  function finish(state:'scheduled'|'deferred') {
    if (!active) return
    retire()
    update(state)
  }
  function reply({data}:MessageEvent<string>) {
    if (data===id+':scheduled') finish('scheduled')
    else if (data===id+':deferred') finish('deferred')
  }
  if (!port) finish('deferred')
  else {
    update('requested')
    try {
      id=crypto.randomUUID()
      port.onmessage=reply
      timeout=setTimeout(()=>finish('deferred'),5000)
      port.postMessage('enable:'+id)
    } catch { finish('deferred') }
  }
  return retire
}

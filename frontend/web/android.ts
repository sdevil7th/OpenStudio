import { FRAME_LIMIT } from './session'

// Only the bundled editor runs on this origin. The APK injects one private,
// main-frame-only message channel. Browser downloads take their ordinary path.
interface FilesChannel {
  postMessage(data: string): void
  onmessage: ((reply: MessageEvent<string>) => void) | null
}
declare global {
  interface Window {
    OpenStudioFiles?: FilesChannel
    OpenStudioBack?(issued:number): 'dialog' | 'busy' | 'root'
  }
}

export const android = typeof window !== 'undefined' && location.origin === 'https://appassets.androidplatform.net'

// The Activity asks before backgrounding this page. Request the top sheet's
// normal cancel action, including its existing save and draft guards. Calling
// dialog.close() directly would leave React state and child resources mounted.
if (android && window.OpenStudioFiles && window.top === window) {
  // Retiring the native reply cannot retract a queued evaluateJavascript.
  // Reject the command itself if another action could have changed sheets.
  let changed=Date.now()
  const retire=()=>{changed=Date.now()}
  for (const event of ['pointerdown','click','visibilitychange','pagehide','pageshow'])
    window.addEventListener(event,retire,true)
  window.addEventListener('keydown',event=>{
    if (event.key!=='BrowserBack' && event.key!=='GoBack' && event.key!=='Back') retire()
  },true)
  window.OpenStudioBack = issued => {
    const age=Date.now()-issued
    if (document.hidden || !Number.isSafeInteger(issued) || issued<=changed || age<0 || age>=1500 ||
        location.pathname!=='/' || !window.OpenStudioFiles) return 'busy'
    const opened=document.querySelectorAll<HTMLDialogElement>('dialog[open]')
    if (!opened.length)
      return document.querySelector('[data-back-busy="true"],[data-saving="true"]')?'busy':'root'
    // DOM order is not top-layer order. Never guess when a nested modal
    // cannot receive focus (e.g. all controls temporarily disabled).
    const top=opened.length===1?opened[0]:document.activeElement?.closest('dialog[open]')
    if (!top || top.querySelector('dialog[open]') || top.matches('[data-saving="true"]') ||
        top.querySelector('[data-saving="true"]')) return 'busy'
    return top.dispatchEvent(new Event('cancel',{cancelable:true}))?'busy':'dialog'
  }
}

// Never use the transport ticket as a media ID. Only this private binding
// crosses Activity restarts, outside the project, cloud sync and ZIPs.
type Offer = { ticket:string; asset:string; project:string; frame:number }
const binding = 'openstudio.quick.import.v1'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const pageBytes = 1024 * 1024
const unavailable = 'The take could not be transferred. Reopen Quick recorder and select the saved WAV again.'
let reading = false
const validFrame = (frame:number) => Number.isSafeInteger(frame) && frame>=0 && frame<FRAME_LIMIT

function offerFor(ticket:string): Offer | undefined {
  if (!android || !uuid.test(ticket)) return
  try {
    const saved = JSON.parse(localStorage.getItem(binding) ?? 'null')
    if (saved?.ticket===ticket && typeof saved.asset==='string' && uuid.test(saved.asset) &&
        saved.asset!==ticket && typeof saved.project==='string' && validFrame(saved.frame)) return saved
  } catch { /* A malformed or missing private binding cannot authorize an import. */ }
}

export function recorder(project:string,frame=0) {
  if (!android || !window.OpenStudioFiles || writing || reading) throw Error('The recorder is unavailable.')
  if (!validFrame(frame)) throw Error('Move the playhead inside the project before recording.')
  const offer:Offer = { ticket:crypto.randomUUID(), asset:crypto.randomUUID(), project, frame }
  try { localStorage.setItem(binding,JSON.stringify(offer)) }
  catch { throw Error('Cannot reserve a take on this device. Check local storage and retry.') }
  window.OpenStudioFiles.postMessage('recorder:'+offer.ticket)
}

export function listenForTake(notify: (ticket:string) => void) {
  if (!android) return
  // The editor holds this hint while a sheet, write or recording is active.
  // Recreated WebViews receive a fresh offer for the same uncommitted take.
  let delivered:string|undefined
  function receive(event:Event) {
    const ticket=(event as CustomEvent<unknown>).detail
    if (typeof ticket!=='string' || delivered===ticket || !offerFor(ticket)) return
    delivered=ticket
    notify(ticket)
  }
  window.addEventListener('openstudio-take', receive)
  window.OpenStudioFiles?.postMessage('ready')
  return () => window.removeEventListener('openstudio-take', receive)
}

// Native returns at most one MiB per request. Bound the response independently
// before creating each Blob, even if the WebView omitted or changed its size.
async function takePage(ticket:string, offset:number, expected:number|undefined, signal:AbortSignal) {
  const controller=new AbortController()
  const abort=()=>controller.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort',abort)
  const timeout=window.setTimeout(abort,30000)
  try {
    const response=await fetch('/selected.wav',{cache:'no-store',credentials:'omit',redirect:'error',
      mode:'same-origin',signal:controller.signal,headers:{'X-OpenStudio-Ticket':ticket,'X-OpenStudio-Offset':String(offset)}})
    const total=Number(response.headers.get('X-OpenStudio-Total'))
    const length=Math.min(pageBytes,total-offset)
    if (response.status!==200 || !response.body || response.headers.get('X-OpenStudio-Ticket')!==ticket ||
        response.headers.get('X-OpenStudio-Offset')!==String(offset) ||
        !Number.isSafeInteger(total) || total<46 || total>limit || total%2!==0 || length<=0 ||
        (expected!==undefined && expected!==total) || response.headers.get('Content-Length')!==String(length))
      throw Error(unavailable)
    const bytes=new Uint8Array(length)
    const reader=response.body.getReader()
    let used=0
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      if (!value.length || value.length>length-used) throw Error(unavailable)
      bytes.set(value,used)
      used+=value.length
    }
    if (used!==length) throw Error(unavailable)
    return {page:new Blob([bytes]),total}
  } catch {
    signal.throwIfAborted()
    throw Error(unavailable)
  } finally {
    controller.abort()
    signal.removeEventListener('abort',abort)
    window.clearTimeout(timeout)
  }
}

export async function pendingTake(ticket:string, project:string, media:ReadonlyMap<string,unknown>,
    signal:AbortSignal, publish:(file:File,asset:string,frame:number)=>Promise<void>) {
  const channel=android && window.OpenStudioFiles
  const offer=offerFor(ticket)
  if (!channel || !offer || reading) throw Error(unavailable)
  if (offer.project!==project) throw Error('The project changed. Open Quick recorder to add this take here.')
  reading=true
  const asset=offer.asset
  function retire() {
    if (offerFor(ticket)?.asset===asset) {
      try { localStorage.removeItem(binding) } catch { /* Also retire the matching native offer. */ }
    }
  }
  // This signal belongs only to the editor's explicit Cancel control. A
  // network timeout or WebView teardown must leave the binding retryable.
  const cancel=()=>{
    retire()
    channel.postMessage('take-cancel:'+ticket)
  }
  signal.addEventListener('abort',cancel,{once:true})
  try {
    if (signal.aborted) cancel()
    signal.throwIfAborted()
    // A restart may occur after the atomic workspace save but before the
    // Activity receives its acknowledgement. Never add the same source twice.
    if (!media.has(offer.asset)) {
      const parts:Blob[]=[]
      let total:number|undefined, offset=0
      do {
        const data=await takePage(ticket,offset,total,signal)
        signal.throwIfAborted()
        const current=offerFor(ticket)
        if (current?.asset!==offer.asset || current.project!==project || current.frame!==offer.frame) throw Error(unavailable)
        parts.push(data.page)
        offset+=data.page.size
        total=data.total
      } while (offset<total)
      await publish(new File(parts,'Microphone.wav',{type:'audio/wav'}),offer.asset,offer.frame)
    }
    // Only the matching offer can be retired. Delivery is idempotent and
    // retirement never deletes the original Quick recorder file.
    signal.throwIfAborted()
    channel.postMessage('take-done:'+ticket)
    retire()
  } finally {
    signal.removeEventListener('abort',cancel)
    reading=false
  }
}

const chunk = 96 * 1024
const limit = 1152 * 1024 * 1024
let writing = false

// Waiting for a provider acknowledgement and reading local storage are
// independent. A late Blob read must never write to a subsequent export.
async function readExportChunk(part: Blob) {
  let timer: number | undefined
  try {
    return await Promise.race([
      part.arrayBuffer(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error('Reading the export timed out. Try saving again.')), 30000)
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
}

export async function androidExport(blob: Blob, name: string, share=false) {
  const channel = android && window.OpenStudioFiles
  if (!channel) throw Error('This Android WebView cannot export files. Update Android System WebView.')
  if (writing || !blob.size || blob.size > limit) throw Error('Export is busy or the file exceeds 1152 MiB.')
  writing = true
  // Wait for the writer to acknowledge each chunk. No arbitrary path, URL or
  // provider token crosses the bridge. Android asks where to save the result.
  function send(data: string) {
    return new Promise<void>((resolve, reject) => {
      if (!channel) return reject(Error('The file writer is unavailable.'))
      const timeout = window.setTimeout(() => reject(Error('Export timed out. Check the destination.')), 180000)
      channel.onmessage = ({ data: result }) => {
        window.clearTimeout(timeout)
        if (result === 'ok') resolve()
        else if (result === 'cancel') reject(new DOMException('Export cancelled.', 'AbortError'))
        else reject(Error('Export failed. Your local edits are safe.'))
      }
      channel.postMessage(data)
    })
  }
  try {
    const filename = name.replace(/[^a-zA-Z0-9 ._-]/g, '_')
    await send((share?'share:':'begin:') + blob.size + ':' + filename)
    for (let offset = 0; offset < blob.size; offset += chunk) {
      const bytes = new Uint8Array(await readExportChunk(blob.slice(offset, offset + chunk)))
      let binary = ''
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
      await send('data:' + btoa(binary))
    }
    await send('finish')
  } catch (error) {
    channel.postMessage('abort')
    throw error
  } finally {
    channel.onmessage = null
    writing = false
  }
}

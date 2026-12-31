import { heatBridge, coolingDelay } from './thermal'
import { keepAwake } from '../live/input'
import type { Snapshot } from '../library'
import { framesOf, readFrames, type Clip } from '../session'
import { stemRoom, type StemReview } from '../stems'
import { catalog, confirm, outputNames, type Choice } from './catalog'
import type { Stereo } from './spectrum'
import type { Progress } from './weights'
import { checkOverlap, hop, outputBytes, outputFits, remainingTime, sameJob, windowCount, type StemCheckpoint } from './checkpoint'

// An exposed navigator.gpu can still give the worker a null adapter.
// Probe without reading a checkpoint or any project data.
export function checkGPU(done:(supported:boolean)=>void) {
  let worker:Worker
  try {worker=new Worker(new URL('./inference.worker.ts',import.meta.url),{type:'module'})}
  catch {done(false);return}
  const timeout=setTimeout(()=>finish(false),15000)
  let closed=false
  function dispose() {
    closed=true
    clearTimeout(timeout)
    worker.terminate()
  }
  function finish(supported:boolean){
    if(closed) return
    dispose()
    done(supported)
  }
  worker.onerror=worker.onmessageerror=()=>finish(false)
  worker.onmessage=e=>finish(e.data?.supported===true)
  try{worker.postMessage('probe')}catch{finish(false)}
  return dispose
}

interface Event {
  page?:{start:number;end:number}
  audio?:{start:number;count:number}
  parts?:Stereo[]
  tail?:Stereo[]
  start?:number
  stage?:string
  value?:number
  thermal?:boolean
  done?:boolean
  verified?:boolean
  error?:string
}
const interrupted='Local separation stopped. Keep Studio open, check available memory and try again.'
async function modelPage(file:File,{start,end}:{start:number;end:number}){
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>file.size||end<=start||end-start>4194304)
    throw Error('Invalid model page.')
  const page=await file.slice(start,end).arrayBuffer()
  if(page.byteLength!==end-start)throw Error('The model file changed. Choose it again.')
  return page
}

export async function foreground<T>(owner:AbortSignal,run:(signal:AbortSignal)=>Promise<T>){
  owner.throwIfAborted()
  const job=new AbortController()
  const cancel=()=>job.abort(owner.reason)
  const hide=()=>job.abort(Error('Studio left the foreground. Keep it visible and try again. Completed windows stay in this panel.'))
  const visibility=()=>{if(document.hidden)hide()}
  owner.addEventListener('abort',cancel,{once:true})
  if(typeof window!=='undefined')window.addEventListener('pagehide',hide)
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility)
  try{
    if(typeof document!=='undefined')visibility()
    job.signal.throwIfAborted()
    const result=await run(job.signal)
    job.signal.throwIfAborted()
    return result
  }finally{
    owner.removeEventListener('abort',cancel)
    if(typeof window!=='undefined')window.removeEventListener('pagehide',hide)
    if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility)
  }
}

export async function checkSpace(signal:AbortSignal,bytes:number,requireEstimate=false){
  signal.throwIfAborted()
  const unavailable='Storage estimates are unavailable. Turn off saved pauses or retry.'
  if(!navigator.storage?.estimate){
    if(requireEstimate)throw Error(unavailable)
    return
  }
  let timer:ReturnType<typeof setTimeout>|undefined,abort:(()=>void)|undefined
  try{
    const quota=await new Promise<StorageEstimate>((resolve,reject)=>{
      const fail=()=>reject(Error('Could not check storage. Retry before separating.'))
      timer=setTimeout(fail,8000)
      abort=()=>reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
      navigator.storage.estimate().then(resolve,fail)
    })
    signal.throwIfAborted()
    if(requireEstimate&&(quota?.usage===undefined||quota.quota===undefined))throw Error(unavailable)
    // Uncommitted blobs may be excluded from quota usage.
    if(!outputFits(quota,bytes)) throw Error('Free device space or shorten the selection before separating.')
  }finally{
    clearTimeout(timer)
    if(abort)signal.removeEventListener('abort',abort)
  }
}

// This worker has no source clip, project reference, inference, or storage
// access from the host. A fresh verification is still required on actual use.
export function verifyModel(file:File,choice:Choice,owner:AbortSignal,progress:Progress){
  return foreground(owner,signal=>verifyFile(file,choice,signal,progress))
}
async function verifyFile(file:File,choice:Choice,signal:AbortSignal,progress:Progress){
  confirm(choice,file.size)
  const worker=new Worker(new URL('./inference.worker.ts',import.meta.url),{type:'module'})
  let stop:(()=>void)|undefined,closed=false,timer:ReturnType<typeof setTimeout>|undefined
  try{
    await new Promise<void>((resolve,reject)=>{
      const failure=()=>reject(Error('Could not verify this model. Check the file and try again.'))
      stop=()=>reject(signal.reason)
      signal.addEventListener('abort',stop,{once:true})
      worker.onerror=worker.onmessageerror=failure
      let next=0
      function watchdog(){clearTimeout(timer);timer=setTimeout(failure,30000)}
      worker.onmessage=async({data}:MessageEvent<Event>)=>{
        if(closed||signal.aborted)return
        try{
          watchdog()
          if(data.error)throw Error(data.error)
          if(data.page&&data.page.start===next){
            const page=await modelPage(file,data.page)
            if(closed||signal.aborted)return
            next+=page.byteLength
            worker.postMessage(page,[page])
          }else if(data.verified&&next===file.size)resolve()
          else if(data.stage)progress(data.value??0,data.stage)
          else failure()
        }catch(e){reject(e)}
      }
      watchdog()
      worker.postMessage({...choice,size:file.size,verifyOnly:true})
    })
  }finally{
    closed=true
    clearTimeout(timer)
    if(stop)signal.removeEventListener('abort',stop)
    worker.terminate()
  }
}

interface Persist {persist?:(next:StemCheckpoint,signal:AbortSignal)=>Promise<void>}
interface OneWindow extends Persist {oneWindow:true;previous?:StemCheckpoint}
interface SaveWindows extends Persist {previous?:StemCheckpoint;save(progress:StemCheckpoint):void}
interface Pausable extends SaveWindows {pause:AbortSignal}
type JobArgs=[current:Snapshot,clip:Clip,file:File,choice:Choice,signal:AbortSignal,progress:Progress,budget?:number]
export function deviceStems(...args:[...JobArgs,checkpoint:Pausable]):Promise<StemReview|StemCheckpoint>
export function deviceStems(...args:[...JobArgs,checkpoint?:SaveWindows]):Promise<StemReview>
export function deviceStems(...args:[...JobArgs,checkpoint:OneWindow]):Promise<StemCheckpoint>
export function deviceStems(current:Snapshot,clip:Clip,file:File,choice:Choice,
  owner:AbortSignal,progress:Progress,budget?:number,checkpoint?:SaveWindows|Pausable|OneWindow){
  return foreground(owner,signal=>separate(current,clip,file,choice,signal,progress,budget,checkpoint))
}

async function separate(current:Snapshot,clip:Clip,file:File,choice:Choice,
  signal:AbortSignal,progress:Progress,budget?:number,checkpoint?:SaveWindows|Pausable|OneWindow) {
  confirm(choice,file.size)
  const {reason}=stemRoom(current,clip,budget,1,false,2)
  if(reason) throw Error(reason)
  const source=current.media.get(clip.asset)
  if(!source || clip.offset<0 || clip.offset+clip.length>framesOf(source)) throw Error('Choose an available recording.')
  const names=outputNames(choice)
  const windows=windowCount(choice,clip.length)
  const oneWindow=checkpoint&&'oneWindow' in checkpoint
  const previous=checkpoint?.previous
  if(previous) {
    if(!sameJob(previous,clip,source,file,choice)) throw Error('The source or checkpoint changed. Start again.')
    checkOverlap(choice,clip.length,previous.resume)
  }
  const startAt=previous?.resume.start??0
  let frames=startAt
  const through=startAt+2*hop(choice)
  if(oneWindow&&through>=clip.length)throw Error('Only one window remains. Finish separation to review the results.')
  const heat=choice.model==='bs-roformer-sw'?undefined:heatBridge()
  if(heat)await coolingDelay(heat,signal)
  const bytes=outputBytes(choice,oneWindow?through:clip.length)
  await checkSpace(signal,bytes)
  signal.throwIfAborted()
  const sink=previous?previous.sink.map(pair=>pair.map(parts=>parts.slice())):names.map(()=>[[] as Blob[],[] as Blob[]])
  if(sink.length!==names.length || sink.some(pair=>pair.length!==2 ||
    pair.some(list=>list.reduce((n,p)=>n+p.size,0)!==startAt*4))) throw Error('Incomplete stem progress. Start again.')
  const worker=new Worker(new URL('./inference.worker.ts',import.meta.url),{type:'module'})
  let timer:ReturnType<typeof setTimeout>|undefined,stop:(()=>void)|undefined
  let closed=false
  const began=performance.now()
  const screen=new AbortController()
  try {
    // Like recording, a foreground job can outlast the phone's sleep timer.
    // The runtime may deny this request or revoke it on a visibility change.
    keepAwake(screen.signal)
    return await new Promise<StemReview|StemCheckpoint>((resolve,reject)=>{
      stop=()=>reject(signal.reason)
      signal.addEventListener('abort',stop,{once:true})
      function watchdog(){
        clearTimeout(timer)
        timer=setTimeout(()=>reject(Error(interrupted)),120000)
      }
      worker.onerror=worker.onmessageerror=()=>reject(Error(interrupted))
      worker.onmessage=async({data}:MessageEvent<Event>)=>{
        if(closed || signal.aborted) return
        watchdog()
        try {
          if(data.error) throw Error(data.error)
          if(data.thermal&&heat) {
            await coolingDelay(heat,signal)
            if(!closed&&!signal.aborted)worker.postMessage('continue')
          } else if(data.page) {
            const page=await modelPage(file,data.page)
            if(!closed&&!signal.aborted) worker.postMessage(page,[page])
          } else if(data.audio) {
            const {start,count}=data.audio
            if(!Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start!==frames || count<1 || count>192000 || start+count>clip.length) throw Error(interrupted)
            const samples=await readFrames(source,clip.offset+start,count)
            if(!closed&&!signal.aborted) worker.postMessage(samples,samples.map(a=>a.buffer))
          } else if(data.parts) {
            const count=data.parts[0]?.[0]?.length
            const step=hop(choice),remaining=clip.length-frames
            if(data.start!==frames || data.parts.length!==names.length || !count ||
                count!==(remaining>step*2?step:remaining) || !!data.tail!==(count<remaining)) throw Error(interrupted)
            if(data.tail) checkOverlap(choice,clip.length,{start:frames+count,tail:data.tail})
            // Validate and allocate every lane before publishing any of them.
            const pieces=data.parts.map(pair=>{
              if(pair.length!==2) throw Error(interrupted)
              return pair.map(plane=>{
                if(!(plane instanceof Float32Array) || plane.length!==count) throw Error(interrupted)
                return new Blob([plane as Float32Array<ArrayBuffer>])
              })
            })
            pieces.forEach((pair,i)=>pair.forEach((blob,c)=>sink[i][c].push(blob)))
            frames+=count
            const elapsed=Math.max(1,performance.now()-began)
            const speed=(frames-startAt)*1000/(48000*elapsed)
            let estimate=''
            if(data.tail && checkpoint) {
              const completed=(frames-startAt)/step
              const secondsPerWindow=elapsed/1000/completed
              const next={file,choice,clip,source,resume:{start:frames,tail:data.tail},secondsPerWindow,
                sink:sink.map(pair=>pair.map(chunks=>chunks.slice()))}
              // Worker is waiting for acceptance. Stop before it asks for the
              // next window. Resume re-verifies the model against its pin.
              if(checkpoint.persist){
                await checkpoint.persist(next,signal)
                if(closed||signal.aborted)return
              }
              if('oneWindow' in checkpoint){resolve(next);return}
              // A voluntary pause waits for a whole overlap. Cancellation still
              // terminates immediately, including during the quota check.
              if ('pause' in checkpoint && checkpoint.pause.aborted) {resolve(next);return}
              checkpoint.save(next)
              await checkSpace(signal,bytes)
              if(closed || signal.aborted) return
              if ('pause' in checkpoint && checkpoint.pause.aborted) {resolve(next);return}
              estimate=' · About '+remainingTime(windows-frames/step,secondsPerWindow)+' left'
            }
            progress(.05+.95*frames/clip.length,'Processed '+(frames/48000).toFixed(1)+' s · '+speed.toFixed(3)+'× realtime'+estimate)
            worker.postMessage('accepted')
          } else if(data.done) {
            if(oneWindow || frames!==clip.length) throw Error(interrupted)
            resolve({model:catalog[choice.model].name,source:clip,parts:names.map((name,i)=>({
              name,audio:{kind:'pcm-f32',frames,planes:sink[i].map(chunks=>new Blob(chunks))},
            }))})
          } else if(data.stage) progress(data.value??0,data.stage)
          else throw Error(interrupted)
        }catch(e){reject(e)}
      }
      watchdog()
      worker.postMessage({...choice,size:file.size,frames:clip.length,resume:previous?.resume,...(heat&&{thermal:true})})
    })
  } finally {
    closed=true
    screen.abort()
    clearTimeout(timer)
    if(stop) signal.removeEventListener('abort',stop)
    worker.terminate()
  }
}

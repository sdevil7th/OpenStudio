import {RATE} from '../session'
import {validSegments,type PictureSegment} from './pictureSync'

// These times address the source. Browser video seeks cannot identify an
// exact frame, especially at a variable frame rate or the exclusive out edge.
export function cutTargets(row:PictureSegment,length:number,split?:number){
  if(!validSegments([row],length))throw Error('Check this segment’s start, in and out points.')
  const {from,to}=row.trim
  const targets=[{label:'In',frame:from}]
  const point=split===undefined?NaN:from+(split-row.at)
  if(Number.isSafeInteger(point)&&point>from&&point<to)targets.push({label:'Split',frame:point})
  if(to-1>targets[targets.length-1].frame)targets.push({label:'Before out',frame:to-1})
  return targets
}

export interface CutStill {label:string;frame:number;image:ImageData}

// One detached decoder, no playback or disk cache. At most three 240×135
// readbacks, serially, with a single 12 s budget for the entire request.
export async function readStills(file:File,row:PictureSegment,length:number,split:number|undefined,signal:AbortSignal){
  signal.throwIfAborted()
  const targets=cutTargets(row,length,split)
  const video=document.createElement('video')
  const url=URL.createObjectURL(file)
  const results:CutStill[]=[]
  let timer:number|undefined
  let retired=false
  let abort:()=>void=()=>{}
  try{
    return await new Promise<CutStill[]>((resolve,reject)=>{
      abort=()=>{retired=true;reject(signal.reason)}
      signal.addEventListener('abort',abort,{once:true})
      const fail=(message='Cannot preview these cuts on this device. Your edits are unchanged.')=>{
        retired=true
        reject(Error(message))
      }
      timer=window.setTimeout(()=>fail('Preview timed out. Try a shorter or lower-resolution video.'),12000)
      const seek=()=>{
        try{video.currentTime=targets[results.length].frame/RATE}
        catch{fail()}
      }
      video.onerror=()=>fail()
      video.onloadedmetadata=()=>{
        if(retired)return
        video.onloadedmetadata=null
        const {videoWidth:w,videoHeight:h}=video
        if(!w||!h||Math.round(video.duration*RATE)!==length)return fail('Video changed or unavailable. Relink the original video.')
        if(Math.max(w,h)>4096||w*h>4096*2160)return fail('Preview supports up to 4K video. You can still edit these times.')
        const canvas=document.createElement('canvas')
        canvas.width=240
        canvas.height=135
        const scale=Math.min(canvas.width/w,canvas.height/h)
        const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale))
        const draw=()=>{
          if(retired||video.seeking||video.readyState<2)return
          const target=targets[results.length]
          if(!Number.isFinite(video.currentTime)||Math.abs(video.currentTime-target.frame/RATE)>.05)return fail()
          try{
            const ctx=canvas.getContext('2d')
            if(!ctx)return fail()
            ctx.clearRect(0,0,240,135)
            ctx.drawImage(video,Math.floor((240-width)/2),Math.floor((135-height)/2),width,height)
            results.push({...target,image:ctx.getImageData(0,0,240,135)})
          }catch{return fail()}
          if(results.length===targets.length){retired=true;resolve(results)}
          else seek()
        }
        video.onseeked=draw
        // Some engines have current data at zero before any seek event.
        video.onloadeddata=()=>{if(!results.length&&targets[0].frame===0)draw()}
        if(targets[0].frame===0&&video.readyState>=2)draw()
        else seek()
      }
      video.defaultMuted=video.muted=video.playsInline=true
      video.preload='metadata'
      video.src=url
    })
  }finally{
    retired=true
    signal.removeEventListener('abort',abort)
    window.clearTimeout(timer)
    video.onloadedmetadata=video.onloadeddata=video.onseeked=video.onerror=null
    try{video.removeAttribute('src');video.load()}
    finally{URL.revokeObjectURL(url)}
  }
}

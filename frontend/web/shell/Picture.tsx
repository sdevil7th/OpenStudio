import {useEffect,useRef,useState} from 'react'
import {clock,RATE} from '../session'
import {clockSummary,clockWindow,picturePosition,validTrim,validSegments,type PictureLink} from './pictureSync'
import {segmentAt} from './pictureSegments'
export function Picture({link,frame,speed,remove,measured}:{
  measured:(file:File,length:number)=>void;link:PictureLink;frame:number;speed:number;remove:()=>void
}){
  const ref=useRef<HTMLVideoElement>(null)
  const [error,warn]=useState('')
  const [ready,load]=useState<File>()
  const [timing,status]=useState('')
  const [quality,describe]=useState('')
  const length=link.length
  const stale=!!length&&!!(link.trim&&!validTrim(link.trim,length)||link.segments&&!validSegments(link.segments,length))
  const cut=link.segments&&segmentAt(link.segments,frame)
  const gap=!!link.segments&&!cut
  const previousCut=useRef<typeof cut>(undefined)
  const trim=cut?.trim??link.trim
  const start=cut?.at??link.at
  const [recent,show]=useState<number[]>([])
  const queued=useRef<'manual'|'follow'|undefined>(undefined)
  const [settled,measure]=useState(0)
  const checked=useRef(0)
  const pending=useRef<Promise<void>|undefined>(undefined)
  const [resume,wake]=useState(0)
  const [large,resize]=useState(false)
  // Clock follow can vary the rate every tick. Reset only on a transport
  // boundary so the 250 ms diagnostics budget also holds while chasing.
  const moving=speed>0
  useEffect(()=>{
    checked.current=0
    show(previous=>previous.length?[]:previous)
  },[large,link.file,link.at,link.trim,cut,moving])
  useEffect(()=>{
    const video=ref.current!
    queued.current=undefined
    warn('');status('');describe('');load(undefined)
    const url=URL.createObjectURL(link.file)
    const sync=()=>{
      show([])
      if(document.hidden){pending.current=undefined;queued.current=undefined;video.pause()}
      else{checked.current=0;wake(t=>t+1)}
    }
    document.addEventListener('visibilitychange',sync)
    window.addEventListener('pageshow',sync)
    video.defaultMuted=true
    video.muted=true
    video.src=url
    return ()=>{
      document.removeEventListener('visibilitychange',sync)
      window.removeEventListener('pageshow',sync)
      pending.current=undefined
      video.pause()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  },[link.file])
  useEffect(()=>{
    const video=ref.current!
    if(ready!==link.file||error||stale){video.pause();return}
    if(document.hidden)return
    const jump=!!cut&&cut!==previousCut.current
    previousCut.current=cut
    if(gap){
      if(!video.paused)video.pause()
      pending.current=undefined
      queued.current=undefined
      return
    }
    const {position,play,seek}=picturePosition(frame,start,video.duration,video.currentTime,speed,trim)
    try{
      if(!play)video.pause()
      // Coalesce scrubs. Manual resync must survive subsequent in-tolerance
      // ticks until the decoder is free. Consume it before assigning the
      // latest target so decoder rounding cannot create a seeked loop.
      const request=jump||queued.current==='manual'?'manual':seek?'follow':undefined
      queued.current=video.seeking?request:undefined
      if(request && !queued.current){
        video.currentTime=position
        if(large)show(previous=>previous.length?[]:previous)
      }
      if(play&&video.playbackRate!==speed)video.playbackRate=speed
      if(play&&video.paused&&!pending.current){
        const request=pending.current=video.play()
        void request.catch(e=>{
          if(request===pending.current && !document.hidden && e?.name!=='AbortError'&&video.isConnected)
            warn('Video playback unavailable.')
        }).finally(()=>{if(request===pending.current)pending.current=undefined})
      }
    }catch{video.pause();warn('This device cannot follow the requested video time or speed.')}
  },[ready,frame,speed,link,error,resume])
  useEffect(()=>{
    if(gap||!large||ready!==link.file||error||stale||document.hidden)return
    const now=performance.now()
    if(speed && now<checked.current)return
    checked.current=now+250
    const video=ref.current!
    const {position,play}=picturePosition(frame,start,video.duration,video.currentTime,speed,trim)
    const ms=Math.round(1000*(video.currentTime-position))
    if(play&&!video.seeking&&!video.paused)show(previous=>clockWindow(previous,ms))
    if(video.getVideoPlaybackQuality){
      try{
        const {droppedVideoFrames,totalVideoFrames}=video.getVideoPlaybackQuality()
        describe('Dropped frames · '+droppedVideoFrames+' / '+totalVideoFrames)
      }catch{describe('')}
    }
    status(video.seeking?'Seeking…':'Media clock · '+(ms>0?'+':'')+ms+' ms')
  },[large,ready,frame,speed,link,error,resume,settled])
  return <div className="flex min-w-0 shrink-0 items-center gap-2 bg-black px-2">
    <video className={large?'h-[28dvh] min-w-0 flex-1 object-contain':'h-[12dvh] max-h-32 w-[40%] object-contain'}
      style={{visibility:gap?'hidden':undefined}} muted playsInline disablePictureInPicture disableRemotePlayback preload="metadata" aria-label="Muted reference picture" ref={ref}
      onLoadedMetadata={e=>{
        const frames=Math.round(e.currentTarget.duration*RATE)
        if(e.currentTarget.videoWidth>0&&e.currentTarget.videoHeight>0&&Number.isSafeInteger(frames)&&frames>0) {
          load(link.file);measured(link.file,frames)
        }
        else warn('This device cannot read a video track with known dimensions and duration.')}}
      onSeeked={()=>{
        if(queued.current)wake(t=>t+1)
        if(large)measure(t=>t+1)
      }}
      onError={()=>warn('This device cannot read the video. Try a different format.')}/>
    <div className="max-h-[32dvh] min-w-0 flex-1 overflow-y-auto break-words text-xs text-neutral-300">
      {error||stale?<p role="alert">{error||'Saved trim exceeds the video. Reset it in Session options.'}</p>:<>
        <div className="truncate">{link.file.name}</div>
        {gap?<p>Picture gap · paused</p>:<>
          <div>Muted · {start<0?'−':''}{clock(Math.abs(start))}</div>
          {cut&&link.segments&&<div>Segment {link.segments.indexOf(cut)+1} / {link.segments.length}</div>}
        </>}
        {large&&!gap&&<>
          {!!length&&<p>Length · {clock(length)}</p>}
          {trim&&<p>Source · {clock(trim.from)} – {clock(trim.to)}</p>}
          <p>{timing}</p>
          {recent.length>0&&<p>{clockSummary(recent)}</p>}
          {quality&&<p>{quality}</p>}
          <button className="text-choice min-h-11" disabled={ready!==link.file} onClick={()=>{
            show([])
            queued.current='manual'
            checked.current=0
            wake(t=>t+1)
          }}>Resync picture</button>
        </>}
        <button className="text-choice min-h-11" onClick={()=>resize(!large)}>{large?'Compact':'Enlarge'}</button>
      </>}
    </div>
    <button className="text-choice min-h-11" onClick={remove} aria-label="Unlink picture">Unlink</button>
  </div>
}

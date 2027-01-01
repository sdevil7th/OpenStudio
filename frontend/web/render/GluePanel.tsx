import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {loadMixer} from '../host'
import type {Snapshot} from '../library'
import {PreviewOutput} from '../live/previewOutput'
import {clock,RATE,readFrames,type DiskSound} from '../session'
import {installGlue,planGlue} from './glue'

interface Props {
  state:Snapshot
  ids:ReadonlySet<string>
  budget:number
  busy:boolean
  close():void
  apply(next:Snapshot,id:string):Promise<void>
}

// Audition a bounded window from the staged print, even for a long selection.
// Keep preview gain separate from the float samples installed in the project.
function Audition({pcm,disabled}:{pcm:DiskSound;disabled:boolean}) {
  const windowFrames=10*RATE
  const [start,seek]=useState(0)
  const [playing,play]=useState(false)
  const [info,tell]=useState('')
  const output=useRef<PreviewOutput|undefined>(undefined)
  function stop(){
    output.current?.close()
    output.current=undefined
    play(false)
  }
  useLayoutEffect(()=>{
    if(disabled) stop()
    const hidden=()=>{if(document.hidden) stop()}
    document.addEventListener('visibilitychange',hidden)
    return ()=>{document.removeEventListener('visibilitychange',hidden);output.current?.close();output.current=undefined}
  },[disabled,pcm])
  async function listen(){
    if(output.current){stop();return}
    const length=Math.min(windowFrames,pcm.frames-start)
    let owner:PreviewOutput|undefined
    const fail=()=>{
      if(owner!==output.current) return
      stop()
      tell('Preview stopped. Check available storage and the selected audio output.')
    }
    try {
      owner=output.current=new PreviewOutput(fail)
      play(true)
      tell('')
      const [context,sound]=await Promise.all([owner.resume(),readFrames(pcm,start,length)])
      if(output.current!==owner || !context || !owner.active()) return
      const buffer=context.createBuffer(2,length,RATE)
      let peak=0
      sound.forEach((channel,i)=>{
        for(const sample of channel) peak=Math.max(peak,Math.abs(sample))
        buffer.getChannelData(i).set(channel)
      })
      const node=context.createBufferSource(),gain=context.createGain()
      node.buffer=buffer
      gain.gain.value=peak>1 ? .9/peak : 1
      if(peak>1)tell('Preview turned down to avoid clipping. The joined audio keeps its original level.')
      node.connect(gain).connect(context.destination)
      node.onended=()=>{if(output.current===owner)stop()}
      node.start()
    }catch{fail()}
  }
  return <div className="grid min-w-0 gap-2">
    {pcm.frames>windowFrames && <label>Preview 10 s from {clock(start)}
      <input type="range" min={0} max={pcm.frames-windowFrames} step={1} value={start} aria-valuetext={clock(start)}
        className="block h-11 w-full" onChange={e=>{stop();seek(e.target.valueAsNumber);tell('')}}/></label>}
    <button className="action secondary" aria-pressed={playing} onClick={()=>void listen()}>{playing?'Stop preview':'Listen to join'}</button>
    {info&&<p role="status">{info}</p>}
  </div>
}

export function GluePanel({state,ids,budget,busy,close,apply}:Props){
  const review=useMemo(()=>{
    try{return {plan:planGlue(state,ids,budget)}}
    catch(e){return {error:e instanceof Error?e.message:'Cannot join this selection.'}}
  },[state,ids,budget])
  const worker=useRef<Worker|undefined>(undefined)
  const [amount,progress]=useState<number>()
  const [error,warn]=useState('')
  const [approved,approve]=useState(false)
  const [writing,save]=useState(false)
  const [pcm,stage]=useState<DiskSound>()
  const {plan}=review
  function release(){
    worker.current?.terminate()
    worker.current=undefined
  }
  useLayoutEffect(()=>{
    stage(undefined)
    approve(false)
    progress(undefined)
    warn('')
    return release
  },[review])
  function cancel(){
    release()
    progress(undefined)
  }
  async function prepare(){
    if(!plan||worker.current||busy||writing) return
    warn('')
    progress(0)
    let owner:Worker|undefined
    function fail(reason?:string){
      if(owner!==worker.current) return
      cancel()
      warn(reason||'Could not prepare this join. Check available storage and try again.')
    }
    try{
      const job=owner=worker.current=new Worker(new URL('./freeze.worker.ts',import.meta.url),{type:'module'})
      job.onerror=job.onmessageerror=()=>fail()
      job.onmessage=({data})=>{
        if(worker.current!==job)return
        if(data.progress!==undefined){progress(data.progress);return}
        if(data.error || !data.pcm){fail(data.error);return}
        cancel()
        stage(data.pcm)
      }
      const wasm=await loadMixer()
      if(worker.current===job)job.postMessage({plan,wasm})
    }catch{fail()}
  }
  async function commit(){
    if(!pcm||busy||writing||!plan||(plan.tracks>1&&!approved)) return
    save(true)
    warn('')
    try{
      const {doc,media,id}=installGlue(state,ids,budget,pcm)
      await apply({doc,media},id)
    }catch(e){
      warn(e instanceof Error?e.message:'Join failed. Your source clips are unchanged.')
    }finally{save(false)}
  }
  return <fieldset className="grid min-w-0 gap-3 text-sm leading-relaxed [overflow-wrap:anywhere]" disabled={busy||writing} data-saving={writing}>
    {plan && <>
      <strong>{plan.clips} clips · {plan.tracks} {plan.tracks===1?'track':'tracks'} · {clock(plan.to-plan.from)}</strong>
      <p>{clock(plan.from)} – {clock(plan.to)} · stereo at 48 kHz</p>
      <p>Silence in gaps · {clock(plan.gap)}<br/>Overlapping audio · {clock(plan.overlap)}</p>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sky-300">Review source clips</summary>
        <ul className="max-h-40 overflow-auto rounded bg-neutral-950 p-2">
          {plan.isolated.doc.tracks.map(track=><li key={track.id} className="break-words"><bdi>{track.name}</bdi>
            {track.clips.map(clip=><div key={clip.id} className="pl-3 text-zinc-300">
              {clock(clip.start)} · <bdi>{clip.name}</bdi></div>)}</li>)}
        </ul>
      </details>
      <p>Prints clip levels and fades once. Only the selected clips are replaced. Undo restores the originals in this session.</p>
      {plan.tracks===1?<p>The join stays on <bdi>{plan.isolated.doc.tracks[0].name}</bdi>. Track effects and automation stay live.</p>:
        <div className="rounded border border-yellow-700 p-2">
          <p>Mixes the clips at their original positions without track levels, pan, polarity, FX, automation, sends or group routing. The mix can sound different. Original tracks stay in place.</p>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0" checked={approved} onChange={e=>approve(e.target.checked)}/>
            Move selected clips to a new dry mix track
          </label>
        </div>}
      {pcm?<>
        <p className="text-zinc-300">Listen to the stereo join before track processing and automation.</p>
        <Audition pcm={pcm} disabled={busy||writing}/>
        <button className="action primary" disabled={plan.tracks>1&&!approved} onClick={()=>void commit()}>Apply join</button>
      </>:amount!==undefined?<>
        <p role="status">Preparing audio · {amount}%</p>
        <button className="action secondary" onClick={cancel}>Cancel render</button>
      </>:<button className="action primary" onClick={()=>void prepare()}>Prepare join</button>}
    </>}
    {(review.error||error)&&<p role="alert" className="break-words text-amber-200">{review.error||error}</p>}
    <button className="action secondary" onClick={close}>Cancel</button>
  </fieldset>
}

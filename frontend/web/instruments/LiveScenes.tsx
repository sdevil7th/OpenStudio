import {useEffect,useMemo,useRef,useState} from 'react'
import {clock} from '../session'
import type {Snapshot} from '../library'
import {PreviewOutput} from '../live/previewOutput'
import type {PadBank} from './padBank'
import {prepareCapture} from './sceneCapture'
import {sequenceSummary,type Follow,type Launch} from './sceneSequence'

type Capture=Awaited<ReturnType<typeof prepareCapture>>
const name=(n:number)=>n?'Scene '+n:'Rest'

export function LiveScenes({state,bank,start,stop,crossfade,captured,replacing}:{
  state:Snapshot;bank:PadBank;start:number;stop():void;crossfade:boolean;captured(steps:Launch[],live:boolean):void;replacing:boolean
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const pending=useRef<AbortController|undefined>(undefined)
  const active=useRef<Capture|undefined>(undefined)
  const [action,follow]=useState<Follow|'off'>('off')
  const [count,length]=useState(2)
  const [planned,chain]=useState(false)
  const [error,warn]=useState('')
  const [cursor,show]=useState<ReturnType<Capture['cursor']>>()
  useEffect(()=>()=>pending.current?.abort(),[])
  function close(keep=false,live=false){
    const steps=keep?active.current?.recorded():undefined
    pending.current?.abort()
    pending.current=undefined
    active.current=undefined
    dialog.current?.close()
    show(undefined)
    chain(false)
    if(steps?.length) captured(steps,live)
  }
  function failed(reason:unknown){
    close()
    warn(reason instanceof Error?reason.message:'Could not play these scenes.')
  }
  async function begin(){
    stop()
    warn('')
    const {signal}=pending.current=new AbortController()
    try{
      dialog.current?.showModal()
      const output=new PreviewOutput(()=>{if(!signal.aborted) failed(Error('Output changed. Restart capture.'))})
      signal.addEventListener('abort',()=>output.close(),{once:true})
      window.addEventListener('pagehide',()=>close(),{signal})
      document.addEventListener('visibilitychange',()=>{
        if(document.hidden) failed(Error('Capture cancelled because the app was hidden.'))
      },{signal})
      const context=await output.resume()
      if(!context||signal.aborted) return
      const run=await prepareCapture(context,state,bank,start,crossfade,signal)
      if(signal.aborted||!output.active()) return
      active.current=run
      show(run.cursor())
      const timer=setInterval(()=>{
        const next=run.cursor()
        if(next.done) close(true)
        else show(prev=>prev && prev.bar===next.bar && prev.next===next.next?prev:next)
      },80)
      signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
    }catch(e){if(!signal.aborted) failed(e)}
  }
  function launch(scene:number){
    try{
      const run=active.current
      if(run) {
        const plan=scene && action!=='off'?{action,count}:undefined
        if(run.launch(scene,plan)) chain(!!plan)
        show(run.cursor())
      }
    }catch(e){failed(e)}
  }
  const remaining=cursor && cursor.next>=0?16-cursor.next:0
  const tooLong=action!=='off' && count>remaining && !!remaining
  const keepEarly=planned && !!cursor?.waiting
  const summary=useMemo(()=>sequenceSummary(state,bank,start,cursor?.played??[],crossfade),[state,bank,start,cursor,crossfade])
  const canKeep=!!cursor && cursor.bar>=0 && (keepEarly||cursor.queued===undefined)
  return <>
    <button className="choice" disabled={!bank.some(Boolean)} onClick={()=>void begin()}>Capture live launches</button>
    {error&&<p role="alert">{error}</p>}
    <dialog ref={dialog} className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-zinc-100"
      aria-label="Live scene capture" onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}>
      <h2 className="font-semibold">Live scene capture</h2>
      <p className="my-3">Tap a scene to start. Each new launch waits for the next available bar. After 16 bars the queue updates automatically. No microphone is used.</p>
      {replacing&&<p className="mb-2 text-amber-300">Keeping a capture replaces the current queue.</p>}
      <div className="flex flex-wrap gap-2">
        <label className="min-w-0 flex-1">Live follow
          <select aria-label="Live follow" className="choice" value={action} disabled={!!cursor?.waiting}
            onChange={e=>follow(e.currentTarget.value as Follow|'off')}>
            <option value="off">Manual</option>
            <option value="next">Next scene</option>
            <option value="previous">Previous scene</option>
            <option value="repeat">Repeat scene</option>
          </select>
        </label>
        {action!=='off' && <label>Launches
          <select aria-label="Live launch count" className="choice" value={count} disabled={!!cursor?.waiting}
            onChange={e=>length(+e.currentTarget.value)}>
            {Array.from({length:15},(_,i)=><option key={i}>{i+2}</option>)}
          </select>
        </label>}
      </div>
      {action!=='off' && <p className="my-2 text-sm text-zinc-300">Tap to schedule one launch per bar. Skip empty scenes and wrap around.
        The final scene plays until your next launch. Rest schedules one change.</p>}
      {tooLong && <p className="text-amber-300">Only {remaining} bars left. Reduce launches or switch to Manual.</p>}
      <p role="status" className="min-h-11 text-sky-200">{!cursor?'Preparing samples…':
        cursor.bar<0?'Ready to launch':'Bar '+(cursor.bar+1)+' / 16 · '+name(cursor.active??0)}
        {cursor?.queued!==undefined?' · Next '+name(cursor.queued):''}
        {cursor && cursor.waiting>1?' · '+cursor.waiting+' scheduled':''}</p>
      <div className="grid grid-cols-2 gap-2">
        {[1,2,3,4,0].map(scene=><button key={scene} className="action secondary min-h-12"
          disabled={!cursor||cursor.next<0||(scene===0?cursor.bar<0:tooLong||!bank.slice((scene-1)*4,4*scene).some(Boolean))}
          aria-pressed={cursor?.active===scene} onClick={()=>launch(scene)}>{scene?'Launch '+scene:'Rest'}</button>)}
        <button className="action secondary min-h-12" onClick={()=>close()}>Cancel</button>
      </div>
      <button className="choice mt-3" disabled={!canKeep}
        onClick={()=>close(true)}>{keepEarly?'Stop and keep only played bars':'Stop and keep played bars'}</button>
      <button className="choice" disabled={!canKeep||!summary.text} onClick={()=>close(true,true)}>Stop and insert played bars</button>
      {cursor && summary.text && <p className="mt-2 text-sky-200">{summary.text} · from {clock(cursor.from)}. Saves the pad bank too.</p>}
      {summary.error && <p className="mt-2 text-amber-300">Keep a draft instead. {summary.error}</p>}
      <p>The current bar is kept in full. Trailing rests are removed. Preview volume is reduced. Insert keeps your pad levels, so check the mix for clipping.</p>
    </dialog>
  </>
}

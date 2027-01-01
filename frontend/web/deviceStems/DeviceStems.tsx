import { useEffect, useRef, useState } from 'react'
import { AudioLines, FolderOpen } from 'lucide-react'
import type { Snapshot } from '../library'
import {clock,type Clip} from '../session'
import { stemRoom, type StemReview } from '../stems'
import { models, type Model } from '../pair'
import { catalog,groups,separate,outputNames } from './catalog'
import {checkGPU,checkSpace,deviceStems,foreground,verifyModel} from './job'
import { hop, outputBytes, remainingTime, sameJob, windowCount, type StemCheckpoint } from './checkpoint'

import {changed,choiceOf,decodePause,encodePause,matchesOriginal,matchesRecipe,pauseLimit,recipe,type Slot} from './pause'
import {commitPause,discardPause,inspectPause,pausePage} from './pauseStore'

// Only a user-selected file handle, kept outside project state. Never copy
// weights into IndexedDB, archives, revision history or sync.
let remembered:{model:Model;file:File}|undefined

interface Props {
  original:Clip
  dry:boolean
  recall(from:number,to:number,dry:boolean):void
  saved?:StemCheckpoint
  save(next:StemCheckpoint|undefined):void
  current:Snapshot
  clip:Clip
  busy:boolean
  unavailable:string
  budget?:number
  review(value:StemReview):void
  progress(message:string):void
  run(fn:(signal:AbortSignal,allowPause:(controller?:AbortController)=>void)=>Promise<void>):Promise<void>
}

export function DeviceStems({original,dry,recall,saved,save,current,clip,busy,unavailable,budget,review,progress,run}:Props) {
  const ready=!unavailable
  const [slot,showSlot]=useState<Slot>()
  const [persist,preserve]=useState(false)
  const [status,notice]=useState('')
  const [picked,fresh]=useState(false)
  const read=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>read.current?.abort(),[])
  function refresh(){
    if(saved||busy)return
    read.current?.abort()
    const token=read.current=new AbortController()
    notice('')
    showSlot(undefined)
    preserve(false)
    inspectPause(token.signal).then(value=>{
      if(!token.signal.aborted)showSlot(value)
    }).catch(()=>{
      if(!token.signal.aborted)notice('Saved pauses are unavailable. In-memory separation is still available.')
    })
  }
  const [model,choose]=useState<Model>(remembered?.model??models[0])
  const [file,select]=useState<File|undefined>(remembered?.file)
  const [retain,keep]=useState(!!remembered)
  const [gpu,available]=useState<boolean>()
  const [retry,probe]=useState(0)
  const [verified,checked]=useState(false)
  const [approved,approve]=useState(false)
  const [individual,layout]=useState(false)
  const [outputs,selectOutputs]=useState<number[]>()
  const names=individual?separate:groups
  const indices=names.map((_,i)=>i)
  const kept=outputs??indices
  const choice={model,approved,individual,outputs}
  const windows=windowCount(choice,clip.length)
  const step=hop(choice)
  // Let people audition the full separation even if only a subset fits.
  const limited=ready && kept.length>1 && stemRoom(current,clip,budget,kept.length,false).reason
  const source=current.media.get(clip.asset)
  const previous=saved && sameJob(saved,clip,source,file,choice)?saved:undefined
  // Keep the source and result until the user explicitly discards them.
  // Never resume a checkpoint after a source identity change.
  const stale=!!saved&&!previous
  const ref=useRef<HTMLInputElement>(null)
  const summary=useRef<HTMLParagraphElement>(null)
  const reveal=useRef<StemCheckpoint|undefined>(undefined)
  useEffect(()=>{
    if(busy || !reveal.current)return
    const requested=reveal.current
    reveal.current=undefined
    if(requested===previous && summary.current && !document.hidden){
      summary.current.focus({preventScroll:true})
      summary.current.scrollIntoView({block:'center'})
    }
  },[busy,previous])
  const meta=catalog[model]
  const bs=model===models[0]
  const supported=bs || gpu===true
  useEffect(()=>{
    if(bs) return
    return checkGPU(available)
  },[bs,retry])
  const ok=file?.size===meta.bytes
  const paused=slot?.pause
  const occupied=!!paused||!!slot?.damaged
  // Retention consent is specific to the input, model and output selection.
  useEffect(()=>{
    if(!saved)preserve(false)
  },[model,individual,outputs,clip.id,clip.asset,clip.offset,clip.start,clip.length,dry])
  const sameOriginal=paused&&matchesOriginal(paused,current.doc.id,original)
  const matches=paused&&matchesRecipe(paused,current.doc.id,original,clip,dry,choice)
  const bytes=outputBytes(choice,clip.length)
  function recallSettings(){
    if(!paused||!sameOriginal||saved)return
    forget()
    layout(paused.individual)
    selectOutputs(paused.outputs)
    if(bs)available(undefined)
    choose(paused.model)
    const from=paused.input.start-original.start
    recall(from,from+paused.input.length,paused.dry)
    notice('Choose the model file again and confirm the terms. Restore checks the source. Resume verifies the model.')
  }
  function recover(){
    if(!paused||!slot||!matches||!source||!file||!picked||!canStart||saved)return
    void run(owner=>foreground(owner,async signal=>{
      progress('Checking saved range and source audio…')
      const key=await recipe(current.doc.id,original,clip,dry,source,choice,signal)
      progress('Reading saved windows…')
      const next=await decodePause(paused,key,clip,source,choice,file,index=>pausePage(slot,index,signal),signal)
      const observed=await inspectPause(signal)
      if(!observed.pause||observed.damaged||observed.ticket!==slot.ticket)throw Error(changed)
      signal.throwIfAborted()
      preserve(true)
      notice('')
      reveal.current=next
      save(next)
    }))
  }
  function release(){
    if(!saved||!slot?.pause)return
    void run(async signal=>{
      let current:Slot|undefined
      try{current=await inspectPause(signal)}catch{/* Ask before releasing the memory copy. */}
      signal.throwIfAborted()
      const intact=current?.pause&&!current.damaged&&current.ticket===slot.ticket
      if(!intact&&!window.confirm(
        'The saved pause changed or is unavailable. Discard just this in-memory progress? Other saved pauses will not change.'))return
      forget()
      preserve(false)
      showSlot(current)
      notice(intact?'Pause kept on this device. Reload the settings to resume.':'Discarded just this in-memory copy.')
    })
  }
  function discard(){
    if(!slot||!occupied||!window.confirm('Delete this saved stem pause on this device? Project media and inserted tracks stay unchanged.'))return
    void run(async signal=>{
      const empty=await discardPause(slot,signal)
      showSlot(empty)
      preserve(false)
      notice('Saved pause deleted.')
      if(saved)save(undefined)
    })
  }
  async function storage(owner:AbortSignal){
    return foreground(owner,signal=>prepareStorage(signal))
  }
  async function prepareStorage(signal:AbortSignal){
    if(!persist)return
    if(!slot||!source||slot.damaged||!!slot.pause!==!!previous||bytes>pauseLimit)
      throw Error('Check the saved pause and remaining space first.')
    progress('Checking storage and source audio…')
    await checkSpace(signal,bytes*2+16*1024*1024,true)
    const observed=await inspectPause(signal)
    if(observed.damaged||!!observed.pause!==!!slot.pause||observed.ticket!==slot.ticket)throw Error(changed)
    const key=await recipe(current.doc.id,original,clip,dry,source,choice,signal)
    let active=slot
    if(active.pause&&key.signature!==active.pause.signature)throw Error('Source changed. Reopen the original selection.')
    return {
      async write(next:StemCheckpoint,worker:AbortSignal){
        progress('Saving completed stem window…')
        const packet=await encodePause(key,active.pause,next,worker)
        await checkSpace(worker,packet.page.byteLength*2+bytes,true)
        active=await commitPause(active,packet,worker)
        showSlot(active)
        save(next)
      },
      async complete(owner:AbortSignal){
        preserve(false)
        // A completed review survives a concurrent discard or quota error.
        try{showSlot(await discardPause(active,owner))}
        catch{notice('Separation completed. Refresh the saved pause before removing it.')}
      },
    }
  }
  function oneWindow(){
    if(!file)return
    void run(async signal=>{
      const store=await storage(signal)
      progress(previous?'Starting next window…':'Starting first window…')
      const result=await deviceStems(current,clip,file,choice,signal,
        (p,label)=>progress(label+' · '+Math.round(p*100)+'%'),budget,{oneWindow:true,previous,persist:store?.write})
      signal.throwIfAborted()
      reveal.current=result
      save(result)
    })
  }
  const canStart=!stale && supported && ok && ready && approved
  function forget(){
    fresh(false)
    checked(false)
    remembered=undefined
    save(undefined)
    select(undefined)
    keep(false)
    approve(false)
    if(ref.current) ref.current.value=''
  }
  const field='block w-full min-h-11 rounded border border-zinc-700 bg-neutral-950 px-2 text-sm'
  return <details className="mt-2 border-y border-zinc-700 pb-2" onToggle={e=>{
    if(e.currentTarget.open&&!saved&&!persist)refresh()
  }}>
    <summary className="cursor-pointer py-3 font-semibold">AI stems on this device</summary>
    <p className="mb-2 text-xs text-zinc-400">Choose a model file already on this device. Audio stays here during separation. Only tracks you add can sync with your project.</p>
    <p className="mb-2 text-xs text-amber-200">BS-RoFormer SW requires permission for the checkpoint. Both Meta DeFormer models are restricted to noncommercial use under CC BY-NC 4.0.</p>
    <fieldset className="min-w-0" disabled={!!saved}>
    <label>Separation model
      <select className={field} value={model} onChange={e=>{
        const next=models.find(id=>id===e.target.value)
        if(next){forget();selectOutputs(undefined);layout(false);if(bs)available(undefined);choose(next)}
      }}>{models.map(id=><option key={id} value={id}>{catalog[id].name}</option>)}</select>
    </label>
    {!bs && <label className="mt-2 block">Local output
      <select className={field} value={individual?'12':'6'} onChange={e=>{layout(e.target.value==='12');selectOutputs(undefined);save(undefined)}}>
        <option value="6">Six groups</option><option value="12">Twelve separate tracks</option>
      </select>
    </label>}
    <p className="my-2 text-xs text-zinc-400">{bs?'Six groups · WebAssembly SIMD.':'Requires WebGPU and substantial free memory. Try S before M.'} Keep Studio open. Start with a few seconds. Long selections can take hours.</p>
    {!supported && (gpu===undefined?<p role="status">Checking WebGPU on this device…</p>:
      <div className="text-amber-200">
        <p>Hardware WebGPU is unavailable here. Choose BS-RoFormer or use the paired desktop.</p>
        <button className="action secondary" onClick={()=>{available(undefined);probe(n=>n+1)}}>Check again</button>
      </div>)}
    <label className={'choice '+(supported?'cursor-pointer':'opacity-50')}>
      <FolderOpen size={16} className="shrink-0"/>
      <span className="min-w-0 break-all">{ok?'Change checkpoint':meta.file+' · '+Math.ceil(meta.bytes/1048576)+' MiB'}</span>
      <input ref={ref} type="file" className="sr-only" aria-label="Local separation checkpoint" disabled={!supported}
        onChange={e=>{checked(false);fresh(!!e.target.files?.[0]);select(e.target.files?.[0]);save(undefined);remembered=undefined;keep(false);approve(false)}}/>
    </label>
    {file && <div className="flex items-center gap-2">
      <span className={'min-w-0 flex-1 truncate text-xs '+(ok?'text-zinc-300':'text-amber-200')}>{ok?file.name:'File size differs. Choose '+meta.file}</span>
      <button className="action secondary" onClick={forget}>Forget file</button>
    </div>}
    {ok && <label className="flex min-h-11 items-center gap-2 text-xs">
      <input type="checkbox" className="size-5 shrink-0" checked={retain} onChange={e=>{
        keep(e.target.checked)
        if(!e.target.checked) remembered=undefined
      }}/> Reuse after separation until Studio reloads. No extra copy.
    </label>}
    <label className="my-2 flex min-h-11 items-center gap-2 text-xs">
      <input type="checkbox" className="size-5 shrink-0" checked={approved} onChange={e=>{approve(e.target.checked);if(!e.target.checked) {save(undefined);remembered=undefined}}}/>
      {bs?'I have permission to use this BS-RoFormer checkpoint.':'I will use Meta DeFormer only for noncommercial purposes under CC BY-NC 4.0.'}
    </label>
    {ok&&<button className="choice" disabled={!approved} onClick={()=>file&&void run(async signal=>{
      checked(false)
      progress('Verifying checkpoint…')
      await verifyModel(file,choice,signal,(fraction,label)=>progress(label+' · '+Math.round(fraction*100)+'%'))
      signal.throwIfAborted()
      checked(true)
    })}>Check model file only</button>}
    {verified&&<p className="text-xs text-sky-200" role="status">File matches {meta.name}. This file check uses no audio. Separation checks again and still requires enough memory.</p>}
    <details className="my-2">
      <summary className="min-h-11 cursor-pointer">Keep outputs · {kept.length} of {names.length}</summary>
      <p className="text-xs text-zinc-300">Keep just the parts you need to reduce storage. {bs?'The full model still runs.':'DeFormer skips unselected outputs after shared processing.'} Discard paused progress before changing outputs.</p>
      <div className="my-2 flex flex-wrap gap-2">
        <button className="action secondary" disabled={kept.length===1&&kept[0]===0}
          onClick={()=>{save(undefined);selectOutputs([0])}}>Vocals only</button>
        <button className="action secondary" disabled={kept.length===names.length}
          onClick={()=>{save(undefined);selectOutputs(undefined)}}>All outputs</button>
      </div>
      <div className="grid grid-cols-2 gap-x-2">{names.map((name,i)=>
        <label key={name} className="flex min-h-11 items-center gap-2 text-xs">
          <input type="checkbox" className="size-5 shrink-0" aria-label={'Keep '+name}
            disabled={kept.length===1&&kept[0]===i} checked={kept.includes(i)} onChange={e=>{
              const next=indices.filter(j=>j===i?e.target.checked:kept.includes(j))
              save(undefined)
              selectOutputs(next.length===names.length?undefined:next)
            }}/>{name}
        </label>)}</div>
    </details>
    </fieldset>
    {unavailable && <p role="status" className="my-2 text-sm text-amber-200">Local separation unavailable. {unavailable}</p>}
    {limited && <p role="status" className="my-2 text-sm text-amber-200">
      There isn’t room for all {kept.length} tracks. Choose fewer in Keep outputs, or compare them all and add a selection. {limited}
    </p>}
    {ready && <p className="text-xs text-zinc-400">
      {windows} {windows===1?'window':'windows'} · {Math.ceil(outputBytes(choice,clip.length)/1048576)} MiB stereo before workspace copies.
      {' '}Review and insert after separation. Hiding Studio stops this job. {persist?'Completed windows are kept on this device.':'Paused progress stays in memory only. Reloading Studio or closing the app loses it.'}
    </p>}
    {!saved&&<section aria-label="Pause recovery" className="my-2 grid min-w-0 gap-2 rounded bg-neutral-950 p-2 text-xs">
      {slot&&!occupied&&ready&&windows>1&&<>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0" checked={persist&&bytes<=pauseLimit}
            disabled={bytes>pauseLimit} onChange={e=>preserve(e.target.checked)}/>
          Keep completed windows after reload
        </label>
        <p>One pause per device profile. Stores up to {Math.ceil(bytes/1048576)} MiB of unencrypted separated audio and source details locally. No weights or permissions. Cleared after separation or deletion. Browser storage can be evicted.</p>
        {bytes>pauseLimit&&<p>For saved pauses, shorten the range or choose fewer parts to fit 256 MiB.</p>}
      </>}
      {slot?.damaged&&<p role="alert">Unreadable or incompatible saved pause. Delete it to free this slot.</p>}
      {paused&&<>
        <p>Saved pause · {catalog[paused.model].name} · {paused.pages.length} completed {paused.pages.length===1?'window':'windows'}</p>
        {sameOriginal?<>
          <p>{paused.dry?'Dry':'Clip'} · {clock(paused.input.start)} – {clock(paused.input.start+paused.input.length)} · {outputNames(choiceOf(paused)).join(', ')}</p>
          <button className="action secondary" onClick={recallSettings}>Load paused settings</button>
          <p>{matches?'Choose the model file and confirm permission again.':'Use the same range, source, model and outputs to restore.'} The full file is verified when you resume.</p>
          <button className="action secondary" disabled={!matches||!picked||!canStart} onClick={recover}>Restore saved pause</button>
        </>:<p>Open the original project and unchanged clip to restore it. Other jobs can run in memory.</p>}
      </>}
      {occupied&&<button className="action secondary" onClick={discard}>Delete saved pause</button>}
      {status&&<p role="status">{status}</p>}
      {(occupied||status)&&<button className="text-choice min-h-11" onClick={refresh}>Refresh saved pause</button>}
    </section>}
    {ready && ok && windows>1 && !saved && <div className="my-2 rounded bg-neutral-950 p-2">
      <p className="mb-2 text-xs">Try the first {(2*step/48000).toFixed(1)} s of audio to estimate the time. Resume from this window without adding tracks.</p>
      <button className="choice" disabled={!canStart} onClick={oneWindow}>Run first window</button>
    </div>}
    {saved&&!busy&&<p data-close-guard tabIndex={-1} className="my-2 text-amber-200">
      {stale?'The source changed. Discard this progress before starting again.':persist?'Resume, keep the saved pause or delete it before closing Audio tools.':'Resume or discard local progress before closing Audio tools or changing settings.'}
    </p>}
    {previous && <div className="my-2 rounded bg-neutral-950 p-2">
      <p ref={summary} tabIndex={-1} role="status">Window {previous.resume.start/step} of {windows} · About {remainingTime(windows-previous.resume.start/step,previous.secondsPerWindow)} left</p>
      <p className="mt-1 text-xs">{(previous.resume.start/48000).toFixed(1)} s complete · {outputBytes(choice,previous.resume.start+step).toLocaleString()} bytes of audio held here, including overlap. Estimate includes setup and may vary. Resume checks the file again.</p>
      {previous.resume.start+2*step<clip.length&&<>
        <p className="my-2 text-xs">Run one more window and pause, or resume below to finish all remaining windows.</p>
        <button className="choice" disabled={!canStart} onClick={oneWindow}>Run next window</button>
      </>}
    </div>}
    {saved&&(persist?<div className="grid gap-1">
      <button className="action secondary" onClick={release}>Keep saved pause and unlock tools</button>
      <button className="text-choice min-h-11 text-sky-300" onClick={discard}>Delete saved pause</button>
    </div>:<button className="text-choice min-h-11 text-sky-300" onClick={()=>save(undefined)}>Discard local progress</button>)}
    <button className="choice" disabled={!canStart}
      onClick={()=>file && void run(async (signal,allowPause)=>{
        const store=windows>1?await storage(signal):undefined
        const pause=new AbortController()
        if ((previous?.resume.start??0)+2*step<clip.length) allowPause(pause)
        progress(previous?'Resuming…':'Starting separation…')
        const result=await deviceStems(current,clip,file,choice,signal,
          (p,label)=>progress(label+' · '+Math.round(p*100)+'%'),budget,{
            previous,persist:store?.write,pause:pause.signal,save(next){
              save(next)
              if(next.resume.start+2*step>=clip.length)allowPause()
            },
          })
        signal.throwIfAborted()
        if('resume' in result){reveal.current=result;save(result);return}
        await store?.complete(signal)
        signal.throwIfAborted()
        save(undefined)
        if(retain) remembered={model,file}
        review(result)
      })}><AudioLines size={16}/> {previous?'Resume':'Separate'} with {meta.name}</button>
  </details>
}

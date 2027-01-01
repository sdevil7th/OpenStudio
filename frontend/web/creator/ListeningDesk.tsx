import {readWithDeadline} from '../readWithDeadline'
import { useOnLeave } from '../live/useOnLeave'
import { awaitRoute } from '../live/output'
import { PreviewOutput } from '../live/previewOutput'
import { silencePreview } from '../process/compareAudio'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Headphones } from 'lucide-react'
import { RATE } from '../session'
import { importCode, newCode } from '../sync/private'
import { note, type Proposal } from '../collaboration/review'
import { rangeSeconds, type Span } from '../stream/range'
import {
  checkReplies, encryptListening, maxReplies, maxExcerpt,
  openListening, type ListeningCopy, type Response,
} from './listening'

import type { ListeningSource } from './listeningSource'
type Verified=Awaited<ReturnType<ListeningSource['verify']>>

type View=
  | {mode:'preview';copy:ListeningCopy;code:string}
  | {mode:'listen';copy:ListeningCopy;key:CryptoKey}
  | {mode:'reply';response:Response;verified?:Verified;warning?:string}

const frames=(value:string)=>value.trim()?Math.round(Number(value)*RATE):NaN
const describe=(error:unknown)=>error instanceof Error?error.message:'Could not complete this operation.'

function Player({audio,span,mark,locked}:{locked:boolean;audio:Blob;span:Span;mark?:(frame:number)=>void}) {
  const player=useRef<PreviewOutput|undefined>(undefined)
  const startup=useRef<AbortController|undefined>(undefined)
  const voice=useRef<AudioBufferSourceNode|undefined>(undefined)
  const [position,locate]=useState(span.from)
  const [playing,play]=useState(false)
  const [error,report]=useState('')
  const timer=useRef<number|undefined>(undefined)

  function release() {
    startup.current?.abort()
    startup.current=undefined
    window.clearInterval(timer.current)
    if(voice.current)silencePreview(voice.current)
    voice.current=undefined
    player.current?.close()
    player.current=undefined
  }
  useLayoutEffect(()=>release,[])
  function stop() { release(); play(false) }
  useOnLeave(stop)
  // A locked form cannot expose Pause. Retire even an initializing player.
  useLayoutEffect(()=>{if(locked)stop()},[locked])

  async function start() {
    if(player.current || document.hidden) return
    const at=position===span.to?span.from:position
    const timeout=Error('Excerpt preview timed out. Check the output and try again.')
    let preview:PreviewOutput|undefined
    try {
      preview=player.current=new PreviewOutput(()=>{
        if(preview===player.current) {stop();report('Playback interrupted. Check your audio output and retry.')}
      })
      play(true)
      report('')
      const output=preview
      const {signal}=startup.current=new AbortController()
      const result=await readWithDeadline(async()=>{
        const ctx=await output.resume()
        if(!ctx || signal.aborted)return
        const bytes=await audio.arrayBuffer()
        if(signal.aborted || !output.active())return
        return {ctx,data:await ctx.decodeAudioData(bytes)}
      },12000,()=>timeout,signal)
      if(preview!==player.current || signal.aborted)return
      if(!result || document.hidden || !output.active()){stop();return}
      const {ctx,data}=result
      startup.current=undefined
      const source=voice.current=ctx.createBufferSource()
      source.buffer=data
      const gain=ctx.createGain()
      gain.gain.value=.35
      source.connect(gain).connect(ctx.destination)
      source.onended=()=>{if(preview===player.current) {stop();locate(span.to)}}
      const now=ctx.currentTime
      source.start(now,(at-span.from)/RATE)
      locate(at)
      timer.current=window.setInterval(()=>locate(Math.min(span.to,at+Math.round((ctx.currentTime-now)*RATE))),50)
    } catch(error) {
      if(preview===player.current) {
        stop()
        report(error===timeout?timeout.message:'Cannot play this excerpt on this device.')
      }
    }
  }

  return <div>
    <div className="artist-row">
      <button onClick={()=>playing?stop():void start()}>{playing?'Pause excerpt':'Play excerpt'}</button>
      {mark && <button onClick={()=>mark(Math.min(position,span.to-1))}>Mark here</button>}
      <output className="font-mono">{rangeSeconds(position)} s</output>
    </div>
    <input aria-label="Excerpt playhead" type="range" min={span.from} max={span.to} value={position}
      onChange={e=>{stop();locate(Number(e.target.value))}}/>
    {error && <p role="alert" className="artist-error">{error}</p>}
  </div>
}

function times(item:Span|Proposal) {
  return rangeSeconds(item.from)+(item.to!==undefined?'–'+rangeSeconds(item.to):'')+' s'
}

export function ListeningDesk({source,lock}:{source:ListeningSource;lock:(value:boolean)=>void}) {
  const {duration,frame,revision}=source
  const initial=duration-frame>=RATE/4?frame:0
  const [start,setStart]=useState(rangeSeconds(initial))
  const [stop,setEnd]=useState(rangeSeconds(Math.min(duration,initial+maxExcerpt)))
  const [view,show]=useState<View>()
  const [approval,approve]=useState(false)
  const [file,select]=useState<File>()
  const [code,enter]=useState('')
  const [notes,update]=useState<Proposal[]>([])
  const [text,write]=useState('')
  const [point,place]=useState(''), [until,finish]=useState('')
  const [chosen,choose]=useState<string[]>([])
  const [error,report]=useState(''), [status,tell]=useState('')
  const [revealed,reveal]=useState(false)
  const active=useRef<{job:AbortController;interruptible:boolean}|undefined>(undefined)
  const [work,busy]=useState<{label:string;cancel?:()=>void}>()
  useEffect(()=>()=>active.current?.job.abort(),[])
  useOnLeave(()=>{
    reveal(false)
    approve(false)
    if(active.current?.interruptible)active.current.job.abort()
  })

  async function run(label:string,task:(signal:AbortSignal)=>Promise<void>,{interruptible=true}={}) {
    if(active.current || document.hidden) return
    const job=new AbortController()
    active.current={job,interruptible}
    const cancel=()=>{
      if(active.current?.job!==job || !active.current.interruptible) return
      approve(false)
      job.abort()
    }
    lock(true);busy({label,cancel:interruptible?cancel:undefined});report('');tell('')
    try {
      // Local reads can outlive Cancel. Each task checks its signal before
      // publishing, and the picker takes over cancellation after handoff.
      const pending=task(job.signal)
      if(interruptible)await awaitRoute(pending,job.signal)
      else await pending
    } catch(error) {
      if(active.current?.job===job)report(job.signal.aborted?'Cancelled.':describe(error))
    } finally {
      if(active.current?.job===job){active.current=undefined;lock(false);busy(undefined)}
    }
  }

  function reset() {
    reveal(false);show(undefined);approve(false);select(undefined);enter('');choose([]);update([])
    write('');place('');finish('');report('');tell('')
  }
  async function prepare(signal:AbortSignal) {
    const span={from:frames(start),to:frames(stop)}
    const copy=await source.prepare(span,signal)
    signal.throwIfAborted()
    show({mode:'preview',copy,code:newCode()})
  }
  async function open(signal:AbortSignal) {
    if(!file) return
    const {content,key}=await openListening(file,code,signal)
    signal.throwIfAborted()
    if('audio' in content) {
      enter('');select(undefined)
      place(rangeSeconds(content.ref.from))
      show({mode:'listen',copy:content,key})
      return
    }
    try {
      const verified=await source.verify(content,signal)
      signal.throwIfAborted()
      show({mode:'reply',response:content,verified})
    } catch(error) {
      signal.throwIfAborted()
      show({mode:'reply',response:content,warning:describe(error)})
    }
    // Keep React and the file chooser in sync if comparison is cancelled.
    enter('');select(undefined)
  }
  function edit(next:Proposal[]) {update(next);approve(false);report('');tell('')}
  function add() {
    if(view?.mode!=='listen') return
    const next=[...notes,note(frames(point),text,until===''?undefined:frames(until))]
    try {checkReplies(view.copy.ref,next);edit(next);write('');finish('')}
    catch(error){report(describe(error))}
  }
  async function save(signal:AbortSignal) {
    if(!approval || !view || view.mode==='reply') return
    const file=view.mode==='preview'?
      await encryptListening(view.copy,await importCode(view.code),signal):
      await encryptListening({ref:view.copy.ref,notes},view.key,signal)
    signal.throwIfAborted()
    // Opening the native file picker can itself hide Studio. Once the file
    // has been handed off, only the picker can cancel that write.
    if(document.hidden || active.current?.job.signal!==signal)throw Error('Cancelled. Check the excerpt before sharing.')
    active.current.interruptible=false
    busy({label:'Saving file…'})
    await source.save(file,view.mode==='preview'?'listening-copy.osjob':'listening-reply.osjob')
    approve(false)
    tell('Check your saved file. Share it privately with the intended person.')
  }
  const ref=view && (view.mode==='reply'?view.response.ref:view.copy.ref)
  return <div className="artist-stack">
    <fieldset className="artist-stack min-w-0" disabled={!!work}>
      {!view && <div className="artist-columns">
        <section className="artist-card artist-stack">
          <h3><Headphones size={16}/>Make a listening copy</h3>
          {duration>=RATE/4 ? <>
            <p>Choose 0.25–60 seconds of the master mix. Check the exact excerpt before saving.</p>
            <label>Excerpt start (s)<input type="number" step="any" value={start} onChange={e=>setStart(e.target.value)}/></label>
            <label>Excerpt end (s)<input type="number" step="any" value={stop} onChange={e=>setEnd(e.target.value)}/></label>
            <button className="artist-primary" onClick={()=>void run('Rendering excerpt…',prepare)}>Preview excerpt</button>
          </> : <p>Add at least 0.25 seconds of audio to share your mix.</p>}
        </section>
        <section className="artist-card artist-stack">
          <h3>Open a copy or reply</h3>
          <p>For feedback, open the original mix first. Check the sender separately. A code alone cannot verify identity.</p>
          <label>Listening file<input type="file" onChange={e=>select(e.target.files?.[0])}/></label>
          <label>Listening code<input type="password" autoComplete="off" spellCheck={false} maxLength={64}
            value={code} onChange={e=>enter(e.target.value)}/></label>
          <button disabled={!file || !code.trim()} onClick={()=>void run('Checking file…',open)}>Open private file</button>
        </section>
      </div>}
      {ref && <h3>Project time · {times(ref)}</h3>}
      {view && view.mode!=='reply' && <Player locked={!!work} audio={view.copy.audio} span={view.copy.ref}
        mark={view.mode==='listen'?frame=>{place(rangeSeconds(frame));finish('')}:undefined}/>}
      {view?.mode==='preview' && <>
        <p>Only this stereo excerpt, its start and end times, a random reference and a project and mix fingerprint go into the encrypted file. No stems, names or contacts. Recipients can keep and copy it.</p>
        <p>Keep this code for replies. Send it separately from the file. When this page is hidden, Studio hides the code and clears sharing approval.</p>
        <label>Listening code<input readOnly type={revealed?'text':'password'} value={revealed?view.code:''}
          placeholder="Hidden" spellCheck={false} autoComplete="off" onClick={e=>e.currentTarget.select()}/></label>
        <button onClick={()=>reveal(!revealed)}>{revealed?'Hide code':'Show code'}</button>
        <label className="artist-consent"><input type="checkbox" checked={approval} onChange={e=>approve(e.target.checked)}/>
          I saved the code and have permission to share this excerpt.</label>
      </>}
      {view?.mode==='listen' && <>
        <div className="artist-columns">
          <label>Note start (s)<input type="number" step="any" value={point} onChange={e=>place(e.target.value)}/></label>
          <label>Note end (optional)<input type="number" step="any" value={until} onChange={e=>finish(e.target.value)}/></label>
        </div>
        <label>Feedback<input type="text" autoComplete="off" spellCheck={false} maxLength={80} value={text} onChange={e=>write(e.target.value)}/></label>
        <button disabled={!text.trim() || notes.length>=maxReplies} onClick={add}>Add note · {notes.length}/{maxReplies}</button>
        {notes.map(n=><div className="artist-row" key={n.id}>
          <p className="min-w-0 flex-1 wrap-anywhere">{times(n)} · {n.text}</p>
          <button aria-label={'Remove '+n.text} onClick={()=>edit(notes.filter(i=>i!==n))}>Remove</button>
        </div>)}
        <p>The encrypted reply contains only listed notes, their IDs and times, the excerpt range, reference and fingerprint. No audio or profile. The artist opens it with the original code.</p>
        <label className="artist-consent"><input type="checkbox" disabled={!notes.length} checked={approval} onChange={e=>approve(e.target.checked)}/>
          Include the listed notes in my reply.</label>
      </>}
      {view && view.mode!=='reply' && <button className="artist-primary" disabled={!approval} onClick={()=>void run('Preparing encrypted file…',save)}>
        {view.mode==='preview'?'Save encrypted copy':'Save encrypted reply'}</button>}
      {view?.mode==='reply' && <>
        {view.verified?.revision===revision ? <>
          <Player locked={!!work} audio={view.verified.audio} span={view.response.ref}/>
          <p>Original excerpt matches. Selected notes become project markers and travel with any configured backups. Undo removes this batch.</p>
        </> : <p role="alert" className="artist-error">Read only. {view.warning || 'The project changed.'}</p>}
        {view.response.notes.map(n=>{
          const exists=view.verified?.exists(n.id)
          return <label key={n.id} className="artist-consent wrap-anywhere">
            <input type="checkbox" checked={chosen.includes(n.id)} disabled={exists || view.verified?.revision!==revision}
              onChange={e=>choose(e.target.checked?[...chosen,n.id]:chosen.filter(id=>id!==n.id))}/>
            {times(n)} · {n.text}{exists?' · Already added':''}
          </label>
        })}
        <button className="artist-primary" disabled={!chosen.length || view.verified?.revision!==revision} onClick={()=>void run('Saving notes…',
          ()=>view.verified!.accept(new Set(chosen)),{interruptible:false})}>Add feedback as markers</button>
      </>}
      {view && <button onClick={reset}>Clear listening session</button>}
    </fieldset>
    {work && <p role="status">{work.label}</p>}
    {work?.cancel && <button onClick={work.cancel}>Cancel</button>}
    {status && <p role="status" className="artist-notice">{status}</p>}
    {error && <p role="alert" className="artist-error">{error}</p>}
    <p className="artist-small">Closing Artist preview or leaving Listen clears unsaved notes and codes. Shared files cannot be recalled.</p>
  </div>
}

import { usesMembers } from '../instruments/mpe'
import { PreviewOutput } from '../live/previewOutput'
import { silencePreview } from '../process/compareAudio'
import { useOnLeave } from '../live/useOnLeave'
import { useEffect, useRef, useState } from 'react'
import { clock, RATE, readFrames, type Track } from '../session'
import { voices } from '../instruments/pattern'
import { ReviewRoom } from './ReviewRoom'
import { present } from './exchangeTimeline'
import { newCode } from '../sync/private'
import type { Snapshot } from '../library'
import type { ExchangeProps } from './types'
import { available, Nearby } from './Nearby'
import { accept, compose, editablePattern, examine, readPackage, remixCredit, type Package, type Review } from './transfer'

function Listen({take,session}:{take:Track; session:Snapshot}) {
  const [playing,play]=useState(false), [message,report]=useState('')
  const [selected,select]=useState(0)
  const player=useRef<PreviewOutput|undefined>(undefined)
  const voice=useRef<AudioBufferSourceNode|undefined>(undefined)
  const clip=take.clips[selected]
  function release() {
    if(voice.current)silencePreview(voice.current)
    voice.current=undefined
    player.current?.close()
    player.current=undefined
  }
  function stop(){release();play(false)}
  useOnLeave(stop)
  useEffect(()=>release,[])
  async function preview() {
    if (player.current) return stop()
    if (document.hidden) return
    report('')
    let output:PreviewOutput|undefined
    try {
      output=player.current=new PreviewOutput(()=>{
        if(output===player.current){stop();report('Playback interrupted. Check your output and retry.')}
      })
      play(true)
      const ctx=await output.resume()
      if(!ctx || !output.active())return
      const sound=await readFrames(session.media.get(clip.asset)!,0,Math.min(clip.length,RATE*12))
      if(!output.active())return
      const clipBuffer=ctx.createBuffer(sound.length,sound[0].length,RATE)
      for(let channel=0;channel<sound.length;channel++) {
        const plane=clipBuffer.getChannelData(channel)
        for(let i=0;i<plane.length;i++) plane[i]=.25*Math.max(-1,Math.min(1,sound[channel][i]))
      }
      const source=voice.current=ctx.createBufferSource()
      source.buffer=clipBuffer
      source.connect(ctx.destination)
      source.onended=()=>{if (output===player.current) stop()}
      source.start()
    } catch {
      if (player.current===output) {stop();report('Preview unavailable.')}
    }
  }
  return <div className="my-2">
    <label>Clip preview · first 12 s
      <select aria-label="Clip to preview" disabled={playing} value={selected} onChange={e=>select(Number(e.target.value))}
        className="mt-1 block w-full rounded bg-zinc-950 p-2">
        {take.clips.map((c,i)=><option key={c.id} value={i}>{clock(c.start)} · {c.name}</option>)}
      </select>
    </label>
    <button className="action secondary mt-2" onClick={()=>void preview()}>{playing?'Stop preview':'Play preview'}</button>
    {message}
  </div>
}

const input='mt-1 block w-full min-w-0 rounded border border-zinc-600 bg-zinc-950 p-2 select-text'
export function Exchange({current,save,busy,budget,install,host,frame}:ExchangeProps) {
  const [view,show]=useState<'live'|'home'|'write'|'read'|'review'|'sent'|'send'|'receive'>('home')
  const [code,setCode]=useState(''), [artist,setArtist]=useState(''), [recipient,setRecipient]=useState('')
  const [message,report]=useState(''), [note,annotate]=useState('')
  const [selected,select]=useState<string[]>([])
  const [patternTracks,sharePatterns]=useState<string[]>([])
  const [remix,allowRemix]=useState(false)
  const [title,setTitle]=useState('')
  const [credit,attribute]=useState('')
  const [approved,approve]=useState(false)
  const [timing,includeTiming]=useState(false)
  useEffect(()=>approve(false),[artist,recipient,selected,patternTracks])
  const [cues,chooseCues]=useState<string[]>([])
  const [payload,store]=useState<Blob>()
  const [incoming,setIncoming]=useState<Package>()
  const [review,inspect]=useState<Review>()
  const [preview,listen]=useState('')
  const [loading,setLoading]=useState(false)
  const controller=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>controller.current?.abort(),[])
  async function run(fn:(signal:AbortSignal)=>Promise<void>) {
    if (busy || controller.current) return
    const operation=controller.current=new AbortController()
    setLoading(true)
    report('Checking files…')
    try {
      await fn(operation.signal)
      report('')
    } catch(error) {
      report(operation.signal.aborted?'Cancelled. Your project is unchanged.':
        error instanceof Error ? error.message : 'Could not complete the exchange.')
    } finally { setLoading(false);controller.current=undefined }
  }
  const reply=incoming?.info.kind==='invitation' && incoming.info.id===current.doc.id
  const invitation=incoming?.info.kind==='invitation'
  const writing=view==='write'
  const session=writing?current:view==='review'?incoming?.snapshot:undefined
  const selecting=writing || !invitation
  function begin(next:'write'|'read'|'home') {
    allowRemix(false);approve(false);setTitle('');attribute('')
    includeTiming(false);chooseCues([]);sharePatterns([])
    show(next);store(undefined);report('');select([]);listen('');setIncoming(undefined);inspect(undefined)
    setCode(next==='write'?newCode():'');setArtist('');setRecipient('');annotate('')
  }
  const name=reply?'Proposed takes.osjob':'Studio invitation.osjob'
  const cuesOnly=reply && cues.length>0 && !selected.length
  const incomplete=(remix&&(!title.trim()||!credit.trim()||!approved)) || !artist.trim() || !recipient.trim() || (!selected.length && !cuesOnly)
  function prepare(direct:boolean) {
    void run(async signal=>{
      const file=await compose(current,selected,{from:artist,to:recipient,note},code,incoming,signal,{timing,markers:cues,patternTracks,
        ...(remix && approved && {remix:{scope:'private-return',title:title.trim(),credit:credit.trim()}})})
      signal.throwIfAborted()
      if (direct) {
        store(file)
        show('send')
      } else {
        await save(file,name)
        show('sent')
      }
    })
  }
  if(view==='live') return <ReviewRoom {...{current,install,busy,host,frame}} back={()=>begin('home')}/>
  const nearby=view==='send' || view==='receive'
  return <div className="min-w-0 text-sm leading-relaxed" data-saving={loading}>
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={busy || loading}>
      {view==='home' && <>
        <button className="choice" onClick={()=>show('live')}>Live review on local network</button>
        <p>Send an encrypted copy of selected tracks. Your collaborator can record in a separate project and return proposed takes.</p>
        <button className="choice" disabled={!current.doc.tracks.length} onClick={()=>begin('write')}>Invite a collaborator</button>
        <button className="choice" onClick={()=>begin('read')}>Open an invitation or review takes</button>
        <p className="text-zinc-400">To reply, reopen the original invitation while editing its copy. Keep the file and code. Share them separately with one trusted person. Names are unverified and access to copies cannot be revoked.</p>
      </>}
      {view==='sent' && <>
        <p>Send the encrypted file privately and share the exchange code separately. Keep both for the reply.</p>
        <label>Exchange code<textarea aria-label="Exchange code" className={input+' font-mono'} readOnly value={code} spellCheck={false}/></label>
        <small>Anyone with both can read this copy. Keep the original project for reviewing proposed takes.</small>
      </>}
      {nearby && <Nearby file={view==='send'?payload:undefined}
        receive={file=>{store(file);show('read')}}
        back={()=>{store(undefined);report('');show(view==='send'?'write':'read')}}/>}
      {view==='send' && payload && <>
        <details>
          <summary className="cursor-pointer py-2">Show exchange code</summary>
          <label>Exchange code<textarea aria-label="Exchange code" className={input+' font-mono'} readOnly value={code} spellCheck={false}/></label>
        </details>
        <button className="action secondary" onClick={()=>void run(async()=>{await save(payload,name)})}>Save encrypted copy</button>
      </>}
      {view==='read' && !payload && available() &&
        <button className="choice" onClick={()=>{report('');show('receive')}}>Receive over local network</button>}
      {view==='read' && <form className="flex min-w-0 flex-col gap-3" onSubmit={e=>{
        e.preventDefault()
        const file=payload ?? new FormData(e.currentTarget).get('exchange')
        if (!(file instanceof Blob)) return
        void run(async signal=>{
          const incoming=await readPackage(file,code,signal)
          const result=await examine(current,incoming,signal)
          signal.throwIfAborted()
          setIncoming(incoming);inspect(result);store(undefined);show('review')
        })
      }}>
        {payload ? <>
          <p>Enter the exchange code shared separately. Keep the file and code to reply later.</p>
          <button type="button" className="action secondary"
            onClick={()=>void run(async()=>{await save(payload,'Received exchange.osjob')})}>Save received copy</button>
        </> : <label>Collaboration file · .osjob<input className={input} name="exchange" type="file" required/></label>}
        <label>Exchange code<input type="password" autoComplete="off" className={input} required value={code}
          onChange={e=>setCode(e.target.value.trim())}/></label>
        <button className="action primary">Review file</button>
      </form>}
      {view==='review' && incoming && review && <>
        <p className="break-words"><strong>{incoming.info.from}</strong> to {incoming.info.to}</p>
        <p className="whitespace-pre-wrap break-words">{incoming.info.note}</p>
        <p className={review.status==='conflict'?'text-amber-300':'text-sky-300'}>{review.detail}</p>
      </>}
      {incoming?.info.remix && (writing||view==='review') && <div className="rounded border border-amber-800 p-3">
        <p className="whitespace-pre-line break-all">{remixCredit(incoming.info)}</p>
        <p>Names and permissions are supplied by the participants. Verify them separately. The credit is copied to project notes with the editable copy or accepted takes.</p>
      </div>}
      {writing && <>
        <label>From<input className={input} readOnly={!!incoming?.info.remix} value={artist} maxLength={64} onChange={e=>setArtist(e.target.value)}/></label>
        <label>To<input className={input} readOnly={!!incoming?.info.remix} value={recipient} maxLength={64} onChange={e=>setRecipient(e.target.value)}/></label>
        <label>Notes<textarea className={input} maxLength={1200} value={note} onChange={e=>annotate(e.target.value)}/></label>
        {!reply && <>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={remix}
            onChange={e=>{allowRemix(e.target.checked);approve(false)}}/>Invite a private remix</label>
          {remix && <div className="space-y-2 rounded border border-neutral-700 p-3">
            <p>Allow the named recipient to make a private remix and send it back to you. No permission to publish or share onward. This records your instructions. It cannot prevent copying. Both participants need an updated editor.</p>
            <label>Source title<input className={input} value={title} maxLength={120} onChange={e=>{setTitle(e.target.value);approve(false)}}/></label>
            <label>Source credit<input className={input} value={credit} maxLength={120} onChange={e=>{attribute(e.target.value);approve(false)}}/></label>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={approved}
              onChange={e=>approve(e.target.checked)}/>I can authorize a private remix of the selected tracks.</label>
          </div>}
        </>}
        <p>Shared tracks include muted clips, track and clip names, starting tempo, levels and balance. Trimmed audio, separate dry sources, mixer automation and effect settings stay here. Editable notes and instrument settings require a separate choice on each track.</p>
        {reply && <p>For a reply without audio, choose markers below and leave all tracks unchecked.</p>}
      </>}
      {writing && <div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0" checked={timing} onChange={e=>includeTiming(e.target.checked)}/>
          Include tempo changes, time signatures and accents
        </label>
        <p className="text-xs text-zinc-400">{timing?'The full grid is shared. Click sounds stay here.':'Only the starting tempo is shared.'} Sharing the grid or markers requires an updated Studio.</p>
      </div>}
      {!writing && session?.doc.metronome && <p className="text-zinc-400">
        Grid · {session.doc.tempo} BPM · {session.doc.metronome.numerator}/{session.doc.metronome.denominator} · {session.doc.tempoMarkers?.length??0} tempo changes · {session.doc.meterMarkers?.length??0} meter changes.
        {!invitation && ' Your grid stays unchanged.'}
      </p>}
      {!!session?.doc.markers?.length && <details>
        <summary className="cursor-pointer py-3">Markers and regions · {selecting?cues.length+' selected':session.doc.markers.length}</summary>
        {selecting && <p className="text-xs text-zinc-400">{writing?'Only selected names, colors and positions will be shared.':'Choose markers to add at their original times.'}</p>}
        <div className="max-h-48 overflow-y-auto">
          {session.doc.markers.map(m=>{
            const exists=!writing && !invitation && present(current.doc,m)
            return <label className="flex min-h-11 items-center gap-2" key={m.id}>
              {selecting && <input type="checkbox" className="size-5 shrink-0" disabled={exists} checked={cues.includes(m.id)}
                onChange={e=>chooseCues(e.target.checked?[...cues,m.id]:cues.filter(id=>id!==m.id))}/>}
              <span className="min-w-0 break-words">{m.name} · {clock(m.from)}{m.to!==undefined?' – '+clock(m.to):''}{exists?' · already added':''}</span>
            </label>
          })}
        </div>
      </details>}
      {session && <div className="divide-y divide-neutral-700">
        {session.doc.tracks.map(t=>{
          if(!t.clips.length) return <p className="break-words py-3 text-zinc-400" key={t.id}>{t.name} · Empty track, excluded from audio exchange</p>
          const included=selected.includes(t.id)
          const patterns=t.clips.filter(c=>editablePattern(c,session.media))
          const complete=patterns.length
          const rendered=t.clips.filter(c=>!!c.pattern).length-complete
          const duplicate=!writing && review?.duplicates.includes(t.id)
          return <div className="py-1" key={t.id}>
            <div className="flex items-center gap-2">
              <label className="flex min-h-11 min-w-0 grow items-center gap-2">
                {selecting && <input className="size-5 shrink-0" type="checkbox" checked={included} disabled={!!duplicate}
                  onChange={()=>{
                    if(included) sharePatterns(patternTracks.filter(id=>id!==t.id))
                    select(included?selected.filter(id=>id!==t.id):[...selected,t.id])
                  }}/>}
                <span className="min-w-0 break-words">{t.name}
                  <small className="block text-zinc-400">{t.clips.length} clips · {clock(t.clips[0].start)}
                    {t.muted?' · muted':''}{duplicate?' · already added':''}{writing && reply && incoming?.snapshot.doc.tracks.some(row=>row.id===t.id)?' · original track':''}</small>
                </span>
              </label>
              {!writing && <button className="text-choice" aria-pressed={preview===t.id} onClick={()=>listen(preview===t.id?'':t.id)}>
                {preview===t.id?'Hide':'Listen'}
              </button>}
            </div>
            {writing && included && complete>0 && <div className="ml-3 pb-2">
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" className="size-5 shrink-0" checked={patternTracks.includes(t.id)}
                  onChange={e=>sharePatterns(e.target.checked?[...patternTracks,t.id]:patternTracks.filter(id=>id!==t.id))}/>
                Include editable patterns · {complete}
              </label>
              <p className="text-xs text-zinc-400">Both editors need the updated version to exchange notes, expression and instrument settings.</p>
            </div>}
            {writing && included && rendered>0 && <p className="pb-2 text-xs text-zinc-400">Trimmed patterns use audio only · {rendered}</p>}
            {!writing && complete>0 && <p className="pb-2 text-xs text-zinc-400">Editable instrument patterns · {complete}</p>}
            {complete>0 && (!writing || included) && <div className="ml-3 pb-2">
              {writing && <p role="status" className="text-xs text-sky-300">
                {patternTracks.includes(t.id)?'Sending audio and editable patterns':'Sending audio only'}
              </p>}
              <details className="mt-1 text-xs text-zinc-300">
                <summary className="cursor-pointer py-3">{writing?'Review available patterns':'Review received patterns'}</summary>
                <ul className="max-h-48 overflow-y-auto">
                  {patterns.map(c=>{
                    const pattern=c.pattern!
                    return <li key={c.id} className="break-words py-1">
                      {c.name} · {clock(c.start)} · {voices[pattern.voice]} · {pattern.tempo} BPM · {pattern.notes.length} {pattern.notes.length===1?'note':'notes'}
                      {pattern.notes.some(usesMembers)?' · MPE':''}
                      {pattern.controls?.length?' · automation':''}
                    </li>
                  })}
                </ul>
              </details>
            </div>}
            {preview===t.id && <Listen take={t} session={session}/>}
          </div>
        })}
      </div>}
      {writing && <>
        <label>Exchange code<textarea aria-label="Exchange code" className={input+' font-mono'} readOnly value={code} spellCheck={false}/></label>
        <button className="action primary" disabled={incomplete} onClick={()=>prepare(false)}>
          {cuesOnly?'Save marker reply':reply?'Save proposed takes':'Save encrypted invitation'}
        </button>
        {available() && <button className="action secondary" disabled={incomplete} onClick={()=>prepare(true)}>
          Send over local network
        </button>}
      </>}
      {view==='review' && incoming && review && (invitation ? reply ?
        <button className="action primary" onClick={()=>{
          setArtist(incoming.info.to);setRecipient(incoming.info.from);show('write');listen('');chooseCues([]);includeTiming(!!incoming.snapshot.doc.metronome)
        }}>Prepare a reply</button> :
        <button className="action primary" onClick={()=>void run(async()=>{
          if (confirm('Open a separate editable copy? Export your current project first if you need to keep it.'))
            await install(incoming.snapshot,true)
        })}>Open editable copy</button> :
        <button className="action primary" disabled={!selected.length && !cues.length} onClick={()=>void run(async signal=>{
          const next=await accept(current,incoming,selected,budget,signal,cues)
          signal.throwIfAborted()
          await install(next,false,selected.length?undefined:'review notes')
        })}>{!incoming.snapshot.doc.tracks.length || (!selected.length && cues.length)?'Add selected markers':review.status==='conflict'?
          (cues.length?'Keep muted alternatives and add markers':'Keep as muted alternatives'):
          (cues.length?'Add selected takes and markers':'Add selected takes')}</button>)}
      {view!=='home' && !nearby && <button className="action secondary" onClick={()=>begin('home')}>Back</button>}
    </fieldset>
    {message && <p role="status" className="mt-2 text-amber-200">{message}</p>}
  </div>
}

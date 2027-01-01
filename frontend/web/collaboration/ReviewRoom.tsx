import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Play, Square } from 'lucide-react'
import { clock, end, RATE } from '../session'
import { bars, type Grid } from '../shell/grid'
import { meterMap } from '../metronome/meterMap'
import { tempoMap } from '../metronome/tempoMap'
import { rangeSeconds, type Span } from '../stream/range'
import type { ExchangeProps } from './types'
import { available } from './Nearby'
import { maxNotes, note, reviewed, ReviewLog, timelineId, type Proposal } from './review'
import { ReviewPeer, reviewSignalLimit, supportsRounds } from './reviewPeer'
import type { RoomStatus } from './reviewChannel'
import { MixerReview, type AuditionSource } from './MixerReview'
import { navigate, previewRange } from './reviewPreview'
import { acceptMix, applyMix, mixTopology, routingId, type Change } from './reviewMix'

const field='block w-full min-w-0 rounded border border-zinc-600 bg-zinc-950 p-2 text-sm select-text'
const signalField=field+' font-mono text-xs'
type Props=Pick<ExchangeProps,'current'|'install'|'host'|'frame'|'busy'> & {back():void}
const idle:RoomStatus={phase:'closed',message:''}
const message=(error:unknown)=>error instanceof Error?error.message:'Cannot start this review.'

export function ReviewRoom({current,host,install,busy,frame=0,back}:Props) {
  const {doc}=current
  const source=useRef<typeof current|undefined>(undefined)
  useLayoutEffect(()=>{
    source.current=current
    return ()=>{source.current=undefined}
  },[current])
  const limit=end(doc)
  const topology=useMemo(()=>mixTopology(doc),[doc])
  const [review,ready]=useState<{log:ReviewLog;topology:string;routing:string}>()
  const log=review?.log
  const [unavailable,block]=useState('')
  const [role,choose]=useState<'invite'|'join'>()
  const [mine,local]=useState(''), [theirs,remote]=useState(''), [code,pair]=useState('')
  const [state,status]=useState<RoomStatus>(idle)
  const [rounds,enableRounds]=useState(false)
  const [waiting,wait]=useState(false)
  const [saving,save]=useState(false)
  const [error,report]=useState('')
  const [selected,pick]=useState<string[]>([])
  const [approvedNotes,approveNotes]=useState<string[]>()
  const approved=approvedNotes===selected && selected.length>0
  const [text,write]=useState('')
  const [start,locate]=useState(rangeSeconds(Math.min(frame,limit)))
  const [stop,until]=useState('')
  const [playing,update]=useState<number>()
  const [repeat,loop]=useState(false)
  const [activeRange,showRange]=useState<Span>()
  const [cued,cue]=useState<string>()
  const [comparison,compare]=useState<{source:AuditionSource;original:boolean;mix:typeof doc}>()
  const player=useRef(false)
  const peer=useRef<ReviewPeer|undefined>(undefined)
  const output=useRef<HTMLTextAreaElement>(null)
  const live=state.phase==='live'
  const disconnected=state.phase==='closed'
  const rows=log?.rows??[]
  const map=useMemo(()=>tempoMap(doc.tempo??120,doc.tempoMarkers),[doc.tempo,doc.tempoMarkers])
  const meters=useMemo(()=>doc.meterMarkers?.length?meterMap(map,doc.metronome,doc.meterMarkers):undefined,
    [map,doc.metronome,doc.meterMarkers])
  const grid:Grid={map,meters,tempo:doc.tempo??120,meter:doc.metronome??{numerator:4,denominator:4},
    division:'beat',musical:true,snap:false}
  const from=Math.round(Number(start)*RATE)
  const to=stop===''?undefined:Math.round(Number(stop)*RATE)
  const valid=start!=='' && Number.isSafeInteger(from) && from>=0 && from<=limit
  const rangeOK=valid && (to===undefined || Number.isSafeInteger(to) && to>from && to<=limit)
  const applied=new Set(doc.markers?.map(m=>m.id))
  const full=rows.length>=maxNotes
  const position=useMemo(()=>navigate(rows,cued,valid?from:0),[rows,cued,valid,from])
  const preview=previewRange(valid?from:-1,to,limit,repeat)
  function jump(item:Proposal) {
    cue(item.id)
    locate(rangeSeconds(item.from))
    until(item.to===undefined?'':rangeSeconds(item.to))
    if(item.to===undefined) loop(false)
  }
  function mark(at:number) {
    cue(undefined)
    locate(rangeSeconds(at))
    until('')
    loop(false)
  }
  function switchMix(original:boolean) {
    if(!player.current || !host?.previewMix || !comparison || comparison.original===original || !peer.current?.room.valid()) return
    try {
      host.previewMix(original?doc:comparison.mix)
      compare({...comparison,original})
    } catch(e){report(message(e))}
  }

  function disconnect() {
    const connection=peer.current
    peer.current=undefined
    connection?.room.close()
  }
  function reset() {
    approveNotes(undefined)
    disconnect()
    choose(undefined)
    local('');remote('');pair('')
    wait(false)
  }
  function leave() {
    if(player.current) host?.stop()
    reset()
    status({phase:'closed',message:'Disconnected. Your saved review stays on this device.'})
    report('')
  }
  useEffect(()=>{
    let active=true
    void Promise.all([timelineId(doc),routingId(topology)]).then(([id,routing])=>{
      if(active) ready({log:new ReviewLog(id,limit,localStorage),topology,routing})
    }).catch(()=>{if(active)block('Review storage is unavailable or damaged. Existing data was kept.')})
    window.addEventListener('pagehide',leave)
    return ()=>{
      active=false
      window.removeEventListener('pagehide',leave)
      disconnect()
      if(player.current) {player.current=false;host?.stop()}
    }
  },[doc.id,host,limit])
  useEffect(()=>{
    if(!log)return
    const refresh=()=>{
      if(document.hidden)return
      peer.current?.room.valid()
      try{log.assertCurrent()}catch(e){
        leave()
        ready(undefined)
        pick([])
        block(message(e))
      }
    }
    window.addEventListener('storage',refresh)
    document.addEventListener('visibilitychange',refresh)
    refresh()
    return ()=>{
      window.removeEventListener('storage',refresh)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[log])
  // Retire positional proposals before a changed strip graph can be auditioned.
  useLayoutEffect(()=>{
    if(!review || topology===review.topology) return
    leave()
    ready(undefined)
    block('Mixer routing changed. Reopen review.')
  },[topology,review])
  // Mixer and marker commits keep the media, note log and connection. Any change
  // to project identity, timing, order or clip ranges invalidates the room.
  useEffect(()=>{
    if(!log) return
    let retired=false
    const invalidate=()=>{
      if(retired) return
      leave()
      ready(undefined)
      block('The project timeline changed. Reopen review.')
    }
    void timelineId(doc).then(id=>{if(id!==log.timeline) invalidate()},invalidate)
    return ()=>{retired=true}
  },[doc,log])

  async function setup() {
    if(!log || !review || waiting || !role) return
    report('')
    wait(true)
    let connection:ReviewPeer|undefined
    try {
      log.assertCurrent()
      if(peer.current&&!peer.current.room.valid())return
      connection=peer.current??new ReviewPeer(log,next=>{
        if(peer.current!==connection) return
        if(next.phase==='closed') {
          if(player.current) host?.stop()
          reset()
        }
        status(next)
      },review.routing,role==='invite'?rounds:supportsRounds(theirs))
      peer.current=connection
      if(role==='join') {
        const answer=await connection.answer(theirs)
        if(peer.current!==connection) return
        local(answer.answer)
        pair(answer.code)
        remote('')
      } else if(!mine) {
        const invite=await connection.invite()
        if(peer.current===connection) local(invite)
      } else {
        const check=await connection.connect(theirs)
        if(peer.current!==connection) return
        pair(check)
        remote('')
      }
    } catch(e) {
      if(connection&&peer.current!==connection) return
      reset()
      status(idle)
      report(message(e))
    } finally {if(peer.current===connection) wait(false)}
  }
  async function copy() {
    if(!peer.current?.room.valid())return
    try {await navigator.clipboard.writeText(mine);report('Copied. Share privately.')}
    catch {output.current?.select();report('Copy the selected text privately.')}
  }
  async function audition(suggestion?:{changes:Change[];source:AuditionSource}) {
    if(!host || player.current || !preview.valid || saving || busy) return
    if(suggestion){
      const room=peer.current?.room
      if(!room?.valid())return
      if(suggestion.source==='selected'){
        const rows=room.currentMix()
        if(!rows||!suggestion.changes.every(row=>rows.includes(row))){
          report('This proposal expired. Check the current mix changes.')
          return
        }
      }
    }
    player.current=true
    update(from)
    showRange(preview.loop)
    report('')
    try {
      const mix=suggestion?applyMix(doc,suggestion.changes):doc
      const result=await host.playback({...current,doc:{...mix,click:false}},from,{
        started(){
          if(player.current && host.previewMix && suggestion)
            compare({source:suggestion.source,original:false,mix})
        },
        position:n=>{if(player.current)update(n)},peak(){},
      },preview.loop)
      if(player.current && result.warning) report(result.warning)
    } catch(e){if(player.current)report(message(e))}
    finally {
      if(player.current) {
        player.current=false
        update(undefined)
        showRange(undefined)
        compare(undefined)
      }
    }
  }
  async function installMix(selection:Change[],stay:boolean) {
    const room=peer.current?.room
    const proposal=room?.currentMix()
    if(!room || !proposal || !log || !review || player.current || saving || busy) return
    save(true)
    report('')
    try {
      const next=await acceptMix(doc,log.timeline,review.routing,proposal,selection)
      if(current!==source.current || room!==peer.current?.room || proposal!==room.currentMix() || player.current)
        throw Error('This proposal expired. Start a new review.')
      await install({...current,doc:next},false,'review mix',stay)
      if(stay) {
        if(room===peer.current?.room && room.currentMix()===proposal) room.finishRound(proposal)
        save(false)
      }
    } catch(e){report(message(e));save(false)}
  }
  async function add() {
    if (!log || !approved || saving || busy || player.current || (!live && !disconnected)) return
    const connection=peer.current
    save(true)
    report('')
    try {
      const next=await reviewed(doc,log,new Set(selected))
      if(current!==source.current || player.current || (live && (!connection || connection!==peer.current || !connection.room.valid())))
        throw Error('Review changed. Check the selected notes and try again.')
      log.assertCurrent()
      await install({...current,doc:next},false,'review notes',live)
      if(live) {pick([]);save(false)}
    } catch(e){report(message(e));save(false)}
  }
  if(!log) return <div className="space-y-3">
    <p>{unavailable || 'Checking local notes…'}</p>
    <button className="action secondary" onClick={back}>Back</button>
  </div>
  const outputName=role==='invite'?'invitation':'answer'
  const inputName=role==='invite'?'answer':'invitation'
  const preparing=role && !code && state.phase==='opening'
  return <section className="min-w-0 space-y-3 text-sm" data-saving={saving}>
    <strong>Live review · local network</strong>
    {disconnected && <>
      <p>Open the same editable project ZIP on both devices. Each person listens locally. A review shares the timing check and any notes or positions you send. Mixer proposals need separate approval. Audio, project names and past reviews stay here.</p>
      <p className="text-xs text-zinc-400">Use a trusted network. Connection text can reveal a local address. Saved notes are visible to others using this browser profile.</p>
      <div className="flex flex-wrap gap-2">
        {(['invite','join'] as const).map(r=><button className="action secondary" key={r}
          disabled={!available() || !limit || saving} onClick={()=>{approveNotes(undefined);choose(r);report('');status({phase:'opening',message:''})}}>
          {r==='invite'?'Invite to review':'Join review'}</button>)}
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={rounds} onChange={e=>enableRounds(e.target.checked)}/>
        Invite for multiple mix rounds
      </label>
      <p className="text-xs text-zinc-400">Enable on the inviting device for two updated clients. Each new draft needs permission.</p>
      {!available() && <p>Direct connections are unavailable in this browser.</p>}
      {!limit && <p>Add audio to start a review.</p>}
    </>}
    {role && !live && <>
      {mine && (!code || role==='join' && state.phase==='opening') && <>
        <label>Your review {outputName}<textarea readOnly ref={output} spellCheck={false}
          className={signalField} rows={2} value={mine}/></label>
        <button className="action secondary" onClick={()=>void copy()}>Copy {outputName}</button>
        <p className="text-xs text-zinc-400">Share this text privately with the other person.</p>
      </>}
      {preparing && <>
        {(role==='join' || mine) && <label>Paste review {inputName}
          <textarea className={signalField} spellCheck={false} autoCapitalize="off" autoComplete="off"
            maxLength={reviewSignalLimit} value={theirs} onChange={e=>remote(e.target.value)}/></label>}
        <button className="action primary" disabled={waiting || (!!mine || role==='join') && !theirs.trim()}
          onClick={()=>void setup()}>{waiting?'Preparing…':role==='join'?'Create review answer':mine?'Connect review':'Create review invitation'}</button>
      </>}
      {code && <p>Confirm this code with the other person in private.
        <strong className="block font-mono text-lg tracking-widest" aria-label="Review pairing check">{code}</strong></p>}
      {code && state.phase==='pair' && <>
        <p className="text-xs text-zinc-400">Both people must agree before exchanging a fingerprint of the project ID, clip positions, offsets, IDs, tempo and meter. It checks timing only. Neither identity nor audio content is verified.</p>
        <button className="action primary" onClick={()=>{report('');peer.current?.room.confirm()}}>Codes match · compare timing</button>
      </>}
    </>}
    {!live && state.message && <p role="status" className="text-sky-300">{state.message}</p>}
    {!disconnected && <button className="action secondary" disabled={saving} onClick={leave}>{live?'Disconnect review':'Cancel review'}</button>}
    {(live || !!rows.length) && <div className="space-y-2 rounded border border-neutral-700 bg-neutral-950 p-3">
      {host && <div className="flex flex-wrap items-center gap-2">
        <button className="action secondary" disabled={playing===undefined && (saving || busy || !preview.valid)}
          onClick={()=>playing!==undefined?host.stop():void audition()}>
          {playing===undefined?<><Play size={14}/>Play locally</>:<><Square size={14}/>Stop preview</>}
        </button>
        {playing!==undefined && <button className="action secondary" onClick={()=>mark(playing)}>
          <MapPin size={14}/>Mark here</button>}
      </div>}
      {playing!==undefined && <output aria-label="Review playhead" className="font-mono text-xs text-sky-300">{clock(playing)} · {bars(playing,grid)}</output>}
      {activeRange && <p className="text-xs text-sky-300">Looping {clock(activeRange.from)} – {clock(activeRange.to)}</p>}
      <div className="flex gap-2">
        <label className="min-w-0 flex-1 text-xs">Start (s)
          <input className={field} type="number" step="any" min="0" value={start} onChange={e=>{cue(undefined);locate(e.target.value)}}/></label>
        <label className="min-w-0 flex-1 text-xs">End (optional)
          <input className={field} type="number" step="any" min="0" value={stop} onChange={e=>{cue(undefined);until(e.target.value)}}/></label>
      </div>
      {valid && <p className="font-mono text-xs text-zinc-400">{clock(from)} · {bars(from,grid)}</p>}
      {!rangeOK && <p className="text-amber-300">Choose a time inside {clock(limit)}. End must be after start.</p>}
      {host && (stop!=='' || repeat) && <div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5" checked={repeat} disabled={playing!==undefined || saving}
            onChange={e=>loop(e.target.checked)}/>Loop review range
        </label>
        <p className="text-xs text-zinc-400">{repeat?'Repeat this range in all local previews until stopped.':'Previews play from Start to the song end.'}</p>
      </div>}
      {host && rangeOK && !preview.valid && <p className="text-xs text-amber-300">{preview.reason}</p>}
      {/* Keep live arrivals below the draft. A first note, new peer cue or
          longer receipt must never shift Send note between press and release. */}
      {live && <form className="space-y-2" onSubmit={event=>{
        event.preventDefault()
        try {
          if(!peer.current || !rangeOK) return
          peer.current.room.send(note(from,text,to))
          report('')
          write('')
        } catch(e){report(message(e))}
      }}>
        <label>Review note<input type="text" className={field} autoComplete="off" maxLength={80}
          autoCorrect="off" spellCheck={false} value={text} onChange={e=>write(e.target.value)}/></label>
        <button className="action primary" disabled={full || !rangeOK || !text.trim()}>Send note</button>
      </form>}
      {live && <div className="flex flex-wrap gap-2">
        <button className="action secondary" disabled={!valid} onClick={()=>{
          try {peer.current?.room.share(from);report('')} catch(e){report(message(e))}
        }}>Share start position</button>
        {state.cue!==undefined && <button className="action secondary" aria-label="Use peer position"
          onClick={()=>{if(peer.current?.room.valid())mark(state.cue!)}}>
          Use peer position · {clock(state.cue)} · {bars(state.cue,grid)}
        </button>}
      </div>}
      {!!rows.length && <div className="space-y-1">
        <div className="flex flex-wrap gap-2">
          <button className="action secondary" disabled={!position.previous || saving || playing!==undefined}
            onClick={()=>jump(position.previous)}>Previous note</button>
          <button className="action secondary" disabled={!position.next || saving || playing!==undefined}
            onClick={()=>jump(position.next)}>Next note</button>
        </div>
        {position.current && <p className="break-words text-xs text-sky-300">
          {position.index+1} of {rows.length} · {position.current.text}
        </p>}
      </div>}
      {live && state.message && <p role="status" className="text-sky-300">{state.message}</p>}
    </div>}
    {live && peer.current && <MixerReview doc={doc} room={peer.current.room} state={state}
      playing={playing!==undefined} disabled={saving || busy}
      apply={(rows,stay)=>void installMix(rows,stay)}
      canStart={preview.valid}
      comparison={comparison && {...comparison,show:switchMix}}
      audition={host?((changes,source)=>{
        if(playing!==undefined) host.stop()
        else void audition({changes,source})
      }):undefined}/>}
    {error && <p role="alert" className="break-words text-amber-300">{error}</p>}
    {full && <p>All {maxNotes} spaces are used. Reconnect to retry pending notes. New notes cannot be received until you finish and clear this review.</p>}
    {!!rows.length && <>
      <p className="text-xs text-zinc-400">Saved on this device, separate from the project. Delivered means the peer saved the note. Unconfirmed notes are never resent automatically. Check the recipient before retrying.</p>
      <ul className="divide-y divide-neutral-700">
        {rows.map(({item,state})=>{
          const done=applied.has(item.id)
          return <li key={item.id} className="space-y-1 py-2">
            <label className="flex min-h-11 items-center gap-2">
              <input className="size-5 shrink-0" type="checkbox" aria-describedby={'delivery-'+item.id} checked={done || selected.includes(item.id)}
                disabled={done || saving} onChange={e=>pick(e.target.checked?[...selected,item.id]:selected.filter(id=>id!==item.id))}/>
              <span className="min-w-0 break-words">{item.text}</span>
            </label>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button className="min-h-11 font-mono text-sky-300" disabled={saving}
                aria-label={'Cue '+item.text} onClick={()=>jump(item)}>
                {clock(item.from)}{item.to!==undefined?' – '+clock(item.to):''} · {bars(item.from,grid)}
              </button>
              <span id={'delivery-'+item.id}>
                <span>{state==='received'?'Peer':state==='pending'?'You · unconfirmed':'You · delivered'}</span>
                {done?' · in project':' · outside project'}
              </span>
              {live && state==='pending' && !peer.current?.room.sending(item.id) &&
                <button className="action secondary" onClick={()=>{
                  try {peer.current?.room.send(item,true);report('')} catch(e) {report(message(e))}
                }}>Resend to peer</button>}
            </div>
          </li>
        })}
      </ul>
      {(disconnected || live) && <>
        {!!selected.length&&<label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 shrink-0" checked={approved} disabled={saving||busy}
            onChange={e=>approveNotes(e.target.checked?selected:undefined)}/>
          Include the selected text and timing in project saves, backups and any connected sync.
        </label>}
        <button className="action primary" disabled={!approved || saving || busy || playing!==undefined}
          onClick={()=>void add()}>{live?'Add markers and continue review':'Add selected notes as markers'}</button>
      </>}
      {disconnected && <>
        <button className="action secondary" disabled={saving || playing!==undefined} onClick={()=>{
          if(!confirm('Delete local review notes for this timeline? This cannot remove copies another person saved or markers already in your project.')) return
          try {log.clear();pick([]);status(idle);report('')} catch(e){report(message(e))}
        }}>Delete local review notes</button>
      </>}
    </>}
    <button className="action secondary" disabled={saving} onClick={back}>Back</button>
  </section>
}

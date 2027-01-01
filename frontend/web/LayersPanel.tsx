import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Layers3 } from 'lucide-react'
import { clock, RATE, type Clip, type Media, type Session, type Track } from './session'
import type { Snapshot } from './library'
import { clipLanes } from './clipLanes'
import { curveNames } from './clipLevel'
import { members } from './shell/clipPolicy'
import { editLane, trackLanes, type LaneEdit, canCrossfade, placeLayer, setLayers, type LayerEdit } from './layers'
import { rangeSeconds } from './stream/range'

export function LayersPanel({doc,media,clip,playhead,save,action,field,browseLanes}:{
  browseLanes(track:Track,id?:string):void
  doc:Session;media:Media;clip:Clip;playhead:number
  save(next:Snapshot,reason:string,selected?:string):Promise<void>
  action:ReactNode;field:string
}) {
  const track=doc.tracks.find(t=>t.clips.includes(clip))!
  const [edit,choose]=useState<LayerEdit>('copy')
  const [destination,route]=useState(track.id)
  const [partner,pair]=useState('')
  const [shape,curve]=useState(0)
  const [position,move]=useState(()=>rangeSeconds(playhead))
  const [error,warn]=useState('')
  const [busy,setBusy]=useState(false)
  const working=useRef(false)
  const {count}=clipLanes(track.clips)
  const dest=doc.tracks.find(t=>t.id===destination)
  const frame=position.trim()?Math.round(Number(position)*RATE):NaN
  const overlaps=dest?.clips.filter(c=>(edit==='copy' || clip!==c) && c.start<frame+clip.length && frame<c.start+c.length)
  const pairs=overlaps?.filter(c=>canCrossfade({start:frame,length:clip.length},c))??[]
  const fade=edit!=='extract' && pairs.some(c=>c.id===partner)?{id:partner,shape}:undefined
  async function finish(toggle=false) {
    if(working.current) return
    working.current=true
    setBusy(true)
    warn('')
    try {
      if(toggle) {
        const next=setLayers(doc,track,!track.layers)
        await save({doc:next,media},track.layers?'disable layers':'enable layers')
      } else {
        const next=placeLayer(doc,clip,edit,destination,frame,fade)
        await save({doc:next.doc,media},edit+' layer',next.selected)
      }
    } catch(e) {warn(e instanceof Error ? e.message : 'Unable to save layers.')}
    finally {working.current=false;setBusy(false)}
  }
  return <form data-saving={busy} className="grid min-w-0 gap-3 text-sm [&_select]:h-11" onSubmit={e=>{e.preventDefault();void finish()}}>
    <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-3" onChange={()=>warn('')}>
      {action}
      <div className="grid min-w-0 gap-2 rounded border border-neutral-700 bg-neutral-900 p-3">
        <div className="flex min-w-0 items-center gap-2">
          <Layers3 aria-hidden size={16} className="shrink-0 text-sky-300"/>
          <strong className="truncate">{track.name}</strong>
          <span className="ml-auto shrink-0 text-xs text-neutral-300">{count} / 4 lanes</span>
        </div>
        <p className="text-xs leading-5 text-neutral-300">Overlapping clips play together through this channel. Use Clip properties on the earlier clip to crossfade.</p>
        <button type="button" className="action secondary" disabled={count>1} onClick={()=>void finish(true)}>
          {track.layers?'Disable overlaps':'Allow overlaps on this track'}
        </button>
        {count>1&&<button type="button" className="choice" onClick={()=>browseLanes(track,clip.id)}>Manage track lanes</button>}
        {count>1 && <p className="text-xs text-neutral-300">Separate the layers to disable overlaps.</p>}
      </div>
      <label>Layer action
        <select className={field} value={edit} onChange={e=>{pair('');choose(e.target.value as LayerEdit)}}>
          <option value="copy">Copy clip</option>
          <option value="move" disabled={!!clip.groupId}>Move clip</option>
          <option value="extract" disabled={!!clip.groupId || track.clips.length===1}>Move to new track</option>
        </select>
      </label>
      {clip.groupId && <p>Copies are ungrouped. Ungroup before moving a single clip.</p>}
      {edit!=='extract' ? <>
        <label>Destination track
          <select className={field} value={destination} onChange={e=>{pair('');route(e.target.value)}}>
            {doc.tracks.map((t,index)=>t.id!==doc.desktop?.trackId && <option key={t.id} value={t.id}>
              {index+1}. {t.name}{t===track?' · Current':''}
            </option>)}
          </select>
        </label>
        <label>Layer start (seconds)
          <input className={field+' font-mono'} type="number" required min="0" step="any" value={position}
            onChange={e=>{pair('');move(e.target.value)}}/>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="action secondary" onClick={()=>{pair('');move(rangeSeconds(clip.start));warn('')}}>Original start</button>
          <button type="button" className="action secondary" onClick={()=>{pair('');move(rangeSeconds(playhead));warn('')}}>At playhead</button>
        </div>
        {!!pairs.length && <label>Crossfade with
          <select className={field} value={fade?.id??''} onChange={e=>pair(e.target.value)}>
            <option value="">None · Mix both</option>
            {pairs.map(c=><option key={c.id} value={c.id}>
              {(dest?.clips.indexOf(c)??0)+1}. {c.name} · {clock(c.start)}
            </option>)}
          </select>
        </label>}
        {fade && <>
          <label>Crossfade shape
            <select className={field} value={shape} onChange={e=>curve(+e.target.value)}>
              {curveNames.map((name,i)=><option key={name} value={i}>{name}</option>)}
            </select>
          </label>
          <p className="text-xs text-neutral-300">Replaces the two facing fades for the entire overlap.</p>
        </>}
        <p className="text-xs leading-5 text-neutral-300">Enables overlaps on the destination. {Number.isSafeInteger(frame) && frame>=0 &&
          <>{clock(frame)} · {overlaps?.length??0} overlapping {overlaps?.length===1?'clip':'clips'}. </>}
          {edit==='move' && dest!==track && track.clips.length===1 && 'Moving this last clip removes its original track. '}
          {edit==='copy' && 'Both copies will play. Check the mix level.'}</p>
      </> : <p>Keep the same position on a separate channel with a copy of this track’s mix settings.</p>}
      <button className="action primary" type="submit">
        {edit==='copy'?'Copy as layer':edit==='move'?'Move as layer':'Separate layer'}
      </button>
    </fieldset>
    {error && <p role="alert" className="text-red-300">{error}</p>}
  </form>
}

// Exact navigation remains available even if several short clips fit under
// a fingertip. Only one native clip picker is mounted, for the current lane.
export function TrackLanePanel({doc,track,initial,linked,select,commit}:{
  doc:Session;track:Track;initial?:string;linked:boolean
  select(ids:string[]):void
  commit(next:Session,reason:string,ids:string[]):Promise<void>
}){
  const rows=useMemo(()=>trackLanes(track),[track])
  const [index,choose]=useState(()=>Math.max(0,rows.findIndex(row=>row.some(c=>c.id===initial))))
  const [clipId,pick]=useState(initial)
  const lane=rows[index]
  const current=lane.find(c=>c.id===clipId)??lane[0]
  const muted=lane.filter(c=>c.level?.muted).length
  const ids=[current.id,...lane.filter(c=>c!==current).map(c=>c.id)]
  const linkedCount=members(doc,ids,linked).length-ids.length
  const clipCount=members(doc,[current.id],linked).length
  const [proposal,review]=useState<{base:Session;next:Session;reason:string;all:boolean}>()
  const [error,warn]=useState('')
  const [busy,setBusy]=useState(false)
  const working=useRef(false)
  const prompt=useRef<HTMLDivElement>(null)
  const previous=useRef<HTMLButtonElement|null>(null)
  useLayoutEffect(()=>{
    if(proposal||error)prompt.current?.focus()
  },[proposal,error])

  async function save(next:Session,reason:string){
    if(working.current)return
    working.current=true
    setBusy(true)
    try{await commit(next,reason,ids)}
    catch(e){review(undefined);warn(e instanceof Error?e.message:'Could not save. Reopen the track lanes.')}
    finally{working.current=false;setBusy(false)}
  }
  function request(action:LaneEdit){
    if(working.current||proposal)return
    try{
      const next=editLane(doc,track,index,action)
      const reason=action==='all'?'Separate all lanes':action+' lane '+(index+1)
      warn('')
      if(action==='separate'||action==='all')
        review({base:doc,next,reason,all:action==='all'})
      else void save(next,reason)
    }catch(e){
      warn(e instanceof Error?e.message:'Review this lane.')
      prompt.current?.focus()
    }
  }
  const field='block h-11 w-full min-w-0 truncate rounded border border-neutral-600 bg-neutral-950 px-2'
  return <div data-saving={busy} className="grid min-w-0 grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]">
    <p><strong><bdi>{track.name}</bdi></strong> · {rows.length} lanes</p>
    <p>Lane numbers follow the overlaps. They can change when you move, trim or separate clips.</p>
    <fieldset className="grid min-w-0 grid-cols-1 gap-2" disabled={busy||!!proposal}>
      <label>Track lane
        <select className={field} value={index} onChange={event=>{
          choose(+event.target.value);pick(undefined);warn('')
        }}>
          {rows.map((row,i)=><option key={i} value={i}>Lane {i+1} · {row.length} {row.length===1?'clip':'clips'}</option>)}
        </select>
      </label>
      <label>Clip on this lane
        <select className={field} value={current.id} onChange={event=>{pick(event.target.value);warn('')}}>
          {lane.map((c,i)=><option key={c.id} value={c.id}>{i+1} · {clock(c.start)} · {c.name}</option>)}
        </select>
      </label>
      <div role="status" aria-atomic="true" className="text-sky-200">
        <p><bdi>{current.name}</bdi> · {rangeSeconds(current.start)}–{rangeSeconds(current.start+current.length)} s
          {current.level?.muted&&' · Muted'}{current.locked&&' · Locked'}{current.groupId&&' · Grouped'}</p>
        <p>Lane {index+1} · {muted} of {lane.length} muted</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="action secondary" onClick={()=>select([current.id])}>Select clip</button>
        <button type="button" className="action secondary" onClick={()=>select(ids)}>Select lane</button>
        <button type="button" className="action secondary" disabled={muted===lane.length} onClick={()=>request('mute')}>Mute lane</button>
        <button type="button" className="action secondary" disabled={!muted} onClick={()=>request('unmute')}>Unmute lane</button>
      </div>
      {clipCount>1&&<p>Select clip will select all {clipCount} clips in this group.</p>}
      {!!linkedCount&&<p>Selection follows groups. Selecting the lane also selects {linkedCount} linked {linkedCount===1?'clip':'clips'} outside it.</p>}
      <p className="text-xs text-neutral-300">Mute and unmute change every clip on this lane. Track mute stays unchanged.</p>
      <button type="button" className="choice" onClick={e=>{previous.current=e.currentTarget;request('separate')}}>Separate this lane</button>
      <button type="button" className="choice" onClick={e=>{previous.current=e.currentTarget;request('all')}}>Separate all lanes</button>
    </fieldset>
    {proposal&&<div className="grid grid-cols-1 gap-2">
      <div ref={prompt} tabIndex={-1} role="group" aria-label="Review lane separation" className="rounded border border-amber-700 p-2 text-amber-200">
        <p>{proposal.all?'Lane 1 stays on the original track. Each other lane moves to its own adjacent track.':
          'Lane '+(index+1)+' moves to a new adjacent track.'} Clip times and source audio stay the same.</p>
        <p>Each new track copies the mix, routing and automation. Effects run separately and can change the sound. Hardware assignments and saved mixer scenes do not expand.</p>
      </div>
      <button type="button" disabled={busy} className="choice" onClick={()=>{
        review(undefined)
        requestAnimationFrame(()=>previous.current?.focus())
      }}>Cancel separation</button>
      <button type="button" disabled={busy} className="choice" onClick={()=>{
        if(proposal.base!==doc){review(undefined);warn('The project changed. Review the lane again.');return}
        void save(proposal.next,proposal.reason)
      }}>Confirm separation</button>
    </div>}
    {error&&<div ref={prompt} tabIndex={-1} role="alert" className="text-amber-200">{error}</div>}
  </div>
}

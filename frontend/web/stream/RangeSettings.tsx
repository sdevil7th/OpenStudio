import {MARKER_LIMIT,regionSpan,type Marker} from '../shell/markers'
import type { insideSelection } from '../shell/insideSelection'
import {subtractArea,type RazorAction,type RazorArea} from '../shell/razor'
import { Fragment, useMemo, useState } from 'react'
import { Repeat, CircleDot, Download, MoveHorizontal } from 'lucide-react'
import { RATE, clock, type Track, type Clip } from '../session'
import { clipLanes } from '../clipLanes'
import { requiredRippleTracks, timeActions, type TimeAction } from '../shell/timeSelection'
import { rangeSeconds, type Span, type Range } from './range'

const areaActions=[
  ['copy','Copy areas'],['cut','Cut areas'],['split','Split at area edges'],
  ['mute','Mute areas'],['unmute','Unmute areas'],['clear','Delete area contents']
] as const

interface RangeBookmarks {
  markers?:Marker[]
  saveRegion(span:Span,name:string):Promise<string>
}

function SavedRanges({markers=[],saveRegion,span,duration,select,saving}:RangeBookmarks&{
  span?:Span;duration:number;select(span:Span):void;saving(value:boolean):void
}) {
  const regions=markers.filter(m=>m.to!==undefined)
  const [name,rename]=useState('')
  const [selected,choose]=useState('')
  const [message,show]=useState('')
  const [failure,fail]=useState('')
  const current=regions.find(m=>m.id===selected)??regions[0]
  const range=current&&regionSpan(current,duration)
  const full=markers.length>=MARKER_LIMIT
  async function store(){
    if(!span||!name.trim()||full)return
    fail('')
    show('')
    saving(true)
    try{
      choose(await saveRegion(span,name))
      show('Saved '+name.trim()+'. Playback and recording ranges are unchanged.')
      rename('')
    } catch(error) {fail(error instanceof Error?error.message:'Could not save this range.')}
    finally{saving(false)}
  }
  return <details className="min-w-0 rounded border border-neutral-700 px-3">
    <summary className="min-h-11 cursor-pointer py-3 font-medium text-sky-300">Saved edit ranges · {regions.length}</summary>
    <div className="grid min-w-0 gap-2 pb-3">
      <p className="text-xs text-zinc-300">Save In and Out as a named project region. Recall only sets the edit selection. It never turns on a loop or punch. Use Region/Marker Manager to rename or delete.</p>
      {current&&<>
        <label className="grid min-w-0 gap-1">Project region
          <select className="choice w-full min-w-0" value={current.id} onChange={e=>{choose(e.currentTarget.value);show('');fail('')}}>
            {regions.map((region,i)=><option key={region.id} value={region.id}>{i+1}. {region.name}</option>)}
          </select>
        </label>
        {range?<p className="wrap-anywhere text-xs text-zinc-300">
          {rangeSeconds(range.from)} – {rangeSeconds(range.to)} s · {range.to-range.from} {range.to-range.from===1?'frame':'frames'}
        </p>:<p className="text-xs text-amber-200">This region extends past the current song. Adjust its bounds before recall.</p>}
        <button className="action secondary" disabled={!range} onClick={()=>range&&select(range)}>Recall as edit selection</button>
      </>}
      {full?<p>All {MARKER_LIMIT} markers and regions are in use.</p>:<form className="grid min-w-0 gap-2"
        onSubmit={e=>{e.preventDefault();void store()}}>
        <label className="grid gap-1">Edit range name
          <input className="h-11 w-full min-w-0 rounded bg-zinc-950 px-2" maxLength={80} required
            value={name} onChange={e=>{rename(e.currentTarget.value);show('');fail('')}}/>
        </label>
        <button className="action secondary" disabled={!span||!name.trim()}>Save In and Out</button>
      </form>}
      {failure&&<p role="alert" className="wrap-anywhere text-amber-200">{failure}</p>}
      {message&&<p role="status" className="wrap-anywhere text-sky-200">{message}</p>}
    </div>
  </details>
}

export function RangeSettings({ markers,saveRegion,pausedLoop, areas, changeAreas, applyAreas, tracks, linked=true, active, selection, select, inside, clip, frame, duration, apply, edit, locked, busy, draw, render }: RangeBookmarks & {
  pausedLoop?:Range
  areas:RazorArea[]
  changeAreas(next:RazorArea[]):void
  applyAreas(action:RazorAction):Promise<void>
  draw(mode:'loop'|'edit'|'punch'|'paint'|'subtract'):void
  selection?:Span
  select(span?:Span, ids?:string[]):void
  inside(span:Span):ReturnType<typeof insideSelection>
  render(span:Span):void
  tracks:Track[]; linked?:boolean
  edit(code:TimeAction, span:Span, scope?:ReadonlySet<string>, rows?:ReadonlySet<string>):void; locked:boolean; busy:boolean
  active?: Range; clip?: Clip; frame: number; duration: number; apply(next?: Range): void
}) {
  const [error,warn]=useState('')
  const [saving,save]=useState(false)
  const [excluded,exclude]=useState<ReadonlySet<string>>(new Set())
  const [picks,pick]=useState<string[]>()
  const [inText, setIn] = useState(rangeSeconds(selection?.from ?? active?.from ?? clip?.start ?? 0))
  const [outText, setOut] = useState(rangeSeconds(selection?.to ?? active?.to ?? (clip ? clip.start+clip.length : duration)))
  const begin = (value:number) => setIn(rangeSeconds(value))
  const finish = (value:number) => setOut(rangeSeconds(value))
  const from = Math.round(parseFloat(inText) * RATE), to = Math.round(parseFloat(outText) * RATE)
  const lanes=useMemo(()=>tracks.map(track=>track.layers?clipLanes(track.clips):undefined),[tracks])
  const scope=picks && new Set(tracks.flatMap((t,i)=>picks.includes(t.id)?t.clips.filter((c,k)=>
    c.start<to && c.start+c.length>from && !excluded.has(t.id+':'+lanes[i]?.lanes[k])).map(c=>c.id):[]))
  const summaries=useMemo(()=>areas.map(area=>{
    const chosen=new Set(area.ids)
    return tracks.map((track,i)=>{
      if(!track.clips.some(c=>chosen.has(c.id))) return null
      const layout=lanes[i]
      const included=layout&&new Set(track.clips.flatMap((c,j)=>chosen.has(c.id)?[layout.lanes[j]+1]:[]))
      return <span key={track.id} className="block text-zinc-300">{i+1}. <bdi>{track.name}</bdi>
        {included&&' · Lanes '+[...included].join(', ')}</span>
    })
  }),[areas,tracks,lanes])
  const partial=picks && tracks.some((t,i)=>picks.includes(t.id) &&
    lanes[i]?.lanes.some(lane=>excluded.has(t.id+':'+lane)))
  const extra=picks ? requiredRippleTracks(tracks,new Set(picks),from,linked) : []
  const interval = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= duration && from < to
  const matches=interval && !areas.length ? inside({from,to}) : undefined
  const valid = interval && to-from >= RATE/4
  const candidate=scope?[...scope]:tracks.flatMap(t=>t.clips.filter(c=>c.start<to && c.start+c.length>from).map(c=>c.id))
  const duplicate=areas.some(area=>area.from===from&&area.to===to&&area.ids.length===candidate.length&&
    area.ids.every((id,i)=>id===candidate[i]))
  function stage(next:RazorArea[]){
    changeAreas(next)
    warn('')
  }
  function subtract(){
    try{stage(subtractArea(tracks,areas,{from,to,ids:candidate}))}
    catch(e){warn(e instanceof Error?e.message:'Could not subtract the selected area.')}
  }
  async function run(action:RazorAction){
    if(saving||busy) return
    warn('')
    save(true)
    try{await applyAreas(action)}
    catch(e){warn(e instanceof Error?e.message:'Could not apply these areas.')}
    finally{save(false)}
  }
  function field(title: string, value: string, change: (value: string) => void) {
    return <div className="flex items-center gap-2">
      <label className="flex min-w-0 flex-1 items-center gap-3"><span className="w-7">{title}</span>
        <input className="h-11 min-w-0 flex-1 rounded border border-zinc-600 bg-zinc-900 px-2 font-mono"
          aria-label={title + ' seconds'} type="number" min={0} max={duration/RATE} step="any"
          value={value} onChange={e => change(e.target.value)}/> s
      </label>
      <button className="action secondary" aria-label={'Set '+title+' to playhead'} onClick={() => change(rangeSeconds(frame))}>Playhead</button>
    </div>
  }
  return <fieldset disabled={busy||saving} data-saving={busy||saving} className="min-w-0 space-y-3 text-sm leading-relaxed">
    {!!areas.length && <p role="status" className="text-amber-200">{areas.length} razor areas staged. Review them under Edit time selection. Clear the areas before editing whole clips.</p>}
    <div className="grid gap-2">
      <button className="action primary" onClick={()=>draw('edit')}><MoveHorizontal size={18}/> Draw edit selection</button>
      <button className="action secondary" disabled={duration<RATE/4} onClick={()=>draw('loop')}><Repeat size={18}/> Select on timeline · loop</button>
      <button className="action secondary" disabled={duration<RATE/4} onClick={()=>draw('punch')}><CircleDot size={18}/> Draw punch on ruler</button>
      <button className="action secondary" disabled={!tracks.some(t=>t.clips.length)||areas.length>=32}
        onClick={()=>draw('paint')}>Paint a razor area</button>
      {!!areas.length && <button className="action secondary" onClick={()=>draw('subtract')}>Erase a razor mark</button>}
    </div>
    <p className="text-zinc-300">Paint or erase by dragging across one clip lane. Review marks before editing. Erasing a mark keeps the audio.</p>
    <p className="text-zinc-300">Draw on the ruler or enter times below. An edit selection sets the area to edit or render without changing playback or recording.</p>
    {active && <div className="flex flex-wrap items-center gap-2 rounded border border-neutral-700 p-2">
      <strong className={active.mode==='punch'?'text-rose-300':'text-sky-300'}>{active.mode==='punch'?'Punch armed':'Loop on'} · {clock(active.from)} – {clock(active.to)}</strong>
      <button className="action secondary" onClick={()=>{begin(active.from);finish(active.to)}}>Use {active.mode} times</button>
      <button className="action secondary" onClick={()=>apply()}>{selection?'Clear '+active.mode:'Clear range'}</button>
    </div>}
    {pausedLoop && <div className="grid gap-1 rounded border border-neutral-700 p-2">
      <p>Loop paused · {clock(pausedLoop.from)} – {clock(pausedLoop.to)}. It returns after a saved punch. Clearing the range clears both.</p>
      <button className="action secondary" onClick={()=>apply(pausedLoop)}>Cancel punch and restore loop</button>
    </div>}
    {field('In',inText,setIn)}
    {field('Out',outText,setOut)}
    <div className="flex flex-wrap gap-2">
      {clip && <button className="action secondary" onClick={() => { begin(clip.start); finish(clip.start + clip.length) }}>Selected clip</button>}
      <button className="action secondary" onClick={() => { begin(0); finish(duration) }}>Whole song</button>
    </div>
    <p className="text-zinc-300">{valid ? clock(to-from) + ' selected' : 'Loop and punch need at least 250 ms. Edits can be shorter.'}</p>
    <button className="choice" disabled={!interval} onClick={()=>select({from,to})}><MoveHorizontal size={18}/> Set edit selection</button>
    {selection && <button className="action secondary" onClick={()=>select()}>Clear edit selection</button>}
    <SavedRanges markers={markers} saveRegion={saveRegion} span={interval?{from,to}:undefined}
      duration={duration} select={select} saving={save}/>
    {!areas.length && <div className="grid gap-1">
      <button className="choice" disabled={!matches} aria-describedby="inside-clip-count"
        onClick={()=>matches && select({from,to},matches.ids)}>Select clips inside</button>
      <p id="inside-clip-count" role="status" className="text-xs text-zinc-300">
        {!matches ? 'Set In and Out within the song.' : !matches.ids.length ?
          'No whole clips inside. This clears the clip selection.' : <>
            {matches.ids.length} whole {matches.ids.length===1?'clip':'clips'} inside across all editable tracks.
            {!!matches.outside && <span className="text-amber-200"> Also selects {matches.outside} linked outside.</span>}
            {!!matches.locked && <span> {matches.locked} locked.</span>}
          </>}
      </p>
    </div>}
    <button className="choice" disabled={!valid} onClick={() => apply({ mode:'loop', from,to })}><Repeat size={18}/> Loop playback</button>
    <button className="choice" disabled={!interval} onClick={()=>render({from,to})}><Download size={18}/> Render range</button>
    <button className="choice" disabled={!valid} onClick={() => apply({ mode:'punch', from,to })}><CircleDot size={18}/> Punch next take</button>
    <p className="text-zinc-400">Play repeats the loop until stopped. Punch has up to two seconds of lead-in. It records to a new track unless you arm an existing track in Input monitoring & latency. Replace mutes the overlap. Undo restores the original. Export can use the current range.</p>
    <details open={areas.length>0||undefined} className="rounded border border-neutral-700 px-3">
      <summary className="cursor-pointer py-3 font-medium">Edit time selection</summary>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={!!picks} onChange={e=>{
          exclude(new Set())
          pick(e.target.checked?tracks.filter(t=>clip && t.clips.includes(clip)).map(t=>t.id):undefined)
        }}/>
        Razor edit by track
      </label>
      {picks && <fieldset className="mb-2 max-h-48 min-w-0 overflow-auto rounded border border-neutral-700 px-2">
        <legend className="px-1 text-xs text-sky-300">{picks.length} {picks.length===1?'track':'tracks'} · {scope?.size} intersecting {scope?.size===1?'clip':'clips'}</legend>
        {tracks.map((t,i)=><Fragment key={t.id}><label className="flex min-h-11 min-w-0 items-center gap-2">
          <input type="checkbox" checked={picks.includes(t.id)}
            aria-label={'Razor track '+(i+1)+' · '+t.name}
            onChange={e=>pick(e.currentTarget.checked?[...picks,t.id]:picks.filter(id=>id!==t.id))}/>
          <span className="truncate">{i+1} · {t.name}</span>
        </label>
        {picks.includes(t.id) && (lanes[i]?.count??0)>1 && <div className="flex flex-wrap gap-x-3 pl-5">
          {Array.from({length:lanes[i]!.count},(_,lane)=>{
            const id=t.id+':'+lane
            return <label key={id} className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={!excluded.has(id)} aria-label={'Razor lane '+(lane+1)+' · '+t.name}
                onChange={e=>{
                  const next=new Set(excluded)
                  if(e.target.checked) next.delete(id)
                  else next.add(id)
                  exclude(next)
                }}/>
              Lane {lane+1}
            </label>
          })}
        </div>}
        </Fragment>)}
      </fieldset>}
      <div className="my-3 grid min-w-0 gap-2 rounded border border-zinc-700 p-2">
        <p>Next area · {picks?picks.length+' checked tracks':'all editable tracks'} · {interval?candidate.length:0} clips</p>
        <button className="action secondary" disabled={!interval||!candidate.length||duplicate||areas.length>=32}
          onClick={()=>stage([...areas,{from,to,ids:candidate}])}>Add razor area</button>
        {!!areas.length && <button className="action secondary" disabled={!interval||!candidate.length}
          onClick={subtract}>Subtract from marks</button>}
        <p className="text-xs text-zinc-300">Set In and Out for each area. Each addition remembers its tracks and lanes. Overlaps count once. Cut, delete and paste preserve gaps.</p>
        {!!areas.length && <>
          <strong role="status">{areas.length} of 32 areas · {new Set(areas.flatMap(a=>a.ids)).size} source clips</strong>
          <ol className="max-h-48 overflow-auto rounded bg-neutral-950 px-2">
            {areas.map((area,n)=>{
              return <li key={n} className="flex min-w-0 items-center gap-1 border-b border-zinc-800 py-1">
                <div className="min-w-0 grow text-xs [overflow-wrap:anywhere]">
                  <span className="block font-mono">{rangeSeconds(area.from)} – {rangeSeconds(area.to)} s</span>
                  {summaries[n]}
                </div>
                <button className="text-choice" aria-label={'Remove area '+(n+1)}
                  onClick={()=>stage(areas.filter(a=>a!==area))}>Remove</button>
              </li>
            })}
          </ol>
          <p className="text-xs text-amber-200">Actions below use the listed areas only. Add any new interval first. Editing tracks clears this temporary list.</p>
          {error&&<p role="alert" className="text-amber-200">{error}</p>}
          <div className="grid gap-1 sm:grid-cols-2">
            {areaActions.map(([action,label])=><button className="choice" key={action}
              onClick={()=>void run(action)}>{label}</button>)}
          </div>
          <button className="action secondary" onClick={()=>stage([])}>Clear areas</button>
        </>}
      </div>
      {!areas.length && <>
      {partial && <>
        <p role="status" className="mb-2 text-amber-300">Select all lanes to ripple or insert. Lanes share track automation.</p>
        <button className="choice" onClick={()=>exclude(new Set())}>Include all lanes</button>
      </>}
      {picks && extra.length>0 && <>
        <p role="status" className="mb-2 break-words text-amber-300">Ripple and insert keep groups and alternate takes aligned.
          Also required · {extra.map(t=>t.name).join(', ')}</p>
        <button className="choice" onClick={()=>pick([...picks,...extra.map(t=>t.id)])}>Include linked tracks ({extra.length})</button>
      </>}
      <p className="mb-3 text-xs leading-5 text-neutral-400">{picks?
        'Insert and ripple move later clips and automation on checked tracks only. Markers, grid and other tracks stay put. Other edits affect only the selected interval.':
        'Edit all editable tracks. Insert adds the selected duration at In. Ripple removes time. Both move automation and markers.'} Cut and Clear leave a gap. Mute retains the audio.</p>
      {locked && !picks && <p className="mb-2 text-amber-300">The desktop print is locked. Insert and ripple are unavailable.</p>}
      <div className="grid gap-x-2 sm:grid-cols-2">
      {timeActions.map(([code,id,name])=>{
        const ripple=code==='insert' || code==='remove'
        const rows=ripple && picks ? new Set(picks) : undefined
        const unavailable=ripple ? (rows ? !rows.size || partial || extra.length>0 : locked) : scope?.size===0
        return <button className="choice" key={id}
          disabled={!(from>=0 && to<=duration && to>from) || unavailable}
          onClick={()=>edit(code,{from,to},rows?undefined:scope,rows)}>{name}{rows?' on checked tracks':''}</button>
      })}
      </div>
      </>}
    </details>
  </fieldset>
}

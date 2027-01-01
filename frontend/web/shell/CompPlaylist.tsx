import { useMemo, useEffect, useRef, useState } from 'react'
import { TakeLane } from './TakeLane'
import { ArrowLeft, Play, Redo2, Square, Undo2 } from 'lucide-react'
import type { Host } from '../host'
import { clock, end, RATE, type Clip, type Media, type Session, type Track } from '../session'
import { rangeSeconds, type Span } from '../stream/range'
import { gridFrame, nextGridFrame, type Grid } from './grid'
import { allPieces, handoffRanges, phraseView, playlistPreview, replacePhrase, savePlaylist, type Piece } from './playlist'
import './playlist.css'

export interface PlaylistTools {
  host: Pick<Host,'playback'|'stop'>
  media: Media
  clip: Clip
  grid: Grid
  range?: Span
  frame: number
}

interface Props extends PlaylistTools {
  doc: Session
  track: Track
  ids: ReadonlySet<string>
  busy: boolean
  install(next:Session, target:Track): Promise<void>
  bounce(next:{doc:Session;track:Track}):Promise<void>
  back():void
}

function proposedName(doc:Session) {
  const used=new Set(doc.tracks.map(t=>t.name.trim().toLowerCase()))
  let n=1
  while (used.has('comp '+n)) n++
  return 'Comp '+n
}

function fields(span:Span) {
  return {from:rangeSeconds(span.from),to:rangeSeconds(span.to)}
}

function asFrame(value:string) {
  return value.trim() ? Math.round(Number(value)*RATE) : NaN
}

export function CompPlaylist({host,media,doc,track,ids,clip,grid,range,frame,busy,install,bounce,back}:Props) {
  const takes=useMemo(()=>doc.tracks.filter(t=>ids.has(t.id)),[doc,ids])
  const bank=useMemo(()=>new Map(takes.map(t=>[t,allPieces(t)])),[takes])
  const [expanded,expand]=useState(false)
  const [zoom,setZoom]=useState<Span>()
  const [boundaryIndex,selectBoundary]=useState(0)
  const [sourceId,choose]=useState(()=>takes.find(t=>t!==track)!.id)
  const source=takes.find(t=>t.id===sourceId)!
  const [handoff,changeHandoff]=useState('0')
  const ms=handoff===''?NaN:Number(handoff)
  const [name,rename]=useState(()=>proposedName(doc))
  const initial={from:clip.start,to:clip.start+clip.length}
  const [limits,setLimits]=useState(()=>fields(range ?? initial))
  const span={from:asFrame(limits.from),to:asFrame(limits.to)}
  const [versions,setVersions]=useState<Piece[][]>(()=>[allPieces(track)])
  const [index,move]=useState(0)
  const draft=versions[index]
  const cuts=useMemo(()=>{
    try { return handoffRanges(draft,ms) }
    catch { return [] } // Preview and save report invalid handoff settings.
  },[draft,ms])
  const cut=cuts[Math.min(boundaryIndex,cuts.length-1)]
  const [error,report]=useState('')
  const [saving,setSaving]=useState(false)
  const [playing,show]=useState('')
  const editor=useRef<HTMLElement>(null)
  const readout=useRef<HTMLSpanElement>(null)
  const position=useRef(0)
  // Updating the live cursor should not re-render every take on each tick.
  function seek(frame:number) {
    position.current=frame
    editor.current?.style.setProperty('--comp-cursor',100*(frame-view.from)/(view.to-view.from)+'%')
    if(readout.current)readout.current.textContent=clock(frame)
  }
  const owned=useRef(false)
  const waiting=busy || saving || !!playing
  useEffect(()=>()=>{ if (owned.current) host.stop() },[host])
  function attempt(run:()=>void) {
    report('')
    try { run() } catch (e) { report(e instanceof Error ? e.message : 'Could not use this take.') }
  }
  function replace(take:Track,range:Span) {
    attempt(()=>{
      if(range.from===range.to)throw Error('Swipe a wider phrase or turn off Snap.')
      const next=replacePhrase(draft,take,range)
      if (draft.length===next.length && draft.every((p,i)=>p.source===next[i].source && p.from===next[i].from && p.to===next[i].to))
        throw Error('That take is already in this range.')
      const edits=[...versions.slice(0,index+1),next].slice(-64)
      selectBoundary(0)
      select(range)
      choose(take.id)
      setVersions(edits)
      move(edits.length-1)
    })
  }
  function recall(n:number) { report(''); selectBoundary(0); move(n) }
  async function listen(label:string,pieces:Piece[],part:Span) {
    if (waiting || owned.current) return
    report('')
    try {
      const state=playlistPreview(doc,media,track,pieces,part,pieces===draft?ms:0)
      seek(part.from)
      show(label)
      owned.current=true
      const result=await host.playback(state,part.from,{ started:()=>{}, peak:()=>{}, position:seek })
      if (result.warning) report(result.warning)
    } catch(e) {
      if (!(e instanceof DOMException && e.name==='AbortError'))
        report(e instanceof Error ? e.message : 'Could not play this phrase.')
    } finally { owned.current=false; show('') }
  }
  async function save(withPrint=false) {
    if (waiting || owned.current) return
    report('')
    try {
      const next=savePlaylist(doc,track,ids,draft,name,ms)
      setSaving(true)
      if(withPrint) await bounce(next)
      else await install(next.doc,next.track)
    } catch(e) { report(e instanceof Error ? e.message : 'Could not save the playlist.') }
    finally { setSaving(false) }
  }
  const duration=Math.max(...takes.map(t=>end({...doc,tracks:[t]})))
  const valid=span.from>=0 && span.from<span.to && span.to<=duration
  function select(span:Span) { report(''); setLimits(fields(span)) }
  const view=zoom??{from:0,to:duration}
  const laneProps={view,grid,selected:valid?span:undefined,revision:draft,disabled:waiting,playing:!!playing,
    pick:(p:Piece)=>{choose(p.track.id);select(p)}}
  function hearCut() {
    if (!cut)return
    const context={from:Math.max(draft[0].from,cut.at-RATE/2),to:Math.min(duration,cut.at+RATE/2)}
    void listen('Handoff',draft,context)
  }
  function boundary(edge:'from'|'to',title:string) {
    function setFrame(value:number) { report(''); setLimits({...limits,[edge]:rangeSeconds(value)}) }
    function step(dir:number) {
      setFrame(nextGridFrame(Number.isFinite(span[edge]) ? span[edge] : 0,grid,dir,false))
    }
    return <div className="comp-limit">
      <label>{title} · s
        <input aria-label={'Phrase '+edge+' seconds'} type="number" inputMode="decimal" min={0} max={duration/RATE}
          step="any" value={limits[edge]} onChange={e=>{report('');setLimits({...limits,[edge]:e.currentTarget.value})}}/>
      </label>
      <div>
        <button aria-label={title+' earlier by grid'} onClick={()=>step(-1)}>−</button>
        <button aria-label={title+' at playhead'} onClick={()=>setFrame(frame)}>Cursor</button>
        <button aria-label={title+' later by grid'} onClick={()=>step(1)}>+</button>
      </div>
    </div>
  }
  return <section ref={editor} className="comp-editor" data-saving={saving}>
    <header>
      <button aria-label="Back to takes" className="action secondary" disabled={waiting}
        onClick={()=>{if (!index || confirm('Discard the unsaved playlist?')) back()}}><ArrowLeft size={16}/></button>
      <b>Comp playlist</b>
      <button aria-label="Undo phrase" className="action secondary" disabled={waiting || !index} onClick={()=>recall(index-1)}><Undo2 size={16}/></button>
      <button aria-label="Redo phrase" className="action secondary" disabled={waiting || index===versions.length-1} onClick={()=>recall(index+1)}><Redo2 size={16}/></button>
    </header>
    <fieldset disabled={waiting}>
      <label>Playlist name<input value={name} maxLength={100} onChange={e=>rename(e.currentTarget.value)}/></label>
      <label>Handoff (ms)<input type="number" min={0} max={50} step={1} value={handoff}
        onChange={e=>{changeHandoff(e.target.value);report('')}}/></label>
      <p>0 keeps hard cuts. Use 1–50 ms to crossfade neighboring takes. Layers at a cut fade together. The shortest available handle limits the overlap. Preview with Range or All.</p>
      <p>Base and mix · {track.name}</p>
      <div className="comp-row">
        <button className="action secondary" disabled={!valid}
          onClick={()=>setZoom(phraseView(span,duration))}>Zoom to phrase</button>
        <button className="action secondary" disabled={!zoom} onClick={()=>setZoom(undefined)}>Fit takes</button>
      </div>
      <p>View · {clock(view.from)} – {clock(view.to)}</p>
      <TakeLane {...laneProps} label="Playlist" pieces={draft} cuts={cuts}/>
      {cut && <div className="comp-cuts">
        <label>Cut<select aria-label="Playlist cut" value={Math.min(boundaryIndex,cuts.length-1)}
          onChange={e=>selectBoundary(Number(e.target.value))}>
          {cuts.map((c,i)=><option key={c.at} value={i}>{clock(c.at)} · {c.leaving} → {c.entering}</option>)}
        </select></label>
        <p>{cut.from===cut.to?'Hard cut':(cut.to-cut.from)+' frames of overlap · '+rangeSeconds(cut.from)+' – '+rangeSeconds(cut.to)+' s'}</p>
        <div className="comp-row">
          <button className="action secondary" onClick={hearCut}><Play size={14}/>Hear cut</button>
          <button className="action secondary" onClick={()=>setZoom(phraseView({from:cut.at-1,to:cut.at+1},duration))}>Zoom to cut</button>
        </div>
      </div>}
      <label>Source take<select aria-label="Source take" value={source.id} onChange={e=>{choose(e.currentTarget.value);report('')}}>
        {takes.map(t=><option key={t.id} value={t.id}>{doc.tracks.indexOf(t)+1}. {t.name}</option>)}
      </select></label>
      <button className="action secondary" aria-pressed={expanded} onClick={()=>expand(!expanded)}>
        {expanded?'Show selected take':'Show all takes'}
      </button>
      <p>Swipe across a source to replace a phrase in the draft{grid.snap?' (snap to '+grid.division+')':''}. Tap a piece to select its full range. Use − and + to step by {grid.division}.
        {(expanded?takes:[source]).some(t=>t.layers) && ' Each phrase uses all overlapping layers of its take.'}</p>
      {(expanded?takes:[source]).map(t=><div key={t.id} className="comp-source">
        {expanded && <p>{t.name}{t===source?' · Selected':''}</p>}
        <TakeLane {...laneProps} label={expanded?'Source · '+t.name:'Source'} pieces={bank.get(t)!}
          swipe={range=>replace(t,range)}/>
      </div>)}
      <div className="comp-row">{boundary('from','Start')}{boundary('to','End')}</div>
      <div className="comp-row">
        <button className="action secondary" onClick={()=>select(initial)}>Selected clip</button>
        {range && <button className="action secondary" onClick={()=>select(range)}>Time selection</button>}
        <button className="action secondary" onClick={()=>select({from:gridFrame(span.from,{...grid,snap:true}),
          to:gridFrame(span.to,{...grid,snap:true})})} disabled={!valid}>Snap</button>
      </div>
      <div className="comp-row">
        <button className="action secondary" disabled={!valid} onClick={()=>void listen('Source take',allPieces(source),span)}><Play size={14}/>Source</button>
        <button className="action secondary" disabled={!valid} onClick={()=>void listen('Playlist range',draft,span)}><Play size={14}/>Range</button>
        <button className="action secondary" onClick={()=>void listen('Full playlist',draft,{from:draft[0].from,to:Math.max(...draft.map(p=>p.to))})}><Play size={14}/>All</button>
      </div>
    </fieldset>
    {playing && <button className="action comp-stop w-full" aria-label="Stop audition" onClick={()=>host.stop()}>
      <Square size={14}/> {playing} · <span ref={readout}>{clock(position.current)}</span>
    </button>}
    {!valid && <p>Set a range between zero and {rangeSeconds(duration)} seconds.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="comp-row">
      <button className="action secondary" disabled={waiting || !valid} onClick={()=>replace(source,span)}>Use phrase</button>
      <button className="action primary" disabled={waiting || !index} onClick={()=>void save()}>Save playlist</button>
    </div>
    <button className="choice" disabled={waiting || !index} onClick={()=>void save(true)}>Save and bounce playlist</button>
    <p>Bounce adds two tracks. Only the stereo print plays, with mixer and FX still live. The muted playlist keeps the editable phrases.</p>
    <p>Preview uses the base mix in isolation. Saving mutes the checked takes and existing alternates. Switch back with Use take or Next take. Close discards unsaved choices.</p>
  </section>
}

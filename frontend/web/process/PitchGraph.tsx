import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { RATE } from '../session'
import { glide, glideLimit } from './glide'
import { displayedCurve } from './pitchMotion'
import { joinNote, splitNote, separateAttack, pitchHop, type Note } from './pitchRecipe'
import { phraseBounds, relativeTarget } from './targets'

interface Props {
  notes:Note[]
  frames:number
  through:number
  selected:number
  strength:number
  select(index:number,through?:number):void
  tune(target:number):void
  edit(notes:Note[],index:number):void
}

interface Drag { id:number; note:Note; index:number; y:number; initial:number; centsPerPixel:number }
interface Sweep { id:number; source:Note[]; start:number }
interface Preview { index:number; cents:number }

export function PitchGraph({notes,frames,selected,through,strength,select,tune,edit}:Props) {
  const drag=useRef<Drag|undefined>(undefined)
  const sweep=useRef<Sweep|undefined>(undefined)
  const [choosing,choose]=useState(false)
  const [bounds,mark]=useState<ReturnType<typeof phraseBounds>>()
  const rangeMode=choosing && notes.length>1
  const first=bounds?.first??selected, last=bounds?.last??through
  function cancelSweep(){
    sweep.current=undefined
    mark(undefined)
  }
  useEffect(()=>{
    if(!rangeMode) {cancelSweep();choose(false);return}
    function escape(event:KeyboardEvent) {
      if(event.key!=='Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancelSweep()
      choose(false)
    }
    function reset(){ cancelSweep(); choose(false) }
    function extraContact(event:globalThis.PointerEvent) {
      if(sweep.current && sweep.current.id!==event.pointerId) cancelSweep()
    }
    document.addEventListener('visibilitychange',reset)
    window.addEventListener('pagehide',reset)
    window.addEventListener('pointerdown',extraContact,true)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('blur',reset)
    return ()=>{
      document.removeEventListener('visibilitychange',reset)
      window.removeEventListener('pagehide',reset)
      window.removeEventListener('pointerdown',extraContact,true)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('blur',reset)
    }
  },[rangeMode])
  function pointerFrame(event:PointerEvent<SVGSVGElement>) {
    const rect=event.currentTarget.getBoundingClientRect()
    return Math.max(0,Math.min(frames,(event.clientX-rect.left)*frames/rect.width))
  }
  const [preview,show]=useState<Preview>()
  const [glideMs,setGlide]=useState(120)
  const [cents,setCents]=useState(-100)
  const [attack,duration]=useState(60)
  const [position,setPosition]=useState(50)
  const [focused,zoom]=useState(false)
  const [error,fail]=useState('')
  const active=notes[selected]
  const start=focused ? active.start : 0
  const stop=focused ? active.stop : frames
  const from=focused ? selected : 0
  const visible=useMemo(()=>focused ? [active] : notes,[focused,active,notes])
  const shown=useMemo(()=>notes.map(n=>displayedCurve(n,strength)),[notes,strength])
  let low=Infinity,high=-Infinity
  for (const [i,n] of visible.entries()) {
    for (const pitch of shown[from+i]) { low=Math.min(low,pitch); high=Math.max(high,pitch) }
    low=Math.min(low,n.midi,n.target)
    high=Math.max(high,n.midi,n.target)
  }
  low=Math.floor(low)-2
  high=Math.ceil(high)+2
  const x=(frame:number)=>900*(frame-start)/(stop-start)
  const y=(pitch:number)=>180*(high-pitch)/(high-low)
  const split=Math.round(active.start+(active.stop-active.start)*position/100)
  const enough=split-active.start>=pitchHop*2 && active.stop-split>=pitchHop*2

  const limit=glideLimit(active), windowMs=Math.min(limit,glideMs)
  function shape(edge:'in'|'out') {
    const next=notes.slice()
    next[selected]=glide(active,edge,windowMs,cents)
    edit(next,selected)
    fail('')
  }
  const maxAttack=Math.min(200,Math.floor((active.stop-active.start-2*pitchHop)*1000/RATE))
  const lead=Math.min(attack,maxAttack)
  function protect() {
    try {
      edit(separateAttack(notes,selected,lead*RATE/1000),selected+1)
      setPosition(50)
      fail('')
    } catch (e) { fail(e instanceof Error ? e.message : 'Check the attack length.') }
  }

  function change(splitHere:boolean) {
    try {
      const next=splitHere ? splitNote(notes,selected,split) : joinNote(notes,selected)
      edit(next,splitHere ? selected+1 : selected)
      setPosition(50)
      fail('')
    } catch (e) { fail(e instanceof Error ? e.message : 'Check this note.') }
  }

  function vertical(p:Drag,clientY:number) {
    const n=notes[p.index]
    const cents=Math.round(p.initial+(p.y-clientY)*p.centsPerPixel)
    return Math.round(Math.max(-600,Math.min(600,Math.max(100*(low-n.midi),Math.min(100*(high-n.midi),cents)))))
  }

  function cancelPointer(id:number) {
    if(sweep.current?.id===id) cancelSweep()
    if(drag.current?.id===id) {drag.current=undefined;show(undefined)}
  }

  // The sweep changes only one translucent region, not every SVG path.
  const plotted=useMemo(()=>visible.map((n,k)=>{
        const i=from+k
        const target=preview?.index===i ? n.midi+preview.cents/100 : n.target
        const curve=preview?.index===i ? displayedCurve({...n,target,bypass:false},strength) : shown[i]
        const path=(source:boolean)=>curve.map((pitch,j)=>
          (j?'L':'M')+x(n.start+Math.max(0,j*pitchHop-(n.phase??0)))+','+y(source ? n.midi+(n.curve?.[j]??0)/100 : pitch)
        ).join('')+'H'+x(n.stop)
        return <g key={n.start} opacity={n.bypass ? .4 : 1}>
          <rect x={x(n.start)} y={y(target)-7} width={Math.max(1,x(n.stop)-x(n.start)-2)}
            height={14} fill={selected<=i && i<=through ? '#326e9e' : '#234058'}/>
          <path d={path(false)} fill="none" stroke="#7acbff" strokeWidth="3"/>
          <path d={path(true)} fill="none" stroke="#ffc472" strokeWidth="1.5"/>
        </g>
      }),[visible,from,preview,selected,through,strength,shown,start,stop,low,high])

  return <>
    <svg className="fx-notes" viewBox="0 0 900 180" preserveAspectRatio="none" role="img"
      aria-label="Detected and corrected pitch contours" style={{touchAction:'none'}}
      onPointerDown={event=>{
        if (!event.isPrimary || event.button!==0 || drag.current || sweep.current || event.currentTarget.closest('fieldset:disabled')) return
        if(rangeMode) {
          const start=pointerFrame(event)
          event.currentTarget.setPointerCapture(event.pointerId)
          sweep.current={id:event.pointerId,source:notes,start}
          mark(phraseBounds(notes,start,start))
          return
        }
        const bounds=event.currentTarget.getBoundingClientRect()
        const frame=start+(event.clientX-bounds.left)/bounds.width*(stop-start)
        const index=notes.findIndex(n=>n.start<=frame && frame<n.stop)
        if (index<0) return
        const n=notes[index]
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current={id:event.pointerId,note:n,index,y:event.clientY,initial:100*(n.target-n.midi),
          centsPerPixel:100*(high-low)/bounds.height}
        select(index)
        setPosition(Math.max(1,Math.min(99,Math.round(100*(frame-n.start)/(n.stop-n.start)))))
        fail('')
      }}
      onPointerMove={event=>{
        const range=sweep.current
        if(range?.id===event.pointerId && range.source===notes) {
          const next=phraseBounds(notes,range.start,pointerFrame(event))
          if(next?.first!==bounds?.first || next?.last!==bounds?.last) mark(next)
          return
        }
        const p=drag.current
        if (p?.id===event.pointerId && notes[p.index]===p.note && Math.abs(p.y-event.clientY)>3)
          show({index:p.index,cents:vertical(p,event.clientY)})
      }}
      onPointerUp={event=>{
        const range=sweep.current
        if(range?.id===event.pointerId) {
          const next=phraseBounds(notes,range.start,pointerFrame(event))
          cancelSweep()
          if(rangeMode && next && range.source===notes && !event.currentTarget.closest('fieldset:disabled')) {
            select(next.first,next.last)
            choose(false)
          }
          return
        }
        const p=drag.current
        if (p?.id!==event.pointerId) return
        if (notes[p.index]===p.note && Math.abs(p.y-event.clientY)>3 && p.index===selected && !event.currentTarget.closest('fieldset:disabled'))
          tune(relativeTarget(notes[p.index].midi,vertical(p,event.clientY)))
        drag.current=undefined
        show(undefined)
      }}
      onLostPointerCapture={e=>cancelPointer(e.pointerId)}
      onPointerCancel={e=>cancelPointer(e.pointerId)}>
      {Array.from({length:high-low},(_,i)=>
        <line key={i} x2={900} y1={y(low+i)} y2={y(low+i)} stroke="#292e35"/>)}
      {plotted}
      {bounds && notes[first] && notes[last] && <rect x={x(notes[first].start)}
        width={x(notes[last].stop)-x(notes[first].start)} height={180} fill="#64dfd5" fillOpacity=".24"/>}
      <line x1={x(split)} x2={x(split)} y1={0} y2={180} stroke="white" strokeDasharray="5 3" opacity=".65"/>
    </svg>
    {preview && <output className="fx-source">{preview.cents}¢</output>}
    {rangeMode && <p>Drag across whole notes in either direction. This selects notes without changing their pitch.</p>}
    {last>first && <p>Notes {first+1}–{last+1} selected</p>}
    <div className="fx-line flex-wrap">
      {notes.length>1 && <button aria-pressed={rangeMode} onClick={()=>{
        cancelSweep(); zoom(false); choose(!rangeMode)
      }}>Select phrase</button>}
      <button aria-pressed={focused} onClick={()=>{cancelSweep();choose(false);zoom(!focused)}}>Focus note</button>
      <button disabled={!enough} onClick={()=>change(true)}>Split note</button>
      <button disabled={notes[selected+1]?.start!==active.stop} onClick={()=>change(false)}>Join next</button>
    </div>
    <label className="fx-control">
      <span>Split position</span><span className="fx-value">{(1000*split/RATE).toFixed(1)} ms</span>
      <input type="range" aria-label="Split position" min="1" max="99" value={position}
        onChange={e=>{fail('');setPosition(+e.target.value)}}/>
    </label>
    <details>
      <summary>Keep attack dry</summary>
      {active.bypass?<p>Pitch correction is already bypassed for this segment.</p>:
        maxAttack<40?<p>Choose a segment at least 80 ms long to keep 40 ms on each side.</p>:<>
          <label className="fx-control">
            <span>Attack length</span><span className="fx-value">{lead} ms</span>
            <input type="range" aria-label="Attack length" min="40" max={maxAttack} value={lead}
              onChange={e=>{fail('');duration(+e.target.value)}}/>
          </label>
          <p>Split off the attack and bypass its pitch correction. The rest stays selected. Other effects still apply.</p>
          <button onClick={protect}>Split and bypass attack</button>
        </>}
    </details>
    <details>
      <summary>Shape a glide</summary>
      {active.bypass||limit<40?<p>Select an active note with at least three pitch points.</p>:<>
        <label className="fx-control">
          <span>Length</span><span className="fx-value">{windowMs} ms</span>
          <input type="range" aria-label="Glide length" min="40" step="20" max={limit} value={windowMs}
            onChange={e=>setGlide(+e.target.value)}/>
        </label>
        <label className="fx-control">
          <span>Edge offset</span><span className="fx-value">{cents}¢</span>
          <input type="range" aria-label="Glide edge offset" min="-600" step="5" max="600" value={cents}
            onChange={e=>setCents(+e.target.value)}/>
        </label>
        <p>Replace the bend at one end of this note. Offsets in cents follow the correction target. Strength and edge blend still apply, up to six semitones total.</p>
        <div className="fx-line flex-wrap">
          <button onClick={()=>shape('in')}>Glide in</button>
          <button onClick={()=>shape('out')}>Glide out</button>
        </div>
      </>}
    </details>
    {!!error && <p role="alert">{error}</p>}
  </>
}

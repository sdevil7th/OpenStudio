import { useRef, useState, type PointerEvent } from 'react'
import { pitchHop, type Note } from './pitchRecipe'
import { Slider } from './Slider'

type Point = { bin:number; cents:number }
type Stroke = { id:number; note:Note; last:Point; values:number[] }

// Sparse touch events must still cover each intervening analysis bin.
export function line(values:number[],a:Point,b:Point) {
  const next=values.slice()
  const span=b.bin-a.bin
  for (let i=Math.min(a.bin,b.bin);i<=Math.max(a.bin,b.bin);i++)
    next[i]=span ? Math.round(a.cents+(b.cents-a.cents)*(i-a.bin)/span) : b.cents
  return next
}

export function Bend({note,change}:{note:Note;change:(n:Note)=>void}) {
  const [cursor,move]=useState(0)
  const [live,display]=useState<Stroke>()
  const pen=useRef<Stroke|undefined>(undefined)
  const values=(live?.note===note ? live.values : note.bend) ?? note.curve!.map(()=>0)
  const point=Math.min(values.length-1,cursor)
  const duration=note.stop-note.start
  const x=(i:number)=>900*Math.max(0,i*pitchHop-(note.phase??0))/duration
  function draw(event:PointerEvent<SVGSVGElement>,begin=false) {
    const canvas=event.currentTarget, id=event.pointerId
    const prev=pen.current
    if (canvas.closest('fieldset:disabled') || (begin ? prev || event.button!==0 : prev?.id!==id || prev.note!==note)) return
    if (begin) canvas.setPointerCapture(id)
    const box=canvas.getBoundingClientRect()
    const at=duration*(event.clientX-box.left)/box.width
    const bin=Math.max(0,Math.min(values.length-1,Math.floor((at+(note.phase??0))/pitchHop)))
    const cents=Math.max(-600,Math.min(600,Math.round(600-1200*(event.clientY-box.top)/box.height)))
    const last={bin,cents}
    const stroke={id,note,last,values:line(prev?.values??values,prev?.last??last,last)}
    pen.current=stroke
    display(stroke)
    move(bin)
    return stroke
  }
  function finish(id:number) {
    if (pen.current?.id!==id) return
    pen.current=undefined
    display(undefined)
  }
  function apply(bend:number[]) {
    const next:Note={...note,bypass:false,bend}
    if (!bend.some(Boolean)) delete next.bend
    change(next)
  }
  return <details onToggle={e=>{if(!e.currentTarget.open && pen.current) finish(pen.current.id)}}>
    <summary>Draw bend</summary>
    <p>Draw above or below the middle line to add up to ±600¢ to this note. The combined correction stays within six semitones.</p>
    <svg className="fx-notes touch-none" viewBox="0 0 900 180" preserveAspectRatio="none" role="img"
      aria-label="Draw pitch bend" onPointerDown={e=>draw(e,true)} onPointerMove={e=>draw(e)}
      onPointerCancel={e=>finish(e.pointerId)} onLostPointerCapture={e=>finish(e.pointerId)}
      onPointerUp={e=>{
        const stroke=draw(e)
        finish(e.pointerId)
        if (stroke) apply(stroke.values)
      }}>
      {Array.from({length:11},(_,i)=><line key={i} x2="900" y1={15+i*15} y2={15+i*15} stroke={i===5?'#81909e':'#292e35'}/>)}
      <path d={values.map((c,i)=>(i?'L':'M')+x(i)+','+(90-c*.15)).join('')+'H900'}
        fill="none" stroke="#7acbff" strokeWidth="3"/>
      <line x1={x(point)} x2={x(point)} y2={180} stroke="#ffc472"/>
    </svg>
    <Slider name="Bend point" min={1} max={values.length} unit={' / '+values.length} value={point+1} update={v=>move(v-1)}/>
    <Slider name="Bend offset" min={-600} max={600} value={values[point]} unit="¢"
      update={v=>apply(values.map((n,i)=>i===point?v:n))}/>
    <button disabled={!note.bend} onClick={()=>apply([])}>Clear bend</button>
  </details>
}

import { useState, type CSSProperties } from 'react'
import { Minus, Plus } from 'lucide-react'
import { maxRollStrokes, noteLimit, validatePattern, type Note, type Pattern, type RollStroke } from './pattern'
import './drumRollEditor.css'

export function strokes(note:Note):RollStroke[] {
  return [{tick:note.delay??0,velocity:note.velocity},...(note.roll??[])]
}

export function strokeBudget(pattern:Pattern,note:Note) {
  const used=pattern.notes.reduce((n,item)=>n+1+(item.roll?.length??0),0)
  return Math.min(maxRollStrokes,noteLimit(pattern.bars)-used+1+(note.roll?.length??0))
}

// The first hit stays at the existing offset. Grace notes lead into the
// full accent without borrowing time from another cell. Keep their spacing
// close in milliseconds at different tempos, compressing only at the edge.
type Shape='flam'|'drag'|'roll'|'single'
export function drumShape(current:RollStroke[],tempo:number,shape:Shape,count=4):RollStroke[] {
  const first=current[0].tick
  const peak=Math.max(...current.map(hit=>hit.velocity))
  const strength=(level:number)=>Math.max(1,Math.round(peak*level))
  const room=120-first
  const size=shape==='single'?1:shape==='flam'?2:shape==='drag'?3:count
  if(!Number.isInteger(size)||size<1||size>maxRollStrokes||size>room)
    throw Error('Move the first hit earlier or choose fewer hits.')
  if(shape==='single')return [{tick:first,velocity:peak}]
  if(shape==='roll') return Array.from({length:size},(_,i)=>({
    tick:first+Math.floor(i*room/size),velocity:strength(i===0 ? 1 : i%2 ? .76 : .9),
  }))
  const span=Math.min(room-1,Math.max(size-1,Math.round((size===2?25:46)*tempo/125)))
  const hits=[{tick:first,velocity:strength(.43)}]
  if(size===3)hits.push({tick:first+Math.floor(span/2),velocity:strength(.57)})
  hits.push({tick:first+span,velocity:peak})
  return hits
}

export function applyDrumStrokes(pattern:Pattern,selected:Note,hits:RollStroke[]) {
  if(pattern.voice!=='drums'||!hits.length||!pattern.notes.includes(selected))
    throw Error('Select one drum hit again.')
  const [first,...extra]=hits
  const cell={...selected,velocity:first.velocity}
  if(first.tick===0)delete cell.delay
  else cell.delay=first.tick
  if(extra.length)cell.roll=extra
  else delete cell.roll
  const notes=pattern.notes.map(note=>note===selected?cell:note)
  const next=validatePattern({...pattern,notes})
  const focus=next.notes.find(n=>n.step===cell.step&&n.pitch===cell.pitch)!
  return {next,focus,changed:[focus],count:1}
}

function Adjust({name,value,min,max,change,unit}:{
  name:string;value:number;min:number;max:number;change:(n:number)=>void;unit?:string
}){
  return <div className="os-stroke-adjust">
    <div>{name}<b>{value}{unit}</b></div>
    <button type="button" disabled={value<=min} aria-label={'Decrease hit '+name.toLowerCase()}
      onClick={()=>change(value-1)}><Minus size={15}/></button>
    <input aria-label={'Hit '+name.toLowerCase()} type="range" dir="ltr" min={min} max={max}
      disabled={min===max} value={value} aria-valuetext={value+(unit??'')}
      onChange={e=>change(e.currentTarget.valueAsNumber)}/>
    <button type="button" disabled={value>=max} aria-label={'Increase hit '+name.toLowerCase()}
      onClick={()=>change(value+1)}><Plus size={15}/></button>
  </div>
}

export function DrumRollEditor({pattern,selected,hits,change}:{
  pattern:Pattern;selected:Note;hits:RollStroke[];change:(hits:RollStroke[])=>void
}){
  const [active,select]=useState(0)
  const [count,size]=useState(hits.length>1?hits.length:4)
  const budget=strokeBudget(pattern,selected)
  const capacity=Math.min(budget,120-hits[0].tick)
  const repeat=Math.min(count,capacity)
  const stroke=hits[active]
  const low=active===0?0:hits[active-1].tick+1
  const high=(hits[active+1]?.tick??120)-1
  const time=Number((stroke.tick*125/pattern.tempo).toFixed(1))
  function preset(shape:Shape,n=repeat) {
    change(drumShape(hits,pattern.tempo,shape,n))
    select(0)
  }
  function edit(part:Partial<RollStroke>) {
    change(hits.map((h,i)=>i===active?{...h,...part}:h))
  }
  return <div className="os-drum-roll" role="group" aria-label="Drum strokes">
    <div className="os-stroke-shapes">
      <button type="button" disabled={capacity<2} onClick={()=>preset('flam')}>Flam</button>
      <button type="button" disabled={capacity<3} onClick={()=>preset('drag')}>Drag</button>
      <button type="button" disabled={capacity<2} onClick={()=>preset('roll')}>Roll</button>
      <select aria-label="Roll hits" value={repeat} disabled={capacity<2}
        onChange={e=>{const n=Number(e.currentTarget.value);size(n);preset('roll',n)}}>
        {capacity<2 && <option value={1}>×1</option>}
        {Array.from({length:maxRollStrokes-1},(_,i)=>
          <option key={i} value={i+2} disabled={i+2>capacity}>×{i+2}</option>)}
      </select>
    </div>
    <p>{capacity<maxRollStrokes
      ? budget<=120-hits[0].tick?'Pattern limit. Remove other hits to fit more here.'
        :'Move the first hit earlier to fit more hits in this step.'
      :'Flam adds one soft hit before the accent. Drag adds two. Roll spaces hits evenly.'}</p>
    <div className="os-stroke-row">
      <div role="img" aria-label={hits.length+' '+(hits.length===1?'hit':'hits')+' in this step'}
        className="os-stroke-map">{hits.map((h,i)=>
          <i key={i} style={{left:h.tick/1.2+'%',height:h.velocity*80/127+12+'%'}} data-current={i===active}/>)}</div>
      <button type="button" disabled={hits.length<2} onClick={()=>preset('single')}
        title="Keep one hit at the strongest velocity">Clear roll</button>
    </div>
    <div className="os-stroke-steps" style={{'--hits':hits.length>5?4:hits.length} as CSSProperties}>
      {hits.map((hit,i)=><button type="button" key={i} aria-label={'Hit '+(i+1)} aria-pressed={active===i}
        aria-description={'Tick '+hit.tick+', velocity '+hit.velocity} onClick={()=>select(i)}>
        {i+1}<i style={{height:Math.round(hit.velocity*22/127)+3}}/></button>)}
    </div>
    <Adjust name="Timing" min={low} max={high} value={stroke.tick} unit=" ticks" change={tick=>edit({tick})}/>
    <Adjust name="Velocity" min={1} max={127} value={stroke.velocity} change={velocity=>edit({velocity})}/>
    <p>Hit {active+1}/{hits.length} · {time} ms{pattern.rhythm?.swing?' before swing':''} · 120 ticks per step</p>
    {selected.hit && <p>Chance applies to the group. Gate shapes each hit.</p>}
  </div>
}

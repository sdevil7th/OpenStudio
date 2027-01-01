import {useState} from 'react'
import {pitchName,type Note} from './pattern'
import {gestureSteps,neutral,usesMembers} from './mpe'

export function ExpressionEditor({initial,apply,close}:{initial:Note[];apply(notes:Note[]):void;close():void}){
  const [notes,set]=useState(initial)
  const [index,select]=useState(0)
  const [at,seek]=useState(0)
  const note=notes[index]
  const points=note.mpe??[]
  const current=points.filter(p=>p.at<=at).at(-1)??neutral
  const members=notes.some(usesMembers)
  const used=notes.reduce((n,item)=>n+(item.mpe?.length??0),0)
  function patch(key?:keyof typeof neutral,value=0){
    const next={...note}
    const list=points.filter(p=>p.at!==at)
    if(key) {
      const {bend,pressure,slide}=current
      const point={bend,pressure,slide,at,[key]:value}
      // A plain pressure curve can coexist with other MPE notes. Only
      // independent pitch or colour requires converting this point.
      const plain=!usesMembers(note) && !point.bend && point.slide===64
      list.push(plain?{...point,keyPressure:true}:point)
    }
    if(list.length) next.mpe=list.sort((a,b)=>a.at-b.at)
    else delete next.mpe
    set(notes.map((n,i)=>i===index?next:n))
  }
  return <fieldset>
    <div className="os-title"><h2>Per-note expression</h2><button onClick={close}>Cancel</button></div>
    <p>Choose a note and a time within it. Each point holds until the next one. Pitch spans ±48 semitones. Pressure shapes the sound. Slide adjusts brightness.</p>
    <label>Note<select aria-label="MPE note" value={index} onChange={e=>{select(+e.target.value);seek(0)}}>
      {notes.map((n,i)=><option key={i} value={i}>{pitchName(n.pitch,false)} · step {n.step+1}{n.mpe?' · '+n.mpe.length+' points':''}</option>)}
    </select></label>
    <label>Position · 1/64 notes from attack
      <select aria-label="MPE position" value={at} onChange={e=>seek(+e.target.value)}>
        {Array.from({length:gestureSteps(note)},(_,n)=><option key={n} value={n}>{n===0?'Attack':'+'+n}{points.some(p=>p.at===n)?' · set':''}</option>)}
      </select>
    </label>
    {(['bend','pressure','slide'] as const).map(key=><label key={key} className="capitalize">{key} · {key==='bend'?(48*current.bend/8192).toFixed(2)+' st':current[key]}
      <input aria-label={'MPE '+key} type="range" className="w-full min-h-10" min={key==='bend'?-8192:0}
        max={key==='bend'?8191:127} value={current[key]} onChange={e=>patch(key,+e.target.value)}/>
    </label>)}
    <button className="choice" onClick={()=>patch('bend',0)}>Center pitch</button>
    <button className="choice" disabled={!points.some(p=>p.at===at)} onClick={()=>patch()}>Delete point</button>
    <p>{used} / 1,024 points. {members?'Choose an MPE output for external playback.':'Pressure alone works with polyphonic aftertouch. Bend and Slide use MPE.'}</p>
    <button className="primary" disabled={notes===initial||used>1024} onClick={()=>apply(notes)}>Apply expression</button>
  </fieldset>
}

import {useLayoutEffect,useRef,useState} from 'react'
import type {ClickPreview} from './useClickPreview'
import {Fretboard} from './Fretboard'
import {StringInput,type FretTechnique} from './stringInput'

export function FretTechniques({value,change,disabled}:{
  value:FretTechnique; change(value:FretTechnique):void; disabled?:boolean
}){
  return <div className="os-play-segment os-fret-techniques" role="group" aria-label="Fret technique">
    {(['bend','hammer','slide'] as const).map(technique=>
      <button key={technique} type="button" disabled={disabled} aria-pressed={value===technique} onClick={()=>change(technique)}>
        {{bend:'Bend',hammer:'Hammer / pull',slide:'Slide'}[technique]}
      </button>)}
  </div>
}

export function PerformanceStrings({bass,velocity,send,showNotes,recording,technique,clickPreview}:{
  clickPreview?:ClickPreview
  technique:FretTechnique
  showNotes?:(notes:number[])=>void;recording?:boolean
  bass:boolean;velocity:number;send:(...data:number[])=>void|false
}){
  const target=useRef(send)
  useLayoutEffect(()=>{target.current=send},[send])
  const [skipped,warn]=useState(false)
  const [notes]=useState(()=>new StringInput((...data)=>target.current(...data),showNotes,recording?()=>warn(true):undefined,technique))
  useLayoutEffect(()=>notes.clear,[notes])
  return <>
    {skipped&&<p role="status">Second unison skipped. Release that pitch on the first string before playing it again.</p>}
    <Fretboard clickPreview={clickPreview} technique={technique} bass={bass} velocity={velocity} play={notes.play} release={notes.release} bend={notes.bend}/>
  </>
}

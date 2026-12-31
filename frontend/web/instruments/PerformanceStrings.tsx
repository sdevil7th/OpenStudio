import {useLayoutEffect,useRef,useState} from 'react'
import {Fretboard} from './Fretboard'
import {StringInput} from './stringInput'

export function PerformanceStrings({bass,velocity,send,showNotes,recording}:{
  showNotes?:(notes:number[])=>void;recording?:boolean
  bass:boolean;velocity:number;send:(...data:number[])=>void
}){
  const target=useRef(send)
  useLayoutEffect(()=>{target.current=send},[send])
  const [skipped,warn]=useState(false)
  const [notes]=useState(()=>new StringInput((...data)=>target.current(...data),showNotes,recording?()=>warn(true):undefined))
  useLayoutEffect(()=>notes.clear,[notes])
  return <>{skipped&&<p role="status">Second unison skipped. Release that pitch on the first string before playing it again.</p>}<Fretboard bass={bass} velocity={velocity} play={notes.play} release={notes.release} bend={notes.bend}/></>
}

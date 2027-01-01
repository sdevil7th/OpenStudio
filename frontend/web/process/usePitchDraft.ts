import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { CommandManager } from '../../src/store/commands/CommandManager'
import { recallNotes, type Note, type PitchRecipe } from './pitchRecipe'

interface Draft {
  notes:Note[]|null
  selected:number
  through:number
  root:number
  scale:string
  strength:number
}

// This is a private, unprinted draft. Apply still produces one project command.
export function usePitchDraft(saved:PitchRecipe|undefined,offset:number,length:number,key?:import('../session').ProjectKey) {
  const [state,render]=useState<Draft>(()=>({
    notes:saved ? recallNotes(saved,offset,length) : null,
    selected:0,through:0,strength:saved?.strength??100,root:saved?.root??key?.root??0,scale:saved?.scale??key?.scale??'chromatic',
  }))
  const latest=useRef(state)
  const [history]=useState(()=>new CommandManager(40))
  useSyncExternalStore(fn=>history.subscribe(fn),()=>history.getRevision())
  const gesture=useRef<{id:number;before:Draft}|undefined>(undefined)
  function publish(next:Draft) {
    latest.current=next
    render(next)
  }
  function record(before:Draft) {
    const after=latest.current
    if (before.notes===after.notes && before.strength===after.strength && before.root===after.root && before.scale===after.scale) return
    history.push({type:'pitch.edit',description:'Edit pitch',timestamp:Date.now(),
      execute:()=>publish(after),undo:()=>publish(before)})
  }
  function edit(changes:Partial<Draft>) {
    const before=latest.current
    publish({...before,...changes})
    if (!gesture.current) record(before)
  }
  function end(id:number,cancel=false) {
    const g=gesture.current
    if (g?.id!==id) return
    gesture.current=undefined
    if (cancel) publish(g.before)
    else record(g.before)
  }
  // Capturing the pointer on a native range disables thumb motion in WebKit.
  // Listen at the window so ending outside the dialog still commits only once.
  useEffect(()=>{
    const release=(e:PointerEvent)=>end(e.pointerId)
    const cancel=(e:PointerEvent)=>end(e.pointerId,true)
    const blur=()=>{if(gesture.current) end(gesture.current.id)}
    window.addEventListener('pointerup',release,true)
    window.addEventListener('pointercancel',cancel,true)
    window.addEventListener('blur',blur)
    return ()=>{
      window.removeEventListener('pointerup',release,true)
      window.removeEventListener('pointercancel',cancel,true)
      window.removeEventListener('blur',blur)
    }
  },[history])
  function travel(redo:boolean) {
    if (gesture.current) end(gesture.current.id)
    if (redo) history.redo()
    else history.undo()
  }
  return {state,edit,history,travel,
    range:(selected:number,through=selected)=>publish({...latest.current,selected,through}),
    gestures:{
      onPointerDownCapture:(e:ReactPointerEvent)=>{
        if (!gesture.current && e.target instanceof HTMLInputElement && e.target.type==='range' && !e.target.matches(':disabled')) {
          gesture.current={id:e.pointerId,before:latest.current}
        }
      },
    },
  }
}

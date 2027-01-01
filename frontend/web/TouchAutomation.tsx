import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { destinations, editLane, laneData } from './sendAutomation'
import { levelAt, TouchWrite } from './touchWrite'
import { editChannel, type LiveStrips } from './MixerStrips'
import type { Session, Track } from './session'
import type { Lane } from './mixerAutomation'

// One gesture writes one lane. The native range owns focus on keyboard
// changes. Touch drags can finish outside the control or be cancelled.
export function TouchAutomation({doc,track,frame,live}:{
  doc:Session; track:Track; frame:number; live:LiveStrips
}) {
  const [lane,choose]=useState<Lane>('automation')
  const [bus,route]=useState<number>()
  const targets=destinations(track)
  const points=laneData(track,lane,bus)
  const [latch,hold]=useState(false)
  const [error,report]=useState('')
  const [value,set]=useState<number>()
  const pan=lane==='panLine', index=doc.tracks.indexOf(track)
  const pass=useRef<TouchWrite|undefined>(undefined)
  const pointer=useRef<number|undefined>(undefined)
  const active=value!==undefined
  const disabled=live.saving || track.bypassAutomation || !live.touch
  const level=value??Math.round(levelAt(points,lane,frame)*100)
  function clear() {
    pointer.current=undefined
    if (pass.current) live.touch?.({track:index,lane,bus,value:null})
    pass.current=undefined
    set(undefined)
  }
  function cancel(message='') {
    clear()
    report(message)
  }
  useEffect(()=>{
    if(!active) return
    const target=live.touch
    function escape(e:KeyboardEvent) {
      if (e.key!=='Escape' || !pass.current) return
      e.preventDefault();e.stopPropagation();cancel('Pass cancelled.')
    }
    window.addEventListener('keydown',escape,true)
    return ()=>{
      window.removeEventListener('keydown',escape,true)
      if (pass.current) target?.({track:index,lane,bus,value:null})
      pass.current=undefined
    }
  },[active,lane,index,bus])
  useEffect(()=>{
    if(disabled && pass.current) cancel('The mixer changed. The previous lane was kept.')
  },[disabled])
  function sample(n:number) {
    if (disabled) return
    report('')
    const run=pass.current??=new TouchWrite(lane,points)
    try {
      run.write(frame,n/100)
      set(n)
      live.touch?.({track:index,lane,bus,value:n/100})
    } catch(e){ cancel((e as Error).message) }
  }
  useEffect(()=>{
    const run=pass.current
    if (!run || value===undefined) return
    try {run.write(frame,value/100)} catch(e){cancel((e as Error).message)}
  },[frame,value])
  // Map the captured pointer explicitly. A native WebKit range can stop
  // updating after the first value when the page captures the pointer.
  function follow(event:PointerEvent<HTMLInputElement>) {
    if (pointer.current!==event.pointerId) return
    const box=event.currentTarget.getBoundingClientRect()
    const thumb=12
    const fraction=Math.min(1,Math.max(0,(event.clientX-box.left-thumb)/Math.max(1,box.width-2*thumb)))
    sample(Math.round(pan?fraction*200-100:fraction*100))
  }
  function release() {
    pointer.current=undefined
    if(!latch) finish(frame)
  }
  // Use the final transport sample before Stop returns the cursor to In.
  // An interrupted transport, a hidden panel or a channel change disarms
  // the unfinished pass without replacing the original lane.
  useLayoutEffect(()=>{
    const end=live.onStop
    if(!end || !active || !latch) return
    end.current=at=>finish(at,true)
    return ()=>{end.current=undefined}
  })
  function finish(at:number,stopping=false) {
    if(!pass.current || disabled) return
    const run=pass.current
    clear()
    try {
      const line=run.finish(at)
      const verb=latch?'latch':'write'
      live.commit(editChannel(doc,track,editLane(track,lane,line,bus)),verb+(bus===undefined?'':' send '+(bus+1))+(pan?' balance automation':' volume automation'))
    } catch(e){
      const reason=(e as Error).message
      if(stopping) live.warn?.(reason)
      else report(reason)
    }
  }
  return <div className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1">
    <div className="flex items-center justify-between gap-2">
      <select className={'max-w-24'+(active?' text-red-300':'')} aria-label="Automation write mode"
        disabled={active||disabled} value={latch?'latch':'touch'} onChange={e=>hold(e.target.value==='latch')}>
        <option value="touch">Touch</option>
        <option value="latch">Latch</option>
      </select>
      <span className="min-w-0 flex-1 truncate">{track.name}</span>
      <select aria-label="Write lane" className="max-w-28" value={lane}
        disabled={active || disabled} onChange={e=>choose(e.target.value as Lane)}>
        <option value="automation">Volume</option><option value="panLine">Balance</option>
      </select>
    </div>
    {!!targets.length && <label className="group-destination">Target
      <select aria-label="Write target" disabled={active || disabled} value={bus??'channel'}
        onChange={e=>route(e.target.value==='channel'?undefined:+e.target.value)}>
        <option value="channel">Channel</option>
        {targets.map(t=><option key={t.bus} value={t.bus}>{t.label}</option>)}
      </select>
    </label>}
    <label><input type="range" min={pan?-100:0} max={100} value={level} disabled={disabled}
      className="touch-none" aria-label={pan?'Write balance automation':'Write volume automation'}
      onPointerDown={e=>{
        if (!e.isPrimary || e.button!==0 || disabled) return
        e.preventDefault()
        e.currentTarget.focus({preventScroll:true})
        e.currentTarget.setPointerCapture(e.pointerId)
        pointer.current=e.pointerId
        follow(e)
      }} onPointerMove={follow}
      onChange={e=>{if (pointer.current===undefined) sample(Number(e.currentTarget.value))}}
      onKeyUp={release} onPointerUp={release} onBlur={release}
      onLostPointerCapture={()=>{if(pointer.current!==undefined && pass.current)cancel('Pass cancelled.')}}
      onPointerCancel={()=>cancel('Pass cancelled.')}/>
      <span>{level}%</span>
    </label>
    {latch && active && <div className="flex flex-wrap gap-2">
      <button className="action primary" onClick={()=>finish(frame)}>End pass</button>
      <button className="action secondary" onClick={()=>cancel('Pass cancelled.')}>Cancel pass</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <p>{!live.touch?'Turn off loop playback to write automation.':track.bypassAutomation?
      'Enable automation on this channel first.':latch?
      (active?'Latched · End pass or Stop to keep. Escape or leaving the channel cancels.':
        'Move the slider to start. Latch holds the last value after release.') :active?'Writing · release to keep, Escape to cancel.':
      'Move the slider and release before Stop to write one pass.'}</p>
  </div>
}

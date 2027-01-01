import { createContext, useContext, useLayoutEffect, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight, Power } from 'lucide-react'
import { MixerLevelInput } from '../src/components/MixerLevelInput'
import { MIXER_LEVEL_MIN_DB } from '../src/utils/mixerLevel'
import { Button } from '../src/components/ui/Button'
import '../src/components/ui/Slider/Slider.css'
import { groups, feedsGroup, groupPath, excludedBySolo } from './groups'
import type { Bus, Session, Track } from './session'

export interface LiveStrips {
  onStop?:{current:((frame:number)=>void)|undefined}
  warn?(message:string):void
  touch?(value:import('./stream/lanePlayer').Touch):void
  preview(doc: Session):void
  commit(next:Session,reason:string):void
  peaks?:Float32Array
  saving:boolean
}
function Meter({index,name,live}:{index:number;name:string;live?:LiveStrips}) {
  const peak=live?.peaks?.[index]??0
  const db=peak>0?Math.max(-60,Math.min(6,20*Math.log10(peak))):-60
  const title=peak>0 ? (db===6?'≥ ':'')+db.toFixed(1)+' dBFS' : 'No signal'
  return <>
    <span className="dock-level" aria-hidden="true" title={title}>
      <span className="dock-scale">{[0,-12,-24,-48].map(step=>
        <span key={step} style={{bottom:(step+60)/66*100+'%'}}>{step}</span>)}</span>
      <span className="dock-bar"><span style={{clipPath:'inset('+(6-db)/66*100+'% 0 0)'}}/></span>
    </span>
    {live && <meter className="strip-meter" aria-label={name+' output peak'} title={title}
      min={-60} max={6} low={-9} high={0} optimum={-18} value={db}/>}
  </>
}
type Update = (next: Session, reason: string) => void
// A detached strip may outlive the snapshot where its gesture began.
export const MixerEditOwner=createContext<Session|null|undefined>(undefined)

// A drag is one history entry, including release outside the control. Drop the
// draft on cancellation and ignore the following lost-capture and blur events.
export function Fader({ name, levelOwner, value, min = 0, max = 100, percentOnly=false, strip = false, header=false, disabled=false, listen, commit }: {
  name: string; levelOwner?:Session; value: number; min?: number; max?:number; percentOnly?:boolean; strip?: boolean; header?:boolean; disabled?:boolean; listen?(n:number):void; commit(n: number): void
}) {
  const input=useRef<HTMLInputElement>(null)
  const owner=useContext(MixerEditOwner)
  const [draft, preview] = useState<number>()
  const pending = useRef<number | undefined>(undefined)
  // Exact dB entry can place gain below half a percent or just shy of
  // unity. Home and End must still produce true silence and unity.
  const rounded = Math.round(value * 100)
  const saved = !min && max===100 && value>0 && value<1 ? Math.min(99,Math.max(1,rounded)) : rounded
  const percent = draft ?? saved
  const gain = draft === undefined ? value : draft / 100
  const level = gain > 0 ? (20 * Math.log10(gain)).toFixed(1) : '−∞'
  const db = level + ' dB'
  const pan = percent ? Math.abs(percent) + (percent < 0 ? ' L' : ' R') : 'C'
  const vertical = strip && !min
  function set(n?: number) {
    pending.current = n
    preview(n)
  }
  function cancel() {
    if (pending.current!==undefined) listen?.(value)
    set()
  }
  // Accessibility actions can move a native range with input/change alone.
  // Only coalesce edits while a pointer or a range adjustment key is held.
  // Overlapping range keys form one continuous edit. Releasing only one
  // must neither commit a partial value nor revive a cancelled repeat.
  const gesture=useRef<Set<string>|number|undefined>(undefined)
  const cancelled=useRef(false)
  useLayoutEffect(()=>{
    if(owner!==undefined&&pending.current!==undefined){
      cancelled.current=true
      set()
    }
  },[owner])
  const rollback=useRef(cancel)
  useEffect(()=>{rollback.current=cancel})
  useEffect(()=>()=>{ if(pending.current!==undefined) rollback.current() },[])
  // WebKit can direct keyboard events to the document after a native range
  // starts tracking. Own Escape only while this one control has a draft.
  const editing=draft!==undefined
  useEffect(()=>{
    if (!editing) return
    function escape(e:KeyboardEvent) {
      if(e.key!=='Escape' || pending.current===undefined) return
      e.preventDefault()
      e.stopPropagation()
      cancelled.current=true
      rollback.current()
    }
    const source=input.current?.ownerDocument??document
    source.addEventListener('keydown',escape,true)
    return ()=>source.removeEventListener('keydown',escape,true)
  },[editing])
  // The surrounding strip fieldset disables itself during a save, which
  // drops focus in WebKit and Chromium. Reclaim only our own lost focus,
  // never after navigation, another control, a new edit or a document exit.
  const restore=useRef<{value:number;retire:()=>void}|undefined>(undefined)
  useLayoutEffect(()=>()=>restore.current?.retire(),[])
  useLayoutEffect(()=>{
    const field=input.current,request=restore.current
    if(!field||!request||field.matches(':disabled')||request.value!==saved)return
    request.retire()
    const doc=field.ownerDocument
    if(doc.activeElement===doc.body&&!doc.hidden&&field.getClientRects().length)
      field.focus({preventScroll:true})
  })
  function persist(n:number,retain:boolean){
    const field=input.current
    restore.current?.retire()
    if(retain&&field&&field.ownerDocument.activeElement===field){
      const doc=field.ownerDocument
      const retire=()=>{
        clearTimeout(timeout)
        for(const type of events)doc.removeEventListener(type,retire,true)
        doc.defaultView?.removeEventListener('blur',retire)
        restore.current=undefined
      }
      const events=['focusin','keydown','pointerdown','visibilitychange']
      for(const type of events)doc.addEventListener(type,retire,true)
      doc.defaultView?.addEventListener('blur',retire)
      const timeout=setTimeout(retire,5000)
      restore.current={value:n,retire}
    }
    commit(n/100)
  }
  function finish() {
    const held=gesture.current
    gesture.current=undefined
    // Firefox can dispatch a final range change after pointerup. Keep
    // ignoring that drag through the release task, including its blur.
    if(cancelled.current&&typeof held==='number')setTimeout(()=>{
      if(gesture.current===undefined)cancelled.current=false
    },0)
    else if(held instanceof Set)cancelled.current=false
    const n = pending.current
    set()
    if (n !== undefined) {
      if (n !== saved) persist(n,held instanceof Set)
      else listen?.(value)
    }
  }
  // Reuse the desktop fader's rotation and hit geometry. The desktop Slider
  // component also imports the JUCE store for wheel profiles.
  const slider = <input ref={input} disabled={disabled} type="range" min={min} max={max} value={percent} aria-label={name}
      className={vertical ? 'slider-vertical-input' : undefined}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuetext={min ? pan : percentOnly ? percent+'%' : percent + '% · ' + db}
      onChange={e => {
        if(cancelled.current)return
        const n=+e.target.value
        if(gesture.current===undefined){
          if(n!==saved)persist(n,true)
          return
        }
        set(n)
        listen?.(n/100)
      }}
      onPointerDown={e=>{if(e.isPrimary&&e.button===0){gesture.current=e.pointerId;cancelled.current=false}}}
      onPointerCancel={e=>{if(gesture.current===e.pointerId){cancelled.current=true;cancel();finish()}}}
      onLostPointerCapture={e=>{if(gesture.current===e.pointerId)finish()}}
      onPointerUp={e=>{if(gesture.current===e.pointerId)finish()}}
      onBlur={finish} onKeyUp={e=>{
        const held=gesture.current
        if(held instanceof Set&&held.delete(e.key)&&!held.size)finish()
      }}
      onKeyDown={e => {
        if(e.key==='F6'&&gesture.current!==undefined){e.preventDefault();return}
        if(e.key==='Escape'&&pending.current!==undefined){
          e.preventDefault()
          e.stopPropagation()
          cancelled.current=true
          cancel()
          return
        }
        if(typeof gesture.current==='number'||
            !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key))return
        if(!gesture.current){
          gesture.current=new Set()
          cancelled.current=false
        }
        gesture.current.add(e.key)
        if(cancelled.current)e.preventDefault()
      }}/>
  if(header)return <label className="track-level flex min-w-0 flex-1 items-center gap-1">
    {slider}
    <span aria-hidden="true" className="hidden w-9 text-right text-[11px] tabular-nums text-zinc-300 md:block">{level}</span>
  </label>
  if(vertical)return <div className="strip-level">
    <span className="slider-vertical-control">{slider}</span>
    <div className="strip-db">
      <MixerLevelInput name={name.replace(/ volume$/,'')} value={gain>0?20*Math.log10(gain):-Infinity}
        editOwner={levelOwner} unityCeiling onChange={next=>{
          const linear=next<=MIXER_LEVEL_MIN_DB?0:10**(next/20)
          if(linear!==value)commit(linear)
        }}/>
    </div>
  </div>
  return <label className={strip ? 'strip-pan' : undefined}>
    {!strip && name}
    {slider}
    <span>{min ? pan : percent + '%'}</span>
  </label>
}

// Share the desktop right-click action between the header and both mixers.
// Touch and keyboard users also have explicit controls in Track and Channel.
export function SoloButton({track,label,header=false,disabled=false,canProtect,change}:{
  track:Track; label:string; header?:boolean; disabled?:boolean; canProtect:boolean
  change(patch:Partial<Track>):void
}){
  const status=track.soloSafe?'Solo Safe enabled':'Solo Safe off'
  return <Button variant="warning" size="icon-md" className={header?'channel-toggle':undefined}
    aria-label={label} active={track.soloed} disabled={disabled}
    title={canProtect?'Solo · Right-click to toggle Solo Safe':status+' · Stop playback and select an editable track to change it'}
    aria-description={status} data-solo-safe={!!track.soloSafe}
    onContextMenu={event=>{
      event.preventDefault()
      event.stopPropagation()
      if(canProtect && !disabled && !event.currentTarget.matches(':disabled'))
        change({soloSafe:track.soloSafe?undefined:true})
    }}
    onClick={()=>change({soloed:!track.soloed})}>{track.soloSafe?'S\u0338':'S'}</Button>
}

export function editChannel(doc: Session, track: Track, patch: Partial<Track>) {
  return { ...doc, tracks: doc.tracks.map(t => t === track ? { ...t, ...patch } : t) }
}

export function editGroup(doc: Session, index: number, patch: Partial<Bus>) {
  return { ...doc, buses: groups(doc).map((bus, i) => i === index ? { ...bus, ...patch } : bus) }
}

export type StripEffects = (trackId:string,origin:HTMLButtonElement)=>void

export function MixerStrips({ doc, channel, choose, effects, update:save, docked, live }: {
  effects:StripEffects
  live?:LiveStrips; docked?: boolean; doc: Session; channel?: string; choose(id: string): void; update: Update
}) {
  const update=live?.commit??save
  const rail = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const buses = groups(doc)
  const solo = doc.tracks.some(t => t.soloed)
  const count = doc.tracks.length + buses.filter((b, i) => b.soloed || feedsGroup(doc,i)).length
  useEffect(() => {
    const row = rail.current
    if (!row) return
    function refresh() {
      if (!row) return
      const left = row.scrollLeft > 1
      const right = row.scrollLeft + row.clientWidth < row.scrollWidth - 1
      setEdges(old => old.left === left && old.right === right ? old : { left, right })
    }
    const observer = new ResizeObserver(refresh)
    observer.observe(row)
    row.addEventListener('scroll', refresh)
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', refresh)
    }
  }, [count])
  useEffect(() => {
    // Selecting in the list or arrangement must not scroll the whole inspector.
    const row = rail.current, strip = active.current
    if (!row || !strip) return
    const left = strip.offsetLeft
    if (left < row.scrollLeft) row.scrollLeft = left
    else if (left + strip.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollLeft = left + strip.offsetWidth - row.clientWidth
  }, [channel])
  const scroll = (direction: number) => {
    const row = rail.current
    if (row) row.scrollLeft += direction * (row.firstElementChild?.clientWidth ?? row.clientWidth)
  }
  return <>
    {!docked && (edges.left || edges.right) && <div className="flex items-center justify-between gap-1">
      <button className="tool" aria-label="Scroll mixer left" disabled={!edges.left} onClick={() => scroll(-1)}><ChevronLeft size={17}/></button>
      <span className="text-xs text-zinc-400">Select a track to edit automation</span>
      <button className="tool" aria-label="Scroll mixer right" disabled={!edges.right} onClick={() => scroll(1)}><ChevronRight size={17}/></button>
    </div>}
    <div className="mix-bank" role="group" aria-label="Channel strips">
      <div className="mix-rail" ref={rail}>
        {!doc.tracks.length && <p>Add a track to set levels and edit automation.</p>}
        {doc.tracks.map((t, i) => {
          const name = 'Strip ' + (i + 1)
          const selected = t.id === channel
          const group = t.bus === undefined ? undefined : buses[t.bus]
          const route = excludedBySolo(t,solo) ? 'Solo excluded' : t.mainOff ? 'Main off' :
            groupPath(doc,t.bus).muted ? 'Path muted' : group?.name ?? 'Master'
          const fx=t.inserts
          const status=fx?.bypass?'bypassed':fx?'active':'empty'
          const patch = (change: Partial<Track>, reason: string) => update(editChannel(doc, t, change), reason)
          return <div key={t.id} ref={selected ? active : undefined}
            className="mix-strip" data-mix-track={t.id} data-selected={selected} style={{ '--strip': t.color } as CSSProperties}>
            <button className="strip-title" aria-label={'Select ' + name + ' · ' + t.name} aria-pressed={selected}
              title={t.name} onClick={() => choose(t.id)}>{i + 1} · {t.name}</button>
            <div className="strip-buttons">
              <Button variant="success" size="icon-md" aria-label={name + ' mute'} active={t.muted} title="Mute"
                onClick={() => patch({ muted: !t.muted }, 'mute channel')}>M</Button>
              <SoloButton label={name+' solo'} track={t} canProtect={!live && t.id!==doc.desktop?.trackId}
                change={change=>patch(change,'soloSafe' in change?'toggle solo safe':'solo channel')}/>
            </div>
            <Fader strip name={name + ' balance'} min={-100} value={t.pan ?? 0}
              listen={live && (pan=>live.preview(editChannel(doc,t,{pan})))}
              commit={pan => patch({ pan }, 'channel balance')}/>
            <div className="strip-output">
              <Meter index={i} name={name} live={live}/>
              <Fader strip levelOwner={doc} name={name + ' volume'} value={t.volume}
                listen={live && (volume=>live.preview(editChannel(doc,t,{volume})))}
                commit={volume => patch({ volume }, 'channel volume')}/>
            </div>
            <div className="strip-fx-row" data-state={status}>
              <button type="button" data-strip-fx={t.id} className="strip-fx"
                aria-label={'Channel FX for '+name+' · '+t.name} aria-description={'Channel FX '+status+' · '+route}
                title={'Channel FX & sends · '+t.name+' · '+route} onClick={e=>effects(t.id,e.currentTarget)}>
                <strong>FX</strong><span className="strip-route">{route}</span>
              </button>
              {fx && <button type="button" className="strip-power" aria-pressed={fx.bypass}
                aria-label={'Bypass FX for '+name+' · '+t.name}
                title={(fx.bypass?'Enable':'Bypass')+' channel FX · '+t.name}
                onClick={()=>patch({inserts:{...fx,bypass:!fx.bypass}},'bypass channel FX')}>
                <Power aria-hidden size={14}/>
              </button>}
            </div>
          </div>
        })}
        {buses.map((bus, i) => {
          if (!bus.soloed && !feedsGroup(doc,i)) return null
          const name = 'Bus ' + (i + 1)
          const patch = (change: Partial<Bus>) => update(editGroup(doc, i, change), 'mixer group')
          return <div key={name} className="mix-strip mix-bus">
            <div className="strip-title" title={bus.name}>{bus.name}</div>
            <div className="strip-buttons">
              <Button variant="success" size="icon-md" aria-label={name + ' mute'} active={bus.muted} title="Mute group"
                onClick={() => patch({ muted: !bus.muted })}>M</Button>
              <Button variant="warning" size="icon-md" aria-label={name + ' solo'} active={!!bus.soloed} title="Solo group"
                onClick={() => patch({ soloed: !bus.soloed })}>S</Button>
            </div>
            <Fader strip name={name + ' balance'} min={-100} value={bus.pan}
              listen={live && (pan=>live.preview(editGroup(doc,i,{pan})))} commit={pan => patch({ pan })}/>
            <div className="strip-output">
              <Meter index={doc.tracks.length+i} name={name} live={live}/>
              <Fader strip levelOwner={doc} name={name + ' volume'} value={bus.gain}
                listen={live && (gain=>live.preview(editGroup(doc,i,{gain})))} commit={gain => patch({ gain })}/>
            </div>
            <div className="strip-route">{name} → {bus.output===undefined?'Out':bus.output+1}</div>
          </div>
        })}
      </div>
      <div className="mix-strip mix-master">
        <div className="strip-title">Master</div>
        <div className="strip-buttons">
          <Button variant="success" size="sm" aria-label="Master mute" active={!!doc.masterMuted}
            onClick={() => update({ ...doc, masterMuted: !doc.masterMuted }, 'master mute')}>Mute</Button>
        </div>
        <div className="strip-buttons">
          <Button variant="default" size="sm" active={!!doc.masterMono}
            onClick={() => update({ ...doc, masterMono: !doc.masterMono }, 'master mono')}>Mono</Button>
        </div>
        <div className="strip-output">
          <Meter index={doc.tracks.length+4} name="Master" live={live}/>
          <Fader strip levelOwner={doc} name="Master" value={doc.master ?? 1}
            listen={live && (master=>live.preview({...doc,master}))} commit={master => update({ ...doc, master }, 'master')}/>
        </div>
        <div className="strip-route">{doc.masterMuted ? 'Muted' : 'Output'}</div>
      </div>
    </div>
  </>
}

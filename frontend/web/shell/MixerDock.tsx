import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PanelsTopLeft, SlidersHorizontal, X } from 'lucide-react'
import { MixerStrips, type LiveStrips, type StripEffects } from '../MixerStrips'
import { recallMix } from '../mixSnapshots'
import type { Session } from '../session'
import './mixerDock.css'

const query='(min-width: 1024px) and (min-height: 720px)'
const key='openstudio.portable.mixer.v1'
const defaultHeight=290
function clamp(n:number) {return Math.min(520,Math.max(250,Math.round(n)))}
function read() {
  try {
    const value=JSON.parse(localStorage.getItem(key)??'null')
    if (typeof value?.open==='boolean' && Number.isFinite(value?.height))
      return { open:value.open as boolean, height:clamp(value.height) }
  } catch { /* Private browsing can disable preferences. */ }
  return {open:true,height:defaultHeight}
}
export function useMixerDock() {
  const [wide,setWide]=useState(()=>matchMedia(query).matches)
  const [settings,change]=useState(read)
  useEffect(()=>{
    const media=matchMedia(query)
    const sync=()=>setWide(media.matches)
    sync()
    media.addEventListener('change',sync)
    return ()=>media.removeEventListener('change',sync)
  },[])
  function save(patch:Partial<typeof settings>) {
    const next={...settings,...patch}
    change(next)
    try {localStorage.setItem(key,JSON.stringify(next))} catch { /* In-memory only. */ }
  }
  return {wide,...settings,restore:(open:boolean,height:number)=>save({open,height:clamp(height)}),toggle:()=>save({open:!settings.open}),resize:(height:number)=>save({height:clamp(height)})}
}

function dockBounds() {
  const min=matchMedia('(pointer:coarse)').matches?336:250
  return {min,max:Math.max(min,Math.min(520,Math.floor(innerHeight*.48)))}
}

export function MixerDock({doc,channel,choose,effects,update,busy,live,inspect,snapshots,dock}:{
  doc:Session; channel?:string; choose(id:string):void; update(next:Session,reason:string):void
  effects:StripEffects; live?:LiveStrips; busy:boolean; inspect():void; snapshots():void; dock:ReturnType<typeof useMixerDock>
}) {
  const panel=useRef<HTMLElement>(null)
  const drag=useRef<{pointer:number; origin:number; height:number}|undefined>(undefined)
  const [preview,setPreview]=useState<number>()
  const [bounds,setBounds]=useState(dockBounds)
  useEffect(()=>{
    const media=matchMedia('(pointer:coarse)')
    function update(){ setBounds(dockBounds()) }
    window.addEventListener('resize',update)
    media.addEventListener('change',update)
    update()
    return ()=>{
      window.removeEventListener('resize',update)
      media.removeEventListener('change',update)
    }
  },[])
  const {min,max}=bounds
  const height=Math.max(min,Math.min(max,preview??dock.height))
  function reset(){ drag.current=undefined;setPreview(undefined) }
  return <section className="mixer-dock" aria-label="Docked mixer" ref={panel}
    style={{'--dock-height':height+'px'} as CSSProperties}>
    <div className="dock-header">
      <strong>Mixer</strong>
      <button title="Manage mix snapshots" disabled={busy} onClick={snapshots}><PanelsTopLeft size={14}/> Snapshots</button>
      {doc.snapshots?.length ? <select value="" aria-label="Recall mix snapshot" disabled={busy}
        onChange={e=>{const row=doc.snapshots?.[Number(e.currentTarget.value)]
          if (e.currentTarget.value && row) update(recallMix(doc,row),'recall mix snapshot')}}>
        <option value="">Recall…</option>
        {doc.snapshots.map((s,i)=><option value={i} key={s.name}>{s.name}</option>)}
      </select> : null}
      <div role="separator" aria-label="Mixer height" aria-orientation="horizontal" tabIndex={0}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={height} className="dock-grip"
        onKeyDown={e=>{
          const next=({ArrowUp:height+10,ArrowDown:height-10,Home:min,End:max} as Record<string,number>)[e.key]
          if (next!==undefined) {e.preventDefault();e.stopPropagation();dock.resize(Math.min(max,next))}
        }}
        onDoubleClick={()=>dock.resize(defaultHeight)}
        onPointerDown={e=>{
          if(e.button!==0 || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={pointer:e.pointerId,origin:e.clientY,height:panel.current?.clientHeight??height}
        }}
        onPointerMove={e=>{const d=drag.current
          if(d?.pointer===e.pointerId) setPreview(clamp(d.height+d.origin-e.clientY))}}
        onPointerUp={e=>{
          const d=drag.current
          if(d?.pointer!==e.pointerId) return
          dock.resize(Math.min(max,d.height+d.origin-e.clientY))
          reset()
        }} onPointerCancel={reset} onLostPointerCapture={reset}/>
      <button onClick={inspect}><SlidersHorizontal size={14}/> Routing & automation</button>
      <button aria-label="Close docked mixer" title="Close docked mixer" onClick={dock.toggle}><X size={16}/></button>
    </div>
    <fieldset disabled={live?live.saving:busy}>
      <MixerStrips {...{doc,channel,choose,effects,update,live}} docked/>
    </fieldset>
  </section>
}

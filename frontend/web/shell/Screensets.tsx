import { validAppearance, type Appearance } from './WorkspaceTheme'
import { useState } from 'react'
import { divisions, type Division, type ViewOptions } from './grid'

const key='openstudio.portable.screensets.v1.'
export interface Layout extends ViewOptions {
  theme?:Appearance
  scale:number
  division:Division
  snap:boolean
  musical:boolean
  inspector:boolean
  mixer:boolean
  height:number
  strips:boolean
  focus?:boolean
}
type Saved=Layout & {name:string}
export function readLayout(slot:number):Saved|undefined {
  const raw=localStorage.getItem(key+slot)
  if (!raw) return
  const v=JSON.parse(raw)
  if (!v || (v.focus!==undefined && typeof v.focus!=='boolean') || (v.theme!==undefined && !validAppearance(v.theme)) || typeof v.name!=='string' || !v.name.trim() || v.name.length>48 ||
      !Number.isFinite(v.scale) || v.scale<.04 || v.scale>640 ||
      !divisions.includes(v.division) || ![0,1,2,3].includes(v.enlargement) ||
      !Number.isInteger(v.height) || v.height<250 || v.height>520 ||
      [v.follow,v.snap,v.musical,v.inspector,v.mixer,v.strips].some(x=>typeof x!=='boolean'))
    throw Error('Invalid screenset')
  return v
}

export function Screensets({current,recall}:{current:Layout;recall:(layout:Layout)=>void}) {
  const [slot,select]=useState(1)
  return <>
    <div className="grid grid-cols-3 gap-2">{[1,2,3].map(n=>
      <button key={n} className="choice min-w-0 justify-center" aria-pressed={slot===n}
        onClick={()=>select(n)}>Slot {n}</button>)}</div>
    <Slot key={slot} {...{slot,current,recall}}/>
    <p className="mt-3 text-sm text-zinc-400">Saved on this device. Recall changes zoom, track height, grid, follow, phone arrangement focus and mixer layout. The dock appears on wide screens. Project audio and routing stay unchanged.</p>
  </>
}
function Slot({slot,current,recall}:{slot:number;current:Layout;recall:(layout:Layout)=>void}) {
  const [initial]=useState(()=>{
    try {return {saved:readLayout(slot),message:''}}
    catch {return {saved:undefined,message:'Cannot read this slot. Save again to replace it.'}}
  })
  const [message,report]=useState(initial.message)
  const [saved,setSaved]=useState(initial.saved)
  const [name,rename]=useState(saved?.name ?? 'Screenset '+slot)
  function change(remove:boolean) {
    if ((saved || initial.message) && !confirm((remove?'Delete':'Replace')+' screenset '+slot+'?')) return
    const next=remove?undefined:{...current,name:name.trim()}
    try {
      if(next) localStorage.setItem(key+slot,JSON.stringify(next))
      else localStorage.removeItem(key+slot)
      setSaved(next)
      report(next?'Saved '+next.name+'.':'Slot cleared.')
    } catch {report('Could not update this slot. Check device storage.')}
  }
  return <>
    <label className="choice">Name<input className="min-w-0 flex-1 bg-neutral-950 p-2" value={name}
      maxLength={48} onChange={e=>rename(e.target.value)}/></label>
    <button className="choice" disabled={!name.trim()} onClick={()=>change(false)}>Save current layout</button>
    {saved && <>
      <p className="my-2 break-words text-sm text-zinc-400">{saved.scale.toFixed(2)} px/s · {saved.division} · {saved.follow?'Follow':'Fixed'} · {saved.inspector?'Inspector':saved.mixer?'Mixer':'Arrange'}</p>
      <button className="choice break-all" onClick={()=>recall(saved)}>Load {saved.name}</button>
      <button className="choice" onClick={()=>change(true)}>Delete screenset</button>
    </>}
    <div role="status" className="text-sm">{message}</div>
  </>
}

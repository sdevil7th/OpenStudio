import { useState } from 'react'
import { clock,FRAME_LIMIT,TRACK_LIMIT } from '../session'

const key='openstudio.portable.project-views.v1'
const limit=32
export interface ProjectLayout {
  id:string
  scale:number
  inspector:boolean
  strips:boolean
  focus?:boolean
  folded:string[]
  location?:{frame:number;clip?:string}
}

// Keep project-specific panels independent of global theme, grid and input
// preferences. No media, path, title or credentials enter this store.
function read():ProjectLayout[] {
  const entries=JSON.parse(localStorage.getItem(key)??'[]')
  if (!Array.isArray(entries) || entries.length>limit) throw Error('Invalid project views')
  return entries.filter((v):v is ProjectLayout=>v && typeof v.id==='string' &&
    Number.isFinite(v.scale) && v.scale>=.04 && v.scale<=640 &&
    typeof v.strips==='boolean' && typeof v.inspector==='boolean' &&
    (v.focus===undefined || typeof v.focus==='boolean') &&
    (v.location===undefined || (v.location && Number.isSafeInteger(v.location.frame) &&
      v.location.frame>=0 && v.location.frame<=FRAME_LIMIT &&
      (v.location.clip===undefined || typeof v.location.clip==='string'))) &&
    Array.isArray(v.folded) && v.folded.length<=TRACK_LIMIT &&
    v.folded.every((id:unknown)=>typeof id==='string'))
}
export function readProjectView(id:string) {
  try { return read().find(v=>v.id===id) } catch { return undefined }
}
export function ProjectView({current,recall}:{current:ProjectLayout;recall(view:ProjectLayout):void}) {
  const [saved,update]=useState(()=>readProjectView(current.id))
  const [message,report]=useState('')
  function save(remove:boolean) {
    try {
      const views=read().filter(v=>v.id!==current.id)
      if (!remove) {
        if (views.length>=limit && !confirm('Replace the oldest of 32 project views on this device?')) return
        views.unshift(current)
      }
      localStorage.setItem(key,JSON.stringify(views.slice(0,limit)))
      update(remove?undefined:current)
      report(remove?'Project view forgotten. Current panels are unchanged.':'This view will return when you reopen this project.')
    } catch { report('Could not update project views. Check storage on this device.') }
  }
  return <details className="mt-3">
    <summary className="cursor-pointer py-3">Project view · {saved?'Saved':'Off'}</summary>
    <p className="text-sm text-zinc-400">Recall zoom, collapsed tracks, inspector, phone arrangement focus and track mixer on this device. A saved edit position is available on demand. Save again to update the view.</p>
    <button className="choice" onClick={()=>save(false)}>{saved?'Update':'Save'} project view</button>
    {saved && <button className="choice" onClick={()=>recall(saved)}>
      Recall project view{saved.location?' · '+clock(saved.location.frame):''}
    </button>}
    {saved && <button className="choice" onClick={()=>save(true)}>Forget project view</button>}
    <p className="text-sm" role="status">{message}</p>
  </details>
}

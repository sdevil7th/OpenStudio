import {useEffect,useState} from 'react'
import type {Host} from '../host'
import type {Snapshot,Version} from '../library'
import {checkVersion} from '../projectLibrary'
import {uid} from '../session'

export function Templates({host,current,start}:{
  host:Host;current:Snapshot;start:(copy:Snapshot)=>Promise<void>
}){
  const [items,list]=useState<Version[]>([])
  const [title,rename]=useState(current.doc.name.slice(0,80))
  const [project,name]=useState('')
  const [error,warn]=useState('')
  const [busy,setBusy]=useState(true)
  const [trash,toggle]=useState(false)
  const run=async(action:()=>Promise<void>)=>{
    setBusy(true)
    warn('')
    try {await action()}
    catch(e){warn(e instanceof Error?e.message:'Could not access templates. Check local storage.')}
    finally{setBusy(false)}
  }
  const refresh=async(change?:Parameters<Host['versions']>[0])=>{
    list((await host.versions(change)).filter(row=>row.template))
  }
  useEffect(()=>{void run(()=>refresh())},[])
  const rows=items.filter(v=>(v.trashed!==undefined)===trash)
  const field='mt-1 block min-h-11 w-full rounded border border-neutral-600 bg-neutral-950 px-3 select-text'
  return <fieldset className="grid min-w-0 gap-3 text-sm" disabled={busy} data-saving={busy}>
    <p>Save a local copy of the setup, tracks, notes and all source media, including trimmed audio. Clearing app data removes templates.</p>
    {current.doc.desktop?<p>To keep the desktop return link safe, save this workspace as a version instead.</p>:<>
      <label>Template name<input className={field} maxLength={80} value={title} onChange={e=>rename(e.target.value)}/></label>
      <button className="action secondary" disabled={!title.trim()} onClick={()=>void run(async()=>{
        await refresh({pin:current,template:title})
        toggle(false)
        rename('')
      })}>Save as template</button>
    </>}
    <div className="flex items-center justify-between border-t border-neutral-700 pt-2">
      <h3 className="font-semibold">{trash?'Trash':'On this device'} · {rows.length}</h3>
      <button className="action secondary" onClick={()=>toggle(!trash)}>{trash?'Show templates':'Show trash'}</button>
    </div>
    {error && <p className="text-amber-300" role="alert">{error}</p>}
    {trash?<p>Trashed templates expire after 30 days.</p>:rows.length>0 && <>
      <label>New project name<input className={field} placeholder="Use template name" maxLength={80} value={project} onChange={e=>name(e.target.value)}/></label>
      <p>Each project starts locally with sync off. The template stays unchanged.</p>
    </>}
    {rows.map(v=><div key={v.id} className="grid gap-2 border-t border-neutral-700 pt-2">
      <strong className="break-all">{v.name}</strong>
      <p className="text-xs text-neutral-400">{new Date(v.saved).toLocaleString()} · {(v.size/1048576).toFixed(1)} MiB audio</p>
      <div className="flex flex-wrap gap-2">
        {!trash && <button className="action primary" onClick={()=>void run(async()=>{
          const {doc,media}=checkVersion(v,await host.version(v.id))
          if(doc.desktop) throw Error('This template contains a desktop return link.')
          await start({doc:{...doc,id:uid(),name:project.trim()||v.name},media})
        })}>Use template</button>}
        <button className="action secondary" onClick={()=>void run(()=>refresh({id:v.id,trash:!trash}))}>{trash?'Restore template':'Move to trash'}</button>
      </div>
    </div>)}
  </fieldset>
}

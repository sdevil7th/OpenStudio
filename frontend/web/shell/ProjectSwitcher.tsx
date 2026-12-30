import {useEffect,useRef,useState} from 'react'
import {Plus,FolderOpen} from 'lucide-react'
import {blank} from '../session'
import {checkVersion,type Version} from '../projectLibrary'
import type {Host} from '../host'
import type {Snapshot} from '../library'

export function ProjectSwitcher({host,current,activate,library,closed}:{
  closed(id:string):void
  host:Host;current:Snapshot;activate:(next:Snapshot,id?:string)=>Promise<void>;library:()=>void
}) {
  const [rows,setRows]=useState<Version[]>()
  const [busy,wait]=useState(false)
  const [message,report]=useState('')
  const mounted=useRef(false)
  const linked=host.backups.hasConnection()
  useEffect(()=>{
    let alive=mounted.current=true
    void host.openProjects().then(items=>{if(alive)setRows(items)})
      .catch(e=>{if(alive)report(e instanceof Error?e.message:'Could not read open projects.')})
    return ()=>{alive=mounted.current=false}
  },[host])

  async function choose(row?:Version) {
    if(busy||linked)return
    wait(true);report('')
    try {
      const next=row?checkVersion(row,await host.version(row.id)):{doc:blank(true),media:new Map()}
      if(mounted.current)await activate(next,row?.id)
    } catch(e) {
      report(e instanceof DOMException && e.name==='QuotaExceededError' ?
        'Not enough space for both projects. Export a copy before trying again.' :
        e instanceof Error?e.message:'Unable to switch. Your current project is safe.')
    } finally {wait(false)}
  }
  async function archive(row:Version) {
    if(busy)return
    wait(true);report('')
    try {
      await host.closeProject(row.id)
      closed(row.id)
      setRows(before=>before?.filter(v=>v.id!==row.id))
      report(row.name+' moved to Project library.')
    } catch(e){report(e instanceof Error?e.message:'Could not close this project.')}
    finally {wait(false)}
  }
  return <fieldset data-saving={busy} disabled={busy} className="grid min-w-0 gap-3 text-sm">
    <div className="min-w-0 rounded border border-sky-700 bg-sky-950/40 p-3">
      <div className="truncate font-semibold">{current.doc.name}</div>
      <p className="text-xs text-sky-300" role="status">{busy?'Saving…':linked?'Current · Linked storage':'Current · Local workspace'}</p>
    </div>
    {message&&<p role="alert" className="break-words text-amber-300">{message}</p>}
    <p className="text-xs text-zinc-300">{linked?'Finish syncing and disconnect the active project in Project library before switching.':
      'Switching saves locally. Up to four inactive songs keep recent edits that reuse the same audio. Large edits or audio changes can shorten Undo history. Closing moves a song to Project library. Closing or reloading clears Undo.'}</p>
    <button className="action primary" disabled={linked||!rows} onClick={()=>void choose()}>
      <Plus size={18}/>New local project</button>
    {rows?.map(row=><div key={row.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <button className="choice min-w-0" aria-label={'Switch to '+row.name+' · '+row.id.slice(0,8)}
        disabled={linked} onClick={()=>void choose(row)}>
        <span className="min-w-0"><span className="block truncate">{row.name}</span>
          <small className="block text-zinc-400">{new Date(row.saved).toLocaleString()} · {row.id.slice(0,8)}</small></span>
      </button>
      <button className="text-choice min-h-11" aria-label={'Close '+row.name+' into library'} aria-description={new Date(row.saved).toLocaleString()+' · '+row.id.slice(0,8)} onClick={()=>void archive(row)}>Close</button>
    </div>)}
    <button className="choice" onClick={library}><FolderOpen size={18}/>Project library &amp; backup</button>
  </fieldset>
}

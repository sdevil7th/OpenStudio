import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArchiveRestore, Cloud, FileLock2, FolderSync, Save, Trash2 } from 'lucide-react'
import { archiveAsync, unpack } from './archive'
import {VersionComparison} from './sync/VersionComparison'
import CloudPanel from './sync/direct/CloudPanel'
import MirrorPanel, { type OpenVersion } from './sync/MirrorPanel'
import { readDefault } from './sync/direct/defaults'
import { services } from './sync/companion'
import { folderPicker } from './sync/folder'
import { ReceiptPanel } from './sync/companionPanel'
import { hasAndroidFolder } from './sync/androidFolder'
import { importCode, newCode, seal, unseal } from './sync/private'
import {checkVersion,inventory,mib,summary,trashLife,visibleVersions} from './projectLibrary'
import { clock, storageBytes } from './session'
import { hasProjectWork, type Snapshot, type Version } from './library'
import type { Host } from './host'

type View = 'direct' | 'cloud' | 'sync' | 'list' | 'private' | 'folder' | 'open'
export function Versions({ host, current, open, save }: {
  host: Host; current: Snapshot; open: OpenVersion; save(blob: Blob, name: string): void | Promise<void>
}) {
  const [note,setNote]=useState('')
  const [receipt,announce]=useState('')
  const [detail,inspect]=useState<{row:Version; data:Snapshot}>()
  const [copy,setCopy]=useState<string>()
  const [sort,order]=useState('Recent')
  const [search,filter]=useState('')
  const [rows, setRows] = useState<Version[]>([])
  const [message, setMessage] = useState('')
  const [view, setView] = useState<View>('list')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [replacement, setReplacement] = useState<{workspace:Snapshot; target:Snapshot; attach?:Parameters<OpenVersion>[1]}>()
  const status = useSyncExternalStore(host.backups.subscribe, host.backups.getStatus)
  useSyncExternalStore(host.backups.subscribe,host.backups.getChange)
  const mirror = host.backups.mirrorInfo()
  const direct = host.backups.directInfo()
  const queued = host.backups.queued()
  const hasWork = hasProjectWork(current.doc)
  const [reading,setReading]=useState<AbortController>()
  const activeRead=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>activeRead.current?.abort(),[])
  // Only downloads are cancellable. Once verified, the local transaction
  // must either commit completely or leave the old workspace in place.
  async function readVersion<T,>(load:(signal:AbortSignal)=>Promise<T>) {
    const controller=new AbortController()
    activeRead.current=controller
    setReading(controller)
    try {
      const result=await load(controller.signal)
      controller.signal.throwIfAborted()
      return result
    } catch(error) {
      if(controller.signal.aborted) throw Error('Download cancelled. Your current project stays open.')
      throw error
    } finally {
      activeRead.current=undefined
      setReading(undefined)
    }
  }
  const androidBytes = hasAndroidFolder() && view === 'folder' ? storageBytes(current.media) : 0
  const tooLarge = androidBytes >= 256 * 1048576
  const folderDetails = host.backups.androidDetails()
  const launch = (v: View) => { setCode(v === 'open' ? '' : newCode()); setView(v); setMessage('') }
  async function run(task: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await task() }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Could not access storage.') }
    finally { setBusy(false) }
  }
  const reload = (change?: Parameters<Host['versions']>[0]) => run(async () => {
    announce('')
    const versions=(await host.versions(change)).filter(v=>!v.template)
    setRows(versions)
    if (change?.pin) {
      const created=versions[0]
      announce((created.copy?'Saved independent copy':'Saved version')+' · '+created.name+' · '+created.id.slice(0,8))
      setNote('')
      setCopy(undefined)
      inspect(undefined)
      order('Recent')
      filter('')
    } else if (change?.id) {
      announce(change.trash?'Moved to Trash. Restore within 30 days.':'Restored to saved versions.')
      if (!change.trash) order('Recent')
    }
  })
  const visible=useMemo(()=>visibleVersions(rows,search,sort),[rows,search,sort])
  const trashed=rows.filter(v=>v.trashed).length
  const selected=detail?.data??current
  async function readPin(v:Version) {
    const data=await host.version(v.id)
    return checkVersion(v,data)
  }
  useEffect(() => { void reload() }, [])
  return <>
    {reading && <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-neutral-900 pb-2">
      <span role="status" className="text-sm">Downloading and checking the project…</span>
      <button className="action secondary" onClick={()=>reading.abort()}>Cancel download</button>
    </div>}
    <fieldset className="min-w-0 text-sm" disabled={busy} data-saving={busy}>
    {message && <p className="mb-2 text-amber-200" role="alert">{message}</p>}
    {copy!==undefined ? <form className="grid min-w-0 gap-3" onSubmit={e=>{
      e.preventDefault()
      void reload({pin:selected,copy,note,parent:detail?.row.id})
    }}>
      <label>Copy name<input className="mt-1 h-11 w-full rounded bg-neutral-950 px-2" autoFocus required
        maxLength={80} value={copy} onChange={e=>setCopy(e.target.value)}/></label>
      <p>Creates a separate local project with its own ID and all source audio. Your current project and its sync settings stay open. Sync is off for the new copy.</p>
      <VersionNote note={note} change={setNote}/>
      <button className="action primary" disabled={!copy.trim()}>Save independent copy</button>
      <button type="button" className="action secondary" onClick={()=>{setCopy(undefined);setMessage('')}}>Cancel</button>
    </form> : detail ? <>
      <VersionComparison current={current} saved={detail.data} row={detail.row}/>
      <MediaList snapshot={detail.data}/>
      {detail.data.doc.desktop?<p>This version has a protected desktop return link. Open the version to keep that link.</p>:
        <button className="choice" onClick={()=>setCopy(detail.data.doc.name.slice(0,73)+' · Copy')}>Restore as copy</button>}
      <button className="choice" onClick={()=>void run(async()=>{await open(detail.data)})}>Open saved version</button>
      <button className="choice" onClick={()=>{inspect(undefined);setMessage('')}}>Back to library</button>
    </> : replacement ? <div className="cloud-sync">
      <h3 className="font-semibold">Open this cloud version?</h3>
      <p className="cloud-name">{replacement.target.doc.name}</p>
      <p>Your current workspace becomes the recovery copy.</p>
      <button className="action primary" onClick={()=>void run(async()=>{
        setReplacement(undefined)
        await open(replacement.target,replacement.attach,replacement.workspace)
      })}>Open version</button>
      <button className="action secondary" onClick={()=>setReplacement(undefined)}>Keep current workspace</button>
    </div> : view === 'direct' ? <CloudPanel readVersion={readVersion} backups={host.backups} current={current} open={async(target,attach)=>{
      if (!hasWork || direct) return open(target,attach)
      setReplacement({workspace:current,target,attach})
      return false
    }} run={run} back={()=>launch('list')}/> :
      view === 'sync' || view === 'cloud' ? <MirrorPanel readVersion={readVersion} cloud={view === 'cloud'} backups={host.backups} current={current} open={open} run={run}
      back={() => { setView('list'); setMessage('') }}/> : view === 'list' ? <>
      <p className="text-zinc-300">Versions stay on this device. Clearing app data removes them. Trash empties after 30 days.</p>
      <p className="mt-2 break-words text-sky-200">{summary(current)}</p>
      <MediaList snapshot={current}/>
      {receipt&&<p className="break-words text-emerald-300" role="status">{receipt}</p>}
      <details><summary className="flex min-h-11 cursor-pointer items-center text-sky-300">Version note{note?' · Added':' (optional)'}</summary>
        <VersionNote note={note} change={setNote}/></details>
      <button className="choice" disabled={!hasWork} onClick={() => void reload({ pin: current,note })}>
        <Save size={17}/> Save a version</button>
      {current.doc.desktop?<p className="my-2 text-xs text-zinc-300">Save a version to preserve this project's desktop return link. Independent copies are unavailable.</p>:
        <button className="choice" disabled={!hasWork} onClick={()=>setCopy(current.doc.name.slice(0,73)+' · Copy')}>Save a copy</button>}
      <button className="choice" disabled={!hasWork} onClick={() => launch('private')}><FileLock2 size={17}/> Export private copy</button>
      <button className="choice" onClick={() => launch('open')}><ArchiveRestore size={17}/> Open private copy</button>
      <ConnectionSummary key={current.doc.id} info={host.backups.disclosure(current.doc.id)}/>
      {(!status || direct || queued) && <button className="choice" onClick={()=>launch('direct')}>
        <Cloud size={17}/> Google Drive & Hugging Face</button>}
      {!direct && !queued && (!status || mirror || !folderPicker()) && <button className="choice" onClick={()=>launch('cloud')}>
        <FolderSync size={17}/> Desktop companion</button>}
      {folderPicker() && (!status || mirror) && <button className="choice"
        onClick={() => { setView('sync'); setMessage('') }}>
        <FolderSync size={17}/> {status ? 'Synced folder versions' : 'Synced folder · multiple computers'}
      </button>}
      {status ? <>
        <p role="status" className="mt-3 text-sky-300">{status}</p>
        {mirror && (mirror.provider || mirror.delivery) && <>
          <ReceiptPanel info={mirror} headline={status}/>
          <p className="mt-2 text-xs text-zinc-400">Disconnect folder stops new editor saves here. Stop the desktop companion separately.</p>
        </>}
        {folderDetails && <p className="text-xs text-zinc-400">{folderDetails}</p>}
        <button className="text-choice" onClick={host.backups.retry}>Retry</button>
        <button className="text-choice" onClick={() => void run(() => host.backups.disconnect())}>{direct || queued?'Stop syncing this project':'Disconnect folder'}</button>
      </> : (hasAndroidFolder() || folderPicker()) && <button className="choice" disabled={!current.doc.tracks.length} onClick={() => launch('folder')}>
        <FolderSync size={17}/> Folder backup · trial</button>}
      <h3 className="mt-4 mb-1 font-semibold">Saved versions · {rows.length-trashed}</h3>
      {!!trashed&&<button className="action secondary" aria-pressed={sort==='Trash'} onClick={()=>{order(sort==='Trash'?'Recent':'Trash');filter('')}}>
        {sort==='Trash'?'Back to versions':'Trash · '+trashed}</button>}
      {rows.length>0 && <div className="my-2 flex flex-wrap gap-2">
        <input className="h-11 min-w-0 flex-1 rounded bg-neutral-950 px-2" aria-label="Search versions" placeholder="Search versions" type="search"
          value={search} onChange={e=>filter(e.target.value)}/>
        <select className="h-11 rounded bg-neutral-950 px-2" aria-label="Show versions" value={sort} onChange={e=>order(e.target.value)}>
          {['Recent','Name','Largest','Trash'].map(s=><option key={s}>{s}</option>)}
        </select>
      </div>}
      {rows.length>0&&!visible.length&&<p role="status">No matching versions</p>}
      {visible.map(v=>{
        const tag=v.id.slice(0,8)
        return <div className="flex min-w-0 flex-wrap items-center gap-1 border-t border-zinc-700 py-2" key={v.id}>
          <button className="min-w-0 grow basis-36 text-left" disabled={!!v.trashed} onClick={()=>void run(async()=>{await open(await readPin(v))})}>
            <span className="block truncate">{v.name}</span>
            <span id={'version-'+v.id} className="block text-xs text-zinc-300">{tag} · {new Date(v.saved).toLocaleString()} · {mib(v.size)}</span>
            <span className="block text-xs text-zinc-400">{v.copy?'Independent copy':'Saved version'}{v.project===current.doc.id?' · This project':''}</span>
            {v.note&&<span className="block break-words text-sm">{v.note}</span>}
            {v.trashed&&<span className="block text-xs">Expires {new Date(v.trashed+trashLife).toLocaleDateString()}</span>}
          </button>
          {v.trashed?<button className="text-choice" aria-describedby={'version-'+v.id} onClick={()=>void reload({id:v.id})}>Restore</button>:<>
            <button className="text-choice" aria-label={'Compare '+v.name+' '+tag} onClick={()=>void run(async()=>{
              inspect({row:v,data:await readPin(v)})
            })}>Compare</button>
            <button className="tool" aria-describedby={'version-'+v.id} aria-label={'Trash '+v.name} title={'Move version '+tag+' to Trash'} onClick={()=>void reload({id:v.id,trash:true})}><Trash2 size={16}/></button>
          </>}
        </div>
      })}
    </> : <form className="flex flex-col gap-3" onSubmit={e => {
      e.preventDefault()
      const file = new FormData(e.currentTarget).get('file')
      void run(async () => {
        if (view === 'open') {
          if (!(file instanceof File)) throw Error('Choose a private copy.')
          await open(await unpack(await unseal(file, await importCode(code.trim()))))
        } else if (view === 'folder') await host.connect(code, current)
        else await save(await seal(await archiveAsync(current.doc, current.media), await importCode(code)), 'Studio.osprivate')
        setCode('')
        setView('list')
      })
    }}>
      {view === 'open' ? <>
        <p>Choose a .osprivate file. Only open files you trust.</p>
        <input type="file" name="file" aria-label="Private project file" className="choice" required/>
      </> : <>
        <p>{view === 'folder'
          ? 'This project only. Studio writes encrypted copies while open. It disconnects when switching projects. Folder access can expire. A synced folder may use your own online storage.'
          : 'The encrypted file includes full sources and trimmed audio. Send the code separately to your collaborator.'}</p>
        {view === 'folder' && <p>{hasAndroidFolder()
          ? 'Choose a local folder. Android remembers access. Studio adds full encrypted copies without deleting older files. The trial pauses at 256 MiB or 128 copies per connection. Disconnect keeps your copies.'
          : 'Studio removes its older verified copies automatically. It keeps up to 20 recent, hourly and daily copies within 176 MiB, with at least two once available. The trial pauses at 256 MiB.'}</p>}
        {androidBytes > 0 && <p className={tooLarge ? 'text-amber-200' : 'text-zinc-400'}>
          Source audio · {(androidBytes / 1048576).toFixed(1)} MiB before packaging. {tooLarge
            ? 'This project exceeds the folder trial. Use Export private copy instead.'
            : 'Available folder space is unknown.'}
        </p>}
        <p className="text-amber-200">Keep this recovery code elsewhere. It cannot be reset.</p>
      </>}
      <label>Recovery code
        <textarea aria-label="Recovery code" value={code} autoComplete="off" autoCapitalize="none" spellCheck={false}
          className="mt-2 w-full resize-none rounded border border-zinc-600 bg-zinc-950 p-2 font-mono select-text"
          readOnly={view !== 'open'} onChange={e => setCode(e.target.value)} required/>
      </label>
      {view !== 'open' && <label className="flex items-center gap-2"><input type="checkbox" required className="size-5"/> I saved the code separately</label>}
      <button disabled={tooLarge} className="action primary">{view === 'open' ? 'Unlock project' : view === 'folder' ? 'Choose folder' : 'Save encrypted file'}</button>
      <button type="button" className="action secondary" onClick={() => { setView('list'); setCode(''); setMessage('') }}>Back</button>
    </form>}
    </fieldset>
  </>
}

function ConnectionSummary({info}:{info:ReturnType<Host['backups']['disclosure']>}) {
  const [defaults,describe]=useState('')
  useEffect(()=>{
    let epoch=0
    function refresh() {
      const request=++epoch
      if (document.hidden) return
      describe('')
      void readDefault().then(item=>{
        if (request===epoch) describe(item?'New sessions only · '+services[item.auth.provider]+' · Library recovery code':
          'New sessions start locally.')
      }).catch(()=>{if(request===epoch) describe('Could not check new session storage.')})
    }
    refresh()
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('pageshow',refresh)
    return ()=>{
      epoch++
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('pageshow',refresh)
    }
  },[])
  return <section aria-label="Project sync" className="my-2 grid min-w-0 gap-1 break-words rounded bg-neutral-950 p-3">
    <strong>This project · {info?.connection??'Local only'}</strong>
    {info ? <>
      <p>{info.recovery}</p>
      {info.state && <p className="text-amber-200">{info.state}</p>}
      {info.remote && <p className="text-amber-200">{info.remote}
        {info.remoteSaved && ' · Saved '+new Date(info.remoteSaved).toLocaleString()}</p>}
      {info.uploaded && <p>Upload verified on this device · {new Date(info.uploaded).toLocaleString()}</p>}
      {info.checked && <p>Last checked · {new Date(info.checked).toLocaleString()}</p>}
      {info.retryAt && <p>Retry after {new Date(info.retryAt).toLocaleString()}</p>}
      {info.action && <p>{info.action}</p>}
      <p className="text-xs text-zinc-300">{info.switchHelp}</p>
    </> : <p>Choose storage below to sync this project.</p>}
    {defaults && <p className="text-xs text-zinc-300">{defaults}</p>}
  </section>
}

function VersionNote({note,change}:{note:string;change(note:string):void}) {
  return <label className="block">Note for this save
    <input maxLength={160} className="mt-1 h-11 w-full rounded bg-neutral-950 px-2"
      placeholder="What changed?" value={note} onChange={e=>change(e.target.value)}/>
  </label>
}

function MediaList({snapshot}:{snapshot:Snapshot}){
  const [expanded,expand]=useState(false)
  const [free,setFree]=useState<number>()
  const data=useMemo(()=>expanded?inventory(snapshot):undefined,[expanded,snapshot])
  useEffect(()=>{
    if(!expanded) return
    let active=true
    navigator.storage?.estimate?.().then(({quota,usage})=>{
      if(active&&quota!==undefined&&usage!==undefined) setFree(Math.max(0,quota-usage))
    }).catch(()=>{})
    return ()=>{active=false}
  },[expanded])
  return <details onToggle={e=>expand(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3 text-sky-300">Project media and storage</summary>
    {data&&<>
      <p>48 kHz float PCM · Each source counts once. Storage includes full trimmed originals.</p>
      <p>{free===undefined?'Available app storage unknown.':'Estimated app storage available · '+mib(free)}</p>
      {data.missing.map((label,i)=><p key={i} role="alert">Missing source · {label}</p>)}
      {data.entries.map(item=><details className="border-t border-zinc-700 py-1" key={item.id}>
        <summary className="min-h-11 cursor-pointer break-words py-2">
          {item.uses[0]||'No current clip'} · {item.id.slice(0,8)} · {item.uses.length} references
        </summary>
        <p>{item.channels===1?'Mono':'Stereo'} · {clock(item.frames)} · {mib(item.bytes)}</p>
        {item.uses.map((text,i)=><p className="break-words text-zinc-300" key={i}>{text}</p>)}
      </details>)}
    </>}
  </details>
}

import { useEffect, useState, useSyncExternalStore } from 'react'
import {useVersionReview} from './VersionComparison'
import { storageBytes } from '../session'
import type { Snapshot } from '../library'
import { folderPicker, type Backups, type Grant } from './folder'
import { type MirrorIndex, type MirrorLocation } from './mirror'
import { importCode, newCode } from './private'
import { CompanionPanel, ReceiptPanel } from './companionPanel'
import { type Provider, type Delivery } from './companion'

function request(task: { mode:'list'; where:MirrorLocation } |
  { mode:'resolve'; where:MirrorLocation; space:string; base:string; heads:string[] } |
  { mode:'open'; where:MirrorLocation; space:string; id:string; reviewed?:import('./mirror').ReviewedHeads },signal?:AbortSignal) {
  const worker = new Worker(new URL('./mirror.worker.ts',import.meta.url),{type:'module'})
  let cancel:()=>void
  return new Promise<{ id:string; index:MirrorIndex; snapshot:Snapshot; delivery?:Delivery }>((resolve,reject) => {
    cancel=()=>reject(new DOMException('Cancelled','AbortError'))
    signal?.throwIfAborted()
    signal?.addEventListener('abort',cancel,{once:true})
    worker.onerror = worker.onmessageerror = () => reject(Error('Folder operation failed. Your local copy is unchanged.'))
    worker.onmessage = e => e.data.error ? reject(Error(e.data.error)) : resolve(e.data)
    worker.postMessage(task)
  }).finally(()=>{signal?.removeEventListener('abort',cancel);worker.terminate()})
}
const mib = (bytes:number) => (bytes / 1048576).toFixed(1) + ' MiB'

export type ReadVersion = <T>(load:(signal:AbortSignal)=>Promise<T>)=>Promise<T>
export type OpenVersion = (snapshot:Snapshot, connection?: Grant, confirmedWorkspace?:Snapshot) => Promise<void | boolean>

export default function MirrorPanel({ backups, current, open, run, back, cloud, readVersion }: {
  readVersion:ReadVersion
  cloud?:boolean
  backups: Backups; current: Snapshot; open: OpenVersion
  run(task:()=>Promise<void>): Promise<void>; back(): void
}) {
  useSyncExternalStore(backups.subscribe,backups.getChange)
  const connected = backups.mirrorInfo()
  const preferred = connected?.provider ?? (connected?.delivery && connected.delivery !== 'invalid' ? connected.delivery.provider : undefined)
  const [provider,chooseProvider] = useState<Provider>(preferred ?? 'google')
  const service = cloud ? preferred ?? provider : undefined
  const unavailable = !folderPicker()
  const [mode, setMode] = useState<'start'|'new'|'join'|'history'>(connected ? 'history' : 'start')
  const [follow,setFollow] = useState(connected?.follow ?? cloud === true)
  const [code,setCode] = useState('')
  const [selected,choose] = useState<{ where:MirrorLocation; index:MirrorIndex }>()
  const where = selected?.where ?? connected?.where
  const index = connected?.index ?? selected?.index
  const comparison=useVersionReview(current,index)
  const heads = index?.rows.filter(r => r.head).map(r => r.id) ?? []
  const concurrent = heads.length > 1
  const currentHead = connected?.base && heads.includes(connected.base) ? connected.base : undefined
  async function scan(target: MirrorLocation) {
    const value = await readVersion(signal=>request({ mode:'list',where:target },signal))
    if (!value.index.rows.length) throw Error('No complete versions here yet. Wait for this folder to finish syncing.')
    if (service && value.delivery && value.delivery !== 'invalid' && value.delivery.provider !== service)
      throw Error('This project is linked to a different provider. Check the destination before connecting.')
    choose({where:target,index:value.index})
    setMode('history')
    setCode('')
  }
  useEffect(() => {
    if (connected) backups.refreshMirror()
  },[])

  if(comparison.panel) return comparison.panel
  return <div className="flex flex-col gap-3 leading-relaxed">
    <h3 className="font-semibold">{cloud ? 'Personal storage' : 'Synced folder'}</h3>
    {connected && <ReceiptPanel info={connected}/>}
    {service && (mode !== 'history' || connected) && <CompanionPanel provider={service} disabled={unavailable}
      showSetup={!connected?.delivery && !unavailable}
      choose={mode === 'start' || (mode === 'history' && !preferred && !!connected) ? chooseProvider : undefined}
      mode={mode} folder={where?.directory.name}/>}
    {mode === 'start' && !unavailable && <>
      {!cloud && <p>Use a folder already mirrored by your computer, such as Google Drive or Dropbox. Studio stores private versions there while open. Your computer handles delivery.</p>}
      <p className="text-zinc-400">Free space is unknown. Use your own storage within its free allowance. Wait for the folder to finish syncing before opening it elsewhere.</p>
      <button className="action primary" disabled={!current.doc.tracks.length} onClick={() => { setCode(newCode()); setMode('new') }}>Start with this project</button>
      <button className="action secondary" onClick={() => setMode('join')}>Connect an existing project</button>
    </>}
    {(mode === 'new' || mode === 'join') && <form className="flex flex-col gap-3" onSubmit={e => {
      e.preventDefault()
      void run(async () => {
        if (mode === 'new') {
          await backups.setupMirror(code,current,service,follow)
          setCode('')
          if (cloud) setMode('history')
          else back()
          return
        }
        const pick = folderPicker()
        if (!pick) throw Error('Directory access unavailable in this browser.')
        const directory = await pick.call(window,{ mode:'readwrite' })
        await scan({ directory, key:await importCode(code.trim()) })
      })
    }}>
      <p>{mode === 'new' ? 'Choose a parent folder. Studio creates an OpenStudio Sync subfolder and encrypts this project, including all original takes and trimmed audio.' :
        'Paste your original code and choose the OpenStudio Sync subfolder that your computer has finished downloading. Studio will list the available versions before you open one.'}</p>
      <p className="text-zinc-400">Only the opened project is connected. New changes save automatically. Studio keeps both versions of conflicting edits. It never removes shared files. Saving pauses at 1,152 MiB or 512 versions, or earlier if storage is full.</p>
      {mode === 'new' && <p>First copy · {mib(storageBytes(current.media))} before packaging.</p>}
      {cloud && <label>When reopening Studio
        <select className="choice" value={follow?'update':'ask'} onChange={e=>setFollow(e.target.value==='update')}>
          <option value="update">Open verified changes automatically</option>
          <option value="ask">Keep my local version</option>
        </select>
        <span className="block text-xs text-zinc-400">Only a single newer version of this project can open automatically. Local edits and recovered takes take priority. Older versions you choose stay local until you switch.</span>
      </label>}
      <label>Folder recovery code
        <textarea className="mt-2 w-full resize-none rounded border border-zinc-600 bg-zinc-950 p-2 font-mono select-text"
          autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} required
          readOnly={mode === 'new'} onChange={e => setCode(e.target.value)}/>
      </label>
      <p className="text-amber-200">Keep this code separate. It cannot be reset. Anyone with the code and folder can open and change your music.</p>
      {mode === 'new' && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" required className="size-5"/> I saved the code separately</label>}
      <button className="action primary">{mode === 'new' ? 'Choose parent folder' : 'Find versions'}</button>
    </form>}
    {mode === 'history' && where && <>
      {connected && <p className="text-xs text-zinc-400">Changes appear automatically. {connected.follow ? 'Studio can open a verified update when it next starts. Your current work stays open.' : 'Your current work stays open until you select a version.'}</p>}
      <p className="break-all text-xs text-zinc-400">{where.directory.name} · {index ? mib(index.used) + ' in this folder' : 'Checking folder…'}</p>
      <p>Studio checks each file before opening a version and connecting this device for automatic saves. Existing versions stay intact.</p>
      {connected?.pending && <p className="text-amber-200">Local edits are waiting for backup. Wait for verification or export a private copy before switching.</p>}
      {concurrent && <p className="text-sky-200">Concurrent edits kept separately. Choose a branch to continue.</p>}
      {concurrent && currentHead && index && !index.incomplete && !connected?.pending && <>
        <p className="text-xs text-zinc-300">Keep the sound and edits of the current version. Other branches stay available as earlier versions. All computers need the updated Studio and companion to read this choice.</p>
        <button className="action secondary" onClick={() => {
          if (!window.confirm('Use the current mix as the working version? This keeps all originals in history. Edits from other branches will not be combined.')) return
          void run(() => backups.resolveBranches(index.space,currentHead,() =>
            request({mode:'resolve',where,space:index.space,base:currentHead,heads})))
        }}>Use current mix for everyone</button>
      </>}
      {!!index?.incomplete && <p className="text-amber-200">{index.incomplete} incomplete or damaged versions skipped.</p>}
      <button className="action secondary" onClick={() => connected ? backups.refreshMirror() : void run(() => scan(where))}>Refresh versions</button>
      {index?.rows.map(row => <div key={row.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <button className="choice min-w-0 grow text-left"
        disabled={row.id === connected?.base || connected?.pending} onClick={() => void run(async () => {
          const {snapshot} = await readVersion(signal=>request({ mode:'open',where,space:index.space,id:row.id,
            reviewed:row.head?{project:index.project,heads}:undefined },signal))
          const provider=connected?.provider ?? service
          await open(snapshot,{...where,project:index.project,mirror:{space:index.space,base:row.id},
            copies:[],audit:[],provider,follow:!!provider && follow && row.head})
        })}>
        <span className="min-w-0">
          <span className="block truncate">{row.title}</span>
          <span className="block text-xs text-zinc-400">{row.id === connected?.base ? (connected?.pending?'Last synced':'Current') : row.head ? 'Open branch' : 'Open earlier'} · {row.id.slice(0,8)} · {mib(row.bytes)}</span>
          <span className="block text-xs text-zinc-400">{new Date(row.saved).toLocaleString()}</span>
        </span>
      </button>
        {(row.id!==connected?.base||connected?.pending)&&<button className="text-choice shrink-0" aria-label={'Compare version '+row.id.slice(0,8)+' · '+row.title}
          onClick={()=>void run(async()=>{
            const {snapshot}=await readVersion(signal=>request({mode:'open',where,space:index.space,id:row.id},signal))
            comparison.inspect(row,snapshot)
          })}>Compare</button>}
      </div>)}
    </>}
    <button className="action secondary" onClick={back}>Back</button>
  </div>
}

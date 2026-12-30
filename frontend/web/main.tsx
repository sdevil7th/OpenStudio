import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Studio } from './Studio'
import { Library, acquireWorkspace } from './library'
import { BrowserHost } from './host'
import { android } from './android'
import { JournalRecovery, saveRescue } from './JournalRecovery'
import type { JournalReader } from './journalPrefix'
import { recoveryArchive, scanRecovery, type RecoveryChoice, type RecoverySource } from './startupRecovery'

import { openEditor, runJob, serveJobs } from './androidSync'

async function scheduledSync() {
  const result=await runJob(acquireWorkspace,async signal=>(await Library.open()).flushCloud(signal))
  window.OpenStudioCloudJob?.postMessage(result)
}
type Operation='check'|'prepare'|'save'
function Recovery({source,journal}:{source:RecoverySource;journal?:JournalReader}) {
  const [recording,checkTake]=useState(false)
  const [choices,setChoices]=useState<RecoveryChoice[]>([])
  const [status,report]=useState('')
  const [busy,working]=useState<Operation>()
  const [checked,complete]=useState(false)
  const [prepared,offer]=useState<{choice:RecoveryChoice;file:Blob}>()
  const task=useRef<AbortController | undefined>(undefined)
  useEffect(()=>{
    const retire=()=>{task.current?.abort();task.current=undefined}
    window.addEventListener('pagehide',retire)
    return ()=>{retire();window.removeEventListener('pagehide',retire)}
  },[])

  async function run(operation:Operation,choice?:RecoveryChoice) {
    if(task.current) return
    const controller=task.current=new AbortController()
    const {signal}=controller
    const update=(message:string)=>{if(!signal.aborted) report(message)}
    working(operation)
    try {
      if(operation==='check') {
        offer(undefined)
        setChoices([])
        complete(false)
        const result=await scanRecovery(source,signal,update,item=>setChoices(rows=>[...rows,item]))
        signal.throwIfAborted()
        complete(true)
        update(result)
      } else if(operation==='prepare' && choice) {
        offer(undefined)
        const file=await recoveryArchive(source,choice,signal,update)
        signal.throwIfAborted()
        offer({choice,file})
        update('Verified '+(file.size/1048576).toFixed(2)+' MiB ZIP. Save it to a private location.')
      } else if(operation==='save' && prepared) {
        const name='OpenStudio-recovery-'+Date.now()+'.zip'
        await saveRescue(prepared.file,name,update)
      }
    } catch {
      if(task.current===controller) report(signal.aborted?'Cancelled. Local data is untouched.':
        operation==='save'?'Save cancelled or interrupted. Check the destination or try again.':
        'Could not verify this copy. Try another version or reload Studio.')
    } finally {
      if(task.current===controller) { task.current=undefined;working(undefined) }
    }
  }

  return <main className="studio h-full w-full overflow-y-auto" aria-labelledby="recovery-heading">
    <div className="mx-auto max-w-lg space-y-4 p-4 text-sm">
      <h1 id="recovery-heading" className="text-lg font-semibold">Unable to open the local workspace</h1>
      <p>Keep this app’s data. You can check an earlier workspace and saved versions without changing your project or pending recordings.</p>
      <p>Recovery is read-only. The editable ZIP can include private notes and original audio. Open it in another Studio workspace to check it.</p>
      <div className="flex flex-wrap gap-2">
        <button className="action secondary" disabled={!!busy} onClick={()=>location.reload()}>Reload Studio</button>
        <button className="action secondary" disabled={!!busy} onClick={()=>void run('check')}>Check local copies</button>
        {journal && <button className="action secondary" disabled={!!busy} onClick={()=>{offer(undefined);report('');checkTake(true)}}>Recover recording</button>}
      </div>
      {recording && journal && <JournalRecovery read={journal} close={()=>checkTake(false)}/>}
      <div className="sticky top-0 z-10 space-y-2 bg-neutral-900 py-2">
        <p role="status" className="text-sky-200">{status}</p>
        {busy && busy!=='save' && <button className="action secondary" onClick={()=>task.current?.abort()}>Cancel</button>}
        {prepared && <div className="space-y-2">
          <p className="truncate">Ready · <bdi>{prepared.choice.name||'Untitled session'}</bdi></p>
          <button className="action primary" disabled={!!busy} onClick={()=>void run('save')}>Save recovery ZIP</button>
        </div>}
      </div>
      {checked && !choices.length && <p>No readable earlier workspace or saved versions were found. Keep your local data and check any independent backups.</p>}
      {choices.map((item,index)=><article key={item.id??'previous'} className="space-y-2 border-t border-neutral-700 py-3">
        <p id={'copy-time-'+index} className="text-neutral-300">{item.saved?'Saved version · '+new Date(item.saved).toLocaleString():'Previous workspace'}</p>
        <h2 id={'copy-title-'+index} className="line-clamp-2 break-all font-semibold"><bdi>{item.name||'Untitled session'}</bdi></h2>
        <p>{item.tracks} {item.tracks===1?'track':'tracks'} · {(item.bytes/1048576).toFixed(2)} MiB of audio</p>
        <button aria-describedby={'copy-title-'+index+' copy-time-'+index} className="action secondary" disabled={!!busy} onClick={()=>void run('prepare',item)}>Prepare recovery ZIP</button>
      </article>)}
    </div>
  </main>
}

function EmptyTake({setAside,view}:{setAside?:()=>Promise<void>;view:()=>void}) {
  const [busy,working]=useState(false)
  const [error,report]=useState('')
  async function resume() {
    if (!setAside || busy) return
    working(true)
    try {
      await setAside()
      location.reload()
    } catch {
      report('Storage changed or could not be written. The recording journal is untouched. Reload Studio to check again.')
      working(false)
    }
  }
  return <main className="studio h-full w-full overflow-y-auto" aria-labelledby="empty-take-heading">
    <div className="mx-auto max-w-lg space-y-4 p-4 text-sm">
      <h1 id="empty-take-heading" className="text-lg font-semibold">Incomplete recording information</h1>
      <p>The recording journal has no saved audio blocks. Its take information is damaged or incomplete. Editing and sync are paused.</p>
      {setAside ? <>
        <p>You can set this information aside on this device. Your project and its audio stay intact. Reopening resumes saving and any sync you already configured.</p>
        <button className="action primary" disabled={busy} onClick={()=>void resume()}>Set aside empty take and reopen</button>
      </> : <p role="alert">Studio cannot safely read this recording information. Keep this app’s data. You can still view the project and export a separate ZIP.</p>}
      <button className="action secondary" disabled={busy} onClick={view}>View saved project only</button>
      <button className="action secondary" disabled={busy} onClick={()=>location.reload()}>Reload Studio</button>
      {error && <p role="alert">{error}</p>}
    </div>
  </main>
}

async function foreground() {
  // The static shell remains usable while scripts, the exclusive workspace
  // and IndexedDB are loading. Keep file names and account details off it.
  const phase = (label:string) => {
    const element = document.getElementById('boot-phase')
    if (element) element.textContent = label
  }
  const retry=document.getElementById('retry-open')
  if (retry) {
    retry.hidden=false
    retry.addEventListener('click',()=>location.reload(),{once:true})
  }
  const root = createRoot(document.getElementById('root')!)
  let release:(()=>void)|undefined
  let recovery:RecoverySource|undefined
  let storage:Library|undefined
  try {
    if (!window.isSecureContext) throw Error('Studio needs HTTPS or localhost to protect your recordings.')
    phase('Checking for another Studio window…')
    release = await openEditor(acquireWorkspace,android)
    window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
    phase('Opening local storage…')
    const library=storage=await Library.open(phase)
    const host = new BrowserHost(library)
    phase('Restoring the saved workspace…')
    const local=document.getElementById('open-local')
    const controller=new AbortController()
    const skip=()=>controller.abort()
    local?.addEventListener('click',skip,{once:true})
    recovery=host
    let announced=-Infinity
    const initial = await host.open({
      signal:controller.signal,
      checking:active=>{
        if(local) local.hidden=!active
        phase(active?'Checking for a newer cloud version…':'Opening the workspace…')
      },
      progress:local?(checked,total)=>{
        // Every verified part counts for timing. Limit live region announcements.
        const now=performance.now()
        if (checked!==total && now-announced<5000) return
        announced=now
        phase(checked===total?'Checking the latest version before opening…'
          :`Verifying cloud project · ${checked} of ${total} parts`)
      }:undefined,
    }).finally(()=>local?.removeEventListener('click',skip))
    recovery=undefined
    if (initial.damagedEmptyJournal) {
      root.render(<EmptyTake setAside={initial.setAside} view={()=>root.render(<Studio host={host} initial={initial}/>)}/>)
      return
    }
    root.render(<Studio host={host} initial={initial} journal={async(signal,progress)=>{
      const read=await library.recoveryJournal()
      if(!read) throw Error('No pending audio.')
      return read(signal,progress)
    }}/>)
    if (android) {
      const stop=serveJobs(()=>host.backups.requestSync())
      window.addEventListener('pagehide',stop,{once:true})
    }
  } catch (error) {
    if(recovery) {
      // Hold the existing editor lock through local inspection. Never start
      // recovery on a failed lock, insecure page or scheduled Android job.
      const journal=await storage?.recoveryJournal().catch(()=>undefined)
      root.render(<Recovery source={recovery} journal={journal}/>)
      return
    }
    release?.()
    root.render(<div role="alert" className="m-auto max-w-sm p-5">
      <h1 className="text-lg font-semibold">Unable to open the local workspace</h1>
      <p className="my-4 text-sm text-zinc-300">{String(error)}</p>
      <button className="action primary" onClick={() => location.reload()}>Reload Studio</button>
    </div>)
  }
}
if (android && window.OpenStudioCloudJob) void scheduledSync()
else void foreground()

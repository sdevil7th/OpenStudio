import { useLayoutEffect, useRef, useState } from 'react'
import { android, androidExport } from './android'
import type { JournalReader } from './journalPrefix'
import { clock } from './session'
import { recordingArchive } from './startupRecovery'

export async function saveRescue(file:Blob,name:string,update:(message:string)=>void) {
  if(android) {
    update('Choose a private location and wait for Android to finish saving…')
    await androidExport(file,name)
    update('Android saved the ZIP. Check the file before leaving.')
  } else {
    // Keep the download synchronous with its separate user gesture on Safari.
    const link=document.createElement('a')
    link.download=name
    link.href=URL.createObjectURL(file)
    document.body.appendChild(link)
    try {link.click()} finally {
      link.remove()
      window.setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    }
    update('Download requested. Check your downloads before leaving.')
  }
}

export function JournalRecovery({read,close}:{read:JournalReader;close():void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const task=useRef<AbortController|null>(null)
  const [ready,offer]=useState<Awaited<ReturnType<typeof recordingArchive>>>()
  const [status,report]=useState('')
  const [working,work]=useState<'checking'|'saving'>()
  useLayoutEffect(()=>{
    const modal=dialog.current!
    modal.showModal()
    const retire=()=>{task.current?.abort();task.current=null}
    window.addEventListener('pagehide',retire)
    return ()=>{retire();modal.close();window.removeEventListener('pagehide',retire)}
  },[])
  function dismiss() {
    if(working==='saving') return
    task.current?.abort()
    close()
  }
  async function run() {
    if(task.current) return
    const controller=task.current=new AbortController()
    const {signal}=controller
    const update=(message:string)=>{if(!signal.aborted) report(message)}
    work(ready?'saving':'checking')
    try {
      if(ready) await saveRescue(ready.file,'OpenStudio-recording-'+Date.now()+'.zip',update)
      else {
        const result=await recordingArchive(read,signal,update)
        signal.throwIfAborted()
        offer(result)
        update('Verified '+(result.file.size/1048576).toFixed(2)+' MiB ZIP. Save it to a private location.')
      }
    } catch {
      update(ready?'Save cancelled or interrupted. Check the destination or try again.':
        'No recording copy could be verified from the beginning. Keep this device’s app data and try again.')
    } finally {
      if(task.current===controller) {task.current=null;work(undefined)}
    }
  }
  return <dialog ref={dialog} className="sheet m-auto space-y-3 rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-sm text-zinc-100"
    onCancel={event=>{event.preventDefault();dismiss()}} aria-labelledby="recording-rescue-heading">
    <div className="sheet-title flex items-center justify-between gap-3">
      <h2 id="recording-rescue-heading" className="font-semibold">Recover recording</h2>
      <button className="action secondary" style={{minHeight:44}} disabled={working==='saving'} onClick={dismiss}>
        {working==='checking'?'Cancel':'Close'}
      </button>
    </div>
    <p>Check the recording from the start. We stop at the first gap, invalid block or project limit. Your workspace and saved blocks stay untouched.</p>
    <p>The separate ZIP contains private audio at time zero. It has no original project placement, input correction or effects.</p>
    {ready && <div className="space-y-2 rounded border border-neutral-700 p-3">
      <p>{clock(ready.frames)} · {ready.channels} {ready.channels===1?'channel':'channels'}</p>
      <p>{ready.blocks} of {ready.total} stored blocks recovered.</p>
      {ready.stop && <p className="text-amber-200">{
        ready.stop==='gap'?'A block is missing.':ready.stop==='limit'?'The recovery limit was reached.':'The next block is invalid.'
      } Later audio is excluded.</p>}
      {ready.speed && <p>Saved clock timing applied in {ready.speed} mode.</p>}
      {ready.channels>1 && <p>Each channel has its own aligned mono track. Only the first is unmuted.</p>}
    </div>}
    <p role="status" className="text-sky-200">{status}</p>
    <button className="action primary w-full" style={{minHeight:44}} disabled={!!working} onClick={()=>void run()}>
      {ready?'Save recording ZIP':'Check saved recording'}
    </button>
  </dialog>
}

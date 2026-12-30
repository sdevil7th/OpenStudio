import { useLayoutEffect, useRef, useState } from 'react'
import type { ArchiveRelink } from './archive'
import type { Snapshot } from './library'

interface Props {
  plan:ArchiveRelink
  cancel():void
  open(snapshot:Snapshot):Promise<void>|void
}

export function RelinkPanel({plan,cancel,open}:Props) {
  const ref=useRef<HTMLDialogElement>(null)
  const wav=useRef<HTMLInputElement>(null), zip=useRef<HTMLInputElement>(null)
  const active=useRef<AbortController|null>(null)
  const [index,setIndex]=useState(0)
  const [count,setCount]=useState(plan.count)
  const [status,report]=useState('')
  const [confirmed,confirm]=useState(false)
  const [working,setWorking]=useState<'checking'|'opening'|null>(null)
  const current=plan.needs[index]
  const chosen=plan.chosen(current.asset)
  const ready=count===plan.needs.length
  const problem=(error:unknown)=>report(error instanceof Error?error.message:'Unable to read that file.')

  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>{active.current?.abort();dialog.close()}
  },[])

  function dismiss() {
    if(working==='opening') return
    active.current?.abort()
    cancel()
  }
  async function choose(input:HTMLInputElement,asset:string|null) {
    const file=input.files?.[0]
    input.value=''
    if(!file || working || active.current) return
    const job=active.current=new AbortController()
    report('')
    confirm(false)
    setWorking('checking')
    try {
      await plan.choose(file,asset,job.signal)
      if(!job.signal.aborted) {
        setCount(plan.count)
        const next=plan.needs.findIndex(n=>!plan.chosen(n.asset))
        if(next>=0) setIndex(next)
      }
    } catch(error) {
      if(!job.signal.aborted) problem(error)
    } finally {
      active.current=null
      if(!job.signal.aborted) setWorking(null)
    }
  }
  async function finish() {
    if(working || active.current) return
    setWorking('opening')
    report('')
    try {await open(plan.recover(confirmed))}
    catch(error) {problem(error)}
    finally {setWorking(null)}
  }
  return <dialog ref={ref} className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-sm text-zinc-100"
    aria-labelledby="relink-heading" onCancel={event=>{event.preventDefault();dismiss()}}>
    <div className="sheet-title mb-3 flex items-center justify-between gap-3">
      <h2 id="relink-heading" className="font-semibold">Relink project audio</h2>
      <button className="action secondary" style={{minHeight:44}} disabled={working==='opening'} onClick={dismiss}>Cancel</button>
    </div>
    <p className="break-all font-semibold"><bdi>{plan.title}</bdi></p>
    <p className="mt-1 text-zinc-300">Keep the intact audio and open a separate copy. Your ZIP stays unchanged.</p>
    <div role="status" className="my-3">{working==='checking'?'Checking local audio…':working==='opening'?'Opening copy…':
      `${count} of ${plan.needs.length} sources relinked`}</div>
    {!ready && <button disabled={!!working} className="choice" onClick={()=>zip.current?.click()}>Find sources in another backup ZIP</button>}
    <input type="file" hidden ref={zip} accept=".zip,application/zip" aria-label="Same-project backup"
      onChange={event=>void choose(event.currentTarget,null)}/>
    <input type="file" hidden ref={wav} accept=".wav,audio/wav,audio/x-wav" aria-label="Project WAV"
      onChange={event=>void choose(event.currentTarget,current.asset)}/>
    {plan.needs.length>1 && <select className="choice" aria-label="Source to relink" value={index} disabled={!!working}
      onChange={event=>{report('');setIndex(Number(event.target.value))}}>
      {plan.needs.map((n,i)=><option key={n.asset} value={i}>
        {i+1}. {plan.chosen(n.asset)?'Ready':n.expected?'Damaged':'Missing'} · {n.track} · {n.fileName}
      </option>)}
    </select>}
    <section className="my-3 rounded border border-neutral-700 p-3">
      <p className="break-all"><bdi>{current.track}</bdi> · {current.clips} {current.clips===1?'clip':'clips'}</p>
      <p className="my-1 break-all font-mono text-xs">{current.fileName}</p>
      <p className="text-zinc-300">{current.expected?'Original checksum available. WAV size and checksum must match.':
        'Missing audio. There is no original checksum to compare.'}</p>
      {chosen?<><p className="mt-2 break-all">From <bdi>{chosen}</bdi></p>
        <button className="choice" disabled={!!working} onClick={()=>{
          plan.clear(current.asset);setCount(plan.count);confirm(false);report('')
        }}>Remove choice</button></>:<>
        <p className="mt-2 text-zinc-300">You can also use the original 48 kHz float WAV from an extracted OpenStudio ZIP.</p>
        <button disabled={!!working} className="choice" onClick={()=>wav.current?.click()}>Choose original WAV</button>
      </>}
    </section>
    {status && <p role="alert" className="my-2 break-words text-amber-200">{status}</p>}
    {ready && plan.unverified && <label className="mb-3 flex min-h-12 items-center gap-3">
      <input className="h-5 w-5 shrink-0" type="checkbox" checked={confirmed} disabled={!!working}
        onChange={event=>confirm(event.target.checked)}/>
      I trust the missing sources. Their original audio cannot be verified.
    </label>}
    <button className="action primary w-full" style={{minHeight:44}}
      disabled={!ready || !!working || plan.unverified&&!confirmed} onClick={()=>void finish()}>Open recovered copy</button>
  </dialog>
}

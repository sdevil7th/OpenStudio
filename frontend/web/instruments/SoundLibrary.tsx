import { useEffect, useState } from 'react'
import { Library, RefreshCw } from 'lucide-react'
import { localBank, named, bankLimit, type InstrumentPatch, type Bank, type Operation } from './patchLibrary'

export function SoundLibrary({patch,family,update}:{patch:InstrumentPatch;family:string;update(next:InstrumentPatch):void}) {
  const [bank,list]=useState<Bank>()
  const [name,type]=useState('')
  const [pending,confirm]=useState<'delete'|'replace'>()
  const [status,report]=useState('')
  const [busy,wait]=useState(false)
  const current=bank && named(bank,name)
  function reset() { confirm(undefined);report('') }
  async function access(action?:Operation['action']) {
    reset()
    wait(true)
    try {
      const result=await localBank(family,action && bank?{name,patch,action,expected:bank.revision}:undefined)
      list(result)
      if (action) {
        type(action==='delete'?'':name.trim())
        report(action==='delete'?'Sound removed from this device.':'Sound saved on this device.')
      }
    } catch (error) {
      report(error instanceof Error && !(error instanceof DOMException)?error.message:
        'Device storage unavailable. Use the preset file buttons above.')
    } finally { wait(false) }
  }
  useEffect(()=>{reset()},[patch])
  return <details className="os-sounds" onToggle={e=>{if(e.currentTarget.open) void access()}}>
    <summary><Library size={16}/>My sounds{bank && <span>{bank.entries.length} / {bankLimit}</span>}</summary>
    <div className="os-sounds-bank">
      <p>{family} presets stay on this device. Load into the draft and use Apply to keep it.</p>
      {bank && <>
        {bank.entries.length>0 &&
          <select aria-label="Load saved sound" value="" disabled={busy} onChange={e=>{
            const entry=named(bank,e.target.value)
            if (entry) {
              type(entry.name)
              reset()
              update(entry.patch)
              e.currentTarget.closest('details')!.open=false
            }
          }}>
            <option value="" disabled>Load saved sound…</option>
            {bank.entries.map(item=><option key={item.name} value={item.name}>{item.name}</option>)}
          </select>}
        <input aria-label="Sound name" type="text" value={name} disabled={busy} maxLength={64}
          autoComplete="off" placeholder="Sound name" onChange={e=>{reset();type(e.target.value)}}
          onKeyDown={e=>{if(e.key==='Enter') e.preventDefault()}}/>
      </>}
      <div>
        {bank && (pending?<>
          <button type="button" disabled={busy} onClick={()=>void access(pending)}>
            {pending==='delete'?'Confirm deletion':'Confirm replacement'}
          </button>
          <button type="button" onClick={reset}>Cancel</button>
        </>:current?<>
          <button type="button" disabled={busy} onClick={()=>confirm('replace')}>Replace sound</button>
          <button type="button" disabled={busy} onClick={()=>confirm('delete')}>Delete sound</button>
        </>:<button type="button" disabled={busy || !name.trim()} onClick={()=>void access('save')}>Save sound</button>)}
        <button type="button" aria-label="Reload sounds" disabled={busy} onClick={()=>void access()}>
          <RefreshCw size={16}/>
        </button>
      </div>
      {status && <p role="status">{status}</p>}
    </div>
  </details>
}

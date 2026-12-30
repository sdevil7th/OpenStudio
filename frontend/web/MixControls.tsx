import { useState } from 'react'
import { exportMixPreset, importMixPreset, mapMixPreset } from './mixExchange'
import type { MixSnapshot } from './mixSnapshots'
import { Download, Trash2 } from 'lucide-react'
import { captureMix, recallMix } from './mixSnapshots'
import type { Session } from './session'

export function MixControls({ doc, update, expanded, download }: { download?(blob:Blob,name:string):void|Promise<void>; expanded?:boolean; doc:Session; update(next:Session, reason:string):void }) {
  const [name, setName] = useState('')
  const [pending,show]=useState<MixSnapshot>()
  const [targets,assign]=useState<string[]>([])
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  async function exchange(source:File|MixSnapshot) {
    if (busy || !download) return
    wait(true)
    fail('')
    show(undefined)
    try {
      if(source instanceof File) {
        const mix=await importMixPreset(source)
        if (mix.tracks.length!==doc.tracks.length) throw Error('This preset needs exactly '+mix.tracks.length+' tracks.')
        show(mix)
        assign(mix.tracks.map(()=>''))
      } else await download(exportMixPreset(source),'OpenStudio-mix.json')
    } catch(e) {
      fail(e instanceof SyntaxError?'Invalid mixer preset.':e instanceof Error?e.message:'Could not transfer this mix.')
    } finally { wait(false) }
  }
  const list = doc.snapshots ?? []
  const full = list.length >= 8
  const duplicate = list.some(item => item.name === name.trim())
  return (
    <details open={expanded} className="my-2">
      <summary className="cursor-pointer py-3 font-medium">Mix snapshots · {list.length}/8</summary>
      <p>Recall levels, balance, mute, solo, routing, sends, channel FX, phase, automation switches and any saved mastering settings. Edits and envelope points stay in place.</p>
      {download && <fieldset disabled={busy} className="my-3 min-w-0">
        <p className="mb-2 text-sm text-zinc-400">Mixer files include the snapshot and bus names. They omit track names, local IDs, recordings and automation points.</p>
        <label>Import mixer preset
          <input className="block min-h-11 w-full min-w-0 text-sm" type="file" accept=".json" onChange={e=>{
            const file=e.currentTarget.files?.[0]
            e.currentTarget.value=''
            if (file) void exchange(file)
          }}/>
        </label>
        {pending && <>
          <p className="break-all">Review {pending.name} · replaces master and all four buses.</p>
          {pending.tracks.map((track,i)=><label key={track.id} className="my-2 block">
            Strip {i+1} · {track.muted?'Muted':Math.round(track.volume*100)+'%'} · {track.mainOff?'Main off':track.bus===undefined?'Master':'Bus '+(track.bus+1)} · {track.sends?.length??0} sends
            <select className="choice min-w-0" aria-label={'Destination for strip '+(i+1)} value={targets[i]}
              onChange={e=>assign(targets.map((id,n)=>n===i?e.currentTarget.value:id))}>
              <option value="">Select a track</option>
              {doc.tracks.map((t,n)=><option key={t.id} value={t.id}>{n+1} · {t.name}</option>)}
            </select>
          </label>)}
          <button className="choice" disabled={targets.includes('')||new Set(targets).size!==targets.length}
            onClick={()=>{
              try { update(mapMixPreset(doc,pending,targets),'import mixer preset');show(undefined) }
              catch {fail('Check the strip destinations.')}
            }}>Apply mixer preset</button>
          <button className="choice" onClick={()=>show(undefined)}>Cancel import</button>
        </>}
        {error && <p role="alert">{error}</p>}
      </fieldset>}
      <form className="flex flex-col gap-2" onSubmit={event => {
        event.preventDefault()
        if (!full && !duplicate && name.trim()) {
          update(captureMix(doc,name),'save mix snapshot')
          setName('')
        }
      }}>
        <input className="min-h-11 w-full rounded border border-zinc-600 bg-zinc-950 px-2" type="text"
          maxLength={48} aria-label="Mix snapshot name" placeholder="Snapshot name" disabled={full}
          value={name} onChange={e => setName(e.currentTarget.value.replace(/[\x00-\x1f\x7f]/g,''))}/>
        {duplicate && <p role="alert">Use another name for this mix.</p>}
        <button className="action secondary" disabled={full || duplicate || !name.trim()}>Save mix snapshot</button>
      </form>
      {list.map(row => <div key={row.name} className="flex items-center gap-2 border-b border-zinc-700">
        <button className="text-choice min-w-0 flex-1" onClick={() => update(recallMix(doc,row),'recall mix snapshot')}>
          <span className="truncate">Recall {row.name}</span>
        </button>
        {download && <button className="tool" disabled={busy} aria-label={'Export snapshot '+row.name}
          onClick={()=>void exchange(row)}><Download size={15}/></button>}
        <button className="tool" aria-label={'Delete snapshot ' + row.name}
          onClick={() => update({...doc,snapshots:list.filter(item => item!==row)},'delete mix snapshot')}><Trash2 size={15}/></button>
      </div>)}
    </details>
  )
}

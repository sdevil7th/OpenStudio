import { useEffect, useState } from 'react'
import type { Session } from './session'
import { groups } from './groups'
import { canBatch, routeBatch, type GroupAction } from './groupBatch'

interface Props {
  doc:Session
  bus:number
  live:boolean
  update(next:Session,reason:string):void
}

export function GroupBatchPanel({doc,bus,live,update}:Props) {
  const [level,setLevel]=useState(25)
  const [open,setOpen]=useState(false)
  const [action,choose]=useState<GroupAction>('main')
  const [selected,pick]=useState<{tracks:Session['tracks'];ids:string[]}>()
  useEffect(()=>{pick(undefined)},[doc.tracks,live,bus])
  const buses=groups(doc)
  const active=selected?.tracks===doc.tracks ? selected.ids : []
  const eligible=doc.tracks.filter(t=>canBatch(t,bus,action))
  const all=active.length===eligible.length
  const change=(ids:string[])=>pick({tracks:doc.tracks,ids})
  const target=action==='master'?'Master':buses[bus].name
  return <details onToggle={e=>{
    setOpen(e.currentTarget.open)
    if (!e.currentTarget.open) pick(undefined)
  }}>
    <summary className="cursor-pointer py-3 font-medium">Route multiple tracks</summary>
    {open && <fieldset disabled={live} className="min-w-0">
      <select aria-label="Routing action" value={action} onChange={e=>{
        pick(undefined)
        choose(e.currentTarget.value as GroupAction)
      }}>
        <option value="main">Route main output to group</option>
        <option value="master">Route main output to Master</option>
        <option value="post">Add post-fader sends</option>
        <option value="raw">Add pre-FX sends</option>
        <option value="pre">Add pre-fader sends</option>
        <option value="level">Set send levels</option>
        <option value="mute">Mute sends</option>
        <option value="unmute">Unmute sends</option>
        <option value="remove">Remove sends</option>
      </select>
      <p className="break-words">{live?'Stop playback to change routing.':
        action==='remove'?'Removes the selected sends to '+target+'. Send automation stays available.':
        action==='main'||action==='master'?'Enables and moves the main output to '+target+'. Existing sends stay in place.':
        action==='mute'||action==='unmute'?'Changes sends to '+target+' only. Main routing is unchanged.':
        'Sets the base send level to '+target+'. Saved send automation scales this level.'}</p>
      {(action==='level'||action==='raw'||action==='pre'||action==='post')&&<label>Send level · {level}% · {level?(20*Math.log10(level/100)).toFixed(1):'−∞'} dB
        <input aria-label="Batch send level" type="range" min="0" max="100" className="h-11 w-full" value={level}
          onChange={e=>setLevel(e.target.valueAsNumber)}/>
      </label>}
      <button className="text-choice min-h-11" disabled={!eligible.length}
        onClick={()=>change(all?[]:eligible.map(t=>t.id))}>{all&&eligible.length?'Clear selection':'Select available tracks'}</button>
      {doc.tracks.map((t,i)=>{
        const send=t.sends?.find(s=>s.bus===bus)
        return <label key={t.id} className="border-t border-neutral-700">
          <input type="checkbox" disabled={!eligible.includes(t)} checked={active.includes(t.id)}
            aria-label={'Route track '+(i+1)+' · '+t.name}
            onChange={e=>change(e.currentTarget.checked?[...active,t.id]:active.filter(id=>id!==t.id))}/>
          <div className="min-w-0 break-words py-1">{i+1} · {t.name}
            <div className="text-xs text-zinc-400">{t.mainOff?'Main off':t.bus===undefined?'Master':buses[t.bus].name}
              {send && ' · '+(send.preFx?'Pre-FX':send.pre?'Pre':'Post')+ ' '+Math.round(send.gain*100)+'%'+(send.muted?' (muted)':'')+' → '+buses[bus].name}
            </div>
          </div>
        </label>
      })}
      <button className="action primary mt-2 w-full" disabled={!active.length} onClick={()=>{
        update(routeBatch(doc,new Set(active),bus,action,level/100),'route multiple tracks')
        pick(undefined)
      }}>Apply routing · {active.length}</button>
    </fieldset>}
  </details>
}

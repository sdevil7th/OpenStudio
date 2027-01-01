import { PreviewOutput } from '../live/previewOutput'
import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import type { Snapshot } from '../library'
import { RATE, clock } from '../session'
import { fillPreview, maxPreview, startPreview, type Side } from './stemCompare'
import { addSelection, roomForSelection, stemMuteIssue, type StemReview } from '../stems'

interface Props {
  current: Snapshot
  result: StemReview
  budget?: number
  insert(next:Snapshot,id:string):Promise<void>
  dismiss():void
}

export function StemPicker({ current, result, budget, insert, dismiss }: Props) {
  const [names,choose] = useState(() => result.parts.map(p=>p.name))
  const muteIssue=stemMuteIssue(current,result)
  const [muteChoice,setMute] = useState(!muteIssue)
  const mute=muteChoice && !muteIssue
  const [side,display]=useState<Side>()
  const switchSide=useRef<((next:Side)=>void)|undefined>(undefined)
  const [start,seek] = useState(0)
  const [playing,play] = useState('')
  const [saving,lock] = useState(false)
  const [error,report] = useState('')
  const output = useRef<PreviewOutput | null>(null)
  const { source, parts, model } = result
  const count = Math.min(maxPreview, source.length)
  const room = roomForSelection(current,result,names,mute,budget)
  function release() {
    switchSide.current=undefined
    output.current?.close()
    output.current = null
  }
  function stop() { release(); play(''); display(undefined) }
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',stop)
    return () => {
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',hidden)
      release()
    }
  },[])

  async function audition(name:string) {
    stop()
    report('')
    if (playing === name) return
    let route:PreviewOutput | undefined
    try {
      route = output.current = new PreviewOutput(() => {
        if (route === output.current) {
          stop()
          report('Preview interrupted. Check your audio output and retry.')
        }
      })
      play(name)
      const compare=name==='comparison'
      const chosen = parts.filter(p=>compare || name==='selected parts' ? names.includes(p.name) : p.name===name)
      const input = name==='original'||compare
      const selected=chosen.map(p=>p.audio)
      const audio = input ? [current.media.get(source.asset)!] : selected
      const ctx = await route.resume()
      if (!ctx) return
      const active=()=>!!route?.active()
      const first=ctx.createBuffer(2,count,RATE)
      const a=await fillPreview(first,audio,start+(input?source.offset:0),active)
      if(a===undefined || !active())return
      const second=compare?ctx.createBuffer(2,count,RATE):undefined
      const b=second?await fillPreview(second,selected,start,active):1
      if(b===undefined || !active())return
      switchSide.current=startPreview(ctx,first,second,Math.max(a,b),()=>{
        if(route===output.current) stop()
      })
      if(compare)display('input')
    } catch {
      if (!route || output.current === route) {
        stop()
        report('Could not play the selected section. Your project is unchanged.')
      }
    }
  }
  async function add() {
    if (saving || room.reason) return
    stop()
    lock(true)
    report('')
    try {
      const next = await addSelection(current,result,names,mute,{budget})
      await insert(next,next.doc.tracks.at(-names.length)!.clips[0].id)
    } catch(e) {
      report(e instanceof Error ? e.message : 'Could not add these parts.')
      lock(false)
    }
  }
  function select(next:string[]) {
    if (playing==='selected parts' || playing==='comparison') stop()
    choose(next)
  }
  function preview(name:string) {
    const active = playing === name
    const Icon = active ? Square : Play
    return <button className="action secondary min-w-11" aria-label={(active ? 'Stop ' : 'Preview ') + name}
      disabled={name==='selected parts' && !names.length} onClick={() => void audition(name)}><Icon size={15}/></button>
  }
  return <fieldset aria-label="Review stems" className="min-w-0 space-y-2" disabled={saving} data-saving={saving}>
    <h3 className="font-semibold">{model === 'Local' ? 'On-device separation' : model}</h3>
    {/^deformer[ -]/i.test(model) && <p className="text-amber-200">Meta DeFormer · Noncommercial use only · CC BY-NC 4.0</p>}
    <p className="text-xs text-sky-300">Timeline {clock(source.start)} – {clock(source.start+source.length)} · {source.length} frames</p>
    <p className="text-xs text-zinc-400">Compare up to eight seconds at reduced preview volume before clip fades and mixing. Original previews the {result.dry?'dry source before rack':'selected audio'}. Insertion uses the entire selected interval.</p>
    {!muteIssue && result.original && result.original.length!==source.length && <p className="text-xs text-zinc-400">Muting splits only this interval. Audio outside it stays on the original track.</p>}
    {source.length > count && <label className="flex min-h-11 items-center gap-2">Preview from
      <input className="min-w-0 flex-1" type="range" min="0" max={source.length-count} step={1} value={start}
        onChange={e=>{ stop(); seek(e.target.valueAsNumber) }}/>
      <output className="tabular-nums">{(start/RATE).toFixed(1)} s</output>
    </label>}
    <div className="flex items-center justify-between gap-2">
      <label className="flex min-h-11 flex-1 items-center gap-2">
        <input type="checkbox" className="size-5 shrink-0" disabled={!!muteIssue} checked={mute} onChange={e=>setMute(e.target.checked)}/>
        Mute original selection
      </label>
      {preview('original')}
    </div>
    {muteIssue && <p className="text-xs text-amber-200">{muteIssue} You can still add separate parts.</p>}
    <div className="border-y border-neutral-700 py-1">
      {parts.map(({name}) => <div key={name} className="flex items-center justify-between gap-2">
        <label className="flex min-h-11 flex-1 items-center gap-2 capitalize">
          <input className="size-5" type="checkbox" checked={names.includes(name)}
            onChange={e=>select(e.target.checked ? [...names,name] : names.filter(n=>n!==name))}/>{name}
        </label>{preview(name)}
      </div>)}
    </div>
    <div className="flex gap-2">
      <button className="action secondary" onClick={()=>select(parts.map(p=>p.name))}>Select all</button>
      <button className="action secondary" onClick={()=>select([])}>Clear</button>
    </div>
    <div className="flex items-center justify-between gap-2">Selected parts together{preview('selected parts')}</div>
    <div className="space-y-2 rounded bg-neutral-950 p-2">
      <button className="action secondary w-full" disabled={!names.length} onClick={()=>void audition('comparison')}>
        {playing==='comparison'?'Stop comparison':'Compare input and selected parts'}
      </button>
      {side && <div className="flex flex-wrap gap-2">
        {(['input','parts'] as const).map(next=><button key={next} className={'action grow '+(side===next?'primary':'secondary')}
          aria-pressed={side===next} onClick={()=>{
            if(!switchSide.current || !output.current?.active())return
            switchSide.current(next)
            display(next)
          }}>{next==='input'?'A · Input':'B · Parts'}</button>)}
      </div>}
      <p className="text-xs text-zinc-400">Switch at the same point with shared gain. A plays the original excerpt before encoding. B plays only checked parts.</p>
    </div>
    <p className="text-xs text-zinc-400">{names.length} selected · {(room.bytes / 1048576).toFixed(1)} MiB · one undoable edit</p>
    {(room.reason || error) && <p role="alert" className="text-amber-200">{room.reason || error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button className="action secondary" onClick={dismiss}>Discard results</button>
      <button className="action primary" disabled={!!room.reason} onClick={()=>void add()}>{saving ? 'Saving…' : 'Add selected tracks'}</button>
    </div>
  </fieldset>
}

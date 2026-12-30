import {useLayoutEffect,useRef,useState} from 'react'
import {GripVertical} from 'lucide-react'
import {FolderEditor} from './FolderEditor'
import {useTrackReorder} from './trackReorder'
import {TRACK_LIMIT,type Track,type Session} from '../session'
import type {manageTracks} from './trackActions'

type Action=Parameters<typeof manageTracks>[2]
interface Props {
  doc:Session
  selected:string[]
  folder?:string[]
  submit(ids:string[],action:Action):Promise<void>
  keep(ids:string[]):void
  properties(track:Track):void
  close():void
}

export function TrackManager({doc,selected,submit,keep,properties,close,folder}:Props) {
  const [chosen,setChosen]=useState(()=>new Set(selected))
  const [sourceFolder,setSourceFolder]=useState(folder)
  const [position,place]=useState('')
  const slots=doc.tracks.flatMap((t,index)=>t.id===doc.desktop?.trackId?[]:
    (['before','after'] as const).map(side=>({key:side+'-'+t.id,label:(side==='before'?'Before ':'After ')+(index+1)+'. '+t.name,
      beside:{id:t.id,side,path:t.folderPath??[]}})))
  const anchorSlot=slots.find(slot=>slot.key===position)
  function select(ids:Set<string>,folder?:string[]) {
    setChosen(ids)
    setSourceFolder(folder)
  }
  const [busy,wait]=useState(false)
  const [name,rename]=useState('Audio')
  const [count,amount]=useState('1')
  const [destination,setDestination]=useState('')
  const [error,warn]=useState('')
  const alert=useRef<HTMLParagraphElement>(null)
  useLayoutEffect(()=>{if(error&&!busy)alert.current?.focus()},[error,busy])
  const editable=doc.tracks.filter(t=>t.id!==doc.desktop?.trackId)
  const picks=editable.filter(t=>chosen.has(t.id))
  const targets=doc.tracks.map((track,index)=>({track,index}))
    .filter(({track})=>track.id!==doc.desktop?.trackId&&!chosen.has(track.id))
  const anchor=targets.find(({track})=>track.id===destination)?.index??-1
  function inPlace(side:'before'|'after') {
    const start=side==='before'?anchor-picks.length:anchor+1
    return picks.every((t,i)=>doc.tracks[start+i]===t)
  }
  const free=TRACK_LIMIT-doc.tracks.length
  const clips=picks.reduce((n,t)=>n+t.clips.length,0)
  const moveSelect=useRef<HTMLSelectElement>(null)
  const requestMove=useRef(false)
  const reorder=useTrackReorder(doc,busy,run,id=>{
    requestMove.current=true
    setDestination('')
    select(new Set([id]))
  })
  useLayoutEffect(()=>{
    if(requestMove.current)moveSelect.current?.focus()
    requestMove.current=false
  },[chosen])
  async function run(action:Action,ids=picks.map(t=>t.id)) {
    if(busy) return
    if(action==='remove'&&!confirm('Remove '+picks.length+' tracks and '+clips+' clips? Undo can restore this edit.')) return
    warn('')
    wait(true)
    try {await submit(ids,action)}
    catch(e) {warn(e instanceof Error?e.message:'Could not update the selected tracks.')}
    finally{wait(false)}
  }
  const failure=error&&<p ref={alert} role="alert" tabIndex={-1} className="break-words text-amber-200">{error}</p>
  const folders=<FolderEditor key={JSON.stringify(sourceFolder)} rows={doc.tracks} picks={picks} run={run} from={sourceFolder}
    choose={(ids,path)=>{setDestination('');select(new Set(ids),path)}}/>
  return <fieldset disabled={busy} data-saving={busy} className="grid min-w-0 gap-3 text-sm">
    {sourceFolder&&failure}
    {sourceFolder&&folders}
    <details className="min-w-0" open={!editable.length||undefined}>
      <summary className="min-h-11 cursor-pointer py-3 text-sky-300">Add empty audio tracks</summary>
      <form className="grid min-w-0 gap-2" onSubmit={e=>{
        e.preventDefault()
        if(position&&!anchorSlot){warn('Choose a neighbouring track again.');return}
        void run({create:Number(count),name,beside:anchorSlot?.beside})
      }}>
        <label>Base name<input value={name} maxLength={96} onChange={e=>rename(e.target.value)}
          className="mt-1 h-11 w-full rounded bg-zinc-950 px-2"/></label>
        <label>Track count · {free} available<input type="number" min={1} max={free} value={count} required
          onChange={e=>amount(e.target.value)} className="mt-1 h-11 w-full rounded bg-zinc-950 px-2"/></label>
        {slots.length>0&&<label className="grid min-w-0">Insert tracks
          <select aria-label="Insert tracks" className="choice min-w-0 truncate" value={position} onChange={e=>place(e.target.value)}>
            <option value="">End of project · Top level</option>
            {slots.map(slot=><option key={slot.key} value={slot.key}>{slot.label}</option>)}
          </select>
        </label>}
        {anchorSlot&&<p className="wrap-anywhere text-xs text-zinc-300">Visual folder · {anchorSlot.beside.path.join(' › ')||'Top level'} · New tracks start with default audio settings.</p>}
        <button className="action primary" disabled={!free}>Create tracks</button>
      </form>
    </details>
    {!!editable.length&&<>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong role="status">{picks.length} selected · {clips} clips</strong>
        <button className="text-choice" onClick={()=>{
          setDestination('')
          select(new Set(picks.length===editable.length?[]:editable.map(t=>t.id)))
        }}>
          {picks.length===editable.length?'Clear tracks':'Select all tracks'}</button>
      </div>
      {editable.length>1&&<p className="text-xs text-zinc-300">Drag a grip to move just that row. For several tracks, select them and choose a destination below.</p>}
      <div data-reorder-list className="max-h-[40dvh] min-w-0 overflow-y-auto rounded bg-neutral-950 px-1">
        {doc.tracks.map((track,i)=> <div data-reorder-row={track.id}
          data-drop={reorder.preview?.destination===track.id?reorder.preview.move:undefined}
          className="flex items-center gap-1 border-b border-neutral-800 data-[drop=before]:shadow-[inset_0_3px_0_#71c9ff] data-[drop=after]:shadow-[inset_0_-3px_0_#71c9ff]" key={track.id}>
          {editable.length>1 && track.id!==doc.desktop?.trackId && <button type="button"
            aria-label={'Reorder track '+(i+1)+' '+track.name}
            aria-description="Move this row only. Drag, use Up or Down, or press Enter to choose a destination."
            aria-keyshortcuts="ArrowUp ArrowDown" className="flex size-11 shrink-0 touch-none cursor-grab items-center justify-center rounded text-zinc-300 active:bg-sky-900"
            {...reorder.handlers(track.id,i)}><GripVertical size={18}/></button>}
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0" checked={chosen.has(track.id)}
              aria-label={'Select track '+(i+1)+' '+track.name} disabled={track.id===doc.desktop?.trackId}
              onChange={e=>{
                const next=new Set(chosen)
                if(e.target.checked) next.add(track.id)
                else next.delete(track.id)
                if(track.id===destination) setDestination('')
                select(next)
              }}/>
            <span className="min-w-0 break-words border-l-4 pl-2" style={{borderColor:track.color}}>
              {track.folderPath&&<span className="block text-xs text-sky-200">{track.folderPath.join(' › ')}</span>}
              {i+1}. {track.name}
              <span className="block text-xs text-zinc-300">{[
                track.id===doc.desktop?.trackId?'Desktop print':track.clips.length?track.clips.length+' clips':'Empty',
                track.spacer&&'Space above',track.muted&&'Muted',track.soloed&&'Solo',track.soloSafe&&'Solo Safe',track.recordSafe&&'Record-safe'
              ].filter(Boolean).join(' · ')}</span>
            </span>
          </label>
          <button className="text-choice" onClick={()=>properties(track)} aria-label={'Edit track '+(i+1)+' '+track.name}>Edit</button>
        </div>)}
      </div>
      {!sourceFolder&&folders}
      <fieldset disabled={!picks.length} className="grid min-w-0 grid-cols-2 gap-2">
        {([['mute','Mute'],['unmute','Unmute'],['solo','Solo'],['unsolo','Clear solo'],['safe','Record-safe'],['unsafe','Allow recording'],
          ['duplicate','Duplicate'],['remove','Remove']] as const).map(([action,label])=>
          <button key={action} className={'action secondary'+(action==='remove'?' text-red-300':'')}
            disabled={action==='duplicate'&&picks.length>free} onClick={()=>void run(action)}>{label}</button>)}
      </fieldset>
      {picks.length>free&&<p>Duplicate needs {picks.length} free tracks. {free} available.</p>}
      {editable.length>1&&<fieldset disabled={!picks.length||!targets.length} className="grid min-w-0 gap-2">
        <legend className="mb-1 font-medium">Move selected tracks</legend>
        {!targets.length?<p className="text-zinc-300">Leave a track unselected to use as the destination.</p>:<>
          <select ref={moveSelect} aria-label="Destination track" className="choice min-w-0"
            value={anchor<0?'':destination} onChange={e=>setDestination(e.target.value)}>
            <option value="">Choose destination track</option>
            {targets.map(({track,index})=><option key={track.id} value={track.id}>{index+1}. {track.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            {(['before','after'] as const).map(move=><button key={move} className="action secondary"
              disabled={anchor<0||inPlace(move)} onClick={()=>void run({move,destination})}>
              Move {move}</button>)}
          </div>
        </>}
      </fieldset>}
      <button className="action primary" onClick={()=>keep(picks.map(t=>t.id))}>Keep track selection</button>
    </>}
    {!sourceFolder&&failure}
    <button className="action secondary" onClick={close}>Cancel</button>
  </fieldset>
}

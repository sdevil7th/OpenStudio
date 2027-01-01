import { useState } from 'react'
import { clock, FRAME_LIMIT, type Session } from '../session'
import { checkMoveTargets, checkPasteTargets, type Clipboard, type PasteTargets } from './selection'

interface Props {
  doc: Session
  clipboard: Clipboard
  selected: string[]
  cursor?: { targets: PasteTargets; addTrack(): void }
  moving?: boolean
  frame: number
  busy: boolean
  rippleCursor?: number
  commit: (targets: PasteTargets,at:number) => Promise<void>
  close: () => void
}

export function PastePanel({doc, clipboard, selected, cursor, moving, frame, rippleCursor, busy, commit, close}: Props) {
  const options = doc.tracks.map((track, index) => ({track, index}))
    .filter(({track}) => track.id !== doc.desktop?.trackId)
  const [targets, setTargets] = useState<PasteTargets>(() => {
    if (cursor) return cursor.targets
    const picks = options.filter(({track}) => selected.includes(track.id))
    if (picks.length === clipboard.rows.length) return picks.map(({track}) => track.id)
    return clipboard.rows.map(({track}) => options.some(t => t.track.id === track.id) ? track.id : null)
  })
  const [error, report] = useState('')
  const [atCursor,setAtCursor]=useState(false)
  const [exact,setExact]=useState<string>()
  const review=moving && rippleCursor!==undefined
  const at=review && atCursor?rippleCursor:!moving && exact!==undefined?
    (/^\d{1,10}$/.test(exact)?Number(exact):NaN):frame
  let problem = ''
  // A timed ripple changes the destination gaps. In that case the complete
  // review planner checks the final arrangement instead of the old rows.
  try { if(!moving || at===frame)(moving ? checkMoveTargets : checkPasteTargets)(doc, clipboard, at, targets) }
  catch (e) { problem = e instanceof Error ? e.message : 'Check each destination.' }

  const displayAt=Number.isSafeInteger(at) && at>=0 && at<=FRAME_LIMIT?at:frame

  async function submit() {
    if (busy || problem) return
    report('')
    try { await commit(targets,at) }
    catch (e) { report(e instanceof Error ? e.message : 'Could not save the clips.') }
  }

  return <fieldset className="grid w-full min-w-0 grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]" disabled={busy} data-saving={busy}>
    <p>{review?'Review the change before moving clips.':moving ? 'Keep timing and source tracks.' : <>Paste at <strong className="tabular-nums">{clock(displayAt)}</strong>.</>} Clips use the destination mix. New tracks copy the source mix.</p>
    {!moving && <div>
      {cursor && <p>Pointer at frame {frame}. The playhead stays put. Check each destination below.</p>}
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={exact!==undefined}
          onChange={e=>{setExact(e.target.checked?String(frame):undefined);report('')}}/>
        Set exact paste frame
      </label>
      {exact!==undefined && <label className="grid gap-1">Paste position (frames)
        <input inputMode="numeric" maxLength={10} className="choice min-w-0 w-full tabular-nums" value={exact}
          onChange={e=>{setExact(e.target.value);report('')}}/>
      </label>}
    </div>}
    {review && <div className="space-y-1 rounded border border-amber-700 p-2 text-amber-200">
      {rippleCursor!==frame && <label className="flex min-h-11 items-center gap-2">
        <input className="size-5 shrink-0" type="checkbox" checked={atCursor} onChange={e=>{setAtCursor(e.target.checked);report('')}}/>
        Start selection at playhead · {clock(rippleCursor)}
      </label>}
      <p>{at===frame?'Timing stays fixed. Only selected clips change tracks.':'Later clips follow the time change on their original tracks.'}</p>
    </div>}
    <div className={'grid min-w-0 grid-cols-1 gap-2'+(clipboard.rows.length>1?' min-[680px]:grid-cols-2':'')}>
      {clipboard.rows.map(({track}, i) => {
        const target = options.find(t => t.track.id === targets[i])?.track
        const channel = target ?? track
        const start = track.clips[0].start - clipboard.start + displayAt
        const last = track.clips.reduce((end, c) => Math.max(end, c.start + c.length), 0) - clipboard.start + displayAt
        return <div key={track.id} className="grid min-w-0 grid-cols-1 gap-1 overflow-clip rounded bg-zinc-950 p-3">
          <strong className="break-all">{i+1}. <bdi>{track.name}</bdi></strong>
          <p className="text-xs text-zinc-300 tabular-nums">{track.clips.length === 1 ? '1 clip' : track.clips.length+' clips'} · {clock(start)} – {clock(last)}</p>
          <label htmlFor={'paste-row-'+i} className="mt-1">Destination {i+1}</label>
          <select id={'paste-row-'+i} className="h-11 w-full min-w-0 max-w-full rounded bg-zinc-800 px-2" value={targets[i] === null ? 'new' : String(doc.tracks.findIndex(t=>t.id===targets[i]))}
            onChange={e=>{
              const value = e.currentTarget.value
              setTargets(targets.map((id, n) => n !== i ? id : value === 'new' ? null : doc.tracks[Number(value)].id))
              report('')
            }}>
            <option value="new">New track</option>
            {options.map(({track: t,index}) => <option key={t.id} value={index}>{index + 1} · {t.name}</option>)}
          </select>
          {target && target.name.length>14 && <p className="break-all text-xs text-sky-200"><bdi>{target.name}</bdi></p>}
          {channel.muted && <p className="text-xs text-amber-200">This channel is muted.</p>}
          {channel.layers && <p className="text-xs text-amber-200">Layers on · overlapping clips play together.</p>}
        </div>
      })}
    </div>
    {cursor && <button className="text-choice text-sky-300" onClick={cursor.addTrack}>Add track instead</button>}
    {(problem || error) && <p role="alert" className="text-amber-200">{problem || error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="action primary grow" disabled={!!problem} onClick={()=>void submit()}>{review?'Review move':moving ? 'Move clips' : 'Paste clips'}</button>
      <button className="action secondary" onClick={close}>Cancel</button>
    </div>
  </fieldset>
}

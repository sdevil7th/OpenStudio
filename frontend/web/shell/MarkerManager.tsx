import { useState } from 'react'
import { Flag, Pencil, Repeat, Trash2 } from 'lucide-react'
import { Button } from '../../src/components/ui/Button'
import { clock, end, FRAME_LIMIT, RATE, type Session } from '../session'
import { rangeSeconds, type Span } from '../stream/range'
import { changeMarker, makeMarker, MARKER_LIMIT, type Marker } from './markers'

type Opening = 'markers' | 'named-marker' | 'region'
interface Props {
  doc: Session
  frame: number
  opening: Opening
  selection?: Span
  busy: boolean
  install(next: Session): Promise<void>
  finish(): void
  jump(frame: number): void
  loop(span: Span): void
}

export function MarkerManager({ doc, frame, opening, selection, busy, install, finish, jump, loop }: Props) {
  const markers = doc.markers ?? []
  const [draft, setDraft] = useState<Marker | undefined>(() => {
    if (opening === 'named-marker') return makeMarker(doc, frame)
    if (opening === 'region' && selection) return makeMarker(doc, selection.from, selection.to)
  })
  const [error, report] = useState('')
  const [filter, setFilter] = useState('')
  const [saving, setSaving] = useState(false)
  const length = end(doc)
  const locked = busy || saving
  const atLimit = markers.length >= MARKER_LIMIT
  async function save(marker: Marker, remove = false) {
    if (locked) return
    setSaving(true)
    report('')
    try {
      await install(changeMarker(doc, marker, remove))
      if (opening === 'markers') setDraft(undefined)
      else finish()
    } catch (error) {
      report(error instanceof Error ? error.message : 'Unable to save the marker.')
    } finally { setSaving(false) }
  }
  const results = markers.filter(m => m.name.toLowerCase().includes(filter.toLowerCase()))
  return <div className="text-sm" data-saving={saving}>
    {error && <p role="alert" className="my-2 text-red-300">{error}</p>}
    {draft ? <form className="flex flex-col gap-3" key={draft.id} onSubmit={event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      const name = String(values.get('name')).trim()
      const color = String(values.get('color'))
      const from = Math.round(Number(values.get('from')) * RATE)
      const to = draft.to === undefined ? undefined : Math.round(Number(values.get('to')) * RATE)
      void save({ id: draft.id, name, color, from, ...(to !== undefined && { to }) })
    }}>
      <label className="flex flex-col gap-1">{draft.to === undefined ? 'Marker name' : 'Region name'}
        <input className="min-h-(--touch) rounded border border-neutral-700 bg-neutral-950 px-2 select-text"
          name="name" required maxLength={80} defaultValue={draft.name} autoComplete="off"/></label>
      {(['from', 'to'] as const).map(key => draft[key] !== undefined && <label key={key} className="flex items-center justify-between">
        {key === 'from' ? 'Start in seconds' : 'End in seconds'}
        <input name={key} type="number" inputMode="decimal" step="any" min="0" max={FRAME_LIMIT / RATE} required
          className="min-h-(--touch) w-32 rounded border border-neutral-700 bg-neutral-950 px-2 font-mono select-text"
          defaultValue={rangeSeconds(draft[key])}/>
      </label>)}
      <label className="flex items-center justify-between">Color
        <input name="color" type="color" defaultValue={draft.color} className="size-11"/></label>
      <div className="flex flex-wrap justify-end gap-2">
        <button className="action secondary" type="button" disabled={locked}
          onClick={() => { report(''); if (opening === 'markers') setDraft(undefined); else finish() }}>Cancel</button>
        <button className="action primary" disabled={locked}>{draft.to === undefined ? 'Save marker' : 'Save region'}</button>
      </div>
    </form> : <>
      <div className="flex flex-wrap gap-2">
        <button className="action secondary grow" disabled={locked || atLimit}
          onClick={() => setDraft(makeMarker(doc, frame))}><Flag size={16}/> New marker</button>
        <button className="action secondary grow" disabled={locked || atLimit || !length} onClick={() =>
          setDraft(makeMarker(doc, selection?.from ?? 0, selection?.to ?? length))}>New region</button>
      </div>
      <p className="my-3 text-xs text-neutral-400">Tap a name to jump. Loop requires at least 250 ms within the song. {markers.length}/{MARKER_LIMIT}</p>
      {markers.length > 0 && <input type="search" aria-label="Find marker or region" placeholder="Find a marker or region"
        className="mb-2 min-h-(--touch) w-full rounded border border-neutral-700 bg-neutral-950 px-2 select-text"
        value={filter} onChange={e => setFilter(e.target.value)}/>}
      {results.map(m => <div key={m.id} className="flex items-center gap-1 border-b border-neutral-700 py-1">
        <button className="flex min-h-(--touch) min-w-0 flex-1 flex-col items-start text-left"
          disabled={locked} aria-label={'Go to ' + m.name} onClick={() => jump(m.from)}>
          <span className="w-full truncate" style={{ color:m.color }}>{m.name}</span>
          <span className="text-xs text-neutral-400 tabular-nums">{clock(m.from)}{m.to !== undefined && ' – ' + clock(m.to)}</span>
        </button>
        {m.to !== undefined && <Button className="shell-button" size="icon-lg" variant="purple" title="Loop region"
          disabled={locked || m.to - m.from < RATE / 4 || m.to > length}
          aria-label={'Loop ' + m.name} onClick={() => loop({ from:m.from, to:m.to! })}><Repeat size={15}/></Button>}
        <Button className="shell-button" size="icon-lg" title="Edit" disabled={locked}
          aria-label={'Edit ' + m.name} onClick={() => setDraft(m)}><Pencil size={15}/></Button>
        <Button className="shell-button" size="icon-lg" title="Delete" disabled={locked}
          aria-label={'Delete ' + m.name} onClick={() => void save(m, true)}><Trash2 size={15}/></Button>
      </div>)}
    </>}
  </div>
}

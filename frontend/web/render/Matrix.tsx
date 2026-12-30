import { useState } from 'react'
import { clock, type Session } from '../session'
import { regions, stemClips, MATRIX_LIMIT, type Cell } from './plan'

// Show one region at a time. A full desktop-sized table can contain 8192
// controls. Preserve assignments when switching rows or changing format.
export function Matrix({ doc, cells, update }: { doc: Session; cells: Cell[]; update(next: Cell[]): void }) {
  const [key, choose] = useState('')
  const named = regions(doc)
  const row = named.find(r => r.id === key) ?? named[0]
  if (!row) return null
  const eligible = doc.tracks.filter(t => stemClips(doc, t, row.span).length)
  const used = new Set(cells.filter(c => c.region === row.id).map(c => c.track))
  const remaining = cells.filter(c => c.region !== row.id)
  return <fieldset className="min-w-0 rounded border border-neutral-700 p-2">
    <legend className="px-1">Region render matrix · {cells.length} selected</legend>
    <select className="h-11 w-full truncate rounded bg-neutral-800 px-2" aria-label="Matrix region"
      value={row.id} onChange={e => choose(e.target.value)}>
      {named.map((r, index) => <option key={r.id} value={r.id}>{index + 1}. {r.name} · {clock(r.span.from)}
        {' · ' + cells.filter(c => c.region === r.id).length} selected</option>)}
    </select>
    <div className="flex flex-wrap gap-2 py-2">
      <button className="action secondary" disabled={!eligible.length || remaining.length + eligible.length > MATRIX_LIMIT}
        onClick={() => update([...remaining, ...eligible.map(t => ({ track: t.id, region: row.id }))])}>All in region</button>
      <button className="action secondary" disabled={!used.size} onClick={() => update(remaining)}>Clear region</button>
    </div>
    {!eligible.length && <p className="text-zinc-400">No unmuted tracks in this region.</p>}
    {eligible.map(track => <label key={track.id} className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={used.has(track.id)} disabled={!used.has(track.id) && cells.length >= MATRIX_LIMIT}
        onChange={e => update(e.target.checked
          ? [...cells, { track: track.id, region: row.id }]
          : cells.filter(c => c.track !== track.id || c.region !== row.id))}/>
      <span className="truncate">{track.name}</span>
    </label>)}
  </fieldset>
}

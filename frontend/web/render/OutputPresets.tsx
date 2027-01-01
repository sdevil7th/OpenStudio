import { useState } from 'react'
import { changePreset, readPresets, type Presets } from './presets'
import type { OutputFormat } from './plan'

const field = 'block h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-800 px-2'
const message = (error: unknown) => error instanceof Error && !(error instanceof DOMException)
  ? error.message : 'Device storage unavailable. You can still render manually.'

export function OutputPresets({ output, apply }: { output: OutputFormat; apply(settings: OutputFormat): void }) {
  const [library, setLibrary] = useState<Presets>()
  const [name, setName] = useState('')
  const [pending, confirm] = useState<'delete' | 'replace'>()
  const [notice, report] = useState('')
  const [failed, setFailed] = useState(false)
  const current = library?.entries.find(entry => entry.name.toLowerCase() === name.trim().toLowerCase())
  function reset() { confirm(undefined); setFailed(false); report('') }
  function load() {
    reset()
    try { setLibrary(readPresets(localStorage)) }
    catch (error) { setLibrary(undefined); setFailed(true); report(message(error)) }
  }
  function change(action: 'save' | 'delete' | 'replace') {
    if (!library) return
    reset()
    try {
      setLibrary(changePreset(localStorage, library, action, name, output))
      setName(action === 'delete' ? '' : name.trim())
      report(action === 'delete' ? 'Preset removed.' : 'Preset saved on this device.')
    } catch (error) { setFailed(true); report(message(error)) }
  }
  return <details className="min-w-0 rounded border border-neutral-700 px-2"
    onToggle={e => { if (e.currentTarget.open) load() }}>
    <summary className="cursor-pointer py-3 font-medium">Output presets</summary>
    <div className="grid min-w-0 gap-2 pb-2">
      <p className="leading-5 text-zinc-400">Save format, sample rate, channels, depth, peak and dither settings on this device. Source and bounds stay unchanged.</p>
      {library && <>
        {library.entries.length > 0 && <select className={field} aria-label="Load output preset" value=""
          onChange={e => {
            const chosen = library.entries.find(p => p.name === e.target.value)
            if (chosen) { reset(); apply(chosen); setName(chosen.name); report('Applied ' + chosen.name) }
          }}>
          <option value="" disabled>Load output preset…</option>
          {library.entries.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>}
        <input className={field} type="text" maxLength={80} value={name} autoComplete="off"
          aria-label="Output preset name" placeholder="Output preset name"
          onChange={e => { reset(); setName(e.target.value) }}/>
        <div className="flex flex-wrap gap-2">
          {pending ? <>
            <button className="action secondary" onClick={() => change(pending)}>
              {pending === 'delete' ? 'Confirm deletion' : 'Confirm replacement'}
            </button>
            <button className="action secondary" onClick={reset}>Cancel</button>
          </> : current ? <>
            <button className="action secondary" onClick={() => confirm('replace')}>Replace preset</button>
            <button className="action secondary" onClick={() => confirm('delete')}>Delete preset</button>
          </> : <button className="action secondary" disabled={!name.trim()} onClick={() => change('save')}>Save preset</button>}
        </div>
      </>}
      {notice && <p role="status" className="wrap-anywhere text-zinc-300">{notice}</p>}
      {failed && <button className="action secondary" onClick={load}>Reload presets</button>}
    </div>
  </details>
}

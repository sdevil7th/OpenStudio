import { useState } from 'react'
import { editRacks, readRacks, type Racks } from './library'
import type { Preset } from './preset'

export function RackLibrary({ preset, apply }: { preset: Preset; apply(next: Preset): void }) {
  const [library, setLibrary] = useState<Racks>()
  const [name, setName] = useState('')
  const [pending, confirm] = useState<'replace' | 'delete'>()
  const [error, warn] = useState('')
  const [notice, announce] = useState('')
  const known = library?.entries.some(item => item.name.toLowerCase() === name.trim().toLowerCase())
  function clear() { announce(''); confirm(undefined); warn('') }
  function fail(reason: unknown) {
    warn(reason instanceof Error && !(reason instanceof DOMException)
      ? reason.message : 'Device storage unavailable. You can still use preset files.')
  }
  function load() {
    clear()
    try { setLibrary(readRacks(localStorage)) }
    catch (reason) { setLibrary(undefined); fail(reason) }
  }
  function change(action: 'add' | 'replace' | 'delete') {
    if (!library) return
    clear()
    try {
      setLibrary(editRacks(localStorage, library, action, name, preset))
      setName(action === 'delete' ? '' : name.trim())
      announce(action === 'delete' ? 'Removed from this device.' : 'Rack saved on this device.')
    } catch (reason) { fail(reason) }
  }
  return <details className="fx-library" onToggle={event => { if (event.currentTarget.open) load() }}>
    <summary>Saved racks on this device</summary>
    <p>Stores settings and file fingerprints. Re-link any required NAM and cabinet files before rendering.</p>
    {library && <>
      {!!library.entries.length && <select aria-label="Load saved rack" value="" onChange={event => {
        const item = library.entries.find(entry => entry.name === event.target.value)
        if (item) { clear(); setName(item.name); apply(item.preset); announce('Loaded ' + item.name) }
      }}>
        <option disabled value="">Load saved rack…</option>
        {library.entries.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select>}
      <input aria-label="Rack name" autoComplete="off" value={name} maxLength={80} placeholder="Rack name"
        onChange={event => { clear(); setName(event.target.value) }}/>
      <div className="fx-line flex-wrap">
        {pending ? <>
          <button onClick={() => change(pending)}>{pending === 'delete' ? 'Confirm deletion' : 'Confirm replacement'}</button>
          <button onClick={clear}>Cancel</button>
        </> : known ? <>
          <button onClick={() => confirm('replace')}>Replace rack</button>
          <button onClick={() => confirm('delete')}>Delete rack</button>
        </> : <button disabled={!name.trim()} onClick={() => change('add')}>Save rack on device</button>}
      </div>
    </>}
    {notice && <p aria-live="polite">{notice}</p>}
    {error && <><p role="alert">{error}</p><button onClick={load}>Reload saved racks</button></>}
  </details>
}

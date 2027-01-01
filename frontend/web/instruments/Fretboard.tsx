import { useClickPreview, type ClickPreview } from './useClickPreview'
import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { pitchName, pitches } from './pattern'
import type { FretTechnique } from './stringInput'
import './fretboard.css'

interface Sound {
  play(pitch: number, channel: number, velocity: number): void
  release(pitch: number, channel: number): void
  bend(channel: number, value: number): void
  velocity: number
}
const guitar = [64, 59, 55, 50, 45, 40]
const bassGuitar = [43, 38, 33, 28]
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max))

// Keep the requested fret, not a page number. The recorder and Play can
// fit different numbers of frets. Switching techniques must release held
// strings without also moving the player's hand back to the nut.
type Page = [number, (fret: number) => void]
const NeckPages = createContext<{ guitar: Page; bass: Page } | null>(null)

export function FretPages({ children }: { children: ReactNode }) {
  const guitar = useState(1)
  const bass = useState(1)
  return <NeckPages.Provider value={{ guitar, bass }}>{children}</NeckPages.Provider>
}

function useFretPage(bass: boolean) {
  const pages = useContext(NeckPages)
  if (!pages) throw Error('The fretboard needs an instrument editor.')
  return bass ? pages.bass : pages.guitar
}

// A held string owns its original callbacks and velocity until it is damped.
// No pitch or channel lookup depends on which button has keyboard focus.
export class StringPress {
  private wheel = 0
  private down = true
  constructor(private readonly sound: Sound, readonly channel: number, public pitch: number) {
    sound.play(pitch, channel, sound.velocity)
  }
  drag(next: number, up: number) {
    if (!this.down) return
    if (next !== this.pitch) {
      // Overlap both events so legato instruments can glide between frets.
      this.sound.play(next, this.channel, this.sound.velocity)
      this.sound.release(this.pitch, this.channel)
      this.pitch = next
    }
    // Accept a little vertical drift during slides. One row bends a whole tone.
    const travel = clamp(Math.abs(up) - 5, 39) / 39
    const value = Math.round(travel * (up < 0 ? -8192 : 8191))
    if (value !== this.wheel) {
      this.wheel = value
      this.sound.bend(this.channel, value)
      return value
    }
  }
  lift() {
    if (!this.down) return
    this.down = false
    this.sound.release(this.pitch, this.channel)
    if (this.wheel) this.sound.bend(this.channel, 0)
  }
}

type Contact = {
  press: StringPress
  row: HTMLElement
  top: number
  first: number
  width: number
  column: number
  cents?: number
  changed: number
}

type ContactId = number | 'keyboard' | 'activate'

export function Fretboard({ bass, technique, clickPreview, ...sound }: Sound & { bass: boolean; technique?: FretTechnique; clickPreview?: ClickPreview }) {
  const accessible = useClickPreview(clickPreview)
  const solo = technique === 'slide' || technique === 'hammer'
  const tuning = bass ? bassGuitar : guitar
  const neck = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLOutputElement>(null)
  const sequence = useRef(0)
  const [count, setCount] = useState(4)
  const [start, setStart] = useFretPage(bass)
  const [cursor, setCursor] = useState([0, 0])
  const first = Math.min(start, 25 - count)
  const last = first + count - 1
  const frets = [0, ...Array.from({ length: count }, (_, i) => first + i)]
  const contacts = useRef(new Map<ContactId, Contact>())
  const pitchAt = (row: number, col: number) => tuning[row] + frets[col]

  function light(row: HTMLElement, column: number, active: boolean) {
    row.children[column]?.setAttribute('data-active', String(active))
  }
  // Show the vertical offset from the current fret. At most six held
  // contacts, no re-render of the neck for each incoming pointer event.
  function showBend() {
    const meter = readout.current
    if (!meter) return
    let latest: Contact | undefined
    for (const contact of contacts.current.values()) {
      if (contact.cents !== undefined && (!latest || contact.changed > latest.changed)) latest = contact
    }
    const cents = latest?.cents ?? 0
    const text = latest ? pitchName(latest.press.pitch, false) + '\n' +
      (cents > 0 ? '+' : cents < 0 ? '−' : '') + Math.abs(cents) + '¢' : ''
    if (meter.textContent !== text) meter.textContent = text
  }
  function lift(id: ContactId) {
    const contact = contacts.current.get(id)
    if (!contact) return
    contacts.current.delete(id)
    light(contact.row, contact.column, false)
    contact.row.style.removeProperty('--lift')
    contact.press.lift()
    if (contact.cents !== undefined) showBend()
  }
  function clear() {
    accessible.end()
    for (const id of contacts.current.keys()) lift(id)
  }
  function startNote(id: ContactId, cell: HTMLButtonElement, row: number, column: number, top = 0) {
    if (id !== 'activate') accessible.end()
    const channel = row + 1
    if (contacts.current.has(id) || cell.matches(':disabled')) return
    if (solo && contacts.current.size) return
    // A second finger on a vibrating string must not steal its bend or its note-off.
    for (const contact of contacts.current.values()) if (contact.press.channel === channel) return
    const line = cell.parentElement!
    const bounds = line.children[1].getBoundingClientRect()
    const press = new StringPress(sound, channel, pitchAt(row, column))
    contacts.current.set(id, { press, row: line, top, first: bounds.left, width: bounds.width, column, changed: 0 })
    light(line, column, true)
  }
  function drag(e: React.PointerEvent) {
    const held = contacts.current.get(e.pointerId)
    if (!held || !held.width) return
    const x = e.clientX - held.first
    const old = held.column
    // A small overlap at fret wires prevents retriggering from pointer jitter.
    if (x < (old - 1) * held.width - 3 || x > old * held.width + 3) {
      held.column = clamp(Math.floor(x / held.width) + 1, count)
      if (held.column !== old) {
        light(held.row, old, false)
        light(held.row, held.column, true)
      }
    }
    const wheel = held.press.drag(pitchAt(held.press.channel - 1, held.column), solo ? 0 : held.top - e.clientY)
    if (wheel !== undefined) {
      held.row.style.setProperty('--lift', -wheel / 1024 + 'px')
      held.cents = Math.round(200 * wheel / (wheel < 0 ? 8192 : 8191))
    }
    if (held.cents !== undefined && (wheel !== undefined || old !== held.column)) {
      held.changed = ++sequence.current
      showBend()
    }
  }
  useLayoutEffect(() => {
    // Size a newly opened neck before the first key press. A delayed
    // initial ResizeObserver notification must not lift the first note.
    const measure = () => {
      const width = neck.current?.clientWidth
      if (!width) return
      setCount(Math.max(1, Math.min(12, Math.floor((width - 46) / 44))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(neck.current!)
    const hidden = () => { if (document.hidden) clear() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', clear)
    window.addEventListener('blur', clear)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('blur', clear)
      clear()
    }
  }, [])
  useLayoutEffect(() => clear, [bass, count, first])

  const shift = (by: number) => setStart(Math.max(1, Math.min(first + by, 25 - count)))
  const step = Math.max(1, count - 1)
  return <div className="os-frets" role="group" aria-label={bass ? 'Bass fretboard' : 'Guitar fretboard'}
    aria-description={'Choose a fret with the arrows. Hold Space or Enter to play. ' +
      (technique ? 'While holding, use left and right to move along the string. ' : '') +
      (solo ? 'Play one string at a time.' : 'Drag along a string to slide or vertically to bend up to two semitones.')}>
    <div className="os-fret-tools">
      <button type="button" aria-label="Lower frets" disabled={first === 1} onClick={() => shift(-step)}>
        <ChevronLeft size={18} aria-hidden/>
      </button>
      <span aria-live="polite"><span className="os-fret-word">Frets </span>{first}–{last}</span>
      <button type="button" aria-label="Higher frets" disabled={last === 24} onClick={() => shift(step)}>
        <ChevronRight size={18} aria-hidden/>
      </button>
      <small>{solo ? (technique === 'hammer' ? '↔ Hammer / pull' : '↔ Slide · Mono') : '↔ Pitch · ↕ Bend'}</small>
      {!solo && <output ref={readout} aria-label="String bend in cents" aria-live="off" className="os-fret-bend"/>}
    </div>
    <div ref={neck} className="os-fret-neck" style={{ '--frets': count } as CSSProperties}>
      <div className="os-fret-index" aria-hidden>
        {frets.map(fret => <span key={fret} className={fret && [0,3,5,7,9].includes(fret % 12) ? 'inlay' : ''}>
          {fret || 'Open'}
        </span>)}
      </div>
      {tuning.map((open, row) => <div className="os-fret-string" key={open}
        style={{ '--gauge': (bass ? 2 : 1) + row * .55 + 'px' } as CSSProperties}>
        {frets.map((fret, column) => {
          const pitch = open + fret
          const label = pitchName(pitch, false)
          return <button type="button" key={column} aria-label={`${label}, string ${row + 1}, ${fret ? 'fret ' + fret : 'open'}`}
            tabIndex={row === Math.min(cursor[0], tuning.length - 1) && column === Math.min(cursor[1], count) ? 0 : -1}
            onFocus={() => setCursor([row, column])} onBlur={e => {
              const held = contacts.current.get('keyboard')
              // The old cell blurs after keyboard travel has already moved
              // the contact. WebKit may omit relatedTarget on that blur.
              if (held && e.currentTarget === held.row.children[held.column]) lift('keyboard')
            }}
            onPointerDown={e => {
              if (e.button !== 0) return
              e.preventDefault()
              accessible.end()
              if (solo && contacts.current.size) return
              e.currentTarget.focus({ preventScroll: true })
              e.currentTarget.setPointerCapture(e.pointerId)
              startNote(e.pointerId, e.currentTarget, row, column, e.clientY)
            }}
            onPointerMove={drag} onLostPointerCapture={e => lift(e.pointerId)}
            onPointerUp={e => lift(e.pointerId)} onPointerCancel={e => lift(e.pointerId)}
            onKeyDown={e => {
              if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return
              const r = row + Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
              const c = column + Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
              if (r !== row || c !== column) {
                e.preventDefault()
                e.stopPropagation()
                const rows = neck.current!.querySelectorAll('.os-fret-string')
                const target = rows[r]?.children[c] as HTMLButtonElement | undefined
                const held = contacts.current.get('keyboard')
                if (target && technique && held && r === row) {
                  light(held.row, held.column, false)
                  held.column = c
                  light(held.row, c, true)
                  held.press.drag(pitchAt(row, c), 0)
                }
                target?.focus()
              } else if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                if (!e.repeat) startNote('keyboard', e.currentTarget, row, column)
              }
            }}
            onKeyUp={e => {
              if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); lift('keyboard') }
            }}
            onClick={e => {
              if (!e.detail && !contacts.current.has('keyboard')) {
                const key = e.currentTarget
                accessible.activate(() => startNote('activate', key, row, column), () => lift('activate'))
              }
            }}>
            <span>{fret ? pitches[pitch % 12] : label}</span>
          </button>
        })}
      </div>)}
    </div>
  </div>
}

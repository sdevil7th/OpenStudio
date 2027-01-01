import { changeVelocity } from './transform'
import { tempoAtPosition } from '../metronome/tempoMap'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  AudioWaveform, ChevronLeft, ChevronRight, Drum, Guitar, Pencil, Piano, Play, Redo2,
  Square, Trash2, Undo2, X, type LucideIcon,
} from 'lucide-react'
import { CommandManager } from '../../src/store/commands/CommandManager'
import { commonTime, noteKey, noteKeys, toggleKey, type Meter } from './grid'
import { starters } from './starters'
import { acousticPresets } from './acoustic'
import { validTempo, tempoRange, tempoHelp } from '../metronome/tempo'
import {trimGesture} from './mpe'
import type { PlayStart } from './playHandoff'
import { isStudioKit,studioKitBanks } from './studioKit'
import { patternSizes, lanes, emptyPattern, pitchName, validatePattern, voices, type Note, type Pattern, type Voice } from './pattern'
import type { ArrangementContext } from './arrange'
import { NoteTools } from './NoteTools'
import { BrowseSounds } from './BrowseSounds'
import { MidiExchange } from './MidiExchange'
import { Player } from './player'
import { PatchEditor } from './PatchEditor'
import { useStudioInput } from './studioLive'
import { StudioPlay } from './StudioPlay'
import { FretPages } from './Fretboard'
import { StudioControls } from './StudioControls'
import { KitBankSelect, Performance, Roll } from './Surfaces'
import './instruments.css'

export { validatePattern, patternFrames, type Pattern } from './pattern'

interface Props {
  onClose(): void
  save(blob: Blob, name: string): void | Promise<void>
  add(name: string, sound: Float32Array[], pattern: Pattern): Promise<void>
  context?: ArrangementContext
  meter?: Meter
  asNew?: boolean
  starter?:string
  initial?: Pattern
}
interface Prompt { message: string; label: string; accept(): void }

const icons: Record<Voice, LucideIcon> = {
  keys: Piano, pluck: Guitar, bass: AudioWaveform, drums: Drum, organ: Piano,
  lead: AudioWaveform, pad: AudioWaveform, bell: Drum,
}
const wide = '(min-width: 730px)'
const sounds = Object.entries(starters)
const quickSounds: Partial<Record<Voice,string>> = {
  keys:'Concert grand', pluck:'Steel acoustic', drums:'Acoustic kit',
  bass:'Fingerstyle bass', pad:'Velvet horizon', lead:'Analogue lead',
}
const studioSounds = sounds.filter(([,sound])=>sound.studio)

function Tempo({ value, change }: { value: number; change(value: number): void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  function commit() {
    const next = Number(draft)
    if (!validTempo(next)) setDraft(String(value))
    else if (next !== value) change(next)
  }
  return <label className="os-tempo">
    <input type="number" aria-label="Tempo" title={tempoHelp} {...tempoRange}
      value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/>
    BPM
  </label>
}

// Transient fader movement previews the value. Only a completed gesture enters history.
function Velocity({ value, mixed, change }: { value: number; mixed:boolean; change(value: number): void }) {
  const [draft, setDraft] = useState<number>()
  function commit() {
    if (draft !== undefined && (mixed || draft !== value)) change(draft)
    setDraft(undefined)
  }
  return <label className="os-velocity">Velocity
    <input type="range" min="1" max="127" aria-label="Velocity" value={draft ?? value}
      onChange={e => setDraft(Number(e.target.value))} onKeyUp={commit} onBlur={commit}
      onPointerUp={commit} onPointerCancel={() => setDraft(undefined)}/>
    <output>{draft ?? (mixed?'—':value)}</output>
  </label>
}

function bankFor(pitch?:number) {
  return pitch===undefined ? 0 : Math.max(0,studioKitBanks.findIndex(bank=>bank.pitches.includes(pitch)))
}

export default function Instruments({ starter='Concert grand',context, meter=commonTime, initial, asNew, add, onClose, save: saveFile }: Props) {
  const [startTempo]=useState(()=>context?tempoAtPosition(context.state.doc,context.frame):120)
  const [pattern, setPattern] = useState(() => initial ? validatePattern(initial) :
    validatePattern({ ...emptyPattern(), tempo:Math.max(tempoRange.min,startTempo),
      bars:starters[starter].studio?.category==='Ambient'?4:1,
      starter,voice:starters[starter].voice }))
  const original = useRef(pattern)
  const [manager] = useState(() => new CommandManager(64))
  useSyncExternalStore(fn => manager.subscribe(fn), () => manager.getRevision())
  const [player] = useState(() => new Player())
  const [count, setCount] = useState(() => matchMedia(wide).matches ? 16 : 8)
  const [padBank, showBank] = useState(()=>bankFor(pattern.notes[0]?.pitch))
  const [base, setBase] = useState(() => Math.floor((pattern.notes[0]?.pitch ?? (pattern.voice==='bass'?36:60)) / 12) * 12)
  const [cursor, seek] = useState(pattern.notes[0]?.step ?? 0)
  const [selection, select] = useState(()=>new Set<string>())
  const [multi,setMulti] = useState(false)
  const [velocity, setVelocity] = useState(96)
  const [length, setLength] = useState(pattern.starter&&starters[pattern.starter].studio?.category==='Ambient'?16:1)
  const [enter, setEnter] = useState(false)
  const [playing, play] = useState(-1)
  const [error, report] = useState(startTempo<tempoRange.min ?
    'The map is at '+startTempo+' BPM. Instrument patterns start at 20 BPM or higher.' : '')
  const [prompt, ask] = useState<Prompt>()
  const [midiActive, setMidiActive] = useState(false)
  const [tools, openTools] = useState(false)
  const [patch, showPatch] = useState(false)
  const [midi, showMidi] = useState<boolean|'take'|'frets'>(false)
  const [perform,openPlay]=useState(false)
  const [fromPlay,setFromPlay]=useState<PlayStart>()
  const [snap,setSnap]=useState(true)
  const [browse,openBrowse]=useState(false)
  const [saving, save] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const { voice, bars, notes } = pattern
  const drums = voice === 'drums'
  const acoustic=pattern.starter && acousticPresets.includes(pattern.starter)
  const studio=pattern.starter ? starters[pattern.starter].studio : undefined
  const {input:surface,loading:preparingKeys}=useStudioInput(player,pattern,!perform&&!midi&&!saving&&!browse&&!patch&&!tools&&!prompt,-1,midiActive)
  const device=studio ? studio.name+' controls' : drums?'Drum kit':acoustic?starters[pattern.starter!].family+' controls':'Basic Synth'
  const chosen = notes.filter(n=>selection.has(noteKey(n)))
  const noteCount=multi && chosen.length ? chosen.length+' selected' : notes.length+(notes.length===1?' note':' notes')
  const selected = chosen[0]
  const mixedLength=chosen.some(n=>n.length!==selected.length||n.releaseTrim!==selected.releaseTrim)
  const gatedLength=selected?.releaseTrim?Number((selected.length-selected.releaseTrim/120).toFixed(3)):undefined
  const common=meter.numerator===4 && meter.denominator===4
  const steps = bars * 16
  const first = Math.floor((playing >= 0 ? playing : cursor) / count) * count
  const active = notes.filter(n => n.step <= playing && n.step + n.length > playing).map(n => n.pitch)

  function stop() { player.stop(); play(-1) }
  function fail(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    report(error instanceof Error ? error.message : 'Could not play the instrument.')
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    const size = matchMedia(wide)
    const resize = () => setCount(size.matches ? 16 : 8)
    const hidden = () => { if (document.hidden) stop() }
    size.addEventListener('change', resize)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      size.removeEventListener('change', resize)
      document.removeEventListener('visibilitychange', hidden)
      player.dispose()
      el.close()
    }
  }, [player])

  useEffect(() => {
    const item = dialog.current?.querySelector<HTMLElement>('.os-voices [data-studio="true"], .os-voices [aria-pressed="true"]')
    const row = item?.parentElement
    if (!item || !row) return
    const left = item.getBoundingClientRect().left - row.getBoundingClientRect().left
    if (left < 0 || left+item.offsetWidth > row.clientWidth)
      row.scrollLeft += left - (row.clientWidth-item.offsetWidth)/2
  }, [voice,studio])

  function publish(next: Pattern, keys=new Set<string>(), selecting=false) {
    stop()
    report('')
    setPattern(next)
    setLength(n=>Math.min(n,next.bars*16))
    select(keys)
    setMulti(selecting)
    if (selecting) setEnter(false)
    seek(step => Math.min(step, next.bars * 16 - 1))
  }
  function edit(description: string, changes: Partial<Pattern>, targets:Note[]=[]) {
    try {
      const candidate = { ...pattern, ...changes }
      if (candidate.voice!=='drums'||candidate.rhythm===undefined) delete candidate.rhythm
      if (candidate.synth === undefined) delete candidate.synth
      if (candidate.kit === undefined) delete candidate.kit
      if (candidate.acoustic === undefined) delete candidate.acoustic
      if (candidate.studio === undefined) delete candidate.studio
      if (candidate.starter === undefined) delete candidate.starter
      if (candidate.controls === undefined) delete candidate.controls
      const next = validatePattern(candidate)
      return manager.execute({
        type: 'instrument.' + description, description, timestamp: Date.now(),
        execute: () => {
          publish(next,noteKeys(targets),targets.length>1 || (multi && targets.length>0))
          if (next.starter!==pattern.starter) showBank(bankFor(next.notes[0]?.pitch))
          else if (drums) showBank(targets.length ? bankFor(targets[0].pitch) : padBank)
        },
        undo: () => { publish(pattern,selection,multi); showBank(padBank) },
      })
    } catch (reason) { fail(reason); return false }
  }
  function chooseBank(index:number) {
    if (!multi) select(new Set())
    showBank(index)
  }
  function importPattern(next: Pattern) {
    const note = next.notes[0]
    showMidi(false)
    setFromPlay(undefined)
    manager.execute({
      type: 'instrument.midi', description: 'Import MIDI', timestamp: Date.now(),
      execute: () => { publish(next); seek(note.step); showBank(bankFor(note.pitch)); setBase(Math.max(24,Math.floor(note.pitch / 12) * 12)) },
      undo: () => { publish(pattern,selection,multi); seek(cursor); showBank(padBank); setBase(base) },
    })
  }
  function close() {
    if (saving) return
    stop()
    if (pattern === original.current) onClose()
    else ask({ message: 'Discard the unsaved pattern changes?', label: 'Discard', accept: onClose })
  }
  function choose(next: Voice, starter?:string) {
    if (next === voice && pattern.starter === starter) return
    const swap = drums !== (next === 'drums')
    if(!swap && drums && !isStudioKit(starter) && isStudioKit(pattern.starter) &&
        notes.some(n=>!lanes.includes(n.pitch))) {
      report('This kit only has the Core pads. Remove the extra hits before switching.')
      return
    }
    const apply = () => {
      // Leave room for the first swell and decay. Never resize an existing
      // clip, a custom grid or an explicitly chosen bar count.
      const ambient = starter && starters[starter].studio?.category==='Ambient'
      const expand = ambient && !initial && !notes.length && pattern===original.current && bars===1
      edit('Change instrument', { voice: next, bars:expand?4:bars, starter, synth:undefined, kit:undefined, acoustic:undefined, studio:undefined, notes: swap ? [] : notes, controls: swap ? undefined : pattern.controls })
      if (swap) seek(0)
      if (!notes.length && ambient) setLength(bars===1 && !expand ? 8 : 16)
      else if (!notes.length && studio?.category==='Ambient') setLength(1)
      if (swap || !notes.length) setBase(next === 'bass' ? 36 : 60)
    }
    if (swap && (notes.length || pattern.controls)) {
      stop()
      ask({ message: 'Switching between pads and keys clears notes and controllers. Undo restores them.', label: 'Switch', accept: apply })
    } else apply()
  }
  function changeBars(value: Pattern['bars']) {
    if (pattern.controls?.some(c=>c.step>=value*16)) {
      report('Remove controller points outside the shorter pattern first.')
      return
    }
    if (notes.some(n => n.step + n.length > value * 16)) {
      report('Remove notes outside the shorter pattern first.')
      return
    }
    edit('Change bar count', { bars: value })
  }
  function audition(pitch: number, gain = velocity) {
    void player.audition(voice, pitch, gain, pattern.starter, pattern.synth, pattern.kit, pattern.acoustic, pattern.studio).catch(fail)
  }
  function selectAll() {
    setMulti(true)
    setEnter(false)
    select(noteKeys(notes))
  }
  function remove() {
    if (selected) edit(chosen.length>1?'Remove notes':'Remove note', {notes:notes.filter(n=>!selection.has(noteKey(n)))})
  }
  function place(pitch: number, step: number, note?: Note, extend=false, gain = velocity, delay=0,monitored=false) {
    if (extend && !note && !multi) { seek(step); return }
    if (multi || extend) {
      setMulti(true)
      setEnter(false)
      seek(step)
      if (note) {
        select(prev=>toggleKey(prev,note))
        if (!selection.has(noteKey(note))) audition(note.pitch,note.velocity)
      }
      return
    }
    if (note) {
      if (note === selected) remove()
      else {
        select(noteKeys([note]))
        seek(note.step)
        audition(note.pitch, note.velocity)
      }
      return
    }
    const added = { step, pitch, ...(delay&&{delay}), velocity: gain, length: drums ? 1 : Math.min(length, steps - step) }
    if (edit('Place note', { notes: [...notes, added] },[added])) {
      seek(step)
      if (!monitored) audition(pitch, gain)
      return added
    }
  }
  function input(pitch: number, gain = velocity,monitored=false) {
    if (!enter) { if (!monitored) audition(pitch, gain); return }
    const inserted = place(pitch, cursor, undefined, false, gain,0,monitored)
    if (inserted) {
      if (!drums) setBase(Math.floor(pitch / 12) * 12)
      else showBank(bankFor(pitch))
      seek((cursor + inserted.length) % steps)
    }
  }
  function modify(update: Partial<Pick<Note,'length'|'velocity'>>) {
    if (!selected) return
    const changed = notes.map(n=>{
      if(!selection.has(noteKey(n)))return n
      const note={...(update.velocity===undefined?n:changeVelocity(n,update.velocity)),...update}
      if(update.length!==undefined)delete note.releaseTrim
      return trimGesture(note)
    })
    if (edit(chosen.length>1?'Edit notes':'Edit note',{notes:changed},chosen))
      audition(selected.pitch,update.velocity ?? selected.velocity)
  }
  async function toggle() {
    if (playing >= 0) { stop(); return }
    report('')
    play(0)
    try { await player.loop(pattern, play) }
    catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return
      stop()
      fail(reason)
    }
  }
  async function commit() {
    if (saving || !notes.length) return
    stop()
    save(true)
    report('')
    try {
      const channels = await player.renderChannels(pattern)
      await add(pattern.starter ?? voices[voice], channels, pattern)
      onClose()
    } catch (reason) { fail(reason); save(false) }
  }
  function go(step: number) { stop(); seek(step); if (!multi) select(new Set()) }

  return <FretPages><dialog ref={dialog} aria-label="Instruments" className="os-instrument"
    onCancel={e => { e.preventDefault(); if (midi) return; if (prompt) ask(undefined); else close() }}
    onKeyDown={e => {
      if (saving || prompt || tools || midi || perform || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='a' && notes.length) {
        e.preventDefault()
        e.stopPropagation()
        selectAll()
      }
      if ((e.key==='Delete' || e.key==='Backspace') && selected) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) remove()
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) manager.redo()
        else manager.undo()
      }
    }}>
    <fieldset disabled={saving || !!prompt}>
      <div className="os-title">
        <Piano size={18}/><h2>Instruments</h2>
        <button className="os-synth-button" aria-label={device} data-patched={!!(pattern.synth || pattern.kit || pattern.acoustic || pattern.studio)}
          aria-haspopup="dialog" title={device}
          onClick={() => { stop(); report(''); showPatch(true) }}>{studio||acoustic?'Tone':drums?'Kit':'Synth'}</button>
        <button className="os-midi-button" data-active={midiActive} aria-haspopup="dialog"
          title={midiActive ? 'MIDI controller connected' : 'MIDI files and controller'}
          onClick={() => { stop(); report(''); showMidi(true) }}>MIDI</button>
        <button aria-label="Undo pattern change" disabled={!manager.canUndo()} onClick={() => manager.undo()}><Undo2 size={17}/></button>
        <button aria-label="Redo pattern change" disabled={!manager.canRedo()} onClick={() => manager.redo()}><Redo2 size={17}/></button>
        <button aria-label="Close instruments" onClick={close}><X size={19}/></button>
      </div>
      <div className="os-performance-tools">
        <button aria-label="Browse instruments" onClick={()=>{stop();openBrowse(true)}}>{pattern.starter??'Find a sound'} ▾</button>
        {studio&&<button aria-label="Play instrument" className="os-open-deck" onClick={()=>{stop();openPlay(true)}}>
          {studio.family==='Clean Guitar'?<Guitar size={16}/>:<Piano size={16}/>}Play</button>}
        <button aria-label="Record performance" onClick={()=>{stop();report('');showMidi('take')}}>
          Record<span className="os-rec-long"> performance</span></button>
      </div>
      <div className="os-options">
        <div className="os-voices" role="group" aria-label="Instrument sound">
          <select className="shrink-0 max-w-36" aria-label="Starter sound" value={pattern.starter ?? ''} data-studio={!!studio}
            onChange={e => {
              const key = e.currentTarget.value
              if (key) choose(starters[key].voice,key)
              else choose(voice)
            }}>
            <option value="">{drums?'Drum kit designer':'Basic Synth designer'}</option>
            <optgroup label="Studio voices">
              {studioSounds.map(([name])=><option key={name}>{name}</option>)}
            </optgroup>
            {['Basic Synth','Piano','Clean Guitar','Drums'].map(family => <optgroup key={family} label={family}>
              {sounds.filter(([,entry]) => !entry.studio && entry.family===family)
                .map(([name]) => <option key={name}>{name}</option>)}
            </optgroup>)}
          </select>
          {(Object.keys(voices) as Voice[]).map(id => {
            const Icon = icons[id]
            return <button key={id} aria-pressed={voice===id && (!studio || quickSounds[id]===pattern.starter)}
              onClick={() => choose(id,quickSounds[id])}>
              <Icon size={16}/>{voices[id]}
            </button>
          })}
        </div>
        <div className="os-meter">
          <Tempo value={pattern.tempo} change={tempo => edit('Change tempo', { tempo })}/>
          <select aria-label={common?'Bars':'Pattern length'} value={bars} onChange={e => changeBars(Number(e.target.value) as Pattern['bars'])}>
            {patternSizes.map(n=><option key={n} value={n}>{common ? n+(n===1?' bar':' bars') : n*16+' steps'}</option>)}
          </select>
          <div className="os-page">
            <button aria-label="Previous steps" disabled={!first} onClick={() => go(first - count)}><ChevronLeft size={16}/></button>
            <span>{first + 1}–{first + count}</span>
            <button aria-label="Next steps" disabled={first + count === steps} onClick={() => go(first + count)}><ChevronRight size={16}/></button>
          </div>
        </div>
      </div>
      <Roll padBank={padBank} snap={snap} toggleSnap={()=>setSnap(!snap)} {...{ pattern, base, count, first, playing, cursor, selection, multi, meter, audition, place, seek: go }}/>
      <div className="os-note">
        <span aria-live="polite">{chosen.length>1 ? '×'+chosen.length : selected ? pitchName(selected.pitch, drums) : multi?'×0':'New'}</span>
        <Velocity key={[...selection].join(',')} mixed={chosen.some(n=>n.velocity!==selected.velocity)}
          value={selected?.velocity ?? velocity} change={next => {
          setVelocity(next)
          modify({ velocity: next })
        }}/>
        {!drums && <select aria-label="Note length" value={mixedLength?'':gatedLength??selected?.length??length}
          onChange={e => {
            const next = Number(e.target.value)
            setLength(next)
            modify({ length: next })
          }}>
          {mixedLength && <option value="" disabled>Mixed</option>}
          {!mixedLength&&gatedLength!==undefined&&<option value={gatedLength} disabled>{gatedLength} steps</option>}
          {Array.from({ length: steps }, (_, i) => i + 1).map(n => <option key={n} value={n}>
            {n} {n === 1 ? 'step' : 'steps'}
          </option>)}
        </select>}
        <button aria-label={chosen.length>1?'Delete selected notes':'Delete selected note'} disabled={!selected}
          onClick={remove}><Trash2 size={16}/></button>
      </div>
      <div className="os-entry">
        {drums&&studio&&<KitBankSelect index={padBank} choose={chooseBank} notes={notes}/>}
        {!drums && <div className="os-octave">
          <button aria-label="Octave down" disabled={base <= 24} onClick={() => { if (!multi) select(new Set()); setBase(base - 12) }}>−</button>
          <span>{pitchName(base, false)}</span>
          <button aria-label="Octave up" disabled={base >= 84} onClick={() => { if (!multi) select(new Set()); setBase(base + 12) }}>+</button>
        </div>}
        {multi ? <button aria-label={selection.size===notes.length?'Clear selection':'Select all notes'}
          onClick={()=>selection.size===notes.length ? select(new Set()) : selectAll()}>
          {selection.size===notes.length?'Clear':'All'}
        </button> : !(drums&&studio) && <>
          <span className="os-hint">{enter ? 'Enter notes at step ' + (cursor + 1) : 'Tap the grid to place notes'}</span>
          <span className="os-short-hint">{enter ? 'Step ' + (cursor + 1) : 'Tap grid'}</span>
        </>}
        <button aria-pressed={multi} aria-label="Select notes" disabled={!notes.length}
          onClick={()=>{
            if (multi) select(new Set())
            setMulti(!multi)
            setEnter(false)
          }}>Select</button>
        <button aria-pressed={enter} onClick={()=>{
          if (multi) { setMulti(false); select(new Set()) }
          setEnter(!enter)
        }}>Step input</button>
      </div>
      {studio && (preparingKeys || !surface) && !perform && !midi && !saving && !browse && !patch && !tools && !prompt &&
        <small className="os-monitor-status" data-warming={preparingKeys} role="status">{preparingKeys?'Preparing sound… Hold a key.':'Short previews only. Open Play to retry.'}</small>}
      <Performance drums={drums} kit={pattern.kit} fullKit={!!studio} padBank={padBank} base={base} active={active}
        play={pitch=>input(pitch,velocity,surface?.send(Uint8Array.of(144,pitch,velocity),performance.now(),true))}
        release={pitch=>surface?.send(Uint8Array.of(128,pitch,0),performance.now(),false)}/>
      <div className="os-commit">
        <button aria-label={playing >= 0 ? 'Stop pattern' : 'Play pattern'} disabled={!notes.length}
          onClick={() => void toggle()}>
          {playing >= 0 ? <Square size={15}/> : <Play size={16}/>}{playing >= 0 ? 'Stop' : 'Loop'}
        </button>
        <button className="os-note-count" aria-label="Edit notes" aria-description={noteCount} disabled={!notes.length}
          onClick={() => { stop(); openTools(true) }}>
          <b><Pencil size={13} aria-hidden/> Edit</b>
          <span>{noteCount}</span>
        </button>
        <button className="primary" disabled={!notes.length} onClick={() => void commit()}>
          {saving ? 'Rendering…' : initial && !asNew ? 'Update track' : 'Add track'}
        </button>
      </div>
    </fieldset>
    {perform&&studio&&<StudioPlay {...{padBank,chooseBank}} sound={studio} pattern={pattern} player={player}
      change={name=>choose(starters[name].voice,name)} close={()=>openPlay(false)}
      record={start=>{openPlay(false);setFromPlay(start);showMidi(start.frets?'frets':'take')}}/>}
    {patch && studio && <StudioControls starter={studio.name} pattern={pattern} pitch={selected?.pitch ?? (drums?36:base)}
      player={player} close={()=>showPatch(false)} apply={settings=>{
        if (edit('Apply '+device,{studio:settings},chosen)) showPatch(false)
      }}/>}
    {patch && !studio && <PatchEditor pattern={pattern} pitch={selected?.pitch ?? (drums?36:base)} player={player}
      save={saveFile} close={()=>showPatch(false)} apply={next=>{
        const unchanged=pattern.starter===next.starter &&
          JSON.stringify(pattern.synth ?? pattern.kit ?? pattern.acoustic)===JSON.stringify(next.synth ?? next.kit ?? next.acoustic)
        if (unchanged || edit('Apply '+device,next,chosen)) {
          if (!notes.length) setBase(next.voice==='bass' ? 36 : 60)
          showPatch(false)
        }
      }}/>}
    {tools && <NoteTools pattern={pattern} chosen={chosen} meter={meter} close={() => openTools(false)}
      apply={({next,focus,changed}) => {
        if (edit('Transform notes', {notes:next.notes,rhythm:next.rhythm},changed)) {
          seek(focus.step)
          if (!drums) setBase(Math.floor(focus.pitch / 12) * 12)
          else showBank(bankFor(focus.pitch))
          openTools(false)
        }
      }}/>}
    {browse && <BrowseSounds current={pattern.starter} choose={name=>{stop();openBrowse(false);choose(starters[name].voice,name)}}
      close={()=>{stop();openBrowse(false)}} preview={name=>{
        const sound=starters[name]
        stop()
        const pitch=sound.voice==='drums'||sound.voice==='bass'?36:sound.studio?.role==='guitar'?52:60
        return player.audition(sound.voice,pitch,88,name,undefined,undefined,undefined,
          name===pattern.starter ? pattern.studio : undefined,'browse')
      }}/>}
    <MidiExchange {...{padBank,chooseBank}} startControls={fromPlay?.controls} startPad={fromPlay?.pad} startHat={fromPlay?.hat} context={context} complete={onClose} open={!!midi} direct={midi==='take'||midi==='frets'} startFrets={midi==='frets'} snap={snap} pattern={pattern} save={saveFile} replace={importPattern} close={()=>{showMidi(false);setFromPlay(undefined)}}
      player={player} monitor={surface} octave={fromPlay?.octave??base} startVelocity={fromPlay?.velocity} startTechnique={fromPlay?.technique} preview={audition} connected={midiActive}
      applyMpe={notes=>{
        if(edit('Edit per-note expression',{notes},chosen)) showMidi(false)
      }}
      applyControls={points=>{
        if (edit('Edit MIDI controllers',{controls:points.length ? points : undefined},chosen)) showMidi(false)
      }}
      disabled={perform || saving || !!prompt || tools || patch || browse} prepare={() => player.prepareInput()} note={input} enter={enter} onActive={setMidiActive}/>
    {error && !prompt && <div className="os-warning" role="alert">{error}
      <button aria-label="Dismiss instrument message" onClick={() => report('')}><X size={16}/></button>
    </div>}
    {prompt && <div className="os-question" role="alertdialog" aria-label={prompt.message}>
      <p>{prompt.message}</p>
      <button autoFocus onClick={() => ask(undefined)}>Cancel</button>
      <button className="primary" onClick={() => { ask(undefined); prompt.accept() }}>{prompt.label}</button>
    </div>}
  </dialog></FretPages>
}

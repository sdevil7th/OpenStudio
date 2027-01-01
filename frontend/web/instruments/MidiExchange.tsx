import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { Download, FolderOpen, X } from 'lucide-react'
import { excerptFor, midiPattern, readForImport, writeMidi, type Excerpt, type MidiSong } from './midi'
import {usesMembers} from './mpe'
import type {ImportMode} from './zoneImport'
import { SequencePane } from './SequencePane'
import { MidiOriginals } from './MidiOriginals'
import type { ArrangementContext } from './arrange'
import { Controller } from './Controller.tsx'
import type { StudioInput } from './studioLive'
import type { Player } from './player'
import { TakeRecorder, type Receiver } from './TakeRecorder'
import type { FretTechnique } from './stringInput'
import {ExpressionEditor} from './ExpressionEditor'
import type { PlayingControls } from './playHandoff'
import type { PadPosition } from '../../src/components/builtin/StudioMotionPad'
import { ControlEditor } from './ControlEditor'
import { assignEntry, mapFile, readMap, rememberTrigger, triggerDetails, type Library, type Assignments, type MapReview } from './keyswitchMap'
import { guitarSwitches, initialSwitch, prepareSwitches, type Keyswitch } from './keyswitch'
import { pitchName, patternSizes, type Control, voices, type Pattern, type Voice } from './pattern'

interface Props {
  context?: ArrangementContext
  complete(): void
  open: boolean
  direct:boolean
  startFrets?:boolean
  startTechnique?:FretTechnique
  startVelocity?:number
  startHat?:number
  startPad?:PadPosition
  startControls?:PlayingControls
  padBank?:number
  chooseBank?(bank:number):void
  snap:boolean
  disabled: boolean
  enter: boolean
  prepare(): Promise<void>
  player:Player
  monitor?:StudioInput
  onActive(value: boolean): void
  note(pitch: number, velocity: number, monitored?:boolean): void
  preview(pitch:number,velocity:number):void
  connected:boolean
  octave:number
  applyMpe(notes:Pattern['notes']):void
  applyControls(points:Control[]):void
  pattern: Pattern
  save(blob: Blob, name: string): void | Promise<void>
  replace(pattern: Pattern): void
  close(): void
}

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : 'Cannot open or save that MIDI file.'
}

function previewFile(song: MidiSong, excerpt: Excerpt) {
  try { return { ...midiPattern(song, excerpt), error: '' } }
  catch (reason) { return { pattern: undefined, error: message(reason) } }
}

export function MidiExchange({ context, complete, direct, startFrets, startTechnique, startVelocity, startHat, startPad, startControls, padBank, chooseBank, snap, pattern, save, replace, close, open, disabled, preview, connected, octave, applyControls, applyMpe, player, monitor, ...controller }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [file,setFile]=useState<File>()
  const [mode,setMode]=useState<ImportMode>('auto')
  const [song, setSong] = useState<MidiSong>()
  const [excerpt, setExcerpt] = useState<Excerpt>()
  const receiver=useRef<Receiver|null>(null)
  const [members,allMembers]=useState(false)
  const [panel,show]=useState<'take'|'controls'|'mpe'|'switches'>()
  const [arranging, arrange] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const next = song && !song.meter && excerpt ? previewFile(song, excerpt) : undefined
  const draft = next?.pattern
  const undo = pattern.notes.length > 0
  useEffect(() => {
    const node = dialog.current!
    if (open) {if(direct)show('take');node.showModal()}
    else {
      arrange(false)
      setFile(undefined)
      setMode('auto')
      show(undefined)
      setSong(undefined)
      setExcerpt(undefined)
      report('')
    }
    return () => node.close()
  }, [open,direct])

  async function read(file:File,interpret:ImportMode='auto') {
    setFile(file)
    setMode(interpret)
    setBusy(true)
    setSong(undefined)
    report('')
    try {
      const {song:midi,file:original} = await readForImport(file,interpret)
      setFile(original)
      setSong(midi)
      setExcerpt(excerptFor(midi, 0))
    } catch (reason) { report(message(reason)) }
    finally { setBusy(false) }
  }
  async function download(switches?: readonly Keyswitch[]) {
    setBusy(true)
    report('')
    try {
      const suffix=switches?.some(s=>s.type==='cc'||s.type==='program')?'-articulations':switches?.length?'-keyswitch':''
      await save(writeMidi(pattern,switches), 'OpenStudio-' + voices[pattern.voice] + suffix + '.mid')
      close()
    } catch (reason) { report(message(reason)) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} aria-label="MIDI" className="os-midi" onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.stopPropagation(); e.preventDefault(); if (!busy) close() }}>
    {arranging && context && <SequencePane initialQuantize={excerpt?.quantize} context={context} pattern={pattern} song={song}
      back={() => arrange(false)} close={close} complete={complete} lock={setBusy}/>}
    {panel==='switches' && <SwitchExport {...{pattern,busy,error}} close={()=>{report('');show(undefined)}} save={download} file={save} lock={setBusy}/>}
    {open && panel==='take' && <TakeRecorder {...{startHat,startPad,startControls,padBank,chooseBank}} startFrets={startFrets} startTechnique={startTechnique} startVelocity={startVelocity} player={player} context={context} snap={snap} members={allMembers} pattern={pattern} close={()=>direct?close():show(undefined)}
      apply={replace} {...{receiver,preview,connected,octave}}/>}
    {panel==='mpe' && <ExpressionEditor initial={pattern.notes} close={()=>show(undefined)} apply={applyMpe}/>}
    {panel==='controls' && <ControlEditor pattern={pattern} close={()=>show(undefined)} apply={applyControls}/>}
    <fieldset disabled={busy} hidden={arranging || !!panel}>
      <div className="os-title">
        <h2>MIDI</h2>
        <button aria-label="Close MIDI" onClick={close}><X size={18}/></button>
      </div>
      <input ref={input} hidden type="file" accept=".mid,.midi,audio/midi,audio/x-midi" aria-label="MIDI file"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void read(file)
        }}/>
      {!song && <>
        <button className="choice" onClick={()=>show('take')}>Record MIDI take</button>
        {(pattern.voice!=='drums'||pattern.starter==='Acoustic kit'||pattern.controls?.length) && <button className="choice" onClick={()=>show('controls')}>Edit controllers</button>}
        {pattern.voice!=='drums'&&pattern.notes.length>0&&<button className="choice" onClick={()=>show('mpe')}>Per-note expression · MPE</button>}
      </>}
      <button className="choice" onClick={() => input.current?.click()}>
        <FolderOpen size={17}/>{song ? 'Choose another file' : 'Import MIDI'}
      </button>
      {open && !arranging && !panel && <MidiOriginals key={mode} {...{song,file,save}} lock={setBusy}/>}
      {!song && <>
        <p>{context ? 'Import a song with one meter and tempo changes, or ' : 'Choose '}one 4/4 excerpt of up to eight bars. Use a format 0 or 1 file up to 1 MiB.</p>
        {context && undo && <button className="choice" onClick={() => arrange(true)}>Repeat on timeline</button>}
        <button className="choice" disabled={!undo} onClick={() => void download()}>
          <Download size={17}/>Export MIDI
        </button>
        <p>{undo ? 'Save the current notes and tempo as a .mid file.' : 'Add notes to export this pattern.'}</p>
        {undo&&pattern.voice!=='drums'&&(pattern.notes.some(usesMembers)
          ? <p>Keyswitch export requires a pattern without MPE members.</p>
          : <><button className="choice" onClick={()=>{report('');show('switches')}}>Keyswitch MIDI export</button>
            <p>Reusable maps, controller and program changes on channel 1.</p></>)}
      </>}
      {file && <>
        <label>Interpret channels
          <select aria-label="Interpret MIDI channels" value={mode}
            onChange={e=>void read(file,e.target.value as ImportMode)}>
            <option value="auto">Auto · detect MPE zones</option>
            <option value="standard">Standard MIDI</option>
            <option value="lower">MPE · Lower zone</option>
            <option value="upper">MPE · Upper zone</option>
          </select>
        </label>
        {song?.parts.some(part=>part.zone)
          ? <p>Per-note bend, pressure and slide follow the notes. {song.parts.some(p=>p.layer) && <>Overlapping notes at the same pitch use separate layers. {context?'Import the song to keep all layers.':'Choose a layer for this excerpt.'}</>} Gestures snap to 1/64 notes.</p>
          : <p>Auto follows MPE membership changes between released notes. Use lower (manager 1) or upper (manager 16) for files without zone setup. Export uses a fixed lower zone.</p>}
      </>}
      {song && excerpt && <>
        {song.sustain!==undefined && <>
          <label className="os-seq-confirm"><input type="checkbox" checked={song.sustain}
            onChange={e=>setSong({...song,sustain:e.currentTarget.checked})}/>Use sustain pedal</label>
          <p>Extend pitched notes until pedal release or the next strike. Applies to the song and excerpt.</p>
        </>}
        {song.performance && <>
          <label className="os-seq-confirm"><input type="checkbox" checked={!!song.useControls}
            onChange={e=>setSong({...song,useControls:e.currentTarget.checked})}/>Import bend and expression</label>
          <p>Channel bend, pressure, modulation, expression, colour and pedals keep the last value per step. Acoustic kit keeps hi-hat CC4. Pitched voices ignore it. Polyphonic pressure follows each key. Bend and Slide use MPE.</p>
        </>}
        {context && <button className="choice" onClick={() => arrange(true)}>Import song · {song.bars} {song.bars === 1 ? 'bar' : 'bars'}</button>}
        {song.meter ? <p>{song.meter.numerator}/{song.meter.denominator} · {song.meters?.length ? song.meters.length+' meter changes · ' : ''}{context ? 'Choose Import song to preserve this meter in an empty project.' : 'Use New instrument → MIDI → Import song to add this file.'} Single excerpts use 4/4.</p> : <>
        {context && <p>Or select a single excerpt to edit here.</p>}
        <label>Track and channel
          <select value={excerpt.index} onChange={e => setExcerpt(excerptFor(song, Number(e.target.value)))}>
            {song.parts.map((part, i) => <option key={i} value={i}>
              Track {part.track} · {part.zone?'MPE '+part.zone:'Ch '+part.channel}{part.port?' · Port '+part.port:''}{part.layer?' · Layer '+part.layer:''} {part.name && '· ' + part.name} · {part.notes.length} notes
            </option>)}
          </select>
        </label>
        <div className="os-midi-options">
          <label>First bar
            <input type="number" inputMode="numeric" min={1} max={song.bars} value={excerpt.first || ''}
              onChange={e => setExcerpt({ ...excerpt, first: Number(e.target.value) })}/>
          </label>
          <label>Bars
            <select value={excerpt.bars} onChange={e => setExcerpt({ ...excerpt, bars: Number(e.target.value) as Pattern['bars'] })}>
              {patternSizes.map(n=><option key={n}>{n}</option>)}
            </select>
          </label>
          <label>Sound
            <select value={excerpt.voice} onChange={e => setExcerpt({ ...excerpt, voice: e.target.value as Voice })}>
              {Object.entries(voices).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        </div>
        {excerpt.voice==='drums'&&<label className="os-seq-confirm">
          <input type="checkbox" checked={excerpt.quantize!==false}
            onChange={e=>setExcerpt({...excerpt,quantize:e.currentTarget.checked})}/>Snap drum hits to 1/16
        </label>}
        <p>{song.bars} {song.bars === 1 ? 'bar' : 'bars'} available. {excerpt.voice==='drums'
          ? 'Flams and rolls keep their spacing. Turn off snap to keep the first hit off the grid.'
          : 'Notes snap to 1/16.'} Other controllers stay in the file.</p>
        {draft && <div className="os-midi-summary" role="status">
          <strong>{draft.notes.length} {draft.notes.length === 1 ? 'note' : 'notes'} · {draft.tempo} BPM{next.tempoRounded && ' (rounded)'}</strong>
          {draft.notes.some(n=>n.roll)&&<p>Includes {draft.notes.reduce((sum,n)=>sum+(n.roll?.length??0),0)} extra drum strikes. Choose Edit notes to adjust each hit.</p>}
          {!!next.adjusted && <p>Timing or length adjusted for {next.adjusted} {next.adjusted === 1 ? 'note' : 'notes'}.</p>}
          {undo && <p>This replaces the current pattern. Undo restores it.</p>}
        </div>}
        </>}
      </>}
      {!error && context && next?.error && <p>Excerpt unavailable. {next.error} Try Import song to include changes.</p>}
      {(error || !context && next?.error) && <p role="alert">{error || next?.error}</p>}
      {busy && <p role="status">Working…</p>}
      {song && !song.meter && <button className="primary" disabled={!draft} onClick={() => draft && replace(draft)}>
        {undo ? 'Replace pattern' : 'Use pattern'}
      </button>}
    </fieldset>
    <div hidden={!!song || arranging || !!panel}>
      <Controller {...controller} starter={pattern.starter} monitor={monitor} kit={pattern.kit} allMembers={panel==='take'&&members} voice={pattern.voice} disabled={disabled || (open && panel!=='take')}
        capture={panel==='take' ? (data,time)=>receiver.current?.(data,time) : undefined}/>
    </div>
  </dialog>
}

// Export-only staging. Never add trigger notes to the live pattern or port.
function SwitchExport({pattern,close,save,busy,error,file,lock}:{pattern:Pattern;close():void;busy:boolean;error:string;
  file:Props['save'];lock(busy:boolean):void
  save(switches:readonly Keyswitch[]):Promise<void>}) {
  const [index,select]=useState(0)
  const [draft,setDraft]=useState<Assignments>(()=>new Map())
  const [map,setMap]=useState<Library>(()=>({id:crypto.randomUUID(),name:'My articulations',entries:[]}))
  const [entry,pick]=useState(0)
  const [preview,review]=useState<MapReview>()
  const [reading,read]=useState(false)
  const [issue,warn]=useState('')
  const [notice,report]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  const generation=useRef(0)
  const origin=useRef(pattern)
  const stale=origin.current!==pattern
  useLayoutEffect(()=>()=>{generation.current++},[])
  const definition=map.entries[entry]
  async function inspect(input:File){
    const id=++generation.current
    read(true);warn('');report('')
    try{
      const checked=await readMap(input,pattern)
      if(id===generation.current)review(checked)
    }catch(e){if(id===generation.current)warn(message(e))}
    finally{if(id===generation.current)read(false)}
  }
  async function exportMap(){
    lock(true);warn('');report('')
    try{
      await file(mapFile(pattern,map,draft),'OpenStudio-articulations.json')
      report('Map prepared with '+draft.size+' assignments.')
    }catch(e){warn(message(e))}
    finally{lock(false)}
  }
  function apply(loaded:MapReview,assignments?:Assignments){
    setMap(loaded.map);pick(0)
    if(assignments){
      setDraft(assignments)
      select(Math.min(...assignments.keys()))
    }
    review(undefined)
    report(assignments?'Map and assignments loaded.':'Definitions loaded. Existing assignments kept.')
  }
  const current=draft.get(index)
  const next=Array.from(draft.values())
  const selected=pattern.notes[index]
  const mixed=next.some(s=>s.type==='cc'||s.type==='program')
  const kind=current?.type??'keyswitch'
  function update(value?:Keyswitch){
    report('');warn('')
    const changed=new Map(draft)
    if(value)changed.set(index,value)
    else changed.delete(index)
    setDraft(changed)
  }
  let problem=''
  try{prepareSwitches(pattern,next)}catch(e){problem=message(e)}
  function field(key:'number'|'value'|'leadMs'|'durationMs',name:string,min:number,max:number){
    if(!current)return null
    return <label>{name}
      <input type="number" inputMode="numeric" min={min} max={max} step={1}
        value={Number.isFinite(current[key])?current[key]:''}
        onChange={e=>update({...current,[key]:e.currentTarget.valueAsNumber})}/>
    </label>
  }
  const textField='mt-1 block min-h-11 w-full min-w-0 bg-neutral-950 px-2'
  if(stale)return <fieldset><p role="alert">This pattern changed. Reopen the map to review the new notes.</p>
    <button className="choice" onClick={close}>Close map</button></fieldset>
  if(reading)return <fieldset><p role="status">Reading map…</p>
    <button className="choice" onClick={()=>{generation.current++;read(false)}}>Cancel map read</button></fieldset>
  if(preview)return <fieldset>
    <div className="os-title"><h2>Review map</h2><button onClick={()=>review(undefined)}>Cancel</button></div>
    <p className="break-all"><bdi>{preview.map.name}</bdi> · {preview.map.entries.length} definitions · {preview.count} assignments</p>
    <p>Loading replaces your definitions. Loading assignments also replaces this draft’s switches. Confirm the keys and commands before exporting.</p>
    <ol className="max-h-48 overflow-y-auto break-all text-xs">
      {preview.map.entries.map((item,i)=><li key={item.id}>{i+1}. <bdi>{item.name}</bdi> · {triggerDetails(item)}</li>)}
    </ol>
    {preview.reason&&<p role="alert">{preview.reason}</p>}
    {preview.draft&&<>
      <p>Tempo, bars, assigned pitches and start times match. Check the target notes.</p>
      <ol className="max-h-36 overflow-y-auto break-all text-xs">
        {[...preview.draft].map(([i,t])=><li key={i}>Step {t.step+1} · {pitchName(t.pitch,false)} · {triggerDetails(t)}</li>)}
      </ol>
      <button className="primary" onClick={()=>apply(preview,preview.draft)}>Load map and assignments</button>
    </>}
    <button className="choice" onClick={()=>apply(preview)}>Load definitions only</button>
  </fieldset>
  return <fieldset disabled={busy}>
    <div className="os-title"><h2>Articulations</h2><button onClick={close}>Cancel</button></div>
    <p>Export only. Match your instrument’s map on channel 1. A switch can affect an entire chord and later notes. Other instruments or MIDI import may play it as a note.</p>
    <button className="choice" onClick={()=>picker.current?.click()}>Open articulation map</button>
    <input ref={picker} type="file" hidden accept=".json,application/json" aria-label="Articulation map file" onChange={e=>{
      const selected=e.currentTarget.files?.[0]
      e.currentTarget.value=''
      if(selected)void inspect(selected)
    }}/>
    <label>Target note
      <select value={index} onChange={e=>select(Number(e.target.value))}>
        {pattern.notes.map((n,i)=>{
          const mark=draft.get(i)
          return <option key={i} value={i}>Step {n.step+1} · {pitchName(n.pitch,false)}{mark?' · '+(mark.type==='cc'?'CC':mark.type==='program'?'program ':'key ')+(Number.isFinite(mark.number)?mark.number:'?'):''}</option>
        })}
      </select>
    </label>
    {definition&&<>
      <label>Saved articulation
        <select className="truncate" value={entry} onChange={e=>pick(Number(e.target.value))}>
          {map.entries.map((item,i)=><option key={item.id} value={i}>{i+1} · {item.name}</option>)}
        </select>
      </label>
      <p className="break-all"><bdi>{definition.name}</bdi> · {triggerDetails(definition)}</p>
      <button className="choice" disabled={!current&&draft.size>=64} onClick={()=>update(assignEntry(definition,selected))}>
        {current?'Replace this switch':'Assign to this note'}
      </button>
      <button className="choice" onClick={()=>{
        if(!confirm('Remove this definition? Copies already assigned to notes will still be saved.'))return
        setMap({...map,entries:map.entries.filter((_,i)=>i!==entry)});pick(0);report('')
      }}>Remove definition</button>
    </>}
    <label className="os-seq-confirm">
      <input type="checkbox" checked={!!current} disabled={!selected||!current&&draft.size>=64}
        onChange={e=>update(e.target.checked?initialSwitch(pattern,index):undefined)}/>
      Include switch on this note
    </label>
    {current&&<>
      <label>Trigger type
        <select value={kind} onChange={e=>{
          const type=e.target.value
          if(type==='keyswitch')update(initialSwitch(pattern,index))
          else update({...current,type:type==='program'?'program':'cc',name:'',number:type==='program'?0:1,
            value:type==='program'?0:100,durationMs:10})
        }}>
          <option value="keyswitch">Keyswitch</option><option value="cc">Control change</option>
          <option value="program">Program change</option>
        </select>
      </label>
      {kind==='keyswitch'?<label>Guitar articulation
        <select value={guitarSwitches[current.number-24]?current.number:''}
          onChange={e=>update({...current,number:e.target.value?Number(e.target.value):NaN})}>
          <option value="">Custom key</option>
          {guitarSwitches.map((name,i)=><option key={name} value={i+24}>{name} · key {i+24}</option>)}
        </select>
      </label>:<p>{kind==='cc'?'CC 0–119, excluding hold pedals and controllers used by this pattern lane.':'Program 0–127, after the pattern’s initial program.'} Changes persist until reset by the receiver or another event.</p>}
      <div className="grid grid-cols-2 gap-2">
        {field('number',kind==='keyswitch'?'Switch key':kind==='cc'?'CC number':'Program number',0,kind==='cc'?119:127)}
        {kind!=='program'&&field('value',kind==='cc'?'CC value':'Switch velocity',kind==='cc'?0:1,127)}
        {field('leadMs','Lead time (ms)',0,500)}
        {kind==='keyswitch'&&field('durationMs','Duration (ms)',10,200)}
      </div>
      <label>Articulation name
        <input className={textField} maxLength={80} placeholder="Automatic" value={current.name??''}
          onChange={e=>update({...current,name:e.target.value})}/>
      </label>
      <button className="choice" onClick={()=>{
        report('');warn('')
        try{
          const saved=rememberTrigger(map,current)
          setMap(saved.map);pick(saved.map.entries.findIndex(item=>item.id===saved.id))
          report('Available in Saved articulation. Export the map to keep it.')
        }catch(e){warn(message(e))}
      }}>Remember this trigger</button>
    </>}
    <p role="status">{draft.size} of 64 switches · This list clears when you leave. Your pattern stays unchanged.</p>
    <label>Map name
      <input className={textField} maxLength={80} value={map.name} onChange={e=>{
        setMap({...map,name:e.target.value});report('');warn('')
      }}/>
    </label>
    <p>Save a JSON file with named definitions, assigned variations, tempo, bars and target note positions. No audio. The map is separate from your project.</p>
    <button className="choice" disabled={!!problem||!draft.size&&!map.entries.length} onClick={()=>void exportMap()}>Save map and assignments</button>
    {issue&&<p role="alert">{issue}</p>}
    {notice&&<p aria-live="polite">{notice}</p>}
    {(problem||error)&&<p role="alert">{problem||error}</p>}
    <button className="primary" disabled={!draft.size||!!problem} onClick={()=>void save(next)}>{busy?'Preparing…':mixed?'Export articulation MIDI':'Export keyswitch MIDI'}</button>
  </fieldset>
}

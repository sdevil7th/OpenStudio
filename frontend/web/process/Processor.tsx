import { ClipComparison } from './compareAudio'
import { useEffect, useRef, useState } from 'react'
import { AudioWaveform, Guitar, Play, SlidersHorizontal, Square, X } from 'lucide-react'
import { clock, RATE, type Clip, type Sound } from '../session'
import type { Snapshot } from '../library'
import { Slider } from './Slider'
import { AmpPanel, PitchPanel, RackPanel } from './Controls'
import { drySound, printRack, restoreDry } from './editable'
import { readPreset, type Preset } from './preset'
import { usePitchDraft } from './usePitchDraft'
import { changesPitch, type PitchRecipe } from './pitchRecipe'
import { snapTargets } from './targets'
import { rackDefaults, type Rack } from './rack'
import { devices } from './devices'
import { enabledInsert, initialChain, isDefault, removeDevices, setBypass, setDevice, visibleInserts } from './chain'
import { InsertList } from './InsertList'
import {QuickRacks,useRackMacro} from './QuickRacks'
import { RackLibrary } from './RackLibrary'
import { savedFile,SavedAmpMismatch,type LocalAmp } from './ampStorage'
import { CaptureLibrary } from './CaptureLibrary'
import { checkCapture,type AmpPeak } from './nam'
import type { Reply, Request } from './render.worker'
import './process.css'

interface Props {
  name: string
  sound: Sound
  startPitch?:boolean
  onClose(): void
  apply(name: string, sound: Sound): Promise<void>
  snapshot?: Snapshot
  clip?: Clip
  install?(next: Snapshot): Promise<void>
  download?(blob: Blob, name: string): void | Promise<void>
}
const tabs = [
  ['rack', 'FX rack', SlidersHorizontal],
  ['pitch', 'Pitch', AudioWaveform],
  ['nam', 'NAM', Guitar],
] as const
type Page = typeof tabs[number][0]
type Capture = Extract<Reply, { kind: 'capture' }> & {file?:File}
type Result = Extract<Reply, { kind: 'result' }>

function AmpLevels({peaks}:{peaks:AmpPeak[]}) {
  return <section aria-label="NAM render levels" className="mb-3 min-w-0 rounded bg-neutral-950 p-2 text-xs">
    <h3 className="font-semibold">NAM · Rendered sample peaks</h3>
    <p>After input drive and output trim, before the rack blend and final peak protection.</p>
    <div className="mt-2 grid grid-cols-2 gap-2">
      {peaks.map((channel,i)=>(['input','output'] as const).map(port=>{
        const value=channel[port]
        const label=(peaks.length===1?'Mono':i?'Right':'Left')+' '+port
        const text=value?(20*Math.log10(value)).toFixed(1)+' dBFS':'Silent'
        return <div key={label} className="min-w-0">
          <div className="flex flex-wrap justify-between gap-x-1">
            <span>{label}</span><span className={value>1?'text-amber-300':'text-sky-200'}>{text}</span>
          </div>
          <meter className="block h-3 w-full" aria-label={label} aria-valuetext={text}
            min={0} max={1} high={.95} optimum={0} value={Math.min(1,value)}/>
        </div>
      }))}
    </div>
    {peaks.some(p=>p.input>1||p.output>1)&&<p className="text-amber-300">Above 0 dBFS. Check drive and trim before applying.</p>}
  </section>
}

export default function Processor({ name, sound, startPitch, onClose, apply, snapshot, clip, install: commit, download }: Props) {
  const initial = clip?.processing?.preset
  const saved = clip?.processing?.pitch
  const [original, setOriginal] = useState<Sound | undefined>(initial ? undefined : sound)
  const [expectedAmp, expectAmp] = useState(initial?.amp?.hash)
  const [expectedIR, expectIR] = useState(initial?.cabinet?.hash)
  const [cab, setCab] = useState<Extract<Reply, { kind:'cabinet' }>>()
  const [mix, setMix] = useState(initial?.cabinet?.mix ?? 100)
  const dialog = useRef<HTMLDialogElement>(null)
  const worker = useRef<Worker | null>(null)
  const player = useRef<ClipComparison | null>(null)
  const [hearPresets,listen]=useState(false)
  const [playing, setPlaying] = useState<Sound | null>(null)
  const [page, setPage] = useState<Page>(startPitch?'pitch':initial?.amp || initial?.cabinet ? 'nam' : saved ? 'pitch' : 'rack')
  const [chain, setChain] = useState(initial?.chain ?? initialChain(initial?.rack ?? {}))
  const [blend,setBlend]=useState(initial?.blend??100)
  const [rack, setRack] = useState<Rack>(initial?.rack ?? rackDefaults)
  const [capture, setCapture] = useState<Capture>()
  const [drive, setDrive] = useState(initial?.amp?.drive ?? 0), [trim, setTrim] = useState(initial?.amp?.trim ?? -6)
  const draft=usePitchDraft(saved,clip?.offset??0,sound[0].length,snapshot?.doc.key)
  const {notes,selected,through,strength,root,scale}=draft.state
  const [repeat,setRepeat]=useState(false)
  const [result, setResult] = useState<Result>()
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  const [renderMs, elapsed] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const element = dialog.current!
    const interrupt = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', interrupt)
    element.showModal()
    return () => {
      document.removeEventListener('visibilitychange', interrupt)
      worker.current?.terminate()
      worker.current=null
      player.current?.close()
      player.current = null
      element.close()
    }
  }, [])

  useEffect(() => {
    let active = true
    if (snapshot && clip?.processing) {
      void drySound(snapshot,clip).then(data => { if (active) setOriginal(data) })
        .catch(() => { if (active) setError('Could not read the dry source. The print is unchanged.') })
    }
    return () => { active = false }
  }, [snapshot,clip])

  function stop() {
    player.current?.close()
    player.current = null
    setPlaying(null)
  }

  async function preview(data: Sound) {
    if (playing === data) { stop(); return }
    if (player.current?.switchTo(data)) { setPlaying(data); return }
    stop()
    setError('')
    let compare:ClipComparison|undefined
    const fail=()=>{
      if(player.current!==compare && compare) return
      stop()
      setError('Audio preview stopped. Check the selected output and try again.')
    }
    try {
      compare=player.current=new ClipComparison(fail)
      const loop=repeat && page==='pitch' && !!notes?.length
      const start=loop ? Math.max(0,notes![selected].start-RATE/10) : 0
      const end=loop ? Math.min(data[0].length,notes![through].stop+RATE/10) : data[0].length
      const other=data===original ? result?.sound : data===result?.sound ? original : undefined
      const ok=await compare.begin(data,other,start,end,loop,()=>{if(player.current===compare) stop()})
      if(ok && player.current===compare) setPlaying(data)
    } catch { fail() }
  }

  function invalidate() {
    stop()
    setResult(undefined)
    setError('')
  }

  function cancel() {
    worker.current?.terminate()
    worker.current = null
    setBusy('')
  }

  function run(request: Extract<Request, { sound: Sound }> | { kind: 'load' | 'ir'; file: File|LocalAmp }, follow?:ClipComparison) {
    if (worker.current || saving) return
    if(follow){setResult(undefined);setError('')}
    else invalidate()
    setBusy(request.kind === 'analyze' ? 'Analyzing pitch…' : 'file' in request ? 'Checking file…' : 'Rendering…')
    function fail() { if(follow)stop();cancel(); setError('Processing failed. Your original clip is unchanged.') }
    try {
      const started = performance.now()
      const thread = worker.current = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
      thread.onerror = thread.onmessageerror = () => { if (thread === worker.current) fail() }
      let loadedFile:File|undefined
      thread.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (thread !== worker.current) return
        if (data.kind === 'progress') { setBusy('Rendering NAM · ' + data.progress + '%'); return }
        cancel()
        if (data.kind === 'error') {if(follow)stop();setError(data.message)}
        else if (data.kind === 'capture') {
          setCapture({...data,file:loadedFile})
          expectAmp(data.hash)
        }
        else if (data.kind === 'cabinet') { setCab(data); expectIR(data.hash) }
        else if (data.kind === 'notes') { draft.edit({notes:data.notes,selected:0,through:0}) }
        else {
          elapsed(Math.round(performance.now() - started))
          setResult(data)
          if(follow && player.current===follow && original){
            try{
              if(follow.replaceWet(original,data.sound)) setPlaying(data.sound)
              else stop()
            }catch{stop();setError('The render is ready. Restart preview to hear it.')}
          }
        }
      }
      // Only the selected span can travel to the worker. Do not detach shared
      // project buffers or copy an entire take behind a trimmed subarray.
      if ('sound' in request) {
        const copy = request.sound.map(channel => channel.slice())
        thread.postMessage({ ...request, sound: copy }, copy.map(plane => plane.buffer))
      } else {
        // A file-backed Blob can lose its read grant across a WebKit worker
        // boundary. Read at most 1 MiB asynchronously, parse only in the worker.
        const { file } = request
        if (request.kind === 'load') checkCapture(file)
        else if (!file.size || file.size > 1048576) throw Error('Choose a PCM WAV up to 1 MiB.')
        const local=file instanceof File ? undefined : file
        const expected = request.kind === 'load' ? expectedAmp ?? local?.hash : expectedIR
        const sourceFile=file instanceof File ? Promise.resolve(file) : savedFile(file)
        void sourceFile.then(async source=>{
          if(worker.current!==thread)return
          loadedFile=source
          const bytes=await source.arrayBuffer()
          if (worker.current === thread)
            thread.postMessage({ kind:request.kind, name:file.name, bytes, expected }, [bytes])
        }).catch(error => {
          if (worker.current === thread) {
            cancel()
            setError(error instanceof SavedAmpMismatch?error.message:local?'Cannot read this copy. Forget it and load the original .nam again.':'Cannot read the selected file from this location.')
          }
        })
      }
    } catch (e) {
      fail()
      if ('file' in request && e instanceof Error) setError(e.message)
    }
  }

  const standard = initialChain(rack)
  const visible = visibleInserts(chain, !!expectedAmp, !!expectedIR)
  const ampOn = enabledInsert(chain, 'amp')
  const irOn = enabledInsert(chain, 'cabinet')
  const missing = !!((ampOn && expectedAmp && !capture) || (irOn && expectedIR && !cab))
  const preset: Preset = {
    version:1, rack, ...(blend!==100&&{blend}), ...(!isDefault(chain,standard) && { chain }),
    ...(expectedAmp && { amp:{ hash:expectedAmp, drive, trim } }),
    ...(expectedIR && { cabinet:{ hash:expectedIR, mix } }),
  }
  const macro=useRackMacro(preset,next=>{
    invalidate()
    setRack(next.rack)
    setBlend(next.blend??100)
    setChain(next.chain??initialChain(next.rack))
    if(next.amp){setDrive(next.amp.drive);setTrim(next.amp.trim)}
    if(next.cabinet)setMix(next.cabinet.mix)
  })
  const pitch:PitchRecipe|undefined = notes?.length ? {
    version:1, frames:sound[0].length, notes, strength, root, scale,
  } : undefined
  function render() {
    if (original && !missing) run({ kind:'rack', sound:original, blend, rack, chain, pitch,
      amp:ampOn && capture ? { profile:capture.profile, weights:capture.weights, drive, trim } : undefined,
      cabinet:irOn && cab ? { ir:cab.ir, mix } : undefined,
    })
  }

  function loadPreset(next: Preset) {
    const sequence=next.chain ?? initialChain(next.rack)
    setChain(sequence)
    if(hearPresets && page==='rack' && !saving && player.current && playing && original &&
      (playing===original||playing===result?.sound) && !next.amp && !next.cabinet)
      run({kind:'rack',sound:original,blend:next.blend??100,rack:next.rack,chain:sequence,pitch},player.current)
    else invalidate()
    setRack(next.rack)
    setBlend(next.blend??100)
    setDrive(next.amp?.drive ?? 0)
    setTrim(next.amp?.trim ?? -6)
    setMix(next.cabinet?.mix ?? 100)
    expectAmp(next.amp?.hash)
    expectIR(next.cabinet?.hash)
    if (capture?.hash !== next.amp?.hash) setCapture(undefined)
    if (cab?.hash !== next.cabinet?.hash) setCab(undefined)
    setPage(next.amp || next.cabinet ? 'nam' : 'rack')
  }

  async function presetFile(file?: File) {
    if (!download || worker.current || saving) return
    setSaving(true)
    setError('')
    try {
      if (!file) {
        await download(new Blob([JSON.stringify(readPreset(preset))],{ type:'application/json' }), 'OpenStudio-rack.json')
        return
      }
      if (!file.size || file.size > 8192) throw Error('Choose an OpenStudio preset up to 8 KiB.')
      const value = JSON.parse(await file.text())
      if (value && Number.isInteger(value.version) && value.version!==1)
        throw Error('This editor reads version 1 rack files. The current rack is unchanged.')
      loadPreset(readPreset(value))
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Invalid preset file.' : e instanceof Error ? e.message : 'Could not open the preset.')
    } finally { setSaving(false) }
  }

  async function undoRack() {
    if (!commit || !snapshot || !clip || saving) return
    stop()
    setSaving(true)
    try { await commit(restoreDry(snapshot,clip)); onClose() }
    catch (e) { setSaving(false); setError(e instanceof Error ? e.message : 'Could not restore the dry source.') }
  }

  async function install() {
    if (saving || !result) return
    stop()
    setSaving(true)
    try {
      const suffix = page === 'rack' ? 'FX' : page === 'pitch' ? 'Pitch' : 'NAM'
      if (snapshot && clip && commit)
        await commit(printRack(snapshot, clip, result.sound, preset, pitch))
      else await apply(name.slice(0, 64) + ' · ' + suffix, result.sound)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not apply this render.')
      setSaving(false)
    }
  }

  const hasRack = expectedAmp || (expectedIR && mix) || rack.bass || rack.mid || rack.treble || rack.output ||
    (rack.threshold && rack.ratio !== 1) || rack.delay || rack.room || devices.some(key => rack[key])
  const canRender = !!(original && !missing && (pitch && (saved || strength && notes?.some(changesPitch)) ||
    page!=='pitch' && (hasRack || saved && !pitch)))
  const locked = !!busy || saving
  const status = error || busy || (saving ? 'Applying…' :
    result ? (result.reduction ? 'Rendered · peak protection ' + result.reduction.toFixed(1) + ' dB' : 'Ready to apply') :
    missing ? 'Re-link the saved files under NAM, bypass them or remove their links.' :
    page === 'rack' && !canRender ? 'Adjust an effect to render.' : 'Offline · 48 kHz')
  const IconDry = playing === original ? Square : Play
  const IconWet = playing === result?.sound ? Square : Play
  return <dialog ref={dialog} className="fx-dialog" aria-label="Clip processing"
    onKeyDown={e=>{
      if (page!=='pitch' || !(e.metaKey || e.ctrlKey) || e.altKey || !['z','y'].includes(e.key.toLowerCase())) return
      e.preventDefault()
      e.stopPropagation()
      if (!locked) { invalidate(); draft.travel(e.shiftKey || e.key.toLowerCase()==='y') }
    }}
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}>
    <div className="fx-heading">
      <div><h2>Clip processing</h2><p>{name} · {clock(sound[0].length)}{result && ' · ' + renderMs + ' ms offline'}</p></div>
      <button aria-label="Close processing" disabled={saving} onClick={onClose}><X size={20} /></button>
    </div>
    <div className="fx-tabs">{tabs.map(([id, title, Icon]) =>
      <button key={id} aria-pressed={id === page} disabled={locked} onClick={() => {
        if (page !== id) { invalidate(); setPage(id) }
      }}><Icon size={16} /> {title}</button>)}</div>
    <div className="fx-body" key={page}><fieldset className="min-w-0" disabled={locked}>
      {page !== 'pitch' && download && <div className="fx-line flex-wrap">
        <button onClick={() => void presetFile()}>Save preset</button>
        <label className="fx-load">Load preset
          <input type="file" accept=".json" aria-label="Load rack preset" onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void presetFile(file)
          }}/>
        </label>
        {initial && <button onClick={() => preview(sound)} aria-pressed={playing === sound}>Listen to print</button>}
      </div>}
      {page==='rack'&&<label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={hearPresets}
        onChange={e=>listen(e.target.checked)}/> Hear rack presets during playback</label>}
      {page==='rack'&&<QuickRacks draft={{preset,capture,cab}} apply={next=>{
        loadPreset(next.preset)
        setCapture(next.capture)
        setCab(next.cab)
      }}/>}
      {page!=='pitch'&&macro}
      {page!=='pitch'&&<Slider name="Rack blend" min={0} max={100} value={blend} unit="%" update={v=>{invalidate();setBlend(v)}}/>}
      {page !== 'pitch' && <RackLibrary preset={preset} apply={loadPreset}/>}
      {initial && <div className="fx-line">
        <p>Edits render from the saved dry source. Restore dry removes the rack and pitch edits.</p>
        <button onClick={undoRack}>Restore dry</button>
      </div>}
      {result?.ampPeaks&&<AmpLevels peaks={result.ampPeaks}/>}
      {page !== 'pitch' && <InsertList chain={chain} initial={standard} visible={visible} change={next => { invalidate(); setChain(next) }}/>}
      {page === 'rack' && <RackPanel rack={rack} chain={chain} visible={visible} mono={sound.length===1}
        update={next => { invalidate(); setRack(next) }}
        device={(key,add) => {
          invalidate()
          const next = setDevice(rack,chain,key,add)
          setRack(next.rack)
          setChain(next.chain)
        }}
        reset={() => {
          invalidate()
          setRack(rackDefaults)
          setBlend(100)
          setChain(removeDevices(chain))
        }} />}
      {pitch && page!=='pitch' && <div className="fx-line flex-wrap">
        <p>Pitch edits run before the rack. Use Pitch to review them.</p>
        <button onClick={()=>{
          if (!window.confirm('Remove the note edits from this draft? Apply the rack to save the change.')) return
          invalidate()
          draft.edit({notes:null,selected:0,through:0})
        }}>Remove pitch edits</button>
      </div>}
      {page === 'pitch' && !original && <p>Reading the original audio…</p>}
      {page==='pitch' && original && <div {...draft.gestures}>
        <div className="fx-line flex-wrap">
          <button disabled={!draft.history.canUndo()} onClick={()=>{invalidate();draft.travel(false)}}>Undo pitch</button>
          <button disabled={!draft.history.canRedo()} onClick={()=>{invalidate();draft.travel(true)}}>Redo pitch</button>
          {!!notes?.length && <button aria-pressed={repeat} onClick={()=>{stop();setRepeat(!repeat)}}>Loop phrase</button>}
        </div>
        <PitchPanel notes={notes} frames={sound[0].length} selected={selected}
        root={root} scale={scale} changeRoot={root=>{invalidate();draft.edit({root})}} changeScale={scale=>{invalidate();draft.edit({scale})}}
        through={through} extend={end=>{stop();draft.range(selected,end)}}
        edit={(updated,index)=>{
          invalidate()
          draft.edit({notes:updated,selected:index,through:updated.length!==notes?.length ? index : through})
        }}
        snap={all => {
          if (!notes) return
          try { const next = snapTargets(notes, root, scale, all ? undefined : selected); invalidate(); draft.edit({notes:next}) }
          catch { setError('The detected pitch is outside the supported range.') }
        }}
        strength={strength} analyze={() => run({ kind: 'analyze', sound:original })} select={(first,last)=>{stop();draft.range(first,last)}}
        changeStrength={strength => { invalidate(); draft.edit({strength}) }}
        tune={value => { invalidate(); draft.edit({notes:notes!.map((n, i) => i === selected ? { ...n, target: value, bypass:false } : n)}) }} />
      </div>}
      {page === 'nam' && <>
        {expectedAmp && <div className="fx-line">
          <p>{capture ? 'Linked amp' : 'Re-link amp'} · {expectedAmp.slice(0,12)}
            {capture && (capture.profile==='LSTM3' ? ' · LSTM 1×3' : ' · A1 WaveNet')}</p>
          <button onClick={() => { invalidate(); setChain(setBypass(chain, 'amp', false)); expectAmp(undefined); setCapture(undefined) }}>Remove amp</button>
        </div>}
        <CaptureLibrary active={capture} expected={expectedAmp} load={file=>run({kind:'load',file})}/>
        <AmpPanel name={capture?.name} load={file => run({ kind: 'load', file })}
        drive={drive} trim={trim} changeDrive={v => { invalidate(); setDrive(v) }}
        changeTrim={v => { invalidate(); setTrim(v) }} />
        <section className="fx-empty">
          <h3>Cabinet impulse response</h3>
          <p>Mono or stereo PCM WAV · up to 500 ms and 1 MiB. Mono clips use the left impulse. The tail ends at the clip boundary.</p>
          {expectedIR && <p>{cab ? 'Linked cabinet' : 'Re-link cabinet'} · {expectedIR.slice(0,12)}</p>}
          {cab && <strong>{cab.name}</strong>}
          <div className="fx-line flex-wrap">
            <label className="fx-load">Choose cabinet
              <input type="file" accept=".wav,audio/wav" aria-label="Choose cabinet WAV" onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) run({ kind:'ir', file })
              }}/>
            </label>
            {expectedIR && <button onClick={() => { invalidate(); setChain(setBypass(chain, 'cabinet', false)); expectIR(undefined); setCab(undefined) }}>Remove cabinet</button>}
          </div>
          <p>Presets and projects include file fingerprints. The original NAM and impulse files stay on this device.</p>
        </section>
        <Slider name="Cabinet mix" value={mix} min={0} max={100} unit="%" update={v => { invalidate(); setMix(v) }}/>
      </>}
    </fieldset></div>
    <div className="fx-footer">
      <p role="status" className={error ? 'fx-error' : ''}>{status}
        {!error && result?.limiting !== undefined && ' · Limiter reduced up to ' + result.limiting.toFixed(1) + ' dB'}
      </p>
      <div className="fx-actions">
        <button aria-label="Preview original" title="Dry · switch in place or tap again to stop" aria-pressed={playing === original}
          disabled={!original || locked} onClick={() => original && preview(original)}><IconDry size={14} /> Dry</button>
        <button aria-label="Preview render" title="Wet · switch in place or tap again to stop" aria-pressed={playing === result?.sound}
          disabled={!result || locked} onClick={() => result && preview(result.sound)}><IconWet size={14} /> Wet</button>
        {busy ? <button onClick={()=>{stop();cancel()}}>Cancel</button> :
          <button className={result ? '' : 'fx-primary'} disabled={!canRender || locked || !!result} onClick={render}>Render</button>}
        <button className={result ? 'fx-primary' : ''} disabled={!result || locked} onClick={install}>Apply</button>
      </div>
    </div>
  </dialog>
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Music2, Timer, Volume2, X } from 'lucide-react'
import { ClickControls, practicing } from './Controls'
import { Button } from '../../src/components/ui/Button'
import { TimeSignatureInput } from '../../src/components/ui/TimeSignatureInput'
import { METRONOME_SOUND_OPTIONS, metronomeSoundLabel } from '../../src/utils/metronomeSounds'
import type { Snapshot } from '../library'
import { clickSample } from './sample'
import { end } from '../session'
import { tapTempo, tempoHelp, tempoRange, validTempo } from './tempo'
import { defaults, setMeter, type ClickSettings, type Hit } from './preferences'
import { printClick, printed, removePrint } from './print'
import { prepareClick, prepareSample } from './sounds'
import { time, usePractice, type PracticeState, type PracticeTransport } from './usePractice'
import './metronome.css'

interface Props {
  open: boolean
  close(): void
  state: Snapshot
  budget: number
  busy: boolean
  interrupted: boolean
  transport: React.Ref<PracticeTransport>
  apply(action: string, next: Snapshot): Promise<void>
  onPractice(state: PracticeState): void
}
type Draft = { tempoIntent?:'manual'; countIn?:1|2; metronome: ClickSettings; click: boolean; tempo: number }
const label = (hit: Hit) => typeof hit === 'string' ? metronomeSoundLabel(hit) : 'Custom sample'

function SoundRow({ accent, value, choose, browse }: {
  accent: boolean; value: Hit; choose(hit: Hit): void; browse(file: File): void
}) {
  const name = accent ? 'Accent' : 'Regular'
  const file = useRef<HTMLInputElement>(null)
  return <div className="flex flex-wrap items-end gap-2">
    <label className="flex min-w-0 flex-1 basis-40 flex-col gap-1 text-xs text-neutral-400">{name} sound
      <select className="min-w-0" aria-label={name + ' sound'} value={typeof value === 'string' ? value : 'custom'}
        onChange={e => {
          const hit = METRONOME_SOUND_OPTIONS.find(o => o.value === e.target.value)
          if (hit) choose(hit.value)
          else file.current?.click()
        }}>
        {METRONOME_SOUND_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        <option value="custom">Custom sample…</option>
      </select>
    </label>
    <input hidden type="file" ref={file} accept=".wav,.aif,.aiff,.aifc,.flac,.ogg,.opus,audio/wav,audio/aiff,audio/flac,audio/ogg" aria-label={name + ' click sample'} onChange={e => {
      const selected = e.target.files?.[0]
      e.target.value = ''
      if (selected) browse(selected)
    }}/>
    <Button size="sm" aria-label={'Choose ' + name.toLowerCase() + ' sound'} onClick={() => file.current?.click()}>
      {typeof value === 'string' ? 'Choose file…' : 'Replace file…'}
    </Button>
  </div>
}

function PracticeTimer({ practice, tempo }: { practice: ReturnType<typeof usePractice>; tempo: number }) {
  const { status } = practice
  // Standalone playback has its own stop control and no elapsed timer.
  const mode = status.mode === 'playing' ? 'idle' : status.mode
  const engaged = mode === 'running' || mode === 'paused'
  const [countdown, change] = useState(mode === 'idle' || status.seconds > 0)
  const [seconds, duration] = useState(status.seconds || 60)
  return <details open={engaged || mode === 'finished' || mode === 'interrupted'}>
    <summary><Timer size={16}/>Practice timer
      <output className="ml-auto min-w-0 text-right text-xs whitespace-normal tabular-nums">{time(status)} · {mode}</output>
      <ChevronDown size={14}/>
    </summary>
    <div className="space-y-3 border-t border-neutral-700 p-3">
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="flex flex-1 flex-col gap-1">Mode
          <select aria-label="Practice timer mode" disabled={engaged} value={countdown ? 'countdown' : 'stopwatch'}
            onChange={e => change(e.target.value === 'countdown')}>
            <option value="countdown">Countdown</option><option value="stopwatch">Stopwatch</option>
          </select>
        </label>
        {countdown && <label className="flex flex-col gap-1">Duration (sec)
          <input aria-label="Practice duration in seconds" type="number" min="1" max="86400" className="w-28"
            value={Number.isFinite(seconds) ? seconds : ''} disabled={engaged} onChange={e => duration(e.target.valueAsNumber)}/>
        </label>}
        <span className="pb-2 tabular-nums text-neutral-400">{tempo} BPM</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={mode === 'starting' || (countdown && (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400))}
          onClick={() => engaged ? practice.pause() : void practice.start(countdown ? seconds : 0)}>
          {mode === 'running' ? 'Pause timer' : mode === 'paused' ? 'Resume timer' : 'Start timer'}
        </Button>
        <Button disabled={mode === 'idle' || mode === 'starting'} onClick={practice.stop}>Reset timer</Button>
      </div>
      <p>The timer keeps running after Done. Play or Record ends timed practice.</p>
    </div>
  </details>
}

export function Metronome({ open, state, budget, close, busy, interrupted, apply, onPractice, transport }: Props) {
  const { doc } = state
  const [draft, set] = useState<Draft>()
  const [error, report] = useState('')
  const [pending, wait] = useState<'sample' | 'print' | 'saving'>()
  const ref = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | undefined>(undefined)
  const settings = draft ?? { countIn:doc.countIn, metronome: doc.metronome ?? defaults, tempo: doc.tempo ?? 120, click: !!doc.click }
  const { metronome: m, tempo, click } = settings
  const plan = useMemo(() => prepareClick(tempo, m, doc.tempoMarkers, doc.meterMarkers), [tempo, m, doc.tempoMarkers, doc.meterMarkers])
  const practice = usePractice(plan, interrupted, onPractice, transport)
  const taps = useRef<number[]>([])
  function toggleClick() {
    if (practicing(practice.status.mode)) {
      practice.stop()
      if (!click) return
    }
    set({ ...settings, click: !click })
  }
  const print = printed(state)
  useEffect(() => {
    if (!open) { set(undefined); report(''); taps.current = []; return }
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      request.current?.abort()
      dialog.close()
    }
  }, [open])
  if (!open) return null

  function edit(patch: Partial<ClickSettings>) {
    set({ ...settings, metronome: { ...m, ...patch } })
    report('')
  }

  async function load(file: File, name: 'regular' | 'accent') {
    if (pending || busy) return
    const token = request.current = new AbortController()
    wait('sample')
    report('')
    try {
      const samples = await clickSample(file, token.signal)
      token.signal.throwIfAborted()
      edit({ [name]: prepareSample(samples) })
    } catch (e) {
      if (!token.signal.aborted) report((e instanceof Error ? e.message : 'Unable to load the click.') + ' The previous sound is kept.')
    } finally { wait(undefined) }
  }

  async function commit(action: 'save' | 'print' | 'remove') {
    if (pending || busy) return
    if (action === 'save' && !draft) { close(); return }
    const token = request.current = new AbortController()
    wait(action === 'print' ? 'print' : 'saving')
    report('')
    try {
      const next = draft ? { ...state, doc: { ...doc, ...draft } } : state
      const result = action === 'print' ? await printClick(next, budget, token.signal) :
        action === 'remove' ? removePrint(next) : next
      token.signal.throwIfAborted()
      wait('saving')
      await apply(action === 'save' ? 'metronome' : action + ' metronome track', result)
      set(undefined)
      close()
    } catch (e) {
      if (!token.signal.aborted) report(e instanceof Error ? e.message : 'Unable to save this change.')
    } finally { wait(undefined) }
  }
  const dismiss = () => {
    if (pending === 'saving' || busy) return
    if (pending) { request.current?.abort(); return }
    if (draft) practice.stop()
    close()
  }
  return <dialog className="click-dialog m-auto rounded-lg border border-neutral-700 bg-[#1a1a1a] text-sm text-neutral-200 shadow-xl"
    aria-labelledby="click-heading" ref={ref} onCancel={e => { e.preventDefault(); dismiss() }}>
    <div className="flex items-center justify-between border-b border-neutral-700 px-4 py-1.5">
      <h2 id="click-heading" className="font-semibold">Metronome Settings</h2>
      <Button variant="ghost" size="icon-lg" disabled={pending === 'saving' || busy} aria-label="Cancel changes" onClick={dismiss}><X size={16}/></Button>
    </div>
    <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4">
    <fieldset className="min-w-0 space-y-4" disabled={!!pending || busy}>
      <section aria-label="Playback and volume" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <ClickControls enabled={click} mode={practice.status.mode} toggleClick={toggleClick} togglePractice={practice.toggle}/>
          <div className="ml-auto flex items-center gap-2 text-xs text-neutral-400">
            <label className="flex items-center gap-1.5">
              <input type="number" aria-label="Metronome BPM" {...tempoRange} inputMode="decimal"
                title={tempoHelp} key={tempo} defaultValue={tempo} onInput={e=>{e.currentTarget.dataset.edited='yes'}} className="w-24"
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                onBlur={e => {
                  const v = e.target.valueAsNumber
                  taps.current = []
                  if (!validTempo(v)) { e.target.value = String(tempo); report(tempoHelp) }
                  else if (v !== tempo || e.target.dataset.edited) { set({ ...settings, tempo: v,tempoIntent:'manual' }); report('') }
                  delete e.target.dataset.edited
                }}/>BPM
            </label>
            <Button size="sm" aria-label="Tap metronome tempo" onClick={() => {
              const next = tapTempo(taps.current, performance.now())
              if (next !== undefined) { set({ ...settings, tempo: next,tempoIntent:'manual' }); report('') }
            }}>TAP</Button>
          </div>
        </div>
        <label className="flex min-h-11 items-center justify-between">Recording count-in
          <select className="h-11 rounded bg-neutral-950 px-3" value={settings.countIn??0}
            onChange={e=>set({...settings,countIn:+e.target.value===2?2:+e.target.value===1?1:undefined})}>
            <option value="0">Off</option><option value="1">1 bar</option><option value="2">2 bars</option>
          </select>
        </label>
        <p>Enable for playback and recording. Click only also keeps playing after Stop.</p>
        <label className="flex items-center gap-3 text-xs text-neutral-400">Click volume
          <input type="range" aria-label="Metronome volume" min="0" max="100" step="1" className="min-w-0 flex-1 accent-sky-500"
            value={Math.round(m.volume * 100)} onChange={e => edit({ volume: e.target.valueAsNumber / 100 })}/>
          <span className="w-9 text-right tabular-nums">{Math.round(m.volume * 100)}%</span>
        </label>
      </section>
      <section aria-label="Rhythm and accents" className="space-y-3 border-t border-neutral-700 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">Rhythm &amp; accents</h3>
          <TimeSignatureInput numerator={m.numerator} denominator={m.denominator} onChange={(n,d) => edit(setMeter(m,n,d))} size="md"/>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {m.accents.map((on,i) => <Button key={i} variant={on ? 'warning' : 'default'} size="icon-lg"
            aria-label={'Accent beat ' + (i+1)} disabled={!i} active={on}
            onClick={() => edit({ accents: m.accents.map((v,j) => i === j ? !v : v) })}>{i+1}</Button>)}
          <div className="ml-auto flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => edit({ accents: m.accents.map((_,i) => i === 0) })}>Reset accents</Button>
            <Button variant="ghost" size="sm" onClick={() => edit({ accents: m.accents.map(() => true) })}>Accent all</Button>
          </div>
        </div>
        <p>Beat 1 is always accented. Existing clips keep their timing.</p>
        {!!doc.meterMarkers?.length && <p className="text-sky-300">These beats and accents apply until the first time signature change. Edit later sections in Tempo map → Time signatures.</p>}
        {!!doc.tempoMarkers?.length && <p className="text-sky-300">This is the starting tempo. The click follows {doc.tempoMarkers.length} project tempo changes.</p>}
      </section>
      <details>
        <summary><Volume2 size={16}/>Click sounds
          <span className="ml-auto min-w-0 truncate text-xs text-neutral-400">
            {label(m.regular) === label(m.accent) ? label(m.regular) : label(m.regular) + ' / ' + label(m.accent)}
          </span><ChevronDown size={14}/>
        </summary>
        <div className="space-y-3 border-t border-neutral-700 p-3">
          {(['regular','accent'] as const).map(k => <SoundRow key={k} value={m[k]} accent={k === 'accent'}
            choose={hit => edit({ [k]: hit })} browse={file => void load(file,k)}/>)}
          <p>Choose a PCM WAV or AIFF hit up to 4 MiB. FLAC and Ogg up to 8 seconds work on devices with a compatible decoder. Up to 100 ms of prepared audio travels with this project, including backups.</p>
        </div>
      </details>
      <PracticeTimer practice={practice} tempo={tempo}/>
      <details>
        <summary><Music2 size={16}/>Render click as a track<ChevronDown className="ml-auto" size={14}/></summary>
        <div className="space-y-3 border-t border-neutral-700 p-3">
          <p>{end(doc) ? 'Render to the end of the song.' : 'Render four bars.'} The track joins exports. Mute it when using the live click to avoid doubling. Rendering saves these settings.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void commit('print')}>{print ? 'Regenerate track' : 'Add as track'}</Button>
            {print && <Button variant="danger" onClick={() => void commit('remove')}>Remove track</Button>}
          </div>
        </div>
      </details>
    </fieldset>
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-700 px-4 py-2">
      {pending && <span role="status" className="mr-auto text-xs">{pending === 'sample' ? 'Preparing sound…' : pending === 'print' ? 'Rendering…' : 'Saving…'}</span>}
      {(error || practice.error) && <p role="alert" className="min-w-0 flex-1 text-red-300">{error || practice.error}</p>}
      <Button variant="ghost" disabled={busy || pending === 'saving'} onClick={dismiss}>Cancel</Button>
      <Button variant="primary" disabled={busy || !!pending} onClick={() => void commit('save')}>Done</Button>
    </div>
  </dialog>
}

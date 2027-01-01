import { Circle, AudioLines, Headphones, Pause, Play, Settings, SkipBack, Square } from 'lucide-react'
import { Button } from '../../src/components/ui/Button'
import { Input } from '../../src/components/ui/Input'
import { ClickControls } from '../metronome/Controls'
import type { PracticeState } from '../metronome/usePractice'
import { meterAt } from '../metronome/meterMap'
import { mappedTempoActive, tempoAt, validMarkerTempo } from '../metronome/tempoMap'
import { tempoHelp, validTempo } from '../metronome/tempo'
import { clock } from '../session'
import { bars, type Grid } from './grid'

type Hint = (id: string, name: string) => string
interface Controls {
  busy: boolean
  liveClick?:boolean
  duration: number
  playing: boolean
  recording: boolean
  running: boolean
  record(): void
  play(): void
  stop(): void
}

// Desktop repeats the core transport in both the main toolbar and footer.
// The shorter toolbar is hidden on touch widths. Both control the same host.
export function Playback({ toolbar, controls: c, hint }: { toolbar?: boolean; controls: Controls; hint: Hint }) {
  const record = c.recording ? 'Stop recording' : 'Record take'
  const play = c.playing ? 'Pause' : 'Play'
  return <>
    <Button className="shell-button" size="icon-lg" variant="danger" active={c.recording} title={hint('transport.record',record)}
      aria-label={toolbar ? 'Toolbar ' + record : record} disabled={c.busy && !c.recording} onClick={c.record}>
      {c.recording?<Square size={15} fill="currentColor"/>:<Circle size={16} fill="currentColor"/>}
    </Button>
    <Button className="shell-button" size="icon-lg" variant="success" active={c.playing} title={hint('transport.play',play)}
      aria-label={toolbar ? 'Toolbar ' + play : play} disabled={!c.playing && (c.busy || !c.duration)} onClick={c.play}>
      {c.playing ? <Pause size={16} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}
    </Button>
    <Button className="shell-button" size="icon-lg" title={hint('transport.stop','Stop')} aria-label={toolbar ? 'Toolbar Stop' : 'Stop'}
      disabled={!c.running} onClick={c.stop}><Square size={14} fill="currentColor"/></Button>
  </>
}

interface Props {
  learnTempo?:boolean
  inputs():void
  monitoring:boolean
  hint: Hint
  grid: Grid
  controls: Controls
  click: boolean
  practice: PracticeState
  frame: number
  start(): void
  changeDisplay(): void
  metronome(): void
  toggleClick(): void
  togglePractice(): void
  editMeter(): void
  tempo(value: number): void
  tap(): void
}

export function Transport({ inputs,monitoring,learnTempo,editMeter, hint, grid, controls, click, practice, frame, start, changeDisplay, metronome, toggleClick, togglePractice, tempo, tap }: Props) {
  const { numerator, denominator } = grid.meters?meterAt(grid.meters,frame):grid.meter
  const bpm=grid.map ? tempoAt(grid.map,frame) : grid.tempo
  const onMarker=grid.map && mappedTempoActive(grid.map,frame)
  const text = controls.recording ? 'Recording' : controls.playing ? 'Playing' : controls.running ? 'Starting' : 'Stopped'
  return <footer className="transport flex shrink-0 items-center justify-between border-y border-t-neutral-700 border-b-neutral-950 bg-neutral-900 py-1">
    <span className="sr-only" aria-live="polite" aria-atomic="true">Transport {text}.</span>
    <div className="transport-layout">
      <div className="transport-clock flex min-w-0 items-center gap-2">
        <button className="position flex min-h-(--touch) flex-col items-center justify-center rounded-sm bg-neutral-950 font-mono tabular-nums"
          aria-description={controls.running?text:text+' · Time '+clock(frame)+' · Bars '+bars(frame,grid)}
          onClick={changeDisplay} aria-label="Switch time and bars" title="Switch timeline between clock time and bars" aria-pressed={grid.musical}>
          <span className={'clock ' + (controls.recording ? 'text-red-400' : 'text-emerald-400')}>{clock(frame)}</span>
          <span className="position-bars text-sky-400">{bars(frame, grid)}</span>
        </button>
        {practice.label && !controls.busy ?
          <button className="hidden min-h-(--touch) truncate rounded px-1 text-xs text-amber-300 tabular-nums lg:block"
            onClick={metronome} aria-label="Open practice controls">{practice.label}</button> :
          <span className={'hidden truncate font-mono text-xs lg:inline ' + (controls.recording ? 'text-red-400' : 'text-neutral-400')}>
            [{practice.label || text}]
          </span>}
      </div>
      <div className="transport-buttons flex items-center" role="group" aria-label="Transport controls">
        <Button className="shell-button" size="icon-lg" aria-label="Return to start" disabled={controls.busy} onClick={start} title={hint('transport.rewind','Return to start')}>
          <SkipBack size={16}/>
        </Button>
        <Button className="shell-button input-shortcut" size="icon-lg" disabled={controls.busy} onClick={inputs}
          title={monitoring?'Input monitoring armed · open settings to reset':'Inputs, monitoring and recording delay'}
          aria-label="Recording setup" aria-haspopup="dialog">
          {monitoring?<Headphones className="text-sky-300" size={17}/>:<AudioLines size={17}/>}
        </Button>
        <Playback controls={controls} hint={hint}/>
        <ClickControls compact live={controls.liveClick} enabled={click} mode={practice.mode} busy={controls.busy}
          {...{ toggleClick, togglePractice, hint }}/>
      </div>
      <div className="transport-options flex items-center justify-end">
        <Button className="shell-button gap-1" size="icon-lg" variant={click || practice.label ? 'warning' : 'default'}
          title="Metronome settings" aria-label="Metronome settings" disabled={controls.busy} onClick={metronome}>
          <Settings size={16}/>
        </Button>
        <button type="button" aria-label="Time signature" aria-description={`${numerator}/${denominator}`} onClick={grid.meters?editMeter:metronome} disabled={controls.busy}
          className="transport-meter rounded-sm hover:bg-neutral-800">
          {numerator}/{denominator}
          <span className="transport-unit">TIME SIG</span>
        </button>
        <div className="transport-tempo">
          <Input size="xs" variant="compact" type="text" inputMode="decimal" title={onMarker?'Edit the active tempo marker · 10–300 BPM':tempoHelp} centerText
            aria-label="Tempo in beats per minute" className="flex"
            aria-description={onMarker?'Active tempo marker':learnTempo?'Automatic tempo detection':undefined}
            key={bpm} defaultValue={bpm} onInput={e=>{e.currentTarget.dataset.edited='yes'}} disabled={controls.busy}
            onKeyDown={e => {
              if (e.key === 'Escape') {e.currentTarget.value = String(bpm);delete e.currentTarget.dataset.edited}
              if (e.key === 'Enter') e.currentTarget.dataset.edited='yes'
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            }}
            onBlur={e => {
              const n = Number(e.target.value.trim().replace(',', '.'))
              const edited=e.currentTarget.dataset.edited
              delete e.currentTarget.dataset.edited
              if ((onMarker?validMarkerTempo(n):validTempo(n)) && (edited||n !== bpm)) tempo(n)
              else e.target.value = String(bpm)
            }}/>
          <span className="transport-unit">{onMarker?'MAP · BPM':learnTempo?'AUTO · BPM':'BPM'}</span>
        </div>
        <Button size="xs" aria-label="Tap tempo" title={hint('portable.tapTempo','Tap tempo')} onClick={tap} disabled={controls.busy}
          className="shell-button transport-tap">TAP</Button>
      </div>
    </div>
  </footer>
}

import { Play, Square } from 'lucide-react'
import { MetronomeIcon } from '../../src/components/icons'
import { Button } from '../../src/components/ui/Button'
import type { PracticeMode } from './usePractice'

export const standalone = (mode: PracticeMode) => mode === 'playing' || mode === 'recording' || mode === 'playback'
export const practicing = (mode: PracticeMode) => standalone(mode) || mode === 'paused' || mode === 'running'

// Mirror the split controls in desktop MetronomeControls without importing
// a native store. Compact and dialog controls share state and gestures.
export function ClickControls({ compact = false, enabled, mode, busy, live, toggleClick, togglePractice, hint }: {
  compact?: boolean
  enabled: boolean
  mode: PracticeMode
  busy?: boolean
  live?: boolean
  toggleClick(): void
  togglePractice(): void
  hint?(id: string, name: string): string
}) {
  const playing = standalone(mode)
  const title = playing ? 'Stop click only' : 'Play click only'
  const active = enabled || practicing(mode)
  const disabled = busy || mode === 'starting'
  return <div role="group" aria-label="Metronome controls"
    className={'inline-flex shrink-0 overflow-hidden rounded border border-neutral-600 focus-within:ring-1 focus-within:ring-amber-400 ' + (compact ? 'click-pair' : '')}>
    <Button variant="warning" size={compact ? 'icon-lg' : 'md'} shape="square" active={active} disabled={disabled && !live}
      className={compact ? 'shell-button' : 'gap-2'} aria-label={compact ? 'Toggle metronome' : 'Enable'}
      title={hint?.('transport.metronome','Metronome') ?? (active ? 'Stop practice and disable the click' : 'Enable for playback and recording')}
      onClick={toggleClick}>
      <MetronomeIcon size={16}/>{!compact && 'Enable'}
    </Button>
    <Button variant="warning" size={compact ? 'icon-lg' : 'md'} shape="square" active={playing} disabled={disabled}
      className={compact ? 'shell-button' : 'gap-2'}
      aria-label={compact ? title + ' metronome' : title} title={hint?.('transport.metronomePractice',title) ?? title}
      onClick={togglePractice}>
      {playing ? <Square size={compact ? 12 : 14} fill="currentColor"/> : <Play size={14} fill="currentColor"/>}
      {!compact && title}
    </Button>
  </div>
}

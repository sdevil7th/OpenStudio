import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { resumeOutput } from '../live/output'
import { RATE } from '../session'
import type { ClickPlan } from './clock'
import url from './practice.worklet.ts?worker&url'

export type PracticeMode = 'idle' | 'starting' | 'playing' | 'running' | 'paused' | 'finished' | 'interrupted' | 'playback' | 'recording'
export interface PracticeTransport {
  begin(record: boolean): ((frame?: number) => void) | undefined
  toggle(): void
  stop(): void
}
export interface PracticeState { mode: PracticeMode; label: string }
interface Status { mode: PracticeMode; elapsed: number; seconds: number }
interface Output { context: AudioContext; node?: AudioWorkletNode; timed: boolean; following?: boolean }
const idle: Status = { mode: 'idle', elapsed: 0, seconds: 0 }

export function time(status: Status) {
  const seconds = status.seconds ? Math.ceil(status.seconds - status.elapsed / RATE) : Math.floor(status.elapsed / RATE)
  const part = (n: number) => String(n).padStart(2,'0')
  return part(Math.floor(seconds / 60)) + ':' + part(seconds % 60)
}

export function usePractice(plan: ClickPlan, interrupted: boolean, onPractice: (state: PracticeState) => void,
  transport: Ref<PracticeTransport>) {
  const output = useRef<Output | undefined>(undefined)
  const [status, set] = useState<Status>(idle)
  const [error, report] = useState('')
  const latest = useRef(plan)
  useEffect(() => {
    latest.current = plan
    output.current?.node?.port.postMessage({ type: 'settings', plan })
  }, [plan])

  const disconnect = useCallback(() => {
    const active = output.current
    output.current = undefined
    if (!active) return
    if (active.node) {
      active.node.port.onmessage = null
      active.node.onprocessorerror = null
      active.node.disconnect()
    }
    active.context.onstatechange = null
    void active.context.close().catch(() => {})
  }, [])
  const stop = useCallback(() => {
    disconnect()
    set(idle)
    report('')
  }, [disconnect])

  const interrupt = useCallback(() => {
    const current = output.current
    if (!current) return
    disconnect()
    // Preserve the last acknowledged timer time, including a paused timer.
    // A new start must always come from the musician.
    set(previous => current.timed ? { ...previous, mode: 'interrupted' } : idle)
  }, [disconnect])

  const begin: PracticeTransport['begin'] = record => {
    const active = output.current
    if (!active || active.following) return
    const node = active.node
    if (active.timed || !node || active.context.state !== 'running' || document.hidden) {
      interrupt()
      return
    }
    // Disconnect first. The existing Studio mixer now supplies a single
    // monitored click at its own cue, including loop wraps and punch pre-roll.
    active.following = true
    node.disconnect()
    node.port.postMessage({ type: 'transport', follow: true })
    set({ ...idle, mode: record ? 'recording' : 'playback' })
    return frame => {
      if (active !== output.current || !active.following) return
      active.following = false
      if (frame === undefined || document.hidden || active.context.state !== 'running') {
        stop()
        return
      }
      // Resume the independent clock at the last heard frame, even if Stop
      // returned the edit cursor to its origin. Never create a second context.
      node.port.postMessage({ type: 'transport', follow: false, frame })
      node.connect(active.context.destination)
      set({ ...idle, mode: 'playing' })
    }
  }

  async function start(seconds?: number) {
    if (interrupted || document.hidden) return
    stop()
    set({ ...idle, mode: 'starting', seconds: seconds ?? 0 })
    let current: Output | undefined
    function fail() {
      if (output.current !== current) return
      interrupt()
      if (!current) set(idle)
      report('Click playback stopped. Check your audio output and try again.')
    }
    try {
      const context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
      current = output.current = { context, timed: seconds !== undefined }
      // iOS requires resume() in the original user gesture.
      await Promise.all([resumeOutput(context), context.audioWorklet.addModule(url)])
      if (current !== output.current) return
      if (context.sampleRate !== RATE || context.state !== 'running' || document.hidden) return fail()
      const node = current.node = new AudioWorkletNode(context, 'studio-practice', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
        processorOptions: { plan: latest.current, frames: (seconds ?? 0) * RATE, timed: current.timed },
      })
      context.onstatechange = () => { if (context.state !== 'running') fail() }
      node.onprocessorerror = fail
      const mode = seconds === undefined ? 'playing' : 'running'
      node.port.onmessage = ({ data }) => {
        if (current !== output.current || !current?.timed) return
        if (data.finished) disconnect()
        set({ mode: data.finished ? 'finished' : data.paused ? 'paused' : mode,
          elapsed: data.elapsed, seconds: seconds ?? 0 })
      }
      node.connect(context.destination)
      set({ ...idle, mode, seconds: seconds ?? 0 })
    } catch { fail() }
  }

  const { mode } = status
  const label = mode === 'idle' || mode === 'interrupted' ? '' : mode === 'playing' ? 'Click only' :
    mode === 'recording' || mode === 'playback' ? 'Following ' + mode :
    mode === 'starting' ? 'Starting' : time(status) + ' · ' + mode
  useEffect(() => { onPractice({ mode, label }) }, [label, mode, onPractice])
  useEffect(() => { if (interrupted) interrupt() }, [interrupted, interrupt])
  useEffect(() => {
    const hidden = () => { if (document.hidden) interrupt() }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      disconnect()
      onPractice({mode: 'idle', label: ''})
    }
  }, [disconnect, onPractice, interrupt])
  const toggle = () => output.current ? stop() : void start()
  useImperativeHandle(transport, () => ({ begin, toggle, stop }))
  return { status, toggle, stop, start, error,
    pause: () => output.current?.node?.port.postMessage({ type: 'pause', value: mode !== 'paused' }) }
}

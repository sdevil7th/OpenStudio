import { RATE, type Clip, type Source } from '../session'
import type { Window } from './cache'

export function plan(clip: Clip, scale: number, left: number, right: number) {
  const px = scale / RATE
  const offset = clip.offset, end = offset + clip.length
  const origin = clip.start * px
  const firstVisible = Math.max(offset, offset + Math.floor((left - origin) / px))
  const stop = Math.min(end, offset + Math.ceil((right - origin) / px))
  if (stop <= firstVisible) return
  const stride = 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1 / (px * 2), (stop - firstVisible) / 4094))))
  const first = Math.floor(firstVisible / stride) * stride
  const count = Math.ceil((stop - first) / stride)
  return { offset, end, first, stride, count, x: (first - offset) * px, width: Math.max(1, count * stride * px) }
}

type Request = { key: number; source: Source; range: Window; draw?: (pairs?: Float32Array) => void }
export class WaveDisplay {
  private next = 0
  private active?: Request
  private queue = new Set<Request>()
  private ids = new WeakMap<Source, number>()
  private worker?: Worker
  private pump() {
    if (this.active || !this.queue.size) return
    const task = this.active = this.queue.values().next().value!
    this.queue.delete(task)
    try {
      const worker = this.worker ??= new Worker(new URL('./peaks.worker.ts', import.meta.url), { type:'module' })
      worker.onerror = worker.onmessageerror = () => {
        if (worker !== this.worker) return
        this.clear(true)
      }
      worker.onmessage = ({ data }) => {
        if (task !== this.active || task.key !== data.key) return
        task.draw?.(data.pairs)
        this.active = undefined
        this.pump()
      }
      const { source, key, range } = task
      const id = this.ids.get(source) ?? key
      this.ids.set(source, id)
      worker.postMessage({ key, query: { ...range, source, id } })
    } catch { this.clear(true) }
  }
  request(source: Source, range: Window, draw: (pairs?: Float32Array) => void) {
    const task: Request = { source, range, draw, key: ++this.next }
    this.queue.add(task)
    this.pump()
    return () => {
      this.queue.delete(task)
      task.draw = undefined
      if (this.active === task) this.worker?.postMessage({ key: task.key })
    }
  }
  clear(failed = false) {
    this.worker?.terminate()
    this.worker = undefined
    if (failed) {
      this.active?.draw?.()
      for (const t of this.queue) t.draw?.()
    }
    this.active = undefined
    this.queue.clear()
    this.ids = new WeakMap()
  }
}

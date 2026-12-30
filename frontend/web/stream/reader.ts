// This module also runs inside AudioWorkletGlobalScope. Keep it free of DOM,
// source buffers and storage. All pages use absolute session frame positions.
import type { Channels, LiveMix } from './liveMix'
export const PAGE_FRAMES = 16384
export const MAX_PAGES = 6
export const PREFILL = 3
export interface Page {
  type: 'mix-page'
  start: number
  left: Float32Array
  right: Float32Array
  final: boolean
  channels?:Channels
}

export class PageReader {
  private readonly slots = new Array<Page | undefined>(MAX_PAGES)
  private head = 0
  private size = 0
  private sentThrough = 0
  private last = false
  private at = 0

  constructor(initial: Page[], private readonly port: Pick<MessagePort, 'postMessage'>, private readonly live?:LiveMix) {
    this.sentThrough = this.at = initial[0]?.start ?? 0
    // A capture with no remaining backing audio needs no worker.
    this.last = initial.length === 0
    for (const page of initial) {
      if (!this.push(page)) throw Error('Invalid audio prefill.')
    }
  }

  push(page: Page) {
    if (this.last || this.size === MAX_PAGES || page.type !== 'mix-page' ||
        page.start !== this.sentThrough || !Number.isSafeInteger(page.start) || page.start < 0 ||
        !(page.left instanceof Float32Array) || !(page.right instanceof Float32Array) ||
        !page.left.length || page.left.length > PAGE_FRAMES || page.left.length !== page.right.length ||
        typeof page.final !== 'boolean') return false
    if (this.live) {
      const packed=page.channels
      const expected=this.live.count*page.left.length
      if (!packed || !(packed.left instanceof Float32Array) || !(packed.right instanceof Float32Array) ||
          packed.left.length!==expected || packed.right.length!==expected ||
          packed.left.buffer!==page.left.buffer || packed.right.buffer!==page.right.buffer ||
          packed.left.buffer.byteLength!==expected*4 || packed.right.buffer.byteLength!==expected*4) return false
    } else if (page.channels) return false
    this.slots[(this.head + this.size) % MAX_PAGES] = page
    ++this.size
    this.sentThrough += page.left.length
    this.last = page.final
    return true
  }

  // A gap before the declared end is an underrun. Stop capture on the last
  // complete quantum rather than move a take out of sync with its backing.
  render(start: number, left: Float32Array, right: Float32Array, count: number, outputs?:Float32Array[]) {
    if (count > left.length || count > right.length || count < 0 ||
        (this.size > 0 && start !== this.at) || (!this.last && start + count > this.sentThrough)) {
      left.fill(0)
      right.fill(0)
      return false
    }
    let done = 0
    while (done < count && this.size > 0) {
      const page = this.slots[this.head]!
      const from = this.at - page.start
      const take = Math.min(count - done, page.left.length - from)
      if (this.live) this.live.render(page.channels!,page.left.length,from,left,right,done,take,this.at,outputs)
      else for (let i = 0; i < take; i++) {
        left[done + i] = page.left[from + i]
        right[done + i] = page.right[from + i]
      }
      done += take
      this.at += take
      if (from + take === page.left.length) {
        this.slots[this.head] = undefined
        this.head = (this.head + 1) % MAX_PAGES
        --this.size
        if (!this.last) this.port.postMessage('page-consumed')
      }
    }
    if (done < left.length) left.fill(0, done)
    if (done < right.length) right.fill(0, done)
    return true
  }
}

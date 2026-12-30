import type { RenderOptions } from '../render/plan'
import type { Span } from './range'
import type { Snapshot } from '../library'
import type { Request } from '../export.worker'
import { sourceVoices } from '../mix'
import { MAX_PAGES, PREFILL, type Page } from './reader'

export interface Transport {
  pages: Page[]
  attach(port: Pick<MessagePort, 'postMessage'>, fail: (warning: string) => void): void
  consumed(): void
  close(): void
}

function createWorker() {
  return new Worker(new URL('../export.worker.ts', import.meta.url), { type: 'module' })
}
const cancelled = () => new DOMException('Audio operation cancelled.', 'AbortError')

// Prime the worklet before connecting it to the hardware clock. Once connected,
// one consumed page releases one credit. A stalled main thread cannot queue
// an entire song in either direction.
export async function openTransport(
  { doc, media }: Snapshot, wasm: WebAssembly.Module, start: number, stop: number, signal?: AbortSignal, loop?: Span, live=false,
): Promise<Transport> {
  if (signal?.aborted) throw cancelled()
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(stop) || start < 0 || stop <= start)
    throw Error('Invalid transport range.')
  const end = live || loop ? stop : Math.min(stop, sourceVoices(doc, media).reduce((last, v) => v.detector===undefined ? Math.max(last, v.stop) : last, 0))
  if (start >= end) {
    return { pages: [], attach() { if (signal?.aborted) throw cancelled() }, consumed() {}, close() {} }
  }

  const worker = createWorker()
  return new Promise<Transport>((resolve, reject) => {
    let destination: Pick<MessagePort, 'postMessage'> | undefined
    let notify: ((error: string) => void) | undefined
    let failure: Error | undefined
    let ready = false, closed = false, complete = false, cursor = start
    const pages: Page[] = []
    const timeout = setTimeout(() => fail(Error('Timed out preparing playback audio.')), 30000)
    const abort = () => fail(cancelled())

    function shutdown() {
      clearTimeout(timeout)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    }
    function close() {
      if (closed) return
      closed = true
      signal?.removeEventListener('abort', abort)
      if (!complete) shutdown()
      pages.length = 0
      destination = undefined
      notify = undefined
    }
    function fail(error: Error) {
      if (closed) return
      failure = error
      const callback = notify
      close()
      if (ready) callback?.(error.message)
      else reject(error)
    }
    function request(pull: number | Request) {
      try { worker.postMessage(pull) }
      catch { fail(Error('Cannot prepare playback audio on this device.')) }
    }
    const feed: Transport = {
      pages,
      close,
      attach(port, callback) {
        if (failure) throw failure
        if (closed || destination) throw Error('The playback stream has expired.')
        destination = port
        notify = callback
        // The AudioWorkletNode has already cloned the initial queue.
        pages.length = 0
        if (!complete) request(MAX_PAGES - PREFILL)
      },
      consumed() {
        if (!complete && !closed && destination) request(1)
      },
    }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onerror = worker.onmessageerror = () => fail(Error('Playback preparation stopped unexpectedly.'))
    worker.onmessage = ({ data }: MessageEvent<Page | { type: 'error'; reason: string }>) => {
      if (closed) return
      if (data.type === 'error') { fail(Error(data.reason)); return }
      if (data.type !== 'mix-page' || data.start !== cursor || data.left.length !== data.right.length ||
          !data.left.length || cursor + data.left.length > end || data.final !== (cursor + data.left.length === end)) {
        fail(Error('Unexpected or missing playback audio.'))
        return
      }
      cursor += data.left.length
      if (data.final) { shutdown(); complete = true }
      if (destination) {
        try { destination.postMessage(data, [data.left.buffer, data.right.buffer]) }
        catch { fail(Error('Cannot deliver prepared audio to the worklet.')) }
      } else {
        pages.push(data)
        if (complete || pages.length === PREFILL) {
          clearTimeout(timeout)
          ready = true
          resolve(feed)
        }
      }
    }
    request({ mode: 'play', wasm, doc, media, start, stop: end, pages: PREFILL, loop, ...(live && {live}) })
  })
}

export async function exportMix(
  { doc, media }: Snapshot, wasm: WebAssembly.Module, signal?: AbortSignal, progress?: (fraction: number) => void, range?: Span, options?: RenderOptions,
): Promise<Blob> {
  if (signal?.aborted) throw cancelled()
  const worker = createWorker()
  let abort: () => void
  let timeout: ReturnType<typeof setTimeout>
  try {
    return await new Promise<Blob>((resolve, reject) => {
      abort = () => reject(cancelled())
      signal?.addEventListener('abort', abort, { once: true })
      const arm = () => {
        clearTimeout(timeout)
        timeout = setTimeout(() => reject(Error('Timed out reading audio for export.')), 60000)
      }
      arm()
      worker.onerror = worker.onmessageerror = () => reject(Error('The offline renderer stopped. Your session is unchanged.'))
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') {
          arm()
          progress?.(data.fraction)
        } else if (data.type === 'rendered' && data.blob instanceof Blob) resolve(data.blob)
        else reject(Error(data.reason || 'The offline renderer returned an incomplete result.'))
      }
      worker.postMessage({ mode: 'export', doc, media, wasm, range, options } satisfies Request)
    })
  } finally {
    clearTimeout(timeout!)
    signal?.removeEventListener('abort', abort!)
    worker.terminate()
  }
}

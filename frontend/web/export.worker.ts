import type { RenderOptions } from './render/plan'
import { ChannelPages } from './stream/channelPages'
import { PageMixer, renderWav } from './stream/render'
import { MAX_PAGES } from './stream/reader'
import type { Span } from './stream/range'
import type { Snapshot } from './library'

export type Request = Snapshot & { wasm: WebAssembly.Module } & (
  { mode: 'export'; range?: Span; options?: RenderOptions } | { mode: 'play'; live?: boolean; start: number; stop: number; pages: number; loop?: Span }
)

function fail(error: unknown) {
  self.postMessage({ type: 'error', reason: error instanceof Error ? error.message : 'Audio data is unavailable.' })
}

function transport(request: Extract<Request, { mode: 'play' }>) {
  const channels = request.live ? new ChannelPages(request.wasm,request) : undefined
  const mixer = channels ? undefined : new PageMixer(request.wasm, request)
  let cursor = request.start, pending = 0, mixing = false
  async function pull(credits: number) {
    if (!Number.isInteger(credits) || credits <= 0 || credits + pending > MAX_PAGES)
      throw Error('Invalid playback demand.')
    pending += credits
    if (mixing) return
    mixing = true
    while (pending && cursor < request.stop) {
      const page = channels ? await channels.page(cursor,request.stop,request.loop) :
        request.loop ? await mixer!.loopPage(cursor, request.loop) : await mixer!.page(cursor, request.stop)
      cursor += page.left.length
      --pending
      self.postMessage(page, { transfer: [page.left.buffer, page.right.buffer] })
    }
    mixing = false
  }
  self.onmessage = event => { void pull(event.data).catch(fail) }
  return pull(request.pages)
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  if (data.mode === 'play') {
    try { void transport(data).catch(fail) } catch (error) { fail(error) }
  } else {
    self.onmessage = null
    void renderWav(data.wasm, data, fraction => self.postMessage({ type: 'progress', fraction }), data.range, data.options)
      .then(blob => self.postMessage({ type: 'rendered', blob })).catch(fail)
  }
}

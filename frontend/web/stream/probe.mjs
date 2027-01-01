// Optional integration regression. Run on a disk with space for an ephemeral
// browser profile and one 173 MB IndexedDB record. No microphone, music or
// user media. All requests stay inside a loopback-only local test server.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium, firefox, webkit } from '@playwright/test'

const root = import.meta.dirname
const entry = resolve(root, 'stream-probe.ts')
const script = [
  'import { addTake, blank, RATE } from "../session"',
  'import { exportMix, openTransport } from "./host"',
  'import { MAX_PAGES, PREFILL, PAGE_FRAMES, PageReader } from "./reader"',
  'import worklet from "../processor.ts?worker&url"',
  'import moduleUrl from "../mixer.wasm?url"',
  'Object.assign(window, { addTake, blank, RATE, exportMix, openTransport, MAX_PAGES, PREFILL, PAGE_FRAMES, PageReader, worklet, moduleUrl })',
].join('\n')
const bundles = await build({ root, configFile: false, logLevel: 'warn', publicDir: false,
  plugins: [{ name: 'playback-check', resolveId(id) { if (id === entry) return id },
    load(id) { if (id === entry) return script } }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } } })
const files = new Map([bundles].flat().flatMap(o => o.output).map(file => ['/' + file.fileName, file]))
const main = [...files].find(([, f]) => f.isEntry)[0]
const policy = readFileSync(resolve(root, '../static/_headers'), 'utf8').split('Content-Security-Policy: ')[1].split('\n')[0]

const server = createServer((req, res) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  res.setHeader('Content-Security-Policy', policy)
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><script type="module" src="' + main + '"></script>')
    return
  }
  const asset = files.get(req.url)
  if (!asset) { res.writeHead(404); res.end(); return }
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
  res.end(Buffer.from(asset.code ?? asset.source))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port

async function exercise() {
  const { RATE, MAX_PAGES, PAGE_FRAMES, PREFILL, blank, addTake, exportMix, openTransport, PageReader } = window
  const wasm = await WebAssembly.compile(await (await fetch(window.moduleUrl)).arrayBuffer())
  const frames = 900 * RATE, total = frames + 16
  const require = (ok, msg) => { if (!ok) throw Error(msg) }
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  // A single mono source with 16 independently offset clip cursors. Dyadic
  // impulses make the expected mix deterministic, including quantization.
  const samples = new Float32Array(PAGE_FRAMES)
  samples[0] = .0625
  samples[PAGE_FRAMES - 1] = -.03125
  samples[107] = -.125
  samples[PAGE_FRAMES - 17] = .25
  const part = new Blob([samples])
  const source = new Blob(Array(Math.ceil(total / PAGE_FRAMES)).fill(part)).slice(0, total * 4)
  const db = await new Promise((resolve, reject) => {
    const op = indexedDB.open('stream-fixture', 1)
    op.onupgradeneeded = () => op.result.createObjectStore('audio')
    op.onsuccess = () => resolve(op.result)
    op.onerror = () => reject(op.error)
  })
  const plane = await new Promise((resolve, reject) => {
    const tx = db.transaction('audio', 'readwrite')
    tx.objectStore('audio').put(source, 'source')
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => {
      const op = db.transaction('audio').objectStore('audio').get('source')
      op.onsuccess = () => resolve(op.result)
      op.onerror = () => reject(op.error)
    }
  })
  db.close()
  const media = new Map([['s', { kind: 'pcm-f32', frames: total, planes: [plane] }]])
  let doc = blank()
  for (let i = 0; i < 16; ++i) {
    doc = addTake(doc, 's', 'Signal', 0, frames)
    doc.tracks.at(-1).clips[0].offset = i
  }
  const state = { doc, media }
  const expected = new Float32Array(PAGE_FRAMES)
  for (let n = 0; n < expected.length; n++)
    for (let i = 0; i < 16; ++i) expected[n] += samples[(n + i) % PAGE_FRAMES]
  const start = frames - 11 * PAGE_FRAMES - 211
  const feed = await openTransport(state, wasm, start, frames)
  try {
    let sent = feed.pages.length, consumed = 0, error
    require(sent === PREFILL, 'wrong initial depth')
    const reader = new PageReader(structuredClone(feed.pages), {
      postMessage() { consumed++; feed.consumed() },
    })
    feed.attach({ postMessage(page, transfer) {
      sent++
      if (!reader.push(structuredClone(page, { transfer }))) error = 'bad worker queue'
    } }, reason => { error = reason })
    const waitFor = async count => {
      const until = Date.now() + 10000
      while (!error && sent < count && Date.now() < until) await delay(5)
      require(!error && sent === count, error || 'stalled or unbounded page delivery')
    }
    await waitFor(MAX_PAGES)
    await delay(100)
    require(sent === MAX_PAGES, 'no backpressure')
    let at = start
    while (at < frames) {
      const l = new Float32Array(PAGE_FRAMES), r = new Float32Array(PAGE_FRAMES)
      const n = Math.min(PAGE_FRAMES, frames - at)
      require(reader.render(at, l, r, n), 'gap in delivery')
      for (let i = 0; i < n; ++i)
        require(l[i] === r[i] && l[i] === expected[(at + i) % PAGE_FRAMES], 'page mismatch')
      at += n
      await waitFor(Math.min(MAX_PAGES + consumed, Math.ceil((frames - start) / PAGE_FRAMES)))
    }
  } finally { feed.close() }

  // Exercise actual processorOptions cloning and postMessage credits. Keep
  // the test signal on an explicitly silent output route.
  const ctx = new AudioContext({ sampleRate: RATE })
  let transport
  try {
    await ctx.resume()
    await ctx.audioWorklet.addModule(window.worklet)
    const seek = frames - PAGE_FRAMES * 7 - 39
    transport = await openTransport(state, wasm, seek, frames)
    let receipts = 0
    const node = new AudioWorkletNode(ctx, 'studio-mixer', { numberOfInputs: 0, numberOfOutputs: 1,
      outputChannelCount: [2], processorOptions: { pages: transport.pages, voices: [], wasm, start: seek, stop: frames, record: false } })
    const silent = ctx.createGain()
    silent.gain.value = 0
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('worklet stalled')), 10000)
      node.port.onmessage = ({ data }) => {
        if (data === 'page-consumed') { ++receipts; transport.consumed() }
        else if (data.type === 'end') {
          clearTimeout(timeout)
          if (data.error || data.frame !== frames) reject(Error(data.error || 'incomplete worklet render'))
          else resolve()
        }
      }
      node.onprocessorerror = () => reject(Error('worklet engine error'))
      transport.attach(node.port, reason => reject(Error(reason)))
      node.connect(silent).connect(ctx.destination)
    })
    require(receipts > 0, 'worklet never returned a page credit')
  } finally { transport?.close(); await ctx.close() }

  const aborted = new AbortController()
  const interrupted = exportMix(state, wasm, aborted.signal, () => aborted.abort())
  const name = await interrupted.then(() => 'no abort', e => e.name)
  require(name === 'AbortError', 'mid-render cancellation failed')
  const begun = performance.now()
  const output = await exportMix(state, wasm)
  const elapsed = performance.now() - begun
  require(output.size === 44 + frames * 4, 'wrong rendered duration')
  const head = new DataView(await output.slice(0, 44).arrayBuffer())
  require(head.getUint32(24, true) === RATE && head.getUint32(40, true) === frames * 4, 'wrong WAV header')
  const pcm = Int16Array.from(expected, v => Math.round(v * (v < 0 ? 32768 : 32767)))
  for (let at = 0; at < frames; at += PAGE_FRAMES * 16) {
    const pair = new Int16Array(await output.slice(44 + at * 4, 44 + Math.min(frames, at + PAGE_FRAMES * 16) * 4).arrayBuffer())
    require(pair.length === 2 * Math.min(frames - at, PAGE_FRAMES * 16), 'short rendered PCM block')
    for (let n = 0; n < pair.length; n += 2) {
      if (pair[n] !== pair[n + 1] || pair[n] !== pcm[(n / 2) % PAGE_FRAMES]) throw Error('PCM mismatch at ' + (at + n / 2))
    }
  }
  indexedDB.deleteDatabase('stream-fixture')
  return { frames, bytes: output.size, tracks: 16, pages: Math.ceil(frames / PAGE_FRAMES), exportMs: Math.round(elapsed) }
}

try {
  const engines = process.argv.length === 2 ? [chromium, firefox, webkit] :
    process.argv.slice(2).map(name => ({ chromium, webkit, firefox })[name])
  for (const engine of engines) {
    // WebKit private profiles reject IndexedDB Blob records. Use a fresh,
    // disk-backed profile per run and remove that directory on completion.
    const userData = mkdtempSync(resolve(tmpdir(), 'stream-probe-'))
    let browser
    try {
      browser = await engine.launchPersistentContext(userData, { headless: true, serviceWorkers: 'block' })
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('request', r => { if (new URL(r.url()).origin !== origin) errors.push(r.url()) })
      await page.goto(origin)
      await page.mouse.click(25, 25)
      const result = await page.evaluate(exercise)
      assert.deepEqual(errors, [])
      console.log(engine.name(), 'PASS', result)
    } finally {
      await browser?.close()
      rmSync(userData, { recursive: true, force: true })
    }
  }
} finally { server.close() }

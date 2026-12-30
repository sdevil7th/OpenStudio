// Isolated browser check. No microphone, device recording, app storage or
// requests outside loopback. The data in this test never enters a production build.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium, firefox, webkit } from '@playwright/test'

const root = import.meta.dirname
const fixture = resolve(root, '../../../build/_deps/neural_amp_modeler_core-src/example_models/wavenet_a1_standard.nam')
const contents = readFileSync(fixture)
assert.equal(createHash('sha256').update(contents).digest('hex'),
  'ceb53469a19ce278e2235da982ae676cb8d5451a8de22a7ecc7a2617d07224d1')
const entry = resolve(root, 'virtual-nam.ts')
const source = [
  'import { amplify, readCapture } from "../process/nam"',
  'import { checkNam } from "./namCheck"',
  'import { cabinet } from "../process/cabinet"',
  'import { readCabinet } from "./readCabinet"',
  'import { wav } from "../wav"',
  'import worklet from "./nam-probe.worklet.ts?worker&url"',
  'import moduleUrl from "../process/nam-a1.wasm?url"',
  'Object.assign(window, { amplify, readCapture, checkNam, worklet, moduleUrl, cabinet, readCabinet, wav })',
].join('\n')
const bundles = await build({ root, configFile: false, logLevel: 'warn', publicDir: false,
  plugins: [{ name: 'nam-probe', resolveId(id) { if (id === entry) return id },
    load(id) { if (id === entry) return source } }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } } })
const files = new Map([bundles].flat().flatMap(o => o.output).map(file => ['/' + file.fileName, file]))
const main = [...files].find(([, f]) => f.isEntry)[0]
const csp = readFileSync(resolve(root, '../static/_headers'), 'utf8').split('Content-Security-Policy: ')[1].split('\n')[0]

const server = createServer((req, res) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  res.setHeader('Content-Security-Policy', csp)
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

async function exercise({ text, withCabinet }) {
  const { checkNam, amplify, readCapture, worklet, moduleUrl, cabinet, readCabinet, wav } = window
  const taps = Float32Array.from({ length: 1024 }, (_, i) => i === 0 ? .5 : Math.sin(i * .7) * .003)
  const ir = withCabinet ? new File([wav([taps])], 'synthetic.wav') : undefined
  const file = new File([text], 'fixture.nam')
  const cancel = new AbortController()
  const pending = checkNam(file, cancel.signal, ir)
  cancel.abort()
  if (await pending.then(() => 'no abort', e => e.name) !== 'AbortError') throw Error('Abort failure')
  if (!await checkNam(new File(['{}'], 'bad.nam')).then(() => false, () => true)) throw Error('Bad file accepted')
  if (ir && !await checkNam(file, undefined, new File([wav([taps, taps])], 'stereo.wav'))
    .then(() => false, () => true)) throw Error('Invalid cabinet accepted')
  const { setup, ...timing } = await checkNam(file, undefined, ir)
  if (!!setup !== timing.allowed || timing.blocks !== 2048 ||
      (setup && !!setup.cabinet !== withCabinet)) throw Error('Invalid admission')
  // A failed timing gate must never allow monitoring. Independently verify
  // worklet compatibility in the isolated muted test sink even in that case.
  const probe = setup ?? { module: await WebAssembly.compile(await (await fetch(moduleUrl)).arrayBuffer()),
    weights: readCapture(file.name, await file.arrayBuffer()),
    cabinet: ir ? await readCabinet(ir.name, await ir.arrayBuffer()) : undefined }
  const blocks = 64
  const input = Float32Array.from({ length: 128 }, (_, i) => (i % 17 - 8) / 64)
  const expected = new Float32Array(128 * (blocks + 1))
  for (let i = 1; i <= blocks; ++i) expected.set(input, i * 128)
  amplify(probe.module, [expected], probe.weights, 0, 0, () => {})
  if (ir) {
    const reference = await readCabinet(ir.name, await ir.arrayBuffer())
    if (!reference.every((x, i) => x === probe.cabinet[i])) throw Error('Cabinet transfer mismatch')
    cabinet([expected], [reference], 100)
  }
  if (!expected.every(Number.isFinite) || !expected.some(x => Math.abs(x) > .001)) throw Error('Invalid reference')
  // The benchmark can outlast transient user activation. Start the muted
  // comparison from its own gesture, just as monitoring would be started
  // separately after qualification. Never bypass the production timing gate.
  await window.activateComparison()
  const ctx = new AudioContext({ sampleRate: 48000 })
  try {
    await ctx.resume()
    await ctx.audioWorklet.addModule(worklet)
    const node = new AudioWorkletNode(ctx, 'nam-probe', { numberOfInputs: 0, outputChannelCount: [1],
      processorOptions: { setup: structuredClone(probe), input, expected } })
    const mute = ctx.createGain()
    mute.gain.value = 0
    const maxError = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Worklet stalled')), 10000)
      node.onprocessorerror = () => reject(Error('Worklet error'))
      node.port.onmessage = ({ data }) => {
        clearTimeout(timer)
        if (typeof data === 'number' && Number.isFinite(data)) resolve(data)
        else reject(Error('Worklet ' + data))
      }
      node.connect(mute).connect(ctx.destination)
    })
    return { compared: blocks * 128, maxError, timing }
  } finally { await ctx.close() }
}

const engines = process.argv.length === 2 ? [chromium, firefox, webkit] :
  process.argv.slice(2).map(name => ({ chromium, firefox, webkit })[name])
try {
  for (const engine of engines) {
    const browser = await engine.launch({ headless: true })
    try {
      const page = await browser.newPage({ serviceWorkers: 'block' })
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('request', req => {
        if (new URL(req.url()).origin !== origin || req.method() !== 'GET') errors.push('Unexpected network access')
      })
      await page.goto(origin)
      await page.exposeFunction('activateComparison', () => page.mouse.click(25, 25))
      for (const withCabinet of [false, true]) {
        // Bound resume(), worklet module loading and close() as well as
        // the existing worker and per-audio-block checks. Closing the
        // browser in finally also retires a hung evaluation.
        let timer
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error(engine.name() + ' NAM comparison timed out')), 60000)
        })
        const result = await Promise.race([
          page.evaluate(exercise, { text: contents.toString('utf8'), withCabinet }), deadline,
        ]).finally(() => clearTimeout(timer))
        assert.deepEqual(errors, [])
        console.log(engine.name(), browser.version(), withCabinet ? 'amp + cabinet' : 'amp',
          'sample comparison pass', result)
      }
    } finally { await browser.close() }
  }
} finally { server.close() }

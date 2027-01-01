// Test harness only. The browser receives the pinned fixture in memory and
// runs exactly the same function as Node, with no server or persistent data.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

async function compare({ moduleBytes, modelBytes, native }) {
  const decode = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const wasm = await WebAssembly.compile(decode(moduleBytes))
  const model = Float32Array.from(JSON.parse(new TextDecoder().decode(decode(modelBytes))).weights)
  const imports = WebAssembly.Module.imports(wasm)
  if (native.length !== 8197 || !native.every(Number.isFinite)) throw Error('Invalid native reference')

  function render(excited, irregular) {
    let api
    const deny = () => { throw Error('Unexpected WASI call') }
    const wasi = {
      environ_sizes_get(count, bytes) {
        const view = new DataView(api.memory.buffer)
        view.setUint32(count, 0, true)
        view.setUint32(bytes, 0, true)
        return 0
      },
      environ_get: () => 0,
      fd_prestat_get: () => 8, // WASI EBADF. No preopened files or directories.
      fd_prestat_dir_name: deny, fd_close: deny, fd_seek: deny, fd_write: deny, proc_exit: deny,
    }
    if (imports.some(entry => entry.module !== 'wasi_snapshot_preview1' ||
        entry.kind !== 'function' || !Object.hasOwn(wasi, entry.name))) throw Error('Unexpected import')
    api = new WebAssembly.Instance(wasm, { wasi_snapshot_preview1: wasi }).exports
    api._initialize()
    new Float32Array(api.memory.buffer, api.modelData(), model.length).set(model)
    api.prepare(model.length)
    const memory = api.memory.buffer
    const input = new Float32Array(memory, api.inputData(), 128)
    const output = new Float32Array(native.length)
    const blocks = irregular ? [17, 64, 127, 3, 128] : [128]
    for (let pos = 0, block = 0; pos < output.length; ++block) {
      const length = Math.min(blocks[block % blocks.length], output.length - pos)
      input.fill(0)
      if (excited) {
        if (pos <= 11 && 11 < pos + length) input[11 - pos] = 0.125
        if (pos <= 2713 && 2713 < pos + length) input[2713 - pos] = -0.1
      }
      const offset = api.process(length)
      if (memory !== api.memory.buffer) throw Error('WASM memory changed during processing')
      output.set(new Float32Array(memory, offset, length), pos)
      pos += length
    }
    if (!output.every(Number.isFinite)) throw Error('Non-finite or missing audio')
    let rejected = false
    try { api.process(129) } catch (error) { rejected = error instanceof WebAssembly.RuntimeError }
    if (!rejected) throw Error('Oversized block accepted')
    return { output, memoryBytes: memory.byteLength }
  }

  const silence = render(false, false)
  const fixed = render(true, false)
  const varied = render(true, true)
  const difference = (a, b) => a.reduce((peak, x, i) => Math.max(peak, Math.abs(x - b[i])), 0)
  const response = difference(fixed.output, silence.output)
  const partitionError = difference(fixed.output, varied.output)
  const nativeError = difference(fixed.output, native)
  if (response <= 1e-6 || partitionError > 1e-4 || nativeError > 1e-4)
    throw Error(JSON.stringify({ response, partitionError, nativeError }))
  return { response, partitionError, nativeError, memoryBytes: fixed.memoryBytes }
}

async function browserRun(name, payload) {
  const require = createRequire(new URL('../../../frontend/package.json', import.meta.url))
  const { chromium, webkit, firefox } = require('@playwright/test')
  const engine = { chromium, webkit, firefox }[name]
  const browser = await engine.launch({ headless: true })
  try {
    // WebKit's emulated offline mode also rejects local blob worker URLs.
    // Deny every request except in-memory blobs in the fresh test context.
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.context().route('**/*', route =>
      route.request().url().startsWith('blob:') ? route.continue() : route.abort())
    const worker = `onmessage = async ({data}) => {
      try { postMessage(await (${compare.toString()})(data)) }
      catch (error) { postMessage({ error: String(error) }) }
    }`
    const result = await page.evaluate(async ({ worker, payload }) => {
      const url = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }))
      const thread = new Worker(url)
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Error('Probe timeout')), 30000)
          thread.onerror = event => reject(Error(event.message))
          thread.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data)
          thread.postMessage(payload)
        })
      } finally {
        clearTimeout(timer)
        thread.terminate()
        URL.revokeObjectURL(url)
      }
    }, { worker, payload })
    console.log('pass', name, browser.version(), 'worker diagnostic_only', result)
  } finally {
    await browser.close()
  }
}

const [modulePath, fixturePath, expected, ...browsers] = process.argv.slice(2)
const fixture = readFileSync(fixturePath)
if (createHash('sha256').update(fixture).digest('hex') !== expected) throw Error('Changed NAM fixture')
const payload = {
  native: JSON.parse(readFileSync(0, 'utf8')),
  moduleBytes: readFileSync(modulePath).toString('base64'),
  modelBytes: fixture.toString('base64'),
}
console.log('pass node', process.version, 'diagnostic_only', await compare(payload))
for (const name of browsers) await browserRun(name, payload)

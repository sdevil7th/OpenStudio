// Isolated real editor with disposable fake ports. No hardware permissions.
import { chromium, firefox, webkit } from '@playwright/test'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = import.meta.dirname
const entry = resolve(root, 'virtual-controller.jsx')
const script = [
  'import "../studio.css"',
  'import {createRoot} from "react-dom/client"',
  'import Instruments from "./index"',
  'const root = createRoot(document.body)',
  'root.render(<Instruments onClose={() => root.unmount()} />)',
].join('\n')
const bundles = await build({ root, configFile: false, logLevel: 'warn', publicDir: false,
  plugins: [react(), tailwind(), { name: 'midi-check', resolveId(id) { if (id === entry) return id },
    load(id) { if (id === entry) return script } }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } } })
const files = new Map([bundles].flat().flatMap(o => o.output).map(file => ['/' + file.fileName, file]))
const main = [...files].find(([, f]) => f.isEntry)[0], css = [...files.keys()].find(p => p.endsWith('.css'))
const body = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<link rel="stylesheet" href="' + css + '"><script type="module" src="' + main + '"></script>'

function devices() {
  class Port extends EventTarget {
    state = 'connected'
    name = 'SyntheticController'.repeat(8)
    opened = 0
    closed = 0
    async open() { this.opened++ }
    async close() { this.closed++ }
    send(...bytes) {
      this.dispatchEvent(Object.assign(new Event('midimessage'), { data: Uint8Array.from(bytes) }))
    }
  }
  const keys = new Port(), pads = new Port()
  const access = Object.assign(new EventTarget(), { inputs: new Map([['a', keys], ['b', pads]]) })
  const requests = []
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async options => {
    requests.push(options)
    if (requests.length === 1) throw Error('Denied')
    return access
  } })
  Object.assign(window, { keys, pads, requests })
  // Suppress even the synthetic previews in this interaction test.
  AudioBufferSourceNode.prototype.start = () => {}
  AudioBufferSourceNode.prototype.stop = () => {}
}

for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch({ headless: true })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 320, height: 640 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(6000)
    await page.addInitScript(devices)
    await page.context().route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== 'https://studio.invalid' || route.request().method() !== 'GET') {
        errors.push('External request')
        return route.abort()
      }
      if (pathname === '/') return route.fulfill({ body, contentType: 'text/html' })
      const file = files.get(pathname)
      if (!file) return route.abort()
      return route.fulfill({ body: Buffer.from(file.code ?? file.source),
        contentType: pathname.endsWith('.wasm') ? 'application/wasm' : pathname.endsWith('.css') ? 'text/css' : 'text/javascript' })
    })
    await page.goto('https://studio.invalid/')
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const fits = () => page.locator('.os-midi').evaluate(el => el.scrollWidth <= el.clientWidth)
    await click('Step input')
    await click('MIDI')
    assert.equal(await page.evaluate(() => requests.length), 0)
    await click('Find MIDI inputs')
    await page.getByRole('alert').waitFor()
    await click('Find MIDI inputs')
    await page.getByLabel('MIDI input', { exact: true }).selectOption('1')
    await page.getByLabel('MIDI channel', { exact: true }).selectOption('2')
    assert(await fits())
    await click('Connect input')
    await button('Disconnect').waitFor()
    assert(await fits())
    await page.evaluate(() => pads.send(0x91, 60, 100))
    await click('Close MIDI')
    await page.evaluate(() => {
      keys.send(0x91, 60, 50)
      pads.send(0x90, 60, 51)
      pads.send(0x91, 60, 0)
      pads.send(0x91, 60, 87)
      pads.send(0x91, 62, 94)
    })
    assert.equal(await button('C4 step 1').getAttribute('aria-pressed'), 'true')
    assert.equal(await button('D4 step 2').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.getByLabel('Velocity', { exact: true }).inputValue(), '94')
    assert.equal(await button('Edit notes').textContent(), '2 notes')
    await click('Undo pattern change')
    assert.equal(await button('Edit notes').textContent(), '1 note')
    await click('Redo pattern change')
    assert.equal(await button('Edit notes').textContent(), '2 notes')
    await click('MIDI')
    await click('Record MIDI take')
    await page.getByText('Waiting for first note').waitFor()
    assert(await fits())
    await page.evaluate(()=>{
      pads.send(0x90, 67, 88) // unselected channel
      pads.send(0xb1, 11, 66)
      pads.send(0xe1, 0, 78)
      pads.send(0x91, 65, 103)
      pads.send(0xb1, 64, 127)
      pads.send(0x81, 65, 0)
    })
    await page.waitForFunction(()=>Number(document.querySelector('.os-midi progress').value)>=3)
    await page.evaluate(()=>pads.send(0xb1,64,0))
    await click('Stop take')
    await page.getByText('1 note · 2 controller points').waitFor()
    await click('Replace with take')
    assert.equal(await button('Edit notes').textContent(),'1 note')
    assert.equal(await button('F4 step 2').getAttribute('aria-pressed'),'true')
    await click('MIDI')
    await click('Edit controllers')
    assert.equal(await page.getByLabel('Controller value',{exact:true}).inputValue(),'66')
    await page.getByLabel('Controller lane').selectOption('bend')
    assert.equal(await page.getByLabel('Controller value',{exact:true}).inputValue(),'1792')
    await page.getByRole('dialog',{name:'MIDI',exact:true}).getByRole('button',{name:'Cancel'}).click()
    await click('Close MIDI')
    await click('Undo pattern change')
    assert.equal(await button('Edit notes').textContent(),'2 notes')
    await click('MIDI')
    await click('Record MIDI take')
    await page.getByText('Waiting for first note').waitFor()
    await page.evaluate(() => {
      pads.send(0x91, 64, 87)
      pads.state = 'disconnected'
      pads.dispatchEvent(new Event('statechange'))
      pads.state = 'connected'
      pads.send(0x91, 64, 99)
    })
    await page.getByText('MIDI input disconnected. Review the partial take before keeping it.').waitFor()
    await click('Cancel')
    await page.getByText('MIDI input disconnected.',{exact:true}).waitFor()
    await click('Close MIDI')
    assert.equal(await button('Edit notes').textContent(), '2 notes')
    await click('MIDI')
    await page.getByText('MIDI input disconnected.').waitFor()
    await click('Find MIDI inputs')
    await click('Connect input')
    await button('Disconnect').waitFor()
    await click('Close MIDI')
    await click('Close instruments')
    await click('Discard')
    await page.waitForFunction(() => window.keys.closed === 1)
    assert.deepEqual(await page.evaluate(() => [keys.opened, keys.closed, pads.opened, pads.closed]), [1, 1, 1, 1])
    assert.deepEqual(errors, [])
    console.log(engine.name(), browser.version(), 'pass')
  } finally { await browser.close() }
}

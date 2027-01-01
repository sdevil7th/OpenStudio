// Build this dialog in memory, without a dev server or writing to Studio dist.
// Use only the cached NAM example, never include a checkpoint in the bundle.
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium, webkit } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = import.meta.dirname
const fixture = resolve(root, '../../../build/_deps/neural_amp_modeler_core-src/example_models/wavenet_a1_standard.nam')
assert.equal(createHash('sha256').update(readFileSync(fixture)).digest('hex'),
  'ceb53469a19ce278e2235da982ae676cb8d5451a8de22a7ecc7a2617d07224d1')
const lstm = resolve(root, '../../../build/_deps/neural_amp_modeler_core-src/example_models/lstm.nam')
assert.equal(createHash('sha256').update(readFileSync(lstm)).digest('hex'),
  'df9f78c49f49c2bb32411df47e3f53746075adb206b92d017e06379d1e56234a')
const entry = resolve(root, 'virtual-entry.jsx')
const source = [
  'import "tailwindcss/preflight.css"',
  'import { createRoot } from "react-dom/client"',
  'import Processor from "./Processor"',
  'const tone = Float32Array.from({length:24000}, (_,i)=>0.125*Math.sin(2*Math.PI*i*436/48000))',
  'const original = tone.slice()',
  'const apply = async (name, [audio]) => {',
  '  if (audio.length!==tone.length || !audio.every(Number.isFinite) ||',
  '    !audio.some((x,i) => x!==tone[i]) || !tone.every((x,i)=>x===original[i])) throw Error("Invalid output")',
  '  document.title = name',
  '}',
  'createRoot(document.body).render(<Processor name="Probe" sound={[tone]} onClose={()=>{}} apply={apply} />)',
].join('\n')
const bundles = await build({ root, configFile: false, logLevel: 'warn', publicDir: false,
  plugins: [react(), { name: 'probe', resolveId(id) { if (id === entry) return id },
    load(id) { if (id === entry) return source } }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } } })
const files = new Map([bundles].flat().flatMap(o => o.output).map(file => ['/' + file.fileName, file]))
const main = [...files].find(([, f]) => f.isEntry)[0]
const css = [...files.keys()].find(p => p.endsWith('.css'))
const headers = readFileSync(resolve(root, '../static/_headers'), 'utf8').split('Content-Security-Policy: ')[1].split('\n')[0]
const body = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<link rel="stylesheet" href="' + css + '"><script type="module" src="' + main + '"></script>'

for (const browserType of [chromium, webkit]) {
  const browser = await browserType.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true, serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.context().route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== 'https://studio.invalid') { errors.push(origin); return route.abort() }
      if (pathname === '/') return route.fulfill({ body, contentType: 'text/html',
        headers: { 'Content-Security-Policy': headers } })
      const asset = files.get(pathname)
      if (!asset) return route.abort()
      return route.fulfill({ body: Buffer.from(asset.code ?? asset.source),
        contentType: pathname.endsWith('.wasm') ? 'application/wasm' : pathname.endsWith('.css') ? 'text/css' : 'text/javascript' })
    })
    const tap = name => page.getByRole('button', { name, exact: true }).tap()
    const result = async title => {
      await tap('Render')
      await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.textContent === 'Apply').disabled)
      await tap('Apply')
      await page.waitForFunction(value => document.title === value, title)
      assert(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
    }
    try {
      await page.goto('https://studio.invalid/')
      await page.getByLabel('100 Hz').press('ArrowRight')
      await result('Probe · FX')
      await page.reload()
      await tap('Pitch')
      await tap('Analyze pitch')
      await tap('Raise target')
      await result('Probe · Pitch')
      await page.reload()
      await tap('NAM')
      const input = page.getByLabel('Choose NAM capture')
      await input.setInputFiles({ name: 'bad.nam', mimeType: 'application/json', buffer: Buffer.from('{}') })
      await page.locator('.fx-error').waitFor()
      await input.setInputFiles(fixture)
      await page.getByText('wavenet_a1_standard.nam').waitFor()
      await result('Probe · NAM')
      await page.reload()
      await tap('NAM')
      await input.setInputFiles(lstm)
      await page.getByText('lstm.nam').waitFor()
      await page.getByText(/Linked amp .* LSTM 1×3/).waitFor()
      await result('Probe · NAM')
      assert.deepEqual(errors, [])
      console.log('pass', browserType.name(), browser.version(), 'rack, pitch, invalid capture, A1 and 1×3 LSTM render, unchanged input')
    } catch (error) {
      console.error(errors, await page.locator('.fx-footer').textContent({ timeout: 500 }).catch(() => 'No dialog'))
      throw error
    }
  } finally { await browser.close() }
}

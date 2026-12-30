// Called by native_roundtrip.py with a synthetic project in a fresh QA directory.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { verifyTestBundle } from './qa_bundle.mjs'
import { serve } from './static_browser.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'

const { chromium, webkit, firefox } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')
const root = resolve(process.argv[2])
const voice = process.argv[3]
if (voice) assert(['synth', 'piano', 'drums', 'dls', 'sampler'].includes(voice))
const bundle = verifyTestBundle()
const descriptor = await readFile(resolve(root, 'template.osproj'))
const mappedEffects = !voice ? /^Outputs 1–2 · .*AmpliTube 5/
  : JSON.parse(descriptor).tracks[0].trackFXPaths[0] === 'OpenStudio Gain Phase'
    ? /^Outputs 1–2 · .*Gain Phase.*Graphic EQ/
    : /^Outputs 1–2 · .*aufx,hpas,appl.*aufx,lpas,appl/
const signal = Buffer.alloc(44 + 48000 * 4)
signal.write('RIFF')
signal.writeUInt32LE(signal.length - 8, 4)
signal.write('WAVEfmt ', 8)
signal.writeUInt32LE(16, 16)
signal.writeUInt16LE(1, 20)
signal.writeUInt16LE(2, 22)
signal.writeUInt32LE(48000, 24)
signal.writeUInt32LE(192000, 28)
signal.writeUInt16LE(4, 32)
signal.writeUInt16LE(16, 34)
signal.write('data', 36)
signal.writeUInt32LE(signal.length - 44, 40)
// One second of bounded broadband excitation with silent edges. No recorded content.
let seed = 71
for (let frame = 4800; frame < 43200; frame++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  const n = (seed >>> 20) - 2048
  signal.writeInt16LE(n, 44 + frame * 4)
  signal.writeInt16LE(n, 46 + frame * 4)
}
const server = createServer((req, res) => serve(bundle, req, res)).listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  for (const [engine, width] of [[chromium, 320], [webkit, 390], [firefox, 1024]]) {
    const browser = await engine.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, serviceWorkers: 'block' })
      const errors = []
      page.on('pageerror', () => errors.push('page error'))
      await page.context().route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin === origin || url.protocol === 'data:') return route.continue()
        errors.push('unexpected external request')
        return route.abort()
      })
      const click = name => page.getByRole('button', { name, exact: true }).click()
      await page.goto(origin)
      if (voice) {
        await click('Instruments & drums')
        if (voice === 'drums') await click('Drums')
        await click(voice === 'drums' ? 'Kick step 2' : 'C4 step 2')
        await page.getByRole('dialog', {name:'Instruments', exact:true}).getByRole('button', { name:'Add track', exact:true }).click()
      } else {
        await page.getByLabel('Import audio file').setInputFiles({ name: 'Probe.wav', mimeType: 'audio/wav', buffer: signal })
      }
      await page.locator('.audio-clip').waitFor()
      await click('Export')
      await page.getByText('Use desktop plug-ins', { exact: true }).click()
      await page.getByLabel('Plug-in template').setInputFiles({
        name: 'template.osproj', mimeType: 'application/octet-stream', buffer: descriptor,
      })
      const target = page.getByLabel(voice ? /^Send .+ to$/ : 'Send Probe to')
      await target.selectOption(voice ? 'keys' : 'amp')
      // The template list also names the FX before a mapping exists. Check
      // both the mapped count and the chain shown for this destination.
      await page.getByRole('status').filter({hasText: /^Mapped 1 of 1\./}).waitFor()
      await page.getByText(mappedEffects).waitFor()
      const download = page.waitForEvent('download')
      await click('Export mapped tracks · ZIP')
      await writeFile(resolve(root, engine.name() + '.zip'), await readFile(await (await download).path()), { flag: 'wx' })
      assert.deepEqual(errors, [])
      console.log(engine.name(), voice || 'mapped audio', bundle.digest)
    } finally { await browser.close() }
  }
} finally { server.close() }

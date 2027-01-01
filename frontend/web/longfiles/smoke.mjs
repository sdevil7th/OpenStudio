// Exercise actual browser File and Blob implementations without a server, microphone or signal files.
import { build } from 'vite'
import { chromium, firefox, webkit } from '@playwright/test'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const encrypted = process.argv.includes('--private')
const frames = (encrypted && !process.argv.includes('--full') ? 2 : 15) * 60 * 48000
const root = import.meta.dirname
const entry = resolve(root, 'virtual-entry.js')
const result = await build({
  root, publicDir: false, configFile: false, logLevel: 'warn',
  plugins: [{ name: 'long-test', resolveId(file) { if (file === entry) return file },
    load(file) {
      if (file === entry) return [
        'import { decodeWav } from "./wav"',
        'import { archiveAsync, unpack } from "../archive"',
        'import { addTake, blank, edit, isDisk, readFrames } from "../session"',
        'import { newCode, importCode, seal, unseal, verifyPrivate, ledgerHash } from "../sync/private"',
        'window.features = { decodeWav, archiveAsync, unpack, addTake, blank, edit, isDisk, readFrames,',
        ' newCode, importCode, seal, unseal, verifyPrivate, ledgerHash }',
      ].join('\n')
    },
  }],
  build: { write: false, rollupOptions: { input: entry } },
})
const body = [result].flat().flatMap(o => o.output).find(o => o.isEntry).code
for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch({ headless: true })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url === 'https://studio.invalid/') return route.fulfill({
        contentType: 'text/html', body: '<!doctype html><script type="module" src="/entry.js"></script>',
      })
      if (url === 'https://studio.invalid/entry.js') return route.fulfill({ contentType: 'text/javascript', body })
      return route.abort()
    })
    await page.goto('https://studio.invalid/')
    const metrics = await page.evaluate(async ({ frames, encrypted }) => {
      const { decodeWav, archiveAsync, unpack, addTake, blank, edit, isDisk, readFrames } = window.features
      const start = performance.now()
      const readLimit = encrypted ? 4 * 1024 * 1024 + 28 : 1024 * 1024
      const size = frames * 2
      const header = new Uint8Array(44)
      for (const [offset, id] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) header.set(new TextEncoder().encode(id),offset)
      const view = new DataView(header.buffer)
      for (const [at,value] of [[4,size+36],[16,16],[24,48000],[28,96000],[40,size]]) view.setUint32(at,value,true)
      for (const [at,value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(at,value,true)
      // A repeating analytical test ramp with discontinuities inside every processing page.
      const count = 65521, block = new Blob([Int16Array.from({ length: count }, (_,i) => i - 32768)])
      const input = new File([header, ...Array(Math.floor(frames / count)).fill(block), block.slice(0, (frames % count) * 2)], 'probe.wav')
      let maxRead = 0
      const read = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = function() {
        if (this.size > readLimit) throw Error('Read exceeded the page budget.')
        maxRead = Math.max(maxRead, this.size)
        return read.call(this)
      }
      const source = await decodeWav(input)
      const made = performance.now()
      let doc = addTake(blank(), 'probe', 'Test', 0, source.frames)
      const clip = doc.tracks[0].clips[0].id
      doc = edit(edit(doc,clip,'trim-start',123),clip,'split',65539)
      const bundle = await archiveAsync(doc, new Map([['probe', source]]))
      const zipped = performance.now()
      let incoming = bundle
      if (encrypted) {
        const { newCode, importCode, seal, unseal, verifyPrivate, ledgerHash } = window.features
        const code = newCode()
        const protectedFile = await seal(bundle, await importCode(code))
        const expected = await ledgerHash(protectedFile)
        const saved = new File([protectedFile], 'session.osprivate')
        if (expected !== await ledgerHash(saved, expected)) throw Error('Ledger mismatch')
        if (await saved.slice(0,8).text() !== 'OSPRIV02') throw Error('Unexpected envelope')
        const key = await importCode(code)
        await verifyPrivate(saved, key)
        incoming = await unseal(saved, key)
      }
      const restored = await unpack(new File([incoming], 'session.zip'))
      const reopened = performance.now()
      const take = restored.media.get('probe')
      const length = isDisk(take) ? take.frames : take[0].length
      if ((size*2 > 64*1024*1024 && !isDisk(take)) || length !== frames || restored.media.size !== 1 ||
          restored.doc.tracks[0].clips[1].offset !== 65539) throw Error('Archive changed the session.')
      for (let first = 0; first < frames; first += 65536) {
        const [pcm] = await readFrames(take, first, Math.min(frames - first, 65536))
        for (let i = 0; i < pcm.length; i++) {
          if (pcm[i] !== (((first+i) % count) - 32768) / 32768) throw Error('Wrong sample at ' + (first+i))
        }
      }
      return { frames, encrypted, maxRead, bytes: bundle.size, importMs: Math.round(made-start),
        exportMs: Math.round(zipped-made), reopenMs: Math.round(reopened-zipped), allSamplesVerified: true }
    }, { frames, encrypted })
    assert.equal(metrics.frames, frames)
    console.log('pass', engine.name(), browser.version(), JSON.stringify(metrics))
  } finally { await browser.close() }
}

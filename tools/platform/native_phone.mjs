// Called by native_phone.py with a synthetic project in a fresh QA directory.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { verify, readBundle } from './static_release.mjs'
import { serve } from './static_browser.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'

const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')
const root = resolve(process.argv[2])
const bundle = verify(readBundle('frontend/dist-web'))
const { execFileSync } = await import("node:child_process")
const signal = Buffer.alloc(44 + 96000 * 4)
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
// Two seconds of bounded broadband excitation with silent edges. No recorded content.
let seed = 71
for (let frame = 4800; frame < 91200; frame++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  const n = (seed >>> 20) - 2048
  signal.writeInt16LE(n, 44 + frame * 4)
  signal.writeInt16LE(-n, 46 + frame * 4)
}
const server = createServer((req, res) => serve(bundle, req, res)).listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const engine = chromium, width = 390
  {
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
      await page.getByLabel('Import audio file').setInputFiles({
        name:'Stereo.wav',mimeType:'audio/wav',buffer:signal,
      })
      await page.locator('.audio-clip').waitFor()
      async function download(name) {
        await click('Export')
        const download = page.waitForEvent('download')
        await click(name)
        return readFile(await (await download).path())
      }
      await writeFile(resolve(root,'phone.zip'),await download('Desktop mix + tracks · ZIP'),{flag:'wx'})
      const [project,mix] = JSON.parse(execFileSync(process.env.PYTHON,['tools/platform/native_phone.py','--render',root],
        {encoding:'utf8', timeout:130000}))
      const rendered = await readFile(resolve(root,'recalled.wav'))
      const edited = await readFile(mix)
      const original = await readFile(resolve(root,'media/studio-reference.wav'))
      const pcm = (file,frames) => {
        assert.equal(file.toString('ascii',0,4),'RIFF')
        assert.equal(file.toString('ascii',8,12),'WAVE')
        let fmt = false
        for (let pos = 12; pos + 8 <= file.length;) {
          const type=file.toString('ascii',pos,pos+4)
          const length=file.readUInt32LE(pos+4)
          const at=pos+8
          assert(at+length<=file.length)
          if (type==='fmt ') {
            assert.equal(file.readUInt16LE(at+2),2)
            assert.equal(file.readUInt32LE(at+4),48000)
            assert.equal(file.readUInt16LE(at+14),32)
            assert.equal(file.readUInt16LE(at)===65534 ? file.readUInt16LE(at+24) : file.readUInt16LE(at),3)
            fmt=true
          }
          if (type==='data') {
            assert(fmt)
            assert.equal(length,8*frames)
            return file.subarray(at,at+length)
          }
          pos=at+length+(length%2)
        }
        throw Error('Missing data chunk')
      }
      const source=pcm(original,96000), recalled=pcm(rendered,96000), returned=pcm(edited,240000)
      let peak=0, delta=0, gainError=0
      for (let i=0;i<source.length;i+=4) {
        const value=source.readFloatLE(i)
        peak=Math.max(peak,Math.abs(value))
        delta=Math.max(delta,Math.abs(value-recalled.readFloatLE(i)))
        gainError=Math.max(gainError,Math.abs(value*10**(-6/20)-returned.readFloatLE(i)))
      }
      for (let i=source.length;i<returned.length;i+=4) assert(Math.abs(returned.readFloatLE(i))<1e-7)
      console.log({peak,delta,gainError})
      assert(peak>.01 && delta<1e-6 && gainError<1e-6)
      await click('Export')
      await click('Bring back desktop mix')
      await page.getByLabel('Collected session.osproj').setInputFiles(project)
      await page.getByLabel('StudioMix WAV').setInputFiles(mix)
      page.once('dialog', d => d.message().includes('stays in Project library') ? d.accept() : d.dismiss())
      await click('Check files')
      const restored=()=>page.getByLabel('Tempo in beats per minute',{exact:true}).evaluate(el=>el.value)
      await page.getByText('Desktop mix saved locally.').waitFor({timeout:5000})
      assert.equal(await restored(),'131.5')
      await page.reload()
      await page.locator('.audio-clip').waitFor()
      assert.equal(await restored(),'131.5')
      const result=await download('Stereo mix · WAV')
      assert.equal(result.length,44+240000*4)
      let diff=0
      for(let i=0;i<returned.length;i+=4) {
        diff=Math.max(diff,Math.abs(returned.readFloatLE(i)-result.readInt16LE(44+i/2)/32768))
      }
      console.log({reopened16BitDelta:diff})
      assert(diff<=1/32768)
      assert.deepEqual(errors,[])
    } finally { await browser.close() }
  }
} finally { server.close() }

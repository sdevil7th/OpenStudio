// Exercise the actual bundled editor in a disposable browser, with simulated
// microphone input only. Never reuse a profile or the developer's Studio origin.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { readBundle, verify } from './static_release.mjs'
import { serve } from './static_browser.mjs'
const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')
const seconds = Number(process.argv[2] ?? 900)
const tracks = Number(process.argv[3] ?? 15)
assert(Number.isInteger(seconds) && seconds > 0 && seconds <= 900)
assert(Number.isInteger(tracks) && tracks >= 1 && tracks <= 31)
const bundle = verify(readBundle('frontend/dist-web'))
const server = createServer((req, res) => serve(bundle, req, res)).listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio', '--enable-precise-memory-info'] })
  const page = await browser.newPage({ viewport: { width: 412, height: 855 } })
  const errors = []
  const control = name => page.getByRole('button', { name, exact: true })
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error') console.error(m.text()) })
  console.log({ digest: bundle.digest, seconds, tracks, browser: browser.version(), input: 'synthetic' })
  await page.goto(origin)
  await control('Session options').waitFor()
  await page.evaluate(async ({ seconds, tracks }) => {
    await navigator.serviceWorker.ready
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('openstudio-workspace')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const tx = db.transaction(['info','audio'], 'readwrite')
    const done = new Promise((resolve,reject) => { tx.oncomplete = resolve; tx.onabort = reject })
    const doc = { name: 'Soak', id: 'qa', tracks: [] }
    const frames = 48000 * (seconds + 2)
    // Four mono sources shared across independent timeline clips, plus the new mic take.
    for (let i = 0; i < tracks; i++) {
      const asset = 's' + (i % 4)
      if (i < 4) {
        const pulse = new Float32Array(48000)
        pulse[3000*i] = 0.0125
        const piece = new Blob([pulse])
        tx.objectStore('audio').add({ kind:'pcm-f32', frames, planes:[new Blob(Array(seconds+2).fill(piece))] },asset)
      }
      const id = 'channel' + i
      doc.tracks.push({ name:id, id, color:'#4dacff', muted:false, soloed:false, volume:.75,
        clips:[{ asset,id:'clip'+i,name:id,start:0,offset:0,length:frames }] })
    }
    tx.objectStore('info').add({ revision:1, doc },'head')
    await done
    db.close()
  },{ seconds, tracks })
  await page.context().setOffline(true)
  await page.reload()
  await page.locator('.audio-clip').first().waitFor()
  await control('Record take').click()
  await control('Stop recording').waitFor({ timeout: 15000 })
  const started = Date.now()
  let logged = -1
  for (;;) {
    await page.waitForTimeout(500)
    const elapsed = (Date.now() - started) / 1000
    const pos = await page.locator('.clock').textContent()
    const [m,s] = pos.split(':').map(Number)
    const at = 60*m+s
    if (Math.floor(at/30) !== logged) {
      logged = Math.floor(at/30)
      console.log({ elapsed, pos, heap: await page.evaluate(() => performance.memory?.usedJSHeapSize) })
    }
    if (await page.getByRole('alert').count()) throw Error(await page.getByRole('alert').textContent())
    assert(await control('Stop recording').isVisible(), 'Unexpected capture stop')
    assert(elapsed < seconds * 1.35 + 10, 'Capture made insufficient progress')
    if (at >= seconds) break
  }
  await control('Stop recording').click()
  await page.locator('.audio-clip').nth(tracks).waitFor({ timeout: 60000 })
  await page.reload()
  await page.locator('.audio-clip').nth(tracks).waitFor({ timeout: 60000 })
  const result = await page.evaluate(async () => {
    const request = r => new Promise((resolve,reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const db = await request(indexedDB.open('openstudio-workspace'))
    const tx = db.transaction(['info','audio','chunks'])
    const {doc} = await request(tx.objectStore('info').get('head'))
    const clip = doc.tracks.at(-1).clips[0]
    const src = await request(tx.objectStore('audio').get(clip.asset))
    const pending = await request(tx.objectStore('chunks').count())
    db.close()
    // Short takes can use the regular in-memory channel representation.
    const bytes=Array.isArray(src) ? src[0].byteLength : src.planes[0].size
    return { tracks:doc.tracks.length, frames:clip.length, bytes, pending }
  })
  assert.equal(result.tracks, tracks + 1)
  assert(result.frames >= seconds * 48000 && result.frames <= (seconds+3) * 48000)
  assert.equal(result.bytes,result.frames*4)
  assert.equal(result.pending,0)
  if (process.argv.includes('--playback')) {
    await control('Mixer and recording settings').click()
    await control('Return to start').click()
    await control('Play').click()
    const meter = page.getByRole('meter',{name:'Master output peak'})
    await meter.waitFor({timeout:12000})
    assert.equal(await page.getByRole('meter',{name:/output peak$/}).count(),tracks+2)
    // Catch missed page deadlines and transport resets across multiple page turns.
    // All audio stays muted on the host. A meter is a signal-path check only.
    const end = Date.now()+14000
    let last=-1, peak=-60
    while(last < Math.min(4,seconds)) {
      assert(Date.now()<end, 'Playback stalled')
      await page.waitForTimeout(90)
      const problem=await page.getByRole('alert').allTextContents()
      assert.deepEqual(problem,[])
      assert(await control('Stop').isEnabled(), 'Playback stopped early')
      const [m,s]=(await page.locator('.clock').textContent()).split(':').map(Number)
      const at=60*m+s
      assert(at>=last, 'Playhead moved backwards')
      last=at
      peak=Math.max(peak,await meter.evaluate(element=>element.value))
    }
    await control('Stop').click()
    await meter.waitFor({state:'detached'})
    assert(peak>-60,'No master signal')
    console.log({playbackSeconds:last,peakDb:peak,measurement:'diagnostic_only'})
  }
  assert.deepEqual(errors,[])
  console.log({ status:'pass', ...result })
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}

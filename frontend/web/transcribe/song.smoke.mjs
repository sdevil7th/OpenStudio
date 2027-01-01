import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium, firefox, webkit } from '@playwright/test'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { longScript, verifyDuration } from './duration.mjs'

// Use the real Analysis sheet contents, model, workers, audio slices and
// instrument renderer. The browser receives only these in-memory assets.
const root = import.meta.dirname
const entry = resolve(root, 'virtual-analysis.jsx')
const full = process.argv[2] === '--long'
const engines = [chromium,webkit,firefox]
const requested = process.argv[3] ?? 'chromium'
const browsers = full ? engines.filter(engine=>engine.name()===requested) : engines
assert(browsers.length,'Choose chromium, webkit or firefox after --long')
const script = full ? longScript : [
  'import "../studio.css"',
  'import { Analysis } from "../Analysis"',
  'import { diskCopy, blank, addTake, RATE, validate } from "../session"',
  'import { createRoot } from "react-dom/client"',
  'const samples = Float32Array.from({length:11*RATE},(_,i)=>0.4*Math.sin(2*Math.PI*440*i/RATE))',
  'const doc = addTake(blank(),"test","Tone",RATE,location.search==="?short" ? RATE : 10*RATE)',
  'const clip = doc.tracks[0].clips[0]',
  'clip.offset = 100',
  'const current = {doc,media:new Map([["test",diskCopy([samples,samples])]])}',
  'const insert = async ({doc,media},id) => { validate(doc,media); window.inserted={doc,id,assets:media.size} }',
  'const notes = pattern => { window.shortPattern = pattern }',
  'const budget = location.search==="?small" ? 1 : 67108864',
  'const save = async (file,name) => { window.saved = {name,type:file.type,bytes:Array.from(new Uint8Array(await file.arrayBuffer()))} }',
  'createRoot(document.getElementById("root")).render(<Analysis save={save} budget={budget} current={current} clip={clip} notes={notes} insertNotes={insert} />)',
].join('\n')
const bundles = await build({
  root, publicDir:false, configFile:false, logLevel:'warn',
  plugins:[react(),tailwind(),{name:'test-analysis',resolveId(id){if(id===entry)return id},
    load(id){if(id===entry)return script}}],
  build:{write:false,assetsInlineLimit:0,rollupOptions:{input:entry}},
})
const files = new Map([bundles].flat().flatMap(o=>o.output).map(file=>['/'+file.fileName,file]))
const main = [...files].find(([,file])=>file.isEntry)[0]
const css = [...files.keys()].find(path=>path.endsWith('.css'))
const html = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<link rel="stylesheet" href="'+css+'"><dialog class="sheet p-4" open id="root"></dialog>'+
  '<script type="module" src="'+main+'"></script>'
const headers = {
  'Cross-Origin-Opener-Policy':'same-origin',
  'Cross-Origin-Embedder-Policy':'require-corp',
}

for (const engine of browsers) {
  const browser = await engine.launch({headless:true})
  try {
    const page = await browser.newPage({viewport:{width:320,height:640},serviceWorkers:'block'})
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    await page.context().route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.origin!=='https://studio.invalid' || route.request().method()!=='GET') {
        errors.push('Unexpected outbound request')
        return route.abort()
      }
      if (url.pathname==='/') return route.fulfill({body:html,headers,contentType:'text/html'})
      const file = files.get(url.pathname)
      if (!file) return route.abort()
      const contentType = url.pathname.endsWith('.wasm') ? 'application/wasm' :
        url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'
      return route.fulfill({body:Buffer.from(file.code ?? file.source),contentType,
        headers:{...headers,'Cache-Control':'public, max-age=31536000, immutable'}})
    })
    const button = name => page.getByRole('button',{name,exact:true})
    const detect = () => button('Detect notes locally').click()
    await page.goto('https://studio.invalid/')
    if (full) {
      await verifyDuration(page,engine.name(),browser.version())
      assert.deepEqual(errors,[])
      continue
    }
    await detect()
    await button('Cancel').click()
    await page.getByText('Cancelled. No track was added.').waitFor()
    assert.equal(await page.evaluate(()=>window.inserted),undefined)
    await detect()
    const add = button('Add all notes as a track')
    await add.waitFor()
    assert.equal(await page.locator('#root').evaluate(el=>el.scrollWidth<=el.clientWidth),true)
    await page.getByLabel('Instrument',{exact:true}).selectOption('pad')
    const review = page.getByLabel('Review',{exact:true})
    await review.selectOption('1')
    assert.match(await review.locator('option:checked').textContent(),/1 note$/)
    await page.getByText('Notes in this section').click()
    await page.getByRole('cell',{name:'A4',exact:true}).first().waitFor()
    await add.click()
    await page.waitForFunction(()=>!!window.inserted)
    const {doc,id} = await page.evaluate(()=>window.inserted)
    assert.equal(doc.tracks.length,2)
    const clips = doc.tracks[1].clips
    assert.equal(id,clips[0].id)
    assert.deepEqual(clips.map(c=>c.start),[48000,432000])
    assert.deepEqual(clips.map(c=>c.pattern.voice),['pad','pad'])
    await page.goto('https://studio.invalid/?short')
    await detect()
    await button('Review notes').click()
    const notes = await page.evaluate(()=>window.shortPattern.notes)
    assert(notes.some(n=>n.pitch===69))
    await page.goto('https://studio.invalid/?small')
    await detect()
    await page.getByRole('alert').filter({hasText:'save just the MIDI notes'}).waitFor()
    assert.equal(await add.count(),0)
    await button('Save detected notes · MIDI').click()
    await page.waitForFunction(()=>!!window.saved)
    const file = await page.evaluate(()=>window.saved)
    assert.equal(file.name,'OpenStudio-Notes.mid')
    assert.equal(file.type,'audio/midi')
    assert.deepEqual(file.bytes.slice(0,4),[77,84,104,100])
    assert.equal(await page.evaluate(()=>window.inserted),undefined)
    assert.deepEqual(errors,[])
    console.log('pass',engine.name(),browser.version(),'abort · two sections · short review · MIDI-only')
  } finally { await browser.close() }
}

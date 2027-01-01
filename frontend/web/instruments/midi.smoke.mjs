// Isolated editor build. No server, hardware or real device permissions.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { chromium, firefox, webkit } from '@playwright/test'

const root = import.meta.dirname
const entry = resolve(root, 'virtual-entry.jsx')
const result = await build({
  root, publicDir: false, configFile: false, logLevel: 'warn',
  plugins: [react(), tailwind(), {
    name: 'instrument-test',
    resolveId(id) { if (id === entry) return id },
    load(id) {
      if (id === entry) return [
        'import "../studio.css"',
        'import Instruments from "./index"',
        'import { Player } from "./player"',
        'Player.prototype.audition = async () => {}',
        'const meter=location.search.includes("waltz") ? {numerator:3,denominator:8,accents:[true,false,true]} : undefined',
        'import { blank } from "../session"',
        'import { sessionMidi } from "./sessionMidi"',
        'const commit = async ({doc,media},selected) => { window.arranged = {doc, assets:media.size, selected, bytes:Array.from(new Uint8Array(await sessionMidi(doc).arrayBuffer()))} }',
        'const context = {state:{doc:blank(),media:new Map()},frame:48000,budget:67108864,commit}',
        'import { createRoot } from "react-dom/client"',
        'const save = async (file, name) => { window.midi = { name, type:file.type, bytes:Array.from(new Uint8Array(await file.arrayBuffer())) } }',
        'const add = async (name, [pcm], pattern) => { window.rendered = { name, frames:pcm.length, pattern, signal:pcm.some(n => n !== 0) } }',
        'createRoot(document.getElementById("root")).render(<Instruments meter={meter} context={context} save={save} add={add} onClose={() => { window.saved = true }} />)',
      ].join('\n')
    },
  }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } },
})
const files = [result].flat().flatMap(o => o.output)
const src = files.find(f => f.isEntry).fileName
const css = files.filter(f => f.fileName.endsWith('.css')).map(f => '<link rel="stylesheet" href="/'+f.fileName+'">').join('')
const html = '<!doctype html>' + css + '<div id="root"></div><script type="module" src="/' + src + '"></script>'

// Two separate one-note channels on different tracks. 100 BPM, 96 PPQ.
const bytes = Buffer.from([
  77,84,104,100,0,0,0,6,0,1,0,2,0,96,
  77,84,114,107,0,0,0,19, 0,255,81,3,9,39,192, 0,153,42,79,24,137,42,0,0,255,47,0,
  77,84,114,107,0,0,0,23, 0,195,33,0,179,64,127,24,147,36,38,48,131,36,0,24,179,64,0,0,255,47,0,
])

for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch({ headless:true })
  try {
    const page = await browser.newPage({ viewport: { width:320, height:640 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://studio.invalid') return route.abort()
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:html})
      const file = files.find(f => '/' + f.fileName === url.pathname)
      if (!file) return route.abort()
      const contentType = file.type === 'chunk' ? 'text/javascript' :
        file.fileName.endsWith('.css') ? 'text/css' : file.fileName.endsWith('.js') ? 'text/javascript' : 'application/wasm'
      return route.fulfill({contentType, body:Buffer.from(file.code ?? file.source)})
    })
    const button = name => page.getByRole('button',{ name, exact:true })
    const picker = page.locator('.os-midi input[type=file]')
    const overflow = selector => page.locator(selector).evaluate(node => node.scrollWidth-node.clientWidth)
    await page.goto('https://studio.invalid/')
    await button('C4 step 1').click()
    assert.equal(await overflow('.os-instrument'), 0)
    await button('MIDI').click()
    await picker.setInputFiles({name:'bad.mid',mimeType:'audio/midi',buffer:bytes.subarray(0,-5)})
    await page.locator('.os-midi [role="alert"]').waitFor()
    await page.keyboard.press('Escape')
    await button('MIDI').click()
    await picker.setInputFiles({name:'parts.mid',mimeType:'audio/midi',buffer:bytes})
    await page.getByLabel('Track and channel').selectOption('1')
    assert.equal(await page.getByLabel('Use sustain pedal').isChecked(),true)
    await page.getByLabel('Use sustain pedal').uncheck()
    assert.equal(await overflow('.os-midi'), 0)
    assert.equal(await page.getByRole('combobox',{name:'Sound',exact:true}).inputValue(), 'bass')
    await button('Replace pattern').click()
    assert.equal(await button('C2 step 2').getAttribute('aria-pressed'), 'true')
    await button('Undo pattern change').click()
    assert.equal(await button('C4 step 1').getAttribute('aria-pressed'), 'true')
    await button('Redo pattern change').click()
    await page.setViewportSize({width:1024,height:768})
    await button('MIDI').click()
    await button('Export MIDI').click()
    await page.waitForFunction(() => !!window.midi)
    const file = await page.evaluate(() => window.midi)
    assert.equal(file.name, 'OpenStudio-Bass.mid')
    assert.equal(file.type, 'audio/midi')
    assert.equal(Buffer.from(file.bytes).subarray(0,4).toString(), 'MThd')
    await button('MIDI').click()
    await picker.setInputFiles({name:file.name,mimeType:file.type,buffer:Buffer.from(file.bytes)})
    await button('Replace pattern').click()
    await button('Add track').click()
    await page.waitForFunction(() => window.saved)
    const output = await page.evaluate(() => window.rendered)
    assert.deepEqual(output.pattern, { version:1, bars:1, tempo:100, voice:'bass',
      notes:[{pitch:36, velocity:38, step:1, length:2}] })
    assert.equal(output.frames, 115200)
    assert.equal(output.signal, true)

    await page.setViewportSize({width:320,height:640})
    await page.reload()
    await button('C4 step 1').click()
    await button('MIDI').click()
    await picker.setInputFiles({name:'parts.mid',mimeType:'audio/midi',buffer:bytes})
    await button('Import song · 1 bar').click()
    assert.equal(await overflow('.os-midi'), 0)
    assert.equal(await button('Add song').isDisabled(), true)
    await page.getByLabel('Discard my unsaved grid',{exact:false}).check()
    await page.getByRole('checkbox',{name:'Track 1 · Ch 10'}).uncheck()
    assert.equal(await page.getByLabel('Sound for Track 1 · Ch 10').isDisabled(),true)
    await button('Clear').click()
    assert.equal(await button('Add song').isDisabled(),true)
    await button('Select all').click()
    await page.getByLabel('Sound for Track 2 · Ch 4').selectOption('bell')
    await button('Add song').click()
    await page.waitForFunction(() => window.saved)
    const song = await page.evaluate(() => window.arranged)
    assert.equal(song.assets,2)
    assert.equal(song.selected,song.doc.tracks[0].clips[0].id)
    assert.equal(song.doc.tempo,100)
    assert.deepEqual(song.doc.tracks.map(t=>t.clips[0].pattern.voice),['drums','bell'])
    assert.deepEqual(song.doc.tracks.map(t=>t.clips[0].start),[48000,48000])
    assert.equal(song.doc.tracks[1].clips[0].pattern.notes[0].length,3)
    assert.deepEqual(song.bytes.slice(8,12),[0,1,0,3])

    await page.reload()
    await button('Lead').click()
    await button('C4 step 1').click()
    await button('MIDI').click()
    await button('Repeat on timeline').click()
    await page.getByLabel('Repetitions').fill('513')
    assert.equal(await button('Add sequence').isDisabled(),true)
    await page.getByLabel('Repetitions').fill('12')
    assert.equal(await overflow('.os-midi'),0)
    await button('Add sequence').click()
    await page.waitForFunction(() => window.saved)
    const sequence = await page.evaluate(() => window.arranged)
    assert.equal(sequence.assets,1)
    const clips = sequence.doc.tracks[0].clips
    assert.equal(clips.length,12)
    assert.equal(clips[0].pattern.voice,'lead')
    assert.equal(clips[11].start,48000+11*96000)
    // Exercise touch-only selection, velocity, length, deletion and command replay.
    await page.goto('https://studio.invalid/?waltz')
    assert.equal(await button('Start entry at step 7').getAttribute('data-bar'),'true')
    assert.equal(await page.getByLabel('Pattern length').inputValue(),'1')
    for (const name of ['C4 step 1','D4 step 2','F4 step 5','Select notes','C4 step 1','C4 step 3'])
      await button(name).click()
    const state=(name,field='aria-pressed')=>button(name).getAttribute(field)
    assert.equal(await state('C4 step 3'),'false')
    assert.equal(await state('D4 step 2','data-selected'),'false')
    assert.equal(await state('F4 step 5','data-selected'),'true')
    assert.equal(await overflow('.os-instrument'),0)
    assert.equal(await overflow('.os-entry'),0)
    await button('Edit notes').click()
    await page.getByLabel('Operation').selectOption('ramp')
    await page.getByLabel('Starting velocity').fill('30')
    await page.getByLabel('Ending velocity').fill('90')
    await button('Apply note changes').click()
    assert.match(await state('C4 step 1','aria-description'),/Velocity 30 /)
    assert.match(await state('D4 step 2','aria-description'),/Velocity 96 /)
    assert.match(await state('F4 step 5','aria-description'),/Velocity 90 /)
    await page.getByLabel('Velocity',{exact:true}).press('End')
    assert.match(await state('C4 step 1','aria-description'),/Velocity 127 /)
    assert.match(await state('F4 step 5','aria-description'),/Velocity 127 /)
    assert.match(await state('D4 step 2','aria-description'),/Velocity 96 /)
    await button('Undo pattern change').click()
    assert.match(await state('C4 step 1','aria-description'),/Velocity 30 /)
    assert.match(await state('F4 step 5','aria-description'),/Velocity 90 /)
    await page.getByLabel('Note length').selectOption('2')
    assert.equal(await state('C4 step 2'),'true')
    assert.equal(await state('F4 step 6'),'true')
    assert.equal(await state('D4 step 3'),'false')
    await button('Undo pattern change').click()
    assert.equal(await state('C4 step 2'),'false')
    assert.equal(await state('F4 step 6'),'false')
    await button('Redo pattern change').click()
    await button('Next steps').click()
    await button('Octave up').click()
    await button('Previous steps').click()
    await button('Octave down').click()
    assert.equal(await state('C4 step 2','data-selected'),'true')
    await button('Delete selected notes').click()
    assert.equal(await state('F4 step 5'),'false')
    assert.equal(await state('D4 step 2'),'true')
    await button('Undo pattern change').click()
    assert.equal(await state('F4 step 5','data-selected'),'true')
    await button('Select all notes').click()
    assert.equal(await state('D4 step 2','data-selected'),'true')
    await button('Clear selection').click()
    await page.setViewportSize({width:1024,height:768})
    await button('Start entry at step 2').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    assert.equal(await state('C4 step 1'),'false')
    assert.equal(await state('D4 step 2'),'false')
    await page.keyboard.press('Control+z')
    assert.equal(await state('D4 step 2'),'true')
    await page.setViewportSize({width:320,height:640})
    await page.goto('https://studio.invalid/?expression')
    await page.getByLabel('Bars',{exact:true}).selectOption('8')
    const tempoInput=page.getByLabel('Tempo',{exact:true})
    await tempoInput.fill('137.3')
    await tempoInput.press('Enter')
    await page.getByLabel('Note length').selectOption('128')
    await button('C4 step 1').click()
    assert.equal(await overflow('.os-instrument'),0)
    await button('MIDI').click()
    await button('Edit controllers').click()
    await page.getByLabel('Controller value',{exact:true}).fill('71')
    await page.getByLabel('Controller lane').selectOption('bend')
    await page.getByLabel('Controller step',{exact:true}).selectOption({value:'127'})
    await page.getByLabel('Controller value',{exact:true}).fill('-8192')
    assert.equal(await overflow('.os-midi'),0)
    await button('Apply controllers').click()
    await button('Undo pattern change').click()
    assert.equal(await button('C4 step 8').getAttribute('aria-pressed'),'true')
    await button('Redo pattern change').click()
    await button('MIDI').click()
    await button('Export MIDI').click()
    await page.waitForFunction(()=>window.midi)
    const expressive=await page.evaluate(()=>window.midi)
    await page.reload()
    await button('MIDI').click()
    await picker.setInputFiles({name:'test.mid',mimeType:'audio/midi',buffer:Buffer.from(expressive.bytes)})
    await page.getByLabel('Import bend and expression').waitFor()
    await button('Use pattern').click()
    await button('Add track').click()
    await page.waitForFunction(()=>window.saved)
    const result=await page.evaluate(()=>window.rendered)
    assert.equal(result.frames,Math.round(48000*150*128/1373))
    assert.deepEqual(result.pattern.controls,[{step:0,lane:'expression',value:71},{step:127,lane:'bend',value:-8192}])
    assert.equal(result.pattern.notes[0].length,128)
    await page.reload()
    await button('MIDI').click()
    await button('Record MIDI take').click()
    const modal=page.getByRole('dialog',{name:'MIDI',exact:true})
    const key=modal.getByRole('button',{name:'Play C4',exact:true})
    await key.click({delay:260})
    await button('Stop take').click()
    await button('Keep take').click()
    assert.equal(await button('C4 step 2').getAttribute('aria-pressed'),'true')
    assert.deepEqual(errors, [])
    console.log('pass',engine.name(),browser.version(),file.name,file.bytes.length,'bytes',output.frames,'frames ·',song.doc.tracks.length,'song parts ·',clips.length,'repeats · sustain, selection, velocity ramp, length, undo and meter')
  } finally { await browser.close() }
}

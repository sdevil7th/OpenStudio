import assert from 'node:assert/strict'

// Fixture for song.smoke.mjs --long. Reuse one-second Blobs. Never allocate
// a 30-minute sample array, and don't retain the worker's slices in the trace.
export const longScript = `
import "../studio.css"
import { Analysis } from "../Analysis"
import { addTake, blank, RATE, FRAME_LIMIT, PROJECT_LIMIT, validate } from "../session"
import { readMidi } from "../instruments/midi"
import { createRoot } from "react-dom/client"

const silence = new Blob([new Float32Array(RATE)])
const tone = new Blob([Float32Array.from({length:RATE},(_,i)=>0.4*Math.sin(2*Math.PI*440*i/RATE))])
const impulse = new Float32Array(RATE)
impulse[12001] = 0.5
const seconds = Array(1800).fill(silence)
// One sustained 440 Hz signal from 903 to 905 s crosses both the worker's
// ownership boundary at 903.442 s and the 4-bar editable clip edge at 904 s.
for (const second of [0,903,904,1799]) seconds[second] = tone
for (const second of [321,1478]) seconds[second] = new Blob([impulse])
const stats = window.stats = []
class Plane extends Blob {
  constructor() {
    super(seconds)
    this.stats = {windows:0, max:0, start:-1, end:0}
    stats.push(this.stats)
  }
  slice(first,last) {
    const s = this.stats
    if (first % 4 || last % 4 || first <= s.start || first > s.end || last <= s.end ||
        last > this.size || last-first>95445*4) throw Error("Unbounded or discontinuous read")
    s.windows++
    s.max = Math.max(s.max,(last-first)/4)
    s.start = first
    s.end = last
    return super.slice(first,last)
  }
  arrayBuffer() { throw Error("Unbounded source read") }
}
if (FRAME_LIMIT!==1800*RATE || RATE!==48000) throw Error("Unexpected session limits")
const source = {kind:"pcm-f32",planes:[new Plane(),new Plane()],frames:FRAME_LIMIT}
const doc = addTake(blank(),"fixture","Diagnostic",0,FRAME_LIMIT)
doc.tempo = 120
const clip = doc.tracks[0].clips[0]
const current = { doc, media:new Map([["fixture",source]]) }
validate(doc,current.media)
const insert = async ({doc,media},id) => {
  validate(doc,media)
  if (window.inserted) throw Error("Duplicate insertion")
  window.inserted = {tracks:doc.tracks.length,id,clips:doc.tracks[1].clips}
}
const save = async (file,name) => {
  const {bars,ppq,parts} = await readMidi(file)
  window.saved = {name,type:file.type,size:file.size,bars,ppq,parts}
}
const app = createRoot(document.getElementById("root"))
const render = budget => app.render(<Analysis current={current} clip={clip} budget={budget} save={save} insertNotes={insert}/>)
window.fillBudget = () => render(2*4*FRAME_LIMIT)
render(PROJECT_LIMIT)
`

export async function verifyDuration(page,engine,version) {
  const button = name => page.getByRole('button',{name,exact:true})
  const started = Date.now()
  await button('Detect notes locally').click()
  const add = button('Add all notes as a track')
  const report = setInterval(async () => {
    const stats = await page.evaluate(()=>window.stats[0]).catch(()=>null)
    if (stats) console.log('reads per channel',stats.windows,'elapsed',Math.round((Date.now()-started)/1000),'s')
  },15000)
  try {
    await page.waitForFunction(()=>document.querySelector('select[aria-label="Review"]') ||
      document.querySelector('[role="alert"]') ||
      [...document.querySelectorAll('[role="status"]')].some(s=>!/Analyzing|Preparing/.test(s.textContent)),
      undefined,{timeout:300000})
  } finally { clearInterval(report) }
  const stats = await page.evaluate(()=>window.stats)
  const elapsed = Date.now()-started
  console.log(engine,version,JSON.stringify({elapsedMs:elapsed,stats}))
  assert(await add.isVisible(),await page.locator('#root').innerText())
  const windows = Math.ceil(1800*22050/256/142)
  assert.equal(stats.length,2)
  for (const channel of stats) {
    assert.equal(channel.windows,windows)
    assert.equal(channel.end,1800*48000*4)
    assert(channel.max<=95445)
  }
  await page.getByLabel('Instrument',{exact:true}).selectOption('organ')
  const review = page.getByLabel('Review',{exact:true})
  const sections = await review.locator('option').allTextContents()
  console.log('review',sections)
  assert(sections.every(label=>label.endsWith('1 note')))
  await page.getByText('Notes in this section').click()
  for (const start of ['00:00.000','14:56.000','15:04.000','29:52.000']) {
    const index = sections.findIndex(label=>label.startsWith(start))
    assert(index>=0,'Missing section '+start)
    await review.selectOption(String(index))
    await page.getByRole('cell',{name:'A4',exact:true}).first().waitFor()
  }
  await add.click()
  await page.waitForFunction(()=>!!window.inserted)
  const {tracks,id,clips} = await page.evaluate(()=>window.inserted)
  assert.equal(tracks,2)
  assert.equal(id,clips[0].id)
  assert(clips.every(c=>c.pattern.voice==='organ'))
  assert.equal(clips.at(-1).start+clips.at(-1).length,1800*48000)
  const grid = clips.flatMap(c=>c.pattern.notes.filter(n=>n.pitch===69).map(n=>{
    const start = c.start/6000+n.step
    return [start,start+n.length]
  }))
  console.log('editable steps',grid)
  assert(grid.some(([,stop])=>stop===904*8))
  assert(grid.some(([start])=>start===904*8))
  // Reuse this exact analysis result with only the original PCM budget.
  await page.evaluate(()=>window.fillBudget())
  await page.getByRole('alert').filter({hasText:'save just the MIDI notes'}).waitFor()
  assert.equal(await add.count(),0)
  await button('Save detected notes · MIDI').click()
  await page.waitForFunction(()=>!!window.saved)
  const {name,type,size,bars,ppq,parts} = await page.evaluate(()=>window.saved)
  assert.equal(name,'OpenStudio-Notes.mid')
  assert.equal(type,'audio/midi')
  assert.equal(bars,900)
  assert.equal(ppq,960)
  assert.equal(parts.length,1)
  assert.equal(parts[0].voice,'organ')
  const hits = parts[0].notes.filter(n=>n.pitch===69)
  console.log('MIDI bytes',size,'A4 hits',hits)
  assert.equal(hits.length,3)
  assert.equal(hits[0].start,0)
  const tick = second=>second*ppq*2
  assert(hits[1].start<tick(903.44) && hits[1].end>tick(904))
  assert(hits[2].start>=tick(1798.75) && hits[2].end>=tick(1799.75))
  assert.deepEqual(await page.evaluate(()=>window.stats),stats)
  console.log('pass · 30 minutes · bounded stereo · section review · editable clips · MIDI-only fallback')
}

import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { archive, unpack } from '../archive'
import { readMidi } from '../instruments/midi'
import { defaults, setMeter } from '../metronome/preferences'
import { addTake, blank, RATE } from '../session'

test('local note detection follows a cropped 7/8 passage through two tempo changes on a phone viewport',async({page})=>{
  const start=12000, length=90000, offset=9000
  const doc=addTake(blank(),'tone','Private take',start,length)
  doc.tracks[0].clips[0].offset=offset
  doc.tempo=90
  doc.metronome=setMeter(defaults,7,8)
  doc.tempoMarkers=[{id:'in',frame:start,tempo:120},{id:'slow',frame:start+24000,tempo:60},
    {id:'fast',frame:start+72000,tempo:240},{id:'out',frame:start+length,tempo:107}]
  const source=new Float32Array(offset+length+1000)
  for(let i=0;i<length;i++) source[i+offset]=.4*Math.sin(2*Math.PI*440*i/RATE)
  const file=archive(doc,new Map([['tone',[source]]]))
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const clips=page.locator('.audio-clip')
  async function download(name:string) {
    const pending=page.waitForEvent('download')
    await button(name).click()
    return new Blob([await readFile(await (await pending).path())])
  }
  await page.setViewportSize({width:320,height:700})
  await page.addInitScript(()=>{
    const stop=AudioBufferSourceNode.prototype.stop
    AudioBufferSourceNode.prototype.stop=function(...args){
      if(this.loop) document.documentElement.dataset.loopStopped='yes'
      stop.apply(this,args)
    }
    const play=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args) {
      if(this.loop && this.buffer) document.documentElement.dataset.previewFrames=String(this.buffer.length)
      play.apply(this,args)
    }
  })
  await page.goto('/')
  await page.getByLabel('Open project archive').setInputFiles({
    name:'Test.zip',mimeType:'application/zip',buffer:Buffer.from(await file.arrayBuffer())})
  await expect(clips).toHaveCount(1)
  await clips.first().click()
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await expect(page.getByText(/120 BPM · 7\/8 · sixteenths/)).toBeVisible()
  await expect(page.getByText(/follows 2 tempo changes/)).toBeVisible()
  await button('Detect notes locally').click()
  await expect(page.getByLabel('Review',{exact:true}).locator('option')).toHaveCount(3,{timeout:15000})
  await page.getByLabel('Review',{exact:true}).selectOption('1')
  await button('Loop selected section').click()
  await expect(page.locator('html')).toHaveAttribute('data-preview-frames','48000')
  await button('Separate harmonic & percussive').click()
  await expect(page.locator('html')).toHaveAttribute('data-loop-stopped','yes')
  await button('Discard results').click()
  await expect(button('Loop selected section')).toBeVisible()
  const song=await readMidi(await download('Save detected notes · MIDI'))
  expect(song.meter).toEqual({numerator:7,denominator:8})
  expect(song.endTick).toBe(3360)
  expect(song.tempos).toEqual([{tick:0,micros:500000},{tick:960,micros:1000000},{tick:1920,micros:250000}])
  const holds=song.parts[0].notes.filter(n=>n.pitch===69)
  expect(holds).toHaveLength(1)
  expect(holds[0].start).toBe(0)
  expect(holds[0].end).toBeGreaterThanOrEqual(3120)
  await button('Add all notes as a track').click()
  await expect(clips).toHaveCount(4)
  await button('Undo').click()
  await expect(clips).toHaveCount(1)
  await button('Redo').click()
  await expect(clips).toHaveCount(4)
  await page.reload()
  await button('Export').click()
  const {doc:saved}=await unpack(await download('Editable project · ZIP'))
  expect(saved.tempo).toBe(90)
  expect(saved.metronome).toEqual(doc.metronome)
  expect(saved.tempoMarkers).toEqual(doc.tempoMarkers)
  expect(saved.tracks[0].clips[0]).toMatchObject({start,length,offset})
  expect(saved.tracks[1].clips.map(c=>[c.start,c.length,c.pattern?.tempo]))
    .toEqual([[start,24000,120],[start+24000,48000,60],[start+72000,18000,240]])
})

import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { unpack } from '../archive'
import { defaults, setMeter } from '../metronome/preferences'
import { addTake, blank } from '../session'
import { sessionMidi } from '../instruments/sessionMidi'
import { emptyPattern } from '../instruments/pattern'

async function file(numerator:number,denominator:number,bpm:number) {
  const doc=addTake(blank(),'source','Source',0,90000)
  doc.tempo=120
  doc.metronome=setMeter(defaults,numerator,denominator)
  doc.tempoMarkers=[{id:'a',frame:24000,tempo:bpm},{id:'b',frame:72000,tempo:240}]
  doc.tracks[0].clips[0].pattern={...emptyPattern(),notes:[{pitch:60,velocity:75,step:0,length:16}]}
  const buffer=Buffer.from(await sessionMidi(doc).arrayBuffer())
  return {name:'Clock.mid',mimeType:'audio/midi',buffer}
}

test('phone imports a changing 7/8 song in one edit, preserves the map through reload and protects it on a second import',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const clips=page.locator('.audio-clip')
  const dialog=page.getByRole('dialog',{name:'MIDI',exact:true})
  async function open(midi:Awaited<ReturnType<typeof file>>) {
    await button('MIDI').click()
    await page.getByLabel('MIDI file',{exact:true}).setInputFiles(midi)
    await dialog.getByRole('button',{name:/Import song · /}).click()
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
  async function read() {
    await button('Export').click()
    const pending=page.waitForEvent('download')
    await button('Editable project · ZIP').click()
    return unpack(new Blob([await readFile(await (await pending).path())]))
  }
  await button('Instruments & drums').click()
  await open(await file(7,8,60))
  await expect(dialog.getByText(/7\/8 · 2 tempo changes/)).toBeVisible()
  await expect(dialog.getByText(/empty project will adopt/)).toBeVisible()
  await button('Add song').click()
  await expect(clips).toHaveCount(3)
  await button('Undo').click()
  await expect(clips).toHaveCount(0)
  await button('Redo').click()
  await expect(clips).toHaveCount(3)
  await page.reload()
  const {doc}=await read()
  expect(doc.metronome).toMatchObject({numerator:7,denominator:8})
  expect(doc.tempoMarkers?.map(m=>[m.frame,m.tempo])).toEqual([[24000,60],[72000,240]])
  expect(doc.tracks[0].clips.map(c=>[c.start,c.length,c.pattern?.tempo]))
    .toEqual([[0,24000,120],[24000,48000,60],[72000,18000,240]])
  await page.setViewportSize({width:1100,height:800})
  await button('New instrument').click()
  await open(await file(4,4,105))
  await expect(dialog.getByText(/project tempo, meter and changes stay unchanged/)).toBeVisible()
  await button('Add song').click()
  await expect(clips).toHaveCount(6)
  const {doc:second}=await read()
  expect(second.tempoMarkers).toEqual(doc.tempoMarkers)
  expect(second.metronome).toEqual(doc.metronome)
  expect(second.tracks[0]).toEqual(doc.tracks[0])
  expect(second.tracks[1].clips[1].pattern?.tempo).toBe(105)
})

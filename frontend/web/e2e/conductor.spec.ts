import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { readMidi } from '../instruments/midi'

test('phone MIDI export carries the saved tempo map while the printed audio keeps its length',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('C4 step 1').click()
  await page.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  async function download(name:string) {
    await button('Export').click()
    const pending=page.waitForEvent('download')
    await button(name).click()
    return readFile(await (await pending).path())
  }
  const before=await download('Stereo mix · WAV')
  await button('Session options').click()
  await button('Tempo map').click()
  await page.getByLabel('Tempo change time in seconds').fill('0.5')
  await page.getByLabel('Tempo map BPM').fill('72.5')
  await button('Add tempo change').click()
  await expect(page.getByLabel('Current BPM')).toHaveText('72.5')
  await page.reload()
  const bytes=await download('Session notes · MIDI')
  const midi=await readMidi(new Blob([bytes]))
  expect(midi.tempos).toEqual([{tick:0,micros:500000},{tick:960,micros:Math.round(60000000/72.5)}])
  expect(midi.parts[0].notes[0].start).toBe(0)
  const after=await download('Stereo mix · WAV')
  expect(after.equals(before)).toBe(true)
})

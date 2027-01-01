import {expect,test} from '@playwright/test'
import {wav} from '../wav'
import {readFile} from 'node:fs/promises'

test('review volume reductions and recover the exact mix',async({page})=>{
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const mix=async()=>{
    await button('Export').click()
    const file=page.waitForEvent('download')
    await button('Stereo mix · WAV').click()
    return readFile(await (await file).path())
  }
  await page.getByLabel('Import audio file').setInputFiles({name:'Source.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(48000).fill(.5)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const before=await mix()
  await button('Session options').click()
  await button('Balance tracks').click()
  const row=page.getByRole('checkbox',{name:/Source/})
  await row.uncheck()
  await expect(button('Apply selected levels')).toBeDisabled()
  await row.check()
  await button('Apply selected levels').click()
  await expect(button('Apply selected levels')).toHaveCount(0)
  expect((await mix()).equals(before)).toBe(false)
  await button('Undo').click()
  await expect(button('Redo')).toBeEnabled()
  expect((await mix()).equals(before)).toBe(true)
})

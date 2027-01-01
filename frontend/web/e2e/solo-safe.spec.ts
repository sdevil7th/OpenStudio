import {test,expect,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {wav} from '../wav'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})

async function session(p:Page,width:number){
  await p.setViewportSize({width,height:800})
  await p.goto('/')
  await p.getByLabel('Import audio file').setInputFiles(['Guide','Take'].map((name,i)=>({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(24000).fill(i ? .125 : .25)])),
  })))
  await button(p,'Import selected tracks').click()
  await expect(p.locator('.audio-clip')).toHaveCount(2)
  await expect(button(p,'Undo')).toBeEnabled()
}

async function render(p:Page){
  await button(p,'Export').click()
  const event=p.waitForEvent('download')
  await button(p,'Stereo mix · WAV').click()
  const audio=await readFile(await (await event).path())
  expect(audio.readInt16LE(44)).toBeGreaterThan(0)
  return audio
}

test('Solo Safe on a guide survives recall, respects mute, and can be toggled from both solo buttons',async({page:p})=>{
  await session(p,1366)
  const header=button(p,'Solo Guide'),strip=button(p,'Strip 1 solo')
  const original=await render(p)
  await button(p,'Solo Take').click()
  const isolated=await render(p)
  expect(isolated.readInt16LE(44)).toBeLessThan(original.readInt16LE(44))
  await header.click({button:'right'})
  await expect(strip).toHaveAttribute('data-solo-safe','true')
  await expect(strip).not.toHaveAttribute('aria-pressed','true')
  expect(await render(p)).toEqual(original)
  await button(p,'Undo').click()
  await expect(strip).toHaveAttribute('data-solo-safe','false')
  expect(await render(p)).toEqual(isolated)
  await button(p,'Redo').click()
  await expect(header).toHaveAttribute('data-solo-safe','true')
  await expect(header).toBeEnabled()
  await p.reload()
  await expect(header).toHaveAttribute('data-solo-safe','true')
  expect(await render(p)).toEqual(original)
  await button(p,'Mute Guide').click()
  expect(await render(p)).toEqual(isolated)
  await strip.click({button:'right'})
  await expect(header).toHaveAttribute('data-solo-safe','false')
  await expect(button(p,'Solo Take')).toHaveAttribute('aria-pressed','true')
})

test.describe('touch Solo Safe',()=>{
  test.use({hasTouch:true})
  test('set in properties and clear in the mixer without changing solo',async({page:p})=>{
    await session(p,320)
    await button(p,'Track mixer').tap()
    await button(p,'Track properties for Guide').tap()
    const safe=p.getByRole('checkbox',{name:/Solo Safe/})
    await safe.check()
    await button(p,'Apply').tap()
    await expect(button(p,'Solo Guide')).toHaveAttribute('data-solo-safe','true')
    await expect(button(p,'Solo Guide')).not.toHaveAttribute('aria-pressed','true')
    await button(p,'Mixer and recording settings').tap()
    await expect(p.getByLabel('Mixer channel').locator('option:checked')).toContainText('Guide')
    await expect(safe).toBeChecked()
    // The controlled checkbox reflects the durable project after the tap.
    await safe.tap()
    await expect(safe).not.toBeChecked()
    await expect(button(p,'Strip 1 solo')).toHaveAttribute('data-solo-safe','false')
    await button(p,'Close mixer settings').tap()
    await button(p,'Undo').tap()
    await expect(button(p,'Solo Guide')).toHaveAttribute('data-solo-safe','true')
  })
})

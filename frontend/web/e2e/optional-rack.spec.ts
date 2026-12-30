import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { RATE } from '../session'
import { wav } from '../wav'

const button = (page:Page,name:string) => page.getByRole('button',{name,exact:true})
const dialog = (page:Page) => page.getByRole('dialog',{name:'Clip processing'})
const control = (page:Page,name:string) => dialog(page).getByLabel(name,{exact:true})

async function load(page:Page,width:number,mono = false) {
  await page.setViewportSize({width,height:780})
  await page.goto('/')
  await expect(button(page,'Session options')).toBeEnabled()
  const left = Float32Array.from({length:RATE/2},(_,i) => .7 * Math.sin(i*2*Math.PI*245/RATE))
  const pcm = mono ? [left] : [left,left.map(v => -v)]
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Wave.wav',mimeType:'audio/wav',buffer:Buffer.from(wav(pcm)),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
}

async function open(page:Page) {
  await button(page,'More edits').click()
  await button(page,'Effects, pitch & NAM').click()
  await expect(dialog(page)).toBeVisible()
}

async function download(page:Page,action:string) {
  const pending = page.waitForEvent('download')
  await button(page,action).click()
  return readFile(await (await pending).path())
}

async function mix(page:Page) {
  await button(page,'Export').click()
  return download(page,'Stereo mix · WAV')
}

async function apply(page:Page) {
  await button(page,'Render').click()
  await button(page,'Apply').click()
  await expect(dialog(page)).toHaveCount(0)
}

test('phone prints and recalls optional FX, their order, limiter ceiling and editable dry source',async ({page})=>{
  await load(page,320)
  const dry = await mix(page)
  await open(page)
  const panel = dialog(page)
  const order = panel.getByText(/Signal order & bypass/)
  await button(page,'Add Gate').click()
  await control(page,'Gate mode').selectOption({label:'Downward expander'})
  await control(page,'Gate detector').selectOption({label:'RMS'})
  await control(page,'Expansion ratio').fill('3')
  await control(page,'Gate threshold').fill('-20')
  await button(page,'Add Saturator').click()
  await control(page,'Saturation type').selectOption({label:'Tube'})
  await control(page,'Saturation drive').fill('12')
  await button(page,'Add Modulation').click()
  // The rack focuses and scrolls the new slot on the next animation frame.
  // Let that finish before testing Escape, blur and invalid numeric drafts.
  await expect(panel.getByRole('region',{name:'Modulation',exact:true})).toBeFocused()
  await control(page,'Modulation mode').selectOption({label:'Flanger'})
  const hz = control(page,'Rate value')
  await hz.fill('1.17')
  await hz.press('Enter')
  await expect(control(page,'Rate')).toHaveValue('1.17')
  await hz.fill('2.9')
  await hz.press('Escape')
  await expect(control(page,'Rate')).toHaveValue('1.17')
  await hz.fill('21')
  await expect(hz).toHaveAttribute('aria-invalid','true')
  await hz.press('Enter')
  await expect(hz).toHaveValue('1.17')
  await control(page,'Stereo spread').fill('86')
  await control(page,'Modulation feedback').fill('-40')
  await button(page,'Add Limiter').click()
  await control(page,'Limiter threshold').fill('-15')
  await control(page,'Ceiling').fill('-3')
  await button(page,'Render').click()
  await expect(button(page,'Apply')).toBeEnabled()
  await expect(panel.getByRole('status')).toContainText('Limiter reduced up to')
  await order.click()
  await button(page,'Move Modulation earlier').click()
  await button(page,'Bypass Compressor').click()
  await expect(button(page,'Apply')).toBeDisabled()
  await expect(panel.getByText('4. Modulation',{exact:true})).toBeVisible()
  expect(await panel.locator('.fx-body').evaluate(node => node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1)
  const preset = await download(page,'Save preset')
  await button(page,'Remove Gate').click()
  await expect(button(page,'Add Gate')).toBeEnabled()
  await button(page,'Reset rack').click()
  await expect(button(page,'Add Limiter')).toBeEnabled()
  await control(page,'Load rack preset').setInputFiles({name:'Four.json',mimeType:'application/json',buffer:preset})
  await expect(control(page,'Expansion ratio')).toHaveValue('3')
  await expect(control(page,'Modulation feedback')).toHaveValue('-40')
  await expect(panel.getByText('4. Modulation',{exact:true})).toBeVisible()
  await apply(page)
  const printed = await mix(page)
  expect(printed.length).toBe(dry.length)
  expect(printed.equals(dry)).toBe(false)
  let peak = 0
  for (let i = 44; i < printed.length; i += 2)
    peak = Math.max(peak,Math.abs(printed.readInt16LE(i)/32768))
  expect(peak).toBeCloseTo(10**(-3/20),4)
  await button(page,'Undo').click()
  expect((await mix(page)).equals(dry)).toBe(true)
  await button(page,'Redo').click()
  expect((await mix(page)).equals(printed)).toBe(true)
  await page.reload()
  await page.locator('.audio-clip').click()
  await open(page)
  await expect(control(page,'Gate mode')).toHaveValue('1')
  await expect(control(page,'Rate')).toHaveValue('1.17')
  await expect(control(page,'Stereo spread')).toHaveValue('86')
  await expect(control(page,'Ceiling')).toHaveValue('-3')
  await order.click()
  await expect(button(page,'Bypass Compressor')).toHaveAttribute('aria-pressed','true')
  await apply(page)
  expect((await mix(page)).equals(printed)).toBe(true)
  await open(page)
  await button(page,'Restore dry').click()
  await expect(panel).toHaveCount(0)
  expect((await mix(page)).equals(dry)).toBe(true)
})

test('tablet edits all modulation modes on a mono source, rejects invalid data and bypasses exactly',async ({page})=>{
  await load(page,740,true)
  const dry = await mix(page)
  await open(page)
  await button(page,'Add Modulation').click()
  await expect(control(page,'Stereo spread')).toHaveCount(0)
  await expect(dialog(page).getByText(/Stereo spread requires/)).toBeVisible()
  const prints = new Set<string>()
  for (const label of ['Chorus','Flanger','Phaser']) {
    await control(page,'Modulation mode').selectOption({label})
    await control(page,'Voices').fill('3')
    await control(page,'LFO shape').selectOption({label:'Triangle'})
    await apply(page)
    const printed = await mix(page)
    expect(printed.equals(dry)).toBe(false)
    prints.add(printed.toString('base64'))
    await open(page)
  }
  expect(prints.size).toBe(3)
  await expect(dialog(page).getByText('6 all-pass stages')).toBeVisible()
  const file = JSON.parse((await download(page,'Save preset')).toString())
  await control(page,'Load rack preset').setInputFiles({
    name:'Future.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...file,version:2})),
  })
  await expect(dialog(page).getByText(/reads version 1 rack files/)).toBeVisible()
  await expect(dialog(page).getByText('6 all-pass stages')).toBeVisible()
  file.rack.modulation.voices = 60000
  await control(page,'Load rack preset').setInputFiles({
    name:'Invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file)),
  })
  await expect(dialog(page).getByRole('status')).toContainText('Invalid')
  await expect(control(page,'Voices')).toHaveValue('3')
  await dialog(page).getByText(/Signal order & bypass/).click()
  await button(page,'Bypass Modulation').click()
  await apply(page)
  expect((await mix(page)).equals(dry)).toBe(true)
})

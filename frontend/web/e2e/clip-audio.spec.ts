import { test,expect,type Page } from '@playwright/test'
import { wav } from '../wav'
import { RATE } from '../session'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})

async function source(page:Page,peak:number) {
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const samples = new Float32Array(RATE)
  samples.fill(peak,RATE/4,RATE/4+70)
  samples.fill(peak,RATE/2,RATE/2+80)
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Take.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([samples])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
}

async function open(page:Page,operation:string) {
  await button(page,'More edits').click()
  await button(page,'Clip properties').click()
  await page.getByLabel('Audio edit').selectOption(operation)
  expect(await page.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
}

test('transient preview, invalidation, split, single undo, redo and recovery on reload',async({page})=>{
  await source(page,.4)
  await open(page,'split')
  const apply=button(page,'Apply transient split')
  await expect(apply).toBeDisabled()
  await button(page,'Find transients').click()
  await expect(page.getByText('2 cuts · 3 clips')).toBeVisible()
  await page.getByText('Cut times from clip start').click()
  await expect(page.getByText('250.00 ms',{exact:true})).toBeVisible()
  await page.getByLabel('Spacing (ms)').fill('400')
  await expect(apply).toBeDisabled()
  await button(page,'Find transients').click()
  await expect(page.getByText('1 cut · 2 clips')).toBeVisible()
  await page.getByLabel('Spacing (ms)').fill('60')
  await button(page,'Find transients').click()
  await apply.click()
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(3)
  await button(page,'Undo').click()
  await expect(clips).toHaveCount(1)
  await button(page,'Redo').click()
  await expect(clips).toHaveCount(3)
  await page.reload()
  await expect(clips).toHaveCount(3)
})

test('reverse creates a muted source, keeps fades and remains undoable', async({page})=>{
  await source(page,.25)
  await open(page,'reverse')
  await page.getByLabel('Fade in (ms)').fill('200')
  await button(page,'Apply reverse').click()
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(2)
  await expect(button(page,'Mix Original · Take')).toContainText('Mute')
  await button(page,'Undo').click()
  await expect(clips).toHaveCount(1)
  await button(page,'Redo').click()
  await expect(clips).toHaveCount(2)
  await page.reload()
  await expect(clips).toHaveCount(2)
  await clips.first().click()
  await open(page,'properties')
  await expect(page.getByLabel('Fade in (ms)')).toHaveValue('200')
})

test('normalization saves non-destructive linked gain where possible and retains quiet source on print',async({page})=>{
  await source(page,.5)
  await open(page,'normalize')
  await page.getByLabel('Peak target (dBFS)').fill('-3')
  await button(page,'Apply normalization').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await open(page,'properties')
  await expect(page.getByLabel('Clip gain',{exact:true})).toHaveValue('142')
  await button(page,'Close').click()
  await button(page,'Undo').click()
  await open(page,'properties')
  await expect(page.getByLabel('Clip gain',{exact:true})).toHaveValue('100')
  await button(page,'Close').click()
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Quiet.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE).fill(.08)])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await open(page,'normalize')
  await button(page,'Apply normalization').click()
  await expect(button(page,'Mix Original · Quiet')).toContainText('Mute')
  await expect(page.locator('.audio-clip')).toHaveCount(3)
})

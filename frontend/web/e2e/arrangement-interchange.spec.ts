import {readFile} from 'node:fs/promises'
import {test,expect} from '@playwright/test'
import {wav} from '../wav'

test('a phone arrangement opens on a tablet with fractional tempo and the same master after restart',async({page,browser,baseURL})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.22)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const bpm=page.getByLabel('Tempo in beats per minute',{exact:true})
  await bpm.fill('105.5')
  await bpm.press('Enter')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Export')
  await click('Mastering')
  await click('Spiral')
  await click('Apply to mix')
  await click('Export')
  const download=page.waitForEvent('download')
  await click('Desktop arrangement · ZIP')
  const file=await download
  const context=await browser.newContext({baseURL,viewport:{width:1024,height:810}})
  try{
    const tablet=await context.newPage()
    await tablet.goto('/')
    await expect(tablet.getByRole('button',{name:'Session options'})).toBeEnabled()
    await tablet.getByLabel('Open project archive').setInputFiles({name:file.suggestedFilename(),mimeType:'application/zip',
      buffer:await readFile(await file.path())})
    await expect(tablet.locator('.audio-clip')).toHaveCount(1)
    await tablet.reload()
    await expect(tablet.getByLabel('Tempo in beats per minute',{exact:true})).toHaveValue('105.5')
    await tablet.getByRole('button',{name:'Mixer and recording settings'}).click()
    await expect(tablet.getByRole('button',{name:'Mastering · Spiral',exact:true})).toBeVisible()
  }finally{await context.close()}
})

test('asks before an unsupported desktop tempo opens with a separate grid',async({page})=>{
  await page.setViewportSize({width:375,height:812})
  await page.goto('/')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const open=async(accept:boolean)=>{
    await click('Session options')
    await click('Desktop overdub')
    await page.getByLabel('Collected project').setInputFiles({name:'mix.osproj',mimeType:'application/octet-stream',
      buffer:Buffer.from(JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tempo:123.45,
        tracks:[{id:'vocal',clips:[{id:'a',startTime:0,duration:1}]}]}))})
    await page.getByLabel('Full mix').setInputFiles({name:'mix.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(48000).fill(.2)]))})
    const next=page.waitForEvent('dialog')
    const clicked=click('Start overdub')
    const dialog=await next
    const message=dialog.message()
    if(accept) await dialog.accept()
    else await dialog.dismiss()
    await clicked
    expect(message).toContain('120 BPM, 4/4')
  }
  await open(false)
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await open(true)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(page.getByLabel('Tempo in beats per minute',{exact:true})).toHaveValue('120')
})

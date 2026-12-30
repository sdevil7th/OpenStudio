import { test, expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { unpack } from '../archive'
import { RATE } from '../session'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const click=(p:Page,name:string)=>button(p,name).click()
const input=(p:Page,name:string)=>p.getByLabel(name,{exact:true})
async function save(page:Page,name:string){
  await click(page,'Export')
  const download=page.waitForEvent('download')
  await click(page,name)
  return readFile(await (await download).path())
}

test('a layered synth and changing accents travel together from a compact screen into a clean tablet profile',async({page,browser},info)=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await click(page,'Instruments & drums')
  await input(page,'Note length').selectOption('16')
  await click(page,'C4 step 1')
  await click(page,'Basic Synth')
  await click(page,'Matrix')
  await click(page,'Add route')
  await input(page,'Modulation source').selectOption('9')
  await input(page,'Modulation destination').selectOption('3')
  await input(page,'Amount').fill('0.5')
  await click(page,'Macros')
  await input(page,'Macro 1').fill('0.42')
  await click(page,'Apply synth')
  await page.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await page.locator('.audio-clip').click()
  await click(page,'More edits')
  await click(page,'Clip properties')
  await page.getByLabel('Audio edit').selectOption('layers')
  await input(page,'Layer start (seconds)').fill('1.5')
  await click(page,'Copy as layer')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.locator('.audio-clip').first().click()
  await click(page,'More edits')
  await click(page,'Clip properties')
  await page.getByLabel('Crossfade into').selectOption({index:1})
  await click(page,'Apply clip properties')
  await click(page,'Session options')
  await click(page,'Tempo map')
  await click(page,'Time signatures')
  await input(page,'Meter change time in seconds').fill('2')
  await click(page,'7/8')
  await click(page,'2+2+3')
  await click(page,'Add time signature')
  await expect(input(page,'Current meter')).toHaveText('7/8')

  const mix=await save(page,'Stereo mix · WAV')
  expect(mix.length).toBe(44+3.5*RATE*4)
  const zip=await save(page,'Editable project · ZIP')
  const {doc}=await unpack(new Blob([zip]))
  expect(doc.meterMarkers).toMatchObject([{frame:2*RATE,numerator:7,denominator:8,accents:[true,false,true,false,true,false,false]}])
  expect(doc.tracks).toHaveLength(1)
  const clips=doc.tracks[0].clips
  expect(clips.map(c=>c.start)).toEqual([0,1.5*RATE])
  for(const clip of clips) expect(clip.pattern?.synth?.matrix).toMatchObject({
    macros:[.42,0,0,0],routes:[{source:9,target:3,amount:.5,enabled:true}],
  })
  const tablet=await browser.newPage({viewport:{width:1024,height:768}})
  try{
    await tablet.goto(new URL(page.url()).origin)
    await tablet.getByLabel('Open project archive').setInputFiles({name:'Controls.zip',mimeType:'application/zip',buffer:zip})
    await expect(tablet.locator('[data-layers="2"]')).toHaveCount(1)
    await tablet.reload()
    await click(tablet,'Jump to meter at 2 seconds')
    await expect(button(tablet,'Time signature')).toContainText('7/8')
    await click(tablet,'Edit time signatures')
    await expect(button(tablet,'Accent beat 5')).toHaveAttribute('aria-pressed','true')
    await click(tablet,'Close')
    expect((await save(tablet,'Stereo mix · WAV')).equals(mix)).toBe(true)
    await writeFile(info.outputPath('Controls.zip'),zip)
    await writeFile(info.outputPath('Reference.wav'),mix)
  }finally{ await tablet.close() }
})

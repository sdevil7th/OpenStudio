import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { wav } from '../wav'
import { RATE } from '../session'
import { openListening } from '../creator/listening'

test.use({screenshot:'off',trace:'off'})
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function desk(page:Page) {
  await button(page,'Artist preview').first().click()
  await button(page,'Listen').click()
}
async function save(page:Page,name:string) {
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,name).click()])
  return {name:download.suggestedFilename(),mimeType:'application/octet-stream',buffer:await readFile(await download.path())}
}
async function open(page:Page,file:Awaited<ReturnType<typeof save>>,code:string) {
  await desk(page)
  await page.getByLabel('Listening file').setInputFiles(file)
  await page.getByLabel('Listening code').fill(code)
  await button(page,'Open private file').click()
}
async function fits(page:Page) {
  expect(await page.locator('dialog.artist-preview').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
}
test('private excerpt excludes adjacent material, receives a timed region and saves only selected feedback with Undo',async({page,browser})=>{
  const peer=await browser.newPage({viewport:{width:320,height:680}})
  try {
    await page.goto('/')
    const source=new Float32Array(RATE*5).fill(.7)
    source.fill(0,RATE,4*RATE)
    source.fill(.05,2*RATE,3*RATE)
    await page.getByLabel('Import audio file').setInputFiles({
      name:'Unreleased.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([source]))})
    await expect(page.locator('.audio-clip')).toHaveCount(1)
    await desk(page)
    await page.getByLabel('Excerpt start (s)').fill('1')
    await page.getByLabel('Excerpt end (s)').fill('4')
    await button(page,'Preview excerpt').click()
    await expect(button(page,'Save encrypted copy')).toBeDisabled()
    const code=await page.getByLabel('Listening code').inputValue()
    await page.getByRole('checkbox',{name:/permission/}).check()
    const file=await save(page,'Save encrypted copy')
    expect(file.name).toBe('listening-copy.osjob')
    const {content}=await openListening(new Blob([new Uint8Array(file.buffer)]),code)
    if(!('audio' in content)) throw Error('Expected the mix')
    const samples=new DataView(await content.audio.arrayBuffer())
    expect(samples.byteLength).toBe(44+3*RATE*4)
    expect(samples.getInt16(44,true)).toBe(0)
    expect(samples.getInt16(44+RATE*6,true)).toBeGreaterThan(0)
    expect(samples.getInt16(samples.byteLength-2,true)).toBe(0)
    await button(page,'Close artist preview').click()

    await peer.goto(page.url())
    await open(peer,file,code)
    await expect(button(peer,'Play excerpt')).toBeVisible()
    await fits(peer)
    await button(peer,'Play excerpt').click()
    await expect(button(peer,'Pause excerpt')).toBeVisible()
    await button(peer,'Mark here').click()
    await button(peer,'Pause excerpt').click()
    await peer.getByLabel('Note start (s)').fill('2')
    await peer.getByLabel('Note end (optional)').fill('2.5')
    await peer.getByLabel('Feedback',{exact:true}).fill('Check transition')
    await button(peer,'Add note · 0/16').click()
    await peer.getByRole('checkbox',{name:/listed notes/}).check()
    await peer.getByLabel('Feedback',{exact:true}).fill('Other idea')
    await button(peer,'Add note · 1/16').click()
    await expect(button(peer,'Save encrypted reply')).toBeDisabled()
    await peer.getByRole('checkbox',{name:/listed notes/}).check()
    await fits(peer)
    const reply=await save(peer,'Save encrypted reply')
    expect(reply.name).toBe('listening-reply.osjob')
    expect(reply.buffer.byteLength).toBeLessThan(2048)
    await button(peer,'Close artist preview').click()
    await open(peer,reply,code)
    await expect(peer.getByText(/Read only/)).toBeVisible()
    await expect(button(peer,'Add feedback as markers')).toBeDisabled()

    await open(page,reply,code)
    await expect(page.getByText(/Original excerpt matches/)).toBeVisible()
    await page.getByRole('checkbox',{name:/Check transition/}).check()
    await button(page,'Add feedback as markers').click()
    await expect(button(page,'Jump to Check transition')).toBeVisible()
    await expect(button(page,'Jump to Other idea')).toHaveCount(0)
    await button(page,'Undo').click()
    await expect(button(page,'Jump to Check transition')).toHaveCount(0)
    await button(page,'Redo').click()
    await expect(button(page,'Jump to Check transition')).toBeVisible()
    await page.reload()
    await open(page,reply,code)
    await expect(page.getByRole('checkbox',{name:/Check transition/})).toBeDisabled()
    await expect(page.getByRole('checkbox',{name:/Other idea/})).toBeEnabled()
    for(const p of [page,peer]) {
      expect(await p.evaluate(value=>JSON.stringify(localStorage).includes(value),code)).toBe(false)
    }
  } finally {await peer.close()}
})

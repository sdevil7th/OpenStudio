import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {expect,test} from '@playwright/test'
import {wav} from '../wav'

const fixture=fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url))

test('show the selected draft cuts on a relinked video and retire stale thumbnails at 320px',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const video=page.locator('video[aria-label="Muted reference picture"]')
  await page.getByLabel('Import audio file').setInputFiles({name:'Timing.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await click('Session options')
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  await click('Session options')
  await page.getByLabel('Remember picture link on this device').check()
  await page.getByText('Edit picture segments · 1').click()
  await page.getByLabel('Split at project time (s)').fill('.5')
  await click('Split segment')
  await page.getByLabel('Segment start (s)').fill('1')
  await click('Apply picture segments')
  await expect(page.getByText('Segment 1 / 2')).toBeVisible()
  await page.reload()
  await click('Session options')
  await page.getByLabel('Relink picture').setInputFiles({name:'copy.webm',mimeType:'video/webm',buffer:await readFile(fixture)})
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await click('Session options')
  const edit=page.getByText('Edit picture segments · 2')
  await edit.click()
  const dialog=page.getByRole('dialog')
  const stills=dialog.locator('figure canvas')
  await expect(stills).toHaveCount(0)
  await page.getByLabel('Selected segment').selectOption('1')
  await page.getByLabel('Split at project time (s)').fill('1.25')
  await click('Preview segment cuts')
  await expect(stills).toHaveCount(3,{timeout:15000})
  await expect(dialog.getByText('In · 0.5 s')).toBeVisible()
  await expect(dialog.getByText('Split · 0.75 s')).toBeVisible()
  await expect(dialog.getByText('Before out · 2.99998 s')).toBeVisible()
  for(const canvas of await stills.all()){
    expect(await canvas.evaluate((c:HTMLCanvasElement)=>{
      const [r,g,b,a]=c.getContext('2d')!.getImageData(120,67,1,1).data
      return c.width===240&&c.height===135&&r<50&&g<50&&b>180&&a===255
    })).toBe(true)
  }
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await page.getByLabel('Segment out (s)').fill('2.75')
  await expect(stills).toHaveCount(0)
  await page.getByLabel('Selected segment').selectOption('0')
  await click('Preview segment cuts')
  await expect(stills).toHaveCount(2,{timeout:15000})
  await expect(dialog.getByText('In · 0 s')).toBeVisible()
  await edit.click()
  await expect(stills).toHaveCount(0)
  expect(await video.evaluate((v:HTMLVideoElement)=>v.muted&&v.paused)).toBe(true)
})

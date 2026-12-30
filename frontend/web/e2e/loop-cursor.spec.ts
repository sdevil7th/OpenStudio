import { expect, test } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

test('loop playback honors a seek inside the range, resumes after Pause and returns to its start on Stop',async({page})=>{
  await page.setViewportSize({width:1366,height:800})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  // The first three seconds of the loop are silent. Both the transport
  // clock and the meter must start in the audible part, before wrapping.
  const sound=new Float32Array(RATE*13)
  sound.fill(.125,RATE*5)
  await page.getByLabel('Import audio file').setInputFiles({name:'Loop.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([sound]))})
  await button('Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('2')
  await page.getByLabel('Out seconds').fill('12')
  await button('Loop playback').click()
  const ruler=page.getByRole('slider',{name:'Playhead'})
  await ruler.click({position:{x:400,y:9}})
  const position=async()=>Number(await ruler.getAttribute('aria-valuenow'))
  await expect.poll(position).toBe(5)
  const meter=page.getByRole('meter',{name:'Strip 1 output peak'})
  async function play(from:number) {
    await button('Play').click()
    await expect(button('Pause')).toBeVisible()
    await expect.poll(position,{timeout:2000}).toBeGreaterThan(from)
    expect(await meter.evaluate((el:HTMLMeterElement)=>el.value)).toBeGreaterThan(-20)
  }
  await play(5)
  await button('Pause').click()
  await expect(button('Play')).toBeEnabled()
  const paused=await position()
  await play(paused)
  await button('Stop').click()
  await expect(button('Play')).toBeEnabled()
  await expect.poll(position).toBe(paused)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

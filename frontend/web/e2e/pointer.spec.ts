import { expect, test, type Page } from '@playwright/test'
import { wav } from '../wav'
import { RATE } from '../session'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function settings(page:Page) {
  await button(page,'Session options').click()
  await button(page,'Keyboard shortcuts').click()
  await expect(page.getByLabel('Keyboard profile')).toHaveValue('openstudio')
  await button(page,'Mouse & trackpad').click()
}
async function recording(page:Page) {
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Take.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE*2).fill(.02)]))})
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(1)
  return clips
}

test('mouse profile saves separately from keys and cancellation leaves it unchanged', async ({page})=>{
  await page.setViewportSize({width:320,height:568})
  await page.goto('/')
  await settings(page)
  const choices=page.getByLabel('Mouse profile')
  await expect(choices.locator('option')).toHaveCount(19)
  await choices.selectOption('pro_tools')
  expect(await page.getByRole('dialog').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Save mouse profile').click()
  await page.reload()
  await settings(page)
  await expect(choices).toHaveValue('pro_tools')
  await choices.selectOption('openstudio')
  await button(page,'Close').click()
  await settings(page)
  await expect(choices).toHaveValue('pro_tools')
})

test('mouse previews move and copy, cancels on Escape and enters one undo per gesture',async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('openstudio.portable.mouse.v1','pro_tools'))
  const clips=await recording(page)
  async function drag(pixels:number) {
    const box=(await clips.first().boundingBox())!
    await page.mouse.move(box.x+65,box.y+12)
    await page.mouse.down()
    await page.mouse.move(box.x+65+pixels,box.y+12,{steps:4})
  }
  await drag(80)
  await expect(page.locator('[data-clip-preview=move]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(clips).toHaveAttribute('aria-pressed','true')
  await expect(clips).toHaveAttribute('aria-label',/00:00.000/)
  await drag(80)
  await page.mouse.up()
  await expect(clips).toHaveAttribute('aria-label',/00:01.000/)
  await button(page,'Undo').click()
  await expect(clips).toHaveAttribute('aria-label',/00:00.000/)
  await page.keyboard.down('Alt')
  await drag(200)
  await expect(page.locator('[data-clip-preview=copy]')).toHaveCount(1)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(clips).toHaveCount(2)
  await button(page,'Undo').click()
  await expect(clips).toHaveCount(1)
})

test('wheel resolves zoom, track height and waveform amplitude without editing the audio',async ({page})=>{
  const clip=await recording(page)
  const initial=(await clip.boundingBox())!
  const mac=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform))
  const wheel={deltaY:-100,clientX:initial.x+72,clientY:initial.y+10,cancelable:true}
  const primary={ctrlKey:!mac,metaKey:mac}
  await clip.dispatchEvent('wheel',{...wheel,altKey:true})
  await expect.poll(async ()=>(await clip.boundingBox())!.height).toBeGreaterThan(initial.height)
  await clip.dispatchEvent('wheel',{...wheel,...primary,shiftKey:true})
  await expect(clip.locator('canvas')).toHaveAttribute('data-amplitude','1.1')
  await clip.dispatchEvent('wheel',{...wheel,...primary})
  await expect.poll(async ()=>(await clip.boundingBox())!.width).toBeGreaterThan(initial.width)
  await button(page,'Undo').click()
  await expect(clip).toHaveCount(0)
})

test('OpenStudio drag snaps, Alt bypasses snap, fine trim keeps the clip selected',async ({page})=>{
  const clip=await recording(page)
  await button(page,'Snap to grid').click()
  async function drag(grip:boolean,dx:number) {
    const target=grip ? clip.locator('.trim-start.trim-grip') : clip
    const box=(await target.boundingBox())!
    const x=box.x+box.width/2,y=box.y+box.height/2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+dx,y,{steps:5})
    await page.mouse.up()
  }
  await drag(false,50)
  await expect(clip).toHaveAttribute('aria-label',/00:00.500/)
  await button(page,'Undo').click()
  await expect(clip).toHaveAttribute('aria-label',/00:00.000/)
  await expect(clip).toBeEnabled()
  await page.keyboard.down('Alt')
  await drag(false,50)
  await page.keyboard.up('Alt')
  await expect(clip).toHaveAttribute('aria-label',/00:00.625/)
  await expect(clip).toBeEnabled()
  const primary=await page.evaluate(()=>/Mac|iPhone|iPad|iPod/.test(navigator.platform)?'Meta':'Control')
  await page.keyboard.down(primary)
  await drag(true,40)
  await page.keyboard.up(primary)
  await expect(clip).toHaveAttribute('aria-label',/00:00.675/)
  await expect(clip).toHaveAttribute('aria-pressed','true')
})

test('custom timeline wheel zoom persists and resets independently of clip edits',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  const clip=await recording(page)
  await settings(page)
  const customize=page.getByText('Customize wheel gestures',{exact:true})
  await customize.click()
  const binding=page.getByRole('combobox',{name:'Wheel',exact:true})
  await binding.selectOption('zoom')
  await button(page,'Save mouse profile').click()
  await page.reload()
  await expect(clip).toHaveCount(1)
  const box=(await clip.boundingBox())!
  await clip.dispatchEvent('wheel',{deltaY:-100,clientX:box.x+36,clientY:box.y+10,cancelable:true})
  await expect.poll(async()=>(await clip.boundingBox())!.width).toBeGreaterThan(box.width)
  await settings(page)
  await customize.click()
  await expect(binding).toHaveValue('zoom')
  await button(page,'Reset wheel gestures').click()
  await expect(binding).toHaveValue('')
  await button(page,'Save mouse profile').click()
  await page.reload()
  await settings(page)
  await customize.click()
  await expect(binding).toHaveValue('')
  expect(await page.getByRole('dialog').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1)
})

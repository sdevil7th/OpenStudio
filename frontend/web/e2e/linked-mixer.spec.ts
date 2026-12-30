import {test,expect,type Page} from '@playwright/test'
import {wav} from '../wav'
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function start(page:Page){
  await page.setViewportSize({width:1280,height:800})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Take.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.08)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
}
async function command(page:Page,name:string){
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill(name)
  await search.press('Enter')
}
async function launch(page:Page){
  const opened=page.waitForEvent('popup')
  await command(page,'Open mixer in new window')
  const win=await opened
  await expect(win.getByRole('region',{name:'Linked mixer'})).toBeVisible()
  return win
}

test('the second window uses the active editor history and locks while a dialog owns the project',async({page})=>{
  await start(page)
  await button(page,'Docked mixer').click()
  await expect(page.getByRole('region',{name:'Docked mixer'})).toHaveCount(0)
  const win=await launch(page)
  expect(await win.evaluate(()=>window.opener===null)).toBe(true)
  await expect(win.locator('script')).toHaveCount(0)
  const volume=win.getByLabel('Strip 1 volume',{exact:true})
  await expect(volume).toBeEnabled()
  const old=await volume.inputValue()
  await volume.press('ArrowLeft')
  await expect(volume).toHaveValue(String(Number(old)-1))
  await button(page,'Undo').click()
  await expect(volume).toHaveValue(old)
  await expect(button(page,'Redo')).toBeEnabled()
  await button(page,'Session options').click()
  await expect(volume).toBeDisabled()
  await button(page,'Switch projects').click()
  await button(page,'New local project').click()
  await expect(volume).toHaveCount(0)
  await button(page,'Undo').click()
  await expect(volume).toHaveValue(old)
  await win.setViewportSize({width:320,height:568})
  expect(await win.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await Promise.all([win.waitForEvent('close'),button(win,'Return mixer').click().catch(e=>{if(!win.isClosed()||!String(e).includes('closed'))throw e})])
  await expect.poll(()=>win.isClosed()).toBe(true)
  await expect(page.getByRole('region',{name:'Docked mixer'})).toBeVisible()
})

test('blocked popup preserves the dock, Escape cancels a linked gesture, and close retires the portal',async({page})=>{
  await start(page)
  await button(page,'Mixer and recording settings').click()
  await expect(page.locator('.inspector')).toBeVisible()
  await page.evaluate(()=>{
    const open=window.open
    window.open=()=>{window.open=open;return null}
  })
  await command(page,'Open mixer in new window')
  await expect(page.getByText(/mixer window could not open/)).toBeVisible()
  await expect(page.locator('.inspector')).toBeVisible()
  const win=await launch(page)
  const volume=win.getByLabel('Strip 1 volume',{exact:true})
  const previous=await volume.inputValue()
  await volume.focus()
  await win.keyboard.down('ArrowLeft')
  await expect(volume).toHaveValue(String(Number(previous)-1))
  await win.keyboard.press('Escape')
  await win.keyboard.up('ArrowLeft')
  await expect(volume).toHaveValue(previous)
  await win.close()
  await expect(page.getByRole('region',{name:'Docked mixer'})).toBeVisible()
  await expect(page.getByRole('region',{name:'Docked mixer'}).getByLabel('Strip 1 volume')).toHaveValue(previous)
  const next=await launch(page)
  await page.reload()
  await expect.poll(()=>next.isClosed()).toBe(true)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test.describe('touch mixer window',()=>{
  test.use({hasTouch:true})
  async function aligned(win:Page){
    const levels=await win.locator('.mixer-dock .strip-level input[type=range]').evaluateAll(items=>
      items.map(el=>{const rect=el.getBoundingClientRect();return [Math.round(rect.top),Math.round(rect.bottom)]}))
    expect(levels).toHaveLength(2)
    expect(levels[0]).toEqual(levels[1])
  }
  test('the tablet dock keeps header controls reachable and faders aligned',async({page})=>{
    await start(page)
    await page.setViewportSize({width:1024,height:720})
    const close=button(page,'Close docked mixer')
    await expect(close).toBeVisible()
    for(const target of [close,button(page,'Strip 1 mute'),button(page,'Strip 1 solo')]){
      const box=await target.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
      await target.tap({trial:true})
    }
    await aligned(page)
    await close.tap()
    await expect(close).toHaveCount(0)
  })
  test('strip buttons and sliders remain reachable on a narrow or short touch display',async({page},info)=>{
    await start(page)
    const win=await launch(page)
    const mute=button(win,'Strip 1 mute')
    await expect(mute).toBeEnabled()
    const targets=[mute,button(win,'Strip 1 solo'),button(win,'Master mute'),
      win.getByLabel('Strip 1 balance',{exact:true}),win.getByLabel('Strip 1 volume',{exact:true})]
    for(const size of [{width:320,height:568},{width:568,height:320},{width:1024,height:768}]){
      await win.setViewportSize(size)
      await expect.poll(()=>win.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
      for(const target of targets){
        await target.scrollIntoViewIfNeeded()
        const {width,height,hit}=await target.evaluate(el=>{
          const r=el.getBoundingClientRect()
          return {width:r.width,height:r.height,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
        })
        expect(hit).toBe(true)
        expect(Math.floor(width)).toBeGreaterThanOrEqual(44)
        expect(Math.floor(height)).toBeGreaterThanOrEqual(44)
      }
      await aligned(win)
      if(size.width===320)await win.screenshot({path:info.outputPath('touch-strips.png')})
      await mute.tap()
      await expect(mute).toHaveAttribute('aria-pressed','true')
      await button(page,'Undo').tap()
      await expect(mute).toHaveAttribute('aria-pressed','false')
    }
    await win.close()
  })
})

test('linked strip shortcuts keep keyboard ownership after saving without capturing native activation',async({page})=>{
  await start(page)
  const win=await launch(page)
  const title=button(win,'Select Strip 1 · Take')
  await title.press('m')
  await expect(button(win,'Strip 1 mute')).toHaveAttribute('aria-pressed','true')
  await expect(title).toBeEnabled()
  await expect(title).toBeFocused()
  await win.keyboard.press('s')
  await expect(button(win,'Strip 1 solo')).toHaveAttribute('aria-pressed','true')
  await expect(title).toBeFocused()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button(win,'Strip 1 solo').press('Enter')
  await expect(button(win,'Strip 1 solo')).not.toHaveAttribute('aria-pressed','true')
  await win.close()
})

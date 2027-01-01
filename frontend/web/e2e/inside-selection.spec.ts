import {expect,test,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

const title='Range, loop and punch'
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const clips=(page:Page)=>page.locator('.audio-clip')
const selected=(page:Page)=>page.locator('.audio-clip[aria-pressed=true]')
const dialog=(page:Page)=>page.getByRole('dialog',{name:title})
async function range(page:Page,from:number,to:number) {
  await button(page,title).click()
  await dialog(page).getByLabel('In seconds').fill(String(from))
  await dialog(page).getByLabel('Out seconds').fill(String(to))
}

async function prepare(page:Page) {
  await page.setViewportSize({width:320,height:690})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Source.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(2*RATE).fill(.125)])),
  })
  await expect(clips(page)).toHaveCount(1)
  await range(page,.5,1)
  await dialog(page).getByText('Edit time selection',{exact:true}).click()
  await button(page,'Add razor area').click()
  await expect(button(page,'Select clips inside')).toHaveCount(0)
  await button(page,'Split at area edges').click()
  await expect(clips(page)).toHaveCount(3)
  await button(page,'More edits').click()
  await button(page,'Select all clips').click()
  await expect(selected(page)).toHaveCount(3)
}

async function command(page:Page,name:string) {
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill(name)
  await search.press('Enter')
  await expect(search).toHaveCount(0)
}

test('whole clips only, independent punch, palette selection, and no selection undo entry',async({page})=>{
  await prepare(page)
  await range(page,0,2)
  await button(page,'Punch next take').click()
  await range(page,.5,1)
  await expect(button(page,'Select clips inside')).toHaveAccessibleDescription(/1 whole clip inside/)
  expect(await dialog(page).evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Select clips inside').click()
  await expect(selected(page)).toHaveCount(1)
  await expect(selected(page)).toHaveAttribute('data-frame',String(RATE/2))
  await expect(page.locator('.range-position')).toContainText('Punch · 00:00.000 – 00:02.000')
  await command(page,'Select all clips')
  await expect(selected(page)).toHaveCount(3)
  await command(page,'Select clips inside time selection')
  await expect(selected(page)).toHaveCount(1)
  await expect(selected(page)).toHaveAttribute('data-frame',String(RATE/2))
  await range(page,.51,1.1)
  await expect(button(page,'Select clips inside')).toHaveAccessibleDescription(/clears the clip selection/)
  await button(page,'Select clips inside').click()
  await expect(selected(page)).toHaveCount(0)
  await button(page,'Undo').click()
  await expect(clips(page)).toHaveCount(1)
})

test('Range previews outside group members and leaves locked clips locked',async({page})=>{
  await prepare(page)
  await command(page,'Group selected clips')
  await expect(page.locator('.audio-clip[data-grouped=true]')).toHaveCount(3)
  await command(page,'Lock selected clips')
  await expect(page.locator('.audio-clip[data-locked=true]')).toHaveCount(3)
  await range(page,.5,1)
  await expect(button(page,'Select clips inside')).toHaveAccessibleDescription(/2 linked outside.*3 locked/)
  await button(page,'Select clips inside').click()
  await expect(selected(page)).toHaveCount(3)
  await expect(page.locator('.audio-clip[data-primary=true]')).toHaveAttribute('data-frame',String(RATE/2))
  await button(page,'Grouped').click()
  await expect(selected(page)).toHaveCount(1)
  await expect(selected(page)).toHaveAttribute('data-locked','true')
  await expect(selected(page)).toHaveAttribute('data-frame',String(RATE/2))
})

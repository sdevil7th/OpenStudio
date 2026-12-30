import {expect,test,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {unpack} from '../archive'
import {RATE} from '../session'
import {wav} from '../wav'

const title='Range, loop and punch'
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const dialog=(page:Page)=>page.getByRole('dialog',{name:title})
const clips=(page:Page)=>page.locator('.audio-clip')
const rows=(page:Page)=>page.locator('.track-row[data-wave-track]')

async function setup(page:Page,tracks=1) {
  await page.setViewportSize({width:320,height:690})
  await page.goto('/')
  // Independent channels make a stale or broadened row selection audible in the WAV.
  const signal=Float32Array.from({length:2*RATE},(_,k)=>(512+(k*71)%997)/8192)
  const quiet=new Float32Array(signal.length)
  for(let i=0;i<tracks;i++){
    await page.getByLabel('Import audio file').setInputFiles({
      name:(i?'Right':'Left')+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav(i?[quiet,signal]:[signal,quiet])),
    })
    await expect(clips(page)).toHaveCount(i+1)
  }
}

async function open(page:Page) {
  await button(page,title).click()
  await dialog(page).getByText('Edit time selection',{exact:true}).click()
}
async function area(page:Page,from:number,to:number) {
  await dialog(page).getByLabel('In seconds').fill(String(from))
  await dialog(page).getByLabel('Out seconds').fill(String(to))
  await button(page,'Add razor area').click()
}
async function stage(page:Page) {
  // Enter out of order. The first two spans in time overlap by a quarter second.
  await area(page,1.25,1.5)
  await area(page,.5,1)
  await area(page,.25,.75)
  await expect(button(page,'Remove area 3')).toBeVisible()
}
async function apply(page:Page,name:string) {
  await button(page,name).click()
  await expect(dialog(page)).toHaveCount(0)
}
async function save(page:Page,name:string) {
  await button(page,'Export').click()
  const pending=page.waitForEvent('download')
  await button(page,name).click()
  return readFile(await (await pending).path())
}
const mix=(page:Page)=>save(page,'Stereo mix · WAV')

test('areas remember their track scope, merge overlaps once and preserve every other sample after reload',async({page})=>{
  await setup(page,2)
  const original=await mix(page)
  expect(original.length).toBe(44+2*RATE*4)
  expect(original.readInt16LE(44+RATE*2)).toBeGreaterThan(0)
  expect(original.readInt16LE(46+RATE*2)).toBeGreaterThan(0)
  const muted=Buffer.from(original)
  // Left only [0.25, 1), then both channels [1.25, 1.5).
  for(let i=RATE/4;i<RATE;i++)muted.writeInt16LE(0,44+i*4)
  muted.fill(0,44+5*RATE,44+6*RATE)
  await open(page)
  await area(page,1.25,1.5)
  const sheet=dialog(page)
  await sheet.getByLabel('Razor edit by track').check()
  await sheet.getByLabel(/Razor track 1/).check()
  await sheet.getByLabel(/Razor track 2/).uncheck()
  await area(page,.5,1)
  await area(page,.25,.75)
  await expect(button(page,'Remove area 3')).toBeVisible()
  expect(await sheet.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Close').click()
  await expect(clips(page)).toHaveCount(2)
  await button(page,title).click()
  await expect(button(page,'Remove area 3')).toBeVisible()
  await apply(page,'Mute areas')
  await expect(rows(page).first().locator('.audio-clip')).toHaveCount(5)
  await expect(rows(page).last().locator('.audio-clip')).toHaveCount(3)
  expect((await mix(page)).equals(muted)).toBe(true)
  await button(page,'Undo').click()
  await expect(clips(page)).toHaveCount(2)
  expect((await mix(page)).equals(original)).toBe(true)
  await button(page,'Redo').click()
  await expect(clips(page)).toHaveCount(8)
  await page.reload()
  await expect(clips(page)).toHaveCount(8)
  expect((await mix(page)).equals(muted)).toBe(true)
  await open(page)
  await area(page,0,2)
  await apply(page,'Unmute areas')
  expect((await mix(page)).equals(original)).toBe(true)
})

test('remove and clear cancel staged areas, then split only union edges in one undoable edit',async({page})=>{
  await setup(page)
  const before=await mix(page)
  await open(page)
  await stage(page)
  await button(page,'Remove area 1').click()
  await expect(button(page,'Remove area 3')).toHaveCount(0)
  await expect(button(page,'Remove area 2')).toBeVisible()
  await button(page,'Clear areas').click()
  await expect(button(page,'Remove area 1')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect((await mix(page)).equals(before)).toBe(true)
  await open(page)
  await stage(page)
  await apply(page,'Split at area edges')
  await expect(clips(page)).toHaveCount(5)
  await open(page)
  await expect(button(page,'Remove area 1')).toHaveCount(0)
  await button(page,'Close').click()
  expect((await mix(page)).equals(before)).toBe(true)
  await button(page,'Undo').click()
  await expect(clips(page)).toHaveCount(1)
})

for(const action of ['Copy areas','Cut areas','Delete area contents'])test(action+' preserves the gap and original offsets',async({page})=>{
  await setup(page)
  const original=await mix(page)
  await open(page)
  await stage(page)
  await apply(page,action)
  const copy=action==='Copy areas'
  await expect(clips(page)).toHaveCount(copy?1:3)
  const expected=Buffer.from(original)
  if(!copy){
    expected.fill(0,44+RATE,44+4*RATE)
    expected.fill(0,44+5*RATE,44+6*RATE)
  }
  expect((await mix(page)).equals(expected)).toBe(true)
  if(action!=='Delete area contents'){
    await button(page,'Return to start').click()
    await page.keyboard.press('Control+Shift+p')
    const search=page.getByLabel('Find a command')
    await search.fill('Paste on new tracks')
    await search.press('Enter')
    await expect(rows(page)).toHaveCount(2)
    const {doc}=await unpack(new Blob([await save(page,'Editable project · ZIP')]))
    expect(doc.tracks[1].clips.map(c=>[c.start,c.length,c.offset])).toEqual([
      [0,3*RATE/4,RATE/4],[RATE,RATE/4,5*RATE/4],
    ])
    await button(page,'Undo').click()
    await expect(rows(page)).toHaveCount(1)
  }
  if(!copy){
    await button(page,'Undo').click()
    await expect(clips(page)).toHaveCount(1)
    expect((await mix(page)).equals(original)).toBe(true)
  }
})

test('staged areas protect entire clips from keyboard edits and retire on Escape or track changes',async({page})=>{
  await setup(page)
  await page.setViewportSize({width:1100,height:740})
  const original=await mix(page)
  await open(page)
  await stage(page)
  await button(page,'Close').click()
  const marks=page.locator('.audio-clip .razor-preview')
  await expect(marks).toHaveCount(1)
  await expect(marks).toBeVisible()
  const gradient=await marks.evaluate(el=>getComputedStyle(el).backgroundImage)
  expect(gradient).toContain('linear-gradient(')
  for(const edge of ['12.5%','50%','62.5%','75%'])expect(gradient).toContain(edge)
  for(const key of ['Delete','Backspace','Control+x']){
    await clips(page).focus()
    await page.keyboard.press(key)
    await expect(dialog(page)).toBeVisible()
    await expect(button(page,'Remove area 3')).toBeVisible()
    await button(page,'Close').click()
    await expect(marks).toHaveCount(1)
    await expect(clips(page)).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(marks).toHaveCount(0)
  expect((await mix(page)).equals(original)).toBe(true)
  await open(page)
  await expect(button(page,'Remove area 1')).toHaveCount(0)
  await area(page,.125,.375)
  await button(page,'Close').click()
  await expect(marks).toHaveCount(1)
  await button(page,'Mute Left').click()
  await expect(button(page,'Mute Left')).toHaveAttribute('aria-pressed','true')
  await expect(marks).toHaveCount(0)
  await open(page)
  await expect(button(page,'Remove area 1')).toHaveCount(0)
})

test('paint a lane, subtract a smaller span, then review and apply in one command',async({page})=>{
  await setup(page,2)
  const original=await mix(page)
  async function paint(label:string,from:number,to:number) {
    await button(page,title).click()
    await button(page,label).click()
    const lane=rows(page).first().locator('[data-razor-lane="1"]')
    await expect(lane).toBeVisible()
    const box=(await lane.boundingBox())!
    const y=box.y+box.height/2
    await page.mouse.move(box.x+from,y)
    await page.mouse.down()
    await page.mouse.move(box.x+to,y,{steps:5})
    await expect(lane.locator('i')).toBeVisible()
    await expect(clips(page)).toHaveCount(2)
    await page.mouse.up()
    await expect(lane).toHaveCount(0)
  }
  await paint('Paint a razor area',120,20)
  await expect(rows(page).first().locator('.razor-preview')).toHaveCount(1)
  await expect(rows(page).last().locator('.razor-preview')).toHaveCount(0)
  await paint('Erase a razor mark',40,80)
  await button(page,title).click()
  await expect(button(page,'Remove area 2')).toBeVisible()
  await expect(dialog(page).getByText('0.25 – 0.5 s')).toBeVisible()
  await expect(dialog(page).getByText('1 – 1.5 s')).toBeVisible()
  await apply(page,'Mute areas')
  const muted=Buffer.from(original)
  for(let i=RATE/4;i<1.5*RATE;i++)if(i<RATE/2 || i>=RATE)muted.writeInt16LE(0,44+i*4)
  expect((await mix(page)).equals(muted)).toBe(true)
  await button(page,'Undo').click()
  expect((await mix(page)).equals(original)).toBe(true)
})

test('subtract typed times from one checked track without losing the other marks',async({page})=>{
  await setup(page,2)
  await open(page)
  await area(page,.25,1.75)
  const sheet=dialog(page)
  await sheet.getByLabel('Razor edit by track').check()
  await sheet.getByLabel(/Razor track 1/).check()
  await sheet.getByLabel(/Razor track 2/).uncheck()
  await sheet.getByLabel('In seconds').fill('0.75')
  await sheet.getByLabel('Out seconds').fill('1.25')
  await button(page,'Subtract from marks').click()
  await expect(button(page,'Remove area 3')).toBeVisible()
  await apply(page,'Split at area edges')
  await expect(rows(page).first().locator('.audio-clip')).toHaveCount(5)
  await expect(rows(page).last().locator('.audio-clip')).toHaveCount(3)
  await button(page,'Undo').click()
  await expect(clips(page)).toHaveCount(2)
})

test('the first armed or held paint stroke cannot dispatch an edit to a previous selection',async({page})=>{
  await setup(page)
  const before=await mix(page)
  await clips(page).first().click()
  await expect(clips(page)).toHaveAttribute('aria-pressed','true')
  await button(page,title).click()
  await button(page,'Paint a razor area').click()
  const lane=page.locator('[data-razor-lane="1"]')
  await page.keyboard.press('Delete')
  await expect(lane).toBeVisible()
  const box=(await lane.boundingBox())!
  await page.mouse.move(box.x+30,box.y+20)
  await page.mouse.down()
  await page.mouse.move(box.x+94,box.y+20)
  await expect(lane.locator('i')).toBeVisible()
  for(const key of ['Backspace','Delete','Control+x','Meta+x','Control+Shift+p'])await page.keyboard.press(key)
  await expect(clips(page)).toHaveCount(1)
  await expect(lane.locator('i')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(lane).toHaveCount(0)
  await expect(page.locator('.razor-preview')).toHaveCount(0)
  await expect(clips(page)).toHaveCount(1)
  expect((await mix(page)).equals(before)).toBe(true)
})

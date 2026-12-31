import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const caption = (page: Page) => page.getByRole('button', { name: /^Loop ·/ })
const ruler = (page: Page) => page.getByRole('slider', { name: 'Playhead' })

async function load(page: Page) {
  await page.goto('/')
  // Asymmetric channels and a changing signal distinguish a real selection
  // from a same-length export starting at zero, a swapped pair or silence.
  const left = Float32Array.from({ length: 3 * RATE }, (_, i) => ((i * 17) % 4093 - 2046) / 32768)
  const right = left.map((_, i) => i < RATE ? -.125 : .25)
  await page.getByLabel('Import audio file').setInputFiles({
    name: 'Boundaries.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav([left, right])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(button(page, 'Range, loop and punch')).toBeEnabled()
}

async function arm(page: Page) {
  const range = button(page, 'Range, loop and punch')
  await expect(range).toContainText('Range')
  await range.tap()
  const sheet = page.getByRole('dialog', { name: 'Range, loop and punch' })
  await sheet.getByRole('button', { name: 'Select on timeline' }).tap()
  await expect(sheet).toHaveCount(0)
  await expect(button(page, 'Cancel range selection')).toBeInViewport()
}

async function drag(page: Page, from: number, to: number, pointer: 'mouse' | 'touch' | 'hold' = 'mouse') {
  const box = (await ruler(page).boundingBox())!
  const y = box.y + 10
  if (pointer === 'mouse') {
    await page.mouse.move(box.x + from, y)
    await page.mouse.down()
    await page.mouse.move(box.x + to, y, { steps: 6 })
    await page.mouse.up()
    return
  }
  // Browser-generated pointer events exercise real touch arbitration, capture
  // and release. Synthetic dispatchEvent skips those parts of a ruler drag.
  const touch = await page.context().newCDPSession(page)
  const point = (offset: number) => [{ x: box.x + offset, y }]
  try {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from) })
    // Wait for the 400 ms hold cue, not an arbitrary delay under load.
    if (pointer === 'hold') await expect(ruler(page)).toHaveAttribute('data-selecting', 'true')
    for (let i = 1; i <= 5; i++) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(from + (to - from) * i / 5) })
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await touch.detach()
  }
}

async function reachable(control: Locator) {
  await expect(control).toBeInViewport({ ratio: .99 })
  await expect.poll(() => control.evaluate(el => {
    const r = el.getBoundingClientRect()
    return [.2, .5, .8].every(f => el.contains(document.elementFromPoint(r.x + r.width * f, r.y + r.height / 2)))
  })).toBe(true)
}

async function save(page: Page, name: string) {
  const download = page.waitForEvent('download')
  await button(page, name).click()
  return readFile(await (await download).path())
}

test('selecting backwards without Shift renders the exact loop interval and plays through the wrap', async ({ page }) => {
  await load(page)
  await arm(page)
  // Default zoom is 80 pixels per second. Select [0.5 s, 1.5 s) in reverse.
  await drag(page, 120, 40)
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
  await expect(button(page, 'Cancel range selection')).toHaveCount(0)
  const timeline = ruler(page)
  await button(page, 'Play').click()
  await expect(button(page, 'Pause')).toBeVisible()
  let reachedEnd = false
  await expect.poll(async () => {
    const seconds = Number(await timeline.getAttribute('aria-valuenow'))
    if (seconds >= 1.1 && seconds < 1.5) reachedEnd = true
    return reachedEnd && seconds >= .5 && seconds < .9
  }, { intervals: [60, 100], timeout: 6000 }).toBe(true)
  await button(page, 'Stop').click()

  await button(page, 'Render range').click()
  const sheet = page.getByRole('dialog', { name: 'Export session' })
  await expect(sheet.getByText('Render settings', { exact: true })).toBeVisible()
  await expect(sheet.getByLabel('Render source')).toBeVisible()
  await expect(sheet.getByLabel('Render source')).toHaveValue('master')
  await expect(sheet.getByLabel('Export interval')).toHaveValue('selection')
  await expect(sheet.getByLabel('Export interval').locator('option:checked')).toHaveText('Time selection · 00:00.500 – 00:01.500')
  const range = await save(page, 'Range mix · WAV')
  expect(range.readUInt16LE(22)).toBe(2)
  expect(range.readUInt32LE(24)).toBe(RATE)
  expect(range.readUInt16LE(34)).toBe(16)
  expect(range.readUInt32LE(40)).toBe(RATE * 4)
  expect(range.length).toBe(44 + RATE * 4)
  expect(range.readInt16LE(46)).toBeLessThan(0)
  expect(range.readInt16LE(46 + RATE / 2 * 4)).toBeGreaterThan(0)

  await button(page, 'Turn off range').click()
  await expect(caption(page)).toHaveCount(0)
  await button(page, 'Export').click()
  const full = await save(page, 'Stereo mix · WAV')
  expect(range.subarray(44).equals(full.subarray(44 + RATE / 2 * 4, 44 + 3 * RATE / 2 * 4))).toBe(true)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('cancel keeps prior bounds, restores normal scrubbing and leaves phone and tablet actions reachable', async ({ page, browserName }, info) => {
  await load(page)
  await arm(page)
  const { x, y } = (await ruler(page).boundingBox())!
  await page.mouse.move(x + 40, y + 10)
  await page.mouse.down()
  await page.mouse.move(x + 120, y + 10, { steps: 4 })
  await expect(page.locator('.ruler-range')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.ruler-range')).toHaveCount(0)
  await expect(button(page, 'Cancel range selection')).toHaveCount(0)
  await drag(page, 40, 80)
  await expect(ruler(page)).toHaveAttribute('aria-valuenow', '1')
  await expect(caption(page)).toHaveCount(0)

  const pointer = browserName === 'chromium' ? 'touch' : 'mouse'
  await arm(page)
  await drag(page, 40, 120, pointer)
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
  await drag(page, 120, 160, pointer)
  await expect(caption(page)).toContainText('00:00.500 – 00:02.000')
  await arm(page)
  await button(page, 'Cancel range selection').click()
  await expect(caption(page)).toContainText('00:00.500 – 00:02.000')
  for (const [width, height] of [[320,568],[568,320],[844,390],[768,1024],[1280,800]]) {
    await page.setViewportSize({ width, height })
    await reachable(caption(page))
    await reachable(button(page, 'Render range'))
    await reachable(button(page, 'Turn off range'))
    await reachable(button(page, 'Play click only metronome'))
    await reachable(button(page, 'Recording setup'))
    if (width === 320 || width === 568) await page.screenshot({ path: info.outputPath('range-' + width + '.png') })
    // A footer and range bar can both fit while leaving only the sticky ruler
    // visible. Check an actual hit on the loaded clip, not just its DOM box.
    await expect.poll(() => page.locator('.audio-clip').evaluate(clip => {
      const r = clip.getBoundingClientRect()
      const view = clip.closest('.timeline-scroll')!
      const bounds = view.getBoundingClientRect()
      const top = Math.max(r.y, bounds.y, view.querySelector('.ruler')!.getBoundingClientRect().bottom)
      const bottom = Math.min(r.bottom, bounds.bottom)
      return bottom > top && clip.contains(document.elementFromPoint(r.x + r.width / 2, (top + bottom) / 2))
    }), { message: 'Loaded clip is obscured at ' + width + ' × ' + height }).toBe(true)
  }
  await button(page, 'Turn off range').click()
  await expect(page.locator('.ruler-range')).toHaveCount(0)
  await expect(button(page, 'Render range')).toHaveCount(0)
})

test('exact export bounds shorter than a loop do not arm playback or punch', async ({ page }) => {
  await load(page)
  await button(page, 'Range, loop and punch').click()
  const sheet = page.getByRole('dialog', { name: 'Range, loop and punch' })
  await sheet.getByLabel('In seconds').fill('0.875')
  await sheet.getByLabel('Out seconds').fill('0.875')
  const render = sheet.getByRole('button', { name: 'Render range' })
  await expect(render).toBeDisabled()
  await sheet.getByLabel('Out seconds').fill('1')
  await expect(button(page, 'Loop playback')).toBeDisabled()
  await expect(button(page, 'Punch next take')).toBeDisabled()
  await render.click()
  const bytes = await save(page, 'Range mix · WAV')
  expect(bytes.length).toBe(44 + RATE / 8 * 4)
  // The right channel flips sign at exactly one second. The end is exclusive.
  expect(bytes.readInt16LE(bytes.length - 2)).toBeLessThan(0)
  await expect(page.locator('.ruler-range')).toHaveCount(0)
  await expect(button(page, 'Turn off range')).toHaveCount(0)
})

test('drag from a touch hold, then cancel a redraw without replacing an armed punch', async ({ page, browserName }) => {
  await load(page)
  if (browserName === 'chromium') {
    await drag(page, 40, 120, 'hold')
    await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
    await button(page, 'Turn off range').tap()
  }
  await button(page, 'Range, loop and punch').tap()
  const sheet = page.getByRole('dialog', { name: 'Range, loop and punch' })
  await sheet.getByLabel('In seconds').fill('0.75')
  await sheet.getByLabel('Out seconds').fill('1.25')
  await button(page, 'Punch next take').tap()
  const punch = page.getByRole('button', { name: /^Punch ·/ })
  await expect(punch).toContainText('00:00.750 – 00:01.250')
  if (browserName === 'chromium') {
    // Away from either handle, a 125 ms drag is too short to replace a punch.
    await drag(page, 132, 142, 'hold')
    await expect(ruler(page)).toHaveAttribute('data-selecting', 'false')
    await expect(punch).toContainText('00:00.750 – 00:01.250')
  }
  await arm(page)
  await button(page, 'Cancel range selection').tap()
  await expect(punch).toContainText('00:00.750 – 00:01.250')
  await expect(caption(page)).toHaveCount(0)
  await button(page, 'Turn off range').tap()
  await expect(punch).toHaveCount(0)
  await expect(page.locator('.ruler-range')).toHaveCount(0)
})

test('a short edit selection renders independently of a loop and both can be cleared separately',async({page,browserName},info)=>{
  await load(page)
  await arm(page)
  await drag(page,40,120)
  const time=ruler(page)
  const before=await time.getAttribute('aria-valuenow')
  await button(page,'Range, loop and punch').tap()
  await button(page,'Draw edit selection').tap()
  await drag(page,80,70,browserName==='chromium'?'touch':'mouse')
  const area=page.locator('.range-position')
  await expect(area).toContainText('Edit · 00:00.875 – 00:01.000')
  await expect(area).toContainText('Loop · 00:00.500 – 00:01.500')
  await expect(time).toHaveAttribute('aria-valuenow',before!)
  for(const [width,height] of [[320,568],[568,320],[820,1180],[1366,760]]){
    await page.setViewportSize({width,height})
    await reachable(area)
    await reachable(button(page,'Render range'))
    await reachable(button(page,'Clear edit selection'))
    if(browserName==='chromium')await page.screenshot({path:info.outputPath('selection-'+width+'.png')})
  }
  await button(page,'Render range').click()
  const bytes=await save(page,'Range mix · WAV')
  expect(bytes.length).toBe(44+RATE/8*4)
  expect(bytes.readInt16LE(bytes.length-2)).toBeLessThan(0)
  await button(page,'Export').click()
  await page.getByText('Render settings',{exact:true}).click()
  const interval=page.getByLabel('Export interval')
  await expect(interval.locator('option:checked')).toHaveText('Edit selection · 00:00.875 – 00:01.000')
  await interval.selectOption('transport')
  await expect(interval.locator('option:checked')).toHaveText('Playback loop · 00:00.500 – 00:01.500')
  const loop=await save(page,'Range mix · WAV')
  expect(loop.length).toBe(44+RATE*4)
  await area.click()
  await expect(button(page,'Punch next take')).toBeDisabled()
  await button(page,'Clear loop').click()
  await expect(area).toHaveText('Edit · 00:00.875 – 00:01.000')
  await expect(page.locator('.transport-bounds')).toHaveCount(0)
  await button(page,'Clear edit selection').click()
  await expect(area).toHaveCount(0)
})

test('a selection alone never loops and cannot change the punch window',async({page})=>{
  await load(page)
  await button(page,'Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('0.25')
  await page.getByLabel('Out seconds').fill('0.75')
  await button(page,'Set edit selection').click()
  await button(page,'Play').click()
  await expect.poll(async()=>Number(await ruler(page).getAttribute('aria-valuenow'))).toBeGreaterThan(.9)
  await button(page,'Stop').click()
  await page.locator('.range-position').click()
  await button(page,'Punch next take').click()
  await expect(page.locator('.transport-bounds')).toHaveAttribute('data-mode','punch')
  await drag(page,60,100)
  const area=page.locator('.range-position')
  await expect(area).toContainText('Edit · 00:00.250 – 00:01.250')
  await expect(area).toContainText('Punch · 00:00.250 – 00:00.750')
  await button(page,'Clear edit selection').click()
  await expect(area).toHaveText('Punch · 00:00.250 – 00:00.750')
  await button(page,'Turn off range').click()
  await expect(area).toHaveCount(0)
})

test('muting the independent edit selection keeps the playback loop and undoes together',async({page})=>{
  await load(page)
  await arm(page)
  await drag(page,40,120)
  await caption(page).click()
  await page.getByLabel('In seconds').fill('0.875')
  await page.getByLabel('Out seconds').fill('1')
  await button(page,'Set edit selection').click()
  await page.locator('.range-position').click()
  await page.getByText('Edit time selection',{exact:true}).click()
  await button(page,'Mute selected audio').click()
  await expect(page.locator('.audio-clip')).toHaveCount(3)
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
  await button(page,'Render range').click()
  const bytes=await save(page,'Range mix · WAV')
  expect(bytes.length).toBe(44+RATE*4)
  const start=44+RATE*3/8*4
  const stop=44+RATE/2*4
  expect(bytes.subarray(start,stop).every(v=>v===0)).toBe(true)
  expect(bytes.readInt16LE(start-2)).toBeLessThan(0)
  expect(bytes.readInt16LE(stop+2)).toBeGreaterThan(0)
  await button(page,'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
})

test('drawing a punch parks the prior loop until explicitly restored or cleared',async({page})=>{
  await load(page)
  await arm(page)
  await drag(page,40,120)
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
  async function drawPunch() {
    await button(page,'Range, loop and punch').click()
    await button(page,'Draw punch on ruler').click()
    await drag(page,20,100)
    await expect(page.locator('.range-position')).toContainText('Punch · 00:00.250 – 00:01.250')
    await button(page,'Range, loop and punch').click()
    await expect(page.getByText(/Loop paused/)).toContainText('00:00.500 – 00:01.500')
  }
  await drawPunch()
  await button(page,'Cancel punch and restore loop').click()
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
  await drawPunch()
  await button(page,'Clear range').click()
  await expect(page.locator('.range-position')).toHaveCount(0)
})

test('touch painting stages one source without seeking, editing or replacing the transport',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Chromium synthetic touch only.')
  await load(page)
  await arm(page)
  await drag(page,20,100)
  const before=await page.locator('.clock').textContent()
  await button(page,'Range, loop and punch').tap()
  await button(page,'Paint a razor area').tap()
  const lane=page.locator('[data-razor-lane="1"]')
  const box=(await lane.boundingBox())!
  const touch=await page.context().newCDPSession(page)
  const point=(x:number)=>[{x:box.x+x,y:box.y+box.height/2}]
  try {
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:point(32)})
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:point(115)})
    await expect(lane.locator('i')).toBeVisible()
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await expect(page.locator('.razor-preview')).toHaveCount(1)
    await expect(page.locator('.audio-clip')).toHaveCount(1)
    await expect(page.locator('.clock')).toHaveText(before!)
    await expect(caption(page)).toContainText('00:00.250 – 00:01.250')
  } finally {await touch.detach()}
})

test('saved one-frame edit survives Undo, Redo and reload without changing an armed or parked range',async({page})=>{
  await page.setViewportSize({width:320,height:630})
  await load(page)
  const panel=page.getByRole('dialog',{name:'Range, loop and punch'})
  const open=()=>button(page,'Range, loop and punch').click()
  const saved=panel.locator('summary').filter({hasText:'Saved edit ranges'})
  const area=page.locator('.range-position')
  await open()
  await panel.getByLabel('In seconds').fill('1')
  await panel.getByLabel('Out seconds').fill('1.00002')
  await saved.click()
  await panel.getByLabel('Edit range name').fill('Check one frame')
  await button(page,'Save In and Out').click()
  await expect(panel.getByText(/Saved Check one frame/)).toBeVisible()
  await expect(panel.getByText('1 – 1.00002 s · 1 frame')).toBeVisible()
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Close').click()
  await expect(area).toHaveCount(0)
  const region=button(page,'Jump to Check one frame')
  await expect(region).toHaveCount(1)
  await button(page,'Undo').click()
  await expect(region).toHaveCount(0)
  await button(page,'Redo').click()
  await expect(region).toHaveCount(1)
  await page.reload()
  await expect(region).toHaveCount(1)
  await expect(area).toHaveCount(0)
  for(const [from,to,action] of [['0.25','0.75','Loop playback'],['1.5','2.5','Punch next take']]){
    await open()
    await panel.getByLabel('In seconds').fill(from)
    await panel.getByLabel('Out seconds').fill(to)
    await button(page,action).click()
    await expect(panel).toHaveCount(0)
  }
  const before=await ruler(page).getAttribute('aria-valuenow')
  await open()
  await saved.click()
  await button(page,'Recall as edit selection').click()
  await expect(area).toContainText('1 fr')
  await expect(area).toContainText('Punch · 00:01.500 – 00:02.500')
  await expect(ruler(page)).toHaveAttribute('aria-valuenow',before!)
  await area.click()
  await expect(button(page,'Loop playback')).toBeDisabled()
  await button(page,'Cancel punch and restore loop').click()
  await expect(area).toContainText('Loop · 00:00.250 – 00:00.750')
  await expect(area).toContainText('1 fr')
})

test('a short landscape loop keeps the selected clip editing controls reachable', async ({page}) => {
  await load(page)
  await arm(page)
  await drag(page,40,120)
  await page.setViewportSize({width:815,height:360})
  await expect(caption(page)).toBeInViewport()
  const edits=button(page,'More edits')
  await expect(edits).toBeInViewport({ratio:.99})
  await edits.tap()
  await expect(button(page,'Mixer & automation')).toBeVisible()
  await button(page,'Close').click()
  await expect(caption(page)).toContainText('00:00.500 – 00:01.500')
})

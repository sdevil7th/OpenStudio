import { expect, test, type Page } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

async function launch(page: Page, seconds = 3) {
  await page.goto('/')
  const samples = new Float32Array(RATE * seconds)
  samples[128] = 0.125
  await page.getByLabel('Import audio file').setInputFiles({
    name: 'Pulse.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav([samples])),
  })
  const clip = page.locator('.audio-clip')
  await expect(clip).toHaveCount(1)
  return clip
}

test('ruler scrubs without deselecting and clip selection never seeks', async ({ page }) => {
  const clip = await launch(page)
  const ruler = page.getByRole('slider', { name: 'Playhead' })
  const at = (await ruler.boundingBox())!
  await page.mouse.move(at.x + 12, at.y + 10)
  await page.mouse.down()
  await page.mouse.move(at.x + 80, at.y + 10, { steps: 5 })
  await expect(ruler).toHaveAttribute('aria-valuenow', '1')
  await page.mouse.up()
  await clip.tap({ position: { x: 140, y: 8 } })
  await expect(clip).toHaveAttribute('aria-pressed', 'true')
  await expect(ruler).toHaveAttribute('aria-valuenow', '1')
  await clip.press('Enter')
  await expect(ruler).toHaveAttribute('aria-valuenow', '1')
  await ruler.press('ArrowRight')
  await expect(ruler).toHaveAttribute('aria-valuenow', '1.1')
})

test('trim previews once, cancels safely and undoes a whole drag in one step', async ({ page }) => {
  const clip = await launch(page)
  const grip = clip.locator('.trim-start.trim-grip')
  const start = (await grip.boundingBox())!
  const x = start.x + start.width / 2, y = start.y + start.height / 2
  // Simulate the OS taking a pointer back after preview has started. Use
  // the browser's actual pointer ID rather than assuming a mouse ID.
  await grip.evaluate(el => {
    el.addEventListener('pointerdown', event => {
      el.setAttribute('data-pointer', String((event as PointerEvent).pointerId))
    }, { once: true })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, { steps: 6 })
  await expect(clip.locator('.trim-shade')).toBeVisible()
  await grip.dispatchEvent('pointercancel', { pointerId: Number(await grip.getAttribute('data-pointer')) })
  await expect(clip.locator('.trim-shade')).toHaveCount(0)
  await page.mouse.up()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.000$/)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, { steps: 8 })
  await page.mouse.up()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.500$/)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.000$/)
  await page.reload()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.000$/)
})

test('fit song and two-finger zoom preserve the time under the midpoint', async ({ page }) => {
  const clip = await launch(page, 16)
  await page.getByRole('button', { name: 'Fit song' }).click()
  await expect.poll(async () => (await clip.boundingBox())!.width).toBeLessThan(390)
  const before = (await clip.boundingBox())!
  expect(before.x + before.width).toBeLessThanOrEqual(390)
  const midpoint = before.x + before.width / 2
  // Feed both engines identical two-touch coordinates without browser-specific
  // protocols. Native gesture arbitration still needs real-device qualification.
  await clip.evaluate((el, middle) => {
    for (const [type, spread] of [['touchstart', 30], ['touchmove', 60], ['touchend', 0]] as const) {
      const touches = spread ? [-1, 1].map(sign => ({ target: el, clientX: middle + sign * spread, clientY: 180 })) : []
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'touches', { value: touches })
      el.dispatchEvent(event)
    }
  }, midpoint)
  await expect.poll(async () => (await clip.boundingBox())!.width).toBeCloseTo(before.width * 2, 0)
  const after = (await clip.boundingBox())!
  expect(Math.abs(after.x + after.width / 2 - midpoint)).toBeLessThan(2)
  await expect(page.getByRole('slider', { name: 'Playhead' })).toHaveAttribute('aria-valuenow', '0')
})

test('ruler creates a loop in reverse, previews edits, cancels and clamps at a quarter second',async({page})=>{
  await launch(page,6)
  const ruler=page.locator('.ruler')
  const {x,y}=(await ruler.boundingBox())!
  await page.mouse.move(x+160,y+8)
  await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(x+40,y+8,{steps:4})
  await page.mouse.up()
  await page.keyboard.up('Shift')
  const caption=page.getByRole('button',{name:/^Loop ·/})
  await expect(caption).toContainText('00:00.500 – 00:02.000')
  const box=(await ruler.boundingBox())!
  await page.mouse.move(box.x+40,box.y+6)
  await page.mouse.down()
  await page.mouse.move(box.x+80,box.y+6)
  await expect.poll(async()=> (await page.locator('.ruler-range').boundingBox())?.width).toBe(80)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(async()=> (await page.locator('.ruler-range').boundingBox())?.width).toBe(120)
  await page.mouse.move(box.x+40,box.y+6)
  await page.mouse.down()
  await page.mouse.move(box.x+192,box.y+6)
  await page.mouse.up()
  await expect(caption).toContainText('00:01.750 – 00:02.000')
  await expect(ruler).toHaveAttribute('aria-valuenow','0')
})

test('recording holds the ruler under a loop edge until release then follows without cutting the take',async({page,browserName})=>{
  test.skip(browserName==='webkit','This WebKit runner has no simulated microphone.')
  await launch(page,12)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('0')
  await page.getByLabel('Out seconds').fill('1.5')
  await button('Loop playback').click()
  await button('Record take').click()
  await expect(button('Stop recording')).toBeEnabled()
  const ruler=page.locator('.ruler')
  const {x,y}=(await ruler.boundingBox())!
  await page.mouse.move(x+120,y+8)
  await page.mouse.down()
  await page.mouse.move(x+160,y+8,{steps:4})
  const scroll=page.locator('.timeline-scroll')
  const left=()=>scroll.evaluate(el=>el.scrollLeft)
  const time=async()=>Number(await ruler.getAttribute('aria-valuenow'))
  const initial=await left()
  await expect.poll(time,{timeout:9000}).toBeGreaterThan(5)
  expect(await left()).toBe(initial)
  await expect.poll(async()=> (await page.locator('.ruler-range').boundingBox())?.width).toBe(160)
  await page.mouse.up()
  await expect.poll(left).toBeGreaterThan(initial)
  await expect(page.getByRole('button',{name:/^Loop ·/})).toContainText('00:00.000 – 00:02.000')
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  expect(await time()).toBeGreaterThan(5)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})

test('holding a loop handle at a phone edge extends the range beyond the viewport', async ({ page }) => {
  await launch(page, 16)
  const ruler = page.getByRole('slider', { name:'Playhead' })
  const start = (await ruler.boundingBox())!
  const scroller = page.locator('.timeline-scroll')
  const right = await scroller.evaluate(el=>el.getBoundingClientRect().left+el.clientWidth-3)
  await page.keyboard.down('Shift')
  await page.mouse.move(start.x+30,start.y+8)
  await page.mouse.down()
  await page.mouse.move(right,start.y+8,{steps:4})
  await expect.poll(()=>scroller.evaluate(el=>el.scrollLeft)).toBeGreaterThan(100)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  const range = page.locator('.ruler-range')
  expect((await range.boundingBox())!.width).toBeGreaterThan(right-start.x)
  const left = await scroller.evaluate(el=>el.scrollLeft)
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  expect(await scroller.evaluate(el=>el.scrollLeft)).toBe(left)
})

test('edge trim includes scroll displacement and cancels without a stray command', async ({ page }) => {
  const clip = await launch(page, 16)
  const scroller = page.locator('.timeline-scroll')
  const right = await scroller.evaluate(el=>el.getBoundingClientRect().left+el.clientWidth-3)
  async function drag() {
    await scroller.evaluate(el=>el.scrollLeft=0)
    const start = (await clip.locator('.trim-start').boundingBox())!
    await page.mouse.move(start.x+start.width/2,start.y+10)
    await page.mouse.down()
    await page.mouse.move(right,start.y+10,{steps:4})
    await expect.poll(()=>scroller.evaluate(el=>el.scrollLeft)).toBeGreaterThan(180)
    expect((await clip.locator('.trim-shade').boundingBox())!.width).toBeGreaterThan(380)
  }
  await drag()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.000$/)
  await drag()
  await page.mouse.up()
  await expect(clip).not.toHaveAttribute('aria-label', /00:00\.000$/)
  await page.getByRole('button', {name:'Undo',exact:true}).click()
  await expect(clip).toHaveAttribute('aria-label', /00:00\.000$/)
})

test('clip drag stops at the ruler edge even when its ghost extends the scroll area', async ({page,browserName})=>{
  const clip=await launch(page,2)
  const scroller=page.locator('.timeline-scroll')
  const ruler=page.locator('.ruler')
  const box=(await clip.boundingBox())!
  const at=(await ruler.boundingBox())!
  const right=await scroller.evaluate(el=>el.getBoundingClientRect().left+el.clientWidth)
  const limit=Math.floor(at.x+at.width-right)
  // Exercise real stylus events in Chromium. The same stationary-pointer
  // behavior runs via Playwright's mouse in the other two engines.
  const pen=browserName==='chromium'?await page.context().newCDPSession(page):undefined
  const y=box.y+12
  if (pen) {
    await pen.send('Input.dispatchMouseEvent',{type:'mousePressed',pointerType:'pen',x:box.x+45,y,buttons:1,button:'left'})
    await pen.send('Input.dispatchMouseEvent',{type:'mouseMoved',pointerType:'pen',x:right-1,y,buttons:1,button:'left'})
  } else {
    await page.mouse.move(box.x+45,y)
    await page.mouse.down()
    await page.mouse.move(right-1,y)
  }
  await expect(page.locator('[data-clip-preview=move]')).toHaveCount(1)
  await expect.poll(()=>scroller.evaluate(el=>el.scrollLeft)).toBeGreaterThanOrEqual(limit-1)
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  expect(await scroller.evaluate(el=>el.scrollLeft)).toBeLessThanOrEqual(limit+1)
  if(pen) {
    await pen.send('Input.dispatchMouseEvent',{type:'mouseReleased',pointerType:'pen',x:right-1,y,buttons:0,button:'left'})
    await pen.detach()
  } else await page.mouse.up()
  await expect(clip).toHaveAttribute('aria-label',/00:1[01]\./)
  await page.getByRole('button',{name:'Undo',exact:true}).click()
  await expect(clip).toHaveAttribute('aria-label',/00:00\.000$/)
})

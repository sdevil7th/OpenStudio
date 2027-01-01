import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { wav } from '../wav'
import { RATE } from '../session'

const tool = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const errors: string[] = []
test.beforeEach(async ({ page, baseURL }) => {
  errors.length = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    if (!req.url().startsWith(new URL('/',baseURL).href) && !req.url().startsWith('blob:')) errors.push(req.url())
  })
  await page.goto('/')
  await expect(tool(page, 'Session options')).toBeEnabled()
})
test.afterEach(() => expect(errors).toEqual([]))

async function load(page: Page) {
  const samples = new Float32Array(2 * RATE)
  samples.fill(0.25, 0, RATE)
  samples.fill(-0.25, RATE)
  await page.getByLabel('Import audio file').setInputFiles({
    name: 'Reference.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav([samples])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
}
async function save(page: Page, name: RegExp) {
  await tool(page, 'Export').click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name }).click()
  const download = await pending
  return readFile(await download.path())
}

test('import, split, undo, redo, mix, archive, reopen and play', async ({ page }) => {
  await load(page)
  await page.locator('.ruler').click({ position: { x: 80, y: 8 } })
  await tool(page, 'Split at playhead').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await tool(page, 'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await tool(page, 'Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  const mix = await save(page, /Stereo mix/)
  expect(mix.readUInt32LE(24)).toBe(RATE)
  expect(mix.length).toBe(44 + 2 * RATE * 4)
  expect(mix.readInt16LE(44 + 500)).toBeGreaterThan(8000)
  expect(mix.readInt16LE(44 + RATE * 4 + 500)).toBeLessThan(-8000)
  const zip = await save(page, /Editable project/)
  await tool(page, 'Session options').click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Open project archive').setInputFiles({ name: 'Song.zip', mimeType: 'application/zip', buffer: zip })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(tool(page, 'Play')).toBeEnabled()
  await tool(page, 'Play').click()
  await expect(tool(page, 'Pause')).toBeVisible()
  await expect.poll(() => page.locator('.clock').innerText()).toBe('00:02.000')
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('desktop print stays locked across reload and returns only new takes beside the original', async ({ page, context, browserName }) => {
  const project = { name: 'Collected.osproj', mimeType: 'application/octet-stream', buffer: Buffer.from(JSON.stringify({
    version: '1.2.0', mediaPathMode: 'project-relative-v1',
    tracks: [{ id: 'desktop', trackFXStates: ['private-state'], clips: [{ id: 'dry', startTime: 0, duration: 1 }] }],
  })) }
  const samples = new Float32Array(RATE)
  samples[512] = 0.25
  const file = { name: 'Print.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav([samples])) }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  // Playwright's WebKit offline switch blocks even local File.arrayBuffer().
  // Qualify the disconnected path on Chromium, loopback only on WebKit.
  if (browserName === 'chromium') await context.setOffline(true)
  await tool(page, 'Session options').click()
  await tool(page, 'Desktop overdub').click()
  await page.getByLabel('Collected project').setInputFiles(project)
  await page.getByLabel('Full mix').setInputFiles(file)
  await tool(page, 'Start overdub').click()
  await page.locator('.audio-clip').click()
  await expect(tool(page, 'Split at playhead')).toBeDisabled()
  await expect(tool(page, 'More edits')).toBeDisabled()
  await tool(page, 'Return to start').click()
  await page.getByLabel('Import audio file').setInputFiles({ ...file, name: 'New take.wav' })
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await tool(page, 'Export').click()
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /Return to desktop/ }).click()
  const pending = page.waitForEvent('download')
  await (await picker).setFiles(project)
  const zip = await readFile(await (await pending).path())
  expect(zip.readUInt16LE(zip.length - 12)).toBe(2)
  const offset = 30 + zip.readUInt16LE(26)
  const result = JSON.parse(zip.subarray(offset, offset + zip.readUInt32LE(18)).toString())
  expect(result.tracks).toMatchObject([{ id: 'desktop', trackFXStates: ['private-state'] }, { name: 'New take' }])
  await context.setOffline(false)
})

test('synthetic microphone capture, stop, reload without a network, render and recover an interrupted take', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'This WebKit runner has no simulated microphone.')
  await page.setViewportSize({width:360,height:720})
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await tool(page, 'Record take').click()
  await expect(tool(page, 'Stop recording')).toBeEnabled()
  await expect.poll(() => page.locator('.clock').innerText()).toMatch(/00:0[1-9]/)
  const journal=page.locator('[data-local-recording]')
  await expect(journal).toContainText(/Saved through 00:0\d\.\d{3} · block [1-9]/)
  await expect(journal).toBeInViewport()
  expect(await journal.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThan(2)
  await expect(page.getByLabel('Recording level')).toBeInViewport()
  const path=page.locator('.record-region path')
  await expect(path).toHaveAttribute('d',/v([4-9]|[1-9]\d)/)
  await expect(path).toBeInViewport()
  await tool(page, 'Stop recording').click()
  await expect(path).toHaveCount(0)
  await expect(journal).toHaveCount(0)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const mix = await save(page, /Stereo mix/)
  expect(mix.length).toBeGreaterThan(44 + RATE * 2)
  expect(mix.subarray(44).some(byte => byte !== 0)).toBeTruthy()
  await tool(page, 'Record take').click()
  await expect(tool(page, 'Stop recording')).toBeEnabled()
  await expect.poll(() => page.locator('.clock').innerText()).toMatch(/00:0[1-9]/)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(page.getByText(/interrupted recording was recovered/)).toBeVisible()
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await context.setOffline(false)
})

test('deleting the last clip keeps an independently recoverable copy', async ({ page }) => {
  await load(page)
  await tool(page, 'Delete clip').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await page.reload()
  await tool(page, 'Session options').click()
  await tool(page, 'Restore previous workspace').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const mix = await save(page, /Stereo mix/)
  expect(mix.length).toBe(44 + 2 * RATE * 4)
})

test('an invalid archive leaves the current workspace unchanged', async ({ page }) => {
  await load(page)
  await page.getByLabel('Open project archive').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('invalid') })
  await expect(page.getByRole('alert')).toContainText('unsupported')
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('permission denial leaves edits and export available', async ({ page }) => {
  await load(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
    })
  })
  await tool(page, 'Record take').click()
  await expect(page.getByRole('alert')).toContainText('Microphone access was denied')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(tool(page, 'Export')).toBeEnabled()
})

test('failed storage transaction preserves clip and existing undo stack', async ({ page }) => {
  await load(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function(value, key) {
      const request = put.call(this, value, key)
      if (key === 'head') {
        IDBObjectStore.prototype.put = put
        this.transaction.abort()
      }
      return request
    }
  })
  await tool(page, 'Delete clip').click()
  await expect(page.getByRole('alert')).toContainText('interrupted')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(tool(page, 'Undo')).toBeEnabled()
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('a second tab cannot overwrite an active session', async ({ page, context }) => {
  await load(page)
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByRole('alert')).toContainText('already editing')
  await second.close()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('phone, tablet and desktop controls fit and have usable hit areas', async ({ page }, info) => {
  for (const [width, height] of [[320, 640], [390, 844], [844, 390], [820, 1180], [1366, 800]]) {
    await page.setViewportSize({ width, height })
    for (const name of ['Play', 'Record take', 'Session options', 'Export', 'Artist preview', 'Zoom in', 'Import audio']) {
      const bounds = await tool(page, name).first().boundingBox()
      expect(bounds).not.toBeNull()
      expect(bounds!.height).toBeGreaterThanOrEqual(36)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height)
    }
    await page.screenshot({ path: info.outputPath('empty-' + width + '.png') })
  }
  await load(page)
  for (const [width, height] of [[320, 640], [390, 844], [844, 390], [820, 1180], [1366, 800]]) {
    await page.setViewportSize({ width, height })
    if (width < 768) {
      const rail = page.locator('.track-row .track-head').first()
      expect((await rail.boundingBox())!.width).toBeLessThanOrEqual(64)
      await tool(page, 'Mix Reference').click()
      await expect(tool(page, 'Track mixer')).toHaveAttribute('aria-pressed', 'true')
      await expect(tool(page, 'Mute Reference')).toBeInViewport()
      await tool(page, 'Track mixer').click()
      await expect(tool(page, 'Split at playhead')).toBeInViewport()
    } else {
      await expect(tool(page, 'Mute Reference')).toBeInViewport()
    }
    await expect(tool(page, 'Stop')).toBeInViewport()
    await page.screenshot({ path: info.outputPath('session-' + width + '.png') })
  }
})

test('range mix starts exactly at loop in and ends before loop out, preserving a level change',async({page})=>{
  await load(page)
  await tool(page,'Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('0.75')
  await page.getByLabel('Out seconds').fill('1.5')
  await tool(page,'Loop playback').click()
  await tool(page,'Export').click()
  await page.getByText('Export a time range').click()
  const pending=page.waitForEvent('download')
  await tool(page,'Range mix · WAV').click()
  const download=await pending
  const data=await readFile(await download.path())
  expect(data.readUInt32LE(40)).toBe(.75*RATE*4)
  expect(data.length).toBe(44+.75*RATE*4)
  expect(data.readInt16LE(44+(.25*RATE-1)*4)).toBeGreaterThan(0)
  expect(data.readInt16LE(44+.25*RATE*4)).toBeLessThan(0)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('new session waits for the device preference before presenting the storage choice',async({page})=>{
  await expect(tool(page,'Session options')).toBeEnabled()
  await page.evaluate(()=>{
    const open=IDBFactory.prototype.open
    IDBFactory.prototype.open=function(name,version) {
      const request=open.call(this,name,version)
      if (name==='openstudio-personal-sync') {
        IDBFactory.prototype.open=open
        request.addEventListener('success',event=>{
          event.stopImmediatePropagation()
          document.body.dataset.preference='waiting'
          window.addEventListener('release-preference',()=>request.onsuccess?.call(request,event),{once:true})
        },{once:true})
      }
      return request
    }
  })
  await tool(page,'Session options').click()
  await expect(page.locator('body')).toHaveAttribute('data-preference','waiting')
  await expect(tool(page,'Checking new session storage…')).toBeDisabled()
  await expect(tool(page,'New session')).toHaveCount(0)
  await page.evaluate(()=>window.dispatchEvent(new Event('release-preference')))
  await expect(tool(page,'New session')).toBeEnabled()
})

test('a phone maps audio into a collected desktop plug-in chain without importing private state',async({page})=>{
  await page.setViewportSize({width:360,height:780})
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await tool(page,'Export').click()
  await page.getByText('Use desktop plug-ins',{exact:true}).click()
  await page.getByLabel('Plug-in template').setInputFiles({name:'Demo.osproj',mimeType:'application/octet-stream',
    buffer:Buffer.from(JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tracks:[
      {id:'chain',name:'Lead',type:'audio',clips:[],trackFXPaths:['/private/Console.vst3'],trackFXStates:['secret']},
    ]}))})
  await expect(page.getByText(/Audio Console\.vst3/)).toBeVisible()
  await expect(page.getByText(/private\/Console|secret/)).toHaveCount(0)
  const destination=page.getByLabel('Send Voice to')
  await destination.selectOption('chain')
  expect((await destination.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const pending=page.waitForEvent('download')
  await tool(page,'Export mapped tracks · ZIP').click()
  const b=await readFile(await (await pending).path())
  const start=30+b.readUInt16LE(26)
  expect(JSON.parse(b.subarray(start,start+b.readUInt32LE(18)).toString()).tracks).toMatchObject([
    {id:'chain',trackFXStates:['secret'],clips:[{duration:1,name:'Voice'}]},
  ])
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

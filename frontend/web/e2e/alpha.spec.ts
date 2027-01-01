import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function setup(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await button(page, 'Instruments & drums').click()
  await button(page, 'C4 step 1').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add track', exact: true }).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
}
async function library(page: Page) {
  await button(page, 'Session options').click()
  await button(page, 'Project library & backup').click()
}

test('mobile note edits, automation, processing, undo and tablet split inspector', async ({ page }, info) => {
  await setup(page)
  await button(page, 'More edits').click()
  await button(page, 'Edit pattern').click()
  await expect(button(page, 'C4 step 1')).toHaveAttribute('aria-pressed','true')
  await expect.poll(()=>button(page,'C4 step 1').evaluate(cell=>{
    const box=cell.getBoundingClientRect()
    return cell.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
  })).toBe(true)
  await button(page, 'C4 step 2').click()
  await button(page, 'Update track').click()
  await button(page, 'More edits').click()
  await button(page, 'Mixer & automation').click()
  await button(page, 'Click off').click()
  await expect(button(page, 'Click on')).toBeEnabled()
  await button(page, 'Write point at playhead').click()
  await expect(button(page, 'Replace point')).toBeEnabled()
  await page.setViewportSize({ width: 1024, height: 768 })
  const lane = await page.locator('.arrangement').boundingBox()
  const panel = await page.locator('.inspector').boundingBox()
  expect(lane!.x + lane!.width).toBeLessThanOrEqual(panel!.x + 1)
  await page.screenshot({ path: info.outputPath('tablet.png') })
  await button(page, 'Close mixer settings').click()
  await button(page, 'Process clip').click()
  await page.getByRole('slider', { name: '100 Hz' }).press('ArrowLeft')
  await button(page, 'Render').click()
  await button(page, 'Apply').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, 'Undo').click()
  await button(page, 'More edits').click()
  await expect(button(page, 'Edit pattern')).toBeEnabled()
})

test('keeps versions across restart, trash and restore, and transfers encrypted projects', async ({ page }) => {
  await setup(page)
  await library(page)
  await button(page, 'Save a version').click()
  await button(page, 'Trash Untitled session').click()
  await button(page, 'Trash · 1').click()
  await expect(button(page, 'Restore')).toBeVisible()
  await page.reload()
  await library(page)
  await button(page, 'Trash · 1').click()
  await button(page, 'Restore').click()
  await expect(button(page, 'Trash Untitled session')).toBeVisible()
  await button(page, 'Export private copy').click()
  const code = await page.getByLabel('Recovery code').inputValue()
  await page.getByRole('checkbox').check()
  const download = page.waitForEvent('download')
  await button(page, 'Save encrypted file').click()
  const buffer = await readFile(await (await download).path())
  expect(buffer.subarray(0,8).toString()).toBe('OSPRIV01')
  await button(page, 'Open private copy').click()
  await page.getByLabel('Private project file').setInputFiles({ name: 'test.osprivate', mimeType: 'application/octet-stream', buffer })
  await page.getByLabel('Recovery code').fill('wrong')
  await button(page, 'Unlock project').click()
  await expect(page.getByRole('alert')).toContainText('43-character')
  await page.getByLabel('Recovery code').fill(code)
  page.once('dialog', d => void d.accept())
  await button(page, 'Unlock project').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('folder trial writes and verifies encrypted files across restarts via a real origin-private directory', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Trial requires the Chromium read-write directory API.')
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() }))
  await setup(page)
  await library(page)
  await button(page, 'Folder backup · trial').click()
  await page.getByRole('checkbox').check()
  // Fail the commit *after* close/readback. A retry must adopt the file that
  // already exists instead of generating another name or reporting success early.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function(value, key) {
      const req = put.call(this, value, key)
      if (key === 'folder' && value.latest && !value.pending) {
        IDBObjectStore.prototype.put = put
        this.transaction.abort()
      }
      return req
    }
  })
  await button(page, 'Choose folder').click()
  await expect(page.getByRole('dialog')).toContainText('retry queued', { timeout: 10000 })
  await button(page, 'Retry').click()
  await expect(page.getByRole('dialog')).toContainText('Folder verified', { timeout: 10000 })
  await page.reload()
  await page.locator('.audio-clip').click()
  await button(page, 'More edits').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await library(page)
  await expect(page.getByRole('dialog')).toContainText('Folder verified', { timeout: 10000 })
  const count = await page.evaluate(async () => {
    type Dir = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }
    let n = 0
    for await (const dir of (await navigator.storage.getDirectory() as Dir).values()) {
      if (dir.kind !== 'directory' || !dir.name.startsWith('OpenStudio-')) continue
      for await (const file of (dir as Dir).values()) if (file.name.endsWith('.osprivate')) n++
    }
    return n
  })
  expect(count).toBe(2)
  await button(page, 'Disconnect folder').click()
  await expect(button(page, 'Folder backup · trial')).toBeVisible()
})

test('a failed seal after an interrupted recording remains exportable and retries exactly once', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('openstudio-workspace')
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['info','chunks'], 'readwrite')
      tx.objectStore('info').add({ asset:'mic', name:'Take', start:0, correction:12 }, 'draft')
      tx.objectStore('chunks').add(new Float32Array(4096).fill(.25), 0)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('failed')) return
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function(value, key) {
      const req = put.call(this, value, key)
      if (key === 'head') {
        sessionStorage.setItem('failed','1')
        this.transaction.abort()
      }
      return req
    }
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('journal is retained')
  // The journal holds all 4096 frames even when placement hides 12 at the head.
  await expect(page.getByRole('alert')).toContainText('00:00.085 of local audio through block 1.')
  await expect(button(page, 'Record take')).toBeDisabled()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page, 'Export').click()
  await expect(button(page, 'Mastering')).toBeDisabled()
  await expect(button(page, 'Editable project · ZIP')).toBeEnabled()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Editable project/ }).click()
  expect((await readFile(await (await download).path())).length).toBeGreaterThan(4096)
  await button(page, 'Retry').click()
  await expect(button(page, 'Record take')).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page, 'Export').click()
  await expect(button(page, 'Mastering')).toBeEnabled()
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})

test('on-device note detection creates an editable copy, preserves source, and undoes cleanly', async ({ page }) => {
  await page.goto('/')
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Instruments & drums').click()
  await page.getByLabel('Note length').selectOption('8')
  await button(page, 'A4 step 1').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add track', exact: true }).click()
  await button(page, 'More edits').click()
  await button(page, 'Audio to notes & stems').click()
  await button(page, 'Detect notes locally').click()
  await button(page, 'Review notes').click()
  await expect(button(page, 'A4 step 1')).toHaveAttribute('aria-pressed','true')
  await page.getByRole('dialog').getByRole('button', { name: 'Add track', exact: true }).click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page, 'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('local device report contains capabilities without project titles or credentials', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Session options').click()
  await button(page, 'Device check').click()
  await button(page, 'Run local checks').click()
  const pending = page.waitForEvent('download')
  await button(page, 'Save check results').click()
  const data = await readFile(await (await pending).path(), 'utf8')
  const details = JSON.parse(data)
  expect(details.report['Tracks used']).toBe('0 / 32')
  expect(details.report['Basic Pitch kernel']).toBe('Supported')
  expect(data).not.toMatch(/Untitled|apiKey|filePath|userAgent|credentials/)
})

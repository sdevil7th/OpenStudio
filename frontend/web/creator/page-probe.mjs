// Export through the actual browser download path and open the result with
// all network access blocked. Only the synthetic preview is visible to Studio.
import { chromium, firefox, webkit } from '@playwright/test'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { feedbackCheck } from './check-feedback.mjs'

const root = import.meta.dirname
const entry = resolve(root, 'virtual-creator.jsx')
const script = [
  'import "../studio.css"',
  'import {createRoot} from "react-dom/client"',
  'import Artist from "../Artist"',
  'createRoot(document.body).render(<Artist onClose={() => {}} timeline={{ seconds:100, jump:n=>{window.jumpTarget=n} }} />)',
].join('\n')
const bundles = await build({ root, configFile: false, logLevel: 'warn', publicDir: false,
  plugins: [react(), tailwind(), { name: 'page-check', resolveId(id) { if (id === entry) return id },
    load(id) { if (id === entry) return script } }],
  build: { write: false, assetsInlineLimit: 0, rollupOptions: { input: entry } } })
const files = new Map([bundles].flat().flatMap(o => o.output).map(file => ['/' + file.fileName, file]))
const main = [...files].find(([, f]) => f.isEntry)[0], css = [...files.keys()].find(p => p.endsWith('.css'))
const body = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<link rel="stylesheet" href="' + css + '"><script type="module" src="' + main + '"></script>'
const policy = readFileSync(resolve(root, '../static/_headers'), 'utf8').split('Content-Security-Policy: ')[1].split('\n')[0]

async function check(page) {
  const artist = 'A & B', title = 'This Late Hour'
  const link = 'https://soundcloud.com/demo/track'
  const button = name => page.getByRole('button', { name, exact: true })
  const approve = page.getByRole('checkbox', { name: /I can share/ })
  const format = page.getByLabel('Export format')
  const exportPage = button('Export web page')
  const fetchDownload = async (control, extension) => {
    const download = page.waitForEvent('download')
    await control.click()
    const file = await download
    assert.equal(file.suggestedFilename(), 'openstudio-release.' + extension)
    const chunks = []
    for await (const part of await file.createReadStream()) chunks.push(part)
    assert.equal(await approve.isChecked(), false)
    return Buffer.concat(chunks).toString('utf8')
  }
  const options = async () => {
    for (const name of ['Include credits', 'Include tags', 'Add the external listening link']) {
      await approve.check()
      await page.getByLabel(name).check()
      assert(await exportPage.isDisabled())
    }
    await approve.check()
  }
  const fits = () => page.locator('.artist-preview').evaluate(el => el.scrollWidth <= el.clientWidth)
  await page.goto('https://studio.invalid/')
  await page.getByLabel('Artist name').fill(artist)
  await page.getByLabel('Release title').fill(title)
  await page.getByLabel('Public listening link').fill(link)
  await page.getByLabel('Credits (optional)').fill('Recorded by A & B')
  await page.getByLabel('Tags (optional)').fill('Jazz, instrumental')
  await button('Save preview').click()
  await approve.check()
  const kit = JSON.parse(await fetchDownload(button('Export release kit'), 'json'))
  assert.equal(kit.release.title, title)
  await approve.check()
  await format.selectOption('page')
  assert(await exportPage.isDisabled())
  await approve.check()
  const minimal = await fetchDownload(exportPage, 'html')
  assert(!minimal.includes(link) && !minimal.includes('Recorded by'))
  await options()
  assert(await fits())
  const html = await fetchDownload(exportPage, 'html')
  assert.equal(await page.locator(':checked[type=checkbox]').count(), 0)
  await page.getByLabel('Release title').fill('</title><script>alert(1)</script>')
  await page.getByLabel('Credits (optional)').fill('z'.repeat(240))
  assert.equal(await exportPage.count(), 0)
  await button('Update preview').click()
  await options()
  assert(await fits())
  const escaped = await fetchDownload(exportPage, 'html')
  await page.evaluate(() => localStorage.clear())
  await approve.check()
  await exportPage.click()
  await button('Review latest preview').click()
  assert.equal(await exportPage.count(), 0)
  assert.equal(await button('Unpublish preview').count(),0)
  assert.equal(await page.evaluate(()=>localStorage.length),0)

  const display = await page.context().newPage()
  const requests = []
  display.on('request', r => requests.push(r.url()))
  await display.route('**/*', route => route.abort())
  for (const text of [minimal, html, escaped]) {
    await display.setContent(text)
    assert.equal(await display.locator('main h1').textContent(), text === escaped ? '</title><script>alert(1)</script>' : title)
    assert.equal(await display.locator('script,img,audio,video,iframe,[onload]').count(), 0)
    assert.equal(await display.getByRole('link').count(), text === minimal ? 0 : 1)
    if (text !== minimal) {
      const cta = display.getByRole('link', { name: 'Listen on SoundCloud' })
      assert.equal(await cta.getAttribute('href'), link)
      await cta.focus()
      assert(await cta.evaluate(el => document.activeElement === el))
    }
    for (const width of [320, 390, 768, 1440]) {
      await display.setViewportSize({ width, height: 720 })
      if (text === html && process.env.RELEASE_QA) await display.screenshot({ path: resolve(process.env.RELEASE_QA, "release-" + width + ".png"), fullPage: true })
      assert(await display.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
  }
  assert.deepEqual(requests, [])
}

// Exercise the app's Android file handoff without launching Android or
// writing to a document provider. Cancellation must consume the approval.
async function androidCheck(page) {
  await page.addInitScript(() => {
    const port = {
      cancel: true,
      postMessage(message) {
        if (message.startsWith('begin:')) window.begin = message
        if (message.startsWith('data:')) window.bytes = atob(message.slice(5))
        if (message === 'abort') return
        const data = port.cancel ? 'cancel' : 'ok'
        queueMicrotask(() => port.onmessage({ data }))
      },
    }
    window.OpenStudioFiles = port
  })
  await page.goto('https://appassets.androidplatform.net/')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.getByLabel('Artist name').fill('Demo')
  await page.getByLabel('Release title').fill('夜明け')
  await page.getByLabel('Public listening link').fill('https://youtu.be/abCDef01-_9')
  await button('Save preview').click()
  await page.getByLabel('Export format').selectOption('page')
  const approve = page.getByRole('checkbox', { name: /I can share/ })
  await approve.check()
  await button('Export web page').click()
  await page.getByText('Export cancelled.').waitFor()
  assert(await button('Export web page').isDisabled())
  await page.evaluate(() => { window.OpenStudioFiles.cancel = false })
  await approve.check()
  await button('Export web page').click()
  await page.getByText('Release page saved.').waitFor()
  const [begin, bytes] = await page.evaluate(() => [window.begin, window.bytes])
  const file = Buffer.from(bytes, 'binary')
  assert.equal(begin, 'begin:' + file.length + ':openstudio-release.html')
  assert(file.toString('utf8').includes('夜明け'))
  assert(!file.toString('utf8').includes('youtu.be'))
}

async function stalePreview(owner,other) {
  const click=(page,name)=>page.getByRole('button',{name,exact:true}).click()
  const title=page=>page.getByLabel('Release title',{exact:true})
  const consent=owner.getByRole('checkbox',{name:/I can share/})
  const key='openstudio.artist-preview.v1'
  await owner.goto('https://studio.invalid/')
  await owner.getByLabel('Artist name',{exact:true}).fill('Quartz')
  await title(owner).fill('First')
  await owner.getByLabel('Public listening link').fill('https://soundcloud.com/artist/song')
  await click(owner,'Save preview')
  await consent.check()
  await other.goto('https://studio.invalid/')
  await title(other).fill('New')
  await click(other,'Update preview')
  await owner.getByText(/saved preview changed/).waitFor()
  assert.equal(await consent.count(),0)
  await click(owner,'Review latest preview')
  assert.equal(await title(owner).inputValue(),'New')
  assert(!await consent.isChecked())
  await title(owner).fill('My draft')
  await click(other,'Clear demo')
  await owner.getByText(/saved preview changed/).waitFor()
  assert.equal(await title(owner).inputValue(),'My draft')
  assert(await owner.getByRole('button',{name:'Save preview'}).isDisabled())
  assert.equal(await owner.evaluate(k=>localStorage.getItem(k),key),null)
  await click(owner,'Review latest preview')
  assert.equal(await title(owner).inputValue(),'My draft')
  await click(owner,'Save preview')
  await owner.getByText('Preview saved on this device.').waitFor()
  await click(owner,'Safety')
  await click(owner,'Delete artist data')
  await other.evaluate(()=>localStorage.setItem('openstudio.artist-versions.v1','[]'))
  await click(owner,'Confirm deletion')
  await owner.getByText(/Artist data changed/).waitFor()
  assert.equal(await owner.evaluate(k=>JSON.parse(localStorage.getItem(k)).title,key),'My draft')
  await other.evaluate(k=>localStorage.setItem(k,'invalid'),key)
  await owner.getByText(/before deleting artist data/).waitFor()
  await click(owner,'Review latest preview')
  await owner.getByText(/preview is unreadable/).waitFor()
  await click(owner,'Delete artist data')
  await click(owner,'Confirm deletion')
  await owner.getByText('Artist data deleted from this browser.').waitFor()
  assert.equal(await owner.evaluate(k=>localStorage.getItem(k),key),null)
}

for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch({ headless: true })
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 320, height: 640 } })
    const page = await context.newPage()
    const errors = []
    let allowed = 'https://studio.invalid'
    const prepare = async target => {
      target.on('pageerror', error => errors.push(error.message))
      target.setDefaultTimeout(6000)
      await target.route('**/*', route => {
        const { origin, pathname } = new URL(route.request().url())
        if (origin !== allowed || route.request().method() !== 'GET') {
          errors.push('External request')
          return route.abort()
        }
        if (pathname === '/') return route.fulfill({ body, contentType: 'text/html',
          headers: { 'Content-Security-Policy': policy } })
        const file = files.get(pathname)
        if (!file) return route.abort()
        return route.fulfill({ body: Buffer.from(file.code ?? file.source),
          contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript' })
      })
      return target
    }
    await check(await prepare(page))
    const tabs = await browser.newContext({serviceWorkers:'block',viewport:{width:320,height:640}})
    await stalePreview(await prepare(await tabs.newPage()),await prepare(await tabs.newPage()))
    await tabs.close()
    const creatorContext = await browser.newContext({ serviceWorkers: 'block' })
    const creator = await prepare(await creatorContext.newPage())
    const artistTab = await prepare(await creatorContext.newPage())
    const listenerContext = await browser.newContext({ serviceWorkers: 'block' })
    const listener = await prepare(await listenerContext.newPage())
    const secondTab = await prepare(await listenerContext.newPage())
    await feedbackCheck(creator, listener, secondTab, artistTab)
    await Promise.all([creatorContext.close(), listenerContext.close()])
    if (engine === chromium) {
      allowed = 'https://appassets.androidplatform.net'
      await androidCheck(page)
    }
    assert.deepEqual(errors, [])
    console.log(engine.name(), browser.version(), 'pass')
  } finally { await browser.close() }
}

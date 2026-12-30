// Two independent browser profiles and real OPFS directory handles, workers,
// IndexedDB and Web Crypto. Only the OS picker and delivery are simulated.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { chromium } from '@playwright/test'

const root = import.meta.dirname
const entry = resolve(root,'mirror-test.jsx')
const result = await build({
  root, publicDir:false, configFile:false, logLevel:'warn',
  plugins:[react(),tailwind(),{
    name:'mirror-test',
    resolveId(id) { if (id === entry) return id },
    load(id) {
      if (id === entry) return `
        import '../studio.css'
        import { createRoot } from 'react-dom/client'
        import { Versions } from '../Versions'
        import { Library } from '../library'
        import { seal } from './private'
        import { blank, addTake } from '../session'
        window.showDirectoryPicker = async () => {
          const dir = await navigator.storage.getDirectory()
          return window.pickChild ? dir.getDirectoryHandle(window.pickChild) : dir
        }
        if (location.hash === '#unsupported') window.showDirectoryPicker = undefined
        const app = createRoot(document.getElementById('root'))
        async function start() {
          const host = await Library.open()
          let current = await host.load()
          const open = async (value, afterSave) => {
            if (window.cancel) return false
            if (host.backups.getStatus()) await host.backups.disconnect()
            await host.save(value)
            await afterSave?.()
            current = value
            render()
            return true
          }
          const render = () => app.render(<div style={{padding:12}}>
            <h1>{current.doc.name}</h1>
            <Versions host={host} current={current} key={current.doc.name}
              open={open} save={() => { throw Error('unwanted download') }} />
          </div>)
          if (!current.doc.tracks.length && location.hash === '#first') {
            current = {doc:{...addTake(blank(),'seed','Source',0,4096),name:'First mix'},
              media:new Map([['seed',[new Float32Array(4096).fill(.25)]]])}
            await host.save(current)
          }
          window.rename = async name => {
            current = {...current,doc:{...current.doc,name}}
            await host.save(current)
            render()
          }
          window.pause = state => host.backups.pause(state)
          window.reportSync = async (provider, changes = {}, tamper = false) => {
            const { where,index } = host.backups.mirrorInfo()
            const receipt = { version:1,space:index.space,provider,state:'verified',time:Date.now(),
              heads:index.rows.filter(r=>r.head).map(r=>r.id),bytes:index.used,files:4,...changes }
            const file = await where.directory.getFileHandle('OpenStudio.oscloud',{create:true})
            const writer = await file.createWritable()
            const data = await seal(new Blob([JSON.stringify(receipt)]),where.key)
            await writer.write(tamper ? data.slice(0,data.size-1) : data)
            await writer.close()
          }
          window.recoveryName = async () => (await host.previous()).doc.name
          render()
        }
        void start()
      `
    },
  }],
  build:{write:false,assetsInlineLimit:0,rollupOptions:{input:entry}},
})
const files = [result].flat().flatMap(o => o.output)
const src = files.find(f => f.isEntry).fileName
const css = files.filter(f => f.fileName.endsWith('.css')).map(f => '<link rel="stylesheet" href="/'+f.fileName+'">').join('')
const html = '<!doctype html>'+css+'<div id="root"></div><script type="module" src="/'+src+'"></script>'
const browser = await chromium.launch({headless:true})
const errors = []
async function device(hash) {
  const page = await browser.newPage({viewport:{width:320,height:680}})
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*',route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://studio.invalid') {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:html})
    const file = files.find(f => '/'+f.fileName === url.pathname)
    if (!file) return route.abort()
    const contentType = file.fileName.endsWith('.css') ? 'text/css' : 'text/javascript'
    return route.fulfill({contentType,body:Buffer.from(file.code ?? file.source)})
  })
  await page.goto('https://studio.invalid/#'+hash)
  await button(page,hash === 'unsupported' ? 'Desktop companion' : 'Synced folder · multiple computers').waitFor()
  return page
}
async function deliver(from,to) {
  const copies = await from.evaluate(async () => {
    const dir = await navigator.storage.getDirectory()
    const name = (await dir.keys().next()).value
    const folder = await dir.getDirectoryHandle(name)
    const files = {}
    for await (const [id,h] of folder.entries())
      if (id !== 'OpenStudio.oscloud') files[id] = Array.from(new Uint8Array(await (await h.getFile()).arrayBuffer()))
    return {name,files}
  })
  await to.evaluate(async ({name,files}) => {
    const dir = await navigator.storage.getDirectory()
    const folder = await dir.getDirectoryHandle(name,{create:true})
    for (const [id,bytes] of Object.entries(files)) {
      const file = await folder.getFileHandle(id,{create:true})
      if ((await file.getFile()).size) continue
      const writable = await file.createWritable()
      await writable.write(new Uint8Array(bytes))
      await writable.close()
    }
    window.pickChild = name
  },copies)
  return Object.keys(copies.files).filter(k => k.endsWith('.osrevision')).length
}
const button = (page,name) => page.getByRole('button',{name,exact:typeof name === 'string'})
const click = (page,name) => button(page,name).click()
const code = page => page.getByLabel('Folder recovery code')
const verified = page => page.getByRole('status').filter({hasText:'Saved to folder · verified'}).waitFor()
const fits = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),320)
try {
  const a = await device('first')
  await click(a,'Synced folder · multiple computers')
  await click(a,'Start with this project')
  const secret = await code(a).inputValue()
  assert.equal(secret.length,43)
  await fits(a)
  await a.getByRole('checkbox').check()
  await click(a,'Choose parent folder')
  await verified(a)
  await a.evaluate(async () => { window.pause(true); await window.rename('Second mix') })
  await a.getByText('Folder pending',{exact:true}).waitFor()
  await a.reload()
  await verified(a)
  const b = await device('second')
  assert.equal(await deliver(a,b),2)
  await click(b,'Synced folder · multiple computers')
  await click(b,'Connect an existing project')
  await code(b).fill(secret)
  await click(b,'Find versions')
  await button(b,/^Second mix/).waitFor()
  await fits(b)
  await b.evaluate(() => { window.cancel = true })
  await click(b,/^Second mix/)
  await b.waitForSelector('fieldset[data-saving=false]')
  await b.evaluate(() => { window.cancel = false })
  await click(b,/^Second mix/)
  await verified(b)
  await Promise.all([a.evaluate(() => window.rename('Edit A')), b.evaluate(() => window.rename('Edit B'))])
  await Promise.all([verified(a),verified(b)])
  assert.equal(await deliver(b,a),3)
  await a.reload()
  await a.getByRole('status').filter({hasText:'Two or more versions kept'}).waitFor()
  await click(a,'Synced folder versions')
  await a.getByText('Concurrent edits kept separately.',{exact:false}).waitFor()
  await fits(a)
  assert.equal(await button(a,/^Edit A/).isDisabled(),true)
  a.once('dialog',dialog=>dialog.dismiss())
  await click(a,'Use current mix for everyone')
  await a.getByText('Concurrent edits kept separately.',{exact:false}).waitFor()
  a.once('dialog',dialog=>dialog.accept())
  await click(a,'Use current mix for everyone')
  await a.waitForSelector('fieldset[data-saving=false]')
  await a.getByText('Concurrent edits kept separately.',{exact:false}).waitFor({state:'detached'})
  assert.equal(await button(a,/^Edit A/).count(),2)
  await click(a,'Back')
  await verified(a)
  await click(a,'Synced folder versions')
  await fits(a)
  await click(a,/^Edit B/)
  await a.getByRole('heading',{name:'Edit B'}).waitFor()
  assert.equal(await a.evaluate(() => window.recoveryName()),'Edit A')
  await click(a,'Disconnect folder')
  await button(a,'Synced folder · multiple computers').waitFor()
  await a.reload()
  await button(a,'Synced folder · multiple computers').waitFor()
  assert.equal(await deliver(a,b),5)
  const cloud = 'Desktop companion'
  const c = await device('first')
  const d = await device('second')
  await click(c,cloud)
  await click(c,'Hugging Face')
  await c.getByText('Use a dedicated private bucket',{exact:false}).waitFor()
  await fits(c)
  await click(c,'Start with this project')
  const privateCode = await code(c).inputValue()
  await c.getByRole('checkbox').check()
  await click(c,'Choose parent folder')
  await button(c,/^First mix/).waitFor()
  await c.getByText(/--bucket USER\/NAME --confirm-private-free/).waitFor()
  await fits(c)
  assert.equal(await c.locator('code').allTextContents().then(v=>v.some(t=>t.includes(privateCode))),false)
  await c.evaluate(()=>window.reportSync('huggingface'))
  await click(c,'Refresh versions')
  await c.getByText('Hugging Face · current version verified',{exact:true}).waitFor()
  await c.evaluate(()=>window.reportSync('huggingface',{},true))
  await click(c,'Refresh versions')
  await c.getByText('Companion status unavailable',{exact:true}).waitFor()
  await c.evaluate(()=>window.reportSync('huggingface',{state:'retry'}))
  await click(c,'Refresh versions')
  await c.getByText('Hugging Face · retrying',{exact:true}).waitFor()
  await c.evaluate(()=>window.reportSync('google'))
  await click(c,'Refresh versions')
  await c.getByText('Unexpected companion provider',{exact:true}).waitFor()
  await c.evaluate(()=>window.reportSync('huggingface'))
  await c.reload()
  await c.getByRole('status').filter({hasText:'Hugging Face · current version verified'}).waitFor()
  await deliver(c,d)
  await click(d,cloud)
  await click(d,'Google Drive')
  await click(d,'Connect an existing project')
  await d.getByText(/--join --drive-id FOLDER_ID/).waitFor()
  await fits(d)
  await click(d,'Back')
  await click(d,cloud)
  await click(d,'Hugging Face')
  await click(d,'Connect an existing project')
  await code(d).fill(privateCode)
  await click(d,'Find versions')
  await click(d,/^First mix/)
  await d.getByRole('status').filter({hasText:'Hugging Face · awaiting companion'}).waitFor()
  await d.evaluate(()=>window.rename('Remote version'))
  await d.getByRole('status').filter({hasText:'Hugging Face · awaiting companion'}).waitFor()
  await deliver(d,c)
  // No user action, online event or reload for the receiving profile.
  await c.getByRole('status').filter({hasText:'Newer version in folder'}).waitFor({timeout:40000})
  await c.getByRole('heading',{name:'First mix'}).waitFor()
  await click(c,cloud)
  await button(c,/^Remote version/).waitFor()
  await fits(c)
  // A second compatible computer has verified this sole successor.
  // It may open on reload only, with one recovery point for the local mix.
  await c.evaluate(()=>window.reportSync('huggingface'))
  await c.reload()
  await c.getByRole('heading',{name:'Remote version'}).waitFor()
  assert.equal(await c.evaluate(()=>window.recoveryName()),'First mix')
  await c.reload()
  await c.getByRole('heading',{name:'Remote version'}).waitFor()
  assert.equal(await c.evaluate(()=>window.recoveryName()),'First mix')
  const e = await device('unsupported')
  await click(e,cloud)
  await e.getByText(/Sync needs a computer/).waitFor()
  await e.getByText('Google Drive companion setup').click()
  await e.getByText(/--primary-workspace --standard-tier/).waitFor()
  assert.equal(await button(e,'Connect an existing project').count(),0)
  await fits(e)
  assert.deepEqual(errors,[])
  console.log('PASS companion setup, authenticated receipt, tamper, retry, reload, changed provider, idle discovery, unsupported browser')
  console.log('PASS Chromium · two profiles, restart, paused edit catch-up, cancel, conflict, switch, disconnect, 320 px')
} finally {
  await browser.close()
}

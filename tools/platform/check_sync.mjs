// Disposable browser-to-Python-to-browser checks with intercepted provider transports.
// No operator account, listening server beyond loopback, or saved code.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { readBundle, verify } from './static_release.mjs'
import { serve } from './static_browser.mjs'

const {chromium} = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')
const bundle = verify(readBundle('frontend/dist-web'))
const server = createServer((req,res)=>serve(bundle,req,res)).listen(0,'127.0.0.1')
await once(server,'listening')
let browser
const origin = 'http://127.0.0.1:'+server.address().port
const frames = 12 * 48000
const button = (p,name)=>p.getByRole('button',{name,exact:typeof name==='string'})
const click = (p,name)=>button(p,name).click()
const source = Buffer.alloc(44+frames*4)
source.write('RIFF'); source.writeUInt32LE(source.length-8,4); source.write('WAVEfmt ',8)
source.writeUInt32LE(16,16); source.writeUInt16LE(1,20); source.writeUInt16LE(2,22)
source.writeUInt32LE(48000,24); source.writeUInt32LE(192000,28)
source.writeUInt16LE(4,32); source.writeUInt16LE(16,34)
source.write('data',36); source.writeUInt32LE(source.length-44,40)
for (let i=44;i<source.length;i+=4) {
  source.writeInt16LE(8192,i)
  source.writeInt16LE(-4096,i+2)
}
async function device(joining,name) {
  const page = await browser.newPage({viewport:{width:390,height:844}})
  page.setDefaultTimeout(12000)
  await page.addInitScript(join=>{
    window.showDirectoryPicker = async () => {
      const dir = await navigator.storage.getDirectory()
      return join ? dir.getDirectoryHandle('received',{create:true}) : dir
    }
  },joining)
  await page.goto(origin)
  if (!joining) {
    await page.getByLabel('Import audio file').setInputFiles({name:'Test.wav',mimeType:'audio/wav',buffer:source})
    await page.locator('.audio-clip').waitFor()
  }
  await click(page,'Session options')
  await click(page,'Project library & backup')
  await click(page,'Desktop companion')
  await click(page,name)
  return page
}

// A second computer can independently publish a first version with the
// same marker. Inject that race before asking the actual editor to resolve
// it. Use only this test profile's fresh recovery key and synthetic source.
async function competingRoot(page, code) {
  await page.evaluate(async secret=>{
    const key = await crypto.subtle.importKey('raw',
      Uint8Array.from(atob(secret.replaceAll('-','+').replaceAll('_','/')+'='),s=>s.charCodeAt(0)),
      'AES-GCM',false,['encrypt','decrypt'])
    const f = window.studioFolder
    for await (const handle of f.values()) if(handle.name.endsWith('.osrevision')) {
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer())
      const additionalData = bytes.slice(0,8)
      const data = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(8,20),additionalData},key,bytes.slice(20))
      const alternate = {...JSON.parse(new TextDecoder().decode(data)),id:crypto.randomUUID(),saved:1}
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const sealed = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,
        new TextEncoder().encode(JSON.stringify(alternate)))
      const writer = await (await f.getFileHandle(alternate.id+'.osrevision',{create:true})).createWritable()
      await writer.write(new Blob([additionalData,iv,sealed]))
      await writer.close()
      return
    }
    throw Error('Missing initial root')
  }, code)
  await click(page,'Refresh versions')
  page.once('dialog',d=>d.accept())
  await click(page,'Use current mix for everyone')
  await page.getByText('Concurrent edits kept separately.',{exact:false}).waitFor({state:'detached'})
  assert.equal(await button(page,/^Untitled session/).count(),3)
}

async function trial(provider,name,resolve=false) {
  const root = await mkdtemp(join(tmpdir(),'studio-check-'))
  const first = join(root,'send'), next = join(root,'receive')
  try {
    await mkdir(first)
    await mkdir(next)
    const a = await device(false,name)
    await click(a,'Start with this project')
    const code = await a.getByLabel('Folder recovery code').inputValue()
    await a.getByRole('checkbox',{name:'I saved the code separately'}).check()
    await click(a,'Choose parent folder')
    await a.getByText(/awaiting companion/).first().waitFor()
    for (let n=0; ;n++) {
      if(n>100) throw Error('No committed project found in the picked directory.')
      const complete = await a.evaluate(async()=>{
      const dir = await navigator.storage.getDirectory()
      for await (const child of dir.values()) if (child.kind==='directory' && child.name.startsWith('OpenStudio Sync ')) {
        window.studioFolder = child
        for await (const file of child.values()) if (file.name.endsWith('.osrevision') && (await file.getFile()).size) return true
      }
      })
      if(complete) break
      await new Promise(resolve=>setTimeout(resolve,150))
    }
    if (resolve) await competingRoot(a,code)
    const files = await a.evaluate(async()=>{
      const names = []
      for await (const child of window.studioFolder.keys()) names.push(child)
      return names
    })
    console.log('Exported object types',files.map(f=>f.split('.').pop()))
    assert(files.some(name => name.endsWith('.osrevision')))
    for (const file of files) {
      assert.match(file,/^(?:OpenStudio\.osmirror|[a-f\d-]+\.(?:oschunk|osrevision))$/)
      const data = await a.evaluate(async f=>{
        const file = await (await window.studioFolder.getFileHandle(f)).getFile()
        return await new Promise((resolve,reject)=>{
          const reader = new FileReader()
          reader.onload = ()=>resolve(reader.result.split(',')[1])
          reader.onerror = reject
          reader.readAsDataURL(file)
        })
      },file)
      const bytes = Buffer.from(data,'base64')
      assert.equal(bytes.subarray(0,8).toString(),'OSPRIV01')
      await writeFile(join(first,file),bytes)
    }
    execFileSync(process.env.STUDIO_PYTHON ?? 'python3',['-B','tools/platform/check_sync_fixture.py',provider,first,next],
      {input:code,stdio:['pipe','ignore','inherit']})
    const b = await device(true,name)
    for (const file of await readdir(next)) {
      if (file.startsWith('.')) continue
      const data = await readFile(join(next,file))
      if (file !== 'OpenStudio.oscloud') assert.deepEqual(data,await readFile(join(first,file)))
      await b.evaluate(async ({file,data})=>{
        const dir = await window.showDirectoryPicker()
        const out = await (await dir.getFileHandle(file,{create:true})).createWritable()
        await out.write(Uint8Array.from(atob(data),s=>s.charCodeAt(0)))
        await out.close()
      },{file,data:data.toString('base64')})
    }
    await click(b,'Connect an existing project')
    await b.getByLabel('Folder recovery code').fill(code)
    await click(b,'Find versions')
    await button(b,/^Untitled session/).first().click()
    await b.locator('.audio-clip').waitFor()
    await b.reload()
    await b.locator('.audio-clip').waitFor()
    await click(b,'Session options')
    await click(b,'Project library & backup')
    await b.getByText(name+' · current version verified',{exact:true}).first().waitFor()
    await click(b,'Close')
    await click(b,'Export')
    const pending = b.waitForEvent('download')
    await click(b,'Stereo mix · WAV')
    const result = await readFile(await (await pending).path())
    assert.equal(result.length,source.length)
    assert.equal(result.subarray(44).equals(source.subarray(44)),true)
    console.log({provider,files:files.length,frames,resolve,verified:true})
    await a.context().close()
    await b.context().close()
  } finally { await rm(root,{force:true,recursive:true}) }
}
try {
  browser = await chromium.launch({headless:true})
  console.log({digest:bundle.digest,browser:browser.version()})
  await trial('google','Google Drive')
  await trial('huggingface','Hugging Face')
  await trial('google','Google Drive',true)
  await trial('huggingface','Hugging Face',true)
} finally {
  await browser?.close()
  server.close()
}

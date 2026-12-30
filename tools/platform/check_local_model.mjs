// Explicit, local-only integration run. Uses the real approved helper on a
// generated signal in a disposable profile. No user WAVs or existing projects.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { openAsBlob } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { pairing } from '../../frontend/web/pair.ts'
import { prepare, receive } from './pair.mjs'
import { serve } from './static_browser.mjs'
import { readBundle, verify } from './static_release.mjs'

const require = createRequire(new URL('../../frontend/package.json',import.meta.url))
const { chromium, webkit, firefox } = require('playwright')
const { expect } = require('@playwright/test')
const frames = 72013

function fixture() {
  const b=Buffer.alloc(44+frames*4)
  b.write('RIFF')
  b.writeUInt32LE(b.length-8,4)
  b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20)
  b.writeUInt16LE(2,22)
  b.writeUInt32LE(48000,24)
  b.writeUInt32LE(192000,28)
  b.writeUInt16LE(4,32)
  b.writeUInt16LE(16,34)
  b.write('data',36)
  b.writeUInt32LE(frames*4,40)
  for (let i=0;i<frames;i++) {
    const t=i/48000
    b.writeInt16LE(Math.round(4096*Math.sin(2*Math.PI*(177*t+121*t*t))),44+i*4)
    b.writeInt16LE(Math.round(2048*Math.cos(2*Math.PI*(376*t+54*t*t))),46+i*4)
  }
  return {name:'Synthetic sweep.wav',mimeType:'audio/wav',buffer:b}
}

async function inspect(result,model,count) {
  const bytes=Buffer.from(await result.arrayBuffer())
  assert.equal(bytes.toString('ascii',0,8),'OSSTEMS1')
  const start=12+bytes.readUInt32LE(8)
  const meta=JSON.parse(bytes.toString('utf8',12,start))
  assert.equal(meta.frames,frames)
  assert.equal(meta.model,model)
  assert.equal(meta.stems.length,count)
  assert.equal(bytes.length,start+count*frames*8)
  let peak=0,active=0
  for(let i=0;i<count;i++) {
    assert.equal(meta.stems[i].channels,2)
    let max=0
    for(let j=0;j<frames*2;j++)
      max=Math.max(max,Math.abs(bytes.readFloatLE(start+(i*frames*2+j)*4)))
    assert(Number.isFinite(max) && max<=16)
    if(max>0) active++
    peak=Math.max(peak,max)
  }
  assert(peak>0,'Silent result for a nonzero synthetic sweep')
  return {frames,count,active,peak}
}

async function exercise(engine,origin,values,dirs,code,pair,first) {
  const browser=await engine.launch()
  const count=values.individual?12:6
  try {
    const page=await browser.newPage({viewport:{width:360,height:790},serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    const outside=[]
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin) return route.continue()
      outside.push(true)
      return route.abort()
    })
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.goto(origin)
    await page.getByLabel('Import audio file').setInputFiles(fixture())
    const clips=page.locator('.audio-clip')
    await expect(clips).toHaveCount(1)
    await button('More edits').click()
    await button('Audio to notes & stems').click()
    if(values.noncommercial) {
      await page.getByText('Desktop helper & optional model',{exact:true}).click()
      await page.getByRole('checkbox',{name:/I confirm noncommercial/}).check()
    }
    await page.getByText('Pair a desktop for one encrypted job',{exact:true}).click()
    await page.getByLabel('Desktop command for').selectOption(values.model)
    if(values.individual) {
      await page.getByLabel('DeFormer output on desktop').selectOption('twelve')
      await expect(page.locator('code').filter({hasText:'node tools/platform/pair.mjs'})).toContainText('--individual')
    }
    await page.getByLabel('One-time desktop code').fill(code)
    if(first) {
      await page.getByRole('checkbox',{name:/I approve sending/}).check()
      const event=page.waitForEvent('download')
      await button('Save encrypted request').click()
      const download=await event
      assert.equal(download.suggestedFilename(),pair.request)
      await download.saveAs(join(dirs.home,pair.request))
      const signal=AbortSignal.timeout(3600_000)
      const result=await receive(dirs,values,pair,async prompt=>{
        assert(prompt.startsWith(values.model+' · '+count+' '))
        assert(prompt.includes('1.500 s · 2 channel(s)'))
        return 'PROCESS'
      },signal)
      assert.equal(result,pair.result)
      assert.deepEqual(await readdir(dirs.base),[])
      const data=await pair.unpack('result',await openAsBlob(join(dirs.home,result)))
      console.log('diagnostic_only',await inspect(data,values.model,count))
    }
    await page.getByLabel('Open encrypted reply').setInputFiles(join(dirs.home,pair.result))
    await expect(page.getByRole('group',{name:'Review stems'})).toBeVisible()
    if(values.individual) for(const name of [/acoustic guitar/i,/electric guitar/i,/pitched percussion/i,/strings/i])
      await expect(page.getByRole('checkbox',{name})).toBeChecked()
    await button('Add selected tracks').click()
    await expect(clips).toHaveCount(count+1)
    await button('Undo').click()
    await expect(clips).toHaveCount(1)
    await button('Redo').click()
    await expect(clips).toHaveCount(count+1)
    await page.reload()
    await expect(clips).toHaveCount(count+1)
    assert.equal(outside.length,0)
    console.log('pass',engine.name(),values.model,count,'tracks, Undo, Redo and reload')
  } finally { await browser.close() }
}

async function main() {
  const {values}=parseArgs({options:{
    'models-dir':{type:'string'},'runtime-root':{type:'string'},'runtime-python':{type:'string'},
    'deformer-adapter':{type:'string'},model:{type:'string'},'model-rights':{type:'boolean'},
    noncommercial:{type:'boolean'},individual:{type:'boolean'},
  }})
  const bundle=verify(readBundle('frontend/dist-web'))
  const root=await mkdtemp(join(tmpdir(),'studio-local-model-'))
  const server=createServer((req,res)=>serve(bundle,req,res))
  try {
    values.exchange=join(root,'exchange')
    values.scratch=join(root,'private')
    await mkdir(values.exchange)
    await mkdir(values.scratch)
    const {dirs,code}=await prepare(values)
    const pair=await pairing(code)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const origin='http://127.0.0.1:'+server.address().port
    for(const engine of [chromium,webkit,firefox])
      await exercise(engine,origin,values,dirs,code,pair,engine===chromium)
  } finally {
    server.close()
    await rm(root,{recursive:true,force:true})
  }
}

// Never echo an invite, typed code or private exchange filename on failure.
main().catch(e=>{
  console.error(String(e.message).replace(/os1\.[\w-]+\.[\w-]+/g,'[code]').replace(/studio-[a-f0-9]{32}/g,'[job]').slice(0,500))
  process.exitCode=1
})

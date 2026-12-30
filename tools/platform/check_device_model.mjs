// Opt-in private browser qualification. No inference service or user music.
// The chosen checkpoint stays in the browser File input. Serve only verified
// static assets over loopback. Do not print the local model path.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { catalog, confirm } from '../../frontend/web/deviceStems/catalog.ts'
import { verify,readBundle } from './static_release.mjs'
import { serve } from './static_browser.mjs'

const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {chromium,webkit,firefox,expect}=require('@playwright/test')
const {values}=parseArgs({options:{model:{type:'string'},browser:{type:'string',default:'chromium'},
  'models-dir':{type:'string'},'model-rights':{type:'boolean'},noncommercial:{type:'boolean'},
  reload:{type:'boolean'},pause:{type:'boolean'},stepped:{type:'boolean'},individual:{type:'boolean'},frames:{type:'string',default:'16383'}}})
const {model,individual=false}=values
const engine=[chromium,webkit,firefox].find(item=>item.name()===values.browser)
const bs=model==='bs-roformer-sw'
const frames=Number(values.frames)
assert(engine && values['models-dir'] && Object.hasOwn(catalog,model))
assert(Number.isInteger(frames) && frames>=4096 && frames<=48000*12)
if(values.reload)assert(values.pause,'Use --pause with --reload to exercise a fresh approval after restart.')
if(values.pause)assert(!values.stepped && frames>2*(bs?81920:96000),'Use multiple windows and one pause mode.')
if(values.stepped)assert(frames>3*(bs?81920:96000),'Use at least three windows for a stepped run.')
const {name,file,bytes}=catalog[model]
confirm({model,individual,approved:bs?values['model-rights']:values.noncommercial},bytes)
const count=individual?12:6
function fixture() {
  const data=Buffer.alloc(44+frames*4)
  data.write('RIFF')
  data.writeUInt32LE(data.length-8,4)
  data.write('WAVEfmt ',8)
  data.writeUInt32LE(16,16)
  data.writeUInt16LE(1,20)
  data.writeUInt16LE(2,22)
  data.writeUInt32LE(48000,24)
  data.writeUInt32LE(192000,28)
  data.writeUInt16LE(4,32)
  data.writeUInt16LE(16,34)
  data.write('data',36)
  data.writeUInt32LE(frames*4,40)
  for(let i=0;i<frames;i++) {
    const t=i/48000
    data.writeInt16LE(Math.round(3000*Math.sin((152+113*t)*t*2*Math.PI)),44+i*4)
    data.writeInt16LE(Math.round(2000*Math.cos((313+154*t)*t*2*Math.PI)),46+i*4)
  }
  return {name:'Sweep.wav',mimeType:'audio/wav',buffer:data}
}

const bundle=verify(readBundle('frontend/dist-web'))
const server=createServer((req,res)=>serve(bundle,req,res))
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
let browser
try {
  browser=await engine.launch(engine===chromium && !bs?{channel:'chromium'}:{})
  const offline=engine===chromium && bs
  const page=await browser.newPage({serviceWorkers:offline?'allow':'block',viewport:{width:360,height:760}})
  const faults=[]
  page.on('pageerror',e=>faults.push(e.name))
  page.on('crash',()=>faults.push('crash'))
  await page.route('**/*',route=>{
    const req=route.request()
    if(new URL(req.url()).origin===origin && req.method()==='GET') return route.continue()
    faults.push('unexpected request')
    return route.abort()
  })
  page.setDefaultTimeout(20000)
  const button=name=>page.getByRole('button',{name,exact:true})
  const clips=page.locator('.audio-clip')
  await page.goto(origin)
  if(offline){
    await page.evaluate(async()=>{await navigator.serviceWorker.ready})
    await page.context().setOffline(true)
    await page.reload()
  }
  await page.getByLabel('Import audio file').setInputFiles(fixture())
  await expect(clips).toHaveCount(1)
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await page.getByText('AI stems on this device',{exact:true}).click()
  await page.getByRole('combobox',{name:'Separation model'}).selectOption(model)
  if(individual) await page.getByRole('combobox',{name:'Local output'}).selectOption('12')
  const pick=page.getByLabel('Local separation checkpoint')
  const approve=page.getByRole('checkbox',{name:bs?/I have permission/:/I will use Meta/})
  const start=button('Separate with '+name)
  await expect(start).toBeDisabled()
  await expect(pick).toBeEnabled({timeout:17000})
  await pick.setInputFiles(resolve(values['models-dir'],file))
  await expect(start).toBeDisabled()
  await page.getByRole('checkbox',{name:/Reuse after separation/}).check()
  await approve.check()
  await start.click()
  await button('Cancel job').click()
  await expect(page.getByText('Cancelled. No tracks changed.')).toBeVisible()
  await expect(clips).toHaveCount(1)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  const time=Date.now()
  if(values.pause){
    if(values.reload)await page.getByRole('checkbox',{name:'Keep completed windows after reload'}).check()
    await start.click()
    await button('Pause after window').click()
    await expect(page.getByText(/Pausing after this window/)).toBeVisible()
    await expect(page.getByRole('status').filter({hasText:'Window 1 of '})).toBeVisible({timeout:240000})
    await expect(button('Cancel job')).toBeHidden()
    await expect(clips).toHaveCount(1)
    console.log('pass',engine.name(),model,'paused on request after first window')
    if(values.reload){
      await expect(button('Keep saved pause and unlock tools')).toBeVisible()
      await page.reload()
      await expect(clips).toHaveCount(1)
      await clips.first().click()
      await button('More edits').click()
      await button('Audio to notes & stems').click()
      await page.getByText('AI stems on this device',{exact:true}).click()
      await button('Load paused settings').click()
      await expect(page.getByRole('combobox',{name:'Separation model'})).toHaveValue(model)
      await expect(approve).not.toBeChecked()
      const restore=button('Restore saved pause')
      await expect(restore).toBeDisabled()
      await expect(pick).toBeEnabled({timeout:17000})
      await pick.setInputFiles(resolve(values['models-dir'],file))
      await expect(approve).not.toBeChecked()
      await expect(restore).toBeDisabled()
      await approve.check()
      await restore.click()
      await expect(button('Resume with '+name)).toBeEnabled({timeout:60000})
      console.log('pass',engine.name(),model,'restored a saved window with renewed approval')
    }
    await button('Resume with '+name).click()
  }else if(values.stepped){
    for(const [i,label] of ['Run first window','Run next window'].entries()){
      await button(label).click()
      await expect(page.getByRole('status').filter({hasText:'Window '+(i+1)+' of '})).toBeVisible({timeout:1800000})
      await expect(button('Cancel job')).toBeHidden()
      await expect(clips).toHaveCount(1)
      console.log('pass',engine.name(),model,'paused window',i+1)
    }
    await button('Resume with '+name).click()
  }else await start.click()
  const review=page.getByRole('group',{name:'Review stems'})
  const error=page.locator('p[role=status]').filter({hasText:/checkpoint|could not|requires|unavailable|stopped|invalid|retry|needs hardware|failed|space/i})
  await review.or(error).first().waitFor({timeout:1800000})
  if(!await review.isVisible()) throw Error(await error.first().textContent())
  console.log('diagnostic_only',engine.name(),model,frames,'frames',Date.now()-time,'ms')
  await expect(button('Preview vocals')).toBeVisible()
  await button('Clear').click()
  await expect(button('Add selected tracks')).toBeDisabled()
  await button('Select all').click()
  await button('Add selected tracks').click()
  await expect(clips).toHaveCount(count+1)
  await button('Undo').click()
  await expect(clips).toHaveCount(1)
  await button('Redo').click()
  await expect(clips).toHaveCount(count+1)
  await page.reload()
  await expect(clips).toHaveCount(count+1)
  assert.deepEqual(faults,[])
  console.log('pass',engine.name(),model,count,'tracks, cancellation, review, Undo, Redo and reload')
} finally {
  try {await browser?.close()} finally {server.closeAllConnections();server.close()}
}

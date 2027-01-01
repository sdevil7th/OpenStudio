import {androidOrigin} from './androidOrigin'
import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { wav } from '../wav'
import { RATE } from '../session'
import { openListening } from '../creator/listening'

test.use({screenshot:'off',trace:'off'})
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function desk(page:Page) {
  await button(page,'Artist preview').first().click()
  await button(page,'Listen').click()
}
async function save(page:Page,name:string) {
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,name).click()])
  return {name:download.suggestedFilename(),mimeType:'application/octet-stream',buffer:await readFile(await download.path())}
}
async function open(page:Page,file:Awaited<ReturnType<typeof save>>,code:string) {
  await desk(page)
  await page.getByLabel('Listening file').setInputFiles(file)
  await page.getByLabel('Listening code').fill(code)
  await button(page,'Open private file').click()
}
async function fits(page:Page) {
  expect(await page.locator('dialog.artist-preview').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
}
test('private excerpt excludes adjacent material, receives a timed region and saves only selected feedback with Undo',async({page,browser})=>{
  const peer=await browser.newPage({viewport:{width:320,height:680}})
  try {
    await page.goto('/')
    const source=new Float32Array(RATE*5).fill(.7)
    source.fill(0,RATE,4*RATE)
    source.fill(.05,2*RATE,3*RATE)
    await page.getByLabel('Import audio file').setInputFiles({
      name:'Unreleased.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([source]))})
    await expect(page.locator('.audio-clip')).toHaveCount(1)
    await desk(page)
    await page.getByLabel('Excerpt start (s)').fill('1')
    await page.getByLabel('Excerpt end (s)').fill('4')
    await button(page,'Preview excerpt').click()
    await expect(button(page,'Save encrypted copy')).toBeDisabled()
    await button(page,'Show code').click()
    const code=await page.getByLabel('Listening code').inputValue()
    await page.getByRole('checkbox',{name:/permission/}).check()
    const file=await save(page,'Save encrypted copy')
    expect(file.name).toBe('listening-copy.osjob')
    const {content}=await openListening(new Blob([new Uint8Array(file.buffer)]),code)
    if(!('audio' in content)) throw Error('Expected the mix')
    const samples=new DataView(await content.audio.arrayBuffer())
    expect(samples.byteLength).toBe(44+3*RATE*4)
    expect(samples.getInt16(44,true)).toBe(0)
    expect(samples.getInt16(44+RATE*6,true)).toBeGreaterThan(0)
    expect(samples.getInt16(samples.byteLength-2,true)).toBe(0)
    await button(page,'Close artist preview').click()

    await peer.goto(page.url())
    await open(peer,file,code)
    await expect(button(peer,'Play excerpt')).toBeVisible()
    await fits(peer)
    await button(peer,'Play excerpt').click()
    await expect(button(peer,'Pause excerpt')).toBeVisible()
    await button(peer,'Mark here').click()
    await button(peer,'Pause excerpt').click()
    await peer.getByLabel('Note start (s)').fill('2')
    await peer.getByLabel('Note end (optional)').fill('2.5')
    await peer.getByLabel('Feedback',{exact:true}).fill('Check transition')
    await button(peer,'Add note · 0/16').click()
    await peer.getByRole('checkbox',{name:/listed notes/}).check()
    await peer.getByLabel('Feedback',{exact:true}).fill('Other idea')
    await button(peer,'Add note · 1/16').click()
    await expect(button(peer,'Save encrypted reply')).toBeDisabled()
    await peer.getByRole('checkbox',{name:/listed notes/}).check()
    await fits(peer)
    const reply=await save(peer,'Save encrypted reply')
    expect(reply.name).toBe('listening-reply.osjob')
    expect(reply.buffer.byteLength).toBeLessThan(2048)
    await button(peer,'Close artist preview').click()
    await open(peer,reply,code)
    await expect(peer.getByText(/Read only/)).toBeVisible()
    await expect(button(peer,'Add feedback as markers')).toBeDisabled()

    // Hold the owner's comparison after decryption. Cancelling must keep
    // the same file and code available for a retry without another picker.
    await page.evaluate(()=>{
      const digest=crypto.subtle.digest.bind(crypto.subtle)
      crypto.subtle.digest=async(...args)=>{
        if(args[1].byteLength>100000){
          crypto.subtle.digest=digest
          await new Promise<void>(resolve=>{
            window.addEventListener('resume-compare',()=>resolve(),{once:true})
            document.documentElement.dataset.waitingForCompare='1'
          })
        }
        return digest(...args)
      }
    })
    await open(page,reply,code)
    await expect(page.locator('html')).toHaveAttribute('data-waiting-for-compare','1')
    await button(page,'Cancel').click()
    await expect(button(page,'Open private file')).toBeEnabled()
    await button(page,'Open private file').click()
    await expect(page.getByText(/Original excerpt matches/)).toBeVisible()
    await page.evaluate(()=>window.dispatchEvent(new Event('resume-compare')))
    await page.getByRole('checkbox',{name:/Check transition/}).check()
    await button(page,'Add feedback as markers').click()
    await expect(button(page,'Jump to Check transition')).toBeVisible()
    await expect(button(page,'Jump to Other idea')).toHaveCount(0)
    await button(page,'Undo').click()
    await expect(button(page,'Jump to Check transition')).toHaveCount(0)
    await button(page,'Redo').click()
    await expect(button(page,'Jump to Check transition')).toBeVisible()
    await page.reload()
    await open(page,reply,code)
    await expect(page.getByRole('checkbox',{name:/Check transition/})).toBeDisabled()
    await expect(page.getByRole('checkbox',{name:/Other idea/})).toBeEnabled()
    for(const p of [page,peer]) {
      expect(await p.evaluate(value=>JSON.stringify(localStorage).includes(value),code)).toBe(false)
    }
  } finally {await peer.close()}
})

async function previewPrivateCopy(page:Page,url='/') {
  await page.setViewportSize({width:320,height:680})
  await page.goto(url)
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Silence.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(8*RATE)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await desk(page)
  await button(page,'Preview excerpt').click()
  await expect(button(page,'Save encrypted copy')).toBeDisabled()
}

test('leaving a private excerpt stops playback, masks its code and drops sharing approval',async({page})=>{
  await previewPrivateCopy(page)
  const code=page.getByLabel('Listening code')
  await expect(code).toHaveAttribute('type','password')
  await expect(code).toHaveValue('')
  await button(page,'Show code').click()
  await expect(code).toHaveAttribute('type','text')
  const first=await code.inputValue()
  expect(first.length).toBe(43)
  await fits(page)
  await page.getByRole('checkbox',{name:/permission/}).check()
  await page.evaluate(()=>{
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      start.apply(this,args)
      const stop=this.stop.bind(this),disconnect=this.disconnect.bind(this)
      this.stop=()=>{stop();document.documentElement.dataset.excerptStopped='yes'}
      this.disconnect=()=>{disconnect();document.documentElement.dataset.excerptDetached='yes'}
    }
  })
  await button(page,'Play excerpt').click()
  await expect.poll(async()=>Number(await page.getByLabel('Excerpt playhead').inputValue())).toBeGreaterThan(0)
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect(page.locator('html')).toHaveAttribute('data-excerpt-stopped','yes')
  await expect(page.locator('html')).toHaveAttribute('data-excerpt-detached','yes')
  await expect(button(page,'Play excerpt')).toBeVisible()
  await expect(code).toHaveAttribute('type','password')
  await expect(code).toHaveValue('')
  await expect(button(page,'Save encrypted copy')).toBeDisabled()
  await button(page,'Show code').click()
  expect((await code.inputValue())===first).toBe(true)
  await button(page,'Clear listening session').click()
  await button(page,'Preview excerpt').click()
  await button(page,'Show code').click()
  expect((await code.inputValue())===first).toBe(false)
})

for(const action of ['hide','cancel']) test(action+' during excerpt preparation before file handoff and retry',async({page})=>{
  await previewPrivateCopy(page)
  const consent=page.getByRole('checkbox',{name:/permission/})
  await consent.check()
  if(action==='cancel'){
    await page.evaluate(()=>{
      AudioBufferSourceNode.prototype.start=function(){
        this.disconnect()
        document.body.dataset.silentPreview='running'
        this.stop=()=>{document.body.dataset.silentPreview='stopped'}
      }
    })
    await button(page,'Play excerpt').click()
    await expect(page.locator('body')).toHaveAttribute('data-silent-preview','running')
  }
  const saved:string[]=[]
  page.on('download',item=>saved.push(item.suggestedFilename()))
  // Pause the first WAV validation read, before the destination is opened.
  await page.evaluate(()=>{
    const read=Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer=async function(this:Blob) {
      const bytes=await read.call(this)
      if(bytes.byteLength>=12 && new DataView(bytes).getUint32(0)===0x52494646){
        Blob.prototype.arrayBuffer=read
        await new Promise<void>(resolve=>{
          window.addEventListener('resume-copy',()=>resolve(),{once:true})
          document.documentElement.dataset.waitingForCopy='1'
        })
      }
      return bytes
    }
  })
  await button(page,'Save encrypted copy').click()
  await expect(page.locator('html')).toHaveAttribute('data-waiting-for-copy','1')
  if(action==='hide') await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document,'hidden')
  })
  else {
    await expect(button(page,'Cancel')).toBeEnabled()
    await expect(page.locator('body')).toHaveAttribute('data-silent-preview','stopped')
    await button(page,'Cancel').click()
  }
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await expect(consent).not.toBeChecked()
  expect(saved).toEqual([])
  await consent.check()
  const file=await save(page,'Save encrypted copy')
  expect(file.name).toBe('listening-copy.osjob')
  await page.evaluate(()=>window.dispatchEvent(new Event('resume-copy')))
  await expect(page.getByText(/Check your saved file/)).toBeVisible()
  await expect(button(page,'Cancel')).toHaveCount(0)
  expect(saved).toEqual(['listening-copy.osjob'])
})

test('the Android file picker can hide the page and cancel or finish after handoff',async({page,baseURL})=>{
  const origin=await androidOrigin(page,baseURL)
  try {
    await page.addInitScript(()=>{
      let first=true
      const events:string[]=[]
      window.OpenStudioFiles={onmessage:null,postMessage(value){
        const op=value.split(':',1)[0]
        if(op==='ready')return
        events.push(op)
        document.documentElement.dataset.fileSteps=events.join(',')
        if(op==='abort')return
        if(op==='begin')window.dispatchEvent(new Event('pagehide'))
        const data=first?'cancel':'ok'
        first=false
        queueMicrotask(()=>this.onmessage?.(new MessageEvent('message',{data})))
      }}
    })
    await previewPrivateCopy(page,origin+'/')
    const consent=page.getByRole('checkbox',{name:/permission/})
    const write=button(page,'Save encrypted copy')
    await consent.check()
    await write.click()
    await expect(page.getByRole('alert')).toContainText('Export cancelled')
    await expect(write).toBeDisabled()
    await consent.check()
    await write.click()
    await expect(page.getByText(/Check your saved file/)).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-file-steps',/^begin,abort,begin,(data,)+finish$/)
    await expect(write).toBeDisabled()
  } finally {await page.unrouteAll({behavior:'wait'})}
})

test('cancel a stalled private file read and reopen before the old bytes arrive',async({page})=>{
  await previewPrivateCopy(page)
  await button(page,'Show code').click()
  const code=await page.getByLabel('Listening code').inputValue()
  await page.getByRole('checkbox',{name:/permission/}).check()
  const file=await save(page,'Save encrypted copy')
  await button(page,'Clear listening session').click()
  await page.getByLabel('Listening file').setInputFiles(file)
  await page.getByLabel('Listening code').fill(code)
  await page.evaluate(()=>{
    const read=Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer=async function(this:Blob){
      Blob.prototype.arrayBuffer=read
      await new Promise<void>(resolve=>{
        window.addEventListener('resume-read',()=>resolve(),{once:true})
        document.documentElement.dataset.waitingForRead='1'
      })
      return read.call(this)
    }
  })
  await button(page,'Open private file').click()
  await expect(page.locator('html')).toHaveAttribute('data-waiting-for-read','1')
  await button(page,'Cancel').click()
  await expect(page.getByRole('alert')).toContainText('Cancelled')
  await expect(button(page,'Close artist preview')).toBeEnabled()
  await button(page,'Open private file').click()
  await expect(button(page,'Play excerpt')).toBeVisible()
  await page.getByLabel('Feedback',{exact:true}).fill('New review')
  await page.evaluate(()=>window.dispatchEvent(new Event('resume-read')))
  await expect(page.getByLabel('Feedback',{exact:true})).toHaveValue('New review')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a stalled private decoder cannot start after a retry or stop the new player',async({page})=>{
  await page.clock.install()
  await previewPrivateCopy(page)
  await page.evaluate(()=>{
    const decode=AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData=function(bytes){
      AudioContext.prototype.decodeAudioData=decode
      const silent=this.createBuffer(1,48000,48000)
      document.body.dataset.held=String(bytes.byteLength>0)
      return new Promise(resolve=>window.addEventListener('retired',()=>resolve(silent),{once:true}))
    }
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      document.body.dataset.played=String(Number(document.body.dataset.played??0)+1)
      start.apply(this,args)
    }
  })
  await button(page,'Play excerpt').click()
  await expect(page.locator('body')).toHaveAttribute('data-held','true')
  await page.clock.fastForward(13000)
  await expect(page.getByText(/Excerpt preview timed out/)).toBeVisible({timeout:2000})
  expect(await page.locator('body').getAttribute('data-played')).toBeNull()
  await button(page,'Play excerpt').click()
  await expect(page.locator('body')).toHaveAttribute('data-played','1')
  await page.evaluate(()=>window.dispatchEvent(new Event('retired')))
  await page.clock.runFor(100)
  await expect(button(page,'Pause excerpt')).toBeEnabled()
  await expect(page.locator('body')).toHaveAttribute('data-played','1')
  await button(page,'Pause excerpt').click()
})
